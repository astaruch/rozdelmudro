import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  RETENTION_MANIFEST_FILENAME,
  parseCliArgs,
  syncPagesTarget,
} from '../../scripts/sync-pages-assets.mjs';

const ROOT_DIR = resolve(process.cwd());
const MS_PER_DAY = 86_400_000;
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeTree(rootDir: string, files: Record<string, string>): void {
  for (const [relPath, content] of Object.entries(files)) {
    const fullPath = join(rootDir, ...relPath.split('/'));
    mkdirSync(dirname(fullPath), { recursive: true });
    writeFileSync(fullPath, content, 'utf8');
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('syncPagesTarget (GitHub Pages hashed asset retention)', () => {
  it('bootstraps a fresh target and stays a strict no-op on subsequent identical builds', () => {
    const src = makeTempDir('rm-src-');
    const dst = makeTempDir('rm-dst-');
    const t0 = Date.UTC(2026, 11, 1, 10, 0, 0);

    writeTree(src, {
      'index.html': '<html>v1</html>',
      'sw.js': '/* sw v1 */',
      'assets/index-AAA.js': 'console.log("v1")',
      'assets/encoders-AAA.js': 'export const qr = 1;',
    });

    const first = syncPagesTarget({ sourceDir: src, targetDir: dst, nowMs: t0 });
    expect(first.changed).toBe(true);
    expect(first.deployCount).toBe(1);
    expect(first.retainedAssets).toEqual([]);
    expect(existsSync(join(dst, RETENTION_MANIFEST_FILENAME))).toBe(true);

    const manifestAfterFirst = readFileSync(join(dst, RETENTION_MANIFEST_FILENAME), 'utf8');

    // Identical build 2 days later (e.g., docs-only commit) must touch zero files
    const second = syncPagesTarget({
      sourceDir: src,
      targetDir: dst,
      nowMs: t0 + 2 * MS_PER_DAY,
    });
    expect(second.changed).toBe(false);
    expect(second.deployCount).toBe(1);
    expect(second.writtenFiles).toEqual([]);
    expect(readFileSync(join(dst, RETENTION_MANIFEST_FILENAME), 'utf8')).toBe(manifestAfterFirst);
  });

  it('retains prior hashed assets across 5 deploys while mirroring non-asset deletions and pruning on deploy 7', () => {
    const dst = makeTempDir('rm-dst-');
    const t0 = Date.UTC(2026, 11, 1, 10, 0, 0);

    // Deploy 1 (includes a top-level file that will be removed in Deploy 2)
    const src1 = makeTempDir('rm-src1-');
    writeTree(src1, {
      'index.html': '<html>v1</html>',
      'legacy-top.txt': 'remove-me',
      'assets/index-D1.js': 'd1',
      'assets/encoders-D1.js': 'qr-d1',
    });
    expect(syncPagesTarget({ sourceDir: src1, targetDir: dst, nowMs: t0 }).deployCount).toBe(1);

    // Deploys 2..6: D1 hashed assets must remain present while legacy-top.txt is deleted immediately
    for (let deployNum = 2; deployNum <= 6; deployNum += 1) {
      const srcN = makeTempDir(`rm-src${deployNum}-`);
      writeTree(srcN, {
        'index.html': `<html>v${deployNum}</html>`,
        [`assets/index-D${deployNum}.js`]: `d${deployNum}`,
        [`assets/encoders-D${deployNum}.js`]: `qr-d${deployNum}`,
      });
      const res = syncPagesTarget({
        sourceDir: srcN,
        targetDir: dst,
        nowMs: t0 + deployNum * MS_PER_DAY,
      });
      expect(res.changed).toBe(true);
      expect(res.deployCount).toBe(deployNum);
      expect(existsSync(join(dst, 'legacy-top.txt'))).toBe(false);
      expect(existsSync(join(dst, 'assets/encoders-D1.js'))).toBe(true);
      expect(res.prunedAssets).toEqual([]);
    }

    // Deploy 7: (7 - 1) = 6 > 5 -> D1 assets are pruned, while D2..D6 remain retained
    const src7 = makeTempDir('rm-src7-');
    writeTree(src7, {
      'index.html': '<html>v7</html>',
      'assets/index-D7.js': 'd7',
      'assets/encoders-D7.js': 'qr-d7',
    });
    const res7 = syncPagesTarget({
      sourceDir: src7,
      targetDir: dst,
      nowMs: t0 + 7 * MS_PER_DAY,
    });
    expect(res7.deployCount).toBe(7);
    expect(res7.prunedAssets).toEqual(['assets/encoders-D1.js', 'assets/index-D1.js']);
    expect(existsSync(join(dst, 'assets/encoders-D1.js'))).toBe(false);
    expect(existsSync(join(dst, 'assets/encoders-D2.js'))).toBe(true);
    expect(existsSync(join(dst, 'assets/encoders-D7.js'))).toBe(true);
  });

  it('prunes unreferenced assets older than 30 days even if fewer than 5 deploys elapsed', () => {
    const src1 = makeTempDir('rm-src1-');
    const src2 = makeTempDir('rm-src2-');
    const dst = makeTempDir('rm-dst-');
    const t0 = Date.UTC(2026, 10, 1, 10, 0, 0);

    writeTree(src1, {
      'index.html': '<html>v1</html>',
      'assets/encoders-OLD.js': 'old',
    });
    syncPagesTarget({ sourceDir: src1, targetDir: dst, nowMs: t0 });

    writeTree(src2, {
      'index.html': '<html>v2</html>',
      'assets/encoders-NEW.js': 'new',
    });
    const res2 = syncPagesTarget({
      sourceDir: src2,
      targetDir: dst,
      nowMs: t0 + 1 * MS_PER_DAY,
    });
    expect(res2.retainedAssets).toEqual(['assets/encoders-OLD.js']);

    // 31 days after OLD was last active, an unchanged build still prunes the expired OLD asset
    const resExpired = syncPagesTarget({
      sourceDir: src2,
      targetDir: dst,
      nowMs: t0 + 31 * MS_PER_DAY,
    });
    expect(resExpired.changed).toBe(true);
    expect(resExpired.prunedAssets).toEqual(['assets/encoders-OLD.js']);
    expect(existsSync(join(dst, 'assets/encoders-OLD.js'))).toBe(false);
    expect(existsSync(join(dst, 'assets/encoders-NEW.js'))).toBe(true);
  });

  it('preserves pre-existing legacy live assets when transitioning from rsync --delete', () => {
    const src = makeTempDir('rm-src-');
    const dst = makeTempDir('rm-dst-');
    const t0 = Date.UTC(2026, 11, 15, 10, 0, 0);

    // Pre-existing deployed subfolder without .rm-asset-retention.json
    writeTree(dst, {
      'index.html': '<html>legacy</html>',
      'assets/encoders-LEGACY.js': 'legacy-qr',
    });
    writeTree(src, {
      'index.html': '<html>next</html>',
      'assets/encoders-NEXT.js': 'next-qr',
    });

    const res = syncPagesTarget({ sourceDir: src, targetDir: dst, nowMs: t0 });
    expect(res.changed).toBe(true);
    expect(res.retainedAssets).toEqual(['assets/encoders-LEGACY.js']);
    expect(existsSync(join(dst, 'assets/encoders-LEGACY.js'))).toBe(true);
    expect(existsSync(join(dst, 'assets/encoders-NEXT.js'))).toBe(true);
  });

  it('immediately deletes all unreferenced assets when purgeOldAssets is true', () => {
    const src1 = makeTempDir('rm-src1-');
    const src2 = makeTempDir('rm-src2-');
    const dst = makeTempDir('rm-dst-');
    const t0 = Date.UTC(2026, 11, 1, 10, 0, 0);

    writeTree(src1, {
      'index.html': '<html>v1</html>',
      'assets/encoders-V1.js': 'v1',
    });
    syncPagesTarget({ sourceDir: src1, targetDir: dst, nowMs: t0 });

    writeTree(src2, {
      'index.html': '<html>v2</html>',
      'assets/encoders-V2.js': 'v2',
    });
    syncPagesTarget({ sourceDir: src2, targetDir: dst, nowMs: t0 + MS_PER_DAY });
    expect(existsSync(join(dst, 'assets/encoders-V1.js'))).toBe(true);

    const purged = syncPagesTarget({
      sourceDir: src2,
      targetDir: dst,
      purgeOldAssets: true,
      nowMs: t0 + 2 * MS_PER_DAY,
    });
    expect(purged.changed).toBe(true);
    expect(purged.prunedAssets).toEqual(['assets/encoders-V1.js']);
    expect(existsSync(join(dst, 'assets/encoders-V1.js'))).toBe(false);
    expect(existsSync(join(dst, 'assets/encoders-V2.js'))).toBe(true);
  });

  it('fails closed on symlinks or spoofed retention manifest files', () => {
    const src = makeTempDir('rm-src-');
    const dst = makeTempDir('rm-dst-');
    writeTree(src, { 'index.html': '<html>ok</html>' });
    symlinkSync('/etc/hosts', join(src, 'evil-link'));

    expect(() => syncPagesTarget({ sourceDir: src, targetDir: dst })).toThrow(/symlink/i);

    const srcSpoof = makeTempDir('rm-src-spoof-');
    writeTree(srcSpoof, {
      'index.html': '<html>ok</html>',
      [RETENTION_MANIFEST_FILENAME]: '{}',
    });
    expect(() => syncPagesTarget({ sourceDir: srcSpoof, targetDir: dst })).toThrow(/reserved/i);
  });

  it('parses CLI flags cleanly and rejects unknown flags', () => {
    const parsed = parseCliArgs([
      '--source',
      './dist-artifact',
      '--target',
      './pages-repo/rozdelmudro',
      '--max-deploys',
      '5',
      '--max-days',
      '30',
      '--purge-old-assets',
    ]);
    expect(parsed).toEqual({
      sourceDir: './dist-artifact',
      targetDir: './pages-repo/rozdelmudro',
      maxRetainedDeploys: 5,
      maxRetainedDays: 30,
      purgeOldAssets: true,
    });
    expect(() => parseCliArgs(['--unknown'])).toThrow(/Unknown argument/);
  });

  it('keeps deploy-pages.yml npm-free in deploy, SHA-pinned, and wired with safe PURGE_OLD_ASSETS env', () => {
    const pagesYml = readFileSync(
      resolve(ROOT_DIR, '.github/workflows/deploy-pages.yml'),
      'utf8',
    );
    expect(pagesYml).toContain('purge_old_assets:');
    expect(pagesYml).toContain("PURGE_OLD_ASSETS: ${{ inputs.purge_old_assets == true && 'true' || 'false' }}");
    expect(pagesYml).toContain('name: pages-sync-script');
    expect(pagesYml).toContain('node ./deploy-tools/sync-pages-assets.mjs');
    expect(pagesYml).not.toContain('--delete ./dist-artifact/');
    expect(pagesYml).not.toContain('--delete ./dist-financesplit-artifact/');

    const deploySectionIdx = pagesYml.indexOf('\n  deploy:\n');
    expect(deploySectionIdx).toBeGreaterThan(-1);
    const deployJobYml = pagesYml.slice(deploySectionIdx);
    expect(deployJobYml).not.toMatch(/\bnpm\b/);
    expect(deployJobYml).not.toMatch(/\bnpx\b/);
  });
});
