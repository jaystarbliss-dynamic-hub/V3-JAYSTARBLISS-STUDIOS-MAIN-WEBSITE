import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { onAuthStateChanged } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { AlertCircle, ArrowLeft, Loader2, Lock } from 'lucide-react';
import { auth, db } from '../lib/firebase';
import SEO from '../components/ui/SEO';
import CodingLabEditorHost from '../components/coding-lab/CodingLabEditorHost';
import { CODING_LAB_CONFIG } from '../config/codingLabConfig';
import { getActiveImpersonation } from '../utils/impersonation';
import { resolveSchoolCodingLabEligibility } from '../lib/schoolProgrammeEntitlement';

/**
 * Dedicated Full-Screen Coding Lab — Project Playground Mode.
 * Strictly local (.sb3 download/import + bounded IndexedDB device recovery).
 * Protected by programme-scoped Coding Lab entitlement.
 */
const CodingLabPlaygroundPage: React.FC = () => {
  const navigate = useNavigate();
  const [checkingAccess, setCheckingAccess] = useState(true);
  const [accessAllowed, setAccessAllowed] = useState(false);
  const [denialReason, setDenialReason] = useState('');
  const [returnPath, setReturnPath] = useState('/portal/student');

  useEffect(() => {
    let active = true;

    const verifyAccess = async (firebaseUid: string) => {
      try {
        const activeImp = getActiveImpersonation();
        const isMasquerading = Boolean(activeImp?.isMasquerading);
        const uid =
          (isMasquerading
            ? activeImp?.targetUser?.uid || activeImp?.targetUser?.id
            : '') ||
          firebaseUid ||
          sessionStorage.getItem('userId') ||
          '';

        const cachedRole = String(
          (isMasquerading ? activeImp?.targetUser?.role : '') ||
            sessionStorage.getItem('userRole') ||
            ''
        )
          .trim()
          .toLowerCase();

        if (!uid) {
          if (active) {
            setAccessAllowed(false);
            setDenialReason('Please sign in through your student or tutor portal to access Coding Lab.');
            setReturnPath('/portal');
            setCheckingAccess(false);
          }
          return;
        }

        // Check user profile role
        const userSnap = await getDoc(doc(db, 'users', uid)).catch(() => null);
        const userData = userSnap?.exists() ? (userSnap.data() as Record<string, any>) : null;
        const effectiveRole = String(userData?.role || cachedRole || '')
          .trim()
          .toLowerCase();

        if (
          effectiveRole === 'admin' ||
          effectiveRole === 'super_admin' ||
          effectiveRole === 'tutor' ||
          effectiveRole === 'staff'
        ) {
          if (active) {
            setAccessAllowed(true);
            setReturnPath(
              effectiveRole === 'admin' || effectiveRole === 'super_admin'
                ? '/admin/schools'
                : '/portal/staff'
            );
            setCheckingAccess(false);
          }
          return;
        }

        const studentDocId = isMasquerading
          ? activeImp?.targetUser?.studentDocId || activeImp?.targetUser?.id || uid
          : sessionStorage.getItem('studentDocId') || uid;

        const studentSnap = studentDocId
          ? await getDoc(doc(db, 'students', studentDocId)).catch(() => null)
          : null;
        const studentData = studentSnap?.exists()
          ? (studentSnap.data() as Record<string, any>)
          : null;

        const resolvedSchoolId = String(
          studentData?.schoolId ||
            userData?.schoolId ||
            (isMasquerading ? activeImp?.targetUser?.schoolId : '') ||
            sessionStorage.getItem('schoolId') ||
            ''
        ).trim();

        if (!resolvedSchoolId || resolvedSchoolId.toLowerCase() === 'private') {
          if (active) {
            setAccessAllowed(false);
            setDenialReason(
              'Coding Lab is only available to learners enrolled under an approved, active school programme with Coding Lab enabled.'
            );
            setReturnPath('/portal/student');
            setCheckingAccess(false);
          }
          return;
        }

        const [schoolSnap, subSnap] = await Promise.all([
          getDoc(doc(db, 'schools', resolvedSchoolId)).catch(() => null),
          getDoc(doc(db, 'billingSubscriptions', `school_${resolvedSchoolId}`)).catch(() => null),
        ]);

        if (!schoolSnap?.exists()) {
          if (active) {
            setAccessAllowed(false);
            setDenialReason('Your school record could not be verified for Coding Lab access.');
            setReturnPath('/portal/student');
            setCheckingAccess(false);
          }
          return;
        }

        const schoolDoc = { id: schoolSnap.id, ...(schoolSnap.data() as Record<string, any>) };
        const subscriptionDoc = subSnap?.exists()
          ? (subSnap.data() as Record<string, any>)
          : null;

        const check = resolveSchoolCodingLabEligibility({
          schoolDoc,
          subscriptionDoc,
          studentDoc: studentData || userData,
        });

        if (active) {
          setAccessAllowed(check.eligible);
          setDenialReason(
            check.eligible
              ? ''
              : check.reason ||
                  'Your school programme does not currently have Coding Lab enabled.'
          );
          setReturnPath(effectiveRole === 'school' ? '/portal/school' : '/portal/student');
          setCheckingAccess(false);
        }
      } catch {
        if (active) {
          setAccessAllowed(false);
          setDenialReason('Unable to verify your school programme Coding Lab entitlement.');
          setCheckingAccess(false);
        }
      }
    };

    const unsub = onAuthStateChanged(auth, (user) => {
      if (!active) return;
      void verifyAccess(user?.uid || '');
    });

    return () => {
      active = false;
      unsub();
    };
  }, []);

  if (!CODING_LAB_CONFIG.enabled) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6">
        <div className="max-w-md text-center space-y-3">
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">Coding Lab Unavailable</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Coding Lab is currently disabled by platform configuration.
          </p>
          <button
            type="button"
            onClick={() => navigate('/portal/student')}
            className="px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-semibold cursor-pointer"
          >
            Return to Portal
          </button>
        </div>
      </div>
    );
  }

  if (checkingAccess) {
    return (
      <div className="h-[100dvh] w-full flex flex-col items-center justify-center bg-slate-50 text-slate-700 gap-3">
        <Loader2 size={28} className="animate-spin text-[#B91C1C]" />
        <div className="text-sm font-semibold">Verifying Programme Coding Lab Access...</div>
      </div>
    );
  }

  if (!accessAllowed) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6">
        <div className="max-w-md w-full rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-sm text-center space-y-4">
          <div className="mx-auto w-12 h-12 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center">
            <Lock size={22} />
          </div>
          <h1 className="text-lg font-bold text-slate-900 dark:text-white">
            Coding Lab Not Enabled for Your Programme
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            {denialReason ||
              'Coding Lab is only accessible when your school has an approved, active, and paid programme with Coding Lab enabled for your class.'}
          </p>
          <div className="pt-2">
            <button
              type="button"
              onClick={() => navigate(returnPath)}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 cursor-pointer"
            >
              <ArrowLeft size={15} />
              Return to Portal
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-[100dvh] w-full flex flex-col overflow-hidden bg-slate-100">
      <SEO
        title="Coding Lab | Jaystarbliss Dynamic Institute"
        description="Build interactive visual programming projects in Coding Lab and save standard .sb3 project files directly to your computer."
      />
      <CodingLabEditorHost
        mode="playground"
        fullViewport
        onExit={() => navigate(returnPath)}
        exitLabel="Back to Portal"
      />
    </div>
  );
};

export default CodingLabPlaygroundPage;
