/**
 * src/domain/math/index.ts
 *
 * Clean barrel export for RozdelMúdro v3 Phase 1 Core Financial Math Engine.
 */

export {
  MAX_MINOR_AMOUNT,
  MAX_FX_RATE,
  MathEngineError,
  isForbiddenObjectKey,
  isSupportedCurrency,
  getCurrencyDecimals,
  majorNumberToMinor,
  minorToMajorNumber,
  formatMinorUnits,
  convertMinorUnitsWithFx,
  type MathErrorCode,
} from './currency';

export {
  MAX_EXPRESSION_LENGTH,
  MAX_PAREN_DEPTH,
  evaluateExpression,
  evaluateAmountExpressionToMinor,
  type BinaryOperator,
  type UnaryOperator,
  type AstNode,
  type ExpressionErrorCode,
  type ExpressionSuccess,
  type AmountMinorSuccess,
  type ExpressionFailure,
  type EvaluateExpressionResult,
  type EvaluateAmountMinorResult,
} from './expressionParser';

export {
  fnv1a32,
  isSoloExpense,
  apportionSplitsMinorUnits,
  tryApportionSplitsMinorUnits,
  type SoloCheckInput,
  type ApportionSplitsParams,
  type ApportionSplitsResult,
} from './splits';

export {
  computeTripBalances,
  solveMinCashFlowSettlements,
  type LedgerExpenseInput,
  type MemberBalanceSummary,
  type TripBalancesReport,
} from './settlements';
