import React, { useCallback, useEffect, useState } from 'react';
import { fetchCachedPublicSetting } from '../../lib/publicSettingsClient';
import {
  AlertTriangle,
  ArrowUpRight,
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  ClipboardList,
  Copy,
  ExternalLink,
  Keyboard,
  Loader2,
  Lock,
  RefreshCw,
} from 'lucide-react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  where,
} from 'firebase/firestore';
import { auth, db } from '../../lib/firebase';
import { useSubscriptionEntitlement } from '../../contexts/SubscriptionEntitlementContext';
import { getEffectiveAuth } from '../../utils/impersonation';
import {
  DEFAULT_EDCLUB_PORTAL_URL,
  evaluateEdClubAccess,
  type EdClubAccessDecision,
} from '../../../api/_lib/subscription-core';

interface DynamicEdclubAssignment {
  id: string;
  title: string;
  module?: string;
  instructions?: string;
  dueDate?: string;
  status: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'SUBMITTED' | 'PUBLISHED';
  targetWpm?: number;
  accuracy?: string;
  wpm?: number | string;
  drillUrl?: string;
  tutorName?: string;
  createdAt?: string;
}

interface TypingMastersAcademyCardProps {
  studentName?: string;
  studentClass?: string;
  schoolId?: string;
  isAllowed?: boolean;
  enrolledProgramName?: string;
  onOpenEdClub?: () => void;
}

const DEFAULT_DECISION: EdClubAccessDecision = {
  allowed: false,
  programmeEntitled: false,
  integrationConfigured: false,
  status: 'NOT_INCLUDED_IN_PROGRAMME',
  reasonCode: 'PENDING_VERIFICATION',
  message: 'Verifying Ed Club access for your account.',
  portalUrl: DEFAULT_EDCLUB_PORTAL_URL,
  bannerUrl: '',
  title: 'Keyboarding & Speed Typing Hub',
  subtitle: 'Touch Typing Foundations • Home Row, Punctuation & Speed Drills',
};

export const TypingMastersAcademyCard: React.FC<TypingMastersAcademyCardProps> = ({
  studentName = 'Student',
  studentClass,
  schoolId,
  isAllowed,
  enrolledProgramName = 'Digital Literacy',
  onOpenEdClub,
}) => {
  const {
    entitlement,
    loading: entitlementLoading,
    error: entitlementError,
    refreshEntitlement,
  } = useSubscriptionEntitlement();

  const [decision, setDecision] = useState<EdClubAccessDecision>(DEFAULT_DECISION);
  const [resolvingConfig, setResolvingConfig] = useState(true);
  const [resolvedStudentName, setResolvedStudentName] = useState(studentName);
  const [resolvedStudentClass, setResolvedStudentClass] = useState(studentClass || '');
  const [copied, setCopied] = useState(false);
  const [dynamicAssignments, setDynamicAssignments] = useState<DynamicEdclubAssignment[]>([]);
  const [loadingAssignments, setLoadingAssignments] = useState(true);
  const [retrying, setRetrying] = useState(false);

  const loadWorkspaceData = useCallback(async () => {
    setResolvingConfig(true);
    setLoadingAssignments(true);

    try {
      const effectiveAuth = getEffectiveAuth();
      const uid =
        (effectiveAuth.isMasquerading
          ? effectiveAuth.effectiveUid
          : auth.currentUser?.uid || sessionStorage.getItem('userId')) || '';
      const rawStudentDocId =
        (effectiveAuth.isMasquerading
          ? effectiveAuth.effectiveStudentDocId
          : sessionStorage.getItem('studentDocId') || sessionStorage.getItem('studentId')) ||
        uid;

      let resolvedStudentDocId = rawStudentDocId;
      let studentDoc: Record<string, any> | null = null;
      let userDoc: Record<string, any> | null = null;

      const [studentSnap, individualSnap, userSnap] = await Promise.all([
        rawStudentDocId
          ? getDoc(doc(db, 'students', rawStudentDocId)).catch(() => null)
          : Promise.resolve(null),
        rawStudentDocId
          ? getDoc(doc(db, 'individualStudents', rawStudentDocId)).catch(() => null)
          : Promise.resolve(null),
        uid && (!effectiveAuth.isMasquerading || uid !== auth.currentUser?.uid)
          ? getDoc(doc(db, 'users', uid)).catch(() => null)
          : Promise.resolve(null),
      ]);

      if (studentSnap?.exists() || individualSnap?.exists()) {
        resolvedStudentDocId = studentSnap?.exists() ? studentSnap.id : individualSnap!.id;
        studentDoc = {
          ...(individualSnap?.exists() ? individualSnap.data() : {}),
          ...(studentSnap?.exists() ? studentSnap.data() : {}),
        };
      } else if (uid && (!effectiveAuth.isMasquerading || uid !== auth.currentUser?.uid)) {
        const [stdFb, indFb, stdUid, indUid] = await Promise.all([
          getDocs(query(collection(db, 'students'), where('firebaseUid', '==', uid), limit(1))).catch(() => null),
          getDocs(query(collection(db, 'individualStudents'), where('firebaseUid', '==', uid), limit(1))).catch(() => null),
          getDocs(query(collection(db, 'students'), where('userId', '==', uid), limit(1))).catch(() => null),
          getDocs(query(collection(db, 'individualStudents'), where('userId', '==', uid), limit(1))).catch(() => null),
        ]);
        const matchedStd = stdFb?.docs?.[0] || stdUid?.docs?.[0] || null;
        const matchedInd = indFb?.docs?.[0] || indUid?.docs?.[0] || null;
        if (matchedStd || matchedInd) {
          resolvedStudentDocId = matchedStd?.id || matchedInd?.id || resolvedStudentDocId;
          studentDoc = {
            ...(matchedInd ? matchedInd.data() : {}),
            ...(matchedStd ? matchedStd.data() : {}),
          };
        }
      }

      if (userSnap?.exists()) {
        userDoc = userSnap.data() as Record<string, any>;
      }

      const nameFromDoc = String(
        studentDoc?.fullName ||
          studentDoc?.name ||
          userDoc?.fullName ||
          userDoc?.name ||
          studentName ||
          'Student'
      ).trim();
      const classFromDoc = String(
        studentDoc?.class || studentDoc?.grade || studentClass || ''
      ).trim();
      setResolvedStudentName(nameFromDoc || 'Student');
      setResolvedStudentClass(classFromDoc);

      const effectiveSchoolId = String(
        schoolId ||
          entitlement?.schoolId ||
          studentDoc?.schoolId ||
          userDoc?.schoolId ||
          (!effectiveAuth.isMasquerading
            ? sessionStorage.getItem('studentSchoolId') || sessionStorage.getItem('schoolId')
            : '') ||
          ''
      ).trim();

      let programConfig: Record<string, any> | null = null;
      if (effectiveSchoolId && effectiveSchoolId.toLowerCase() !== 'private') {
        const schoolSnap = await getDoc(doc(db, 'schools', effectiveSchoolId)).catch(() => null);
        if (schoolSnap?.exists()) {
          const schoolData = schoolSnap.data() as Record<string, any>;
          const programs = Array.isArray(schoolData.programs) ? schoolData.programs : [];
          const assignedProgramId = studentDoc?.programId || studentDoc?.assignedProgramId;
          const assignedNames = [
            studentDoc?.programName,
            studentDoc?.programTitle,
            studentDoc?.plan,
            studentDoc?.track,
            enrolledProgramName,
          ]
            .filter(Boolean)
            .map((v) => String(v).trim().toLowerCase());
          programConfig =
            programs.find((item: any) => assignedProgramId && item?.id === assignedProgramId) ||
            programs.find((item: any) => {
              const name = String(item?.name || item?.title || '').trim().toLowerCase();
              return name && assignedNames.some((val) => name === val || name.includes(val) || val.includes(name));
            }) ||
            null;
        }
      }

      const settingsKeys =
        effectiveSchoolId && effectiveSchoolId.toLowerCase() !== 'private'
          ? [`edclub_${effectiveSchoolId}`, 'edclub']
          : ['edclub'];
      let edclubSettings: Record<string, any> | null = null;
      for (const key of settingsKeys) {
        const data = await fetchCachedPublicSetting(key).catch(() => null);
        if (data) {
          edclubSettings = data;
          break;
        }
      }

      const hasEvaluatedCaps = Boolean(
        entitlement?.effectiveCapabilities &&
          (entitlement.effectiveCapabilities.hasActiveProgrammes ||
            entitlement.effectiveCapabilities.hasOnlyExpiredProgrammes)
      );

      let evaluated = evaluateEdClubAccess({
        entitlement,
        studentDoc,
        userDoc:
          !hasEvaluatedCaps && isAllowed === true
            ? { ...(userDoc || {}), edClubEnabled: true }
            : userDoc,
        edclubSettings,
        programConfig,
      });

      if (!hasEvaluatedCaps && isAllowed === false) {
        evaluated = {
          ...evaluated,
          allowed: false,
          programmeEntitled: false,
          status: 'NOT_INCLUDED_IN_PROGRAMME',
        };
      }

      setDecision(evaluated);
      setResolvingConfig(false);

      if (!evaluated.allowed) {
        setDynamicAssignments([]);
        setLoadingAssignments(false);
        return;
      }

      const cachedClass = classFromDoc.toLowerCase();
      const targetPortalUrl = evaluated.portalUrl || DEFAULT_EDCLUB_PORTAL_URL;
      const assignmentsList: DynamicEdclubAssignment[] = [];
      const seenIds = new Set<string>();

      const fetchQueries: Array<Promise<any>> = [
        getDocs(query(collection(db, 'assignments'), where('type', '==', 'edclub'), limit(40))).catch(
          () => ({ docs: [] })
        ),
        getDocs(query(collection(db, 'academicAssignments'), where('type', '==', 'edclub'), limit(40))).catch(
          () => ({ docs: [] })
        ),
        getDocs(query(collection(db, 'assignments'), where('category', '==', 'edclub'), limit(40))).catch(
          () => ({ docs: [] })
        ),
        getDocs(
          query(collection(db, 'schoolResources'), where('docType', '==', 'Practical Worksheet'), limit(40))
        ).catch(() => ({ docs: [] })),
      ];

      if (resolvedStudentDocId) {
        fetchQueries.push(
          getDocs(
            query(collection(db, 'assignments'), where('studentId', '==', resolvedStudentDocId), limit(40))
          ).catch(() => ({ docs: [] }))
        );
      }
      if (uid && uid !== resolvedStudentDocId) {
        fetchQueries.push(
          getDocs(query(collection(db, 'assignments'), where('studentId', '==', uid), limit(40))).catch(
            () => ({ docs: [] })
          )
        );
      }

      const results = await Promise.all(fetchQueries);

      results.forEach((snap: any) => {
        if (!snap?.docs) return;
        snap.docs.forEach((d: any) => {
          if (seenIds.has(d.id)) return;
          const data = d.data() || {};

          const isEdclub =
            data.type === 'edclub' ||
            data.category === 'edclub' ||
            data.isEdclub === true ||
            String(data.title || '').toLowerCase().includes('typing') ||
            String(data.title || '').toLowerCase().includes('edclub') ||
            String(data.subject || '').toLowerCase().includes('typing');

          if (!isEdclub) return;

          let matches = false;
          if (data.studentId && (data.studentId === resolvedStudentDocId || data.studentId === uid)) {
            matches = true;
          } else if (data.schoolId && effectiveSchoolId && data.schoolId === effectiveSchoolId) {
            if (cachedClass && Array.isArray(data.assignedClasses) && data.assignedClasses.length > 0) {
              matches = data.assignedClasses.some((c: string) => {
                const lc = String(c).toLowerCase().trim();
                return (
                  lc === 'all classes' ||
                  lc === 'all' ||
                  lc === cachedClass ||
                  cachedClass.includes(lc) ||
                  lc.includes(cachedClass)
                );
              });
            } else {
              matches = true;
            }
          } else if (!data.studentId && !data.schoolId) {
            matches = true;
          }

          if (matches) {
            seenIds.add(d.id);
            const rawDueDate = data.dueDate ? new Date(data.dueDate) : null;
            assignmentsList.push({
              id: d.id,
              title: data.title || 'Speed Typing Practical Drill',
              module:
                data.module ||
                data.lessonNumber ||
                (data.targetWpm ? `Target: ${data.targetWpm} WPM` : 'EdClub Module'),
              instructions:
                data.instructions ||
                data.description ||
                'Complete this typing drill on your EdClub account.',
              dueDate:
                rawDueDate && !Number.isNaN(rawDueDate.getTime())
                  ? rawDueDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
                  : undefined,
              status: (data.status as DynamicEdclubAssignment['status']) || 'PUBLISHED',
              targetWpm: data.targetWpm,
              accuracy: data.accuracy || (data.targetAccuracy ? `${data.targetAccuracy}%` : undefined),
              wpm: data.wpm,
              drillUrl: data.drillUrl || data.url || data.resourceUrl || targetPortalUrl,
              tutorName: data.tutorName || data.assignedBy,
              createdAt: data.createdAt,
            });
          }
        });
      });

      setDynamicAssignments(assignmentsList);
    } catch (err) {
      console.warn('Failed to load EdClub workspace data:', err);
    } finally {
      setResolvingConfig(false);
      setLoadingAssignments(false);
    }
  }, [enrolledProgramName, entitlement, isAllowed, schoolId, studentClass, studentName]);

  useEffect(() => {
    void loadWorkspaceData();
  }, [loadWorkspaceData]);

  const handleRetry = async () => {
    setRetrying(true);
    try {
      await refreshEntitlement();
      await loadWorkspaceData();
    } finally {
      setRetrying(false);
    }
  };

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(decision.portalUrl || DEFAULT_EDCLUB_PORTAL_URL);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (e) {
      console.warn('Copy failed', e);
    }
  };

  if (entitlementLoading || resolvingConfig) {
    return (
      <section className="rounded-2xl border border-slate-800 bg-[#0F172A] text-white p-6 flex items-center gap-3">
        <Loader2 size={18} className="animate-spin text-[#B91C1C]" aria-hidden="true" />
        <span className="text-xs sm:text-sm font-medium text-slate-300">
          Loading Ed Club Typing workspace…
        </span>
      </section>
    );
  }

  if (entitlementError && !entitlement) {
    return (
      <section className="rounded-2xl border border-red-900/50 bg-[#0F172A] text-white p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#1E293B] border border-slate-700 text-[#F87171] flex items-center justify-center shrink-0">
            <AlertTriangle size={18} aria-hidden="true" />
          </div>
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#F87171]">
              Verification Temporarily Unavailable
            </p>
            <h3 className="text-sm sm:text-base font-bold text-white mt-0.5">
              Unable to verify Ed Club eligibility
            </h3>
            <p className="text-xs text-slate-300 mt-1 leading-relaxed">{entitlementError}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void handleRetry()}
          disabled={retrying}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#B91C1C] hover:bg-red-700 text-white text-xs font-bold transition-colors shrink-0 cursor-pointer disabled:opacity-60"
        >
          <RefreshCw size={13} className={retrying ? 'animate-spin' : ''} aria-hidden="true" />
          <span>{retrying ? 'Retrying…' : 'Retry Verification'}</span>
        </button>
      </section>
    );
  }

  if (!decision.allowed) {
    const isConfigIssue =
      decision.status === 'INTEGRATION_DISABLED' || decision.status === 'MISSING_LAUNCH_CONFIG';

    return (
      <section className="relative overflow-hidden rounded-2xl bg-slate-900 dark:bg-slate-950 text-slate-300 border border-slate-800 shadow-sm p-4 sm:p-6 space-y-3">
        <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-slate-800 border border-slate-700 text-[#F87171] flex items-center justify-center shrink-0">
              {isConfigIssue ? (
                <AlertTriangle size={18} aria-hidden="true" />
              ) : (
                <Lock size={18} aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#F87171] inline-flex items-center gap-1">
                {isConfigIssue ? 'Integration Configuration Pending' : 'Locked Feature'}
              </span>
              <h3 className="text-sm sm:text-base font-bold text-white mt-0.5 truncate">
                {decision.title}
              </h3>
              <p className="text-xs text-slate-400 mt-0.5 truncate">
                Enrolled Track: <strong className="text-slate-200 font-semibold">{enrolledProgramName}</strong>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleRetry()}
            disabled={retrying}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold border border-slate-700 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw size={12} className={retrying ? 'animate-spin' : ''} aria-hidden="true" />
            <span>{retrying ? 'Checking…' : 'Refresh Status'}</span>
          </button>
        </div>

        <div className="relative z-10 p-3 rounded-xl bg-slate-950/80 border border-slate-800/80 text-xs text-slate-300 flex items-start gap-2">
          <Lock size={14} className="text-[#F87171] shrink-0 mt-0.5" aria-hidden="true" />
          <p className="leading-relaxed">{decision.message}</p>
        </div>
      </section>
    );
  }

  const portalHref = decision.portalUrl || DEFAULT_EDCLUB_PORTAL_URL;

  return (
    <section className="relative overflow-hidden rounded-2xl bg-[#0F172A] text-white border border-slate-800 shadow-sm p-4 sm:p-6 lg:p-7 space-y-5">
      {decision.bannerUrl ? (
        <>
          <img
            src={decision.bannerUrl}
            alt="EdClub Banner"
            className="absolute inset-0 w-full h-full object-cover object-center opacity-40 pointer-events-none"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-[#0F172A] via-[#0F172A]/90 to-[#1E293B]/80 pointer-events-none" />
        </>
      ) : (
        <div className="absolute inset-0 bg-gradient-to-br from-[#0F172A] via-[#1E293B] to-[#0F172A] pointer-events-none" />
      )}

      <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-800 pb-5">
        <div className="flex items-start sm:items-center gap-3.5">
          <div className="w-12 h-12 rounded-xl bg-[#1E293B] border border-slate-700 flex items-center justify-center text-white shadow-sm shrink-0">
            <Keyboard size={24} className="text-white" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h3 className="text-base sm:text-xl font-bold text-white tracking-tight leading-snug">
              {decision.title}
            </h3>
            <p className="text-xs text-slate-300 font-medium mt-0.5 leading-normal">
              {decision.subtitle}
            </p>
            <p className="text-[11px] text-slate-300 mt-1 font-semibold flex flex-wrap items-center gap-2">
              <span className="truncate max-w-[220px]">
                Learner: <strong className="text-white">{resolvedStudentName}</strong>
              </span>
              {resolvedStudentClass && (
                <span>
                  · Class: <strong className="text-white">{resolvedStudentClass}</strong>
                </span>
              )}
              {enrolledProgramName && (
                <span className="text-[#F87171] font-bold">· {enrolledProgramName}</span>
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1 md:pt-0">
          <div className="flex items-center justify-between gap-1.5 px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-white font-mono text-[11px] font-bold">
            <span className="truncate max-w-[180px] sm:max-w-[210px] text-slate-200">
              {portalHref.replace(/^https?:\/\//i, '')}
            </span>
            <button
              type="button"
              onClick={handleCopyLink}
              title="Copy EdClub Portal Link"
              aria-label="Copy EdClub Portal Link"
              className="p-1 hover:text-white transition-colors cursor-pointer text-slate-300"
            >
              {copied ? <Check size={13} className="text-white" aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
            </button>
          </div>

          {onOpenEdClub ? (
            <button
              type="button"
              onClick={onOpenEdClub}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#B91C1C] hover:bg-red-700 active:bg-red-800 text-white text-xs sm:text-sm font-bold transition-all shadow-sm cursor-pointer shrink-0"
            >
              <ExternalLink size={14} className="text-white" aria-hidden="true" />
              <span className="text-white">Launch EdClub</span>
              <ArrowUpRight size={13} className="opacity-90 text-white" aria-hidden="true" />
            </button>
          ) : (
            <a
              href={portalHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#B91C1C] hover:bg-red-700 active:bg-red-800 text-white text-xs sm:text-sm font-bold transition-all shadow-sm shrink-0"
            >
              <ExternalLink size={14} className="text-white" aria-hidden="true" />
              <span className="text-white">Launch EdClub</span>
              <ArrowUpRight size={13} className="opacity-90 text-white" aria-hidden="true" />
            </a>
          )}
        </div>
      </div>

      <div className="relative z-10 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-white">
            <ClipboardList size={14} className="text-[#B91C1C]" aria-hidden="true" />
            <span className="text-white tabular-nums">
              EdClub Assigned Tasks ({dynamicAssignments.length})
            </span>
          </div>
          <span className="text-[11px] font-semibold text-slate-300">
            Assigned by Tutor &amp; Academy
          </span>
        </div>

        {loadingAssignments ? (
          <div className="p-6 text-center text-xs text-white rounded-xl bg-slate-900/90 border border-slate-800 flex items-center justify-center gap-2">
            <Loader2 size={16} className="animate-spin text-[#B91C1C]" aria-hidden="true" />
            <span className="text-white font-medium">Checking active EdClub assignments...</span>
          </div>
        ) : dynamicAssignments.length === 0 ? (
          <div className="p-5 text-center rounded-xl bg-slate-900/90 border border-dashed border-slate-700 space-y-2">
            <Keyboard size={24} className="mx-auto text-slate-400" aria-hidden="true" />
            <p className="text-xs font-bold text-white">No pending EdClub typing tasks</p>
            <p className="text-[11px] text-slate-300 max-w-md mx-auto leading-relaxed">
              When your assigned tutor or administrator issues an EdClub typing drill, it will appear here in real time. You can launch EdClub anytime to practice your speed drills.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {dynamicAssignments.map((item) => {
              const targetHref = item.drillUrl || portalHref;
              return (
                <div
                  key={item.id}
                  className="p-3.5 rounded-xl bg-slate-900/95 border border-slate-800 hover:border-slate-600 transition-all flex flex-col justify-between gap-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <div
                        className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                          item.status === 'COMPLETED'
                            ? 'bg-[#B91C1C]/20 text-[#F87171] border border-[#B91C1C]/30'
                            : 'bg-[#1E293B] text-slate-200 border border-slate-700'
                        }`}
                      >
                        {item.status === 'COMPLETED' ? (
                          <CheckCircle2 size={16} aria-hidden="true" />
                        ) : (
                          <BookOpen size={16} aria-hidden="true" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <h4 className="text-xs sm:text-sm font-bold text-white truncate">
                          {item.title}
                        </h4>
                        {item.instructions && (
                          <p className="text-[11px] text-slate-300 line-clamp-2 mt-0.5">
                            {item.instructions}
                          </p>
                        )}
                        <div className="flex flex-wrap items-center gap-2 mt-1.5 text-[10px] text-slate-300 font-semibold">
                          {item.module && <span className="text-slate-200">{item.module}</span>}
                          {item.dueDate && (
                            <span className="flex items-center gap-1 text-slate-300 font-medium">
                              <Calendar size={10} className="text-[#F87171]" aria-hidden="true" /> Due:{' '}
                              {item.dueDate}
                            </span>
                          )}
                          {item.tutorName && (
                            <span className="text-slate-400">· By: {item.tutorName}</span>
                          )}
                        </div>
                      </div>
                    </div>

                    {item.targetWpm && (
                      <div className="text-right shrink-0">
                        <div className="text-xs font-bold font-mono text-[#F87171] tabular-nums">
                          {item.targetWpm} WPM
                        </div>
                        <div className="text-[9px] uppercase font-bold text-slate-400">Target</div>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-end pt-1 border-t border-slate-800">
                    <a
                      href={targetHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-1.5 rounded-lg bg-[#B91C1C] hover:bg-red-700 text-white text-xs font-bold transition-colors inline-flex items-center gap-1"
                    >
                      <span>Open Drill</span>
                      <ArrowUpRight size={12} aria-hidden="true" />
                    </a>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
};

export default TypingMastersAcademyCard;
