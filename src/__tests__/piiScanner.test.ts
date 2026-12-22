import { describe, expect, it } from 'vitest';
import { scanTextForPiiOrSecrets } from '../../scripts/check-no-pii.mjs';

describe('PII & Secret Hygiene Scanner', () => {
  it('passes clean TypeScript code, GitHub noreply emails, and documented synthetic placeholders', () => {
    const clean = `
      const sampleIban = 'SK89 1100 0000 0026 1234 5678';
      const samplePhone = '+41 79 123 45 67';
      const docsEmail = 'test@example.com';
      const noreply = '12345+astaruch@users.noreply.github.com';
      const githubWebMergeCommitter = 'noreply@github.com';
    `;
    expect(scanTextForPiiOrSecrets(clean, 'sample.ts')).toEqual([]);
  });

  it('flags lowercase/hyphenated IBANs, 0041/(0) phones, personal emails, API keys, PATs, and PEM blocks', () => {
    const fakeEmail = ['sample.person', 'mailprovider.invalid'].join('@');
    const lowerHyphenIban = ['sk68', '0720', '0002', '8919', '8742', '6353'].join('-');
    const trunkTwint = ['0041', '(0)78', '987.65.43'].join(' ');
    const fakePem = ['-----BEGIN ENCRYPTED ', 'PRIVATE KEY-----'].join('');
    const fakeApiKey = ['AIza', 'SyA12345678901234567890123456789012'].join('');
    const fakePat = ['ghp_', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'].join('');

    const leaked = [fakeEmail, lowerHyphenIban, trunkTwint, fakePem, fakeApiKey, fakePat].join('\n');
    const findings = scanTextForPiiOrSecrets(leaked, 'leaked.ts');
    expect(findings.length).toBe(6);
  });

  it('allows Dependabot commit headers and Signed-off-by trailer while still flagging arbitrary @github.com emails', () => {
    const dependabotCommit = `
      dependabot[bot] 49699333+dependabot[bot]@users.noreply.github.com
      GitHub noreply@github.com
      Bump firebase from 13.4.0 to 13.5.1

      Signed-off-by: dependabot[bot] <support@github.com>
    `;
    expect(scanTextForPiiOrSecrets(dependabotCommit, '<git-commit-history-metadata>')).toEqual([]);

    const arbitraryGithubEmail = ['person', 'github.com'].join('@');
    const findings = scanTextForPiiOrSecrets(arbitraryGithubEmail, 'sample.ts');
    expect(findings.length).toBe(1);
    expect(findings[0]).toContain(arbitraryGithubEmail);
  });
});
