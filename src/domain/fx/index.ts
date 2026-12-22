/**
 * src/domain/fx/index.ts
 *
 * Public barrel export for Historical ECB / Frankfurter FX resolution.
 */

export {
  FRANKFURTER_PRIMARY_BASE_URL,
  FRANKFURTER_FALLBACK_BASE_URL,
  DEFAULT_FX_TIMEOUT_MS,
  clampFutureExpenseDate,
  resolveHistoricalFxRate,
  type FxResolverErrorCode,
  type ResolveHistoricalFxRateParams,
  type ResolveHistoricalFxRateSuccess,
  type ResolveHistoricalFxRateFailure,
  type ResolveHistoricalFxRateResult,
} from './frankfurterClient';
