/**
 * src/storage/fxCache.ts
 *
 * IndexedDB cache for historical and latest ECB / Frankfurter FX rates
 * with strict `0 < rate < 1e6` sanity validation on both write and read.
 */
import { deleteDB, openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { CURRENCY_DECIMALS, type SupportedCurrency } from '../domain/types';

export const FX_CACHE_DB_NAME = 'rozdelmudro_fx_cache';
const FX_CACHE_DB_VERSION = 1;
const RATES_STORE = 'fxRates';

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const MAX_SANITY_FX_RATE = 1_000_000;

export interface CachedFxRateEntry {
  /** Primary key `${fromCurrency}:${toCurrency}:${rateDate}` */
  cacheKey: string;
  /** Pair index key `${fromCurrency}:${toCurrency}` */
  pairKey: string;
  fromCurrency: SupportedCurrency;
  toCurrency: SupportedCurrency;
  rateDate: string;
  rate: number;
  cachedAtIso: string;
}

export interface CacheFxRateInput {
  fromCurrency: SupportedCurrency;
  toCurrency: SupportedCurrency;
  rateDate: string;
  rate: number;
  cachedAtIso?: string;
}

interface FxCacheDbSchema extends DBSchema {
  fxRates: {
    key: string;
    value: CachedFxRateEntry;
    indexes: {
      'by-pair': string;
    };
  };
}

let fxDbPromise: Promise<IDBPDatabase<FxCacheDbSchema>> | null = null;

function isSupportedCurrency(currency: string): currency is SupportedCurrency {
  return Object.prototype.hasOwnProperty.call(CURRENCY_DECIMALS, currency);
}

export function isSaneFxRate(rate: unknown): rate is number {
  return typeof rate === 'number' && Number.isFinite(rate) && rate > 0 && rate < MAX_SANITY_FX_RATE;
}

function getFxCacheDb(): Promise<IDBPDatabase<FxCacheDbSchema>> {
  if (!fxDbPromise) {
    let openedInstance: IDBPDatabase<FxCacheDbSchema> | null = null;
    fxDbPromise = openDB<FxCacheDbSchema>(FX_CACHE_DB_NAME, FX_CACHE_DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(RATES_STORE)) {
          const store = db.createObjectStore(RATES_STORE, { keyPath: 'cacheKey' });
          store.createIndex('by-pair', 'pairKey', { unique: false });
        }
      },
      blocking() {
        openedInstance?.close();
        fxDbPromise = null;
      },
      terminated() {
        fxDbPromise = null;
      },
    }).then(
      (db) => {
        openedInstance = db;
        return db;
      },
      (err: unknown) => {
        fxDbPromise = null;
        throw err;
      },
    );
  }
  return fxDbPromise;
}

/**
 * Persists a validated historical FX rate (`0 < rate < 1e6`) in IndexedDB.
 */
export async function cacheFxRate(input: CacheFxRateInput): Promise<CachedFxRateEntry> {
  if (!isSupportedCurrency(input.fromCurrency) || !isSupportedCurrency(input.toCurrency)) {
    throw new Error('Unsupported currency code for FX cache');
  }
  if (!ISO_DATE_REGEX.test(input.rateDate)) {
    throw new Error('FX rateDate must match YYYY-MM-DD');
  }
  if (!isSaneFxRate(input.rate)) {
    throw new Error('FX rate failed sanity check: expected finite number with 0 < rate < 1e6');
  }

  const pairKey = `${input.fromCurrency}:${input.toCurrency}`;
  const entry: CachedFxRateEntry = {
    cacheKey: `${pairKey}:${input.rateDate}`,
    pairKey,
    fromCurrency: input.fromCurrency,
    toCurrency: input.toCurrency,
    rateDate: input.rateDate,
    rate: input.rate,
    cachedAtIso: input.cachedAtIso ?? new Date().toISOString(),
  };

  const db = await getFxCacheDb();
  await db.put(RATES_STORE, entry);
  return entry;
}

/**
 * Retrieves a cached FX rate for `(fromCurrency, toCurrency)` on an exact `rateDate`,
 * or the most recent cached date for that pair when `rateDate` is omitted (used for
 * offline expense entry fallback and TWINT CHF preview).
 * Re-verifies `0 < rate < 1e6` on read to defend against tampered local records.
 */
export async function getCachedFxRate(
  fromCurrency: SupportedCurrency,
  toCurrency: SupportedCurrency,
  rateDate?: string,
): Promise<CachedFxRateEntry | null> {
  if (!isSupportedCurrency(fromCurrency) || !isSupportedCurrency(toCurrency)) {
    return null;
  }

  if (fromCurrency === toCurrency) {
    const effectiveDate = rateDate && ISO_DATE_REGEX.test(rateDate)
      ? rateDate
      : new Date().toISOString().slice(0, 10);
    return {
      cacheKey: `${fromCurrency}:${toCurrency}:${effectiveDate}`,
      pairKey: `${fromCurrency}:${toCurrency}`,
      fromCurrency,
      toCurrency,
      rateDate: effectiveDate,
      rate: 1,
      cachedAtIso: new Date().toISOString(),
    };
  }

  const db = await getFxCacheDb();
  const pairKey = `${fromCurrency}:${toCurrency}`;

  if (rateDate !== undefined) {
    if (!ISO_DATE_REGEX.test(rateDate)) {
      return null;
    }
    const exactKey = `${pairKey}:${rateDate}`;
    const exact = await db.get(RATES_STORE, exactKey);
    if (!exact) {
      return null;
    }
    if (!isSaneFxRate(exact.rate)) {
      await db.delete(RATES_STORE, exactKey);
      return null;
    }
    return exact;
  }

  // Fallback to newest valid cached entry for this currency pair
  const allForPair = await db.getAllFromIndex(RATES_STORE, 'by-pair', pairKey);
  const validEntries = allForPair.filter((e) => isSaneFxRate(e.rate) && ISO_DATE_REGEX.test(e.rateDate));
  if (validEntries.length === 0) {
    return null;
  }

  validEntries.sort((a, b) => {
    if (a.rateDate !== b.rateDate) {
      return b.rateDate.localeCompare(a.rateDate);
    }
    return b.cachedAtIso.localeCompare(a.cachedAtIso);
  });

  return validEntries[0] ?? null;
}

/**
 * Closes any open FX cache IndexedDB connection and deletes the FX cache database.
 */
export async function closeAndDeleteFxCacheDb(): Promise<void> {
  if (fxDbPromise) {
    try {
      const db = await fxDbPromise;
      db.close();
    } catch {
      // Ignore close errors if DB failed to open
    } finally {
      fxDbPromise = null;
    }
  }
  await deleteDB(FX_CACHE_DB_NAME);
}
