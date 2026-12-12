import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, Keyboard, Loader2, RefreshCw } from 'lucide-react';
import { collection, doc, getDoc, getDocs, limit, query, where } from 'firebase/firestore';
import { auth, db } from '../../lib/firebase';
import { useSubscriptionEntitlement } from '../../contexts/SubscriptionEntitlementContext';
import { getEffectiveAuth } from '../../utils/impersonation';
import SEO from '../../components/ui/SEO';
import EdClubLaunchBanner from '../../components/portal/EdClubLaunchBanner';
import TypingMastersAcademyCard from '../../components/portal/TypingMastersAcademyCard';
import { PortalLockdownView } from '../../components/portal/PortalLockdownView';

interface ResolvedStudentHeader {
  name: string;
  studentClass: string;
  schoolId: string;
  programName: string;
}

const StudentEdgeClub: React.FC = () => {
  const {
    entitlement,
    capabilities,
    basicHistoricalOnlyMode,
    loading: entitlementLoading,
    error: entitlementError,
    refreshEntitlement,
  } = useSubscriptionEntitlement();

  const [studentHeader, setStudentHeader] = useState<ResolvedStudentHeader>(() => ({
    name: sessionStorage.getItem('studentName') || sessionStorage.getItem('userName') || 'Student',
    studentClass: sessionStorage.getItem('studentClass') || '',
    schoolId: sessionStorage.getItem('studentSchoolId') || sessionStorage.getItem('schoolId') || '',
    programName: sessionStorage.getItem('studentPlan') || 'Digital Literacy',
  }));
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    let active = true;
    const hydrateStudentMeta = async () => {
      try {
        const effective = getEffectiveAuth();
        const uid =
          (effective.isMasquerading
            ? effective.effectiveUid
            : auth.currentUser?.uid || sessionStorage.getItem('userId')) || '';
        const docId =
          (effective.isMasquerading
            ? effective.effectiveStudentDocId
            : sessionStorage.getItem('studentDocId') || sessionStorage.getItem('studentId')) ||
          uid;

        let studentData: Record<string, any> | null = null;
        if (docId) {
          const [stdSnap, indSnap] = await Promise.all([
            getDoc(doc(db, 'students', docId)).catch(() => null),
            getDoc(doc(db, 'individualStudents', docId)).catch(() => null),
          ]);
          if (stdSnap?.exists() || indSnap?.exists()) {
            studentData = {
              ...(indSnap?.exists() ? indSnap.data() : {}),
              ...(stdSnap?.exists() ? stdSnap.data() : {}),
            };
          }
        }

        if (!studentData && uid && (!effective.isMasquerading || uid !== auth.currentUser?.uid)) {
          const [stdFb, indFb, stdUid, indUid] = await Promise.all([
            getDocs(query(collection(db, 'students'), where('firebaseUid', '==', uid), limit(1))).catch(() => null),
            getDocs(query(collection(db, 'individualStudents'), where('firebaseUid', '==', uid), limit(1))).catch(() => null),
            getDocs(query(collection(db, 'students'), where('userId', '==', uid), limit(1))).catch(() => null),
            getDocs(query(collection(db, 'individualStudents'), where('userId', '==', uid), limit(1))).catch(() => null),
          ]);
          const matchedStd = stdFb?.docs?.[0] || stdUid?.docs?.[0] || null;
          const matchedInd = indFb?.docs?.[0] || indUid?.docs?.[0] || null;
          if (matchedStd || matchedInd) {
            studentData = {
              ...(matchedInd ? matchedInd.data() : {}),
              ...(matchedStd ? matchedStd.data() : {}),
            };
          }
        }

        if (!active || !studentData) return;

        setStudentHeader((prev) => ({
          name: String(studentData?.fullName || studentData?.name || prev.name || 'Student').trim(),
          studentClass: String(studentData?.class || studentData?.grade || prev.studentClass || '').trim(),
          schoolId: String(studentData?.schoolId || entitlement?.schoolId || prev.schoolId || '').trim(),
          programName: String(
            studentData?.programName ||
              studentData?.programTitle ||
              studentData?.plan ||
              studentData?.track ||
              prev.programName ||
              'Digital Literacy'
          ).trim(),
        }));
      } catch {
        // Non-fatal UI enrichment
      }
    };
    void hydrateStudentMeta();
    return () => {
      active = false;
    };
  }, [entitlement?.schoolId]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshEntitlement();
    } finally {
      setRefreshing(false);
    }
  };

  if (entitlement?.isLocked) {
    return (
      <PortalLockdownView
        entitlement={entitlement}
        restrictedFeatureName="Ed Club Typing Workspace"
        showHeroBanner
      />
    );
  }

  if (entitlementLoading && !entitlement) {
    return (
      <div className="max-w-5xl mx-auto py-12 flex flex-col items-center justify-center gap-3 text-xs font-semibold text-slate-500 dark:text-slate-400">
        <Loader2 className="animate-spin text-[#B91C1C]" size={22} aria-hidden="true" />
        <span>Verifying Ed Club workspace access…</span>
      </div>
    );
  }

  if (entitlementError && !entitlement) {
    return (
      <div className="max-w-3xl mx-auto py-8">
        <SEO title="Ed Club Workspace" description="Ed Club typing & keyboarding workspace." noindex />
        <section className="rounded-2xl border border-red-200 dark:border-red-900/50 bg-white dark:bg-[#0F172A] p-6 space-y-4">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-xl bg-red-50 dark:bg-[#1E293B] text-[#B91C1C] dark:text-[#F87171] flex items-center justify-center shrink-0">
              <AlertTriangle size={20} aria-hidden="true" />
            </div>
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-[#B91C1C] dark:text-[#F87171]">
                Verification Temporarily Unavailable
              </p>
              <h1 className="mt-1 text-lg font-bold text-[#0F172A] dark:text-white">
                We could not verify your Ed Club access right now
              </h1>
              <p className="mt-1 text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {entitlementError}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void handleRefresh()}
              disabled={refreshing}
              className="inline-flex items-center gap-2 rounded-xl bg-[#B91C1C] hover:bg-red-700 px-4 py-2.5 text-xs font-bold text-white cursor-pointer disabled:opacity-60"
            >
              <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} aria-hidden="true" />
              <span>{refreshing ? 'Retrying…' : 'Retry Verification'}</span>
            </button>
            <Link
              to="/portal/student"
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2.5 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <ArrowLeft size={14} aria-hidden="true" />
              <span>Back to Dashboard</span>
            </Link>
          </div>
        </section>
      </div>
    );
  }

  const hasEvaluatedCaps = Boolean(
    capabilities && (capabilities.hasActiveProgrammes || capabilities.hasOnlyExpiredProgrammes)
  );
  const showTypingWorkspace =
    !basicHistoricalOnlyMode && (!hasEvaluatedCaps || Boolean(capabilities?.hasEdclub));

  return (
    <div className="max-w-5xl mx-auto py-4 sm:py-6 space-y-6">
      <SEO
        title="Ed Club Typing Workspace"
        description="Keyboarding drills, speed targets, and Ed Club portal launcher."
        noindex
      />

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#0F172A] border border-slate-800 text-white flex items-center justify-center shrink-0">
            <Keyboard size={20} aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-lg sm:text-xl font-bold text-[#0F172A] dark:text-white tracking-tight">
              Ed Club Typing &amp; Keyboarding
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Launch your typing portal and complete drills assigned to your programme.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleRefresh()}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw size={13} className={refreshing ? 'animate-spin' : ''} aria-hidden="true" />
            <span>{refreshing ? 'Refreshing…' : 'Refresh Access'}</span>
          </button>
          <Link
            to="/portal/student"
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#1E293B] hover:bg-[#0F172A] px-3.5 py-2 text-xs font-bold text-white"
          >
            <ArrowLeft size={13} aria-hidden="true" />
            <span>Dashboard</span>
          </Link>
        </div>
      </div>

      <EdClubLaunchBanner
        studentName={studentHeader.name}
        studentClass={studentHeader.studentClass}
        schoolId={studentHeader.schoolId}
        hideWhenNotEntitled={false}
      />

      {showTypingWorkspace && (
        <TypingMastersAcademyCard
          studentName={studentHeader.name}
          studentClass={studentHeader.studentClass}
          schoolId={studentHeader.schoolId}
          enrolledProgramName={studentHeader.programName}
        />
      )}
    </div>
  );
};

export default StudentEdgeClub;
