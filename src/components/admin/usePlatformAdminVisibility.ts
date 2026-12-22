/**
 * src/components/admin/usePlatformAdminVisibility.ts
 *
 * Centralized Platform Admin visibility hook (Spec v2.3 D6).
 * Prevents `[Admin]` top-bar flicker on transient passive `adminCheckStatus === 'pending' | 'failed'`
 * refreshes — hides `[Admin]` only on a resolved `isPlatformAdmin === false`, UID change, or wipe.
 */
import { useRef } from 'react';
import { LOCAL_APPROVAL_GATE_CONFIG_KEY } from '../../sync/localRepository';
import { useSync } from '../../sync/SyncContext';

export interface PlatformAdminVisibility {
  isLocalApprovalGateSimulated: boolean;
  supportsAccountLinking: boolean;
  showPlatformAdminNav: boolean;
}

export function usePlatformAdminVisibility(): PlatformAdminVisibility {
  const { repository, account, adminPendingRequests, adminCheckStatus, isNoSession } = useSync();
  const confirmedAdminUidRef = useRef<string | null>(null);

  const isLocalApprovalGateSimulated =
    repository.mode === 'local' &&
    (Boolean(repository.isApprovalGateActive) ||
      account.isPlatformAdmin === false ||
      adminPendingRequests.length > 0 ||
      (() => {
        try {
          const raw =
            typeof window !== 'undefined'
              ? window.localStorage?.getItem(LOCAL_APPROVAL_GATE_CONFIG_KEY)
              : null;
          return Boolean(raw && JSON.parse(raw)?.enabled);
        } catch {
          return false;
        }
      })());

  const supportsAccountLinking = repository.mode === 'firebase' || isLocalApprovalGateSimulated;
  const activeUid = !isNoSession && account.uid ? account.uid : null;

  if (!activeUid || !supportsAccountLinking) {
    confirmedAdminUidRef.current = null;
  } else if (account.isPlatformAdmin === true) {
    confirmedAdminUidRef.current = activeUid;
  } else if (account.isPlatformAdmin === false && adminCheckStatus === 'resolved') {
    confirmedAdminUidRef.current = null;
  } else if (confirmedAdminUidRef.current && confirmedAdminUidRef.current !== activeUid) {
    confirmedAdminUidRef.current = null;
  }

  const isConfirmedOrRetainedAdmin =
    Boolean(activeUid) &&
    supportsAccountLinking &&
    (account.isPlatformAdmin === true ||
      (confirmedAdminUidRef.current === activeUid && adminCheckStatus !== 'resolved'));

  return {
    isLocalApprovalGateSimulated,
    supportsAccountLinking,
    showPlatformAdminNav: isConfirmedOrRetainedAdmin,
  };
}
