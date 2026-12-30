import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { db, auth } from '../../lib/firebase';
import { PORTAL_BILLING_ROUTES } from '../../lib/portalRoutes';
import { ParentProgressReportsSection } from '../../components/documents/ParentProgressReportsSection';
import MissedClassBankPanel from '../../components/portal/MissedClassBankPanel';
import {
  collection,
  getDocs,
  getDoc,
  query,
  where,
  limit,
  setDoc,
  doc,
  addDoc,
  serverTimestamp,
} from 'firebase/firestore';
import {
  GraduationCap,
  PlusCircle,
  CreditCard,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
  ChevronRight,
  ChevronDown,
  Calendar,
  ExternalLink,
  Clock,
  User,
  Headphones,
  KeyRound,
  Copy,
  BarChart3,
  BookOpen,
  Code2,
  Video,
  Unlink,
  Trash2,
  Settings2,
  X,
  AlertTriangle,
  Check,
  RefreshCw,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  AreaChart,
  Area,
  Legend,
  Cell,
} from 'recharts';
import SEO from '../../components/ui/SEO';
import DashboardGreeting from '../../components/portal/DashboardGreeting';
import { useToast } from '../../contexts/ToastContext';
import { useSubscriptionEntitlement } from '../../contexts/SubscriptionEntitlementContext';
import { PortalLockdownView } from '../../components/portal/PortalLockdownView';
import PortalHeroBanner, {
  PORTAL_BANNER_BTN_LIGHT,
  PORTAL_BANNER_BTN_PRIMARY,
} from '../../components/portal/PortalHeroBanner';
import { Bar3DShape, HorizontalBar3DShape } from '../../components/charts/Bar3DShape';
import { FintechTransactionDetailsModal } from '../../components/portal/FintechTransactionDetailsModal';
import type { TransactionReceiptData } from '../../lib/receiptGenerator';
import { getEffectiveAuth } from '../../utils/impersonation';
import { CANONICAL_CLASSES, formatNormalizedClassDisplay, normalizeClassName } from '../../lib/classes';
import {
  type StudentEnrollmentContext,
  addDaysToDateKey,
  doesScheduleMatchStudent,
  getLagosNowParts,
  isScheduleVisibleToNonAdmin,
  normalizeScheduleWithAuthoritativeStatus,
  resolveAuthoritativeScheduleStatus,
  validateMeetingLink,
} from '../../lib/scheduleEngine';
import { useTimeZone } from '../../contexts/TimeZoneContext';
import { ParentLearningTracks } from '../../components/portal/ParentLearningTracks';
import ProgramHierarchySelector from '../../components/admin/ProgramHierarchySelector';
import {
  type ProgramRecord,
  type ProgramDeliveryOption,
  fetchAllProgramsMap,
  getProgramBreadcrumbs,
} from '../../lib/programHierarchy';
import {
  classifyProgrammeBillingSource,
  resolveProgrammeContractFee,
} from '../../../api/_lib/billing-responsibility';
import {
  type UnifiedAssessmentQuizRecord,
  type UnifiedAssignmentRecord,
  resolveParentLinkedChildren,
  fetchAssessmentsAndQuizzesForParent,
  fetchAssignmentsForParent,
  clearAcademicSyncMemoryCache,
} from '../../lib/academicSyncEngine';
import {
  PORTAL_CACHE_TTL,
  clearAllPortalCaches,
  getPortalCache,
  invalidatePortalCacheByTag,
  setPortalCache,
} from '../../lib/portalDataCache';
import {
  usePortalPageState,
  usePortalScrollRestoration,
} from '../../hooks/usePortalPageState';
import { billingGet, billingPost, formatNaira } from '../../lib/billing';
import {
  filterGenuinePendingParentEnrollmentRequests,
  resolveEarliestPayableDueDate,
  resolveParentDisplayPaymentStatus,
} from '../../../api/_lib/parent-billing-resolver';
import { dispatchActionableAlert } from '../../lib/adminAlertDispatcher';
import {
  createParentChildDeduplicator,
  dedupeParentChildList,
  doesStudentDocBelongToParent,
  extractMeetingLinkAndCleanSchedule,
  isDeletedOrUnlinkedChildRecord,
} from '../../lib/parentChildHelpers';

interface ChildRecord {
  id: string;
  fullName?: string;
  name?: string;
  username?: string;
  email?: string;
  accessCode?: string;
  track?: string;
  subjects?: string[] | string;
  schedule?: string;
  grade?: string;
  class?: string;
  plan?: string;
  programTitle?: string;
  programName?: string;
  tuitionFee?: number;
  fee?: number;
  paymentStatus?: string;
  status?: string;
  tutorName?: string;
  tutorId?: string;
  mentorName?: string;
  meetingLink?: string;
  defaultMeetingLink?: string;
  liveClassLink?: string;
  teamsLink?: string;
  teamsMeetingUrl?: string;
  teamsUrl?: string;
  joinUrl?: string;
  classLink?: string;
  schoolId?: string;
  linkedStudentId?: string;
  studentDocId?: string;
  firebaseUid?: string;
  enrolledPrograms?: any[];
  enrolledRootProgramIds?: string[];
  selectedProgramIds?: string[];
  assignedProgramIds?: string[];
}

interface ProgressRecord {
  completed: number;
  total: number;
}

const BRAND_NAVY = '#1E293B';
const BRAND_CRIMSON = '#B91C1C';
const BRAND_SLATE = '#64748B';
const BRAND_SLATE_MUTED = '#CBD5E1';

const parseTimestamp = (val: unknown): Date | null => {
  if (!val) return null;
  if (typeof (val as any)?.toDate === 'function') {
    try {
      const d = (val as any).toDate();
      return Number.isNaN(d.getTime()) ? null : d;
    } catch {
      return null;
    }
  }
  const d = new Date(val as string | number);
  return Number.isNaN(d.getTime()) ? null : d;
};

const formatDateShort = (val: unknown): string => {
  const d = parseTimestamp(val);
  if (!d) return '—';
  return d.toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' });
};

export interface ParentDashboardProps {
  viewMode?: 'overview' | 'children';
}

const ParentDashboard: React.FC<ParentDashboardProps> = ({ viewMode = 'overview' }) => {
  const isChildrenView = viewMode === 'children';
  const navigate = useNavigate();
  const { toast } = useToast();
  const { effectiveTimeZone } = useTimeZone();
  const { entitlement, loading: entitlementLoading } = useSubscriptionEntitlement();

  const [children, setChildren] = useState<ChildRecord[]>([]);
  const [payments, setPayments] = useState<any[]>([]);
  const [enrollments, setEnrollments] = useState<any[]>([]);
  const [childProgress, setChildProgress] = useState<Record<string, ProgressRecord>>({});
  const [schedules, setSchedules] = useState<any[]>([]);
  const [assessments, setAssessments] = useState<UnifiedAssessmentQuizRecord[]>([]);
  const [assignments, setAssignments] = useState<UnifiedAssignmentRecord[]>([]);
  const [billingSummary, setBillingSummary] = useState<{
    feeItems: any[];
    schoolSponsoredItems: any[];
    earliestNextDueDate: string | null;
  }>({ feeItems: [], schoolSponsoredItems: [], earliestNextDueDate: null });
  const [loading, setLoading] = useState(true);

  const [parentUiState, setParentUiState] = usePortalPageState<{
    expandedChildId: string | null;
    analyticsChildId: string;
  }>(
    'parent_dashboard_ui',
    { expandedChildId: null, analyticsChildId: 'all' },
    'parent'
  );
  const expandedChildId = parentUiState.expandedChildId;
  const analyticsChildId = parentUiState.analyticsChildId;
  const setExpandedChildId = (val: string | null) =>
    setParentUiState((prev) => ({ ...prev, expandedChildId: val }));
  const setAnalyticsChildId = (val: string) =>
    setParentUiState((prev) => ({ ...prev, analyticsChildId: val }));

  usePortalScrollRestoration('parent_dashboard', 'parent');

  const [showEnrollModal, setShowEnrollModal] = useState(false);
  const [studentName, setStudentName] = useState('');
  const [studentAge, setStudentAge] = useState<string>('Grade 1');
  const [programsMap, setProgramsMap] = useState<Map<string, ProgramRecord>>(new Map());
  const [selectedProgramIds, setSelectedProgramIds] = useState<string[]>([]);
  const [deliveryType, setDeliveryType] = useState<ProgramDeliveryOption>('PUBLIC_GROUP');
  const [selectedPlan] = useState('');
  const [preferredSubjects, setPreferredSubjects] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [enrollSuccess, setEnrollSuccess] = useState('');
  const [enrollError, setEnrollError] = useState('');
  const [selectedTx, setSelectedTx] = useState<TransactionReceiptData | null>(null);
  const [managingChild, setManagingChild] = useState<ChildRecord | null>(null);
  const [manageMode, setManageMode] = useState<'choose' | 'unlink' | 'delete'>('choose');
  const [deleteConfirmInput, setDeleteConfirmInput] = useState('');
  const [manageActionBusy, setManageActionBusy] = useState(false);
  const [manageActionError, setManageActionError] = useState('');
  const [copiedLinkChildId, setCopiedLinkChildId] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const forceFreshRef = useRef(false);

  useEffect(() => {
    const onLinksChanged = () => {
      forceFreshRef.current = true;
      invalidatePortalCacheByTag('parent');
      clearAcademicSyncMemoryCache();
      setRefreshTick((t) => t + 1);
    };
    window.addEventListener('jaystar:parent-links-changed', onLinksChanged);
    return () => window.removeEventListener('jaystar:parent-links-changed', onLinksChanged);
  }, []);

  const handleManualRefresh = () => {
    forceFreshRef.current = true;
    invalidatePortalCacheByTag('parent');
    clearAcademicSyncMemoryCache();
    setRefreshTick((t) => t + 1);
  };

  const openManageChildModal = (child: ChildRecord) => {
    setManagingChild(child);
    setManageMode('choose');
    setDeleteConfirmInput('');
    setManageActionError('');
  };

  const closeManageChildModal = () => {
    if (manageActionBusy) return;
    setManagingChild(null);
    setManageMode('choose');
    setDeleteConfirmInput('');
    setManageActionError('');
  };

  const handleConfirmChildManagement = async () => {
    if (!managingChild) return;
    const action = manageMode === 'delete' ? 'delete_child' : 'unlink_child';
    if (action === 'delete_child' && deleteConfirmInput.trim().toUpperCase() !== 'DELETE') {
      setManageActionError('Please type DELETE to confirm permanent removal.');
      return;
    }

    setManageActionBusy(true);
    setManageActionError('');
    try {
      const result = await billingPost('parent-child-management', {
        action,
        childId: managingChild.id,
        studentId: managingChild.id,
        confirmText: action === 'delete_child' ? 'DELETE' : undefined,
      });

      const removedId = managingChild.id;
      const removedName = managingChild.fullName || managingChild.name || 'Student';

      setChildren((prev) => prev.filter((c) => c.id !== removedId));
      if (expandedChildId === removedId) {
        setExpandedChildId(null);
      }
      if (analyticsChildId === removedId) {
        setAnalyticsChildId('all');
      }

      invalidatePortalCacheByTag('parent');
      clearAllPortalCaches();
      clearAcademicSyncMemoryCache();

      toast.success(
        (result as { message?: string })?.message ||
          (action === 'delete_child'
            ? `${removedName} has been permanently deleted.`
            : `${removedName} has been unlinked from your parent account.`)
      );
      setManagingChild(null);
      setManageMode('choose');
      setDeleteConfirmInput('');
    } catch (err: any) {
      setManageActionError(err?.message || 'Unable to complete this action. Please try again.');
    } finally {
      setManageActionBusy(false);
    }
  };

  const lockedChildIdsKey = (entitlement?.lockedChildIds || []).join(',');
  const allChildrenLocked = Boolean(entitlement?.isLocked && entitlement?.allChildrenLocked);
  const effectiveAuthSnapshot = getEffectiveAuth();
  const activeParentUid = effectiveAuthSnapshot.effectiveUid || auth.currentUser?.uid || '';

  useEffect(() => {
    if (entitlementLoading) return;
    let cancelled = false;
    const lockedChildSet = new Set(entitlement?.lockedChildIds || []);
    const cacheNamespace = `parent_dashboard_snapshot_${lockedChildIdsKey}_${allChildrenLocked ? 'locked' : 'open'}`;

    type ParentDashboardSnapshot = {
      children: ChildRecord[];
      payments: any[];
      enrollments: any[];
      childProgress: Record<string, ProgressRecord>;
      schedules: any[];
      assessments: UnifiedAssessmentQuizRecord[];
      assignments: UnifiedAssignmentRecord[];
    };

    const fetchParentData = async () => {
      const bypassFresh = forceFreshRef.current;
      forceFreshRef.current = false;
      const cached = bypassFresh
        ? null
        : getPortalCache<ParentDashboardSnapshot>(
            cacheNamespace,
            'parent',
            PORTAL_CACHE_TTL.DASHBOARD_FRESH_MS,
            { allowStale: true, staleMaxAgeMs: PORTAL_CACHE_TTL.DASHBOARD_STALE_MS }
          );
      if (cached?.data) {
        const dedupedCachedChildren = dedupeParentChildList(cached.data.children || []);
        setChildren(dedupedCachedChildren);
        setPayments(cached.data.payments || []);
        setEnrollments(cached.data.enrollments || []);
        setChildProgress(cached.data.childProgress || {});
        setSchedules(cached.data.schedules || []);
        setAssessments(cached.data.assessments || []);
        setAssignments(cached.data.assignments || []);
        if (dedupedCachedChildren.length === 1 && !expandedChildId) {
          setExpandedChildId(dedupedCachedChildren[0].id);
        }
        setLoading(false);
        // Never short-circuit on a fresh empty children cache so newly admin-linked learners appear immediately.
        if (cached.isFresh && dedupedCachedChildren.length > 0) {
          const cachedProgMap = await fetchAllProgramsMap().catch(() => new Map<string, ProgramRecord>());
          if (!cancelled) setProgramsMap(cachedProgMap);
          return;
        }
      } else {
        setLoading(true);
      }

      setEnrollError('');
      try {
        const effective = getEffectiveAuth();
        const user = auth.currentUser;
        if (!user && !effective.isMasquerading) return;
        const userEmail = (effective.effectiveEmail || user?.email || '').toLowerCase().trim();
        const userUid = effective.effectiveUid || user?.uid || '';
        const childDeduper = createParentChildDeduplicator<ChildRecord>();

        const addStudentRecord = (docId: string, data: any) => {
          if (isDeletedOrUnlinkedChildRecord(data)) return;
          const normalizedClass = formatNormalizedClassDisplay(
            data.class || data.grade || data.studentAge,
            ''
          );
          childDeduper.add(
            docId,
            data,
            normalizedClass ? { class: normalizedClass, grade: normalizedClass } : undefined
          );
        };

        const collectChildren = (snap: any) => {
          if (!snap?.forEach) return;
          snap.forEach((studentDoc: any) => {
            const data = studentDoc.data() || {};
            const pEmailLower = String(data.parentEmail || '').toLowerCase().trim();
            const gEmailLower = String(data.guardianEmail || '').toLowerCase().trim();
            const matchesParent =
              (userUid && (
                data.parentId === userUid ||
                data.parentUid === userUid ||
                data.parentUserId === userUid ||
                data.guardianId === userUid
              )) ||
              (userEmail && (
                data.parentId === userEmail ||
                pEmailLower === userEmail ||
                gEmailLower === userEmail
              ));
            if (!matchesParent) return;
            addStudentRecord(studentDoc.id, data);
          });
        };

        if (userUid) {
          const linkFields = ['parentId', 'parentUid', 'parentUserId', 'guardianId'];
          const querySnaps = await Promise.all(
            linkFields.flatMap((field) => [
              getDocs(query(collection(db, 'individualStudents'), where(field, '==', userUid))).catch((error) => {
                console.warn(`individualStudents ${field} lookup failed:`, error);
                return null;
              }),
              getDocs(query(collection(db, 'students'), where(field, '==', userUid))).catch((error) => {
                console.warn(`students ${field} lookup failed:`, error);
                return null;
              }),
            ])
          );
          querySnaps.forEach((snap) => collectChildren(snap));

          try {
            const [pSnap, uSnap] = await Promise.all([
              getDoc(doc(db, 'parents', userUid)).catch(() => null),
              getDoc(doc(db, 'users', userUid)).catch(() => null),
            ]);
            const childIdSet = new Set<string>();
            const harvestIds = (source: any) => {
              if (!source) return;
              for (const key of ['children', 'linkedStudentIds', 'linkedStudentUids', 'studentIds']) {
                if (!Array.isArray(source[key])) continue;
                source[key].forEach((cid: any) => {
                  const val = typeof cid === 'object' && cid !== null ? cid.id || cid.studentId || cid.uid : cid;
                  if (val) childIdSet.add(String(val).trim());
                });
              }
            };
            if (pSnap?.exists()) harvestIds(pSnap.data());
            if (uSnap?.exists()) harvestIds(uSnap.data());
            await Promise.all(
              Array.from(childIdSet).map(async (cid) => {
                const [indivDoc, studDoc] = await Promise.all([
                  getDoc(doc(db, 'individualStudents', cid)).catch(() => null),
                  getDoc(doc(db, 'students', cid)).catch(() => null),
                ]);
                if (indivDoc?.exists() && doesStudentDocBelongToParent(indivDoc.data(), userUid, userEmail)) {
                  addStudentRecord(indivDoc.id, indivDoc.data());
                }
                if (studDoc?.exists() && doesStudentDocBelongToParent(studDoc.data(), userUid, userEmail)) {
                  addStudentRecord(studDoc.id, studDoc.data());
                }
              })
            );
          } catch (err) {
            console.warn('Parent children array lookup notice:', err);
          }
        }

        if (userEmail) {
          const emailSnaps = await Promise.all([
            getDocs(query(collection(db, 'individualStudents'), where('parentEmail', '==', userEmail))).catch((error) => {
              console.warn('individualStudents parentEmail lookup failed:', error);
              return null;
            }),
            getDocs(query(collection(db, 'students'), where('parentEmail', '==', userEmail))).catch((error) => {
              console.warn('students parentEmail lookup failed:', error);
              return null;
            }),
            getDocs(query(collection(db, 'individualStudents'), where('guardianEmail', '==', userEmail))).catch((error) => {
              console.warn('individualStudents guardianEmail lookup failed:', error);
              return null;
            }),
            getDocs(query(collection(db, 'students'), where('guardianEmail', '==', userEmail))).catch((error) => {
              console.warn('students guardianEmail lookup failed:', error);
              return null;
            }),
          ]);
          emailSnaps.forEach((snap) => collectChildren(snap));
          // Note: enrollment_requests are NOT added directly to linked children so deleted/removed
          // students can never reappear as ghost cards. Pending requests appear in the Enrollment section.
        }

        // Fallback via academicSyncEngine to discover any linked learner missed by direct queries
        let preResolvedProfiles: Awaited<ReturnType<typeof resolveParentLinkedChildren>> = [];
        if (!allChildrenLocked && (userUid || userEmail)) {
          try {
            preResolvedProfiles = await resolveParentLinkedChildren(userUid, userEmail);
            const knownIds = new Set(
              childDeduper
                .values()
                .flatMap((c: any) => [c.id, c.linkedStudentId, c.studentDocId, c.firebaseUid])
                .filter(Boolean)
                .map(String)
            );
            const missingIds = new Set<string>();
            preResolvedProfiles.forEach((p: any) => {
              if (p.raw?.enrollmentRequestId) return;
              const pKeys = [p.id, p.studentDocId, p.studentUid, ...(p.allIds || [])].filter(Boolean).map(String);
              if (pKeys.some((k) => knownIds.has(k))) return;
              const lookupId = String(p.studentDocId || p.id || '').trim();
              if (lookupId) missingIds.add(lookupId);
            });
            if (missingIds.size > 0) {
              await Promise.all(
                Array.from(missingIds).map(async (cid) => {
                  const [indivDoc, studDoc] = await Promise.all([
                    getDoc(doc(db, 'individualStudents', cid)).catch(() => null),
                    getDoc(doc(db, 'students', cid)).catch(() => null),
                  ]);
                  if (indivDoc?.exists() && doesStudentDocBelongToParent(indivDoc.data(), userUid, userEmail)) {
                    addStudentRecord(indivDoc.id, indivDoc.data());
                  }
                  if (studDoc?.exists() && doesStudentDocBelongToParent(studDoc.data(), userUid, userEmail)) {
                    addStudentRecord(studDoc.id, studDoc.data());
                  }
                })
              );
            }
          } catch (syncErr) {
            console.warn('Parent linked profile sync notice:', syncErr);
          }
        }

        if (cancelled) return;
        const childList = childDeduper.values();
        setChildren(childList);
        if (childList.length === 1) {
          setExpandedChildId(childList[0].id);
        }

        const unlockedChildList = childList.filter((c) => {
          const cAny = c as any;
          const keys = [c.id, cAny.linkedStudentId, cAny.studentDocId, cAny.firebaseUid]
            .filter(Boolean)
            .map(String);
          return !keys.some((k) => lockedChildSet.has(k));
        });

        // Authoritative /.netlify/functions/class-schedules primary with scoped offline fallback
        const fetchScopedParentSchedules = async (): Promise<any[]> => {
          if (allChildrenLocked || unlockedChildList.length === 0) return [];
          const currentUser = auth.currentUser;
          if (currentUser) {
            try {
              const token = await currentUser.getIdToken();
              if (token) {
                const res = await fetch(
                  `/.netlify/functions/class-schedules?viewerTimeZone=${encodeURIComponent(effectiveTimeZone)}`,
                  {
                    headers: { Authorization: `Bearer ${token}` },
                  }
                );
                if (res.ok) {
                  const data = await res.json();
                  if (Array.isArray(data?.schedules)) {
                    return data.schedules;
                  }
                }
              }
            } catch {
              // Fall through to scoped offline fallback
            }
          }

          const childIdsForQuery = Array.from(
            new Set(
              unlockedChildList
                .flatMap((c: any) => [c.id, c.linkedStudentId, c.studentDocId, c.firebaseUid])
                .map((v) => String(v || '').trim())
                .filter(Boolean)
            )
          );
          const schoolIdsForQuery = Array.from(
            new Set(
              unlockedChildList
                .map((c: any) => String(c.schoolId || '').trim())
                .filter((v) => Boolean(v) && v !== 'private' && v !== 'none')
            )
          );
          const schedQueries: Promise<any>[] = [];
          if (userUid) {
            schedQueries.push(
              getDocs(query(collection(db, 'classSchedules'), where('parentId', '==', userUid), limit(60))).catch(
                () => ({ docs: [] })
              )
            );
          }
          for (let i = 0; i < childIdsForQuery.length; i += 10) {
            schedQueries.push(
              getDocs(
                query(
                  collection(db, 'classSchedules'),
                  where('studentId', 'in', childIdsForQuery.slice(i, i + 10)),
                  limit(80)
                )
              ).catch(() => ({ docs: [] }))
            );
          }
          for (let i = 0; i < schoolIdsForQuery.length; i += 10) {
            schedQueries.push(
              getDocs(
                query(
                  collection(db, 'classSchedules'),
                  where('schoolId', 'in', schoolIdsForQuery.slice(i, i + 10)),
                  limit(100)
                )
              ).catch(() => ({ docs: [] }))
            );
          }
          const snaps = await Promise.all(schedQueries);
          const map = new Map<string, any>();
          snaps.forEach((snap) => {
            snap?.docs?.forEach((d: any) => map.set(d.id, { id: d.id, ...d.data() }));
          });
          return Array.from(map.values());
        };

        const [paymentResult, enrollmentResult, schedResult, linkedProfiles] = await Promise.allSettled([
          getDocs(query(collection(db, 'payments'), where('parentId', '==', userUid), limit(50))),
          getDocs(query(collection(db, 'enrollment_requests'), where('parentId', '==', userUid), limit(25))),
          fetchScopedParentSchedules(),
          allChildrenLocked ? Promise.resolve([]) : Promise.resolve(preResolvedProfiles),
        ]);

        const fullProgMap = await fetchAllProgramsMap().catch(() => new Map<string, ProgramRecord>());
        if (!cancelled) setProgramsMap(fullProgMap);

        let resolvedPayments: any[] = [];
        if (paymentResult.status === 'fulfilled') {
          resolvedPayments = paymentResult.value.docs
            .map((paymentDoc) => ({ id: paymentDoc.id, ...paymentDoc.data() }))
            .filter(
              (payment: any) =>
                payment.parentId === userUid ||
                payment.parentId === userEmail ||
                payment.parentEmail === userEmail
            );
          setPayments(resolvedPayments);
        } else {
          console.warn('Payment lookup failed:', paymentResult.reason);
          setPayments([]);
        }

        let resolvedEnrollments: any[] = [];
        if (enrollmentResult.status === 'fulfilled') {
          resolvedEnrollments = enrollmentResult.value.docs.map((enrollmentDoc) => ({
            id: enrollmentDoc.id,
            ...enrollmentDoc.data(),
          }));
          setEnrollments(resolvedEnrollments);
        } else {
          console.warn('Enrollment lookup failed:', enrollmentResult.reason);
          setEnrollments([]);
        }

        let resolvedSchedules: any[] = [];
        if (schedResult.status === 'fulfilled' && Array.isArray(schedResult.value) && unlockedChildList.length > 0) {
          const allScheds = schedResult.value;
          const SENTINEL_SCHOOLS = new Set(['private', 'none', 'individual', 'n/a', 'na', 'null', 'undefined']);
          const childContexts: Array<{ childId: string; childName: string; ctx: StudentEnrollmentContext }> = unlockedChildList.map((c) => {
            const cAny = c as any;
            const rawSchoolId = String(cAny.schoolId || '').trim();
            const rawSchoolName = String(cAny.schoolName || cAny.school || '').trim();
            const cSchoolId = SENTINEL_SCHOOLS.has(rawSchoolId.toLowerCase()) ? '' : rawSchoolId;
            const cSchoolName = SENTINEL_SCHOOLS.has(rawSchoolName.toLowerCase()) ? '' : rawSchoolName;
            const cProgIds = new Set<string>(
              [cAny.programId]
                .concat(Array.isArray(cAny.enrolledRootProgramIds) ? cAny.enrolledRootProgramIds : [])
                .concat(Array.isArray(cAny.selectedProgramIds) ? cAny.selectedProgramIds : [])
                .concat(Array.isArray(cAny.assignedProgramIds) ? cAny.assignedProgramIds : [])
                .filter(Boolean)
                .map((v) => String(v).trim().toLowerCase())
            );
            const cProgNames = new Set<string>(
              [c.programName, c.programTitle, c.plan, c.track]
                .map((v) => String(v || '').trim().toLowerCase())
                .filter(Boolean)
            );
            if (Array.isArray(cAny.enrolledPrograms)) {
              cAny.enrolledPrograms.forEach((ep: any) => {
                if (typeof ep === 'string' && ep.trim()) {
                  cProgNames.add(ep.trim().toLowerCase());
                } else if (ep && typeof ep === 'object') {
                  if (ep.id) cProgIds.add(String(ep.id).trim().toLowerCase());
                  if (ep.programId) cProgIds.add(String(ep.programId).trim().toLowerCase());
                  if (ep.title) cProgNames.add(String(ep.title).trim().toLowerCase());
                  if (ep.name) cProgNames.add(String(ep.name).trim().toLowerCase());
                }
              });
            }
            if (Array.isArray(c.subjects)) {
              c.subjects.forEach((s) => {
                if (s) cProgNames.add(String(s).trim().toLowerCase());
              });
            }
            return {
              childId: String(cAny.studentDocId || cAny.linkedStudentId || c.id || ''),
              childName: String(c.fullName || c.name || 'Enrolled Child').trim(),
              ctx: {
                ids: new Set(
                  [c.id, cAny.linkedStudentId, cAny.studentDocId, cAny.firebaseUid]
                    .filter(Boolean)
                    .map(String)
                ),
                emails: new Set([c.email].filter(Boolean).map((v) => String(v).trim().toLowerCase())),
                names: new Set([c.fullName, c.name].filter(Boolean).map((v) => String(v).trim().toLowerCase())),
                isSchoolStudent: Boolean(cSchoolId || cSchoolName),
                schoolId: cSchoolId,
                schoolName: cSchoolName,
                className: String(c.class || c.grade || 'Grade 1'),
                programIds: cProgIds,
                programNames: cProgNames,
                parentIds: new Set([userUid].filter(Boolean)),
                parentEmails: new Set([userEmail].filter(Boolean)),
              },
            };
          });
          const lagosNow = getLagosNowParts();
          resolvedSchedules = allScheds
            .filter((s: any) => isScheduleVisibleToNonAdmin(s))
            .map((s: any) => {
              const targetSid = String(s.studentId || s.childId || '').trim();
              if (targetSid && lockedChildSet.has(targetSid)) return null;
              const matched = childContexts.filter((entry) => doesScheduleMatchStudent(s, entry.ctx));
              if (matched.length === 0) return null;
              const existingMatchedIds = Array.isArray(s.matchedChildIds) && s.matchedChildIds.length > 0
                ? s.matchedChildIds
                : matched.map((m) => m.childId).filter(Boolean);
              const existingMatchedNames = Array.isArray(s.matchedChildNames) && s.matchedChildNames.length > 0
                ? s.matchedChildNames
                : matched.map((m) => m.childName).filter(Boolean);
              return normalizeScheduleWithAuthoritativeStatus(
                {
                  ...s,
                  matchedChildIds: existingMatchedIds,
                  matchedChildNames: existingMatchedNames,
                },
                lagosNow,
                effectiveTimeZone
              );
            })
            .filter(Boolean);
          setSchedules(resolvedSchedules);
        } else {
          setSchedules([]);
        }

        let resolvedProgressMap: Record<string, ProgressRecord> = {};
        let resolvedAssessments: UnifiedAssessmentQuizRecord[] = [];
        let resolvedAssignments: UnifiedAssignmentRecord[] = [];

        if (unlockedChildList.length > 0 && !allChildrenLocked) {
          const progressResults = await Promise.allSettled(
            unlockedChildList.map(async (child) => {
              const snap = await getDocs(
                query(collection(db, 'studentModules'), where('studentId', '==', child.id), limit(50))
              );
              let completed = 0;
              snap.forEach((moduleDoc) => {
                if (moduleDoc.data().completed) completed += 1;
              });
              return [child.id, { completed, total: snap.size }] as const;
            })
          );

          if (!cancelled) {
            progressResults.forEach((result) => {
              if (result.status === 'fulfilled') resolvedProgressMap[result.value[0]] = result.value[1];
            });
            setChildProgress(resolvedProgressMap);
          }

          if (linkedProfiles.status === 'fulfilled' && linkedProfiles.value.length > 0) {
            const unlockedProfiles = linkedProfiles.value.filter(
              (p) =>
                !lockedChildSet.has(p.id) &&
                !lockedChildSet.has(p.studentUid || '') &&
                !(p.allIds || []).some((aid) => lockedChildSet.has(aid))
            );
            if (unlockedProfiles.length > 0) {
              const [assessRes, assignRes] = await Promise.allSettled([
                fetchAssessmentsAndQuizzesForParent(unlockedProfiles),
                fetchAssignmentsForParent(unlockedProfiles),
              ]);
              if (!cancelled) {
                if (assessRes.status === 'fulfilled') {
                  resolvedAssessments = assessRes.value;
                  setAssessments(resolvedAssessments);
                }
                if (assignRes.status === 'fulfilled') {
                  resolvedAssignments = assignRes.value;
                  setAssignments(resolvedAssignments);
                }
              }
            } else if (!cancelled) {
              setAssessments([]);
              setAssignments([]);
            }
          }
        } else if (!cancelled) {
          setChildProgress({});
          setAssessments([]);
          setAssignments([]);
        }

        if (!cancelled) {
          setPortalCache<ParentDashboardSnapshot>(
            cacheNamespace,
            {
              children: childList,
              payments: resolvedPayments,
              enrollments: resolvedEnrollments,
              childProgress: resolvedProgressMap,
              schedules: resolvedSchedules,
              assessments: resolvedAssessments,
              assignments: resolvedAssignments,
            },
            {
              roleHint: 'parent',
              storage: 'session',
              tags: ['parent_dashboard', 'enrollments', 'schedules'],
            }
          );
        }
      } catch (error) {
        console.error('Error loading parent dashboard:', error);
        if (!cancelled) setEnrollError('Some parent portal data could not be loaded. Please try again.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    fetchParentData();
    return () => {
      cancelled = true;
    };
  }, [entitlementLoading, lockedChildIdsKey, allChildrenLocked, activeParentUid, refreshTick]);

  // Non-blocking fetch of authoritative sanitized parent billing summary (strictly parent-safe fields)
  useEffect(() => {
    let cancelled = false;
    if (!activeParentUid) return;
    billingGet<any>('billing-data')
      .then((res) => {
        if (cancelled || !res) return;
        const feeItems = Array.isArray(res.feeItems) ? res.feeItems : [];
        const schoolSponsoredItems = Array.isArray(res.schoolSponsoredItems)
          ? res.schoolSponsoredItems
          : [];
        const earliestNextDueDate =
          res.earliestNextDueDate || resolveEarliestPayableDueDate(feeItems) || null;
        setBillingSummary({ feeItems, schoolSponsoredItems, earliestNextDueDate });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [activeParentUid, refreshTick]);

  const familyBillingByChild = useMemo(() => {
    const map = new Map<
      string,
      {
        items: any[];
        schoolSponsored: any[];
        totalDue: number;
        totalAgreed: number;
        earliestDueDate: string | null;
        statusLabel: string;
        statusTone: 'paid' | 'due' | 'partial' | 'overdue' | 'school' | 'upcoming';
      }
    >();
    const itemsByChild = new Map<string, any[]>();
    billingSummary.feeItems.forEach((fi: any) => {
      const cid = String(fi.childId || '');
      if (!cid) return;
      if (!itemsByChild.has(cid)) itemsByChild.set(cid, []);
      itemsByChild.get(cid)!.push(fi);
    });
    const schoolByChild = new Map<string, any[]>();
    billingSummary.schoolSponsoredItems.forEach((si: any) => {
      const cid = String(si.childId || '');
      if (!cid) return;
      if (!schoolByChild.has(cid)) schoolByChild.set(cid, []);
      schoolByChild.get(cid)!.push(si);
    });

    children.forEach((child) => {
      const cAny = child as any;
      const childAliases = Array.from(
        new Set(
          [child.id, cAny.studentDocId, cAny.linkedStudentId, cAny.firebaseUid]
            .map((v) => String(v || '').trim())
            .filter(Boolean)
        )
      );
      const items = childAliases.flatMap((aid) => itemsByChild.get(aid) || []);
      const dedupedItems = Array.from(new Map(items.map((fi: any) => [String(fi.id || fi.programId || ''), fi])).values());
      const schoolSponsored = childAliases.flatMap((aid) => schoolByChild.get(aid) || []);
      if (dedupedItems.length > 0) {
        const totalDue = dedupedItems.reduce(
          (sum: number, fi: any) => (String(fi.status || '').toUpperCase() === 'PAID' ? sum : sum + Math.max(0, Number(fi.amount || 0))),
          0
        );
        const totalAgreed = dedupedItems.reduce(
          (sum: number, fi: any) => sum + Math.max(0, Number(fi.contractAmount ?? fi.agreedFee ?? fi.amount ?? 0)),
          0
        );
        const earliestDueDate = resolveEarliestPayableDueDate(dedupedItems);
        const statuses = dedupedItems.map((fi: any) =>
          resolveParentDisplayPaymentStatus({
            billingSource: 'PARENT_FUNDED',
            isPaid: String(fi.status || '').toUpperCase() === 'PAID',
            remainingBalance: Number(fi.amount || 0),
            amountPaid: Number(fi.amountPaid || 0),
            rawStatus: fi.status,
            nextDueDate: fi.nextDueDate || fi.paidThrough || null,
          })
        );
        let statusLabel = 'Paid';
        let statusTone: 'paid' | 'due' | 'partial' | 'overdue' | 'school' | 'upcoming' = 'paid';
        if (statuses.includes('OVERDUE')) {
          statusLabel = 'Overdue';
          statusTone = 'overdue';
        } else if (statuses.includes('PARTIALLY_PAID')) {
          statusLabel = 'Partially Paid';
          statusTone = 'partial';
        } else if (statuses.includes('DUE_NOW')) {
          statusLabel = 'Due Now';
          statusTone = 'due';
        } else if (statuses.includes('UPCOMING')) {
          statusLabel = 'Upcoming';
          statusTone = 'upcoming';
        }
        map.set(child.id, {
          items: dedupedItems,
          schoolSponsored,
          totalDue,
          totalAgreed,
          earliestDueDate,
          statusLabel,
          statusTone,
        });
      } else if (schoolSponsored.length > 0 || classifyProgrammeBillingSource(null, child) === 'SCHOOL_FUNDED') {
        map.set(child.id, {
          items: [],
          schoolSponsored,
          totalDue: 0,
          totalAgreed: 0,
          earliestDueDate: null,
          statusLabel: 'School-Sponsored',
          statusTone: 'school',
        });
      }
    });
    return map;
  }, [children, billingSummary]);

  const familyTotalDue = useMemo(() => {
    let sum = 0;
    familyBillingByChild.forEach((entry) => {
      sum += entry.totalDue;
    });
    return sum;
  }, [familyBillingByChild]);

  const genuinePendingEnrollments = useMemo(
    () =>
      filterGenuinePendingParentEnrollmentRequests({
        requests: enrollments,
        linkedChildren: children,
      }),
    [enrollments, children]
  );

  const genuinePendingEnrollmentIdSet = useMemo(
    () => new Set(genuinePendingEnrollments.map((item: any) => String(item.id || ''))),
    [genuinePendingEnrollments]
  );

  const pendingEnrollmentCount = genuinePendingEnrollments.length;

  // Module completion chart data (only real records, zero fabricated points)
  const moduleComparisonData = useMemo(() => {
    const filtered =
      analyticsChildId === 'all'
        ? children
        : children.filter((c) => c.id === analyticsChildId);
    return filtered
      .map((child) => {
        const prog = childProgress[child.id];
        if (!prog || prog.total === 0) return null;
        return {
          name: (child.fullName || child.name || 'Student').split(' ').slice(0, 2).join(' '),
          completed: prog.completed,
          remaining: Math.max(0, prog.total - prog.completed),
          total: prog.total,
          pct: Math.round((prog.completed / prog.total) * 100),
        };
      })
      .filter((row): row is NonNullable<typeof row> => Boolean(row));
  }, [children, childProgress, analyticsChildId]);

  // Released assessment trends (authorized & released only)
  const releasedAssessmentSeries = useMemo(() => {
    return assessments
      .filter((item) => {
        if (!item.resultReleased || typeof item.percentage !== 'number') return false;
        if (analyticsChildId === 'all') return true;
        return item.studentId === analyticsChildId;
      })
      .map((item) => ({
        dateMs: new Date(item.releasedAt || item.submittedAt || item.assignedDate || 0).getTime() || 0,
        label: item.title.length > 18 ? `${item.title.slice(0, 18)}…` : item.title,
        fullTitle: item.title,
        studentName: item.studentName,
        percentage: item.percentage as number,
        dateDisplay: formatDateShort(item.releasedAt || item.submittedAt),
      }))
      .sort((a, b) => a.dateMs - b.dateMs)
      .slice(-10);
  }, [assessments, analyticsChildId]);

  // Activity status summary from real unified assignments & assessments
  const activityStatusData = useMemo(() => {
    const filterByChild = (sid: string) => analyticsChildId === 'all' || sid === analyticsChildId;
    let completed = 0;
    let awaiting = 0;
    let pending = 0;

    assignments.forEach((a) => {
      if (!filterByChild(a.studentId)) return;
      if (a.displayStatus === 'COMPLETED' || a.displayStatus === 'GRADED') completed += 1;
      else if (a.displayStatus === 'SUBMITTED') awaiting += 1;
      else pending += 1;
    });

    assessments.forEach((q) => {
      if (!filterByChild(q.studentId)) return;
      if (q.lifecycleStatus === 'GRADED' || q.lifecycleStatus === 'COMPLETED') completed += 1;
      else if (q.lifecycleStatus === 'AWAITING_GRADING') awaiting += 1;
      else pending += 1;
    });

    const total = completed + awaiting + pending;
    if (total === 0) return [];
    return [
      { status: 'Completed / Graded', count: completed, fill: BRAND_NAVY },
      { status: 'Submitted / Review', count: awaiting, fill: BRAND_SLATE },
      { status: 'Upcoming / Pending', count: pending, fill: BRAND_CRIMSON },
    ];
  }, [assignments, assessments, analyticsChildId]);

  // Chronological Africa/Lagos agenda grouping for active/upcoming schedules
  const groupedSchedules = useMemo(() => {
    const lagosNow = getLagosNowParts();
    const todayKey = lagosNow.dateKey;
    const tomorrowKey = addDaysToDateKey(todayKey, 1);
    const weekEndKey = addDaysToDateKey(todayKey, 7);

    const active = schedules
      .map((s) => {
        const resolved = resolveAuthoritativeScheduleStatus(s as Record<string, unknown>, lagosNow);
        return { ...s, status: resolved.status, completionSource: resolved.completionSource };
      })
      .filter((s) => s.status === 'SCHEDULED' || s.status === 'ONGOING')
      .sort(
        (a, b) =>
          String(a.date || '').localeCompare(String(b.date || '')) ||
          String(a.startTime || '').localeCompare(String(b.startTime || '')) ||
          String(a.id || '').localeCompare(String(b.id || ''))
      );

    const groups: { key: string; label: string; items: any[] }[] = [
      { key: 'today', label: 'Today', items: [] },
      { key: 'tomorrow', label: 'Tomorrow', items: [] },
      { key: 'week', label: 'Upcoming This Week', items: [] },
      { key: 'later', label: 'Later & Weekly Sessions', items: [] },
    ];

    active.forEach((sched) => {
      const dateStr = String(sched.date || '').slice(0, 10);
      if (dateStr === todayKey) groups[0].items.push(sched);
      else if (dateStr === tomorrowKey) groups[1].items.push(sched);
      else if (dateStr && dateStr > tomorrowKey && dateStr <= weekEndKey) groups[2].items.push(sched);
      else groups[3].items.push(sched);
    });

    return groups.filter((g) => g.items.length > 0);
  }, [schedules]);

  const handleEnrollSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setEnrollSuccess('');
    setEnrollError('');
    const trimmedName = studentName.trim();
    const trimmedAge = normalizeClassName(studentAge.trim(), 'Grade 1');
    const subjects = preferredSubjects
      .split(',')
      .map((subject) => subject.trim())
      .filter(Boolean);
    const programPaths = selectedProgramIds.map((pid) => {
      const crumbs = getProgramBreadcrumbs(pid, programsMap);
      return crumbs.map((c) => c.title).join(' › ');
    });
    const effectivePlan =
      selectedPlan.trim() || (programPaths.length > 0 ? programPaths.join(', ') : '');
    const effectiveSubjects =
      subjects.length > 0
        ? subjects
        : selectedProgramIds.map((pid) => programsMap.get(pid)?.title || '').filter(Boolean);

    if (!trimmedName || !trimmedAge || (!effectivePlan && selectedProgramIds.length === 0)) {
      setEnrollError(
        'Please complete the student name, class/grade, and select at least one programme or sub-programme.'
      );
      setSubmitting(false);
      return;
    }
    try {
      const user = auth.currentUser;
      const effective = getEffectiveAuth();
      if (!user && !effective.isMasquerading) {
        throw new Error('Your parent session has expired. Please sign in again.');
      }

      const userUid = effective.effectiveUid || user?.uid || '';
      const userEmail = (effective.effectiveEmail || user?.email || '').toLowerCase();
      const parentName =
        sessionStorage.getItem('userName') ||
        user?.displayName ||
        userEmail.split('@')[0] ||
        'Parent';

      let requestCreated: any = null;
      let requestAlreadyExists = false;

      if (user && !effective.isMasquerading) {
        try {
          const token = await user.getIdToken();
          const response = await fetch('/api/parent-enrollment-request', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({
              studentName: trimmedName,
              studentAge: trimmedAge,
              plan: effectivePlan,
              selectedProgramIds,
              programPaths,
              deliveryType,
              subjects: effectiveSubjects,
            }),
          });
          const contentType = response.headers.get('content-type') || '';
          const result = contentType.includes('application/json')
            ? await response.json().catch(() => null)
            : null;

          if (response.ok && result && !result.fallback && result.request) {
            requestCreated = result.request;
            requestAlreadyExists = Boolean(result.alreadyExists);
          } else if (
            !response.ok &&
            response.status >= 400 &&
            response.status < 500 &&
            response.status !== 404 &&
            typeof result?.error === 'string' &&
            result.error.trim()
          ) {
            throw new Error(result.error.trim());
          }
        } catch (apiErr: any) {
          // Propagate explicit client validation/authorization errors (4xx), otherwise fall back to Firestore below
          if (
            apiErr instanceof Error &&
            apiErr.message &&
            !apiErr.message.includes('Failed to fetch') &&
            !apiErr.message.includes('NetworkError') &&
            !apiErr.message.includes('Load failed') &&
            !apiErr.message.includes('AbortError')
          ) {
            throw apiErr;
          }
        }
      }

      if (!requestCreated) {
        const reqRef = doc(collection(db, 'enrollment_requests'));
        const now = new Date();
        const docPayload = {
          studentName: trimmedName,
          studentAge: trimmedAge,
          studentClass: trimmedAge,
          class: trimmedAge,
          grade: trimmedAge,
          plan: effectivePlan,
          selectedProgramIds,
          assignedTrackIds: selectedProgramIds,
          programPaths,
          deliveryType,
          subjects: effectiveSubjects,
          parentId: userUid,
          parentEmail: userEmail,
          parentName,
          billingResponsibility: 'PARENT_FUNDED',
          parentSelected: true,
          enrolledByParent: true,
          paymentStatus: 'UNPAID',
          status: 'pending',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          source: 'parent_portal',
        };

        await setDoc(reqRef, docPayload);
        requestCreated = { id: reqRef.id, ...docPayload, createdAt: now.toISOString() };

        await addDoc(collection(db, 'activityLogs'), {
          actorId: userUid,
          action: 'PARENT_ENROLLMENT_REQUEST_CREATED',
          targetId: reqRef.id,
          targetType: 'enrollment_request',
          timestamp: serverTimestamp(),
          metadata: {
            studentName: trimmedName,
            plan: effectivePlan,
            selectedProgramIds,
            subjects: effectiveSubjects,
            parentEmail: userEmail,
          },
        }).catch(() => undefined);

        void dispatchActionableAlert({
          category: 'enrollment_request',
          categoryLabel: 'Parent Child Enrollment Request',
          notificationType: 'registration',
          priority: 'high',
          title: `New Parent Enrollment Request: ${trimmedName}`,
          message: `${parentName} submitted a child enrollment request for ${trimmedName} (${effectivePlan}).`,
          actionPath: '/admin/approvals?tab=enrollments',
          actionText: 'Review Enrollment',
          notifyPlatformAdmins: true,
          details: [
            { label: 'Parent', value: parentName },
            { label: 'Student', value: trimmedName },
            { label: 'Class / Grade', value: trimmedAge },
            { label: 'Programme / Plan', value: effectivePlan || 'Pending confirmation' },
          ],
          senderName: parentName,
          senderRole: 'Parent Portal',
          replyTo: userEmail || undefined,
          dedupeKey: `enr_req_${reqRef.id}`,
        }).catch(() => undefined);
      }

      setEnrollments((current) => [
        requestCreated,
        ...current.filter((e) => e.id !== requestCreated.id),
      ]);
      invalidatePortalCacheByTag('parent_dashboard');
      const successMsg = requestAlreadyExists
        ? `An enrollment request for ${trimmedName} is already pending review.`
        : `Enrollment request submitted for ${trimmedName}. Admissions will review it, configure billing, assign a mentor, and schedule sessions.`;
      setEnrollSuccess(successMsg);
      toast.success(successMsg);
      setStudentName('');
      setStudentAge('Grade 1');
      setSelectedProgramIds([]);
      setDeliveryType('PUBLIC_GROUP');
      setPreferredSubjects('');
      setShowEnrollModal(false);
    } catch (error: any) {
      console.error('Enrollment request submission failed:', error);
      setEnrollError(error?.message || 'Could not submit the enrollment request.');
    } finally {
      setSubmitting(false);
    }
  };

  const effectiveAuth = getEffectiveAuth();
  const parentDisplayName =
    effectiveAuth.effectiveName ||
    sessionStorage.getItem('userName') ||
    auth.currentUser?.displayName ||
    'Parent Account';

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      <SEO
        title={isChildrenView ? 'Children & Family | Parent Portal' : 'Parent Portal & Progress Dashboard'}
        description="Monitor child progress, attendance, mentor assessments, and billing at Jaystarbliss Studios."
        noindex={true}
      />

      {isChildrenView ? (
        <div className="rounded-2xl border border-slate-200/80 dark:border-zinc-800 bg-white dark:bg-[#111114] px-5 py-5 sm:px-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0 space-y-1">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#B91C1C] dark:text-red-400">
              Parent Portal
            </p>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#14284B] dark:text-white leading-tight">
              Children &amp; Family
            </h1>
            <p className="text-sm text-slate-600 dark:text-zinc-400 max-w-2xl leading-relaxed">
              Manage linked student accounts, copy portal access codes, submit child enrolments, unlink or remove student records, and read official progress reports.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setShowEnrollModal(true);
                setEnrollError('');
              }}
              className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] px-3.5 py-2 text-xs font-bold text-white cursor-pointer whitespace-nowrap transition-colors"
            >
              <PlusCircle size={14} aria-hidden="true" />
              <span>Enroll New Child</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('/portal/parent/learning-tracks')}
              className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-900 hover:bg-slate-100 dark:hover:bg-zinc-800 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-zinc-200 cursor-pointer whitespace-nowrap transition-colors"
            >
              <GraduationCap size={14} aria-hidden="true" />
              <span>Learning &amp; Tracks</span>
            </button>
          </div>
        </div>
      ) : (
        <>
          <DashboardGreeting role="Parent / Guardian" />

          <PortalHeroBanner
            role="parent"
            title={parentDisplayName}
            actions={
              <>
                <button
                  type="button"
                  onClick={() => {
                    setShowEnrollModal(true);
                    setEnrollError('');
                  }}
                  className={PORTAL_BANNER_BTN_PRIMARY}
                >
                  <PlusCircle size={13} aria-hidden="true" />
                  <span>Enroll New Child</span>
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/portal/parent/coding-lab')}
                  className={PORTAL_BANNER_BTN_LIGHT}
                >
                  <Code2 size={13} aria-hidden="true" />
                  <span>Coding Lab Progress</span>
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/portal/parent/support')}
                  className={PORTAL_BANNER_BTN_LIGHT}
                >
                  <Headphones size={13} aria-hidden="true" />
                  <span>Support Desk</span>
                </button>
              </>
            }
          />
        </>
      )}

      {entitlement?.isLocked && (
        <PortalLockdownView entitlement={entitlement} compact />
      )}

      {enrollSuccess && (
        <div
          className="flex items-start gap-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 text-xs font-semibold text-slate-800 dark:text-slate-200"
          role="status"
        >
          <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-slate-900 dark:text-white" aria-hidden="true" />
          <span>{enrollSuccess}</span>
        </div>
      )}

      {enrollError && (
        <div
          className="flex items-start gap-3 rounded-lg border border-red-200 dark:border-red-900/50 bg-red-50/70 dark:bg-red-950/30 p-4 text-xs font-semibold text-brand-red dark:text-red-300"
          role="alert"
        >
          <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>{enrollError}</span>
        </div>
      )}

      {/* Compact Institutional Metrics Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800 bg-white dark:bg-[#111827] rounded-xl border border-slate-200 dark:border-slate-800">
        <div className="p-4 sm:px-5">
          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            Linked Children
          </p>
          <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-white tabular-nums tracking-tight">
            {children.length}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            Verified learner profiles
          </p>
        </div>
        <div className="p-4 sm:px-5">
          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            Pending Enrollments
          </p>
          <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-white tabular-nums tracking-tight">
            {pendingEnrollmentCount}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            Awaiting admissions review
          </p>
        </div>
        <div className="p-4 sm:px-5">
          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            Tuition Receipts
          </p>
          <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-white tabular-nums tracking-tight">
            {payments.length}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            Confirmed payment records
          </p>
        </div>
        <button
          type="button"
          onClick={() => navigate(PORTAL_BILLING_ROUTES.parent)}
          className="p-4 sm:px-5 text-left hover:bg-slate-50/80 dark:hover:bg-slate-900/60 transition-colors cursor-pointer"
        >
          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 flex items-center justify-between">
            <span>Next Payment Due</span>
            <ChevronRight size={13} className="text-slate-400" aria-hidden="true" />
          </p>
          <p className="mt-1 text-base sm:text-lg font-bold text-slate-900 dark:text-white tabular-nums tracking-tight truncate">
            {billingSummary.earliestNextDueDate
              ? formatDateShort(billingSummary.earliestNextDueDate)
              : familyTotalDue > 0
                ? 'Schedule not configured'
                : 'No Balance Due'}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            {familyTotalDue > 0
              ? `${formatNaira(familyTotalDue)} total due · Open Billing`
              : 'View Billing Center'}
          </p>
        </button>
      </div>

      {/* Expandable Enrolled Students Directory (Single-Expand Accordion) */}
      <section className="bg-white dark:bg-[#111827] rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white tracking-tight">
              Enrolled Students
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Select any student row to inspect access credentials, module completion, mentor, and tuition details.
            </p>
          </div>
          <div className="flex items-center gap-2 self-start sm:self-auto">
            <button
              type="button"
              onClick={handleManualRefresh}
              disabled={loading}
              className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap disabled:opacity-60"
              title="Refresh linked students"
            >
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => {
                setShowEnrollModal(true);
                setEnrollError('');
              }}
              className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 px-3.5 text-xs font-bold text-white cursor-pointer whitespace-nowrap"
            >
              <PlusCircle size={14} aria-hidden="true" /> Add Student
            </button>
          </div>
        </div>

        {loading ? (
          <div className="flex min-h-28 items-center justify-center text-xs text-slate-500">
            Loading student records…
          </div>
        ) : children.length === 0 ? (
          <div className="p-5">
            <EmptyChildrenState onAdd={() => setShowEnrollModal(true)} />
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {children.map((child) => {
              const isExpanded = expandedChildId === child.id;
              const panelId = `parent-child-panel-${child.id}`;
              const progress = childProgress[child.id];
              const percentage = progress?.total
                ? Math.round((progress.completed / progress.total) * 100)
                : 0;
              const subjects = Array.isArray(child.subjects)
                ? child.subjects
                : String(child.subjects || child.track || 'Pending Programme Confirmation')
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean);
              const childBilling = familyBillingByChild.get(child.id);
              const fallbackFeeAmount =
                classifyProgrammeBillingSource(null, child) === 'PARENT_FUNDED'
                  ? resolveProgrammeContractFee(child)
                  : 0;
              const feeAmount = childBilling ? childBilling.totalDue : fallbackFeeAmount;
              const nextDueDateStr = childBilling?.earliestDueDate
                ? formatDateShort(childBilling.earliestDueDate)
                : (child as any).nextDueDate
                  ? formatDateShort((child as any).nextDueDate)
                  : 'Schedule not configured';
              const paymentStatusLabel = childBilling?.statusLabel || (feeAmount > 0 ? 'Due' : 'Active');
              const classDisplay =
                child.class || child.grade
                  ? formatNormalizedClassDisplay(child.class || child.grade, 'Grade 1')
                  : 'Unassigned Class';
              const programDisplay =
                (childBilling && childBilling.items.length > 0
                  ? childBilling.items.map((i: any) => i.programName).join(' · ')
                  : child.plan || child.programTitle || subjects[0]) || 'Programme Pending';
              const statusText = String(child.status || 'Active');
              const isInactive = ['inactive', 'suspended', 'disabled', 'rejected'].includes(
                statusText.toLowerCase()
              );

              return (
                <div key={child.id} className="transition-colors">
                  {/* Collapsed Institutional Row */}
                  <div className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/80 dark:hover:bg-slate-900/50">
                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      aria-controls={panelId}
                      onClick={() => setExpandedChildId(isExpanded ? null : child.id)}
                      className="flex-1 min-w-0 text-left flex items-start sm:items-center gap-3 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 dark:focus-visible:outline-white rounded-md"
                    >
                      <span className="mt-0.5 sm:mt-0 text-slate-400 shrink-0" aria-hidden="true">
                        {isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                      </span>
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-900 dark:bg-slate-800 text-xs font-bold text-white">
                        {(child.fullName || child.name || 'S').charAt(0).toUpperCase()}
                      </div>
                      <div className="min-w-0 flex-1 grid grid-cols-1 md:grid-cols-12 gap-1 md:gap-4 items-center">
                        <div className="md:col-span-4 min-w-0">
                          <p className="truncate text-sm font-bold text-slate-900 dark:text-white">
                            {child.fullName || child.name || 'Student'}
                          </p>
                          <p className="truncate text-xs font-mono text-slate-500 dark:text-slate-400">
                            {child.username ? `@${child.username}` : 'No username assigned'}
                          </p>
                        </div>
                        <div className="md:col-span-3 min-w-0 text-xs text-slate-700 dark:text-slate-300 truncate">
                          {classDisplay}
                        </div>
                        <div className="md:col-span-3 min-w-0 text-xs text-slate-600 dark:text-slate-400 truncate">
                          {programDisplay}
                        </div>
                        <div className="md:col-span-2 flex items-center gap-1.5 text-xs font-semibold">
                          {isInactive ? (
                            <AlertCircle size={13} className="text-brand-red shrink-0" aria-hidden="true" />
                          ) : (
                            <CheckCircle2 size={13} className="text-slate-800 dark:text-slate-200 shrink-0" aria-hidden="true" />
                          )}
                          <span
                            className={
                              isInactive
                                ? 'text-brand-red dark:text-red-400'
                                : 'text-slate-800 dark:text-slate-200'
                            }
                          >
                            {statusText}
                          </span>
                        </div>
                      </div>
                    </button>

                    {/* Quick Actions (stopPropagation prevents accidental expand/collapse) */}
                    <div
                      className="flex items-center gap-3 pl-7 sm:pl-0 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {child.accessCode && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            navigator.clipboard.writeText(child.accessCode || '');
                            toast.success(
                              `Copied access code for ${child.fullName || child.name}: ${child.accessCode}`
                            );
                          }}
                          className="text-xs font-semibold text-slate-700 dark:text-slate-300 hover:text-brand-red inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                          title="Copy student access code"
                        >
                          <Copy size={12} aria-hidden="true" />
                          <span>Copy Code</span>
                        </button>
                      )}
                      {feeAmount > 0 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            navigate(PORTAL_BILLING_ROUTES.parent);
                          }}
                          className="text-xs font-bold text-brand-red hover:underline inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                        >
                          <CreditCard size={12} aria-hidden="true" />
                          <span>Pay</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          navigate('/portal/parent/calendar');
                        }}
                        className="text-xs font-semibold text-slate-700 dark:text-slate-300 hover:underline inline-flex items-center gap-0.5 cursor-pointer whitespace-nowrap"
                      >
                        <span>Timetable</span>
                        <ChevronRight size={13} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openManageChildModal(child);
                        }}
                        className="text-xs font-semibold text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                        title="Unlink or delete child account"
                      >
                        <Settings2 size={12} aria-hidden="true" />
                        <span className="hidden sm:inline">Manage</span>
                      </button>
                    </div>
                  </div>

                  {/* Expanded Student Details Panel */}
                  {isExpanded && (() => {
                    const childAliasSet = new Set(
                      [child.id, child.linkedStudentId, child.studentDocId, child.firebaseUid]
                        .filter(Boolean)
                        .map(String)
                    );
                    const matchedScheduleMeetingUrl = (() => {
                      const matchedSched = schedules.find((s: any) => {
                        const url = s.meetingLink || s.defaultMeetingLink || s.teamsMeetingUrl || s.teamsUrl || s.joinUrl || s.liveClassLink;
                        if (!url) return false;
                        const matchedIds = Array.isArray(s.matchedChildIds) ? s.matchedChildIds.map(String) : [];
                        const targetId = String(s.studentId || s.childId || '').trim();
                        return matchedIds.some((id: string) => childAliasSet.has(id)) || (targetId && childAliasSet.has(targetId));
                      });
                      if (!matchedSched) return '';
                      return (
                        matchedSched.meetingLink ||
                        matchedSched.defaultMeetingLink ||
                        matchedSched.teamsMeetingUrl ||
                        matchedSched.teamsUrl ||
                        matchedSched.joinUrl ||
                        matchedSched.liveClassLink ||
                        ''
                      );
                    })();
                    const meetingInfo = extractMeetingLinkAndCleanSchedule(
                      child.schedule,
                      child.meetingLink ||
                        child.defaultMeetingLink ||
                        child.liveClassLink ||
                        child.teamsLink ||
                        child.teamsMeetingUrl ||
                        child.teamsUrl ||
                        child.joinUrl ||
                        child.classLink ||
                        matchedScheduleMeetingUrl
                    );
                    const isCopiedLink = copiedLinkChildId === child.id;

                    return (
                      <div
                        id={panelId}
                        className="px-4 sm:px-5 pb-5 pt-3 bg-slate-50/75 dark:bg-[#0D1017]/80 border-t border-slate-100 dark:border-slate-800/80"
                      >
                        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 pt-1 text-xs">
                          {/* Card 1: Credentials & Identity */}
                          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800/90 bg-white dark:bg-[#131722] p-4 space-y-3">
                            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                              Account &amp; Access
                            </p>
                            {child.accessCode ? (
                              <div className="p-3 rounded-xl bg-slate-900 dark:bg-[#0B0D14] text-white border border-slate-800/90 space-y-1">
                                <div className="flex items-center justify-between text-[11px] text-slate-400">
                                  <span className="inline-flex items-center gap-1 font-semibold">
                                    <KeyRound size={12} aria-hidden="true" /> Access Code
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      navigator.clipboard.writeText(child.accessCode || '');
                                      toast.success(
                                        `Copied access code for ${child.fullName || child.name}: ${child.accessCode}`
                                      );
                                    }}
                                    className="text-red-300 hover:text-white font-bold inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <Copy size={11} aria-hidden="true" /> Copy
                                  </button>
                                </div>
                                <p className="font-mono text-sm font-bold tracking-wider text-white">
                                  {child.accessCode}
                                </p>
                                {child.username && (
                                  <p className="font-mono text-[11px] text-slate-400">
                                    @{child.username}
                                  </p>
                                )}
                              </div>
                            ) : (
                              <p className="text-slate-500 dark:text-slate-400">Access code pending issuance.</p>
                            )}
                            <div className="space-y-2 pt-0.5">
                              <InfoRow label="Class / Grade" value={classDisplay} />
                              {(child.tutorName || child.mentorName) && (
                                <InfoRow
                                  label="Assigned Mentor"
                                  value={child.tutorName || child.mentorName || 'Faculty Instructor'}
                                />
                              )}
                            </div>
                          </div>

                          {/* Card 2: Programmes & Module Completion */}
                          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800/90 bg-white dark:bg-[#131722] p-4 flex flex-col justify-between gap-3">
                            <div className="space-y-3">
                              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                Programme &amp; Progress
                              </p>
                              <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800 px-3 py-2 text-slate-800 dark:text-slate-100 font-semibold leading-snug">
                                {subjects.join(' · ')}
                              </div>
                              <div>
                                <div className="flex items-center justify-between gap-2 mb-1.5">
                                  <span className="text-slate-500 dark:text-slate-400">Module Completion</span>
                                  <strong className="font-bold text-slate-900 dark:text-white tabular-nums">
                                    {progress?.total ? `${percentage}%` : '—'}
                                  </strong>
                                </div>
                                <div
                                  className="h-2 rounded-full overflow-hidden bg-slate-200 dark:bg-slate-800"
                                  aria-hidden="true"
                                >
                                  <div
                                    className="h-full rounded-full bg-brand-red transition-all"
                                    style={{ width: `${percentage}%` }}
                                  />
                                </div>
                                <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                                  {progress && progress.total > 0
                                    ? `${progress.completed} of ${progress.total} modules completed`
                                    : 'No assigned modules recorded yet.'}
                                </p>
                              </div>
                            </div>
                            <div className="pt-2 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between">
                              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                {child.schoolId ? 'School-managed account' : 'Parent-linked account'}
                              </span>
                              <button
                                type="button"
                                onClick={() => openManageChildModal(child)}
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:text-brand-red dark:hover:text-red-400 cursor-pointer"
                              >
                                <Settings2 size={12} aria-hidden="true" />
                                Manage Child
                              </button>
                            </div>
                          </div>

                          {/* Card 3: Schedule, Live Class Link & Tuition */}
                          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800/90 bg-white dark:bg-[#131722] p-4 space-y-3">
                            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                              Schedule &amp; Tuition
                            </p>
                            <div className="space-y-2">
                              {meetingInfo.cleanScheduleText && (
                                <InfoRow label="Assigned Slot" value={meetingInfo.cleanScheduleText} />
                              )}
                              <InfoRow label="Current Programme" value={programDisplay} />
                              <InfoRow
                                label="Tuition Due"
                                value={
                                  childBilling?.statusTone === 'school'
                                    ? 'School-Sponsored (₦0)'
                                    : feeAmount > 0
                                      ? formatNaira(feeAmount)
                                      : '₦0 (Settled)'
                                }
                              />
                              <InfoRow
                                label="Next Payment Due"
                                value={
                                  childBilling?.statusTone === 'school'
                                    ? 'Managed by School'
                                    : nextDueDateStr
                                }
                              />
                              <InfoRow label="Payment Status" value={paymentStatusLabel} />
                            </div>

                            {/* Multi-enrolment breakdown when a child has 2+ active parent-payable programmes */}
                            {childBilling && childBilling.items.length > 1 && (
                              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-2.5 space-y-1.5">
                                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                  Active Payable Programmes ({childBilling.items.length})
                                </p>
                                {childBilling.items.map((fi: any) => (
                                  <div
                                    key={fi.id}
                                    className="flex items-center justify-between gap-2 text-[11px]"
                                  >
                                    <span className="truncate text-slate-700 dark:text-slate-300 font-medium">
                                      {fi.programName}
                                    </span>
                                    <span className="font-mono tabular-nums font-bold text-slate-900 dark:text-white shrink-0">
                                      {formatNaira(fi.amount)} ·{' '}
                                      {fi.nextDueDate ? formatDateShort(fi.nextDueDate) : 'No date'}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}

                            <button
                              type="button"
                              onClick={() => navigate(PORTAL_BILLING_ROUTES.parent)}
                              className="w-full py-2 px-3 rounded-lg bg-[#14284B] hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                            >
                              <CreditCard size={13} aria-hidden="true" />
                              <span>Open Billing Center</span>
                            </button>

                            {/* Dedicated Live Class / Microsoft Teams Link Box */}
                            {meetingInfo.meetingUrl && (
                              <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/80 dark:bg-zinc-900/60 p-3 space-y-2">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#14284B] dark:text-slate-100">
                                    <Video size={13} aria-hidden="true" />
                                    {meetingInfo.providerLabel || 'Live Class Link'}
                                  </span>
                                </div>
                                <p
                                  className="text-[11px] font-mono text-slate-600 dark:text-slate-300 truncate bg-white/80 dark:bg-slate-950/60 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-800"
                                  title={meetingInfo.meetingUrl}
                                >
                                  {meetingInfo.meetingUrl}
                                </p>
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      navigator.clipboard.writeText(meetingInfo.meetingUrl || '');
                                      setCopiedLinkChildId(child.id);
                                      toast.success('Live class link copied to clipboard.');
                                      window.setTimeout(() => {
                                        setCopiedLinkChildId((curr) => (curr === child.id ? null : curr));
                                      }, 2000);
                                    }}
                                    className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer transition-colors"
                                  >
                                    {isCopiedLink ? (
                                      <>
                                        <Check size={12} aria-hidden="true" /> Copied
                                      </>
                                    ) : (
                                      <>
                                        <Copy size={12} aria-hidden="true" /> Copy Link
                                      </>
                                    )}
                                  </button>
                                  <a
                                    href={meetingInfo.meetingUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#14284B] hover:bg-[#0f1f3a] px-2.5 py-1.5 text-[11px] font-bold text-white transition-colors"
                                  >
                                    <ExternalLink size={12} aria-hidden="true" />
                                    Go to Class
                                  </a>
                                </div>
                              </div>
                            )}

                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              <button
                                type="button"
                                onClick={() => navigate(PORTAL_BILLING_ROUTES.parent)}
                                className="flex-1 min-w-[140px] px-3 py-2 rounded-xl bg-brand-red hover:bg-red-800 text-white font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                              >
                                <CreditCard size={12} aria-hidden="true" />
                                {feeAmount > 0
                                  ? `Settle Tuition (₦${feeAmount.toLocaleString()})`
                                  : 'Open Billing Center'}
                              </button>
                              <button
                                type="button"
                                onClick={() => navigate('/portal/parent/calendar')}
                                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 font-semibold inline-flex items-center justify-center gap-1 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                              >
                                Full Timetable <ChevronRight size={12} aria-hidden="true" />
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Parent Learning Progress & Assessment Analytics (Recharts) */}
      {!isChildrenView && children.length > 0 && (
        <section className="bg-white dark:bg-[#111827] rounded-xl p-5 sm:p-6 border border-slate-200 dark:border-slate-800 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white tracking-tight flex items-center gap-2">
                <BarChart3 size={17} className="text-brand-red" aria-hidden="true" />
                <span>Learning Progress &amp; Assessment Insights</span>
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Real module progress and authorized released assessment scores for your linked learners.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <label htmlFor="parent-analytics-child" className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                Learner:
              </label>
              <select
                id="parent-analytics-child"
                value={analyticsChildId}
                onChange={(e) => setAnalyticsChildId(e.target.value)}
                className="min-h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-800 dark:text-slate-200"
              >
                <option value="all">All Linked Children</option>
                {children.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.fullName || c.name || 'Student'}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Chart A: Module Progress Comparison */}
            <div className="space-y-2">
              <h3 className="text-xs font-bold text-slate-800 dark:text-slate-200">
                Module Completion by Child
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Completed vs. remaining assigned curriculum modules.
              </p>
              {moduleComparisonData.length === 0 ? (
                <EmptyChartNote text="No assigned curriculum modules recorded yet." />
              ) : (
                <div className="h-56 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={moduleComparisonData}
                      layout="vertical"
                      margin={{ top: 10, right: 20, left: 4, bottom: 4 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" horizontal={false} />
                      <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: BRAND_SLATE }} />
                      <YAxis
                        type="category"
                        dataKey="name"
                        width={85}
                        tick={{ fontSize: 11, fill: BRAND_SLATE }}
                      />
                      <Tooltip
                        contentStyle={{
                          borderRadius: '8px',
                          border: '1px solid #27272A',
                          backgroundColor: '#111114',
                          color: '#F8FAFC',
                          fontSize: '12px',
                        }}
                      />
                      <Legend wrapperStyle={{ fontSize: '11px' }} />
                      <Bar dataKey="completed" name="Completed" stackId="mod" fill={BRAND_CRIMSON} shape={<HorizontalBar3DShape />} />
                      <Bar dataKey="remaining" name="Remaining" stackId="mod" fill={BRAND_SLATE_MUTED} shape={<HorizontalBar3DShape />} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            {/* Chart B: Released Assessment Score Progression */}
            <div className="space-y-2">
              <h3 className="text-xs font-bold text-slate-800 dark:text-slate-200">
                Released Assessment Scores
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Chronological percentages from tutor-released assessments.
              </p>
              {releasedAssessmentSeries.length === 0 ? (
                <EmptyChartNote text="No released assessment scores available yet." />
              ) : (
                <div className="h-56 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart
                      data={releasedAssessmentSeries}
                      margin={{ top: 6, right: 12, left: -12, bottom: 4 }}
                    >
                      <defs>
                        <linearGradient id="parentScoreFill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor={BRAND_CRIMSON} stopOpacity={0.22} />
                          <stop offset="95%" stopColor={BRAND_CRIMSON} stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                      <XAxis dataKey="dateDisplay" tick={{ fontSize: 10, fill: BRAND_SLATE }} />
                      <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: BRAND_SLATE }} unit="%" />
                      <Tooltip
                        formatter={(val) => [`${val ?? 0}%`, 'Score']}
                        labelFormatter={(_label, payload) =>
                          payload?.[0]?.payload?.fullTitle
                            ? `${payload[0].payload.fullTitle} (${payload[0].payload.studentName})`
                            : ''
                        }
                        contentStyle={{
                          borderRadius: '8px',
                          border: '1px solid #E2E8F0',
                          fontSize: '12px',
                        }}
                      />
                      <Area
                        type="monotone"
                        dataKey="percentage"
                        stroke={BRAND_CRIMSON}
                        strokeWidth={2}
                        fill="url(#parentScoreFill)"
                        name="Score %"
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            {/* Chart C: Assignment & Activity Status Overview */}
            <div className="space-y-2">
              <h3 className="text-xs font-bold text-slate-800 dark:text-slate-200">
                Assignments &amp; Assessments Status
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Breakdown across completed, awaiting review, and pending work.
              </p>
              {activityStatusData.length === 0 ? (
                <EmptyChartNote text="No assigned coursework or assessment records yet." />
              ) : (
                <div className="h-56 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={activityStatusData}
                      margin={{ top: 14, right: 16, left: -12, bottom: 4 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                      <XAxis dataKey="status" tick={{ fontSize: 10, fill: BRAND_SLATE }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: BRAND_SLATE }} />
                      <Tooltip
                        contentStyle={{
                          borderRadius: '8px',
                          border: '1px solid #27272A',
                          backgroundColor: '#111114',
                          color: '#F8FAFC',
                          fontSize: '12px',
                        }}
                      />
                      <Bar dataKey="count" name="Records" shape={<Bar3DShape />}>
                        {activityStatusData.map((entry, idx) => (
                          <Cell key={idx} fill={entry.fill} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Chronological Class Schedules Agenda */}
      {!isChildrenView && (
      <section className="bg-white dark:bg-[#111827] rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white tracking-tight flex items-center gap-2">
              <Calendar size={17} className="text-brand-red" aria-hidden="true" />
              <span>Class Schedule Agenda</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Chronological sessions assigned to your linked learners.
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('/portal/parent/calendar')}
            className="text-xs font-bold text-brand-red hover:underline inline-flex items-center gap-1 cursor-pointer shrink-0"
          >
            Full Calendar <ArrowRight size={13} aria-hidden="true" />
          </button>
        </div>

        {groupedSchedules.length === 0 ? (
          <div className="p-5">
            <EmptyPanel text="No class schedules assigned to your learners yet." />
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {groupedSchedules.map((group) => (
              <div key={group.key} className="p-4 sm:px-5 space-y-2.5">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {group.label}
                </p>
                <div className="divide-y divide-slate-100 dark:divide-slate-800/80 border-t border-slate-100 dark:border-slate-800/80">
                  {group.items.slice(0, 8).map((sched: any) => {
                    const linkCheck = validateMeetingLink(sched.meetingLink);
                    const classDisplay =
                      sched.classLevel || sched.class
                        ? formatNormalizedClassDisplay(sched.classLevel || sched.class, 'Grade 1')
                        : sched.dayOfWeek || 'Scheduled';
                    const statusLabel = String(sched.status || 'Scheduled');

                    return (
                      <div
                        key={sched.id}
                        className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs"
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span className="font-bold text-slate-900 dark:text-white">
                              {sched.title || sched.programName || sched.subject || 'Coding Session'}
                            </span>
                            <span className="text-slate-400" aria-hidden="true">·</span>
                            <span className="font-semibold text-brand-red">{classDisplay}</span>
                            {sched.studentName && (
                              <>
                                <span className="text-slate-400" aria-hidden="true">·</span>
                                <span className="font-medium text-slate-700 dark:text-slate-300">
                                  {sched.studentName}
                                </span>
                              </>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-500 dark:text-slate-400">
                            <span className="inline-flex items-center gap-1 tabular-nums">
                              <Clock size={12} aria-hidden="true" />
                              {sched.date || sched.dayOfWeek || sched.day || 'Weekly'} ·{' '}
                              {sched.startTime || sched.time || '10:00'} – {sched.endTime || '12:00'}
                            </span>
                            {sched.tutorName && (
                              <span className="inline-flex items-center gap-1">
                                <User size={12} aria-hidden="true" />
                                Mentor: <strong className="text-slate-700 dark:text-slate-300">{sched.tutorName}</strong>
                              </span>
                            )}
                            <span className="font-medium text-slate-600 dark:text-slate-300 capitalize">
                              {statusLabel.toLowerCase()}
                            </span>
                          </div>
                        </div>

                        <div className="shrink-0">
                          {linkCheck.valid ? (
                            <a
                              href={linkCheck.normalizedUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 font-bold text-slate-900 dark:text-white hover:text-brand-red underline underline-offset-2"
                            >
                              <span>Join Class ({linkCheck.platform})</span>
                              <ExternalLink size={12} aria-hidden="true" />
                            </a>
                          ) : (
                            <span className="text-slate-400">Link pending</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
      )}

      {/* Recursive Programme Learning Pathways */}
      {!isChildrenView && children.length > 0 && (
        <section className="bg-white dark:bg-[#111827] rounded-xl p-5 sm:p-6 border border-slate-200 dark:border-slate-800">
          <ParentLearningTracks students={children} />
        </section>
      )}

      {!isChildrenView && children.length > 0 && (
        <MissedClassBankPanel mode="parent" compact />
      )}

      {/* Sent Tutor Progress Reports (Individualized Official A4 Updates) */}
      {children.length > 0 && (
        <ParentProgressReportsSection
          parentUid={auth.currentUser?.uid || sessionStorage.getItem('userId') || ''}
          parentEmail={auth.currentUser?.email || sessionStorage.getItem('userEmail') || ''}
          linkedStudentIds={children.map((c) => c.id)}
        />
      )}

      {/* Enrollment Requests List */}
      <section className="bg-white dark:bg-[#111827] rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white tracking-tight">
              Enrollment Requests
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Admission requests submitted from this parent portal.
            </p>
          </div>
          <span className="text-xs font-semibold text-slate-600 dark:text-slate-300 tabular-nums">
            {enrollments.length} total
          </span>
        </div>

        {enrollments.length === 0 ? (
          <div className="p-5">
            <EmptyPanel text="No enrollment requests have been submitted." />
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {enrollments.slice(0, 8).map((request) => {
              const rawStatus = String(request.status || 'pending').toLowerCase();
              const status =
                rawStatus === 'pending' && !genuinePendingEnrollmentIdSet.has(String(request.id || ''))
                  ? 'enrolled'
                  : rawStatus;
              const dateDisplay = formatDateShort(request.createdAt);
              return (
                <div
                  key={request.id}
                  className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="font-bold text-slate-900 dark:text-white">
                        {request.studentName || 'Child enrollment'}
                      </span>
                      <span className="text-slate-400" aria-hidden="true">·</span>
                      <span className="text-slate-600 dark:text-slate-300">
                        {request.plan || 'Learning plan'}
                      </span>
                      <span className="text-slate-400" aria-hidden="true">·</span>
                      <span className="text-slate-600 dark:text-slate-400">
                        {formatNormalizedClassDisplay(
                          request.class || request.grade || request.studentClass || request.studentAge,
                          'Grade 1'
                        )}
                      </span>
                      {dateDisplay !== '—' && (
                        <>
                          <span className="text-slate-400" aria-hidden="true">·</span>
                          <span className="text-slate-500 tabular-nums">Submitted {dateDisplay}</span>
                        </>
                      )}
                    </div>
                    {(status === 'approved' || status === 'enrolled') && request.accessCode && (
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono text-slate-700 dark:text-slate-300">
                        <span>Access Code: <strong>{request.accessCode}</strong></span>
                        {request.username && <span>@{request.username}</span>}
                      </div>
                    )}
                  </div>
                  <div className="inline-flex items-center gap-1.5 font-semibold shrink-0 capitalize">
                    {status === 'approved' || status === 'enrolled' ? (
                      <CheckCircle2 size={13} className="text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                    ) : status === 'rejected' ? (
                      <AlertCircle size={13} className="text-brand-red" aria-hidden="true" />
                    ) : (
                      <Clock size={13} className="text-slate-500" aria-hidden="true" />
                    )}
                    <span
                      className={
                        status === 'rejected'
                          ? 'text-brand-red dark:text-red-400'
                          : 'text-slate-800 dark:text-slate-200'
                      }
                    >
                      {status}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Enroll Modal */}
      {showEnrollModal && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/70 p-0 sm:p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="parent-enroll-title"
        >
          <div className="w-full sm:max-w-lg max-h-[92dvh] sm:max-h-[calc(100dvh-2rem)] flex flex-col rounded-t-2xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] shadow-2xl overflow-hidden">
            <div className="shrink-0 flex items-start justify-between gap-3 px-4 py-3.5 sm:px-5 sm:py-4 border-b border-slate-100 dark:border-slate-800">
              <div className="min-w-0">
                <h2 id="parent-enroll-title" className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                  Enroll New Child
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                  Submit student details for administrative review, mentor assignment, and billing setup.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowEnrollModal(false)}
                className="shrink-0 -mr-1.5 -mt-1 min-w-10 min-h-10 sm:min-w-9 sm:min-h-9 flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                aria-label="Close enrollment dialog"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleEnrollSubmit} className="flex flex-col flex-1 min-h-0">
              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-3.5 sm:px-5 sm:py-4 space-y-3.5">
                {enrollError && (
                  <div
                    className="flex items-start gap-2.5 rounded-xl border border-red-200 dark:border-red-900/50 bg-red-50/80 dark:bg-red-950/40 p-3 text-xs font-semibold text-brand-red dark:text-red-300"
                    role="alert"
                  >
                    <AlertCircle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
                    <span>{enrollError}</span>
                  </div>
                )}

                <Field label="Student Full Name" htmlFor="parent-student-name">
                  <input
                    id="parent-student-name"
                    type="text"
                    required
                    value={studentName}
                    onChange={(event) => setStudentName(event.target.value)}
                    placeholder="e.g. David Johnson"
                    className="w-full min-h-11 sm:min-h-9 rounded-lg border border-slate-200 dark:border-slate-800 px-3 text-sm sm:text-xs bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                    autoComplete="name"
                  />
                </Field>
                <Field label="Class / Grade Level" htmlFor="parent-student-age">
                  <select
                    id="parent-student-age"
                    required
                    value={normalizeClassName(studentAge, 'Grade 1')}
                    onChange={(event) => setStudentAge(event.target.value)}
                    className="w-full min-h-11 sm:min-h-9 rounded-lg border border-slate-200 dark:border-slate-800 px-3 text-sm sm:text-xs bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                  >
                    {CANONICAL_CLASSES.map((cls) => (
                      <option key={cls} value={cls}>
                        {cls}
                      </option>
                    ))}
                  </select>
                </Field>
                <ProgramHierarchySelector
                  programsMap={programsMap}
                  selectedProgramIds={selectedProgramIds}
                  onChangeSelectedProgramIds={setSelectedProgramIds}
                  deliveryType={deliveryType}
                  onChangeDeliveryType={(deliv) => setDeliveryType(deliv)}
                  compact={true}
                  label="Select Programme or Nested Sub-Programmes"
                />
              </div>

              <div className="shrink-0 flex flex-col-reverse sm:flex-row gap-2 px-4 py-3 sm:px-5 sm:py-3.5 border-t border-slate-100 dark:border-slate-800 bg-white dark:bg-[#111827] pb-[max(0.75rem,env(safe-area-inset-bottom))]">
                <button
                  type="button"
                  onClick={() => setShowEnrollModal(false)}
                  className="min-h-11 sm:min-h-9 flex-1 rounded-lg border border-slate-200 dark:border-slate-700 px-3 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="min-h-11 sm:min-h-9 flex-1 rounded-lg bg-brand-red px-3 text-xs font-bold text-white hover:bg-red-800 disabled:opacity-50 cursor-pointer"
                >
                  {submitting ? 'Submitting…' : 'Submit Enrollment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {selectedTx && (
        <FintechTransactionDetailsModal
          transaction={selectedTx}
          onClose={() => setSelectedTx(null)}
        />
      )}

      {/* Manage Child Account Modal (Unlink vs. Delete) */}
      {managingChild && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="manage-child-title"
        >
          <div className="w-full sm:max-w-md max-h-[92dvh] sm:max-h-[calc(100dvh-2rem)] flex flex-col rounded-t-2xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111520] shadow-2xl overflow-hidden">
            <div className="shrink-0 flex items-center justify-between px-4 py-3.5 sm:px-5 sm:py-4 border-b border-slate-100 dark:border-slate-800">
              <div>
                <h2 id="manage-child-title" className="text-sm font-bold text-slate-900 dark:text-white">
                  Manage Child Account
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {managingChild.fullName || managingChild.name || 'Student'}
                  {managingChild.username ? ` (@${managingChild.username})` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={closeManageChildModal}
                disabled={manageActionBusy}
                className="min-w-10 min-h-10 sm:min-w-8 sm:min-h-8 flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                aria-label="Close manage child dialog"
              >
                <X size={16} />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-5 space-y-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
              {manageActionError && (
                <div className="rounded-xl border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/30 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:text-red-300 flex items-start gap-2">
                  <AlertCircle size={14} className="shrink-0 mt-0.5" />
                  <span>{manageActionError}</span>
                </div>
              )}

              {manageMode === 'choose' && (
                <div className="space-y-3">
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    Choose whether to disconnect this child from your parent dashboard or permanently delete a parent-created child record.
                  </p>

                  {/* Option 1: Unlink */}
                  <button
                    type="button"
                    onClick={() => {
                      setManageMode('unlink');
                      setManageActionError('');
                    }}
                    className="w-full text-left rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 hover:border-amber-400/70 dark:hover:border-amber-500/60 p-4 transition-colors cursor-pointer"
                  >
                    <div className="flex items-start gap-3">
                      <div className="w-9 h-9 rounded-xl bg-amber-100 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
                        <Unlink size={16} />
                      </div>
                      <div className="space-y-1">
                        <p className="text-xs font-bold text-slate-900 dark:text-white">
                          Unlink Child from My Account
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                          Removes this child from your parent dashboard immediately without deleting their student account or academic records.
                        </p>
                      </div>
                    </div>
                  </button>

                  {/* Option 2: Delete */}
                  <button
                    type="button"
                    disabled={Boolean(managingChild.schoolId)}
                    onClick={() => {
                      setManageMode('delete');
                      setDeleteConfirmInput('');
                      setManageActionError('');
                    }}
                    className="w-full text-left rounded-2xl border border-red-200/80 dark:border-red-900/40 bg-red-50/40 dark:bg-red-950/20 hover:border-red-400 dark:hover:border-red-500/60 disabled:opacity-50 disabled:cursor-not-allowed p-4 transition-colors cursor-pointer"
                  >
                    <div className="flex items-start gap-3">
                      <div className="w-9 h-9 rounded-xl bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300 flex items-center justify-center shrink-0">
                        <Trash2 size={16} />
                      </div>
                      <div className="space-y-1">
                        <p className="text-xs font-bold text-red-700 dark:text-red-300">
                          Delete Child Record Permanently
                        </p>
                        <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                          {managingChild.schoolId
                            ? 'This student is managed by a partner school and cannot be deleted from a parent account. You may unlink them instead.'
                            : 'Permanently removes this parent-created child profile and revokes their portal login. Historical payment receipts remain archived for accounting.'}
                        </p>
                      </div>
                    </div>
                  </button>
                </div>
              )}

              {manageMode === 'unlink' && (
                <div className="space-y-4">
                  <div className="rounded-xl border border-amber-200 dark:border-amber-800/50 bg-amber-50 dark:bg-amber-950/30 p-3.5 text-xs text-amber-900 dark:text-amber-200 space-y-1">
                    <p className="font-bold">Confirm Unlink</p>
                    <p className="leading-relaxed">
                      <strong>{managingChild.fullName || managingChild.name}</strong> will be disconnected from your parent account right away. Their student profile, grades, and academy history will remain intact.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={manageActionBusy}
                      onClick={() => setManageMode('choose')}
                      className="flex-1 min-h-9 rounded-xl border border-slate-200 dark:border-slate-700 px-3 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      Back
                    </button>
                    <button
                      type="button"
                      disabled={manageActionBusy}
                      onClick={handleConfirmChildManagement}
                      className="flex-1 min-h-9 rounded-xl bg-amber-600 hover:bg-amber-700 px-3 text-xs font-bold text-white disabled:opacity-50 cursor-pointer"
                    >
                      {manageActionBusy ? 'Unlinking…' : 'Unlink Child'}
                    </button>
                  </div>
                </div>
              )}

              {manageMode === 'delete' && (
                <div className="space-y-4">
                  <div className="rounded-xl border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/30 p-3.5 text-xs text-red-900 dark:text-red-200 flex items-start gap-2.5">
                    <AlertTriangle size={16} className="shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
                    <div className="space-y-1">
                      <p className="font-bold">Permanent Deletion Warning</p>
                      <p className="leading-relaxed">
                        Deleting <strong>{managingChild.fullName || managingChild.name}</strong> permanently removes their student account and login access. This action cannot be undone.
                      </p>
                    </div>
                  </div>
                  <div>
                    <label
                      htmlFor="confirm-delete-child"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Type <span className="font-mono font-bold text-red-600 dark:text-red-400">DELETE</span> to confirm
                    </label>
                    <input
                      id="confirm-delete-child"
                      type="text"
                      value={deleteConfirmInput}
                      onChange={(e) => setDeleteConfirmInput(e.target.value)}
                      placeholder="DELETE"
                      disabled={manageActionBusy}
                      className="w-full min-h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-mono text-slate-900 dark:text-white"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={manageActionBusy}
                      onClick={() => setManageMode('choose')}
                      className="flex-1 min-h-9 rounded-xl border border-slate-200 dark:border-slate-700 px-3 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      Back
                    </button>
                    <button
                      type="button"
                      disabled={manageActionBusy || deleteConfirmInput.trim().toUpperCase() !== 'DELETE'}
                      onClick={handleConfirmChildManagement}
                      className="flex-1 min-h-9 rounded-xl bg-red-600 hover:bg-red-700 px-3 text-xs font-bold text-white disabled:opacity-50 cursor-pointer"
                    >
                      {manageActionBusy ? 'Deleting…' : 'Delete Permanently'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const InfoRow: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="flex items-start justify-between gap-2 border-b border-slate-200/70 dark:border-slate-800 pb-1.5 text-xs">
    <span className="text-slate-500 dark:text-slate-400">{label}</span>
    <span className="max-w-[65%] text-right font-semibold text-slate-800 dark:text-slate-200">
      {value}
    </span>
  </div>
);

const EmptyPanel: React.FC<{ text: string }> = ({ text }) => (
  <div className="rounded-lg border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/30 p-5 text-center">
    <p className="text-xs text-slate-500 dark:text-slate-400">{text}</p>
  </div>
);

const EmptyChartNote: React.FC<{ text: string }> = ({ text }) => (
  <div className="h-56 rounded-lg border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/30 flex flex-col items-center justify-center p-4 text-center">
    <BookOpen size={20} className="text-slate-400 mb-2" aria-hidden="true" />
    <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs">{text}</p>
  </div>
);

const EmptyChildrenState: React.FC<{ onAdd: () => void }> = ({ onAdd }) => (
  <div className="rounded-lg border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/30 p-8 text-center">
    <GraduationCap className="mx-auto text-slate-300 dark:text-slate-700" size={34} aria-hidden="true" />
    <h3 className="mt-3 text-xs font-bold text-slate-900 dark:text-white">No students linked yet</h3>
    <p className="mx-auto mt-1 max-w-sm text-[11px] leading-4 text-slate-500">
      A verified child record will appear here once admissions links it to this parent account.
    </p>
    <button
      type="button"
      onClick={onAdd}
      className="mt-4 inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-brand-red px-3.5 text-xs font-bold text-white hover:bg-red-800 cursor-pointer"
    >
      Request Child Enrollment <ArrowRight size={13} aria-hidden="true" />
    </button>
  </div>
);

const Field: React.FC<{ label: string; htmlFor: string; children: React.ReactNode }> = ({
  label,
  htmlFor,
  children,
}) => (
  <div>
    <label htmlFor={htmlFor} className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">
      {label}
    </label>
    {children}
  </div>
);

export default ParentDashboard;
