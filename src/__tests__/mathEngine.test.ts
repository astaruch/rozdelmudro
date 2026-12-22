/**
 * src/__tests__/mathEngine.test.ts
 *
 * Comprehensive Vitest suite for Phase 1 Core Financial Math Engine:
 * - Zero-`eval` recursive-descent AST expression parser & multi-separator rejection
 * - 0-decimal (HUF/JPY) vs 2-decimal (EUR/CHF/CZK/PLN/GBP/USD) currency & FX math
 * - Hamilton (Largest Remainder) splits, FNV-1a deterministic tie-breaking & negative-split defense
 * - `isSoloExpense`, PR #2 settlement exclusion from `Spent` / `Paid`, and greedy Min-Cash-Flow solver
 */

import { describe, expect, it } from 'vitest';
import {
  MAX_EXPRESSION_LENGTH,
  MAX_MINOR_AMOUNT,
  MAX_PAREN_DEPTH,
  MathEngineError,
  apportionSplitsMinorUnits,
  computeTripBalances,
  convertMinorUnitsWithFx,
  evaluateAmountExpressionToMinor,
  evaluateExpression,
  fnv1a32,
  formatMinorUnits,
  getCurrencyDecimals,
  isSoloExpense,
  isSupportedCurrency,
  majorNumberToMinor,
  minorToMajorNumber,
  solveMinCashFlowSettlements,
  tryApportionSplitsMinorUnits,
  type LedgerExpenseInput,
} from '../domain/math';

describe('expressionParser — safe recursive-descent AST math', () => {
  it('evaluates standard arithmetic with operator precedence and associativity', () => {
    const r1 = evaluateExpression('2 + 3 * 4');
    expect(r1.ok && r1.value).toBe(14);

    const r2 = evaluateExpression('(2 + 3) * 4');
    expect(r2.ok && r2.value).toBe(20);

    // Left-associative subtraction & division
    const r3 = evaluateExpression('20 - 5 - 3');
    expect(r3.ok && r3.value).toBe(12);

    const r4 = evaluateExpression('100 / 5 / 2');
    expect(r4.ok && r4.value).toBe(10);
  });

  it('normalizes single comma or dot decimal separators including fuel/intermediate decimals', () => {
    const mixed = evaluateExpression('12,50 + 4.5');
    expect(mixed.ok && mixed.value).toBe(17);

    // Slovak/EU 3-decimal fuel price (e.g. 40 L * 1,649 €/L) and intermediate 4-decimal math
    const fuel = evaluateExpression('40 * 1,649');
    expect(fuel.ok && fuel.value).toBeCloseTo(65.96, 8);

    const intermediate = evaluateExpression('10 * 0,3333 + 10 * 0.3333');
    expect(intermediate.ok && intermediate.value).toBeCloseTo(6.666, 8);

    const leadingSep = evaluateExpression(',5 + .25');
    expect(leadingSep.ok && leadingSep.value).toBe(0.75);
  });

  it('supports unary +/- chains and mobile math bar Unicode operators (×, ÷, −)', () => {
    const unary = evaluateExpression('-5 + +12 - -3');
    expect(unary.ok && unary.value).toBe(10);

    const unicodeOps = evaluateExpression('50 − 10 × 2 + 9 ÷ 3');
    expect(unicodeOps.ok && unicodeOps.value).toBe(33);
  });

  it('strictly rejects ambiguous multi-separator numbers (1,200.50, 1.200,50, 1,200,000, 1.2.3)', () => {
    const ambiguousCases = [
      '1,200.50',
      '1.200,50',
      '1,200,000',
      '1.200.000',
      '1.2.3',
      '12..5',
      '12,,5',
      '12.,5',
      '10 + 1,200.50',
    ];

    for (const expr of ambiguousCases) {
      const res = evaluateExpression(expr);
      expect(res.ok, `Expected "${expr}" to fail`).toBe(false);
      if (!res.ok) {
        expect(res.code).toBe('AMBIGUOUS_NUMBER');
      }
    }
  });

  it('rejects Swiss apostrophes, space-grouped thousands, scientific notation, and code injection', () => {
    const invalidInputs = [
      "1'200.50",
      '1 200,50',
      '1e5',
      '0x10',
      'Infinity',
      'NaN',
      'alert(1)',
      'constructor',
      '2 ** 3',
    ];

    for (const expr of invalidInputs) {
      const res = evaluateExpression(expr);
      expect(res.ok, `Expected "${expr}" to be rejected`).toBe(false);
    }
  });

  it('enforces max length (120 chars) and max parenthesis nesting depth (16)', () => {
    const exact120 = '1+' + '1+'.repeat(58) + '10';
    expect(exact120.length).toBe(MAX_EXPRESSION_LENGTH);
    const ok120 = evaluateExpression(exact120);
    expect(ok120.ok && ok120.value).toBe(69);

    const tooLong121 = exact120 + '0';
    expect(tooLong121.length).toBe(MAX_EXPRESSION_LENGTH + 1);
    const fail121 = evaluateExpression(tooLong121);
    expect(fail121).toEqual(expect.objectContaining({ ok: false, code: 'MAX_LENGTH_EXCEEDED' }));

    const depth16 = '('.repeat(MAX_PAREN_DEPTH) + '42' + ')'.repeat(MAX_PAREN_DEPTH);
    const okDepth16 = evaluateExpression(depth16);
    expect(okDepth16.ok && okDepth16.value).toBe(42);

    const depth17 = '('.repeat(MAX_PAREN_DEPTH + 1) + '42' + ')'.repeat(MAX_PAREN_DEPTH + 1);
    const failDepth17 = evaluateExpression(depth17);
    expect(failDepth17).toEqual(expect.objectContaining({ ok: false, code: 'MAX_DEPTH_EXCEEDED' }));
  });

  it('guards division by zero, malformed/trailing operators, unmatched parens, and MAX_SAFE_INTEGER', () => {
    expect(evaluateExpression('10 / 0')).toEqual(
      expect.objectContaining({ ok: false, code: 'DIVISION_BY_ZERO' }),
    );
    expect(evaluateExpression('25 / (10 - 2 * 5)')).toEqual(
      expect.objectContaining({ ok: false, code: 'DIVISION_BY_ZERO' }),
    );
    expect(evaluateExpression('')).toEqual(
      expect.objectContaining({ ok: false, code: 'EMPTY_EXPRESSION' }),
    );
    expect(evaluateExpression('   ')).toEqual(
      expect.objectContaining({ ok: false, code: 'EMPTY_EXPRESSION' }),
    );
    expect(evaluateExpression('12 +')).toEqual(
      expect.objectContaining({ ok: false, code: 'TRAILING_OPERATOR' }),
    );
    expect(evaluateExpression('* 5')).toEqual(
      expect.objectContaining({ ok: false, code: 'UNEXPECTED_TOKEN' }),
    );
    expect(evaluateExpression('12,')).toEqual(
      expect.objectContaining({ ok: false, code: 'MALFORMED_NUMBER' }),
    );
    expect(evaluateExpression('()')).toEqual(
      expect.objectContaining({ ok: false, code: 'UNEXPECTED_TOKEN' }),
    );
    expect(evaluateExpression('(1 + 2')).toEqual(
      expect.objectContaining({ ok: false, code: 'UNMATCHED_PAREN' }),
    );
    expect(evaluateExpression('1 + 2)')).toEqual(
      expect.objectContaining({ ok: false, code: 'UNMATCHED_PAREN' }),
    );
    expect(evaluateExpression('9007199254740991 * 2')).toEqual(
      expect.objectContaining({ ok: false, code: 'OVERFLOW' }),
    );
  });

  it('converts evaluated expressions to positive integer minor units via evaluateAmountExpressionToMinor', () => {
    const eurRes = evaluateAmountExpressionToMinor('2 + 5 + 7,50', 'EUR');
    expect(eurRes).toEqual({
      ok: true,
      amountMinor: 1450,
      value: 1450,
      majorValue: 14.5,
    });

    // IEEE-754 half-cent edge case: 2.01 / 2 = 1.005 EUR -> 101 cents
    const halfCent = evaluateAmountExpressionToMinor('2.01 / 2', 'EUR');
    expect(halfCent.ok && halfCent.amountMinor).toBe(101);

    // 0-decimal HUF
    const hufRes = evaluateAmountExpressionToMinor('1500 + 2500 * 2', 'HUF');
    expect(hufRes.ok && hufRes.amountMinor).toBe(6500);

    // Rejects <= 0, sub-minor rounding to 0, and > 1_000_000_000 minor units
    expect(evaluateAmountExpressionToMinor('10 - 15', 'EUR')).toEqual(
      expect.objectContaining({ ok: false, code: 'NON_POSITIVE_AMOUNT' }),
    );
    expect(evaluateAmountExpressionToMinor('0.001', 'EUR')).toEqual(
      expect.objectContaining({ ok: false, code: 'NON_POSITIVE_AMOUNT' }),
    );
    expect(evaluateAmountExpressionToMinor('20000000', 'EUR')).toEqual(
      expect.objectContaining({ ok: false, code: 'AMOUNT_TOO_LARGE' }),
    );
  });
});

describe('currency — minor units, formatting, and multi-decimal FX conversion', () => {
  it('handles 0-decimal (HUF, JPY) and 2-decimal (EUR, CHF, CZK, PLN, GBP, USD) conversions cleanly', () => {
    expect(getCurrencyDecimals('HUF')).toBe(0);
    expect(getCurrencyDecimals('JPY')).toBe(0);
    expect(getCurrencyDecimals('EUR')).toBe(2);
    expect(getCurrencyDecimals('CHF')).toBe(2);
    expect(getCurrencyDecimals('PLN')).toBe(2);

    expect(majorNumberToMinor(54.5, 'EUR')).toBe(5450);
    expect(minorToMajorNumber(5450, 'EUR')).toBe(54.5);

    expect(majorNumberToMinor(12500, 'HUF')).toBe(12500);
    expect(minorToMajorNumber(12500, 'HUF')).toBe(12500);

    // Normalizes -0 to +0
    expect(Object.is(majorNumberToMinor(-0.0001, 'EUR'), 0)).toBe(true);
    expect(Object.is(minorToMajorNumber(-0, 'EUR'), 0)).toBe(true);

    // Prototype key safety
    expect(isSupportedCurrency('__proto__')).toBe(false);
    expect(isSupportedCurrency('constructor')).toBe(false);
  });

  it('formats minor units with exact decimal precision across sk, cs, and en locales', () => {
    const skEur = formatMinorUnits(1250, 'EUR', 'sk');
    expect(skEur).toContain('12,50');

    const enUsd = formatMinorUnits(1250, 'USD', 'en');
    expect(enUsd).toContain('12.50');

    // HUF and JPY must have 0 fractional digits
    const skHuf = formatMinorUnits(4500, 'HUF', 'sk');
    expect(skHuf).not.toMatch(/[,.]\d{2}/);
    const enJpy = formatMinorUnits(1800, 'JPY', 'en');
    expect(enJpy).not.toMatch(/\.\d+/);
  });

  it('converts across 0-decimal and 2-decimal currencies via convertMinorUnitsWithFx', () => {
    // 4000 HUF (0-dec) -> EUR (2-dec) at 1 HUF = 0.0025 EUR => 10.00 EUR (1000 cents)
    expect(convertMinorUnitsWithFx(4000, 'HUF', 'EUR', 0.0025)).toBe(1000);

    // 10.00 EUR (1000 cents, 2-dec) -> HUF (0-dec) at 1 EUR = 400 HUF => 4000 HUF
    expect(convertMinorUnitsWithFx(1000, 'EUR', 'HUF', 400)).toBe(4000);

    // 1500 JPY (0-dec) -> CHF (2-dec) at 1 JPY = 0.0058 CHF => 8.70 CHF (870 rappen)
    expect(convertMinorUnitsWithFx(1500, 'JPY', 'CHF', 0.0058)).toBe(870);

    // 100.00 PLN (10000 groszy, 2-dec) -> EUR (2-dec) at 0.2325 => 2325 cents
    expect(convertMinorUnitsWithFx(10000, 'PLN', 'EUR', 0.2325)).toBe(2325);

    // IEEE-754 half-unit artifact: 100 * 1.145 === 114.49999999999999 -> must round to 115, not 114!
    expect(convertMinorUnitsWithFx(100, 'EUR', 'CHF', 1.145)).toBe(115);
  });

  it('enforces strict FX input and output bounds', () => {
    expect(() => convertMinorUnitsWithFx(0, 'EUR', 'CHF', 0.95)).toThrow(MathEngineError);
    expect(() => convertMinorUnitsWithFx(-100, 'EUR', 'CHF', 0.95)).toThrow(MathEngineError);
    expect(() => convertMinorUnitsWithFx(12.5, 'EUR', 'CHF', 0.95)).toThrow(MathEngineError);
    expect(() => convertMinorUnitsWithFx(100, 'EUR', 'CHF', 0)).toThrow(MathEngineError);
    expect(() => convertMinorUnitsWithFx(100, 'EUR', 'CHF', -1)).toThrow(MathEngineError);
    expect(() => convertMinorUnitsWithFx(100, 'EUR', 'CHF', 1_000_000)).toThrow(MathEngineError);
    expect(() => convertMinorUnitsWithFx(100, 'EUR', 'CHF', Number.NaN)).toThrow(MathEngineError);

    // Rounds to 0 minor units -> rejected (violates baseAmountMinor > 0)
    expect(() => convertMinorUnitsWithFx(1, 'HUF', 'EUR', 0.0025)).toThrow(MathEngineError);

    // Exceeds MAX_MINOR_AMOUNT (1_000_000_000) -> rejected
    expect(() => convertMinorUnitsWithFx(MAX_MINOR_AMOUNT, 'EUR', 'HUF', 400)).toThrow(
      MathEngineError,
    );
  });
});

describe('splits — Hamilton apportionment, FNV-1a determinism, multi-currency exact, and isSolo', () => {
  it('matches official IETF FNV-1a 32-bit test vectors', () => {
    expect(fnv1a32('')).toBe(0x811c9dc5);
    expect(fnv1a32('a')).toBe(0xe40c292c);
    expect(fnv1a32('foobar')).toBe(0xbf9cf968);
  });

  it('distributes leftover pennies fairly and deterministically across equal splits', () => {
    const members = ['adam', 'martin', 'michal'];
    const single = apportionSplitsMinorUnits({
      expenseId: 'exp-jasna-1',
      baseAmountMinor: 100,
      splitMode: 'equal',
      participantIds: members,
    });

    expect(Object.values(single).reduce((a, b) => a + b, 0)).toBe(100);
    expect(Object.values(single).sort((a, b) => a - b)).toEqual([33, 33, 34]);

    // Order-independence: shuffling participantIds yields the exact same share for every member
    const reversed = apportionSplitsMinorUnits({
      expenseId: 'exp-jasna-1',
      baseAmountMinor: 100,
      splitMode: 'equal',
      participantIds: ['michal', 'adam', 'martin'],
    });
    expect(reversed).toEqual(single);

    // Fairness across 300 distinct expenses: each member wins the extra penny roughly ~100 times
    const extraPennyWins: Record<string, number> = { adam: 0, martin: 0, michal: 0 };
    for (let i = 0; i < 300; i += 1) {
      const shares = apportionSplitsMinorUnits({
        expenseId: `trip-expense-${i}`,
        baseAmountMinor: 100,
        splitMode: 'equal',
        participantIds: members,
      });
      for (const m of members) {
        if (shares[m] === 34) {
          extraPennyWins[m] = (extraPennyWins[m] ?? 0) + 1;
        }
      }
    }
    expect(extraPennyWins.adam).toBeGreaterThan(70);
    expect(extraPennyWins.martin).toBeGreaterThan(70);
    expect(extraPennyWins.michal).toBeGreaterThan(70);
    expect(
      (extraPennyWins.adam ?? 0) + (extraPennyWins.martin ?? 0) + (extraPennyWins.michal ?? 0),
    ).toBe(300);
  });

  it('apportions multi-currency exact splits (PLN -> EUR) via Hamilton with zero penny drift', () => {
    // 100.00 PLN (10000 groszy) split 33.33 + 33.33 + 33.34 PLN, converted at 0.2325 to 23.25 EUR (2325 cents)
    // Raw proportional EUR cents: 774.9225, 774.9225, 775.155 -> floors 774 + 774 + 775 = 2323 (2 cents short without Hamilton!)
    const shares = apportionSplitsMinorUnits({
      expenseId: 'zakopane-dinner',
      baseAmountMinor: 2325,
      originalAmountMinor: 10000,
      splitMode: 'exact',
      participantIds: ['m1', 'm2', 'm3'],
      splitInputs: { m1: 3333, m2: 3333, m3: 3334 },
    });

    // m1 and m2 have remainder 0.9225 > m3's 0.155, so m1 and m2 each get +1 cent => 775, 775, 775!
    expect(shares).toEqual({ m1: 775, m2: 775, m3: 775 });
    expect(shares.m1! + shares.m2! + shares.m3!).toBe(2325);

    // Same-currency exact split preserves exact minor units verbatim
    const sameCcy = apportionSplitsMinorUnits({
      expenseId: 'bratislava-lunch',
      baseAmountMinor: 2500,
      splitMode: 'exact',
      participantIds: ['m1', 'm2'],
      splitInputs: { m1: 1499, m2: 1001 },
    });
    expect(sameCcy).toEqual({ m1: 1499, m2: 1001 });

    // Rejects sum mismatch
    expect(() =>
      apportionSplitsMinorUnits({
        expenseId: 'bad-exact',
        baseAmountMinor: 2325,
        originalAmountMinor: 10000,
        splitMode: 'exact',
        participantIds: ['m1', 'm2'],
        splitInputs: { m1: 5000, m2: 4999 },
      }),
    ).toThrow(MathEngineError);
  });

  it('handles shares mode with fractional weights, zero-weight members, and exact BigInt remainders', () => {
    const weighted = apportionSplitsMinorUnits({
      expenseId: 'chalet-nights',
      baseAmountMinor: 10000,
      splitMode: 'shares',
      participantIds: ['m1', 'm2', 'm3', 'm4'],
      splitInputs: { m1: 2, m2: 1.5, m3: 0.5, m4: 0 },
    });
    expect(weighted).toEqual({ m1: 5000, m2: 3750, m3: 1250, m4: 0 });

    // Exact rational remainder test: weights [1, 4, 1] (total 6) on baseAmountMinor = 2.
    // Exact shares are 2/6 (0 + 1/3), 8/6 (1 + 1/3), 2/6 (0 + 1/3).
    // All three remainders are mathematically 1/3; naive IEEE-754 `(8/6 - 1) < (2/6)` would starve m2!
    let m2WonExtra = false;
    for (let i = 0; i < 50; i += 1) {
      const s = apportionSplitsMinorUnits({
        expenseId: `bigint-rem-${i}`,
        baseAmountMinor: 2,
        splitMode: 'shares',
        participantIds: ['m1', 'm2', 'm3'],
        splitInputs: { m1: 1, m2: 4, m3: 1 },
      });
      expect(s.m1! + s.m2! + s.m3!).toBe(2);
      if (s.m2 === 2) {
        m2WonExtra = true;
      }
    }
    expect(m2WonExtra).toBe(true);

    // Rejects all-zero shares
    expect(() =>
      apportionSplitsMinorUnits({
        expenseId: 'zero-shares',
        baseAmountMinor: 1000,
        splitMode: 'shares',
        participantIds: ['m1', 'm2'],
        splitInputs: { m1: 0, m2: 0 },
      }),
    ).toThrow(MathEngineError);
  });

  it('validates percentage splits within ±0.01% without IEEE-754 100.01 drift', () => {
    // 33.34 + 33.34 + 33.33 = 100.010000000000005116 in IEEE-754, which MUST pass ±0.01% tolerance!
    const pct10001 = apportionSplitsMinorUnits({
      expenseId: 'pct-10001',
      baseAmountMinor: 10000,
      splitMode: 'percentage',
      participantIds: ['m1', 'm2', 'm3'],
      splitInputs: { m1: 33.34, m2: 33.34, m3: 33.33 },
    });
    expect(pct10001.m1! + pct10001.m2! + pct10001.m3!).toBe(10000);

    const pct9999 = apportionSplitsMinorUnits({
      expenseId: 'pct-9999',
      baseAmountMinor: 10000,
      splitMode: 'percentage',
      participantIds: ['m1', 'm2', 'm3'],
      splitInputs: { m1: 33.33, m2: 33.33, m3: 33.33 },
    });
    expect(pct9999.m1! + pct9999.m2! + pct9999.m3!).toBe(10000);

    // Rejects 99.98% and 100.02%
    expect(
      tryApportionSplitsMinorUnits({
        expenseId: 'pct-low',
        baseAmountMinor: 10000,
        splitMode: 'percentage',
        participantIds: ['m1', 'm2'],
        splitInputs: { m1: 50, m2: 49.98 },
      }),
    ).toEqual(expect.objectContaining({ ok: false, code: 'PERCENTAGE_SUM_MISMATCH' }));

    expect(
      tryApportionSplitsMinorUnits({
        expenseId: 'pct-high',
        baseAmountMinor: 10000,
        splitMode: 'percentage',
        participantIds: ['m1', 'm2'],
        splitInputs: { m1: 50, m2: 50.02 },
      }),
    ).toEqual(expect.objectContaining({ ok: false, code: 'PERCENTAGE_SUM_MISMATCH' }));
  });

  it('blocks negative-split credit forgery, duplicate participants, and prototype keys', () => {
    // Forged exact split attempting to credit m2 by -500 while overcharging m1 by 1500 (sum = 1000)
    expect(
      tryApportionSplitsMinorUnits({
        expenseId: 'forged-exact',
        baseAmountMinor: 1000,
        splitMode: 'exact',
        participantIds: ['m1', 'm2'],
        splitInputs: { m1: 1500, m2: -500 },
      }),
    ).toEqual(expect.objectContaining({ ok: false, code: 'NEGATIVE_SPLIT_INPUT' }));

    expect(
      tryApportionSplitsMinorUnits({
        expenseId: 'forged-shares',
        baseAmountMinor: 1000,
        splitMode: 'shares',
        participantIds: ['m1', 'm2'],
        splitInputs: { m1: 3, m2: -1 },
      }),
    ).toEqual(expect.objectContaining({ ok: false, code: 'NEGATIVE_SPLIT_INPUT' }));

    expect(
      tryApportionSplitsMinorUnits({
        expenseId: 'forged-pct',
        baseAmountMinor: 1000,
        splitMode: 'percentage',
        participantIds: ['m1', 'm2'],
        splitInputs: { m1: 120, m2: -20 },
      }),
    ).toEqual(expect.objectContaining({ ok: false, code: 'NEGATIVE_SPLIT_INPUT' }));

    expect(
      tryApportionSplitsMinorUnits({
        expenseId: 'dup-member',
        baseAmountMinor: 1000,
        splitMode: 'equal',
        participantIds: ['m1', 'm1'],
      }),
    ).toEqual(expect.objectContaining({ ok: false, code: 'DUPLICATE_PARTICIPANT' }));

    expect(
      tryApportionSplitsMinorUnits({
        expenseId: 'proto-member',
        baseAmountMinor: 1000,
        splitMode: 'equal',
        participantIds: ['__proto__', 'm1'],
      }),
    ).toEqual(expect.objectContaining({ ok: false, code: 'INVALID_MEMBER_ID' }));

    for (const protoMethod of ['toString', 'valueOf', 'hasOwnProperty', 'constructor']) {
      expect(
        tryApportionSplitsMinorUnits({
          expenseId: 'proto-method',
          baseAmountMinor: 1000,
          splitMode: 'equal',
          participantIds: [protoMethod, 'm1'],
        }),
      ).toEqual(expect.objectContaining({ ok: false, code: 'INVALID_MEMBER_ID' }));
    }
  });

  it('strictly identifies isSoloExpense (Len ja) and rejects 1-to-1 gifts or settlements', () => {
    // Payer === sole recipient -> true
    expect(
      isSoloExpense({
        type: 'expense',
        payerMemberId: 'adam',
        splitsBaseMinorUnits: { adam: 850, martin: 0 },
      }),
    ).toBe(true);

    // Draft form using participantIds -> true
    expect(
      isSoloExpense({
        type: 'expense',
        payerMemberId: 'adam',
        participantIds: ['adam'],
      }),
    ).toBe(true);

    // Payer pays 100% for ANOTHER single member -> NOT solo (affects net balances!)
    expect(
      isSoloExpense({
        type: 'expense',
        payerMemberId: 'adam',
        splitsBaseMinorUnits: { martin: 850 },
      }),
    ).toBe(false);

    // Settlement from adam to martin -> NEVER solo
    expect(
      isSoloExpense({
        type: 'settlement',
        payerMemberId: 'adam',
        splitsBaseMinorUnits: { martin: 850 },
      }),
    ).toBe(false);

    // Shared expense -> false
    expect(
      isSoloExpense({
        type: 'expense',
        payerMemberId: 'adam',
        splitsBaseMinorUnits: { adam: 425, martin: 425 },
      }),
    ).toBe(false);

    // 1-minor-unit 2-person equal split ({ adam: 1, martin: 0 }) is a genuine shared expense, NOT Solo!
    expect(
      isSoloExpense({
        type: 'expense',
        payerMemberId: 'adam',
        splitMode: 'equal',
        splitsBaseMinorUnits: { adam: 1, martin: 0 },
      }),
    ).toBe(false);

    // 1-person equal split ("Len ja") IS Solo
    expect(
      isSoloExpense({
        type: 'expense',
        payerMemberId: 'adam',
        splitMode: 'equal',
        splitsBaseMinorUnits: { adam: 1 },
      }),
    ).toBe(true);
  });
});

describe('settlements — computeTripBalances (Solo + PR #2) & solveMinCashFlowSettlements', () => {
  it('tracks Balance vs Spent accurately, isolates Solo expenses, ignores deleted, and excludes settlements from Spent/Paid (PR #2)', () => {
    const ledger: LedgerExpenseInput[] = [
      // 1. Shared skipass: Adam pays 90.00 € (9000) equally for Adam, Martin, Michal (3000 each)
      {
        id: 'e1',
        type: 'expense',
        payerMemberId: 'adam',
        baseAmountMinor: 9000,
        splitsBaseMinorUnits: { adam: 3000, martin: 3000, michal: 3000 },
        isDeleted: false,
      },
      // 2. Solo coffee ("Len ja"): Martin buys himself 4.50 € (450) -> 0 balance impact, +450 spentSolo
      {
        id: 'e2',
        type: 'expense',
        payerMemberId: 'martin',
        baseAmountMinor: 450,
        splitsBaseMinorUnits: { martin: 450 },
        isDeleted: false,
      },
      // 3. Soft-deleted expense -> completely ignored
      {
        id: 'e3',
        type: 'expense',
        payerMemberId: 'michal',
        baseAmountMinor: 50000,
        splitsBaseMinorUnits: { adam: 25000, michal: 25000 },
        isDeleted: true,
      },
      // 4. Partial settlement: Martin sends 20.00 € (2000) to Adam
      {
        id: 's1',
        type: 'settlement',
        payerMemberId: 'martin',
        baseAmountMinor: 2000,
        splitsBaseMinorUnits: { adam: 2000 },
        isDeleted: false,
      },
    ];

    const report = computeTripBalances(ledger, ['adam', 'martin', 'michal']);

    // Adam: paid 9000 shared, spent 3000 shared, received 2000 settlement => net +4000
    expect(report.byMember.adam).toEqual({
      memberId: 'adam',
      netBalanceMinor: 4000,
      paidOutMinor: 9000,
      paidSharedMinor: 9000,
      paidSoloMinor: 0,
      paidTotalMinor: 9000,
      spentSharedMinor: 3000,
      spentSoloMinor: 0,
      spentTotalMinor: 3000,
      settlementsPaidMinor: 0,
      settlementsReceivedMinor: 2000,
    });

    // Martin: paid 450 solo (NOT 2450! Settlement excluded per PR #2), spent 3000 shared + 450 solo = 3450, net -1000
    expect(report.byMember.martin).toEqual({
      memberId: 'martin',
      netBalanceMinor: -1000,
      paidOutMinor: 450,
      paidSharedMinor: 0,
      paidSoloMinor: 450,
      paidTotalMinor: 450,
      spentSharedMinor: 3000,
      spentSoloMinor: 450,
      spentTotalMinor: 3450,
      settlementsPaidMinor: 2000,
      settlementsReceivedMinor: 0,
    });

    // Michal: paid 0, spent 3000 shared, net -3000
    expect(report.byMember.michal).toEqual({
      memberId: 'michal',
      netBalanceMinor: -3000,
      paidOutMinor: 0,
      paidSharedMinor: 0,
      paidSoloMinor: 0,
      paidTotalMinor: 0,
      spentSharedMinor: 3000,
      spentSoloMinor: 0,
      spentTotalMinor: 3000,
      settlementsPaidMinor: 0,
      settlementsReceivedMinor: 0,
    });

    expect(report.totalSharedSpentMinor).toBe(9000);
    expect(report.totalSoloSpentMinor).toBe(450);
    expect(report.totalSpentMinor).toBe(9450);

    // Remaining settlements: michal (3000) -> adam, martin (1000) -> adam
    expect(report.transfers).toEqual([
      { fromMemberId: 'michal', toMemberId: 'adam', amountMinor: 3000 },
      { fromMemberId: 'martin', toMemberId: 'adam', amountMinor: 1000 },
    ]);
  });

  it('rejects tampered ledger items with negative shares or mismatched split sums', () => {
    expect(() =>
      computeTripBalances(
        [
          {
            id: 'tampered-neg',
            type: 'expense',
            payerMemberId: 'm1',
            baseAmountMinor: 1000,
            splitsBaseMinorUnits: { m1: 1500, m2: -500 },
            isDeleted: false,
          },
        ],
        ['m1', 'm2'],
      ),
    ).toThrow(MathEngineError);

    expect(() =>
      computeTripBalances(
        [
          {
            id: 'tampered-sum',
            type: 'expense',
            payerMemberId: 'm1',
            baseAmountMinor: 1000,
            splitsBaseMinorUnits: { m1: 400, m2: 400 },
            isDeleted: false,
          },
        ],
        ['m1', 'm2'],
      ),
    ).toThrow(MathEngineError);
  });

  it('solves Min-Cash-Flow deterministically with step-by-step greedy re-sorting', () => {
    // Re-sorting after matching C1 (+100) with D1 (-70) leaves C2 (+60) to pair cleanly with D2 (-60) in 3 transfers
    const transfers = solveMinCashFlowSettlements({
      c1: 100,
      c2: 60,
      d1: -70,
      d2: -60,
      d3: -30,
    });

    expect(transfers).toEqual([
      { fromMemberId: 'd1', toMemberId: 'c1', amountMinor: 70 },
      { fromMemberId: 'd2', toMemberId: 'c2', amountMinor: 60 },
      { fromMemberId: 'd3', toMemberId: 'c1', amountMinor: 30 },
    ]);

    // Tie-breaking by memberId ASC regardless of input object key order
    const orderA = solveMinCashFlowSettlements({ zoe: -500, adam: -500, petra: 500, boris: 500 });
    const orderB = solveMinCashFlowSettlements({ boris: 500, adam: -500, petra: 500, zoe: -500 });
    expect(orderA).toEqual(orderB);
    expect(orderA).toEqual([
      { fromMemberId: 'adam', toMemberId: 'boris', amountMinor: 500 },
      { fromMemberId: 'zoe', toMemberId: 'petra', amountMinor: 500 },
    ]);
  });

  it('rejects non-zero-sum balance maps and cancels arbitrary zero-sum ledgers completely to 0', () => {
    expect(() => solveMinCashFlowSettlements({ m1: 500, m2: -499 })).toThrow(MathEngineError);

    // Deterministic pseudo-random fuzzing over 50 8-member zero-sum ledgers
    let seed = 0x12345678;
    const nextRand = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed;
    };

    const members = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8'];
    for (let trial = 0; trial < 50; trial += 1) {
      const balances: Record<string, number> = {};
      let runningSum = 0;
      for (let i = 0; i < members.length - 1; i += 1) {
        const delta = (nextRand() % 20001) - 10000;
        balances[members[i]!] = delta;
        runningSum += delta;
      }
      balances[members[members.length - 1]!] = -runningSum;

      const transfers = solveMinCashFlowSettlements(balances);
      expect(transfers.length).toBeLessThan(members.length);

      const residual = { ...balances };
      for (const t of transfers) {
        expect(t.amountMinor).toBeGreaterThan(0);
        expect(t.fromMemberId).not.toBe(t.toMemberId);
        residual[t.fromMemberId] = (residual[t.fromMemberId] ?? 0) + t.amountMinor;
        residual[t.toMemberId] = (residual[t.toMemberId] ?? 0) - t.amountMinor;
      }

      for (const m of members) {
        expect(residual[m]).toBe(0);
      }
    }
  });

  it('returns empty transfers when all members are already at 0 or map is empty', () => {
    expect(solveMinCashFlowSettlements({})).toEqual([]);
    expect(solveMinCashFlowSettlements({ adam: 0, martin: 0, michal: 0 })).toEqual([]);
  });

  it('preserves zero-sum invariant even when historical expenses reference an archived member not in memberIds', () => {
    const report = computeTripBalances(
      [
        {
          id: 'hist-1',
          type: 'expense',
          payerMemberId: 'archived_tomas',
          baseAmountMinor: 6000,
          splitsBaseMinorUnits: { adam: 3000, archived_tomas: 3000 },
          isDeleted: false,
        },
      ],
      ['adam'],
    );

    expect(report.byMember.adam?.netBalanceMinor).toBe(-3000);
    expect(report.byMember.archived_tomas?.netBalanceMinor).toBe(3000);
    expect(report.transfers).toEqual([
      { fromMemberId: 'adam', toMemberId: 'archived_tomas', amountMinor: 3000 },
    ]);
  });

  it('closes a full multi-expense trip to 0 net balances when solver transfers are recorded as settlements', () => {
    const initialExpenses: LedgerExpenseInput[] = [
      {
        id: 'exp-1',
        type: 'expense',
        payerMemberId: 'adam',
        baseAmountMinor: 10000,
        splitsBaseMinorUnits: apportionSplitsMinorUnits({
          expenseId: 'exp-1',
          baseAmountMinor: 10000,
          splitMode: 'equal',
          participantIds: ['adam', 'martin', 'michal'],
        }),
        isDeleted: false,
      },
      {
        id: 'exp-2',
        type: 'expense',
        payerMemberId: 'martin',
        baseAmountMinor: 4700,
        splitsBaseMinorUnits: apportionSplitsMinorUnits({
          expenseId: 'exp-2',
          baseAmountMinor: 4700,
          splitMode: 'shares',
          participantIds: ['adam', 'martin', 'michal'],
          splitInputs: { adam: 1, martin: 2, michal: 1 },
        }),
        isDeleted: false,
      },
      {
        id: 'exp-solo',
        type: 'expense',
        payerMemberId: 'michal',
        baseAmountMinor: 1200,
        splitsBaseMinorUnits: { michal: 1200 },
        isDeleted: false,
      },
    ];

    const beforeSettle = computeTripBalances(initialExpenses, ['adam', 'martin', 'michal']);
    expect(beforeSettle.transfers.length).toBeGreaterThan(0);

    const settlementRecords: LedgerExpenseInput[] = beforeSettle.transfers.map((t, idx) => ({
      id: `settle-${idx}`,
      type: 'settlement',
      payerMemberId: t.fromMemberId,
      baseAmountMinor: t.amountMinor,
      splitsBaseMinorUnits: { [t.toMemberId]: t.amountMinor },
      isDeleted: false,
    }));

    const afterSettle = computeTripBalances(
      [...initialExpenses, ...settlementRecords],
      ['adam', 'martin', 'michal'],
    );

    expect(afterSettle.transfers).toEqual([]);
    for (const memberId of ['adam', 'martin', 'michal']) {
      expect(afterSettle.byMember[memberId]?.netBalanceMinor).toBe(0);
      // PR #2: settling up must never alter Spent or Paid Out-of-Pocket
      expect(afterSettle.byMember[memberId]?.spentTotalMinor).toBe(
        beforeSettle.byMember[memberId]?.spentTotalMinor,
      );
      expect(afterSettle.byMember[memberId]?.paidOutMinor).toBe(
        beforeSettle.byMember[memberId]?.paidOutMinor,
      );
    }
  });
});

describe('additional defensive boundary & multi-currency integration checks', () => {
  it('evaluates nested negative intermediate sub-expressions that resolve to a positive amount', () => {
    const res = evaluateAmountExpressionToMinor('-(5 - 20) * (1 + 1)', 'EUR');
    expect(res.ok && res.amountMinor).toBe(3000);
  });

  it('rejects unsupported currency codes in evaluateAmountExpressionToMinor and currency helpers', () => {
    const badEval = evaluateAmountExpressionToMinor('10 + 5', 'BTC' as never);
    expect(badEval).toEqual(expect.objectContaining({ ok: false, code: 'UNSUPPORTED_CURRENCY' }));

    expect(() => majorNumberToMinor(10, 'BTC' as never)).toThrow(MathEngineError);
    expect(() => minorToMajorNumber(1000, 'BTC' as never)).toThrow(MathEngineError);
  });

  it('rejects non-finite major numbers and fractional minor numbers in currency helpers', () => {
    expect(() => majorNumberToMinor(Number.NaN, 'EUR')).toThrow(MathEngineError);
    expect(() => majorNumberToMinor(Number.POSITIVE_INFINITY, 'EUR')).toThrow(MathEngineError);
    expect(() => minorToMajorNumber(12.34, 'EUR')).toThrow(MathEngineError);
    expect(() => formatMinorUnits(12.34, 'EUR', 'sk')).toThrow(MathEngineError);
  });

  it('converts HUF 0-decimal exact splits into EUR 2-decimal minor units cleanly', () => {
    // 10,000 HUF dinner at 0.00253 -> 25.30 EUR (2530 cents), split 3000 + 3000 + 4000 HUF
    const baseMinor = convertMinorUnitsWithFx(10000, 'HUF', 'EUR', 0.00253);
    expect(baseMinor).toBe(2530);

    const shares = apportionSplitsMinorUnits({
      expenseId: 'budapest-langos',
      baseAmountMinor: baseMinor,
      originalAmountMinor: 10000,
      splitMode: 'exact',
      participantIds: ['adam', 'martin', 'michal'],
      splitInputs: { adam: 3000, martin: 3000, michal: 4000 },
    });
    expect(shares).toEqual({ adam: 759, martin: 759, michal: 1012 });
    expect(shares.adam! + shares.martin! + shares.michal!).toBe(2530);
  });

  it('ignores non-negative unchecked member entries in splitInputs while still blocking negative entries', () => {
    // UI keeps m3: 1 in form state when user unchecks m3
    const okUnchecked = apportionSplitsMinorUnits({
      expenseId: 'ui-checkbox-toggle',
      baseAmountMinor: 900,
      splitMode: 'shares',
      participantIds: ['m1', 'm2'],
      splitInputs: { m1: 1, m2: 2, m3: 1 },
    });
    expect(okUnchecked).toEqual({ m1: 300, m2: 600 });

    // Negative value on unchecked key is still rejected
    expect(() =>
      apportionSplitsMinorUnits({
        expenseId: 'ui-checkbox-negative',
        baseAmountMinor: 900,
        splitMode: 'shares',
        participantIds: ['m1', 'm2'],
        splitInputs: { m1: 1, m2: 2, m3: -1 },
      }),
    ).toThrow(MathEngineError);
  });

  it('rejects empty participantIds and invalid baseAmountMinor in apportionSplitsMinorUnits', () => {
    expect(() =>
      apportionSplitsMinorUnits({
        expenseId: 'empty-p',
        baseAmountMinor: 1000,
        splitMode: 'equal',
        participantIds: [],
      }),
    ).toThrow(MathEngineError);

    expect(() =>
      apportionSplitsMinorUnits({
        expenseId: 'zero-base',
        baseAmountMinor: 0,
        splitMode: 'equal',
        participantIds: ['m1'],
      }),
    ).toThrow(MathEngineError);

    expect(() =>
      apportionSplitsMinorUnits({
        expenseId: 'float-base',
        baseAmountMinor: 10.5,
        splitMode: 'equal',
        participantIds: ['m1'],
      }),
    ).toThrow(MathEngineError);
  });
});
