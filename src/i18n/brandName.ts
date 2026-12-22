/**
 * src/i18n/brandName.ts
 *
 * Shared dual-brand resolver for `/rozdelmudro/` (`RozdelMúdro`) vs. `/financesplit/` (`FinanceSplit`).
 * Used consistently across App chrome, PWA install guides, push previews, payment notes, and CSV exports.
 */

export function isFinanceSplitBrand(): boolean {
  if (
    typeof window !== 'undefined' &&
    window.location.pathname.toLowerCase().includes('/financesplit')
  ) {
    return true;
  }
  if (
    typeof import.meta.env.BASE_URL === 'string' &&
    import.meta.env.BASE_URL.toLowerCase().includes('financesplit')
  ) {
    return true;
  }
  return false;
}

export function resolveBrandName(
  fallbackAppName = 'RozdelMúdro',
  options?: { ascii?: boolean },
): string {
  if (isFinanceSplitBrand()) {
    return 'FinanceSplit';
  }
  return options?.ascii ? 'RozdelMudro' : fallbackAppName;
}
