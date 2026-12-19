import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { collection, doc, limit, onSnapshot, query, where } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import type { EffectivePortalCapabilities, PortalEntitlementResult } from '../../api/_lib/subscription-core';
import {
  hasActiveCodingLabOverrideGrant,
  isPortalRouteAllowedByCapabilities,
  isPortalRouteAllowedDuringLockdown,
} from '../../api/_lib/subscription-core';
import { getEffectiveAuth } from '../utils/impersonation';
import { getPortalCache, setPortalCache } from '../lib/portalDataCache';
import {
  buildEntitlementSnapshotFingerprint,
  invalidateStudentDashboardCache,
  resolveAuthoritativePortalEntitlement,
} from '../lib/authoritativeEntitlement';

export const ENTITLEMENT_REFRESH_EVENT = 'jaystarbliss:entitlement-refresh';
const ENTITLEMENT_SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours per login session

export function triggerEntitlementRefresh(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(ENTITLEMENT_REFRESH_EVENT));
  }
}

type CapabilityFlagKey = keyof Pick<
  EffectivePortalCapabilities,
  'hasResources' | 'hasAssessments' | 'hasLiveClasses' | 'hasCodingLab' | 'hasEdclub'
>;

interface SubscriptionEntitlementContextValue {
  entitlement: PortalEntitlementResult | null;
  capabilities: EffectivePortalCapabilities | null;
  basicHistoricalOnlyMode: boolean;
  loading: boolean;
  error: string | null;
  refreshEntitlement: () => Promise<PortalEntitlementResult | null>;
  isRouteAllowed: (pathname: string) => boolean;
  isNavPathLocked: (path: string) => boolean;
  isChildLocked: (childId: string) => boolean;
  hasCapability: (key: CapabilityFlagKey) => boolean;
}

const SubscriptionEntitlementContext = createContext<SubscriptionEntitlementContextValue>({
  entitlement: null,
  capabilities: null,
  basicHistoricalOnlyMode: false,
  loading: false,
  error: null,
  refreshEntitlement: async () => null,
  isRouteAllowed: () => true,
  isNavPathLocked: () => false,
  isChildLocked: () => false,
  hasCapability: () => true,
});

export const SubscriptionEntitlementProvider: React.FC<{
  role: string;
  children: React.ReactNode;
}> = ({ role, children }) => {
  const normalizedRole = role.toLowerCase();
  const isManagedRole = ['school', 'student', 'parent'].includes(normalizedRole);
  const initialCached = isManagedRole
    ? getPortalCache<PortalEntitlementResult>('entitlement', normalizedRole, ENTITLEMENT_SESSION_TTL_MS)
    : null;
  const [entitlement, setEntitlement] = useState<PortalEntitlementResult | null>(() => initialCached?.data ?? null);
  const [loading, setLoading] = useState<boolean>(() => isManagedRole && !initialCached?.data);
  const [error, setError] = useState<string | null>(null);

  const persistEntitlement = useCallback(
    (result: PortalEntitlementResult | null) => {
      setEntitlement((prev) => {
        if (
          normalizedRole === 'student' &&
          result &&
          buildEntitlementSnapshotFingerprint(prev) !==
            buildEntitlementSnapshotFingerprint(result)
        ) {
          invalidateStudentDashboardCache();
        }
        return result;
      });
      if (result && isManagedRole) {
        setPortalCache('entitlement', result, { roleHint: normalizedRole, sessionOnly: true });
      }
    },
    [isManagedRole, normalizedRole]
  );

  const fetchEntitlement = useCallback(async (): Promise<PortalEntitlementResult | null> => {
    if (!isManagedRole) {
      setEntitlement(null);
      setLoading(false);
      return null;
    }

    try {
      const resolution = await resolveAuthoritativePortalEntitlement(normalizedRole);
      if (resolution.status === 'ok') {
        persistEntitlement(resolution.entitlement);
        setError(null);
        return resolution.entitlement;
      }
      if (resolution.status === 'unauthenticated') {
        setEntitlement(null);
        setError(null);
        return null;
      }
      setError(resolution.message);
      return null;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to verify subscription status.');
      return null;
    } finally {
      setLoading(false);
    }
  }, [isManagedRole, normalizedRole, persistEntitlement]);

  useEffect(() => {
    if (!isManagedRole) {
      setEntitlement(null);
      setLoading(false);
      return;
    }

    let active = true;
    const existingCache = getPortalCache<PortalEntitlementResult>(
      'entitlement',
      normalizedRole,
      ENTITLEMENT_SESSION_TTL_MS
    );
    if (existingCache?.data) {
      setEntitlement(existingCache.data);
      setLoading(false);
    } else {
      setLoading(true);
    }

    const unsubscribe = onAuthStateChanged(auth, (user) => {
      if (!active) return;
      if (user) {
        const sessionCached = getPortalCache<PortalEntitlementResult>(
          'entitlement',
          normalizedRole,
          ENTITLEMENT_SESSION_TTL_MS
        );
        if (sessionCached?.data) {
          setEntitlement(sessionCached.data);
          setLoading(false);
        }
        // Always revalidate in the background so fresh admin grants or programme assignments are never masked by 12h cache
        void fetchEntitlement();
      } else {
        setEntitlement(null);
        setLoading(false);
      }
    });

    const handleManualRefresh = () => {
      void fetchEntitlement();
    };
    window.addEventListener(ENTITLEMENT_REFRESH_EVENT, handleManualRefresh);

    return () => {
      active = false;
      unsubscribe();
      window.removeEventListener(ENTITLEMENT_REFRESH_EVENT, handleManualRefresh);
    };
  }, [isManagedRole, normalizedRole, fetchEntitlement]);

  // Live Firestore listener on the active subscription document so admin lock/unlock or payment changes
  // take effect immediately on open school, parent, and student portals without polling on every tab switch.
  const activeSubscriptionId = entitlement?.subscriptionId || null;
  useEffect(() => {
    if (!isManagedRole || !activeSubscriptionId || !auth.currentUser) return;
    let firstSnapshot = true;
    const unsub = onSnapshot(
      doc(db, 'billingSubscriptions', activeSubscriptionId),
      () => {
        if (firstSnapshot) {
          firstSnapshot = false;
          return;
        }
        void fetchEntitlement();
      },
      () => undefined
    );
    return () => unsub();
  }, [isManagedRole, activeSubscriptionId, fetchEntitlement]);

  // Live Firestore listener on accountRestrictions for the resolved account so manual admin locks/unlocks
  // take effect immediately even if subscriptionId hasn't changed.
  const activeAccountId = entitlement?.accountId || null;
  useEffect(() => {
    if (!isManagedRole || !activeAccountId || !auth.currentUser) return;
    let firstSnapshot = true;
    const unsub = onSnapshot(
      query(collection(db, 'accountRestrictions'), where('targetAccountId', '==', activeAccountId)),
      () => {
        if (firstSnapshot) {
          firstSnapshot = false;
          return;
        }
        void fetchEntitlement();
      },
      () => undefined
    );
    return () => unsub();
  }, [isManagedRole, activeAccountId, fetchEntitlement]);

  // Live Firestore listeners on user, student/individualStudents, and school records so Coding Lab grants
  // or newly assigned programmes update open portals in real time.
  const activeSchoolId = entitlement?.schoolId || null;
  useEffect(() => {
    if (!isManagedRole || !auth.currentUser) return;
    const effective = getEffectiveAuth();
    const targetUid = effective.isMasquerading
      ? effective.effectiveUid || effective.effectiveStudentDocId || auth.currentUser.uid
      : auth.currentUser.uid;
    const targetSchoolId = activeSchoolId || effective.effectiveSchoolId || '';
    const unsubs: Array<() => void> = [];

    const subscribeDoc = (ref: ReturnType<typeof doc>) => {
      let firstSnapshot = true;
      const unsub = onSnapshot(
        ref,
        () => {
          if (firstSnapshot) {
            firstSnapshot = false;
            return;
          }
          void fetchEntitlement();
        },
        () => undefined
      );
      unsubs.push(unsub);
    };

    const subscribeQuery = (q: ReturnType<typeof query>) => {
      let firstSnapshot = true;
      const unsub = onSnapshot(
        q,
        () => {
          if (firstSnapshot) {
            firstSnapshot = false;
            return;
          }
          void fetchEntitlement();
        },
        () => undefined
      );
      unsubs.push(unsub);
    };

    const sessionStudentDocId =
      normalizedRole === 'student' && !effective.isMasquerading && typeof sessionStorage !== 'undefined'
        ? String(sessionStorage.getItem('studentDocId') || '').trim()
        : '';

    if (targetUid) {
      subscribeDoc(doc(db, 'users', targetUid));
      if (normalizedRole === 'student') {
        subscribeQuery(query(collection(db, 'students'), where('firebaseUid', '==', targetUid), limit(5)));
        subscribeQuery(query(collection(db, 'individualStudents'), where('firebaseUid', '==', targetUid), limit(5)));
        subscribeQuery(query(collection(db, 'students'), where('userId', '==', targetUid), limit(5)));
        subscribeQuery(query(collection(db, 'individualStudents'), where('userId', '==', targetUid), limit(5)));
      }
      if (normalizedRole === 'parent') {
        subscribeQuery(query(collection(db, 'billingSubscriptions'), where('parentId', '==', targetUid), limit(100)));
        subscribeQuery(query(collection(db, 'students'), where('parentId', '==', targetUid), limit(50)));
        subscribeQuery(query(collection(db, 'individualStudents'), where('parentId', '==', targetUid), limit(50)));
        subscribeQuery(query(collection(db, 'programme_enrollments'), where('parentId', '==', targetUid), limit(100)));
      }
    }
    const extraStudentDocId =
      normalizedRole === 'student'
        ? (activeAccountId && activeAccountId !== targetUid
            ? activeAccountId
            : sessionStudentDocId && sessionStudentDocId !== targetUid
            ? sessionStudentDocId
            : '')
        : '';
    if (extraStudentDocId) {
      subscribeDoc(doc(db, 'students', extraStudentDocId));
      subscribeDoc(doc(db, 'individualStudents', extraStudentDocId));
    }
    if (targetSchoolId) {
      subscribeDoc(doc(db, 'schools', targetSchoolId));
    }

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [isManagedRole, normalizedRole, activeAccountId, activeSchoolId, fetchEntitlement]);

  const isRouteAllowed = useCallback(
    (pathname: string) => {
      if (!entitlement) return true;
      if (entitlement.role === 'admin' || entitlement.role === 'staff') return true;
      // For parents with multiple children where at least one child is still active,
      // apply union capability gating so active children remain usable while expired-only/capability restrictions hold.
      if (entitlement.role === 'parent' && !entitlement.allChildrenLocked) {
        return isPortalRouteAllowedByCapabilities(pathname, entitlement);
      }
      if (entitlement.isLocked) {
        return isPortalRouteAllowedDuringLockdown(pathname, entitlement);
      }
      return isPortalRouteAllowedByCapabilities(pathname, entitlement);
    },
    [entitlement]
  );

  const isNavPathLocked = useCallback(
    (path: string) => {
      if (!entitlement) return false;
      return !isRouteAllowed(path);
    },
    [entitlement, isRouteAllowed]
  );

  const isChildLocked = useCallback(
    (childId: string) => {
      if (!entitlement || !childId) return false;
      return (entitlement.lockedChildIds || []).includes(childId);
    },
    [entitlement]
  );

  const capabilities = entitlement?.effectiveCapabilities ?? null;
  const basicHistoricalOnlyMode = Boolean(
    entitlement?.basicHistoricalOnlyMode || entitlement?.effectiveCapabilities?.basicHistoricalOnlyMode
  );

  const hasCapability = useCallback(
    (key: CapabilityFlagKey) => {
      if (!entitlement || entitlement.role === 'admin' || entitlement.role === 'staff') return true;
      if (key === 'hasCodingLab' && hasActiveCodingLabOverrideGrant(entitlement)) {
        return true;
      }
      if (entitlement.isLocked) return false;
      if (basicHistoricalOnlyMode) return false;
      const caps = entitlement.effectiveCapabilities;
      if (!caps || (!caps.hasActiveProgrammes && !caps.hasOnlyExpiredProgrammes)) return true;
      return Boolean(caps[key]);
    },
    [entitlement, basicHistoricalOnlyMode]
  );

  const value = useMemo(
    () => ({
      entitlement,
      capabilities,
      basicHistoricalOnlyMode,
      loading,
      error,
      refreshEntitlement: fetchEntitlement,
      isRouteAllowed,
      isNavPathLocked,
      isChildLocked,
      hasCapability,
    }),
    [
      entitlement,
      capabilities,
      basicHistoricalOnlyMode,
      loading,
      error,
      fetchEntitlement,
      isRouteAllowed,
      isNavPathLocked,
      isChildLocked,
      hasCapability,
    ]
  );

  return (
    <SubscriptionEntitlementContext.Provider value={value}>
      {children}
    </SubscriptionEntitlementContext.Provider>
  );
};

export function useSubscriptionEntitlement(): SubscriptionEntitlementContextValue {
  return useContext(SubscriptionEntitlementContext);
}
