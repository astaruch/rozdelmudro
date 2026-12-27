#!/usr/bin/env node
/**
 * scripts/visual-diff-regions.mjs
 *
 * Zero-dependency Node PNG decoder and build-time diff-region extractor for
 * Playwright visual regression `*--diff.png` artifacts.
 *
 * Key invariants:
 *  - Extracts pure red rgb(255, 0, 0) changed pixels ONLY (skips yellow
 *    rgb(255, 255, 0) anti-aliasing pixels and grayscale background).
 *  - Reads 24-byte PNG IHDR headers of Base and Head PNGs so overlays use
 *    each image's own viewBox even when capture heights differ.
 *  - Uses an 8x8 cell grid with 16px (2-cell) BFS dilation ONLY for cluster
 *    connectivity, computing each cluster's bounding box strictly from
 *    non-dilated pixel bounds so 1px diffs stay 1x1.
 */
import { existsSync, openSync, readFileSync, readSync, closeSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_PNG_PIXELS = 64_000_000; // 64 MP safety ceiling against malformed inputs
const MAX_PNG_DIM = 32_768; // Per-axis safety cap against degenerate 1x64M aspect bombs
const CELL_SIZE = 8;
const MERGE_CELL_RADIUS = 2; // ~16px merge radius for cluster connectivity
const DEFAULT_MAX_REGIONS = 10;
const RESERVED_SMALL_SLOTS = 3;
const SHIFT_ROW_TOL = 6; // RGB channel tolerance surviving Chromium compositor rounding
const SHIFT_PIXEL_DIFF_TOL = 7; // RGB channel threshold matching Playwright subtle color changes while ignoring <= 4 rounding

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Reads `{ width, height }` from a PNG's 24-byte IHDR header without inflating pixel data.
 */
export function readPngDimensionsFromBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 24) return null;
  if (!buf.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  if (buf.subarray(12, 16).toString('ascii') !== 'IHDR') return null;
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (width === 0 || height === 0 || width > MAX_PNG_DIM || height > MAX_PNG_DIM || width * height > MAX_PNG_PIXELS) return null;
  return { width, height };
}

/**
 * Reads `{ width, height }` from a PNG file on disk by reading only the first 24 bytes.
 */
export function readPngDimensions(filePath) {
  if (!filePath || !existsSync(filePath)) return null;
  let fd = -1;
  try {
    fd = openSync(filePath, 'r');
    const head = Buffer.alloc(24);
    const bytesRead = readSync(fd, head, 0, 24, 0);
    if (bytesRead < 24) return null;
    return readPngDimensionsFromBuffer(head);
  } catch {
    return null;
  } finally {
    if (fd >= 0) {
      try {
        closeSync(fd);
      } catch {
        // ignore close error
      }
    }
  }
}

/**
 * Decodes an 8-bit non-interlaced PNG buffer into `{ width, height, rgba: Uint8Array }`.
 * Supports color types 0 (grayscale), 2 (RGB), 3 (indexed palette), 4 (grayscale+alpha), and 6 (RGBA).
 */
export function decodePngRgba(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 33) {
    throw new Error('Invalid PNG buffer: too short');
  }
  if (!buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error('Invalid PNG buffer: bad signature');
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let colorType = 0;
  let hasIhdr = false;
  let palette = null;
  const idatChunks = [];

  while (offset + 8 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    const crcEnd = dataEnd + 4;
    if (crcEnd > buf.length) {
      throw new Error(`Truncated PNG chunk "${type}"`);
    }

    if (type === 'IHDR') {
      if (length < 13) throw new Error('Malformed PNG IHDR chunk');
      width = buf.readUInt32BE(dataStart);
      height = buf.readUInt32BE(dataStart + 4);
      const bitDepth = buf[dataStart + 8];
      colorType = buf[dataStart + 9];
      const compression = buf[dataStart + 10];
      const filterMethod = buf[dataStart + 11];
      const interlace = buf[dataStart + 12];
      if (
        width === 0 ||
        height === 0 ||
        width > MAX_PNG_DIM ||
        height > MAX_PNG_DIM ||
        width * height > MAX_PNG_PIXELS
      ) {
        throw new Error(`PNG dimensions out of bounds: ${width}x${height}`);
      }
      if (compression !== 0 || filterMethod !== 0) {
        throw new Error(`Unsupported PNG compression/filter method: ${compression}/${filterMethod}`);
      }
      if (bitDepth !== 8) {
        throw new Error(`Unsupported PNG bit depth: ${bitDepth}`);
      }
      if (interlace !== 0) {
        throw new Error(`Unsupported interlaced PNG (interlace=${interlace})`);
      }
      hasIhdr = true;
    } else if (type === 'PLTE') {
      palette = buf.subarray(dataStart, dataEnd);
    } else if (type === 'IDAT') {
      idatChunks.push(buf.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }

    offset = crcEnd;
  }

  if (!hasIhdr || idatChunks.length === 0) {
    throw new Error('Malformed PNG: missing IHDR or IDAT');
  }

  let bytesPerPixel;
  switch (colorType) {
    case 0:
      bytesPerPixel = 1;
      break;
    case 2:
      bytesPerPixel = 3;
      break;
    case 3:
      bytesPerPixel = 1;
      if (!palette) throw new Error('Indexed PNG missing PLTE chunk');
      break;
    case 4:
      bytesPerPixel = 2;
      break;
    case 6:
      bytesPerPixel = 4;
      break;
    default:
      throw new Error(`Unsupported PNG colorType: ${colorType}`);
  }

  const stride = width * bytesPerPixel;
  const expectedInflated = (stride + 1) * height;
  const compressed = Buffer.concat(idatChunks);
  const inflated = inflateSync(compressed, { maxOutputLength: expectedInflated + 64 });
  if (inflated.length < expectedInflated) {
    throw new Error(
      `Truncated PNG image data: expected ${expectedInflated} bytes, got ${inflated.length}`,
    );
  }

  const prevRow = new Uint8Array(stride);
  const currRow = new Uint8Array(stride);
  const rgba = new Uint8Array(width * height * 4);

  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    const filterType = inflated[rowStart];

    for (let i = 0; i < stride; i++) {
      const raw = inflated[rowStart + 1 + i];
      const left = i >= bytesPerPixel ? currRow[i - bytesPerPixel] : 0;
      const up = prevRow[i];
      const upLeft = i >= bytesPerPixel ? prevRow[i - bytesPerPixel] : 0;

      let recon;
      if (filterType === 0) {
        recon = raw;
      } else if (filterType === 1) {
        recon = (raw + left) & 0xff;
      } else if (filterType === 2) {
        recon = (raw + up) & 0xff;
      } else if (filterType === 3) {
        recon = (raw + ((left + up) >> 1)) & 0xff;
      } else if (filterType === 4) {
        recon = (raw + paethPredictor(left, up, upLeft)) & 0xff;
      } else {
        throw new Error(`Unsupported PNG scanline filter type: ${filterType}`);
      }
      currRow[i] = recon;
    }

    const outRow = y * width * 4;
    if (colorType === 6) {
      rgba.set(currRow, outRow);
    } else if (colorType === 2) {
      for (let x = 0; x < width; x++) {
        const si = x * 3;
        const di = outRow + x * 4;
        rgba[di] = currRow[si];
        rgba[di + 1] = currRow[si + 1];
        rgba[di + 2] = currRow[si + 2];
        rgba[di + 3] = 255;
      }
    } else if (colorType === 0) {
      for (let x = 0; x < width; x++) {
        const v = currRow[x];
        const di = outRow + x * 4;
        rgba[di] = v;
        rgba[di + 1] = v;
        rgba[di + 2] = v;
        rgba[di + 3] = 255;
      }
    } else if (colorType === 4) {
      for (let x = 0; x < width; x++) {
        const v = currRow[x * 2];
        const a = currRow[x * 2 + 1];
        const di = outRow + x * 4;
        rgba[di] = v;
        rgba[di + 1] = v;
        rgba[di + 2] = v;
        rgba[di + 3] = a;
      }
    } else if (colorType === 3 && palette) {
      for (let x = 0; x < width; x++) {
        const pi = currRow[x] * 3;
        const di = outRow + x * 4;
        rgba[di] = palette[pi] ?? 0;
        rgba[di + 1] = palette[pi + 1] ?? 0;
        rgba[di + 2] = palette[pi + 2] ?? 0;
        rgba[di + 3] = 255;
      }
    }

    prevRow.set(currRow);
  }

  return { width, height, rgba };
}

/**
 * Extracts clustered diff regions from decoded Playwright `*--diff.png` RGBA pixels.
 * Only pure red `rgb(255, 0, 0)` pixels are counted (yellow `rgb(255, 255, 0)` AA pixels
 * and grayscale background pixels are skipped).
 */
export function extractDiffRegionsFromRgba({
  width,
  height,
  rgba,
  baseDims = null,
  headDims = null,
  maxRegions = DEFAULT_MAX_REGIONS,
}) {
  const cols = Math.ceil(width / CELL_SIZE);
  const rows = Math.ceil(height / CELL_SIZE);
  /** @type {Map<number, { cx: number, cy: number, count: number, minX: number, minY: number, maxX: number, maxY: number }>} */
  const cells = new Map();
  const changedRows = new Uint8Array(height);
  let changedPixels = 0;

  for (let y = 0; y < height; y++) {
    const rowOff = y * width * 4;
    const cy = Math.floor(y / CELL_SIZE);
    let rowHit = false;
    for (let x = 0; x < width; x++) {
      const i = rowOff + x * 4;
      // Playwright pixelmatch writes changed pixels as pure rgb(255, 0, 0), alpha 255.
      // Anti-aliased ignored pixels are rgb(255, 255, 0) and MUST be excluded.
      if (rgba[i] === 255 && rgba[i + 1] === 0 && rgba[i + 2] === 0 && rgba[i + 3] > 0) {
        changedPixels += 1;
        rowHit = true;
        const cx = Math.floor(x / CELL_SIZE);
        const key = cy * cols + cx;
        const cell = cells.get(key);
        if (!cell) {
          cells.set(key, { cx, cy, count: 1, minX: x, minY: y, maxX: x, maxY: y });
        } else {
          cell.count += 1;
          if (x < cell.minX) cell.minX = x;
          if (y < cell.minY) cell.minY = y;
          if (x > cell.maxX) cell.maxX = x;
          if (y > cell.maxY) cell.maxY = y;
        }
      }
    }
    if (rowHit) changedRows[y] = 1;
  }

  // BFS clustering using MERGE_CELL_RADIUS dilation ONLY for connectivity;
  // bounding box stays strictly tight to non-dilated cell bounds.
  const visited = new Set();
  const rawRegions = [];

  for (const [startKey, startCell] of cells.entries()) {
    if (visited.has(startKey)) continue;
    visited.add(startKey);
    const queue = [startCell];
    let head = 0;
    let pixels = 0;
    let minX = startCell.minX;
    let minY = startCell.minY;
    let maxX = startCell.maxX;
    let maxY = startCell.maxY;

    while (head < queue.length) {
      const cur = queue[head++];
      pixels += cur.count;
      if (cur.minX < minX) minX = cur.minX;
      if (cur.minY < minY) minY = cur.minY;
      if (cur.maxX > maxX) maxX = cur.maxX;
      if (cur.maxY > maxY) maxY = cur.maxY;

      const minCy = Math.max(0, cur.cy - MERGE_CELL_RADIUS);
      const maxCy = Math.min(rows - 1, cur.cy + MERGE_CELL_RADIUS);
      const minCx = Math.max(0, cur.cx - MERGE_CELL_RADIUS);
      const maxCx = Math.min(cols - 1, cur.cx + MERGE_CELL_RADIUS);

      for (let ny = minCy; ny <= maxCy; ny++) {
        const rowBase = ny * cols;
        for (let nx = minCx; nx <= maxCx; nx++) {
          const nKey = rowBase + nx;
          if (visited.has(nKey)) continue;
          const neighbor = cells.get(nKey);
          if (neighbor) {
            visited.add(nKey);
            queue.push(neighbor);
          }
        }
      }
    }

    const w = maxX - minX + 1;
    const h = maxY - minY + 1;
    const isSmall = w < 24 && h < 24;
    const isLikelyAntialias = pixels <= 5 && w <= 3 && h <= 3;

    // Classify regions that lie entirely inside an added/removed height strip
    let kind = 'changed';
    if (baseDims && headDims && baseDims.height !== headDims.height) {
      const sharedH = Math.min(baseDims.height, headDims.height);
      if (minY >= sharedH) {
        kind = headDims.height > baseDims.height ? 'added' : 'removed';
      }
    }

    rawRegions.push({
      x: minX,
      y: minY,
      w,
      h,
      pixels,
      isSmall,
      isLikelyAntialias,
      kind,
    });
  }

  // If heights differ and Playwright produced zero red pixels in the extra strip
  // (e.g. pure dimension-mismatch diff with identical top area), emit an explicit strip region.
  if (baseDims && headDims && baseDims.height !== headDims.height) {
    const sharedH = Math.min(baseDims.height, headDims.height);
    const maxH = Math.max(baseDims.height, headDims.height);
    const hasStripRegion = rawRegions.some((r) => r.y + r.h > sharedH);
    if (!hasStripRegion && maxH > sharedH) {
      const deltaH = maxH - sharedH;
      const stripW = Math.min(width, Math.max(baseDims.width, headDims.width));
      rawRegions.push({
        x: 0,
        y: sharedH,
        w: stripW,
        h: deltaH,
        pixels: 0,
        isSmall: false,
        isLikelyAntialias: false,
        kind: headDims.height > baseDims.height ? 'added' : 'removed',
      });
    }
  }

  // Merge strictly contained nested boxes (e.g., hollow modal border outlines enclosing interior edits)
  // BEFORE capping so nested regions don't overlap or burn maxRegions slots.
  const mergedRegions = mergeNestedRegions(rawRegions);

  // Smart capping: reserve up to RESERVED_SMALL_SLOTS for tiny (isSmall) regions and preserve
  // explicit added/removed strips, then fill remaining slots by pixel area descending.
  const { regions, omittedRegionCount } = capAndSortRegions(mergedRegions, maxRegions);

  // Layout-shift detection: height delta >= 8px OR widespread changed rows (>= 45% of height).
  const heightDeltaPx =
    baseDims && headDims ? headDims.height - baseDims.height : 0;

  let firstChangedRow = -1;
  let totalChangedRowCount = 0;
  for (let y = 0; y < height; y++) {
    if (changedRows[y]) {
      if (firstChangedRow === -1) firstChangedRow = y;
      totalChangedRowCount += 1;
    }
  }

  let layoutShift = null;
  const changedRowFraction = height > 0 ? totalChangedRowCount / height : 0;
  if (Math.abs(heightDeltaPx) >= 8) {
    const sign = heightDeltaPx > 0 ? '+' : '\u2212';
    const absPx = Math.abs(heightDeltaPx);
    const startY = firstChangedRow >= 0 ? firstChangedRow : Math.min(baseDims.height, headDims.height);
    layoutShift = {
      detected: true,
      heightDeltaPx,
      startY,
      summary:
        firstChangedRow >= 0 && firstChangedRow < Math.min(baseDims.height, headDims.height)
          ? `Layout shifted ${sign}${absPx} px from y = ${startY}`
          : `Page height ${heightDeltaPx > 0 ? 'grew' : 'shrank'} by ${absPx} px`,
    };
  } else if (changedRowFraction >= 0.45 && regions.length > 0) {
    layoutShift = {
      detected: true,
      heightDeltaPx: 0,
      startY: firstChangedRow >= 0 ? firstChangedRow : 0,
      summary: `Widespread vertical changes (${Math.round(changedRowFraction * 100)}% of height from y = ${firstChangedRow})`,
    };
  }

  return {
    baseDims,
    headDims,
    diffDims: { width, height },
    changedPixels,
    regions,
    omittedRegionCount,
    layoutShift,
  };
}

/**
 * Merges any region whose bounding box is strictly contained inside a larger
 * region of the same kind (with <= 2px tolerance), summing pixels into the parent.
 */
export function mergeNestedRegions(rawRegions) {
  if (!Array.isArray(rawRegions) || rawRegions.length <= 1) return rawRegions || [];
  const sorted = rawRegions
    .map((r) => ({ ...r }))
    .sort((a, b) => b.w * b.h - a.w * a.h || b.pixels - a.pixels);
  const kept = [];
  const PAD = 2;
  for (const cand of sorted) {
    let absorbed = false;
    for (const parent of kept) {
      if (parent.kind !== cand.kind || parent.isSmall) continue;
      // Preserve tiny (isSmall) interior edits inside sparse hollow border outlines
      const parentArea = Math.max(1, parent.w * parent.h);
      if (cand.isSmall && parent.pixels / parentArea < 0.15) continue;
      const candBaseY2 = cand.y + cand.h;
      const parentBaseY2 = parent.y + parent.h;
      const baseContained =
        cand.x >= parent.x - PAD &&
        cand.y >= parent.y - PAD &&
        cand.x + cand.w <= parent.x + parent.w + PAD &&
        candBaseY2 <= parentBaseY2 + PAD;
      if (!baseContained) continue;
      if (typeof parent.headY === 'number' || typeof cand.headY === 'number') {
        const pHy = typeof parent.headY === 'number' ? parent.headY : parent.y;
        const cHy = typeof cand.headY === 'number' ? cand.headY : cand.y;
        const headContained = cHy >= pHy - PAD && cHy + cand.h <= pHy + parent.h + PAD;
        if (!headContained) continue;
      }
      parent.pixels += cand.pixels;
      absorbed = true;
      break;
    }
    if (!absorbed) kept.push(cand);
  }
  return kept;
}

function capAndSortRegions(rawRegions, maxRegions = DEFAULT_MAX_REGIONS) {
  let selected = rawRegions;
  let omittedRegionCount = 0;
  if (rawRegions.length > maxRegions) {
    const structural = rawRegions
      .filter((r) => r.kind === 'inserted' || r.kind === 'added' || r.kind === 'removed')
      .sort((a, b) => (b.bandHeight || b.h) - (a.bandHeight || a.h) || a.y - b.y);
    const nonStruct = rawRegions.filter(
      (r) => r.kind !== 'inserted' && r.kind !== 'added' && r.kind !== 'removed',
    );
    const keptStruct = structural.slice(0, maxRegions);
    const budgetAfterStruct = maxRegions - keptStruct.length;
    const small = nonStruct
      .filter((r) => r.isSmall)
      .sort((a, b) => b.pixels - a.pixels || a.y - b.y);
    const normal = nonStruct
      .filter((r) => !r.isSmall)
      .sort((a, b) => b.pixels - a.pixels || a.y - b.y);
    const keptSmall = small.slice(0, Math.min(RESERVED_SMALL_SLOTS, budgetAfterStruct));
    const remainingSlots = budgetAfterStruct - keptSmall.length;
    const keptNormal = normal.slice(0, remainingSlots);
    const leftoverSlots = remainingSlots - keptNormal.length;
    const extraSmall =
      leftoverSlots > 0 ? small.slice(keptSmall.length, keptSmall.length + leftoverSlots) : [];
    selected = [...keptStruct, ...keptSmall, ...keptNormal, ...extraSmall];
    omittedRegionCount = rawRegions.length - selected.length;
  }

  selected.sort((a, b) => (a.headY ?? a.y) - (b.headY ?? b.y) || a.y - b.y || a.x - b.x);
  const regions = selected.map((r, idx) => ({ id: idx + 1, ...r }));
  return { regions, omittedRegionCount };
}

function rowDiffCount(baseRgba, by, headRgba, hy, width, tol) {
  let diff = 0;
  let bi = by * width * 4;
  let hi = hy * width * 4;
  for (let x = 0; x < width; x++) {
    if (
      Math.abs(baseRgba[bi] - headRgba[hi]) > tol ||
      Math.abs(baseRgba[bi + 1] - headRgba[hi + 1]) > tol ||
      Math.abs(baseRgba[bi + 2] - headRgba[hi + 2]) > tol
    ) {
      diff += 1;
    }
    bi += 4;
    hi += 4;
  }
  return diff;
}

function hashAndClassifyRows(rgba, width, height) {
  const hashes = new Uint32Array(height);
  const uniform = new Uint8Array(height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * width * 4;
    const r0 = rgba[rowStart];
    const g0 = rgba[rowStart + 1];
    const b0 = rgba[rowStart + 2];
    let isUni = 1;
    let h = 2166136261;
    for (let x = 0; x < width; x++) {
      const i = rowStart + x * 4;
      const r = rgba[i];
      const g = rgba[i + 1];
      const b = rgba[i + 2];
      if (isUni && (Math.abs(r - r0) > 4 || Math.abs(g - g0) > 4 || Math.abs(b - b0) > 4)) {
        isUni = 0;
      }
      // Quantize by >> 2 so tiny <= 3-unit compositor rounding shares identical anchor hashes
      h = Math.imul(h ^ (r >> 2), 16777619);
      h = Math.imul(h ^ (g >> 2), 16777619);
      h = Math.imul(h ^ (b >> 2), 16777619);
    }
    hashes[y] = h >>> 0;
    uniform[y] = isUni;
  }
  return { hashes, uniform };
}

function longestIncreasingAnchorSubsequence(pairs) {
  if (pairs.length <= 1) return pairs;
  const tails = [];
  const prev = new Int32Array(pairs.length).fill(-1);
  for (let i = 0; i < pairs.length; i++) {
    const hy = pairs[i].hy;
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pairs[tails[mid]].hy < hy) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[i] = tails[lo - 1];
    tails[lo] = i;
  }
  const out = [];
  let k = tails[tails.length - 1];
  while (k !== -1) {
    out.push(pairs[k]);
    k = prev[k];
  }
  out.reverse();
  return out;
}

function tightenInsertedBand(rgba, width, yStart, yEnd, refRgba = null, refY = -1) {
  // Prefer comparing column-by-column against a clean seam row in the opposite image
  // (strips page gutters, card borders, and inner card padding cleanly around inserted elements).
  const midX = Math.floor(width / 2);
  const bandTopMid = (yStart * width + midX) * 4;
  const bandBotMid = ((yEnd - 1) * width + midX) * 4;
  let chosenRefY = -1;
  if (refRgba && refY >= 0) {
    const candidates = refY > 0 ? [refY, refY - 1] : [refY];
    for (const cy of candidates) {
      const r0 = cy * width * 4;
      const mid = r0 + midX * 4;
      const mR = refRgba[mid];
      const mG = refRgba[mid + 1];
      const mB = refRgba[mid + 2];
      // Require candidate seam row interior to match either the top or bottom margin of the inserted band
      const matchesBandEdge =
        (Math.abs(mR - rgba[bandTopMid]) <= 8 &&
          Math.abs(mG - rgba[bandTopMid + 1]) <= 8 &&
          Math.abs(mB - rgba[bandTopMid + 2]) <= 8) ||
        (Math.abs(mR - rgba[bandBotMid]) <= 8 &&
          Math.abs(mG - rgba[bandBotMid + 1]) <= 8 &&
          Math.abs(mB - rgba[bandBotMid + 2]) <= 8);
      if (!matchesBandEdge) continue;
      let nonUniform = 0;
      for (let x = 0; x < width; x++) {
        const i = r0 + x * 4;
        if (
          Math.abs(refRgba[i] - mR) > 8 ||
          Math.abs(refRgba[i + 1] - mG) > 8 ||
          Math.abs(refRgba[i + 2] - mB) > 8
        ) {
          nonUniform += 1;
        }
      }
      if (nonUniform <= width * 0.25) {
        chosenRefY = cy;
        break;
      }
    }
  }

  const useRefRow = chosenRefY >= 0;
  const row0 = yStart * width * 4;
  const bgR = rgba[row0];
  const bgG = rgba[row0 + 1];
  const bgB = rgba[row0 + 2];
  const refRowBase = useRefRow ? chosenRefY * width * 4 : 0;
  let minX = width;
  let minY = yEnd;
  let maxX = -1;
  let maxY = -1;
  let pixels = 0;
  for (let y = yStart; y < yEnd; y++) {
    const rowBase = y * width * 4;
    for (let x = 0; x < width; x++) {
      const i = rowBase + x * 4;
      const rRef = useRefRow ? refRgba[refRowBase + x * 4] : bgR;
      const gRef = useRefRow ? refRgba[refRowBase + x * 4 + 1] : bgG;
      const bRef = useRefRow ? refRgba[refRowBase + x * 4 + 2] : bgB;
      if (
        Math.abs(rgba[i] - rRef) > 8 ||
        Math.abs(rgba[i + 1] - gRef) > 8 ||
        Math.abs(rgba[i + 2] - bRef) > 8
      ) {
        pixels += 1;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) {
    return { x: 0, y: yStart, w: width, h: Math.max(1, yEnd - yStart), pixels: 0 };
  }
  return {
    x: minX,
    y: minY,
    w: maxX - minX + 1,
    h: maxY - minY + 1,
    pixels,
  };
}

function clusterCellsIntoRegions(cells, cols, rows, extraFields) {
  const visited = new Set();
  const out = [];
  for (const [startKey, startCell] of cells.entries()) {
    if (visited.has(startKey)) continue;
    visited.add(startKey);
    const queue = [startCell];
    let head = 0;
    let pixels = 0;
    let minX = startCell.minX;
    let minY = startCell.minY;
    let maxX = startCell.maxX;
    let maxY = startCell.maxY;
    while (head < queue.length) {
      const cur = queue[head++];
      pixels += cur.count;
      if (cur.minX < minX) minX = cur.minX;
      if (cur.minY < minY) minY = cur.minY;
      if (cur.maxX > maxX) maxX = cur.maxX;
      if (cur.maxY > maxY) maxY = cur.maxY;
      const minCy = Math.max(0, cur.cy - MERGE_CELL_RADIUS);
      const maxCy = Math.min(rows - 1, cur.cy + MERGE_CELL_RADIUS);
      const minCx = Math.max(0, cur.cx - MERGE_CELL_RADIUS);
      const maxCx = Math.min(cols - 1, cur.cx + MERGE_CELL_RADIUS);
      for (let ny = minCy; ny <= maxCy; ny++) {
        const rowBase = ny * cols;
        for (let nx = minCx; nx <= maxCx; nx++) {
          const nKey = rowBase + nx;
          if (visited.has(nKey)) continue;
          const neighbor = cells.get(nKey);
          if (neighbor) {
            visited.add(nKey);
            queue.push(neighbor);
          }
        }
      }
    }
    const w = maxX - minX + 1;
    const h = maxY - minY + 1;
    out.push({
      x: minX,
      y: minY,
      w,
      h,
      pixels,
      isSmall: w < 24 && h < 24,
      isLikelyAntialias: pixels <= 5 && w <= 3 && h <= 3,
      kind: 'changed',
      ...extraFields(minY),
    });
  }
  return out;
}

/**
 * Deterministic Patience-style vertical-shift row matcher on Before & After PNGs.
 * Isolates inserted/removed vertical bands (e.g., new banners pushing lower content
 * down, or 1px internal modal shifts inside fixed-height frames) and compares
 * shifted matched segments at their offset so unchanged shifted content is NOT boxed.
 * Returns `null` when no vertical shift is present or match confidence is low.
 */
export function extractShiftAwareRegions({
  base,
  head,
  diffDims = null,
  changedPixels = 0,
  maxRegions = DEFAULT_MAX_REGIONS,
}) {
  if (!base || !head || base.width !== head.width || base.width <= 0 || base.height <= 0 || head.height <= 0) {
    return null;
  }
  const width = base.width;
  const bH = base.height;
  const hH = head.height;
  const minH = Math.min(bH, hH);
  const maxRowDiff = Math.max(2, Math.ceil(width * 0.015));

  // 1. Top-down prefix & bottom-up suffix matching (with tol=6 for Chromium compositor rounding)
  let topMatch = 0;
  while (topMatch < minH && rowDiffCount(base.rgba, topMatch, head.rgba, topMatch, width, SHIFT_ROW_TOL) <= 2) {
    topMatch += 1;
  }
  let botMatch = 0;
  const maxBot = minH - topMatch;
  while (
    botMatch < maxBot &&
    rowDiffCount(base.rgba, bH - 1 - botMatch, head.rgba, hH - 1 - botMatch, width, SHIFT_ROW_TOL) <= 2
  ) {
    botMatch += 1;
  }

  const segments = [];
  if (topMatch > 0) {
    segments.push({ baseY: 0, headY: 0, height: topMatch });
  }

  // 2. Patience-style unique non-uniform row anchors inside the unmatched middle
  const midBStart = topMatch;
  const midBEnd = bH - botMatch;
  const midHStart = topMatch;
  const midHEnd = hH - botMatch;

  const baseInfo = hashAndClassifyRows(base.rgba, width, bH);
  const headInfo = hashAndClassifyRows(head.rgba, width, hH);

  if (midBEnd > midBStart && midHEnd > midHStart) {
    const bCounts = new Map();
    const bFirst = new Map();
    for (let by = midBStart; by < midBEnd; by++) {
      if (baseInfo.uniform[by]) continue;
      const h = baseInfo.hashes[by];
      bCounts.set(h, (bCounts.get(h) || 0) + 1);
      if (!bFirst.has(h)) bFirst.set(h, by);
    }
    const hCounts = new Map();
    const hFirst = new Map();
    for (let hy = midHStart; hy < midHEnd; hy++) {
      if (headInfo.uniform[hy]) continue;
      const h = headInfo.hashes[hy];
      hCounts.set(h, (hCounts.get(h) || 0) + 1);
      if (!hFirst.has(h)) hFirst.set(h, hy);
    }

    const uniquePairs = [];
    for (const [h, cnt] of bCounts.entries()) {
      if (cnt === 1 && hCounts.get(h) === 1) {
        uniquePairs.push({ by: bFirst.get(h), hy: hFirst.get(h) });
      }
    }
    uniquePairs.sort((a, b) => a.by - b.by);
    const anchors = longestIncreasingAnchorSubsequence(uniquePairs);

    // Greedily extend anchors up & down without overlapping previous segments
    let curMinB = midBStart;
    let curMinH = midHStart;
    for (let i = 0; i < anchors.length; i++) {
      const a = anchors[i];
      if (a.by < curMinB || a.hy < curMinH) continue;
      // Guard against 32-bit FNV-1a hash collisions before extending an anchor
      if (rowDiffCount(base.rgba, a.by, head.rgba, a.hy, width, SHIFT_ROW_TOL) > maxRowDiff) continue;
      // Extend upward
      let sB = a.by;
      let sH = a.hy;
      while (
        sB > curMinB &&
        sH > curMinH &&
        rowDiffCount(base.rgba, sB - 1, head.rgba, sH - 1, width, SHIFT_ROW_TOL) <= maxRowDiff
      ) {
        sB -= 1;
        sH -= 1;
      }
      // Extend downward (up to next anchor or middle end)
      const nextLimB = i + 1 < anchors.length ? Math.min(midBEnd, anchors[i + 1].by) : midBEnd;
      const nextLimH = i + 1 < anchors.length ? Math.min(midHEnd, anchors[i + 1].hy) : midHEnd;
      let eB = a.by + 1;
      let eH = a.hy + 1;
      while (
        eB < nextLimB &&
        eH < nextLimH &&
        rowDiffCount(base.rgba, eB, head.rgba, eH, width, SHIFT_ROW_TOL) <= maxRowDiff
      ) {
        eB += 1;
        eH += 1;
      }
      segments.push({ baseY: sB, headY: sH, height: eB - sB });
      curMinB = eB;
      curMinH = eH;
    }
  }

  if (botMatch > 0) {
    segments.push({ baseY: bH - botMatch, headY: hH - botMatch, height: botMatch });
  }

  // Merge adjacent segments with identical offset (bridging <= 4px gaps)
  const mergedSegs = [];
  for (const seg of segments) {
    const prev = mergedSegs[mergedSegs.length - 1];
    if (
      prev &&
      seg.headY - seg.baseY === prev.headY - prev.baseY &&
      seg.baseY - (prev.baseY + prev.height) <= 4
    ) {
      prev.height = seg.baseY + seg.height - prev.baseY;
    } else {
      mergedSegs.push({ ...seg });
    }
  }

  // Check whether any real vertical shift occurred and whether match confidence >= 55%
  let hasShift = false;
  let primaryShiftDelta = 0;
  let primaryShiftRows = 0;
  let totalNonBlank = 0;
  let matchedNonBlank = 0;
  const matchedMask = new Uint8Array(bH);
  for (const seg of mergedSegs) {
    const dy = seg.headY - seg.baseY;
    if (dy !== 0 && seg.height >= 12) {
      hasShift = true;
      if (seg.height > primaryShiftRows) {
        primaryShiftRows = seg.height;
        primaryShiftDelta = dy;
      }
    }
    for (let y = seg.baseY; y < seg.baseY + seg.height; y++) matchedMask[y] = 1;
  }
  for (let y = 0; y < bH; y++) {
    if (!baseInfo.uniform[y]) {
      totalNonBlank += 1;
      if (matchedMask[y]) matchedNonBlank += 1;
    }
  }
  const confidence = totalNonBlank > 0 ? matchedNonBlank / totalNonBlank : 1;
  if (!hasShift || confidence < 0.55) {
    return null;
  }

  // 3. Emit inserted / removed bands for gaps between matched segments, and pixel-compare
  //    matched segments at their offset for any secondary modifications.
  const rawRegions = [];
  const insertedBands = [];
  const removedBands = [];
  const cols = Math.ceil(width / CELL_SIZE);
  const rowsMax = Math.ceil(Math.max(bH, hH) / CELL_SIZE);

  const addPixelDiffRegions = (bStart, hStart, bandH, dyForHead) => {
    if (bandH <= 0) return;
    const cells = new Map();
    for (let k = 0; k < bandH; k++) {
      const by = bStart + k;
      const hy = hStart + k;
      const cy = Math.floor(by / CELL_SIZE);
      const bRow = by * width * 4;
      const hRow = hy * width * 4;
      for (let x = 0; x < width; x++) {
        const bi = bRow + x * 4;
        const hi = hRow + x * 4;
        if (
          Math.abs(base.rgba[bi] - head.rgba[hi]) > SHIFT_PIXEL_DIFF_TOL ||
          Math.abs(base.rgba[bi + 1] - head.rgba[hi + 1]) > SHIFT_PIXEL_DIFF_TOL ||
          Math.abs(base.rgba[bi + 2] - head.rgba[hi + 2]) > SHIFT_PIXEL_DIFF_TOL
        ) {
          const cx = Math.floor(x / CELL_SIZE);
          const key = cy * cols + cx;
          const cell = cells.get(key);
          if (!cell) {
            cells.set(key, { cx, cy, count: 1, minX: x, minY: by, maxX: x, maxY: by });
          } else {
            cell.count += 1;
            if (x < cell.minX) cell.minX = x;
            if (by < cell.minY) cell.minY = by;
            if (x > cell.maxX) cell.maxX = x;
            if (by > cell.maxY) cell.maxY = by;
          }
        }
      }
    }
    if (cells.size > 0) {
      rawRegions.push(
        ...clusterCellsIntoRegions(cells, cols, rowsMax, (minY) =>
          dyForHead !== 0 ? { headY: minY + dyForHead } : {},
        ),
      );
    }
  };

  let prevBEnd = 0;
  let prevHEnd = 0;
  const sentinelSegs = [...mergedSegs, { baseY: bH, headY: hH, height: 0 }];

  for (const seg of sentinelSegs) {
    const bGapStart = prevBEnd;
    const bGapEnd = seg.baseY;
    const hGapStart = prevHEnd;
    const hGapEnd = seg.headY;
    const bGapLen = bGapEnd - bGapStart;
    const hGapLen = hGapEnd - hGapStart;

    if (bGapLen <= 4 && hGapLen >= 1) {
      const seamRefY = Math.min(bH - 1, Math.max(0, bGapStart));
      const box = tightenInsertedBand(head.rgba, width, hGapStart, hGapEnd, base.rgba, seamRefY);
      const region = {
        ...box,
        isSmall: box.w < 24 && box.h < 24,
        isLikelyAntialias: false,
        kind: 'inserted',
        baseSeamY: bGapStart,
        headY: box.y,
        bandHeight: hGapLen,
      };
      rawRegions.push(region);
      insertedBands.push({ seamY: bGapStart, height: hGapLen });
    } else if (hGapLen <= 4 && bGapLen >= 1) {
      const seamRefY = Math.min(hH - 1, Math.max(0, hGapStart));
      const box = tightenInsertedBand(base.rgba, width, bGapStart, bGapEnd, head.rgba, seamRefY);
      const region = {
        ...box,
        isSmall: box.w < 24 && box.h < 24,
        isLikelyAntialias: false,
        kind: 'removed',
        headSeamY: hGapStart,
        bandHeight: bGapLen,
      };
      rawRegions.push(region);
      removedBands.push({ seamY: hGapStart, height: bGapLen });
    } else if (bGapLen > 0 || hGapLen > 0) {
      const shared = Math.min(bGapLen, hGapLen);
      if (shared > 0) {
        addPixelDiffRegions(bGapStart, hGapStart, shared, hGapStart - bGapStart);
      }
      if (hGapLen - shared >= 1) {
        const seamRefY = Math.min(bH - 1, Math.max(0, bGapEnd));
        const box = tightenInsertedBand(head.rgba, width, hGapStart + shared, hGapEnd, base.rgba, seamRefY);
        rawRegions.push({
          ...box,
          isSmall: box.w < 24 && box.h < 24,
          isLikelyAntialias: false,
          kind: 'inserted',
          baseSeamY: bGapEnd,
          headY: box.y,
          bandHeight: hGapLen - shared,
        });
        insertedBands.push({ seamY: bGapEnd, height: hGapLen - shared });
      } else if (bGapLen - shared >= 1) {
        const seamRefY = Math.min(hH - 1, Math.max(0, hGapEnd));
        const box = tightenInsertedBand(base.rgba, width, bGapStart + shared, bGapEnd, head.rgba, seamRefY);
        rawRegions.push({
          ...box,
          isSmall: box.w < 24 && box.h < 24,
          isLikelyAntialias: false,
          kind: 'removed',
          headSeamY: hGapEnd,
          bandHeight: bGapLen - shared,
        });
        removedBands.push({ seamY: hGapEnd, height: bGapLen - shared });
      }
    }

    // Check for localized pixel modifications inside this matched segment (skipping 1px boundary seam)
    if (seg.height > 2) {
      const dy = seg.headY - seg.baseY;
      addPixelDiffRegions(seg.baseY + 1, seg.headY + 1, seg.height - 2, dy);
    }

    prevBEnd = seg.baseY + seg.height;
    prevHEnd = seg.headY + seg.height;
  }

  const mergedRegions = mergeNestedRegions(rawRegions);
  // Fail-safe: never return empty regions when Playwright reported changedPixels > 0
  if (mergedRegions.length === 0 && changedPixels > 0) {
    return null;
  }
  const { regions, omittedRegionCount } = capAndSortRegions(mergedRegions, maxRegions);

  const heightDeltaPx = hH - bH;
  const modifiedBelowSeam = (seamY) =>
    mergedRegions.filter((r) => r.kind === 'changed' && r.y >= seamY).length;
  let summary;
  let startY = topMatch;
  if (insertedBands.length === 1 && removedBands.length === 0) {
    startY = insertedBands[0].seamY;
    const modBelow = modifiedBelowSeam(startY);
    const tail =
      modBelow === 0
        ? 'no other changes detected below'
        : `shifted content also has ${modBelow} modified region${modBelow === 1 ? '' : 's'}`;
    summary = `1 block inserted (+${insertedBands[0].height} px at y = ${startY}) · ${tail}`;
  } else if (removedBands.length === 1 && insertedBands.length === 0) {
    startY = removedBands[0].seamY;
    const modBelow = modifiedBelowSeam(startY);
    const tail =
      modBelow === 0
        ? 'no other changes detected below'
        : `shifted content also has ${modBelow} modified region${modBelow === 1 ? '' : 's'}`;
    summary = `1 block removed (\u2212${removedBands[0].height} px at y = ${startY}) · ${tail}`;
  } else {
    const sign = primaryShiftDelta > 0 ? '+' : '\u2212';
    const absShift = Math.abs(primaryShiftDelta);
    summary =
      heightDeltaPx === 0
        ? `Content shifted ${sign}${absShift} px inside fixed frame`
        : `Layout shifted ${sign}${absShift} px from y = ${startY}`;
  }

  return {
    baseDims: { width, height: bH },
    headDims: { width, height: hH },
    diffDims: diffDims || { width, height: Math.max(bH, hH) },
    changedPixels,
    regions,
    omittedRegionCount,
    layoutShift: {
      detected: true,
      heightDeltaPx,
      shiftDeltaPx: primaryShiftDelta,
      startY,
      summary,
    },
  };
}

/**
 * Extracts diff regions directly from an in-memory PNG Buffer.
 */
export function extractDiffRegionsFromBuffer(
  diffPngBuffer,
  { baseDims = null, headDims = null, maxRegions = DEFAULT_MAX_REGIONS } = {},
) {
  const decoded = decodePngRgba(diffPngBuffer);
  return extractDiffRegionsFromRgba({
    ...decoded,
    baseDims,
    headDims,
    maxRegions,
  });
}

/**
 * Analyzes one visual capture (`primary` or `tall`) on disk.
 * Reads 24-byte IHDR dimensions for Base and Head PNGs; if `diffPath` exists,
 * tries shift-aware Before/After alignment first (isolating inserted/removed
 * blocks and shifted-unchanged regions) and falls back cleanly to Playwright's
 * `*--diff.png` red-pixel clustering.
 */
export function analyzeVisualDiffCapture({
  basePath = null,
  headPath = null,
  diffPath = null,
  maxRegions = DEFAULT_MAX_REGIONS,
}) {
  const baseDims = basePath ? readPngDimensions(basePath) : null;
  const headDims = headPath ? readPngDimensions(headPath) : null;

  if (!diffPath || !existsSync(diffPath)) {
    return {
      baseDims,
      headDims,
      diffDims: null,
      changedPixels: 0,
      regions: [],
      omittedRegionCount: 0,
      layoutShift: null,
    };
  }

  try {
    const diffBuf = readFileSync(diffPath);
    const diffResult = extractDiffRegionsFromBuffer(diffBuf, { baseDims, headDims, maxRegions });

    if (
      basePath &&
      headPath &&
      existsSync(basePath) &&
      existsSync(headPath) &&
      baseDims &&
      headDims &&
      baseDims.width === headDims.width
    ) {
      try {
        const baseDecoded = decodePngRgba(readFileSync(basePath));
        const headDecoded = decodePngRgba(readFileSync(headPath));
        const shiftAware = extractShiftAwareRegions({
          base: baseDecoded,
          head: headDecoded,
          diffDims: diffResult.diffDims,
          changedPixels: diffResult.changedPixels,
          maxRegions,
        });
        if (shiftAware) return shiftAware;
      } catch (shiftErr) {
        console.warn(
          `[visual-diff-regions] Shift-aware alignment fallback (${diffPath}): ${shiftErr instanceof Error ? shiftErr.message : String(shiftErr)}`,
        );
      }
    }

    return diffResult;
  } catch (err) {
    console.warn(
      `[visual-diff-regions] Failed to parse diff PNG (${diffPath}): ${err instanceof Error ? err.message : String(err)}`,
    );
    return {
      baseDims,
      headDims,
      diffDims: readPngDimensions(diffPath),
      changedPixels: 0,
      regions: [],
      omittedRegionCount: 0,
      layoutShift: null,
    };
  }
}
