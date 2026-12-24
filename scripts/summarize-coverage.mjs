#!/usr/bin/env node
/**
 * scripts/summarize-coverage.mjs
 *
 * Groups Vitest coverage-summary.json into refactor-stable directory buckets
 * (keeping src/i18n separate so copy-helper functions do not skew code-logic %),
 * prints a Markdown summary table, and lists the top 10 non-i18n files by
 * uncovered branch count.
 */
import { existsSync, readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';

const ROOT_DIR = process.cwd();
const SUMMARY_PATH = resolve(ROOT_DIR, 'coverage', 'coverage-summary.json');

const BUCKET_ORDER = [
  'src/domain',
  'src/sync',
  'src/storage',
  'src/components',
  'src/components/ui',
  'src/App.tsx',
  'src/app-infra',
  'functions/src',
  'src/i18n',
];

function classifyFile(relPath) {
  if (relPath.startsWith('src/domain/')) return 'src/domain';
  if (relPath.startsWith('src/sync/')) return 'src/sync';
  if (relPath.startsWith('src/storage/')) return 'src/storage';
  if (relPath.startsWith('src/components/ui/')) return 'src/components/ui';
  if (relPath.startsWith('src/components/')) return 'src/components';
  if (relPath === 'src/App.tsx') return 'src/App.tsx';
  if (relPath.startsWith('functions/src/')) return 'functions/src';
  if (relPath.startsWith('src/i18n/')) return 'src/i18n';
  return 'src/app-infra';
}

function emptyBucket() {
  return {
    files: 0,
    lines: { covered: 0, total: 0 },
    functions: { covered: 0, total: 0 },
    branches: { covered: 0, total: 0 },
  };
}

function addEntry(bucket, entry) {
  bucket.files += 1;
  bucket.lines.covered += entry.lines.covered;
  bucket.lines.total += entry.lines.total;
  bucket.functions.covered += entry.functions.covered;
  bucket.functions.total += entry.functions.total;
  bucket.branches.covered += entry.branches.covered;
  bucket.branches.total += entry.branches.total;
}

function formatMetric(metric) {
  if (metric.total === 0) return '— (0/0)';
  const pct = ((metric.covered / metric.total) * 100).toFixed(1);
  return `${pct}% (${metric.covered}/${metric.total})`;
}

function formatRow(label, bucket) {
  const uncoveredBranches = bucket.branches.total - bucket.branches.covered;
  return `| \`${label}\` | ${bucket.files} | ${formatMetric(bucket.lines)} | ${formatMetric(bucket.functions)} | ${formatMetric(bucket.branches)} | ${uncoveredBranches} |`;
}

function main() {
  if (!existsSync(SUMMARY_PATH)) {
    console.error(`[coverage] Missing ${SUMMARY_PATH}. Run "npm run test:coverage" first.`);
    process.exit(1);
  }

  const raw = JSON.parse(readFileSync(SUMMARY_PATH, 'utf8'));
  const buckets = new Map(BUCKET_ORDER.map((name) => [name, emptyBucket()]));
  const totalExclI18n = emptyBucket();
  const totalAll = emptyBucket();
  const fileRows = [];

  for (const [absPath, entry] of Object.entries(raw)) {
    if (absPath === 'total') continue;
    const relPath = relative(ROOT_DIR, absPath).split('\\').join('/');
    const bucketName = classifyFile(relPath);
    addEntry(buckets.get(bucketName), entry);
    addEntry(totalAll, entry);
    if (bucketName !== 'src/i18n') {
      addEntry(totalExclI18n, entry);
      const uncoveredBranches = entry.branches.total - entry.branches.covered;
      fileRows.push({
        relPath,
        uncoveredBranches,
        branchPct: entry.branches.total === 0 ? 100 : (entry.branches.covered / entry.branches.total) * 100,
        branchesCovered: entry.branches.covered,
        branchesTotal: entry.branches.total,
        linePct: entry.lines.total === 0 ? 100 : (entry.lines.covered / entry.lines.total) * 100,
        linesCovered: entry.lines.covered,
        linesTotal: entry.lines.total,
      });
    }
  }

  console.log('\n### Vitest v8 Coverage by Area\n');
  console.log('| Area | Files | Lines | Functions | Branches | Uncovered Branches |');
  console.log('| :--- | ---: | ---: | ---: | ---: | ---: |');
  for (const name of BUCKET_ORDER) {
    const bucket = buckets.get(name);
    if (bucket.files > 0) console.log(formatRow(name, bucket));
  }
  console.log(formatRow('Total (excl. i18n)', totalExclI18n));
  console.log(formatRow('Total (all)', totalAll));

  fileRows.sort((a, b) => {
    if (b.uncoveredBranches !== a.uncoveredBranches) {
      return b.uncoveredBranches - a.uncoveredBranches;
    }
    return a.relPath.localeCompare(b.relPath);
  });

  console.log('\n### Top 10 Files by Uncovered Branches (excl. `src/i18n`)\n');
  console.log('| File | Uncovered Branches | Branches | Lines |');
  console.log('| :--- | ---: | ---: | ---: |');
  for (const row of fileRows.slice(0, 10)) {
    const branchText =
      row.branchesTotal === 0
        ? '— (0/0)'
        : `${row.branchPct.toFixed(1)}% (${row.branchesCovered}/${row.branchesTotal})`;
    const lineText =
      row.linesTotal === 0
        ? '— (0/0)'
        : `${row.linePct.toFixed(1)}% (${row.linesCovered}/${row.linesTotal})`;
    console.log(`| \`${row.relPath}\` | ${row.uncoveredBranches} | ${branchText} | ${lineText} |`);
  }
  console.log('');
}

main();
