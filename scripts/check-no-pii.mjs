#!/usr/bin/env node
/**
 * scripts/check-no-pii.mjs
 *
 * Scans tracked/untracked project files AND Git commit metadata/history to ensure
 * zero private keys, API secrets, real email addresses, non-synthetic IBANs,
 * or non-synthetic phone numbers can ever be committed to the public repository.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Explicitly documented synthetic test/documentation placeholders ONLY */
const ALLOWLISTED_STRINGS = new Set([
  'SK8911000000002612345678',
  'SK8975000000000012345671',
  'SK3112000000198742637541',
  'CZ6508000000192000145399',
  'DE89370400440532013000',
  'AT611904300234573201',
  'CH9300762011623852957',
  '+41791234567',
  '+41790000000',
  'firebase-deployer@<project>.iam.gserviceaccount.com',
  'firebase-deployer@example-project.iam.gserviceaccount.com',
  'git@github.com',
  'test@example.com',
  'user@example.com',
]);

const ISO_IBAN_PREFIXES = new Set([
  'AD', 'AE', 'AL', 'AT', 'AZ', 'BA', 'BE', 'BG', 'BH', 'BR', 'BY', 'CH', 'CR', 'CY', 'CZ',
  'DE', 'DK', 'DO', 'EE', 'EG', 'ES', 'FI', 'FO', 'FR', 'GB', 'GE', 'GI', 'GL', 'GR', 'GT',
  'HR', 'HU', 'IE', 'IL', 'IQ', 'IS', 'IT', 'JO', 'KW', 'KZ', 'LB', 'LC', 'LI', 'LT', 'LU',
  'LV', 'MC', 'MD', 'ME', 'MK', 'MR', 'MT', 'MU', 'NL', 'NO', 'PK', 'PL', 'PS', 'PT', 'QA',
  'RO', 'RS', 'SA', 'SC', 'SD', 'SE', 'SI', 'SK', 'SM', 'ST', 'SV', 'TL', 'TN', 'TR', 'UA',
  'VA', 'VG', 'XK',
]);

const GIT_MAX_BUFFER_BYTES = 32 * 1024 * 1024;

const BINARY_EXTENSIONS = /\.(png|jpg|jpeg|gif|webp|ico|woff2?|ttf|eot)$/i;

export function scanTextForPiiOrSecrets(content, filePath = '<memory>') {
  const findings = [];

  // 1. Private keys, OAuth client secrets, GitHub PATs, Google API keys, Firebase CI tokens
  if (/-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/.test(content)) {
    findings.push(`${filePath}: Contains a PEM/PGP private key block`);
  }
  if (/"private_key"\s*:\s*"-----BEGIN/.test(content)) {
    findings.push(`${filePath}: Contains a GCP service-account private_key JSON field`);
  }
  if (/1\/\/[0-9A-Za-z_-]{40,}/.test(content)) {
    findings.push(`${filePath}: Contains a Firebase OAuth refresh token (FIREBASE_TOKEN)`);
  }
  if (/\bAIza[0-9A-Za-z_-]{35}\b/.test(content)) {
    findings.push(`${filePath}: Contains a hardcoded Google/Firebase API key (AIza...)`);
  }
  if (/\bGOCSPX-[0-9A-Za-z_-]{24,}\b/.test(content)) {
    findings.push(`${filePath}: Contains a Google OAuth client secret (GOCSPX-...)`);
  }
  if (/\b(?:gh[pousr]_[A-Za-z0-9_]{36,}|github_pat_[A-Za-z0-9_]{22,})\b/.test(content)) {
    findings.push(`${filePath}: Contains a GitHub Personal Access Token`);
  }

  // 2. Email addresses (allow only GitHub noreply, @example.com/.org, and explicit synthetic placeholders)
  const emailRegex =
    /\b[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,24}\b/g;
  for (const match of content.matchAll(emailRegex)) {
    const email = match[0];
    const lower = email.toLowerCase();
    if (
      !ALLOWLISTED_STRINGS.has(email) &&
      lower !== 'noreply@github.com' &&
      lower !== 'support@github.com' && // Dependabot Signed-off-by trailer
      !lower.endsWith('@users.noreply.github.com') &&
      !lower.endsWith('@example.com') &&
      !lower.endsWith('@example.org')
    ) {
      findings.push(`${filePath}: Potential email address detected: "${email}"`);
    }
  }

  // 3. Case-insensitive / space-or-hyphen separated IBAN candidates
  const ibanCandidateRegex = /\b[A-Za-z]{2}\d{2}(?:[ -]?[A-Za-z0-9]{4}){3,7}(?:[ -]?[A-Za-z0-9]{1,4})?\b/g;
  for (const match of content.matchAll(ibanCandidateRegex)) {
    const normalized = match[0].replace(/[\s-]+/g, '').toUpperCase();
    const country = normalized.slice(0, 2);
    if (
      ISO_IBAN_PREFIXES.has(country) &&
      normalized.length >= 15 &&
      normalized.length <= 34 &&
      !ALLOWLISTED_STRINGS.has(normalized)
    ) {
      findings.push(`${filePath}: Non-allowlisted IBAN pattern detected: "${match[0]}"`);
    }
  }

  // 4. Swiss (+41 / 0041) and SK/CZ (+421 / 00421 / +420 / 00420) phone numbers
  const phoneRegex = /(?:(?:\+|00)(?:41|421|420))(?:\s*\(0\))?(?:[\s./\u00A0-]?\d){9}\b/g;
  for (const match of content.matchAll(phoneRegex)) {
    const normalized = match[0]
      .replace(/\s*\(0\)/, '')
      .replace(/[\s./\u00A0-]+/g, '')
      .replace(/^00/, '+');
    if (!ALLOWLISTED_STRINGS.has(normalized)) {
      findings.push(`${filePath}: Non-allowlisted phone number detected: "${match[0]}"`);
    }
  }

  return findings;
}

function runCli() {
  const rootDir = resolve(process.cwd());
  const raw = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
    cwd: rootDir,
    encoding: 'utf8',
    maxBuffer: GIT_MAX_BUFFER_BYTES,
  });
  const files = raw
    .split('\n')
    .map((f) => f.trim())
    .filter((f) => f && !/(^|\/)package-lock\.json$/.test(f) && !BINARY_EXTENSIONS.test(f));

  const allFindings = [];
  for (const relPath of files) {
    const absPath = resolve(rootDir, relPath);
    if (!existsSync(absPath)) continue;
    try {
      if (!lstatSync(absPath).isFile()) continue;
    } catch {
      continue;
    }
    const content = readFileSync(absPath, 'utf8');
    allFindings.push(...scanTextForPiiOrSecrets(content, relPath));
  }

  // Also scan Git commit author/committer emails and commit messages.
  // In CI, scan HEAD history so an unmerged remote branch cannot block unrelated deploys;
  // locally, scan --all to catch stray commits across all local/remote branches.
  let scannedHistory = false;
  const logRange = process.env.CI === 'true' ? 'HEAD' : '--all';
  let hasCommits = false;
  if (logRange === 'HEAD') {
    try {
      execFileSync('git', ['rev-parse', '--verify', 'HEAD'], {
        cwd: rootDir,
        encoding: 'utf8',
        stdio: ['ignore', 'ignore', 'ignore'],
      });
      hasCommits = true;
    } catch {
      // Repository has zero commits on HEAD yet
    }
  } else {
    const revCheck = execFileSync('git', ['rev-list', '-n', '1', '--all'], {
      cwd: rootDir,
      encoding: 'utf8',
      maxBuffer: GIT_MAX_BUFFER_BYTES,
    });
    hasCommits = Boolean(revCheck.trim());
  }
  if (hasCommits) {
    scannedHistory = true;
    const logMeta = execFileSync('git', ['log', logRange, '--format=%H %an %ae %cn %ce %B'], {
      cwd: rootDir,
      encoding: 'utf8',
      maxBuffer: GIT_MAX_BUFFER_BYTES,
    });
    if (logMeta.trim()) {
      allFindings.push(...scanTextForPiiOrSecrets(logMeta, '<git-commit-history-metadata>'));
    }
  }

  if (allFindings.length > 0) {
    console.error('PII / Secret Hygiene Check FAILED:');
    for (const f of allFindings) {
      console.error(`  - ${f}`);
    }
    process.exit(1);
  }
  if (scannedHistory) {
    console.log(
      `PII / Secret Hygiene Check passed across ${files.length} files + Git commit history.`,
    );
  } else {
    console.log(
      `PII / Secret Hygiene Check passed across ${files.length} files (no commits yet; Git history not scanned).`,
    );
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  runCli();
}
