import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  ExternalLink,
  Keyboard,
  Loader2,
  Lock,
  RefreshCw,
} from 'lucide-react';
import { collection, doc, getDoc, getDocs, limit, query, where } from 'firebase/firestore';
import { auth, db } from '../../lib/firebase';
import { fetchCachedPublicSetting } from '../../lib/publicSettingsClient';
import { useSubscriptionEntitlement } from '../../contexts/SubscriptionEntitlementContext';
import { getEffectiveAuth } from '../../utils/impersonation';
import {
  DEFAULT_EDCLUB_PORTAL_URL,
  evaluateEdClubAccess,
  type EdClubAccessDecision,
} from '../../../api/_lib/subscription-core';

interface Props {
  studentName?: string;
  studentClass?: string;
  schoolId?: string;
  enabled?: boolean;
  hideWhenNotEntitled?: boolean;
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
  title: 'Typing Masters Academy',
  subtitle: 'In collaboration with Edclub • Keyboarding & Speed Typing Club',
};

const EdClubLaunchBanner: React.FC<Props> = ({
  studentName = 'Student',
  studentClass = '',
  schoolId = '',
  enabled,
  hideWhenNotEntitled = false,
}) => {
  const {
    entitlement,
    loading: entitlementLoading,
    error: entitlementError,
    refreshEntitlement,
  } = useSubscriptionEntitlement();

  const [resolving, setResolving] = useState(true);
  const [resolvedStudentName, setResolvedStudentName] = useState(studentName);
  const [resolvedStudentClass, setResolvedStudentClass] = useState(studentClass);
  const [decision, setDecision] = useState<EdClubAccessDecision>(DEFAULT_DECISION);
  const [retrying, setRetrying] = useState(false);

  const loadConfig = useCallback(async () => {
    setResolving(true);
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
        studentDoc?.fullName || studentDoc?.name || userDoc?.fullName || userDoc?.name || studentName || 'Student'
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
          (!effectiveAuth.isMasquerading ? sessionStorage.getItem('studentSchoolId') || sessionStorage.getItem('schoolId') : '') ||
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

      const evaluated = evaluateEdClubAccess({
        entitlement,
        studentDoc,
        userDoc:
          enabled === true && !entitlement
            ? { ...(userDoc || {}), edClubEnabled: true }
            : userDoc,
        edclubSettings,
        programConfig,
      });

      setDecision(evaluated);
    } catch (err) {
      console.warn('Ed Club config lookup failed:', err);
      setDecision(
        evaluateEdClubAccess({
          entitlement,
          userDoc: enabled === true && !entitlement ? { edClubEnabled: true } : null,
        })
      );
    } finally {
      setResolving(false);
    }
  }, [enabled, entitlement, schoolId, studentClass, studentName]);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const handleRetry = async () => {
    setRetrying(true);
    try {
      await refreshEntitlement();
      await loadConfig();
    } finally {
      setRetrying(false);
    }
  };

  if (entitlementLoading || resolving) {
    return (
      <div className="rounded-2xl border border-slate-800 bg-[#0F172A] p-5 text-xs text-slate-300 flex items-center gap-2.5">
        <Loader2 className="animate-spin text-[#B91C1C]" size={16} aria-hidden="true" />
        <span>Verifying Ed Club access…</span>
      </div>
    );
  }

  if (entitlementError && !entitlement) {
    return (
      <section className="rounded-2xl border border-red-900/50 bg-[#0F172A] text-white p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-xl bg-[#1E293B] border border-slate-700 text-[#F87171] flex items-center justify-center shrink-0">
            <AlertTriangle size={20} aria-hidden="true" />
          </div>
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-[#F87171]">
              Verification Temporarily Unavailable
            </p>
            <h2 className="mt-1 text-base font-bold text-white">
              Could not verify your Ed Club entitlement right now
            </h2>
            <p className="mt-1 text-xs text-slate-300 leading-relaxed">{entitlementError}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void handleRetry()}
          disabled={retrying}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#B91C1C] hover:bg-red-700 px-4 py-2.5 text-xs font-bold text-white transition-colors shrink-0 cursor-pointer disabled:opacity-60"
        >
          <RefreshCw size={14} className={retrying ? 'animate-spin' : ''} aria-hidden="true" />
          <span>{retrying ? 'Retrying…' : 'Retry Verification'}</span>
        </button>
      </section>
    );
  }

  if (!decision.allowed) {
    if (hideWhenNotEntitled && !decision.programmeEntitled) {
      return null;
    }

    const isConfigNotice =
      decision.status === 'INTEGRATION_DISABLED' || decision.status === 'MISSING_LAUNCH_CONFIG';

    return (
      <section className="rounded-2xl border border-slate-800 bg-[#0F172A] text-white p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="w-11 h-11 shrink-0 rounded-xl bg-[#1E293B] border border-slate-700 text-[#F87171] flex items-center justify-center">
              {isConfigNotice ? (
                <AlertTriangle size={20} aria-hidden="true" />
              ) : (
                <Lock size={20} aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0">
              <p className="text-[11px] uppercase tracking-wider font-bold text-[#F87171]">
                {isConfigNotice ? 'Ed Club Setup Pending' : 'Ed Club Access Restricted'}
              </p>
              <h2 className="mt-1 text-base sm:text-lg font-bold text-white">{decision.title}</h2>
              <p className="mt-1 text-xs sm:text-sm text-slate-300 leading-relaxed">
                {decision.message}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleRetry()}
              disabled={retrying}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#1E293B] hover:bg-slate-700 border border-slate-700 px-3.5 py-2.5 text-xs font-bold text-white transition-colors cursor-pointer disabled:opacity-60"
            >
              <RefreshCw size={13} className={retrying ? 'animate-spin' : ''} aria-hidden="true" />
              <span>Refresh Access</span>
            </button>
            <Link
              to="/portal/student/courses"
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#B91C1C] hover:bg-red-700 px-4 py-2.5 text-xs font-bold text-white transition-colors"
            >
              <span>Learning &amp; Tracks</span>
              <ArrowRight size={13} aria-hidden="true" />
            </Link>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="relative overflow-hidden rounded-2xl border border-slate-800 bg-[#0F172A] text-white shadow-sm p-5 sm:p-6">
      {decision.bannerUrl && (
        <img
          src={decision.bannerUrl}
          alt="Ed Club"
          className="absolute inset-0 h-full w-full object-cover opacity-35 pointer-events-none"
        />
      )}
      <div className="absolute inset-0 bg-gradient-to-r from-[#0F172A] via-[#0F172A]/90 to-[#1E293B]/85 pointer-events-none" />
      <div className="relative z-10 flex flex-col md:flex-row md:items-center md:justify-between gap-5">
        <div className="flex items-start gap-3.5 min-w-0">
          <div className="w-12 h-12 shrink-0 rounded-xl bg-[#1E293B] border border-slate-700 text-white flex items-center justify-center">
            <Keyboard size={23} aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] uppercase tracking-widest font-bold text-[#F87171]">Ed Club</p>
            <h2 className="mt-1 text-lg sm:text-xl font-bold text-white">{decision.title}</h2>
            <p className="mt-1 text-xs sm:text-sm text-slate-300 font-medium">
              {decision.subtitle}
            </p>
            <p className="mt-2 text-[11px] text-slate-300">
              Student: <strong className="text-white">{resolvedStudentName}</strong>
              {resolvedStudentClass ? (
                <>
                  <span className="mx-1.5" aria-hidden="true">·</span>
                  Class: <strong className="text-white">{resolvedStudentClass}</strong>
                </>
              ) : null}
            </p>
          </div>
        </div>
        <a
          href={decision.portalUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="shrink-0 inline-flex items-center justify-center gap-2 rounded-xl bg-[#B91C1C] px-4 py-3 text-xs font-bold text-white hover:bg-red-700 transition-colors"
        >
          <span>Launch Ed Club Workspace</span>
          <ExternalLink size={14} aria-hidden="true" />
        </a>
      </div>
    </section>
  );
};

export default EdClubLaunchBanner;
