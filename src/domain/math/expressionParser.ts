/**
 * src/domain/math/expressionParser.ts
 *
 * Zero-`eval` recursive-descent AST math parser for expense and split amount inputs.
 * Supports `+`, `-`, `*`, `/` (plus Unicode `−`, `×`, `÷`), unary `+`/`-`, and `(` `)`.
 *
 * Security & correctness invariants:
 * - Zero `eval` / `Function` / dynamic code generation
 * - Max input length `120` chars, max parenthesis nesting depth `16`
 * - Single `.` or `,` decimal separator per number literal; strictly rejects ambiguous
 *   multi-separator numbers (`1,200.50`, `1.200,50`, `1,200,000`, `1.2.3`)
 * - Guards division-by-zero, `NaN`, `Infinity`, trailing/malformed operators, and `MAX_SAFE_INTEGER`
 */

import type { SupportedCurrency } from '../types';
import { isSupportedCurrency, majorNumberToMinor, MAX_MINOR_AMOUNT } from './currency';

export const MAX_EXPRESSION_LENGTH = 120;
export const MAX_PAREN_DEPTH = 16;

export type BinaryOperator = '+' | '-' | '*' | '/';
export type UnaryOperator = '+' | '-';

export type AstNode =
  | { readonly kind: 'number'; readonly value: number; readonly raw: string }
  | { readonly kind: 'unary'; readonly op: UnaryOperator; readonly operand: AstNode }
  | { readonly kind: 'binary'; readonly op: BinaryOperator; readonly left: AstNode; readonly right: AstNode };

export type ExpressionErrorCode =
  | 'EMPTY_EXPRESSION'
  | 'MAX_LENGTH_EXCEEDED'
  | 'MAX_DEPTH_EXCEEDED'
  | 'INVALID_CHARACTER'
  | 'AMBIGUOUS_NUMBER'
  | 'MALFORMED_NUMBER'
  | 'UNEXPECTED_TOKEN'
  | 'TRAILING_OPERATOR'
  | 'UNMATCHED_PAREN'
  | 'DIVISION_BY_ZERO'
  | 'OVERFLOW'
  | 'NON_POSITIVE_AMOUNT'
  | 'AMOUNT_TOO_LARGE'
  | 'UNSUPPORTED_CURRENCY';

export interface ExpressionSuccess {
  readonly ok: true;
  readonly value: number;
  readonly ast: AstNode;
}

export interface AmountMinorSuccess {
  readonly ok: true;
  readonly amountMinor: number;
  readonly value: number;
  readonly majorValue: number;
}

export interface ExpressionFailure {
  readonly ok: false;
  readonly code: ExpressionErrorCode;
  readonly error: string;
}

export type EvaluateExpressionResult = ExpressionSuccess | ExpressionFailure;
export type EvaluateAmountMinorResult = AmountMinorSuccess | ExpressionFailure;

type Token =
  | { readonly type: 'number'; readonly value: number; readonly raw: string; readonly pos: number }
  | { readonly type: 'op'; readonly op: BinaryOperator; readonly pos: number }
  | { readonly type: 'lparen'; readonly pos: number }
  | { readonly type: 'rparen'; readonly pos: number };

class ParseFailure extends Error {
  public readonly code: ExpressionErrorCode;

  constructor(code: ExpressionErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

function isAsciiDigit(ch: string): boolean {
  return ch >= '0' && ch <= '9';
}

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;

  while (i < input.length) {
    const ch = input[i]!;

    // Skip standard ASCII whitespace (note: adjacent numbers like `1 200` become two tokens and fail grammar)
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i += 1;
      continue;
    }

    if (ch === '(') {
      tokens.push({ type: 'lparen', pos: i });
      i += 1;
      continue;
    }

    if (ch === ')') {
      tokens.push({ type: 'rparen', pos: i });
      i += 1;
      continue;
    }

    if (ch === '+') {
      tokens.push({ type: 'op', op: '+', pos: i });
      i += 1;
      continue;
    }

    if (ch === '-' || ch === '\u2212') {
      tokens.push({ type: 'op', op: '-', pos: i });
      i += 1;
      continue;
    }

    if (ch === '*' || ch === '\u00D7') {
      tokens.push({ type: 'op', op: '*', pos: i });
      i += 1;
      continue;
    }

    if (ch === '/' || ch === '\u00F7') {
      tokens.push({ type: 'op', op: '/', pos: i });
      i += 1;
      continue;
    }

    if (isAsciiDigit(ch) || ch === '.' || ch === ',') {
      const start = i;
      let separatorCount = 0;

      while (i < input.length) {
        const c = input[i]!;
        if (isAsciiDigit(c)) {
          i += 1;
        } else if (c === '.' || c === ',') {
          separatorCount += 1;
          i += 1;
        } else {
          break;
        }
      }

      const raw = input.slice(start, i);

      if (separatorCount > 1) {
        throw new ParseFailure(
          'AMBIGUOUS_NUMBER',
          `Ambiguous multi-separator number literal "${raw}" is not allowed.`,
        );
      }

      const normalized = raw.replace(',', '.');
      // Reject bare '.', ',', trailing '12.' / '12,', while allowing '12', '12.50', '0.3333', '.5'
      if (
        normalized === '.' ||
        normalized.endsWith('.') ||
        !/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(normalized)
      ) {
        throw new ParseFailure('MALFORMED_NUMBER', `Malformed number literal "${raw}".`);
      }

      const parsed = Number(normalized);
      if (!Number.isFinite(parsed) || Number.isNaN(parsed)) {
        throw new ParseFailure('OVERFLOW', `Number literal "${raw}" is out of finite bounds.`);
      }
      if (Math.abs(parsed) > Number.MAX_SAFE_INTEGER) {
        throw new ParseFailure(
          'OVERFLOW',
          `Number literal "${raw}" exceeds MAX_SAFE_INTEGER.`,
        );
      }

      tokens.push({ type: 'number', value: parsed, raw, pos: start });
      continue;
    }

    throw new ParseFailure(
      'INVALID_CHARACTER',
      `Unexpected character "${ch}" at position ${i}.`,
    );
  }

  return tokens;
}

class RecursiveDescentParser {
  private readonly tokens: readonly Token[];
  private cursor = 0;
  private parenDepth = 0;

  constructor(tokens: readonly Token[]) {
    this.tokens = tokens;
  }

  public parse(): AstNode {
    const node = this.parseExpression();
    if (this.cursor < this.tokens.length) {
      const leftover = this.tokens[this.cursor]!;
      if (leftover.type === 'rparen') {
        throw new ParseFailure(
          'UNMATCHED_PAREN',
          `Unmatched closing parenthesis at position ${leftover.pos}.`,
        );
      }
      throw new ParseFailure(
        'UNEXPECTED_TOKEN',
        `Unexpected token at position ${leftover.pos}.`,
      );
    }
    return node;
  }

  private peek(): Token | undefined {
    return this.tokens[this.cursor];
  }

  private consume(): Token {
    const token = this.tokens[this.cursor];
    if (!token) {
      throw new ParseFailure('TRAILING_OPERATOR', 'Unexpected end of expression.');
    }
    this.cursor += 1;
    return token;
  }

  // Expr := Term (('+' | '-') Term)*
  private parseExpression(): AstNode {
    let left = this.parseTerm();

    while (true) {
      const next = this.peek();
      if (next && next.type === 'op' && (next.op === '+' || next.op === '-')) {
        this.consume();
        if (!this.peek()) {
          throw new ParseFailure(
            'TRAILING_OPERATOR',
            `Trailing operator "${next.op}" at end of expression.`,
          );
        }
        const right = this.parseTerm();
        left = { kind: 'binary', op: next.op, left, right };
      } else {
        break;
      }
    }

    return left;
  }

  // Term := Unary (('*' | '/') Unary)*
  private parseTerm(): AstNode {
    let left = this.parseUnary();

    while (true) {
      const next = this.peek();
      if (next && next.type === 'op' && (next.op === '*' || next.op === '/')) {
        this.consume();
        if (!this.peek()) {
          throw new ParseFailure(
            'TRAILING_OPERATOR',
            `Trailing operator "${next.op}" at end of expression.`,
          );
        }
        const right = this.parseUnary();
        left = { kind: 'binary', op: next.op, left, right };
      } else {
        break;
      }
    }

    return left;
  }

  // Unary := ('+' | '-') Unary | Primary
  private parseUnary(): AstNode {
    const next = this.peek();
    if (next && next.type === 'op' && (next.op === '+' || next.op === '-')) {
      this.consume();
      if (!this.peek()) {
        throw new ParseFailure(
          'TRAILING_OPERATOR',
          `Trailing unary operator "${next.op}" at end of expression.`,
        );
      }
      const operand = this.parseUnary();
      return { kind: 'unary', op: next.op, operand };
    }
    return this.parsePrimary();
  }

  // Primary := NUMBER | '(' Expr ')'
  private parsePrimary(): AstNode {
    const next = this.peek();
    if (!next) {
      throw new ParseFailure('TRAILING_OPERATOR', 'Expected a number or "(", found end of expression.');
    }

    if (next.type === 'number') {
      this.consume();
      return { kind: 'number', value: next.value, raw: next.raw };
    }

    if (next.type === 'lparen') {
      this.consume();
      this.parenDepth += 1;
      if (this.parenDepth > MAX_PAREN_DEPTH) {
        throw new ParseFailure(
          'MAX_DEPTH_EXCEEDED',
          `Parenthesis nesting depth exceeds maximum of ${MAX_PAREN_DEPTH}.`,
        );
      }

      const afterOpen = this.peek();
      if (afterOpen && afterOpen.type === 'rparen') {
        throw new ParseFailure(
          'UNEXPECTED_TOKEN',
          `Empty parentheses "()" at position ${next.pos} are not allowed.`,
        );
      }

      const inner = this.parseExpression();
      const closing = this.peek();
      if (!closing || closing.type !== 'rparen') {
        throw new ParseFailure(
          'UNMATCHED_PAREN',
          `Unclosed parenthesis opened at position ${next.pos}.`,
        );
      }
      this.consume();
      this.parenDepth -= 1;
      return inner;
    }

    if (next.type === 'rparen') {
      throw new ParseFailure(
        'UNMATCHED_PAREN',
        `Unmatched closing parenthesis at position ${next.pos}.`,
      );
    }

    throw new ParseFailure(
      'UNEXPECTED_TOKEN',
      `Unexpected operator "${next.op}" at position ${next.pos}.`,
    );
  }
}

function assertSafeBoundedFinite(val: number): number {
  if (!Number.isFinite(val) || Number.isNaN(val)) {
    throw new ParseFailure('OVERFLOW', 'Expression evaluated to a non-finite number.');
  }
  if (Math.abs(val) > Number.MAX_SAFE_INTEGER) {
    throw new ParseFailure('OVERFLOW', 'Expression result exceeds MAX_SAFE_INTEGER.');
  }
  return val === 0 ? 0 : val;
}

function evaluateAst(node: AstNode): number {
  switch (node.kind) {
    case 'number':
      return assertSafeBoundedFinite(node.value);
    case 'unary': {
      const val = evaluateAst(node.operand);
      return assertSafeBoundedFinite(node.op === '-' ? -val : val);
    }
    case 'binary': {
      const left = evaluateAst(node.left);
      const right = evaluateAst(node.right);
      switch (node.op) {
        case '+':
          return assertSafeBoundedFinite(left + right);
        case '-':
          return assertSafeBoundedFinite(left - right);
        case '*':
          return assertSafeBoundedFinite(left * right);
        case '/':
          if (right === 0) {
            throw new ParseFailure('DIVISION_BY_ZERO', 'Division by zero is not allowed.');
          }
          return assertSafeBoundedFinite(left / right);
      }
    }
  }
}

/**
 * Safely parses and evaluates a math expression into a finite major-unit number without `eval`.
 */
export function evaluateExpression(expr: string): EvaluateExpressionResult {
  if (typeof expr !== 'string') {
    return { ok: false, code: 'EMPTY_EXPRESSION', error: 'Expression must be a string.' };
  }

  if (expr.length > MAX_EXPRESSION_LENGTH) {
    return {
      ok: false,
      code: 'MAX_LENGTH_EXCEEDED',
      error: `Expression exceeds maximum length of ${MAX_EXPRESSION_LENGTH} characters.`,
    };
  }

  if (expr.trim().length === 0) {
    return { ok: false, code: 'EMPTY_EXPRESSION', error: 'Expression cannot be empty.' };
  }

  try {
    const tokens = tokenize(expr);
    if (tokens.length === 0) {
      return { ok: false, code: 'EMPTY_EXPRESSION', error: 'Expression cannot be empty.' };
    }
    const parser = new RecursiveDescentParser(tokens);
    const ast = parser.parse();
    const value = evaluateAst(ast);
    return { ok: true, value, ast };
  } catch (err) {
    if (err instanceof ParseFailure) {
      return { ok: false, code: err.code, error: err.message };
    }
    return { ok: false, code: 'OVERFLOW', error: 'Failed to evaluate expression.' };
  }
}

/**
 * Evaluates an inline math amount expression and converts it to validated positive integer
 * minor units (`1..1_000_000_000`) for the target `SupportedCurrency`.
 */
export function evaluateAmountExpressionToMinor(
  expr: string,
  currency: SupportedCurrency,
): EvaluateAmountMinorResult {
  if (!isSupportedCurrency(currency)) {
    return {
      ok: false,
      code: 'UNSUPPORTED_CURRENCY',
      error: `Unsupported currency: ${String(currency)}.`,
    };
  }

  const evaluated = evaluateExpression(expr);
  if (!evaluated.ok) {
    return evaluated;
  }

  if (evaluated.value <= 0) {
    return {
      ok: false,
      code: 'NON_POSITIVE_AMOUNT',
      error: 'Evaluated amount must be strictly greater than zero.',
    };
  }

  let amountMinor: number;
  try {
    amountMinor = majorNumberToMinor(evaluated.value, currency);
  } catch {
    return {
      ok: false,
      code: 'OVERFLOW',
      error: 'Evaluated amount exceeds safe minor-unit bounds.',
    };
  }

  if (amountMinor <= 0) {
    return {
      ok: false,
      code: 'NON_POSITIVE_AMOUNT',
      error: 'Evaluated amount rounds to zero minor units.',
    };
  }

  if (amountMinor > MAX_MINOR_AMOUNT) {
    return {
      ok: false,
      code: 'AMOUNT_TOO_LARGE',
      error: `Amount exceeds maximum allowed ${MAX_MINOR_AMOUNT} minor units.`,
    };
  }

  return {
    ok: true,
    amountMinor,
    value: amountMinor,
    majorValue: evaluated.value,
  };
}
