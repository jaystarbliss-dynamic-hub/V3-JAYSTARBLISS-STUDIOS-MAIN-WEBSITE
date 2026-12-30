import { auth, db, getDatabaseHeaders, getStandbyFirestore } from './firebase';
import { runSuperadminBrowserFinancialReset } from './financialResetClient';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import { 
  collection, doc, getDoc, getDocs, setDoc, updateDoc, 
  addDoc, query, where, limit, serverTimestamp 
} from 'firebase/firestore';
import { SUPER_ADMIN_EMAILS, resolveCanonicalAdminScope } from '../utils/adminRbac';
import {
  handleBillingAdminFirestoreFallback,
} from './billingFirestoreFallback';
import {
  buildStudentAccessIndexEntry,
  invalidateStudentAccessIndexHashes,
  syncStudentAccessIndexEntryDetailed,
} from './studentAccessIndex';
import { claimGlobalUsername } from './usernameRegistry';
import { computeSchoolProgrammeCheckoutSelection } from './schoolProgrammeEntitlement';
import {
  classifyProgrammeBillingSource,
  doesChildSubCoverProgramme,
  extractRecordPeriodEndIso,
  isPaymentVisibleInParentHistory,
  isSchoolStudentRecord,
  isSubscriptionRecordCurrentlyCovered,
  resolveCatalogProgramFee,
  resolveProgrammeContractFee,
  resolveProgrammeRemainingBalance,
  selectPreferredStudentSubscription,
} from '../../api/_lib/billing-responsibility';
import {
  buildProgrammeDedupKeys,
  computeParentBillingTotals,
  filterGenuinePendingParentEnrollmentRequests,
  isNonBillableOrHistoricalProgramme,
  mergeNonEmptyStudentDocs,
  resolveAuthoritativeNextDueDate,
  resolveCanonicalProgrammeFee,
  resolveEarliestPayableDueDate,
  resolveParentDisplayPaymentStatus,
  sanitizeFeeItemForParent,
} from '../../api/_lib/parent-billing-resolver';
import {
  dedupeAndFilterParentChildren,
  hasStructuredEmbeddedEnrollments,
  shouldSynthesizeActiveConfiguredProgramme,
} from '../../api/_lib/billing-account-hygiene';

export interface FeePolicy { percentage: number; flat: number; cap: number; waiveFlatBelow: number; enabled: boolean; }
export interface WithdrawalFeePolicy { percentage: number; flat: number; cap: number; enabled: boolean; }
export interface PaymentPlan { id: string; name: string; role: 'student' | 'school'; baseAmount: number; durationWeeks: number; teachingModes: string[]; description: string; active: boolean; }
export interface PaymentConfig { version: number; parentFeePolicy: FeePolicy; schoolFeePolicy: FeePolicy; withdrawalFeePolicy: WithdrawalFeePolicy; minimumWithdrawalAmount: number; plans: Record<string, PaymentPlan>; }

const defaultFeePolicy: FeePolicy = { percentage: 1.5, flat: 100, cap: 2000, waiveFlatBelow: 2500, enabled: true };
const defaultWithdrawalFeePolicy: WithdrawalFeePolicy = { percentage: 0, flat: 0, cap: 0, enabled: false };

export const DEFAULT_PAYMENT_CONFIG: PaymentConfig = {
  version: 3,
  parentFeePolicy: { ...defaultFeePolicy },
  schoolFeePolicy: { ...defaultFeePolicy },
  withdrawalFeePolicy: { ...defaultWithdrawalFeePolicy },
  minimumWithdrawalAmount: 1000,
  plans: {}
};

const mergeClientConfig = (raw: Record<string, any> | undefined): PaymentConfig => {
  const value = raw || {};
  const plans: Record<string, PaymentPlan> = {};
  Object.entries(value.plans || {}).forEach(([id, plan]) => {
    if (plan && typeof plan === 'object') {
      plans[id] = {
        id,
        name: (plan as any).name || (plan as any).title || 'Tuition Plan',
        role: (plan as any).role || 'student',
        baseAmount: Number((plan as any).baseAmount || (plan as any).fee || (plan as any).price || 0),
        durationWeeks: Number((plan as any).durationWeeks || 4),
        teachingModes: Array.isArray((plan as any).teachingModes)
          ? (plan as any).teachingModes.filter((item: unknown): item is string => typeof item === 'string')
          : ['Interactive Live Session', 'Personalized Mentorship'],
        description: (plan as any).description || '',
        active: (plan as any).active !== false
      } as PaymentPlan;
    }
  });
  return {
    ...DEFAULT_PAYMENT_CONFIG,
    ...value,
    parentFeePolicy: { ...DEFAULT_PAYMENT_CONFIG.parentFeePolicy, ...(value.parentFeePolicy || {}) },
    schoolFeePolicy: { ...DEFAULT_PAYMENT_CONFIG.schoolFeePolicy, ...(value.schoolFeePolicy || {}) },
    withdrawalFeePolicy: { ...DEFAULT_PAYMENT_CONFIG.withdrawalFeePolicy, ...(value.withdrawalFeePolicy || {}) },
    minimumWithdrawalAmount: Number(value.minimumWithdrawalAmount || DEFAULT_PAYMENT_CONFIG.minimumWithdrawalAmount),
    plans
  };
};

export const getClientPaymentConfig = async (): Promise<PaymentConfig> => {
  try {
    const publicSnap = await getDoc(doc(db, 'payment_config', 'settings')).catch(() => null);
    if (publicSnap?.exists()) {
      return mergeClientConfig(publicSnap.data());
    }
    const adminSnap = await getDoc(doc(db, 'settings', 'billing')).catch(() => null);
    if (adminSnap?.exists()) {
      return mergeClientConfig(adminSnap.data());
    }
  } catch (err) {
    console.warn('Direct payment config fetch notice:', err);
  }
  return DEFAULT_PAYMENT_CONFIG;
};

export const waitForAuthenticatedUser = async (timeoutMs = 5000): Promise<FirebaseUser | null> => {
  if (auth.currentUser) return auth.currentUser;
  try {
    if (typeof (auth as any).authStateReady === 'function') {
      await Promise.race([
        (auth as any).authStateReady(),
        new Promise((resolve) => setTimeout(resolve, timeoutMs)),
      ]);
      if (auth.currentUser) return auth.currentUser;
    }
  } catch {
    // Fall back to onAuthStateChanged listener below
  }
  return await new Promise<FirebaseUser | null>((resolve) => {
    let settled = false;
    const finish = (u: FirebaseUser | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      unsubscribe();
      resolve(u);
    };
    const timer = setTimeout(() => finish(auth.currentUser), timeoutMs);
    const unsubscribe = onAuthStateChanged(auth, (u) => {
      if (u) finish(u);
    });
  });
};

export const billingGet = async <T>(path: string): Promise<T> => {
  const user = await waitForAuthenticatedUser();
  if (!user) throw new Error('Please sign in again.');

  // Check if API endpoint is active and returns valid data (not dev mock)
  try {
    const token = await user.getIdToken();
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15000);
    const response = await fetch(`/.netlify/functions/${path}`, {
      headers: { Authorization: `Bearer ${token}`, ...getDatabaseHeaders() },
      signal: controller.signal
    }).catch(() => null);
    clearTimeout(timeoutId);

    if (response && response.ok) {
      const data = await response.json().catch(() => null);
      if (data && !data.fallback && data.status !== 'dev_mock_success' && (data.config || data.schoolBilling || data.payments || data.schools || data.banks)) {
        return data as T;
      }
    }
  } catch {
    // Fall back directly to Firestore below
  }

  // Resilient Direct Firestore resolution
  if (path.startsWith('billing-data') || path.startsWith('billing') || path === 'billing/me') {
    try {
      const config = await getClientPaymentConfig();
      const cachedRole = String(
        sessionStorage.getItem('userRole') || 
        localStorage.getItem('jaystar_cached_user_role') || 
        ''
      ).toLowerCase();
      const cachedSchoolId = sessionStorage.getItem('schoolId') || sessionStorage.getItem('schoolDocId') || localStorage.getItem('jaystar_cached_school_id') || '';

      // Parse any query params in path
      const urlParams = new URLSearchParams(path.includes('?') ? path.split('?')[1] : '');
      const querySchoolId = urlParams.get('schoolId') || '';

      // 1. Fetch current user document
      let userDocData: any = null;
      try {
        const uSnap = await getDoc(doc(db, 'users', user.uid));
        if (uSnap.exists()) {
          userDocData = uSnap.data();
        }
      } catch (uErr) {
        console.warn('User document lookup notice:', uErr);
      }

      const userEmailLower = String(user.email || userDocData?.email || '').toLowerCase();
      const rawUserRole = String(userDocData?.role || cachedRole || 'student').trim().toLowerCase();
      const isActualAdmin =
        SUPER_ADMIN_EMAILS.has(userEmailLower) ||
        rawUserRole === 'superadmin' ||
        resolveCanonicalAdminScope(rawUserRole) !== null;

      let effectiveRole: 'admin' | 'school' | 'parent' | 'staff' | 'student';
      let masqueradeRole: string | null = null;
      if (isActualAdmin && typeof window !== 'undefined') {
        try {
          const rawMasq = sessionStorage.getItem('admin_masquerade');
          if (rawMasq) {
            const parsed = JSON.parse(rawMasq);
            if (parsed?.isMasquerading && parsed?.targetRole) {
              masqueradeRole = String(parsed.targetRole).trim().toLowerCase();
            }
          }
        } catch {
          masqueradeRole = null;
        }
      }

      const resolvedRoleSource = masqueradeRole || rawUserRole;
      if (
        !masqueradeRole &&
        (isActualAdmin ||
          resolvedRoleSource === 'superadmin' ||
          resolveCanonicalAdminScope(resolvedRoleSource) !== null)
      ) {
        effectiveRole = 'admin';
      } else if (['school', 'partner_school', 'school_admin', 'institution'].includes(resolvedRoleSource)) {
        effectiveRole = 'school';
      } else if (['parent', 'guardian'].includes(resolvedRoleSource)) {
        effectiveRole = 'parent';
      } else if (['tutor', 'staff', 'instructor', 'teacher'].includes(resolvedRoleSource)) {
        effectiveRole = 'staff';
      } else if (['student', 'individual_student'].includes(resolvedRoleSource)) {
        effectiveRole = 'student';
      } else if (Boolean(querySchoolId) || Boolean(userDocData?.schoolId) || Boolean(cachedSchoolId)) {
        effectiveRole = 'school';
      } else {
        effectiveRole = 'student';
      }

      // 2. School Role Handler
      if (effectiveRole === 'school') {
        let schoolDoc: any = null;
        const targetSchoolId = String(querySchoolId || userDocData?.schoolId || cachedSchoolId || '').trim();

        if (targetSchoolId) {
          const sSnap = await getDoc(doc(db, 'schools', targetSchoolId)).catch(() => null);
          if (sSnap && sSnap.exists()) {
            schoolDoc = { id: sSnap.id, ...sSnap.data() };
          }
        }

        // If not found by direct ID, search in schools collection
        if (!schoolDoc) {
          const userEmail = (user.email || String(userDocData?.email || '')).toLowerCase();
          const allSchoolsSnap = await getDocs(query(collection(db, 'schools'), limit(100))).catch(() => ({ docs: [] } as any));
          
          for (const d of allSchoolsSnap.docs) {
            const data = d.data();
            const contactEmail = String(data.contactEmail || data.email || '').toLowerCase();
            const adminUid = String(data.adminUid || data.firebaseUid || '');
            if (
              d.id === user.uid || 
              d.id === targetSchoolId || 
              (userEmail && contactEmail === userEmail) || 
              (adminUid && adminUid === user.uid)
            ) {
              schoolDoc = { id: d.id, ...data };
              break;
            }
          }

          // If still not matched and targetSchoolId is provided, check if first school exists
          if (!schoolDoc && allSchoolsSnap.docs.length > 0 && !targetSchoolId) {
            const first = allSchoolsSnap.docs[0];
            schoolDoc = { id: first.id, ...first.data() };
          }
        }

        const effectiveSchoolId = schoolDoc?.id || targetSchoolId || user.uid;
        const recipientIds = Array.from(new Set([user.uid, effectiveSchoolId, schoolDoc?.previousAdminUid].filter(Boolean)));
        const [
          schoolPaymentsSnap,
          userPaymentsSnap,
          prevUserPaymentsSnap,
          enrollmentsSnap,
          studentsSnap,
          indStudentsSnap,
          notifSnap,
          schoolSubsSnap
        ] = await Promise.all([
          getDocs(query(collection(db, 'payments'), where('schoolId', '==', effectiveSchoolId), limit(200))).catch(() => ({ docs: [] } as any)),
          getDocs(query(collection(db, 'payments'), where('userId', '==', user.uid), limit(100))).catch(() => ({ docs: [] } as any)),
          schoolDoc?.previousAdminUid
            ? getDocs(query(collection(db, 'payments'), where('userId', '==', String(schoolDoc.previousAdminUid)), limit(100))).catch(() => ({ docs: [] } as any))
            : Promise.resolve({ docs: [] } as any),
          getDocs(query(collection(db, 'enrollment_requests'), where('schoolId', '==', effectiveSchoolId), limit(100))).catch(() => ({ docs: [] } as any)),
          getDocs(query(collection(db, 'students'), where('schoolId', '==', effectiveSchoolId), limit(200))).catch(() => ({ docs: [] } as any)),
          getDocs(query(collection(db, 'individualStudents'), where('schoolId', '==', effectiveSchoolId), limit(200))).catch(() => ({ docs: [] } as any)),
          getDocs(query(collection(db, 'notifications'), where('recipientId', 'in', recipientIds.slice(0, 10)), limit(30))).catch(() => ({ docs: [] } as any)),
          getDocs(query(collection(db, 'billingSubscriptions'), where('schoolId', '==', effectiveSchoolId), limit(100))).catch(() => ({ docs: [] } as any))
        ]);

        const paymentMap = new Map<string, any>();
        [...schoolPaymentsSnap.docs, ...userPaymentsSnap.docs, ...prevUserPaymentsSnap.docs].forEach((d: any) => {
          if (!paymentMap.has(d.id)) {
            paymentMap.set(d.id, { id: d.id, ...d.data() });
          }
        });
        const schoolPayments = Array.from(paymentMap.values()).sort(
          (a: any, b: any) => new Date(b.paidAt || b.createdAt || 0).getTime() - new Date(a.paidAt || a.createdAt || 0).getTime()
        );

        const studentMap = new Map<string, any>();
        [...indStudentsSnap.docs, ...studentsSnap.docs].forEach((d: any) => {
          if (!studentMap.has(d.id)) {
            studentMap.set(d.id, { id: d.id, ...d.data() });
          }
        });
        const studentsList = Array.from(studentMap.values());

        const subDocsMap = new Map<string, Record<string, any>>();
        const schoolBillingSubscriptions: Array<Record<string, any>> = [];
        (schoolSubsSnap.docs || []).forEach((d: any) => {
          const sData = d.data() || {};
          const entry = { id: d.id, ...sData };
          const isProgSub =
            String(d.id).startsWith(`school_${effectiveSchoolId}_programme_`) ||
            String(sData.accountType || '').toUpperCase() === 'SCHOOL_PROGRAMME';
          if (isProgSub) {
            schoolBillingSubscriptions.push(entry);
            subDocsMap.set(d.id, entry);
            const progId = String(sData.programId || sData.programmeId || '').trim();
            if (progId) subDocsMap.set(progId, entry);
          }
        });

        const schoolBilling = schoolDoc?.billing || userDocData?.billing || null;
        const schoolPrograms = schoolDoc?.programs || [];
        const checkoutSummary = computeSchoolProgrammeCheckoutSelection({
          rawPrograms: Array.isArray(schoolPrograms) ? schoolPrograms : [],
          schoolId: effectiveSchoolId,
          rosterStudentCount: studentsList.length,
          subscriptionDocsByProgramId: subDocsMap,
          requireExplicitSelection: false,
        });

        const schoolInfo = schoolDoc ? {
          id: schoolDoc.id,
          name: schoolDoc.name || 'Partner School',
          schoolCode: schoolDoc.schoolCode || '',
          contactEmail: schoolDoc.contactEmail || schoolDoc.email || user.email || '',
          address: schoolDoc.address || '',
          phone: schoolDoc.phone || '',
          programs: schoolPrograms,
          billing: schoolBilling
        } : {
          id: effectiveSchoolId,
          name: userDocData?.name || 'Partner School',
          schoolCode: '',
          contactEmail: user.email || '',
          programs: schoolPrograms,
          billing: schoolBilling
        };

        const verifiedSchoolPayments = schoolPayments.filter((p: any) => isSuccessfulPaymentRecord(p));
        return {
          role: 'school',
          config,
          schoolInfo,
          schoolBilling,
          schoolPrograms,
          normalizedSchoolPrograms: checkoutSummary.allNormalizedProgrammes,
          schoolBillingSubscriptions,
          isLegacyGlobalBillingMode: checkoutSummary.isLegacyGlobalMode,
          payments: schoolPayments,
          billingSummary: {
            totalPaid: verifiedSchoolPayments.reduce((acc: number, p: any) => acc + extractPaymentAmountNaira(p), 0),
            monthlyRevenue: 0,
            transactionFees: verifiedSchoolPayments.reduce((acc: number, p: any) => acc + Number(p.transactionFee || 0), 0),
            paymentCount: verifiedSchoolPayments.length,
            lastPaidAt: verifiedSchoolPayments[0]?.paidAt || null,
            nextPaymentDue: schoolBilling ? schoolBilling.nextDueDate || null : null,
            overdue: schoolBilling ? schoolBilling.status === 'OVERDUE' : false
          },
          enrollments: enrollmentsSnap.docs.map((d: any) => ({ id: d.id, ...d.data() })),
          students: studentsList,
          notifications: notifSnap.docs.map((d: any) => ({ id: d.id, ...d.data() }))
        } as unknown as T;
      }

      // 3. Parent Role Handler (complete parity with billing-data.ts)
      if (effectiveRole === 'parent') {
        const userEmail = (user.email || String(userDocData?.email || '')).toLowerCase().trim();
        const childQueries: Promise<any>[] = [
          getDocs(query(collection(db, 'individualStudents'), where('parentId', '==', user.uid), limit(100))).catch(() => ({ docs: [] } as any)),
          getDocs(query(collection(db, 'individualStudents'), where('parentUid', '==', user.uid), limit(100))).catch(() => ({ docs: [] } as any)),
          getDocs(query(collection(db, 'individualStudents'), where('parentUserId', '==', user.uid), limit(100))).catch(() => ({ docs: [] } as any)),
          getDocs(query(collection(db, 'individualStudents'), where('guardianId', '==', user.uid), limit(100))).catch(() => ({ docs: [] } as any)),
          getDocs(query(collection(db, 'students'), where('parentId', '==', user.uid), limit(100))).catch(() => ({ docs: [] } as any)),
          getDocs(query(collection(db, 'students'), where('parentUid', '==', user.uid), limit(100))).catch(() => ({ docs: [] } as any)),
          getDocs(query(collection(db, 'students'), where('parentUserId', '==', user.uid), limit(100))).catch(() => ({ docs: [] } as any)),
          getDocs(query(collection(db, 'students'), where('guardianId', '==', user.uid), limit(100))).catch(() => ({ docs: [] } as any)),
          getDocs(query(collection(db, 'enrollment_requests'), where('parentId', '==', user.uid), limit(100))).catch(() => ({ docs: [] } as any)),
          getDocs(query(collection(db, 'programs'), limit(200))).catch(() => ({ docs: [] } as any)),
          getDocs(query(collection(db, 'notifications'), where('recipientId', '==', user.uid), limit(25))).catch(() => ({ docs: [] } as any)),
        ];
        if (userEmail) {
          childQueries.push(
            getDocs(query(collection(db, 'individualStudents'), where('parentEmail', '==', userEmail), limit(100))).catch(() => ({ docs: [] } as any)),
            getDocs(query(collection(db, 'individualStudents'), where('guardianEmail', '==', userEmail), limit(100))).catch(() => ({ docs: [] } as any)),
            getDocs(query(collection(db, 'students'), where('parentEmail', '==', userEmail), limit(100))).catch(() => ({ docs: [] } as any)),
            getDocs(query(collection(db, 'students'), where('guardianEmail', '==', userEmail), limit(100))).catch(() => ({ docs: [] } as any)),
            getDocs(query(collection(db, 'enrollment_requests'), where('parentEmail', '==', userEmail), limit(100))).catch(() => ({ docs: [] } as any))
          );
        }

        const initialSnaps = await Promise.all(childQueries);
        const programsSnap = initialSnaps[9];
        const notifSnap = initialSnaps[10];
        const enrollmentMap = new Map<string, any>();
        const studentCandidates: Array<{
          docId: string;
          data: Record<string, any>;
          sourceCollection?: string;
          allowExplicitLinkFallback?: boolean;
        }> = [];

        initialSnaps.forEach((snap: any, idx: number) => {
          if (idx === 9 || idx === 10 || !snap?.docs) return;
          snap.docs.forEach((d: any) => {
            const raw = d.data() || {};
            const col = d.ref?.parent?.id || '';
            if (col === 'enrollment_requests' || idx === 8 || idx === 15) {
              const erParentId = String(raw.parentId || raw.parentUid || '').trim();
              const erEmail = String(raw.parentEmail || '').toLowerCase().trim();
              if (erParentId === user.uid || (userEmail && erEmail === userEmail)) {
                enrollmentMap.set(d.id, { id: d.id, ...raw });
              }
              return;
            }
            studentCandidates.push({
              docId: d.id,
              data: raw,
              sourceCollection: col,
              allowExplicitLinkFallback: false,
            });
          });
        });

        const parentStudents = dedupeAndFilterParentChildren(studentCandidates, {
          parentUid: user.uid,
          parentEmail: userEmail,
          mergeDocs: mergeNonEmptyStudentDocs,
        }).map((c) => ({
          ...c,
          isSchoolStudent: isSchoolStudentRecord(c),
        }));
        const verifiedStudentIds = parentStudents.map((s) => s.id);
        const verifiedStudentIdSet = new Set<string>(
          parentStudents
            .flatMap((s) => [
              s.id,
              String(s.firebaseUid || '').trim(),
              String(s.studentDocId || '').trim(),
              String(s.linkedStudentId || '').trim(),
              ...(Array.isArray(s._docAliases) ? s._docAliases : []),
            ])
            .filter(Boolean)
        );

        const publishedPrograms = (programsSnap?.docs || []).map((d: any) => ({ id: d.id, ...d.data() }));
        const catalogById = new Map<string, any>();
        const catalogByTitle = new Map<string, any>();
        publishedPrograms.forEach((p: any) => {
          catalogById.set(p.id, p);
          const t = String(p.title || p.name || '').trim().toLowerCase();
          if (t) catalogByTitle.set(t, p);
        });
        const lookupCatalogFee = (progId: string, progName: string, mode?: string): number => {
          const hit =
            (progId ? catalogById.get(progId) : null) ||
            (progName ? catalogByTitle.get(progName.trim().toLowerCase()) : null) ||
            null;
          return resolveCatalogProgramFee(hit, mode);
        };

        const relatedQueries: Promise<any>[] = [
          getDocs(query(collection(db, 'programme_enrollments'), where('parentId', '==', user.uid), limit(100))).catch(() => ({ docs: [] } as any)),
          getDocs(query(collection(db, 'billingSubscriptions'), where('parentId', '==', user.uid), limit(100))).catch(() => ({ docs: [] } as any)),
          getDocs(query(collection(db, 'payments'), where('parentId', '==', user.uid), limit(100))).catch(() => ({ docs: [] } as any)),
          getDocs(query(collection(db, 'payments'), where('userId', '==', user.uid), limit(100))).catch(() => ({ docs: [] } as any)),
        ];
        for (let i = 0; i < verifiedStudentIds.length; i += 10) {
          const chunk = verifiedStudentIds.slice(i, i + 10);
          relatedQueries.push(
            getDocs(query(collection(db, 'programme_enrollments'), where('studentDocId', 'in', chunk), limit(100))).catch(() => ({ docs: [] } as any)),
            getDocs(query(collection(db, 'programme_enrollments'), where('studentId', 'in', chunk), limit(100))).catch(() => ({ docs: [] } as any)),
            getDocs(query(collection(db, 'billingSubscriptions'), where('studentId', 'in', chunk), limit(100))).catch(() => ({ docs: [] } as any)),
            getDocs(query(collection(db, 'payments'), where('studentId', 'in', chunk), limit(100))).catch(() => ({ docs: [] } as any))
          );
        }

        const relSnaps = await Promise.all(relatedQueries);
        const progEnrMap = new Map<string, any>();
        const subMap = new Map<string, any>();
        const subByEnrollmentId = new Map<string, any>();
        const subByChildId = new Map<string, any>();
        const payMap = new Map<string, any>();

        const ingestRel = (snap: any, kind: 'enr' | 'sub' | 'pay') => {
          (snap?.docs || []).forEach((d: any) => {
            const data = { id: d.id, ...d.data() };
            if (kind === 'enr') {
              if (!progEnrMap.has(d.id)) progEnrMap.set(d.id, data);
            } else if (kind === 'sub') {
              if (!subMap.has(d.id)) {
                subMap.set(d.id, data);
                if (data.programmeEnrollmentId) subByEnrollmentId.set(String(data.programmeEnrollmentId), data);
                if (data.studentId) subByChildId.set(String(data.studentId), data);
              }
            } else if (!payMap.has(d.id)) {
              payMap.set(d.id, data);
            }
          });
        };

        ingestRel(relSnaps[0], 'enr');
        ingestRel(relSnaps[1], 'sub');
        ingestRel(relSnaps[2], 'pay');
        ingestRel(relSnaps[3], 'pay');
        for (let i = 4; i < relSnaps.length; i += 4) {
          ingestRel(relSnaps[i], 'enr');
          ingestRel(relSnaps[i + 1], 'enr');
          ingestRel(relSnaps[i + 2], 'sub');
          ingestRel(relSnaps[i + 3], 'pay');
        }

        const parentPayments = Array.from(payMap.values())
          .filter((p: any) => isPaymentVisibleInParentHistory(p, { parentUid: user.uid, childIds: verifiedStudentIdSet }))
          .sort((a: any, b: any) => new Date(b.paidAt || b.createdAt || 0).getTime() - new Date(a.paidAt || a.createdAt || 0).getTime());
        const verifiedParentPayments = parentPayments.filter((p: any) => isSuccessfulPaymentRecord(p));

        const nowDate = new Date();
        const nowMs = nowDate.getTime();
        const feeItems: any[] = [];
        const schoolSponsoredItems: any[] = [];
        const allProgEnrollments = Array.from(progEnrMap.values());

        const readOverrideMeta = (subDoc: any) => {
          const ov = subDoc?.override;
          const ovExpMs = ov?.expiresAt ? new Date(ov.expiresAt).getTime() : NaN;
          const hasActiveOverride = Boolean(ov?.active && Number.isFinite(ovExpMs) && ovExpMs > nowMs);
          const isExempt = Boolean(
            subDoc?.isComplimentary === true ||
              subDoc?.exemption?.exempt === true ||
              String(subDoc?.status || '').toUpperCase() === 'EXEMPT'
          );
          return {
            hasActiveOverride,
            overrideExpiresAt: hasActiveOverride ? String(ov.expiresAt) : null,
            overrideReason: hasActiveOverride ? String(ov.reason || '') : null,
            isExempt,
            exemptionReason: isExempt ? String(subDoc?.exemption?.reason || '') : null,
          };
        };

        parentStudents.forEach((child: any) => {
          const isSchoolChild = isSchoolStudentRecord(child);
          const childName = child.fullName || child.studentName || child.name || 'Student';
          const childPlan =
            child.currentBillableProgramTitle ||
            child.programTitle ||
            child.programName ||
            child.plan ||
            child.track ||
            'Academy Track';
          const childTutorId = String(child.tutorId || child.staffId || child.assignedTutorId || child.assignedStaffId || '');
          const childTutorName = String(child.tutorName || child.assignedTutorName || child.mentorName || 'Assigned Academy Tutor');
          const childSubCandidates = [
            subMap.get(`parent_${user.uid}_child_${child.id}`),
            subMap.get(`student_${child.id}`),
            subByChildId.get(child.id),
          ].filter(Boolean);
          const childSub = selectPreferredStudentSubscription(childSubCandidates, nowDate);
          const childOvMeta = readOverrideMeta(childSub);
          const childAmountPaid = Math.max(0, Number(child.amountPaid ?? childSub?.amountPaid ?? 0));
          const childIsPartial = isPartiallyPaidStatus(child.paymentStatus ?? childSub?.status ?? child.status);
          const childSubCovered = isSubscriptionRecordCurrentlyCovered(childSub, nowDate);
          const childCovered = isSubscriptionRecordCurrentlyCovered(child, nowDate) || childSubCovered;
          const childValidUntil =
            resolveAuthoritativeNextDueDate({ record: child, subscription: childSub, childFallback: child }) ||
            extractRecordPeriodEndIso(childSub) ||
            extractRecordPeriodEndIso(child) ||
            null;
          const seenKeys = new Set<string>();
          const claimUniqueKeys = (entry: Record<string, any>): boolean => {
            const keys = buildProgrammeDedupKeys(entry);
            if (keys.some((k) => seenKeys.has(k))) return false;
            keys.forEach((k) => seenKeys.add(k));
            return true;
          };

          // 1. programme_enrollments docs
          const matchingChildEnrs = allProgEnrollments.filter((enr: any) => {
            const ids = [enr.studentDocId, enr.studentId, enr.childId, enr.studentUid]
              .map((v) => String(v || '').trim())
              .filter(Boolean);
            return ids.includes(child.id) || (child.firebaseUid && ids.includes(String(child.firebaseUid)));
          });
          let hadAnyExplicitEnrolment = matchingChildEnrs.length > 0;
          const childEnrs = matchingChildEnrs.filter((enr: any) => {
            if (isNonBillableOrHistoricalProgramme(enr, child, nowDate)) {
              buildProgrammeDedupKeys({ ...enr, programmeEnrollmentId: enr.id }).forEach((k) => seenKeys.add(k));
              return false;
            }
            return true;
          });

          childEnrs.forEach((enr: any) => {
            const progId = String(enr.programId || enr.id).trim();
            const progName = String(enr.programTitle || enr.programName || enr.title || childPlan).trim();
            if (!claimUniqueKeys({ ...enr, programmeEnrollmentId: enr.id, programId: progId, programTitle: progName })) return;

            const billingSource = classifyProgrammeBillingSource(enr, child);
            const enrSub = subByEnrollmentId.get(enr.id) || subMap.get(`prog_enr_${enr.id}`) || null;
            const childCoversEnr = !enrSub && doesChildSubCoverProgramme(childSub, enr, nowDate);
            const effectiveEnrSub = enrSub || (childCoversEnr ? childSub : null);
            const ovMeta = readOverrideMeta(effectiveEnrSub);
            const stNorm = String(enr.paymentStatus || enr.enrollmentStatus || enr.status || '').toUpperCase();
            const rawPaid = Number(enr.amountPaid ?? effectiveEnrSub?.amountPaid ?? 0);
            const paid = rawPaid > 0 ? rawPaid : childCoversEnr ? childAmountPaid : 0;
            const catalogFee = lookupCatalogFee(progId, progName, enr.deliveryType || enr.teachingMode || child.deliveryType || child.teachingMode);
            const feeResolved = resolveCanonicalProgrammeFee({
              record: enr,
              subscription: effectiveEnrSub,
              catalogFee,
              billingSource,
            });
            const contractFee = feeResolved.agreedFee;
            const nextDueDate =
              resolveAuthoritativeNextDueDate({ record: enr, subscription: effectiveEnrSub || childSub, childFallback: child }) ||
              childValidUntil;
            const validMs = nextDueDate ? new Date(nextDueDate).getTime() : NaN;
            const isPaid =
              (billingSource === 'PARENT_FUNDED' && feeResolved.isExplicitZero && contractFee === 0) ||
              ((stNorm === 'PAID' || stNorm === 'COMPLETED') && (!Number.isFinite(validMs) || validMs > nowMs)) ||
              isSubscriptionRecordCurrentlyCovered(enr, nowDate) ||
              isSubscriptionRecordCurrentlyCovered(enrSub, nowDate) ||
              childCoversEnr;
            const amount = resolveProgrammeRemainingBalance({
              contractFee,
              amountPaid: paid,
              rawRemainingBalance: feeResolved.isCustomAgreement
                ? Math.max(0, contractFee - paid)
                : (enr.remainingBalance ?? effectiveEnrSub?.remainingBalance),
              isPaid,
              billingSource,
            });
            const displayStatus = resolveParentDisplayPaymentStatus({
              billingSource,
              isPaid,
              amountPaid: paid,
              remainingBalance: amount,
              rawStatus: stNorm,
              nextDueDate,
              now: nowDate,
            });
            const itemObj = sanitizeFeeItemForParent({
              id: `${child.id}::${String(enr.tutorId || childTutorId || 'unassigned')}::${progId}`,
              programmeEnrollmentId: enr.id,
              childId: child.id,
              childName,
              childUsername: child.username,
              childClass: child.class || child.grade || 'Standard Track',
              schoolName: isSchoolChild ? String(child.schoolName || enr.schoolName || 'Affiliated School') : '',
              tutorId: String(enr.tutorId || enr.assignedTutorId || childTutorId),
              tutorName: String(enr.tutorName || enr.assignedTutorName || childTutorName),
              programId: progId,
              programName: progName,
              billingSource,
              amount: billingSource === 'SCHOOL_FUNDED' || billingSource === 'COMPLIMENTARY' ? 0 : amount,
              contractAmount: Math.max(0, contractFee),
              amountPaid: Math.max(0, paid),
              status: isPaid ? 'PAID' : isPartiallyPaidStatus(stNorm) || (paid > 0 && amount > 0) ? 'PARTIALLY_PAID' : 'DUE',
              displayStatus,
              cycle: enr.cycle || enr.billingCycle || child.cycle || 'monthly',
              paidThrough: nextDueDate,
              nextDueDate,
              ...ovMeta,
            });
            if (billingSource === 'SCHOOL_FUNDED') {
              schoolSponsoredItems.push({ ...itemObj, billedTo: 'SCHOOL' });
            } else if (billingSource === 'PARENT_FUNDED') {
              feeItems.push({ ...itemObj, billedTo: 'PARENT' });
            }
          });

          // 2. Active structured enrolledPrograms objects
          const structuredEp = hasStructuredEmbeddedEnrollments(child.enrolledPrograms)
            ? (child.enrolledPrograms as any[]).filter((ep: any) => ep && typeof ep === 'object')
            : [];
          if (structuredEp.length > 0) hadAnyExplicitEnrolment = true;
          const activeEp = structuredEp.filter((ep: any) => {
            if (isNonBillableOrHistoricalProgramme(ep, child, nowDate)) {
              buildProgrammeDedupKeys(ep).forEach((k) => seenKeys.add(k));
              return false;
            }
            return true;
          });

          if (activeEp.length > 0) {
            activeEp.forEach((ep: any, idx: number) => {
              const progId = String(ep.programId || ep.id || `prog_${idx}`).trim();
              const progName = String(ep.title || ep.programName || ep.name || childPlan).trim();
              if (!claimUniqueKeys({ ...ep, programId: progId, programTitle: progName })) return;

              const billingSource = classifyProgrammeBillingSource(ep, child);
              const catalogFee = lookupCatalogFee(progId, progName, ep.deliveryType || ep.teachingMode || child.deliveryType || child.teachingMode);
              const feeResolved = resolveCanonicalProgrammeFee({
                record: ep,
                subscription: !isSchoolChild ? childSub : null,
                legacyFallbackRecord: !isSchoolChild ? child : null,
                catalogFee,
                billingSource,
              });
              const contractFee = feeResolved.agreedFee;
              const epCoveredByChildSub = !isSchoolChild && doesChildSubCoverProgramme(childSub, ep, nowDate);
              const rawPaid = Number(ep.amountPaid ?? 0);
              const paid = rawPaid > 0 ? rawPaid : epCoveredByChildSub ? childAmountPaid : 0;
              const stNorm = String(ep.paymentStatus || ep.status || '').toUpperCase();
              const isPaid =
                (billingSource === 'PARENT_FUNDED' && feeResolved.isExplicitZero && contractFee === 0) ||
                stNorm === 'PAID' ||
                stNorm === 'COMPLETED' ||
                isSubscriptionRecordCurrentlyCovered(ep, nowDate) ||
                epCoveredByChildSub ||
                (!isSchoolChild && !childSub && childCovered);
              const progAmount = resolveProgrammeRemainingBalance({
                contractFee,
                amountPaid: paid,
                rawRemainingBalance: feeResolved.isCustomAgreement
                  ? Math.max(0, contractFee - paid)
                  : ep.remainingBalance,
                isPaid,
                billingSource,
              });
              const epNextDueDate =
                resolveAuthoritativeNextDueDate({ record: ep, subscription: childSub, childFallback: child }) ||
                childValidUntil;
              const displayStatus = resolveParentDisplayPaymentStatus({
                billingSource,
                isPaid,
                amountPaid: paid,
                remainingBalance: progAmount,
                rawStatus: stNorm,
                nextDueDate: epNextDueDate,
                now: nowDate,
              });
              const itemObj = sanitizeFeeItemForParent({
                id: `${child.id}::${String(ep.tutorId || childTutorId || 'unassigned')}::${progId}`,
                childId: child.id,
                childName,
                childUsername: child.username,
                childClass: child.class || child.grade || 'Standard Track',
                schoolName: isSchoolChild ? String(child.schoolName || ep.schoolName || 'Affiliated School') : '',
                tutorId: String(ep.tutorId || ep.assignedTutorId || childTutorId),
                tutorName: String(ep.tutorName || ep.assignedTutorName || childTutorName),
                programId: progId,
                programName: progName,
                billingSource,
                amount: billingSource === 'SCHOOL_FUNDED' || billingSource === 'COMPLIMENTARY' ? 0 : progAmount,
                contractAmount: Math.max(0, contractFee),
                amountPaid: Math.max(0, paid),
                status: isPaid ? 'PAID' : isPartiallyPaidStatus(stNorm) || (paid > 0 && progAmount > 0) ? 'PARTIALLY_PAID' : 'DUE',
                displayStatus,
                cycle: ep.cycle || child.cycle || 'monthly',
                paidThrough: epNextDueDate,
                nextDueDate: epNextDueDate,
                ...childOvMeta,
              });
              if (billingSource === 'SCHOOL_FUNDED') {
                schoolSponsoredItems.push({ ...itemObj, billedTo: 'SCHOOL' });
              } else if (billingSource === 'PARENT_FUNDED') {
                feeItems.push({ ...itemObj, billedTo: 'PARENT' });
              }
            });
          } else if (isSchoolChild && classifyProgrammeBillingSource(null, child) === 'SCHOOL_FUNDED') {
            schoolSponsoredItems.push({
              id: `${child.id}::${childTutorId || 'unassigned'}::core_program`,
              childId: child.id,
              childName,
              childUsername: child.username,
              childClass: child.class || child.grade || 'School Track',
              schoolName: String(child.schoolName || 'Affiliated School'),
              tutorId: childTutorId,
              tutorName: childTutorName,
              programId: String(child.currentProgramId || child.programId || 'core_program'),
              programName: childPlan,
              billingSource: 'SCHOOL_FUNDED',
              billedTo: 'SCHOOL',
              amount: 0,
              contractAmount: 0,
              status: 'SCHOOL_BILLED',
              displayStatus: 'SCHOOL_BILLED',
              cycle: child.cycle || 'termly',
              paidThrough: null,
              nextDueDate: null,
            });
          } else if (
            childEnrs.length === 0 &&
            shouldSynthesizeActiveConfiguredProgramme({
              hadAnyStructuredExplicitEnrolment: hadAnyExplicitEnrolment,
              childIsNonBillableOrHistorical: isNonBillableOrHistoricalProgramme(child, child, nowDate),
              activeStageId:
                child.currentBillableProgramId ||
                child.currentProgramId ||
                child.programId ||
                (Array.isArray(child.selectedProgramIds) ? child.selectedProgramIds[0] : null),
              activeStageName: child.currentBillableProgramTitle || child.programTitle || child.programName || null,
              child,
              completedIds: new Set(
                [
                  ...(Array.isArray(child.completedProgramIds) ? child.completedProgramIds : []),
                  ...(Array.isArray(child.completedStageIds) ? child.completedStageIds : []),
                  ...(Array.isArray(child.priorRecognisedProgramIds) ? child.priorRecognisedProgramIds : []),
                ]
                  .map((v: any) => String(v || '').trim())
                  .filter(Boolean)
              ),
              historicalDedupKeys: seenKeys,
            })
          ) {
            const coreBillingSource = classifyProgrammeBillingSource(null, child);
            if (coreBillingSource === 'PARENT_FUNDED') {
              const coreProgId = String(
                child.currentBillableProgramId ||
                  child.currentProgramId ||
                  child.programId ||
                  (Array.isArray(child.selectedProgramIds) ? child.selectedProgramIds[0] : '') ||
                  'core_program'
              );
              const catalogFee = lookupCatalogFee(coreProgId, childPlan, child.deliveryType || child.teachingMode);
              const feeResolved = resolveCanonicalProgrammeFee({
                record: child,
                subscription: childSub,
                catalogFee,
                billingSource: coreBillingSource,
              });
              const effectiveContract = feeResolved.agreedFee;
              const isPaid =
                (feeResolved.isExplicitZero && effectiveContract === 0) ||
                childCovered ||
                String(child.paymentStatus || childSub?.status || '').toUpperCase() === 'PAID';
              const corePayable = resolveProgrammeRemainingBalance({
                contractFee: effectiveContract,
                amountPaid: childAmountPaid,
                rawRemainingBalance: feeResolved.isCustomAgreement
                  ? Math.max(0, effectiveContract - childAmountPaid)
                  : (child.remainingBalance ?? childSub?.remainingBalance),
                isPaid,
                billingSource: coreBillingSource,
              });
              const displayStatus = resolveParentDisplayPaymentStatus({
                billingSource: coreBillingSource,
                isPaid,
                amountPaid: childAmountPaid,
                remainingBalance: corePayable,
                rawStatus: child.paymentStatus,
                nextDueDate: childValidUntil,
                now: nowDate,
              });
              feeItems.push(sanitizeFeeItemForParent({
                id: `${child.id}::${childTutorId || 'unassigned'}::core_program`,
                childId: child.id,
                childName,
                childUsername: child.username,
                childClass: child.class || child.grade || 'Standard Track',
                tutorId: childTutorId,
                tutorName: childTutorName,
                programId: coreProgId,
                programName: childPlan,
                billingSource: 'PARENT_FUNDED',
                billedTo: 'PARENT',
                amount: corePayable,
                contractAmount: effectiveContract,
                amountPaid: childAmountPaid,
                status: isPaid ? 'PAID' : childIsPartial || (childAmountPaid > 0 && corePayable > 0) ? 'PARTIALLY_PAID' : 'DUE',
                displayStatus,
                cycle: child.cycle || 'monthly',
                paidThrough: childValidUntil,
                nextDueDate: childValidUntil,
                ...childOvMeta,
              }));
            }
          }
        });

        const pendingEnrollments = filterGenuinePendingParentEnrollmentRequests({
          requests: Array.from(enrollmentMap.values()),
          linkedChildren: parentStudents,
          programmeEnrollments: allProgEnrollments,
        });
        const earliestNextDueDate = resolveEarliestPayableDueDate(feeItems);
        const familyTotals = computeParentBillingTotals(feeItems);

        return {
          role: 'parent',
          config,
          parentBilling: userDocData?.billing || null,
          payments: parentPayments,
          programs: publishedPrograms,
          feeItems,
          schoolSponsoredItems,
          earliestNextDueDate,
          familyTotals,
          billingSummary: {
            totalPaid: verifiedParentPayments.reduce((acc: number, p: any) => acc + extractPaymentAmountNaira(p), 0),
            monthlyRevenue: 0,
            transactionFees: verifiedParentPayments.reduce((acc: number, p: any) => acc + Number(p.transactionFee || 0), 0),
            paymentCount: verifiedParentPayments.length,
            lastPaidAt: verifiedParentPayments[0]?.paidAt || null,
            nextPaymentDue: earliestNextDueDate,
            overdue: false
          },
          enrollments: pendingEnrollments,
          students: parentStudents,
          notifications: (notifSnap?.docs || []).map((d: any) => ({ id: d.id, ...d.data() }))
        } as unknown as T;
      }

      // 4. Student Role Handler
      if (effectiveRole === 'student') {
        const studentDocId = String(
          userDocData?.studentDocId ||
          sessionStorage.getItem('studentDocId') ||
          localStorage.getItem('jaystar_cached_student_doc_id') ||
          ''
        ).trim();
        let studentRecord: any = null;
        if (studentDocId) {
          const stSnap = await getDoc(doc(db, 'individualStudents', studentDocId)).catch(() => null);
          if (stSnap && stSnap.exists()) {
            studentRecord = { id: stSnap.id, ...stSnap.data() };
          } else {
            const schoolStSnap = await getDoc(doc(db, 'students', studentDocId)).catch(() => null);
            if (schoolStSnap && schoolStSnap.exists()) {
              studentRecord = { id: schoolStSnap.id, ...schoolStSnap.data() };
            }
          }
        }
        if (!studentRecord) {
          const [indByUid, stdByUid] = await Promise.all([
            getDocs(query(collection(db, 'individualStudents'), where('firebaseUid', '==', user.uid), limit(1))).catch(() => ({ docs: [], empty: true } as any)),
            getDocs(query(collection(db, 'students'), where('firebaseUid', '==', user.uid), limit(1))).catch(() => ({ docs: [], empty: true } as any)),
          ]);
          if (!indByUid.empty) {
            studentRecord = { id: indByUid.docs[0].id, ...indByUid.docs[0].data() };
          } else if (!stdByUid.empty) {
            studentRecord = { id: stdByUid.docs[0].id, ...stdByUid.docs[0].data() };
          }
        }

        const schoolId = String(studentRecord?.schoolId || userDocData?.schoolId || '');
        const parentId = String(studentRecord?.parentId || userDocData?.parentId || '');
        let isExempt = false;
        let managedBy: 'school' | 'parent' | 'direct' = 'direct';
        let managerName = '';

        if (schoolId) {
          isExempt = true;
          managedBy = 'school';
          const schSnap = await getDoc(doc(db, 'schools', schoolId)).catch(() => null);
          managerName = schSnap?.exists() ? schSnap.data()?.name || 'Partner School' : 'Partner School';
        } else if (parentId) {
          isExempt = true;
          managedBy = 'parent';
          const prntSnap = await getDoc(doc(db, 'users', parentId)).catch(() => null);
          managerName = prntSnap?.exists() ? prntSnap.data()?.name || 'Parent / Guardian' : 'Parent / Guardian';
        }

        const [paymentsSnap, selfEnrollSnap] = await Promise.all([
          getDocs(query(collection(db, 'payments'), limit(100))).catch(() => ({ docs: [] } as any)),
          getDocs(query(collection(db, 'programme_enrollments'), where('studentUid', '==', user.uid), limit(50))).catch(() => ({ docs: [] } as any)),
        ]);

        const selfFundedEnrollments = selfEnrollSnap.docs
          .map((d: any) => ({ id: d.id, ...d.data() }))
          .filter((e: any) => String(e.billingResponsibility || '').toUpperCase() === 'STUDENT_SELF_FUNDED');
        if (selfFundedEnrollments.length > 0) {
          isExempt = false;
        }

        const studentPayments = paymentsSnap.docs
          .map((d: any) => ({ id: d.id, ...d.data() }))
          .filter((p: any) =>
            String(p.userId || '') === user.uid ||
            (studentDocId && String(p.studentId || '') === studentDocId)
          );
        const verifiedStudentPayments = studentPayments.filter((p: any) => isSuccessfulPaymentRecord(p));

        return {
          role: 'student',
          config,
          isExempt,
          managedBy,
          managerName,
          payments: studentPayments,
          programmeEnrollments: selfFundedEnrollments,
          billingSummary: {
            totalPaid: verifiedStudentPayments.reduce((acc: number, p: any) => acc + extractPaymentAmountNaira(p), 0),
            monthlyRevenue: 0,
            transactionFees: verifiedStudentPayments.reduce((acc: number, p: any) => acc + Number(p.transactionFee || 0), 0),
            paymentCount: verifiedStudentPayments.length,
            lastPaidAt: verifiedStudentPayments[0]?.paidAt || null,
            nextPaymentDue: null,
            overdue: false
          }
        } as unknown as T;
      }

      // 5. Staff / Tutor Role Handler
      if (effectiveRole === 'staff') {
        const [walletSnap, withdrawalsSnap, paymentsSnap, studentsSnap] = await Promise.all([
          getDoc(doc(db, 'staffWallets', user.uid)).catch(() => null),
          getDocs(query(collection(db, 'walletWithdrawals'), limit(50))).catch(() => ({ docs: [] } as any)),
          getDocs(query(collection(db, 'payments'), limit(100))).catch(() => ({ docs: [] } as any)),
          getDocs(query(collection(db, 'students'), limit(50))).catch(() => ({ docs: [] } as any))
        ]);

        const wallet = walletSnap && walletSnap.exists() ? walletSnap.data() : { availableBalance: 0, reservedBalance: 0, lifetimeEarned: 0 };
        const staffWithdrawals = withdrawalsSnap.docs.map((d: any) => ({ id: d.id, ...d.data() })).filter((w: any) => String(w.staffId || '') === user.uid);
        const staffPayments = paymentsSnap.docs.map((d: any) => ({ id: d.id, ...d.data() })).filter((p: any) => String(p.tutorId || p.staffId || '') === user.uid);
        const verifiedStaffPayments = staffPayments.filter((p: any) => isSuccessfulPaymentRecord(p));
        const assignedStudents = studentsSnap.docs.map((d: any) => ({ id: d.id, ...d.data() })).filter((s: any) => String(s.tutorId || s.staffId || '') === user.uid);

        return {
          role: 'staff',
          config,
          wallet,
          payments: staffPayments,
          billingSummary: {
            totalPaid: verifiedStaffPayments.reduce((acc: number, p: any) => acc + extractPaymentBaseAmountNaira(p), 0),
            monthlyRevenue: 0,
            transactionFees: 0,
            paymentCount: verifiedStaffPayments.length,
            lastPaidAt: verifiedStaffPayments[0]?.paidAt || null,
            nextPaymentDue: null,
            overdue: false
          },
          students: assignedStudents,
          withdrawals: staffWithdrawals
        } as unknown as T;
      }

      // 6. Admin Role Handler (Default)
      const [paymentsSnap, schoolsSnap, enrollmentsSnap, withdrawalsSnap, usersSnap] = await Promise.all([
        getDocs(query(collection(db, 'payments'), limit(300))).catch(() => ({ docs: [] } as any)),
        getDocs(query(collection(db, 'schools'), limit(200))).catch(() => ({ docs: [] } as any)),
        getDocs(query(collection(db, 'enrollment_requests'), limit(200))).catch(() => ({ docs: [] } as any)),
        getDocs(query(collection(db, 'walletWithdrawals'), limit(150))).catch(() => ({ docs: [] } as any)),
        getDocs(query(collection(db, 'users'), limit(400))).catch(() => ({ docs: [] } as any))
      ]);

      const payments = paymentsSnap.docs
        .map((d: any) => ({ id: d.id, ...d.data() }))
        .sort((a: any, b: any) => {
          const tA = asDate(a.paidAt || a.createdAt)?.getTime() || 0;
          const tB = asDate(b.paidAt || b.createdAt)?.getTime() || 0;
          return tB - tA;
        });
      const verifiedAdminPayments = payments.filter((p: any) => isSuccessfulPaymentRecord(p) && p.type !== 'transfer_to' && p.type !== 'outflow');
      const schools = schoolsSnap.docs.map((d: any) => ({ id: d.id, ...d.data() }));
      const enrollments = enrollmentsSnap.docs.map((d: any) => ({ id: d.id, ...d.data() }));
      const withdrawals = withdrawalsSnap.docs.map((d: any) => ({ id: d.id, ...d.data() }));

      const staff: any[] = [];
      const parents: any[] = [];
      const directStudents: any[] = [];
      for (const uDoc of usersSnap.docs) {
        const u = uDoc.data() || {};
        const r = String(u.role || '').trim().toLowerCase();
        if (['tutor', 'staff', 'instructor', 'teacher'].includes(r)) {
          staff.push({
            id: uDoc.id,
            name: u.fullName || u.name || u.email || 'Staff',
            email: u.email || '',
            role: u.role || 'tutor',
            accountStatus: u.accountStatus || u.status || 'ACTIVE'
          });
        } else if (['parent', 'guardian'].includes(r)) {
          parents.push({
            id: uDoc.id,
            name: u.fullName || u.name || u.email || 'Parent',
            email: u.email || '',
            phone: u.phone || '',
            billing: u.billing || null,
            accountStatus: u.accountStatus || u.status || 'ACTIVE'
          });
        } else if (['student', 'individual_student'].includes(r) && !u.schoolId && !u.parentId) {
          directStudents.push({
            id: uDoc.id,
            name: u.fullName || u.name || u.email || 'Student',
            email: u.email || '',
            billing: u.billing || null,
            accountStatus: u.accountStatus || u.status || 'ACTIVE'
          });
        }
      }

      return {
        role: 'admin',
        config,
        payments,
        billingSummary: {
          totalPaid: verifiedAdminPayments.reduce((acc: number, p: any) => acc + extractPaymentAmountNaira(p), 0),
          monthlyRevenue: 0,
          transactionFees: verifiedAdminPayments.reduce((acc: number, p: any) => acc + Number(p.transactionFee || 0), 0),
          paymentCount: verifiedAdminPayments.length,
          lastPaidAt: verifiedAdminPayments[0]?.paidAt || null,
          nextPaymentDue: null,
          overdue: false
        },
        enrollments,
        withdrawals,
        staff,
        schools,
        parents,
        directStudents
      } as unknown as T;
    } catch (fsErr) {
      console.warn('Billing data firestore resolution error:', fsErr);
    }
  }

  if (path === 'payment-config') {
    const config = await getClientPaymentConfig();
    return config as unknown as T;
  }

  return {} as T;
};

export const billingPost = async <T>(path: string, body: Record<string, unknown>): Promise<T> => {
  const user = await waitForAuthenticatedUser();
  if (!user) throw new Error('Please sign in again.');

  const action = String(body.action || '').toLowerCase();

  // Try API first
  let apiSuccess = false;
  let apiResult: any = null;
  let serverErrorMessage: string | null = null;
  let server5xxErrorMessage: string | null = null;
  const isStrictGatewayEndpoint =
    path === 'paystack-initialize' ||
    path === 'paystack-verify' ||
    path === 'wallet-withdraw' ||
    action === 'initialize_payment';
  const supportsAdminFirestoreFallback =
    path === 'billing-admin' ||
    path.includes('billing-admin') ||
    path === 'admin-financial-reset';

  try {
    const token = await user.getIdToken();
    const controller = new AbortController();
    const timeoutMs =
      path === 'admin-financial-reset'
        ? 45000
        : path === 'wallet-withdraw'
        ? 20000
        : path === 'paystack-verify'
        ? 14000
        : 8000;
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    const response = await fetch(`/.netlify/functions/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...getDatabaseHeaders() },
      body: JSON.stringify(body),
      signal: controller.signal
    }).catch(() => null);
    clearTimeout(timeoutId);

    if (response) {
      const contentType = response.headers.get('content-type') || '';
      const isJson = contentType.includes('application/json');
      const parsedBody = isJson ? await response.json().catch(() => null) : null;

      // For paystack-verify, return the structured verification result directly (including 202 pending, 402 failed/abandoned/reversed, or 503 verification_unavailable)
      if (
        path === 'paystack-verify' &&
        parsedBody &&
        typeof parsedBody === 'object' &&
        typeof parsedBody.verified === 'boolean' &&
        typeof parsedBody.status === 'string'
      ) {
        return parsedBody as T;
      }

      if (response.ok) {
        apiResult = parsedBody;
        if (apiResult && !apiResult.fallback && apiResult.status !== 'dev_mock_success') {
          apiSuccess = true;
        }
      } else if (parsedBody && typeof parsedBody.error === 'string' && parsedBody.error.trim()) {
        const msg = parsedBody.error.trim();
        // Always surface 4xx validation/auth/RBAC/conflict errors and all Paystack/payout/reset errors immediately.
        if (response.status < 500 || isStrictGatewayEndpoint || !supportsAdminFirestoreFallback) {
          serverErrorMessage = msg;
        } else {
          // HTTP 5xx on admin billing routes: allow authenticated Firestore admin fallback to recover seamlessly.
          server5xxErrorMessage = msg;
          console.warn(`[billingPost] ${path} (${action || 'post'}) returned HTTP ${response.status}; using authenticated Firestore fallback.`);
        }
      }
    }
  } catch {
    // Network or abort error
  }

  if (serverErrorMessage) {
    throw new Error(serverErrorMessage);
  }

  if (apiSuccess && apiResult) {
    return apiResult as T;
  }

  // Strictly block any client-side fallback for Paystack checkout, verification, payouts, or financial reset
  if (path === 'paystack-initialize' || action === 'initialize_payment') {
    throw new Error('Unable to initialize Paystack checkout. Please ensure the payment gateway service is online and configured.');
  }

  if (path === 'paystack-verify') {
    return {
      verified: false,
      status: 'verification_unavailable',
      applicationStatus: 'VERIFICATION_UNAVAILABLE',
      retryable: true,
      reference: String(body.reference || ''),
      message:
        'Payment could not be verified at this moment due to a temporary network or gateway interruption. Click Retry Verification — do not pay again.',
      error:
        'Payment could not be verified right now. Please click Retry Verification or wait for webhook confirmation.',
    } as unknown as T;
  }

  if (path === 'wallet-withdraw') {
    throw new Error('The wallet payout service is unavailable. Please try again when the payout service is online.');
  }

  if (path === 'admin-financial-reset') {
    const fallbackResult = await runSuperadminBrowserFinancialReset(body);
    return fallbackResult as unknown as T;
  }

  if (path === 'student-credential-issue' || path.includes('student-credential-issue')) {
    const studentId = String(body.studentId || '').trim();
    if (!studentId) throw new Error('Student ID is required.');

    let targetDocRef: any = null;
    let studentData: any = null;
    let collectionName = 'individualStudents';

    const indDoc = await getDoc(doc(db, 'individualStudents', studentId)).catch(() => null);
    if (indDoc && indDoc.exists()) {
      targetDocRef = doc(db, 'individualStudents', studentId);
      studentData = indDoc.data();
      collectionName = 'individualStudents';
    } else {
      const stdDoc = await getDoc(doc(db, 'students', studentId)).catch(() => null);
      if (stdDoc && stdDoc.exists()) {
        targetDocRef = doc(db, 'students', studentId);
        studentData = stdDoc.data();
        collectionName = 'students';
      }
    }

    if (!targetDocRef || !studentData) {
      targetDocRef = doc(db, 'individualStudents', studentId);
      studentData = {};
      collectionName = 'individualStudents';
    }

    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let p1 = '';
    let p2 = '';
    for (let i = 0; i < 4; i++) p1 += chars.charAt(Math.floor(Math.random() * chars.length));
    for (let i = 0; i < 4; i++) p2 += chars.charAt(Math.floor(Math.random() * chars.length));
    const accessCode = `JBS-${p1}-${p2}`;

    let username = String(studentData.username || '').trim().toLowerCase();
    if (!username) {
      const baseName = String(studentData.fullName || studentData.studentName || 'student').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 10) || 'student';
      username = `${baseName}${Math.floor(100 + Math.random() * 900)}`;
    }

    let accessCodeHash = '';
    try {
      const msgBuffer = new TextEncoder().encode(accessCode.toUpperCase());
      const hashBuffer = await crypto.subtle.digest('SHA-256', msgBuffer);
      accessCodeHash = Array.from(new Uint8Array(hashBuffer)).map(b => b.toString(16).padStart(2, '0')).join('');
    } catch {
      accessCodeHash = accessCode.toLowerCase();
    }

    const now = new Date().toISOString();
    const updatePayload = {
      username,
      accessCode,
      passcode: accessCode,
      code: accessCode,
      accessCodeHash,
      portalAccessEnabled: true,
      accountStatus: 'ACTIVE',
      status: 'ACTIVE',
      credentialIssuedAt: now,
      credentialIssuedBy: user.uid,
      updatedAt: serverTimestamp()
    };

    const standbyDb = getStandbyFirestore();
    const mergedForIndex = {
      ...studentData,
      ...updatePayload,
    };
    const nextBuiltIndex = await buildStudentAccessIndexEntry(studentId, mergedForIndex);
    const keepHashes = nextBuiltIndex?.codeHashes || [];

    const siblingCol = collectionName === 'individualStudents' ? 'students' : 'individualStudents';
    const siblingSnap = await getDoc(doc(db, siblingCol, studentId)).catch(() => null);
    const writePromises: Promise<unknown>[] = [
      setDoc(targetDocRef, updatePayload, { merge: true }),
    ];
    if (siblingSnap?.exists()) {
      writePromises.push(
        setDoc(doc(db, siblingCol, studentId), updatePayload, { merge: true }).catch(() => null)
      );
    }

    if (standbyDb && standbyDb !== db) {
      writePromises.push(
        setDoc(doc(standbyDb, collectionName, studentId), updatePayload, { merge: true }).catch(() => null)
      );
    }

    const linkedUid = String(studentData.firebaseUid || studentData.userId || '');
    if (linkedUid) {
      const userUpdatePayload = {
        username,
        accessCode,
        passcode: accessCode,
        code: accessCode,
        accessCodeHash,
        portalAccessEnabled: true,
        accountStatus: 'ACTIVE',
        status: 'ACTIVE',
        updatedAt: serverTimestamp()
      };
      writePromises.push(
        setDoc(doc(db, 'users', linkedUid), userUpdatePayload, { merge: true }).catch(() => null)
      );
      if (standbyDb && standbyDb !== db) {
        writePromises.push(
          setDoc(doc(standbyDb, 'users', linkedUid), userUpdatePayload, { merge: true }).catch(() => null)
        );
      }
    }

    writePromises.push(
      claimGlobalUsername(username, {
        uid: linkedUid || studentId,
        docId: studentId,
        role: 'STUDENT',
        name: String(studentData.fullName || studentData.studentName || 'Student'),
      }).catch(() => null),
      invalidateStudentAccessIndexHashes(db, { ...studentData, id: studentId }, keepHashes).catch(() => 0)
    );
    if (standbyDb && standbyDb !== db) {
      writePromises.push(
        invalidateStudentAccessIndexHashes(standbyDb, { ...studentData, id: studentId }, keepHashes).catch(() => 0)
      );
    }

    const [, indexSyncResult] = await Promise.all([
      Promise.all(writePromises),
      syncStudentAccessIndexEntryDetailed(db, standbyDb, studentId, mergedForIndex),
    ]);

    await addDoc(collection(db, 'activityLogs'), {
      actorId: user.uid,
      action: 'STUDENT_CREDENTIAL_ISSUED',
      targetId: studentId,
      targetType: 'student',
      schoolId: studentData.schoolId || null,
      timestamp: serverTimestamp(),
      metadata: {
        username,
        accessCode,
        issuedRole: 'school_admin',
        accessIndexSynced: indexSyncResult.primarySynced,
      }
    }).catch(() => null);

    return {
      success: true,
      student: { id: studentId, fullName: studentData.fullName || studentData.studentName || 'Student', username, portal: '/portal' },
      credentials: { username, accessCode, portal: `${window.location.origin}/portal` },
      accessIndexSynced: indexSyncResult.primarySynced,
      accessIndexError: indexSyncResult.primaryError || null,
    } as unknown as T;
  }

  if (action === 'set_school_billing') {
    const schoolId = String(body.schoolId || '').trim();
    if (!schoolId) throw new Error('School ID is required.');
    const rawAmount = body.baseAmount ?? body.amount ?? 0;
    const baseAmount = Number(String(rawAmount).replace(/[^0-9.]/g, '')) || 0;
    const cycle = String(body.cycle || 'termly').toLowerCase();
    const allowedModes = Array.isArray(body.allowedModes) && body.allowedModes.length > 0
      ? body.allowedModes
      : ['advance_monthly', 'advance_termly', 'post_monthly', 'post_termly'];
    const mode = String(body.mode || allowedModes[0] || (cycle === 'monthly' ? 'advance_monthly' : 'advance_termly'));
    const nextDueDate = body.nextDueDate ? String(body.nextDueDate) : '';
    const status = String(body.status || 'ACTIVE').toUpperCase();
    const notes = String(body.notes || '').trim();

    const billingPayload = {
      baseAmount,
      cycle,
      allowedModes,
      mode,
      nextDueDate,
      status,
      notes,
      updatedAt: new Date().toISOString()
    };

    await setDoc(doc(db, 'schools', schoolId), {
      billing: billingPayload,
      updatedAt: serverTimestamp()
    }, { merge: true });

    try {
      const usersSnap = await getDocs(query(collection(db, 'users'), where('schoolId', '==', schoolId)));
      if (!usersSnap.empty) {
        for (const uDoc of usersSnap.docs) {
          await setDoc(doc(db, 'users', uDoc.id), {
            billing: billingPayload,
            updatedAt: serverTimestamp()
          }, { merge: true });
        }
      }
    } catch (uErr) {
      console.warn('Linked user billing sync notice:', uErr);
    }

    return { updated: true, billing: billingPayload } as unknown as T;
  }

  if (action === 'update_plan') {
    const planId = String(body.planId || '').trim();
    const currentConfig = await getClientPaymentConfig();
    const existingPlan = currentConfig.plans[planId] || {};
    const updatedPlan: PaymentPlan = {
      ...existingPlan,
      id: planId,
      name: String(body.name || existingPlan.name || planId),
      role: (body.role as any) || existingPlan.role || 'student',
      baseAmount: Number(body.baseAmount ?? existingPlan.baseAmount ?? 0),
      durationWeeks: Number(body.durationWeeks ?? existingPlan.durationWeeks ?? 4),
      teachingModes: Array.isArray(body.teachingModes) ? (body.teachingModes as string[]) : (existingPlan.teachingModes || []),
      description: String(body.description || existingPlan.description || ''),
      active: body.active !== undefined ? Boolean(body.active) : (existingPlan.active ?? true)
    };

    const newPlans = { ...currentConfig.plans, [planId]: updatedPlan };
    await setDoc(doc(db, 'settings', 'billing'), { plans: newPlans, updatedAt: serverTimestamp() }, { merge: true });
    await setDoc(doc(db, 'payment_config', 'settings'), { plans: newPlans, updatedAt: serverTimestamp() }, { merge: true });
    return { updated: true, plan: updatedPlan } as unknown as T;
  }

  if (action === 'update_fee_policy') {
    const role = String(body.role || 'parent').toLowerCase();
    const key = role === 'school' ? 'schoolFeePolicy' : 'parentFeePolicy';
    const policyPayload = {
      percentage: Number(body.percentage || 0),
      flat: Number(body.flat || 0),
      cap: Number(body.cap || 0),
      waiveFlatBelow: Number(body.waiveFlatBelow || 0),
      enabled: Boolean(body.enabled)
    };
    await setDoc(doc(db, 'settings', 'billing'), { [key]: policyPayload, updatedAt: serverTimestamp() }, { merge: true });
    await setDoc(doc(db, 'payment_config', 'settings'), { [key]: policyPayload, updatedAt: serverTimestamp() }, { merge: true });
    return { updated: true, [key]: policyPayload } as unknown as T;
  }

  if (action === 'set_withdrawal_fee_policy') {
    const policyPayload = {
      percentage: Number(body.percentage || 0),
      flat: Number(body.flat || 0),
      cap: Number(body.cap || 0),
      enabled: Boolean(body.enabled)
    };
    await setDoc(doc(db, 'settings', 'billing'), { withdrawalFeePolicy: policyPayload, updatedAt: serverTimestamp() }, { merge: true });
    await setDoc(doc(db, 'payment_config', 'settings'), { withdrawalFeePolicy: policyPayload, updatedAt: serverTimestamp() }, { merge: true });
    return { updated: true, withdrawalFeePolicy: policyPayload } as unknown as T;
  }

  if (action === 'set_minimum_withdrawal') {
    const amount = Number(body.amount || 1000);
    await setDoc(doc(db, 'settings', 'billing'), { minimumWithdrawalAmount: amount, updatedAt: serverTimestamp() }, { merge: true });
    await setDoc(doc(db, 'payment_config', 'settings'), { minimumWithdrawalAmount: amount, updatedAt: serverTimestamp() }, { merge: true });
    return { updated: true, minimumWithdrawalAmount: amount } as unknown as T;
  }

  if (action === 'send_payment_reminder') {
    const targetId = String(body.targetId || '');
    const recipientId = String(body.recipientId || targetId);
    const amount = Number(body.amount || 0);
    const title = String(body.title || 'Tuition / Subscription Due');
    const nextDueDate = String(body.nextDueDate || '');

    await addDoc(collection(db, 'notifications'), {
      recipientId,
      targetId,
      title,
      message: `Friendly reminder regarding your upcoming institutional fee of ₦${amount.toLocaleString()} due on ${nextDueDate || 'scheduled date'}.`,
      type: 'BILLING_REMINDER',
      read: false,
      readBy: [],
      createdAt: serverTimestamp()
    });

    if (targetId) {
      await updateDoc(doc(db, 'schools', targetId), {
        'billing.lastReminderSentAt': new Date().toISOString(),
        updatedAt: serverTimestamp()
      }).catch(() => {});
    }

    return { sent: true, sentAt: new Date().toISOString() } as unknown as T;
  }

  if (action === 'update_school_programs') {
    const schoolId = String(body.schoolId || '');
    const rawPrograms = Array.isArray(body.programs) ? body.programs : [];
    const stripUndefined = (val: any): any => {
      if (val === undefined) return undefined;
      if (val === null || typeof val !== 'object') return val;
      if (val instanceof Date) return val;
      if (Array.isArray(val)) return val.map(stripUndefined).filter((item) => item !== undefined);
      const proto = Object.getPrototypeOf(val);
      if (proto !== Object.prototype && proto !== null) return val;
      const out: Record<string, any> = {};
      for (const [k, v] of Object.entries(val)) {
        if (v !== undefined) {
          const cleaned = stripUndefined(v);
          if (cleaned !== undefined) out[k] = cleaned;
        }
      }
      return out;
    };
    const programs = stripUndefined(rawPrograms);
    if (schoolId) {
      await setDoc(doc(db, 'schools', schoolId), {
        programs,
        updatedAt: serverTimestamp()
      }, { merge: true });
    }
    return { updated: true, programs } as unknown as T;
  }

  if (path === 'billing-admin' || path.includes('billing-admin')) {
    const fallbackResult = await handleBillingAdminFirestoreFallback<T>(action, body);
    if (fallbackResult !== null) {
      return fallbackResult;
    }
  }

  throw new Error(server5xxErrorMessage || 'The billing service could not complete this request right now.');
};

const CLIENT_SUCCESSFUL_STATUSES = new Set([
  'SUCCESS',
  'SUCCESSFUL',
  'PAID',
  'COMPLETED',
  'APPROVED',
  'CONFIRMED',
  'VERIFIED'
]);

const CLIENT_PARTIAL_STATUSES = new Set([
  'PARTIALLY_PAID',
  'PARTIAL'
]);

export const isSuccessfulPaymentStatus = (status: unknown): boolean => {
  const norm = String(status ?? '').trim().toUpperCase();
  if (!norm) return false;
  return CLIENT_SUCCESSFUL_STATUSES.has(norm);
};

export const isPartiallyPaidStatus = (status: unknown): boolean => {
  const norm = String(status ?? '').trim().toUpperCase();
  if (!norm) return false;
  return CLIENT_PARTIAL_STATUSES.has(norm);
};

export const isSuccessfulPaymentRecord = (payment: any): boolean => {
  if (!payment || typeof payment !== 'object') return false;
  return isSuccessfulPaymentStatus(payment.status ?? payment.paymentStatus);
};

export const extractPaymentAmountNaira = (payment: any): number => {
  if (!payment || typeof payment !== 'object') return 0;
  for (const key of ['customerTotal', 'totalAmount', 'amountPaid', 'grossAmount']) {
    const val = Number(payment[key]);
    if (Number.isFinite(val) && val > 0) return Number(val.toFixed(2));
  }
  const base = Number(payment.baseAmount);
  const fee = Number(payment.transactionFee || 0);
  if (Number.isFinite(base) && base > 0) {
    return Number((base + (Number.isFinite(fee) && fee > 0 ? fee : 0)).toFixed(2));
  }
  const rawAmount = Number(payment.amount);
  if (!Number.isFinite(rawAmount) || rawAmount <= 0) return 0;
  const providerMinor = Number(payment.providerAmount || payment.amountMinor || 0);
  const looksLikeLegacyKobo =
    (providerMinor > 0 && rawAmount === providerMinor && !payment.amountInNaira) ||
    (Boolean(payment.gatewayFeeVerified || payment.verifiedBy) && !payment.amountInNaira && rawAmount >= 100000 && rawAmount % 100 === 0);
  const naira = looksLikeLegacyKobo ? rawAmount / 100 : rawAmount;
  return Number(naira.toFixed(2));
};

export const extractPaymentBaseAmountNaira = (payment: any): number => {
  if (!payment || typeof payment !== 'object') return 0;
  const base = Number(payment.baseAmount);
  if (Number.isFinite(base) && base > 0) return Number(base.toFixed(2));
  const total = extractPaymentAmountNaira(payment);
  const fee = Number(payment.transactionFee || 0);
  if (total > 0 && Number.isFinite(fee) && fee > 0 && total > fee) {
    return Number((total - fee).toFixed(2));
  }
  return total;
};

export const formatNaira = (value: number | string | undefined | null) => {
  const amount = Number(value || 0);
  return `₦${amount.toLocaleString('en-NG', { minimumFractionDigits: Number.isInteger(amount) ? 0 : 2, maximumFractionDigits: 2 })}`;
};

export const asDate = (value: any): Date | null => {
  if (!value) return null;
  if (value?.seconds) return new Date(Number(value.seconds) * 1000);
  if (value instanceof Date) return value;
  if (typeof value === 'string' || typeof value === 'number') {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  if (typeof value?.toDate === 'function') return value.toDate();
  return null;
};

export const dateLabel = (value: any) => asDate(value)?.toLocaleString('en-NG', {
  dateStyle: 'medium',
  timeStyle: 'short'
}) || '—';

export const feeFromBase = (base: number, policy: any) => {
  const amount = Math.max(0, Number(base) || 0);
  if (!policy?.enabled || amount <= 0) return { baseAmount: amount, transactionFee: 0, totalAmount: amount };
  const percentage = Math.max(0, Number(policy.percentage) || 0) / 100;
  const flat = amount < Number(policy.waiveFlatBelow || 0) ? 0 : Math.max(0, Number(policy.flat) || 0);
  const cap = Number(policy.cap) > 0 ? Number(policy.cap) : Number.POSITIVE_INFINITY;
  const raw = (amount * percentage) + flat;
  let total = raw > cap ? amount + cap : ((amount + flat) / Math.max(0.000001, 1 - percentage)) + 0.01;
  total = Math.ceil(total * 100) / 100;
  return { baseAmount: amount, transactionFee: Number((total - amount).toFixed(2)), totalAmount: total };
};


