export interface PngDims {
  width: number;
  height: number;
}

export interface DiffRegion {
  id: number;
  x: number;
  y: number;
  w: number;
  h: number;
  pixels: number;
  isSmall: boolean;
  isLikelyAntialias: boolean;
  kind: 'changed' | 'added' | 'removed' | 'inserted';
  headY?: number;
  baseSeamY?: number;
  headSeamY?: number;
  bandHeight?: number;
}

export interface LayoutShiftInfo {
  detected: boolean;
  heightDeltaPx: number;
  shiftDeltaPx?: number;
  startY: number;
  summary: string;
}

export interface DiffCaptureAnalysis {
  baseDims: PngDims | null;
  headDims: PngDims | null;
  diffDims: PngDims | null;
  changedPixels: number;
  regions: DiffRegion[];
  omittedRegionCount: number;
  layoutShift: LayoutShiftInfo | null;
}

export function readPngDimensionsFromBuffer(buf: Buffer): PngDims | null;
export function readPngDimensions(filePath: string | null | undefined): PngDims | null;
export function decodePngRgba(buf: Buffer): { width: number; height: number; rgba: Uint8Array };
export function mergeNestedRegions<T extends Omit<DiffRegion, 'id'>>(rawRegions: T[]): T[];
export function extractShiftAwareRegions(input: {
  base: { width: number; height: number; rgba: Uint8Array };
  head: { width: number; height: number; rgba: Uint8Array };
  diffDims?: PngDims | null;
  changedPixels?: number;
  maxRegions?: number;
}): DiffCaptureAnalysis | null;

export function extractDiffRegionsFromRgba(input: {
  width: number;
  height: number;
  rgba: Uint8Array;
  baseDims?: PngDims | null;
  headDims?: PngDims | null;
  maxRegions?: number;
}): DiffCaptureAnalysis;

export function extractDiffRegionsFromBuffer(
  diffPngBuffer: Buffer,
  options?: {
    baseDims?: PngDims | null;
    headDims?: PngDims | null;
    maxRegions?: number;
  },
): DiffCaptureAnalysis;

export function analyzeVisualDiffCapture(input: {
  basePath?: string | null;
  headPath?: string | null;
  diffPath?: string | null;
  maxRegions?: number;
}): DiffCaptureAnalysis;
