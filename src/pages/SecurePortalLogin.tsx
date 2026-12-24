import React, { useRef, useState } from 'react';
import { useNavigate, Link, useSearchParams } from 'react-router-dom';
import { School, GraduationCap, Users, Mail, Lock, Eye, EyeOff, UserCheck, ShieldCheck, ArrowLeft } from 'lucide-react';
import { 
  signInWithEmailAndPassword, 
  createUserWithEmailAndPassword,
  GoogleAuthProvider, 
  signInWithRedirect,
  getRedirectResult,
  signInWithCustomToken, 
  signOut, 
  sendPasswordResetEmail,
  type User
} from 'firebase/auth';
import { doc, getDoc, setDoc, deleteDoc, serverTimestamp, collection, query, where, limit, getDocs } from 'firebase/firestore';
import { auth, db, getStandbyFirestore, getDatabaseHeaders } from '../lib/firebase';
import { useTheme } from '../hooks/useTheme';
import SEO from '../components/ui/SEO';
import { useToast } from '../contexts/ToastContext';
import { JaystarblissIcon } from '../components/common/JaystarblissLogo';
import PWAInstallButton from '../components/ui/PWAInstallButton';
import { useStandalonePWA } from '../utils/pwa';
import portalWallpaper from '../assets/jdi login bg.png';
import { getFriendlyErrorMessage, logInternalDiagnostic } from '../utils/friendlyErrors';
import { reconcileParentAndChildrenAccount } from '../lib/usernameRegistry';
import { lookupStudentAccessIndex } from '../lib/studentAccessIndex';
import {
  buildPortalProgramExplorePath,
  buildRegisterProgramUrl,
  clearPortalReturnDestination,
  readPortalReturnDestination,
  savePortalReturnDestination,
  validateSameOriginReturnPath,
} from '../lib/sharing';
import {
  clearGoogleRedirectContext,
  mapGoogleRedirectAuthError,
  readGoogleRedirectContext,
  saveGoogleRedirectContext,
} from '../lib/googleAuthRedirect';
import { readPendingProgrammeSelection } from '../lib/pendingProgrammeSelection';
import './Portal.css';
import './SecurePortalTheme.css';

type PortalMode = 'institute' | 'client';
type InstituteRole = 'student' | 'school' | 'staff';
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });
const blocked = (d: Record<string, any>) => ['DISABLED', 'SUSPENDED', 'BANNED'].includes(String(d.accountStatus || d.status || 'ACTIVE').toUpperCase());

const storeSession = (role: string, uid: string, name: string, extras: Record<string, string> = {}) => {
  try {
    sessionStorage.removeItem('admin_masquerade');
    [
      'studentDocId',
      'studentUsername',
      'studentClass',
      'studentName',
      'studentEmail',
      'studentPlan',
      'studentAccessCode',
      'studentSchoolId',
      'studentSchoolName',
      'schoolId',
      'schoolName',
      'schoolDocId',
      'studentRegistrationType',
    ].forEach((k) => sessionStorage.removeItem(k));
    localStorage.removeItem('jaystar_cached_student_doc_id');
    localStorage.removeItem('jaystar_cached_student_username');
  } catch {
    // ignore storage errors
  }
  sessionStorage.setItem('userRole', role); 
  sessionStorage.setItem('userId', uid); 
  sessionStorage.setItem('userName', name);
  Object.entries(extras).forEach(([k, v]) => sessionStorage.setItem(k, v || ''));
  localStorage.setItem('jaystar_cached_user_role', role); 
  localStorage.setItem('jaystar_cached_user_id', uid); 
  localStorage.setItem('jaystar_cached_user_name', name);
  if (extras.studentDocId) localStorage.setItem('jaystar_cached_student_doc_id', extras.studentDocId);
  if (extras.studentUsername) localStorage.setItem('jaystar_cached_student_username', extras.studentUsername);
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('jaystar:session-scope-changed'));
    }
  } catch {
    // ignore
  }
};

async function computeSha256(message: string): Promise<string> {
  try {
    const msgBuffer = new TextEncoder().encode(message);
    const hashBuffer = await crypto.subtle.digest('SHA-256', msgBuffer);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return message.toLowerCase();
  }
}

const SecurePortalLogin: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { theme } = useTheme(); 
  const { toast } = useToast();
  const isStandalone = useStandalonePWA();
  const rawReturnTo = searchParams.get('returnTo');
  const queryRole = String(searchParams.get('role') || '').trim().toLowerCase();
  const pendingSelection = React.useMemo(() => readPendingProgrammeSelection(), []);
  const queryProgramId =
    searchParams.get('applyProgram') ||
    searchParams.get('programId') ||
    pendingSelection?.programId ||
    null;
  const queryProgramSlug =
    searchParams.get('programSlug') || pendingSelection?.programSlug || null;

  React.useEffect(() => {
    const safeIncoming = validateSameOriginReturnPath(rawReturnTo);
    if (safeIncoming) {
      savePortalReturnDestination(safeIncoming);
    } else if (queryProgramId || queryProgramSlug) {
      savePortalReturnDestination(
        buildPortalProgramExplorePath({
          role: 'student',
          programId: queryProgramId,
          programSlug: queryProgramSlug,
        })
      );
    }
  }, [rawReturnTo, queryProgramId, queryProgramSlug]);

  const resolvePostLoginRoute = (
    role: 'student' | 'parent',
    studentType?: string,
    overrideContext?: {
      returnTo?: string | null;
      programId?: string | null;
      programSlug?: string | null;
    }
  ): string => {
    const isParentManagedChild = role === 'student' && studentType === 'parent';
    const effectiveProgramId = overrideContext?.programId ?? queryProgramId;
    const effectiveProgramSlug = overrideContext?.programSlug ?? queryProgramSlug;
    const safeReturn =
      validateSameOriginReturnPath(overrideContext?.returnTo) ||
      validateSameOriginReturnPath(rawReturnTo) ||
      readPortalReturnDestination();
    clearPortalReturnDestination();
    if (safeReturn) {
      if (
        isParentManagedChild &&
        (safeReturn.includes('tab=explore') ||
          safeReturn.includes('applyProgram=') ||
          safeReturn.includes('/portal/student/payments'))
      ) {
        return '/portal/student';
      }
      if (role === 'parent' && safeReturn.startsWith('/portal/student/courses')) {
        return buildPortalProgramExplorePath({
          role: 'parent',
          programId: effectiveProgramId,
          programSlug: effectiveProgramSlug,
        });
      }
      const isCodingLabDestination =
        safeReturn === '/coding-lab' ||
        safeReturn.startsWith('/coding-lab?') ||
        safeReturn.startsWith('/coding-lab/') ||
        safeReturn === '/coding-game' ||
        safeReturn.startsWith('/coding-game?') ||
        safeReturn.startsWith('/coding-game/');
      if (
        role === 'student' &&
        (safeReturn.startsWith('/portal/student') ||
          safeReturn.startsWith('/sso/build-buds') ||
          safeReturn.startsWith('/auth/build-buds/start') ||
          isCodingLabDestination)
      ) {
        return safeReturn;
      }
      if (role === 'parent' && (safeReturn.startsWith('/portal/parent') || isCodingLabDestination)) {
        return safeReturn;
      }
    }
    if (!isParentManagedChild && (effectiveProgramId || effectiveProgramSlug)) {
      return buildPortalProgramExplorePath({
        role,
        programId: effectiveProgramId,
        programSlug: effectiveProgramSlug,
      });
    }
    return role === 'parent' ? '/portal/parent' : '/portal/student';
  };

  const registerLinkHref = buildRegisterProgramUrl({
    mode: queryProgramId || queryProgramSlug ? 'student' : undefined,
    programId: queryProgramId,
    programSlug: queryProgramSlug,
    applyProgram: queryProgramId,
    returnTo: validateSameOriginReturnPath(rawReturnTo) || readPortalReturnDestination(),
  });
  const initialRedirectContextRef = useRef(readGoogleRedirectContext());
  const redirectHandledRef = useRef(false);
  const isMountedRef = useRef(true);
  const [portalMode, setPortalMode] = useState<PortalMode>(() => {
    if (initialRedirectContextRef.current?.portalMode) {
      return initialRedirectContextRef.current.portalMode;
    }
    if (queryRole === 'parent') return 'client';
    return 'institute';
  });
  const [instituteTab, setInstituteTab] = useState<InstituteRole>(() => {
    if (initialRedirectContextRef.current?.instituteTab) {
      return initialRedirectContextRef.current.instituteTab;
    }
    if (queryRole === 'school') return 'school';
    if (queryRole === 'staff' || queryRole === 'tutor') return 'staff';
    return 'student';
  });
  const [identifier, setIdentifier] = useState(''); 
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false); 
  const [rememberMe, setRememberMe] = useState(true);
  const [loading, setLoading] = useState(() => Boolean(initialRedirectContextRef.current)); 
  const [error, setError] = useState('');

  const resetFields = () => { setIdentifier(''); setPassword(''); setError(''); };

  const sanitizeStudentInput = (value: string) =>
    String(value || '')
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/\u00A0/g, ' ')
      .replace(/[\u2010-\u2015\u2212]/g, '-')
      .trim();

  const serverAccess = async (): Promise<
    | { ok: true; data: any; user: any }
    | { ok: false; fatal?: boolean; status?: number; code?: string; error?: string }
  > => {
    try {
      const response = await fetch('/.netlify/functions/portal-access-login', { 
        method: 'POST', 
        headers: { 'Content-Type': 'application/json', ...getDatabaseHeaders() }, 
        body: JSON.stringify({
          role: 'student',
          identifier: sanitizeStudentInput(identifier),
          code: sanitizeStudentInput(password),
        }) 
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok) {
        if (!data.customToken) {
          return { ok: false, status: response.status, error: data.error };
        }
        const credential = await signInWithCustomToken(auth, data.customToken); 
        return { ok: true, data, user: credential.user };
      }

      const serverMsg = String(data.error || '').trim();
      const serverCode = String(data.code || '').trim();
      if (
        response.status === 403 ||
        response.status === 409 ||
        serverCode === 'EMAIL_PASSWORD_REQUIRED' ||
        serverCode === 'QUOTA_EXHAUSTED' ||
        (response.status === 401 && /disabled|suspended|banned|email address and password/i.test(serverMsg))
      ) {
        return {
          ok: false,
          fatal: true,
          status: response.status,
          code: serverCode || undefined,
          error: serverMsg || 'Unable to verify student login right now. Please try again shortly.',
        };
      }

      return { ok: false, status: response.status, code: serverCode || undefined, error: serverMsg || undefined };
    } catch {
      return { ok: false };
    }
  };

  const routeManagedAccount = (
    data: any,
    user: any,
    overrideContext?: {
      returnTo?: string | null;
      programId?: string | null;
      programSlug?: string | null;
    }
  ) => {
    const role = String(data.role || '').toUpperCase();
    const safeReturn =
      validateSameOriginReturnPath(overrideContext?.returnTo) ||
      validateSameOriginReturnPath(rawReturnTo) ||
      readPortalReturnDestination();
    if (['SCHOOL', 'SCHOOL_ADMIN', 'SCHOOLADMIN', 'PARTNER_SCHOOL', 'INSTITUTION'].includes(role)) { 
      clearPortalReturnDestination();
      storeSession('school', user.uid, data.name || data.schoolName || user.displayName || 'School Partner', { 
        userEmail: user.email || '', 
        schoolId: data.schoolId || user.uid, 
        schoolName: data.schoolName || '' 
      }); 
      const allowReturn =
        Boolean(safeReturn) &&
        (safeReturn!.startsWith('/portal/school') ||
          safeReturn === '/coding-lab' ||
          safeReturn!.startsWith('/coding-lab?') ||
          safeReturn === '/coding-game' ||
          safeReturn!.startsWith('/coding-game?'));
      navigate(allowReturn ? safeReturn! : '/portal/school'); 
      return; 
    }
    if (role.includes('ADMIN')) { 
      clearPortalReturnDestination();
      storeSession('super_admin', user.uid, data.name || user.displayName || 'Admin', { userEmail: user.email || '' }); 
      const allowReturn =
        Boolean(safeReturn) &&
        (safeReturn!.startsWith('/admin') ||
          safeReturn === '/coding-lab' ||
          safeReturn!.startsWith('/coding-lab?') ||
          safeReturn === '/coding-game' ||
          safeReturn!.startsWith('/coding-game?'));
      navigate(allowReturn ? safeReturn! : '/admin'); 
      return; 
    }
    if (['STAFF', 'TUTOR', 'INSTRUCTOR', 'FACULTY'].includes(role)) { 
      clearPortalReturnDestination();
      storeSession('staff', user.uid, data.name || user.displayName || 'Faculty Member', { 
        userEmail: user.email || '', 
        schoolId: data.schoolId || '' 
      }); 
      const allowReturn =
        Boolean(safeReturn) &&
        (safeReturn!.startsWith('/portal/staff') ||
          safeReturn === '/coding-lab' ||
          safeReturn!.startsWith('/coding-lab?') ||
          safeReturn === '/coding-game' ||
          safeReturn!.startsWith('/coding-game?'));
      navigate(allowReturn ? safeReturn! : '/portal/staff'); 
      return; 
    }
    if (role === 'STUDENT') {
      const type = data.isIndependent === true || (!data.schoolId && !data.parentId) ? 'individual' : data.parentId ? 'parent' : 'school';
      const isRestrictedIndividual =
        type === 'individual' &&
        (String(data.portalAccessStatus || '').toLowerCase() === 'restricted' ||
          (data.onboardingManaged === true && String(data.portalAccessStatus || '').toLowerCase() !== 'active'));
      storeSession('student', user.uid, data.name || data.fullName || user.displayName || 'Student', { 
        userEmail: user.email || data.email || '',
        studentDocId: data.studentDocId || user.uid, 
        schoolId: data.schoolId || '', 
        studentRegistrationType: type 
      }); 
      navigate(
        isRestrictedIndividual
          ? '/portal/student'
          : resolvePostLoginRoute('student', type, overrideContext)
      ); 
      return; 
    }
    storeSession('parent', user.uid, data.name || data.schoolName || user.displayName || 'Parent', { 
      userEmail: user.email || '', 
      schoolId: data.schoolId || '' 
    }); 
    navigate(resolvePostLoginRoute('parent', undefined, overrideContext));
  };

  const loginStudentWithFallback = async () => {
    const rawInput = sanitizeStudentInput(identifier);
    const inputCode = sanitizeStudentInput(password);
    if (!rawInput || !inputCode) {
      throw new Error('Enter your Student Username / Email and Password or Access Code.');
    }

    const looksLikeRealEmail = rawInput.includes('@') && !rawInput.toLowerCase().endsWith('.local');

    // 0. For real email addresses (self-registered individual students), authenticate directly with Firebase Auth first.
    // Never convert self-created passwords into access codes or create rotated/duplicate accounts on wrong password.
    if (looksLikeRealEmail) {
      const cleanEmail = rawInput.toLowerCase();
      try {
        const cred = await signInWithEmailAndPassword(auth, cleanEmail, password);
        const userSnap = await getDoc(doc(db, 'users', cred.user.uid)).catch(() => null);
        const indSnap = await getDoc(doc(db, 'individualStudents', cred.user.uid)).catch(() => null);
        const userData = userSnap?.exists() ? (userSnap.data() as Record<string, any>) : {};
        const indData = indSnap?.exists() ? (indSnap.data() as Record<string, any>) : {};
        const mergedProfile = { ...indData, ...userData };

        if (blocked(mergedProfile)) {
          await signOut(auth).catch(() => undefined);
          throw new Error('This student account is currently disabled. Please contact an administrator.');
        }

        const resolvedRole = String(mergedProfile.role || '').trim().toUpperCase();
        if (!resolvedRole || resolvedRole === 'STUDENT' || resolvedRole === 'INDIVIDUAL_STUDENT' || resolvedRole === 'INDIVIDUALSTUDENT') {
          const type =
            mergedProfile.isIndependent === true || (!mergedProfile.schoolId && !mergedProfile.parentId)
              ? 'individual'
              : mergedProfile.parentId
              ? 'parent'
              : 'school';
          const isRestrictedIndividual =
            type === 'individual' &&
            (String(mergedProfile.portalAccessStatus || '').toLowerCase() === 'restricted' ||
              (mergedProfile.onboardingManaged === true &&
                String(mergedProfile.portalAccessStatus || '').toLowerCase() !== 'active'));
          const displayName =
            mergedProfile.fullName || mergedProfile.name || cred.user.displayName || cleanEmail.split('@')[0];

          storeSession('student', cred.user.uid, displayName, {
            userEmail: cred.user.email || cleanEmail,
            studentDocId: mergedProfile.studentDocId || cred.user.uid,
            studentUsername: mergedProfile.username || '',
            studentClass: mergedProfile.class || mergedProfile.grade || '',
            schoolId: mergedProfile.schoolId || '',
            schoolName: mergedProfile.schoolName || '',
            studentRegistrationType: type,
          });
          toast.success(`Welcome ${String(displayName).split(' ')[0]}! Logged in successfully.`);
          navigate(isRestrictedIndividual ? '/portal/student' : resolvePostLoginRoute('student', type));
          return;
        }

        // Valid account belonging to another managed role (e.g. parent/school/staff)
        routeManagedAccount(mergedProfile, cred.user);
        return;
      } catch (emailAuthErr: any) {
        const errCode = String(emailAuthErr?.code || '');
        if (errCode === 'auth/too-many-requests') {
          throw new Error('Too many failed sign-in attempts. Please wait a moment or reset your password.');
        }
        if (errCode === 'auth/user-disabled') {
          throw new Error('This account has been disabled. Please contact an administrator.');
        }
        if (errCode === 'auth/wrong-password' || errCode === 'auth/invalid-credential') {
          // Check if this email belongs to a password-based self-registered student; if so, do NOT fall back to access-code synthesis
          const existingEmailUser = await getDocs(
            query(collection(db, 'individualStudents'), where('email', '==', cleanEmail), limit(1))
          ).catch(() => null);
          const existingDoc = existingEmailUser && !existingEmailUser.empty ? existingEmailUser.docs[0].data() : null;
          if (
            existingDoc &&
            (existingDoc.authMethod === 'email_password' ||
              existingDoc.onboardingManaged === true ||
              (!existingDoc.accessCode && !existingDoc.accessCodeHash))
          ) {
            throw new Error('Invalid email or password. Please try again or click Forgot Password.');
          }
          // Otherwise allow legacy access-code lookup below (for older students who have an email + access code)
        } else if (emailAuthErr?.message && !errCode.startsWith('auth/')) {
          throw emailAuthErr;
        }
      }
    }

    // 1. Try server access-code function for school/parent/legacy students
    const serverResult = await serverAccess();
    if (serverResult.ok) {
      const name = serverResult.data.name || rawInput;
      const type = serverResult.data.isIndependent === true || (!serverResult.data.schoolId && !serverResult.data.parentId)
        ? 'individual'
        : serverResult.data.parentId ? 'parent' : 'school';

      storeSession('student', serverResult.user.uid, name, {
        studentDocId: serverResult.data.studentDocId || '',
        studentUsername: serverResult.data.username || '',
        studentClass: serverResult.data.class || '',
        schoolId: serverResult.data.schoolId || '',
        schoolName: serverResult.data.schoolName || '',
        studentRegistrationType: type
      });
      toast.success(`Welcome ${String(name).split(' ')[0]}! Logged in successfully.`);
      navigate(resolvePostLoginRoute('student', type));
      return;
    }
    if (serverResult.fatal) {
      const fatalErr = new Error(serverResult.error || 'Unable to verify student login right now.');
      if (serverResult.code) (fatalErr as any).code = serverResult.code;
      if (serverResult.status) (fatalErr as any).statusCode = serverResult.status;
      throw fatalErr;
    }

    // 1.5 Zero-PII SHA-256 Access-Index lookup (single-doc get by hash, works under hardened firestore.rules
    // across both active and standby databases even when Netlify Functions are unavailable).
    let indexQuotaHit = false;
    let indexPermissionDenied = false;
    let indexMatchDb = db;
    let indexMatch = await lookupStudentAccessIndex(db, rawInput, inputCode).catch((err: any) => {
      const msg = `${err?.code || ''} ${err?.message || ''}`.toLowerCase();
      if (msg.includes('resource-exhausted') || msg.includes('quota')) indexQuotaHit = true;
      if (msg.includes('permission-denied') || msg.includes('missing or insufficient permissions')) {
        indexPermissionDenied = true;
      }
      return null;
    });
    if (!indexMatch) {
      const standby = getStandbyFirestore();
      if (standby && standby !== db) {
        const standbyMatch = await lookupStudentAccessIndex(standby, rawInput, inputCode).catch((err: any) => {
          const msg = `${err?.code || ''} ${err?.message || ''}`.toLowerCase();
          if (msg.includes('resource-exhausted') || msg.includes('quota')) indexQuotaHit = true;
          if (msg.includes('permission-denied') || msg.includes('missing or insufficient permissions')) {
            indexPermissionDenied = true;
          }
          return null;
        });
        if (standbyMatch) {
          indexMatch = standbyMatch;
          indexMatchDb = standby;
        }
      }
    }
    if (indexMatch) {
      if (indexMatch.entry.active === false) {
        throw new Error('This student account is currently suspended or disabled. Please contact your instructor.');
      }

      const matchedDocId = indexMatch.entry.studentDocId;
      const effectiveCode = indexMatch.effectiveCode;
      const effectiveUserSlug =
        indexMatch.effectiveIdentifier.toLowerCase().replace(/^@+/, '').replace(/[^a-z0-9._-]/g, '') || 'student';
      const cleanDocSuffix = matchedDocId.toLowerCase().replace(/[^a-z0-9]/g, '').slice(-8) || 'std';
      const preferredSyntheticEmail =
        indexMatch.entry.authEmail &&
        (indexMatch.entry.authEmail.endsWith('.local') ||
          indexMatch.entry.authEmail.endsWith('@jaystarbliss-studios.firebaseapp.com'))
          ? indexMatch.entry.authEmail
          : `student_${effectiveUserSlug}_${cleanDocSuffix}@jaystarbliss-studios.firebaseapp.com`;
      const effectivePwd = effectiveCode.length >= 6 ? effectiveCode : `${effectiveCode}123456`;
      const codeTag = indexMatch.codeHash.slice(0, 6);
      const rotatedSyntheticEmail = `std_${effectiveUserSlug}_${cleanDocSuffix}_${codeTag}@jaystarbliss-studios.firebaseapp.com`;

      const createFreshSyntheticUser = async () => {
        try {
          return (await signInWithEmailAndPassword(auth, rotatedSyntheticEmail, effectivePwd)).user;
        } catch {
          try {
            return (await createUserWithEmailAndPassword(auth, rotatedSyntheticEmail, effectivePwd)).user;
          } catch {
            const uniqueEmail = `std_${effectiveUserSlug}_${cleanDocSuffix}_${Date.now().toString(36)}@jaystarbliss-studios.firebaseapp.com`;
            return (await createUserWithEmailAndPassword(auth, uniqueEmail, effectivePwd)).user;
          }
        }
      };

      let indexedAuthUser: User;
      try {
        indexedAuthUser = (await signInWithEmailAndPassword(auth, preferredSyntheticEmail, effectivePwd)).user;
      } catch (signInErr: any) {
        if (
          signInErr?.code === 'auth/user-not-found' ||
          signInErr?.code === 'auth/invalid-credential' ||
          signInErr?.code === 'auth/invalid-login-credentials'
        ) {
          try {
            indexedAuthUser = (await createUserWithEmailAndPassword(auth, preferredSyntheticEmail, effectivePwd)).user;
          } catch {
            indexedAuthUser = await createFreshSyntheticUser();
          }
        } else {
          indexedAuthUser = await createFreshSyntheticUser();
        }
      }

      // Ensure users/{uid} exists with studentDocId so firestore.rules userStudentDocId() grants immediate read access
      let existingUserSnap = await getDoc(doc(db, 'users', indexedAuthUser.uid)).catch(() => null);
      if (existingUserSnap?.exists()) {
        const uData = existingUserSnap.data() || {};
        const uRole = String(uData.role || '').toUpperCase();
        const uLinkedId = String(uData.studentDocId || '').trim();
        const needsFreshUid =
          (uRole && !['STUDENT', 'SCHOLAR', 'CADET', 'INDIVIDUAL_STUDENT'].includes(uRole)) ||
          (uLinkedId !== matchedDocId);
        if (needsFreshUid) {
          indexedAuthUser = await createFreshSyntheticUser();
          existingUserSnap = await getDoc(doc(db, 'users', indexedAuthUser.uid)).catch(() => null);
        }
      }

      const userBootstrapPayload = {
        uid: indexedAuthUser.uid,
        email: indexedAuthUser.email || preferredSyntheticEmail,
        role: 'STUDENT',
        studentDocId: matchedDocId,
        username: effectiveUserSlug,
        schoolId: indexMatch.entry.schoolId || null,
        portalAccessEnabled: true,
        accountStatus: 'ACTIVE',
        status: 'ACTIVE',
        updatedAt: serverTimestamp(),
      };
      if (!existingUserSnap?.exists()) {
        await setDoc(doc(db, 'users', indexedAuthUser.uid), userBootstrapPayload).catch(() => null);
      }
      if (indexMatchDb !== db) {
        const standbyUserSnap = await getDoc(doc(indexMatchDb, 'users', indexedAuthUser.uid)).catch(() => null);
        if (!standbyUserSnap?.exists()) {
          await setDoc(doc(indexMatchDb, 'users', indexedAuthUser.uid), userBootstrapPayload).catch(() => null);
        }
      }

      // Now authenticated: fetch authoritative student record from active DB (falling back to matched standby DB if needed)
      let [stdSnap, indSnap] = await Promise.all([
        getDoc(doc(indexMatchDb, 'students', matchedDocId)).catch(() => null),
        getDoc(doc(indexMatchDb, 'individualStudents', matchedDocId)).catch(() => null),
      ]);
      if (!stdSnap?.exists() && !indSnap?.exists() && indexMatchDb !== db) {
        [stdSnap, indSnap] = await Promise.all([
          getDoc(doc(db, 'students', matchedDocId)).catch(() => null),
          getDoc(doc(db, 'individualStudents', matchedDocId)).catch(() => null),
        ]);
      }
      const stdFields = stdSnap?.exists() ? (stdSnap.data() as Record<string, any>) : {};
      const indFields = indSnap?.exists() ? (indSnap.data() as Record<string, any>) : {};
      const mergedProfile: Record<string, any> = { ...indFields, ...stdFields };

      if (blocked(mergedProfile) || mergedProfile.portalAccessEnabled === false) {
        await signOut(auth).catch(() => undefined);
        throw new Error('This student account is currently suspended or disabled. Please contact your instructor.');
      }

      const resolvedUsername =
        String(mergedProfile.username || mergedProfile.studentUsername || effectiveUserSlug)
          .toLowerCase()
          .replace(/^@+/, '')
          .replace(/\s+/g, '') || effectiveUserSlug;
      const studentName =
        mergedProfile.fullName || mergedProfile.studentName || mergedProfile.name || resolvedUsername;
      const schoolId = String(
        mergedProfile.schoolId || mergedProfile.schoolDocId || mergedProfile.school_id || indexMatch.entry.schoolId || ''
      ).trim();
      const schoolName = String(mergedProfile.schoolName || mergedProfile.school || '').trim();
      const classCandidates = [
        mergedProfile.class,
        mergedProfile.className,
        mergedProfile.grade,
        mergedProfile.classLevel,
        mergedProfile.level,
      ]
        .map((v) => String(v || '').trim())
        .filter(Boolean);
      const studentClass =
        classCandidates.find((c) => !['general', 'none', 'n/a', 'unassigned'].includes(c.toLowerCase())) ||
        classCandidates[0] ||
        '';
      const regType: 'individual' | 'parent' | 'school' =
        mergedProfile.isIndependent === true || (!schoolId && !mergedProfile.parentId)
          ? indexMatch.entry.registrationType || 'individual'
          : mergedProfile.parentId
          ? 'parent'
          : 'school';

      storeSession('student', indexedAuthUser.uid, studentName, {
        studentDocId: matchedDocId,
        studentUsername: resolvedUsername,
        studentClass,
        schoolId,
        schoolName,
        studentRegistrationType: regType,
      });

      // Update non-restricted profile metadata on users/{uid} and link firebaseUid onto student docs
      await setDoc(
        doc(db, 'users', indexedAuthUser.uid),
        {
          name: studentName,
          fullName: studentName,
          username: resolvedUsername,
          ...(schoolName ? { schoolName } : {}),
          ...(studentClass ? { class: studentClass, className: studentClass } : {}),
          portalAccessEnabled: true,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      ).catch(() => null);

      const linkPayload: Record<string, any> = {
        firebaseUid: indexedAuthUser.uid,
        userId: indexedAuthUser.uid,
        portalAccessEnabled: true,
        lastLoginAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await Promise.all([
        ...(stdSnap?.exists() ? [setDoc(doc(db, 'students', matchedDocId), linkPayload, { merge: true }).catch(() => null)] : []),
        ...(indSnap?.exists() ? [setDoc(doc(db, 'individualStudents', matchedDocId), linkPayload, { merge: true }).catch(() => null)] : []),
      ]);

      toast.success(`Welcome ${String(studentName).split(' ')[0]}! Logged in successfully.`);
      navigate(resolvePostLoginRoute('student', regType));
      return;
    }

    // 2. Direct client Firestore lookup & authentication fallback
    // Avoid firing 29 guaranteed permission-denied queries when unauthenticated under hardened firestore.rules.
    if (!auth.currentUser) {
      if (indexQuotaHit || serverResult.code === 'QUOTA_EXHAUSTED') {
        const quotaErr = new Error(
          'Daily database read quota has been reached. Please contact an administrator to switch to the standby database or retry after the Midnight PT (8:00 AM WAT) reset.'
        );
        (quotaErr as any).code = 'resource-exhausted';
        throw quotaErr;
      }
      if (indexPermissionDenied) {
        const rulesErr = new Error(
          'Student access-code directory rules are not deployed on this Firebase database yet. Please deploy the latest firestore.rules to activate student access-code sign-in.'
        );
        (rulesErr as any).code = 'ACCESS_INDEX_RULES_REQUIRED';
        throw rulesErr;
      }
      if (serverResult.status === 401) {
        throw new Error(
          serverResult.error || 'Invalid student username or access code. Please check your details and try again.'
        );
      }
      const syncErr = new Error(
        'Student access-code sign-in requires directory sync or server authentication. Please ask your administrator or tutor to open Student Management or Credential Center and click Sync Codes.'
      );
      (syncErr as any).code =
        serverResult.code === 'DIRECTORY_UNAVAILABLE' || serverResult.status === 503
          ? 'DIRECTORY_UNAVAILABLE'
          : 'ACCESS_INDEX_SYNC_REQUIRED';
      throw syncErr;
    }

    const cleanUsername = rawInput.toLowerCase().replace(/^@/, '').replace(/\s+/g, '');
    const cleanEmail = rawInput.toLowerCase();
    const cleanCode = rawInput.toUpperCase().trim();
    const inputCodeClean = inputCode.trim();
    const inputCodeUpper = inputCodeClean.toUpperCase();
    const inputCodeLower = inputCodeClean.toLowerCase().replace(/^@/, '').replace(/\s+/g, '');
    const isRealEmail = rawInput.includes('@') && !rawInput.endsWith('.local');

    const inputStripped = inputCodeClean.replace(/[\s-]/g, '').toUpperCase();
    const inputJbsHyphenated = inputStripped.startsWith('JBS') && inputStripped.length > 3 ? `JBS-${inputStripped.slice(3)}` : '';
    const rawInputUpper = rawInput.toUpperCase();
    const rawInputStripped = rawInput.replace(/[\s-]/g, '').toUpperCase();

    const [inputHashExact, inputHashUpper, inputHashStripped, inputHashJbs, rawInputHashExact, rawInputHashUpper] = await Promise.all([
      computeSha256(inputCodeClean),
      computeSha256(inputCodeUpper),
      computeSha256(inputStripped),
      inputJbsHyphenated ? computeSha256(inputJbsHyphenated) : Promise.resolve(''),
      computeSha256(rawInput),
      computeSha256(rawInputUpper)
    ]);

    const matchesCandidateCredential = (candidateData: Record<string, any>): boolean => {
      if (!candidateData || typeof candidateData !== 'object') return false;
      const candidateCodes = new Set<string>(
        [
          candidateData.accessCode,
          candidateData.passcode,
          candidateData.code,
          ...(Array.isArray(candidateData._allCodes) ? candidateData._allCodes : [])
        ]
          .map(v => String(v || '').trim())
          .filter(Boolean)
      );
      const candidateHashes = new Set<string>(
        [
          candidateData.accessCodeHash,
          candidateData.passwordHash,
          candidateData.customPasswordHash,
          candidateData.passcodeHash,
          candidateData.codeHash,
          ...(Array.isArray(candidateData._allHashes) ? candidateData._allHashes : [])
        ]
          .map(v => String(v || '').trim().toLowerCase())
          .filter(Boolean)
      );
      const storedPassword = String(candidateData.password || candidateData.customPassword || '').trim();
      const storedUsername = String(candidateData.username || candidateData.studentUsername || '').toLowerCase().replace(/^@/, '').replace(/\s+/g, '');

      for (const storedAccess of candidateCodes) {
        const storedStripped = storedAccess.replace(/[\s-]/g, '').toUpperCase();
        if (
          storedAccess.toUpperCase() === inputCodeUpper ||
          storedAccess === inputCodeClean ||
          (storedStripped && storedStripped === inputStripped)
        ) {
          return true;
        }
        if (
          (storedAccess.toUpperCase() === rawInputUpper ||
            storedAccess === rawInput ||
            (storedStripped && storedStripped === rawInputStripped)) &&
          inputCodeLower === storedUsername
        ) {
          return true;
        }
      }

      for (const storedHash of candidateHashes) {
        if (
          storedHash === inputHashExact ||
          storedHash === inputHashUpper ||
          storedHash === inputHashStripped ||
          (!!inputHashJbs && storedHash === inputHashJbs)
        ) {
          return true;
        }
        if ((storedHash === rawInputHashExact || storedHash === rawInputHashUpper) && inputCodeLower === storedUsername) {
          return true;
        }
      }

      if (storedPassword && (storedPassword === inputCodeClean || storedPassword === inputCodeUpper)) {
        return true;
      }

      return false;
    };

    const resolveStudentInDatabase = async (targetDb: typeof db): Promise<{ docId: string; data: any; matchedCode: boolean } | null> => {
      const candidateMap = new Map<string, any>();

      const addCandidateRecord = (rawDocId: string, rawData: any, fromUsers = false) => {
        if (!rawDocId || !rawData || typeof rawData !== 'object') return;
        if (fromUsers) {
          const role = String(rawData.role || '').toUpperCase();
          if (role && !['STUDENT', 'SCHOLAR', 'CADET', 'INDIVIDUAL_STUDENT'].includes(role)) return;
        }
        const canonicalId = String((fromUsers && rawData.studentDocId) ? rawData.studentDocId : rawDocId).trim();
        if (!canonicalId) return;
        const existing = candidateMap.get(canonicalId) || { _allCodes: [], _allHashes: [] };
        const allCodes = [
          ...(existing._allCodes || []),
          rawData.accessCode,
          rawData.passcode,
          rawData.code
        ].filter(Boolean);
        const allHashes = [
          ...(existing._allHashes || []),
          rawData.accessCodeHash,
          rawData.passwordHash,
          rawData.customPasswordHash,
          rawData.passcodeHash,
          rawData.codeHash
        ].filter(Boolean);

        // Prefer student/individualStudent fields over stale users fields
        const merged = fromUsers
          ? { ...rawData, ...existing, _allCodes: allCodes, _allHashes: allHashes }
          : { ...existing, ...rawData, _allCodes: allCodes, _allHashes: allHashes };
        candidateMap.set(canonicalId, merged);
      };

      const queries = [
        query(collection(targetDb, 'individualStudents'), where('username', '==', cleanUsername), limit(5)),
        query(collection(targetDb, 'individualStudents'), where('username', '==', cleanUsername.toUpperCase()), limit(5)),
        query(collection(targetDb, 'individualStudents'), where('username', '==', rawInput), limit(5)),
        query(collection(targetDb, 'individualStudents'), where('username', '==', `@${cleanUsername}`), limit(5)),
        query(collection(targetDb, 'individualStudents'), where('username', '==', `@${cleanUsername.toUpperCase()}`), limit(5)),
        query(collection(targetDb, 'students'), where('username', '==', cleanUsername), limit(5)),
        query(collection(targetDb, 'students'), where('username', '==', cleanUsername.toUpperCase()), limit(5)),
        query(collection(targetDb, 'students'), where('username', '==', rawInput), limit(5)),
        query(collection(targetDb, 'students'), where('username', '==', `@${cleanUsername}`), limit(5)),
        query(collection(targetDb, 'students'), where('username', '==', `@${cleanUsername.toUpperCase()}`), limit(5)),

        query(collection(targetDb, 'individualStudents'), where('accessCode', '==', cleanCode), limit(5)),
        query(collection(targetDb, 'individualStudents'), where('accessCode', '==', inputCodeUpper), limit(5)),
        query(collection(targetDb, 'individualStudents'), where('accessCode', '==', inputCodeClean), limit(5)),
        query(collection(targetDb, 'students'), where('accessCode', '==', cleanCode), limit(5)),
        query(collection(targetDb, 'students'), where('accessCode', '==', inputCodeUpper), limit(5)),
        query(collection(targetDb, 'students'), where('accessCode', '==', inputCodeClean), limit(5)),
        query(collection(targetDb, 'individualStudents'), where('passcode', '==', cleanCode), limit(5)),
        query(collection(targetDb, 'individualStudents'), where('passcode', '==', inputCodeUpper), limit(5)),
        query(collection(targetDb, 'students'), where('passcode', '==', cleanCode), limit(5)),
        query(collection(targetDb, 'students'), where('passcode', '==', inputCodeUpper), limit(5)),
        query(collection(targetDb, 'individualStudents'), where('code', '==', cleanCode), limit(5)),
        query(collection(targetDb, 'individualStudents'), where('code', '==', inputCodeUpper), limit(5)),

        query(collection(targetDb, 'users'), where('username', '==', cleanUsername), limit(5)),
        query(collection(targetDb, 'users'), where('username', '==', cleanUsername.toUpperCase()), limit(5)),
        query(collection(targetDb, 'users'), where('accessCode', '==', cleanCode), limit(5)),
        query(collection(targetDb, 'users'), where('accessCode', '==', inputCodeUpper), limit(5))
      ];

      if (isRealEmail) {
        queries.push(
          query(collection(targetDb, 'individualStudents'), where('email', '==', cleanEmail), limit(5)),
          query(collection(targetDb, 'students'), where('email', '==', cleanEmail), limit(5)),
          query(collection(targetDb, 'users'), where('email', '==', cleanEmail), limit(5))
        );
      }

      let totalQueryAttempts = 0;
      let permissionDeniedQueries = 0;
      const results = await Promise.all(
        queries.map((q) => {
          totalQueryAttempts += 1;
          return getDocs(q).catch((err: any) => {
            const errCode = String(err?.code || '').toLowerCase();
            if (errCode.includes('permission-denied') || errCode.includes('permission_denied')) {
              permissionDeniedQueries += 1;
            }
            return null;
          });
        })
      );
      for (const snap of results) {
        if (snap && !snap.empty) {
          for (const d of snap.docs) {
            const isUsersCol = d.ref?.parent?.id === 'users';
            addCandidateRecord(d.id, d.data(), isUsersCol);
          }
        }
      }
      if (candidateMap.size === 0 && totalQueryAttempts > 0 && permissionDeniedQueries === totalQueryAttempts) {
        const syncErr = new Error(
          'Student access-code sign-in requires directory sync or server authentication. Please ask your administrator to open Student Management or Credential Center once to sync student access codes.'
        );
        (syncErr as any).code =
          serverResult.code === 'DIRECTORY_UNAVAILABLE' || serverResult.status === 503
            ? 'DIRECTORY_UNAVAILABLE'
            : 'ACCESS_INDEX_SYNC_REQUIRED';
        throw syncErr;
      }

      const [d1, d2] = await Promise.all([
        getDoc(doc(targetDb, 'individualStudents', rawInput)).catch(() => null),
        getDoc(doc(targetDb, 'students', rawInput)).catch(() => null)
      ]);
      if (d1 && d1.exists()) addCandidateRecord(d1.id, d1.data(), false);
      if (d2 && d2.exists()) addCandidateRecord(d2.id, d2.data(), false);

      // Enrich all discovered candidates from students & individualStudents
      const candidateIds = Array.from(candidateMap.keys());
      await Promise.all(
        candidateIds.map(async cid => {
          const [stdCheck, indCheck] = await Promise.all([
            getDoc(doc(targetDb, 'students', cid)).catch(() => null),
            getDoc(doc(targetDb, 'individualStudents', cid)).catch(() => null)
          ]);
          if (indCheck?.exists()) addCandidateRecord(cid, indCheck.data(), false);
          if (stdCheck?.exists()) addCandidateRecord(cid, stdCheck.data(), false);
          const cur = candidateMap.get(cid);
          const stdFields = stdCheck?.exists() ? stdCheck.data() : {};
          const indFields = indCheck?.exists() ? indCheck.data() : {};
          if (cur) {
            candidateMap.set(cid, {
              ...cur,
              ...indFields,
              ...stdFields,
              accessCode: stdFields?.accessCode || indFields?.accessCode || cur.accessCode || '',
              accessCodeHash: stdFields?.accessCodeHash || indFields?.accessCodeHash || cur.accessCodeHash || '',
              schoolId: cur.schoolId || stdFields?.schoolId || indFields?.schoolId || '',
              schoolName: cur.schoolName || stdFields?.schoolName || indFields?.schoolName || '',
              class: cur.class || cur.grade || stdFields?.class || stdFields?.grade || indFields?.class || indFields?.grade || '',
              fullName: cur.fullName || cur.studentName || cur.name || stdFields?.fullName || stdFields?.name || indFields?.fullName || indFields?.name || '',
              _allCodes: [
                ...(cur._allCodes || []),
                stdFields?.accessCode,
                stdFields?.passcode,
                stdFields?.code,
                indFields?.accessCode,
                indFields?.passcode,
                indFields?.code
              ].filter(Boolean),
              _allHashes: [
                ...(cur._allHashes || []),
                stdFields?.accessCodeHash,
                indFields?.accessCodeHash
              ].filter(Boolean)
            });
          }
        })
      );

      // Check if any discovered candidate already matches the submitted access code
      for (const [cid, cData] of candidateMap.entries()) {
        if (matchesCandidateCredential(cData)) {
          return { docId: cid, data: cData, matchedCode: true };
        }
      }

      // Skip full-collection broad scans to protect daily Firestore read quota.
      const allDocs: any[] = [];
      for (const d of allDocs) {
        const sd = d.data();
        const u = String(sd.username || sd.studentUsername || sd.loginUsername || '').toLowerCase().replace(/^@/, '').replace(/\s+/g, '');
        const e = String(sd.email || sd.studentEmail || '').toLowerCase().trim();
        const c = String(sd.accessCode || sd.passcode || sd.code || '').toUpperCase().trim();
        const cStripped = c.replace(/[\s-]/g, '');
        const n = String(sd.fullName || sd.studentName || sd.name || '').toLowerCase().trim();
        const cleanCodeStripped = cleanCode.replace(/[\s-]/g, '');
        const inputCodeStripped = inputCodeUpper.replace(/[\s-]/g, '');

        const identifierMatches =
          (cleanUsername && (u === cleanUsername || u === `@${cleanUsername}`)) ||
          (isRealEmail && e === cleanEmail) ||
          (cleanCode && (c === cleanCode || (cStripped && cStripped === cleanCodeStripped))) ||
          (cleanUsername.length > 2 && (n === cleanUsername || n.replace(/\s+/g, '') === cleanUsername)) ||
          (d.id.toLowerCase() === cleanUsername);

        const swappedMatches =
          (cleanCode && (c === cleanCode || (cStripped && cStripped === cleanCodeStripped))) &&
          (u === inputCodeLower || u === `@${inputCodeLower}`);

        const directPairMatches =
          (c && (c === inputCodeUpper || (cStripped && cStripped === inputCodeStripped))) &&
          (u === cleanUsername || cleanUsername === '');

        if (identifierMatches || swappedMatches || directPairMatches) {
          addCandidateRecord(d.id, sd, false);
          const mergedCandidate = candidateMap.get(d.id) || sd;
          if (matchesCandidateCredential(mergedCandidate)) {
            return { docId: d.id, data: mergedCandidate, matchedCode: true };
          }
        }
      }

      const firstEntry = candidateMap.entries().next().value;
      if (firstEntry) {
        return { docId: firstEntry[0], data: firstEntry[1], matchedCode: matchesCandidateCredential(firstEntry[1]) };
      }
      return null;
    };

    let studentDocId = '';
    let studentData: any = null;
    let isMatch = false;

    try {
      let resolved: { docId: string; data: any; matchedCode: boolean } | null = null;
      let primaryLookupError: any = null;
      try {
        resolved = await resolveStudentInDatabase(db);
      } catch (primaryErr: any) {
        primaryLookupError = primaryErr;
      }

      const primaryCode = String(primaryLookupError?.code || '').toLowerCase();
      const primaryMsg = String(primaryLookupError?.message || '').toLowerCase();
      const shouldFailoverToStandby = Boolean(
        primaryLookupError &&
          (primaryCode.includes('resource-exhausted') ||
            primaryCode.includes('unavailable') ||
            primaryCode === 'directory_unavailable' ||
            primaryMsg.includes('quota') ||
            primaryMsg.includes('unavailable'))
      );

      if (!resolved && shouldFailoverToStandby) {
        try {
          const standbyResolved = await resolveStudentInDatabase(getStandbyFirestore());
          if (standbyResolved) {
            resolved = standbyResolved;
            primaryLookupError = null;
          }
        } catch {
          // Retain original primary failover error if standby also fails
        }
      }

      if (!resolved && primaryLookupError) {
        throw primaryLookupError;
      }

      if (resolved) {
        studentDocId = resolved.docId;
        studentData = resolved.data;
        isMatch = resolved.matchedCode;
      }
    } catch (lookupErr: any) {
      const lookupCode = String(lookupErr?.code || '');
      if (lookupCode === 'ACCESS_INDEX_SYNC_REQUIRED' || lookupCode === 'DIRECTORY_UNAVAILABLE') {
        throw lookupErr;
      }
      console.warn('Student lookup info:', lookupErr);
    }

    if (!studentData) {
      throw new Error(`No student record found matching "${rawInput}". Please check the username or access code provided by your school.`);
    }

    if (blocked(studentData)) {
      throw new Error('This student account is currently suspended or disabled. Please contact your instructor.');
    }

    if (!isMatch) {
      isMatch = matchesCandidateCredential(studentData);
    }

    if (!isMatch) {
      throw new Error('Invalid access code for this student account. Please verify your access code with your school or administrator.');
    }

    // Establish Firebase Authentication session
    const resolvedUsername = String(studentData.username || cleanUsername).toLowerCase().replace(/^@/, '').replace(/\s+/g, '') || 'student';
    const cleanDocSuffix = String(studentDocId || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(-8) || 'std';
    const syntheticEmail = `student_${resolvedUsername}_${cleanDocSuffix}@jaystarbliss-studios.firebaseapp.com`;
    const effectiveAuthEmail = isRealEmail ? cleanEmail : syntheticEmail;
    const effectivePassword = inputCodeClean.length >= 6 ? inputCodeClean : `${inputCodeClean}123456`;
    const codeTag = (inputHashUpper || inputCodeUpper).replace(/[^a-z0-9]/gi, '').slice(0, 6).toLowerCase() || 'rot';
    const rotatedAuthEmail = `std_${resolvedUsername}_${cleanDocSuffix}_${codeTag}@jaystarbliss-studios.firebaseapp.com`;

    let activeUser: any = null;
    const hasExistingAuthLink = Boolean(studentData.firebaseUid || studentData.userId || isRealEmail);
    const resolveFallbackStudentAuthUser = () => {
      const current = auth.currentUser;
      const currentEmail = String(current?.email || '').toLowerCase();
      const isCurrentStudentSynthetic =
        currentEmail.startsWith('student_') ||
        currentEmail.startsWith('std_') ||
        currentEmail.endsWith('.local');
      if (
        current &&
        isCurrentStudentSynthetic &&
        (current.uid === studentData.firebaseUid ||
          current.uid === studentData.userId ||
          currentEmail === effectiveAuthEmail.toLowerCase() ||
          currentEmail === rotatedAuthEmail.toLowerCase())
      ) {
        return current;
      }
      return {
        uid: studentData.firebaseUid || studentData.userId || studentDocId,
        email: effectiveAuthEmail,
        displayName: resolvedUsername,
      };
    };

    const signInOrCreateRotatedSession = async () => {
      try {
        const rotSignIn = await signInWithEmailAndPassword(auth, rotatedAuthEmail, effectivePassword);
        return rotSignIn.user;
      } catch {
        try {
          const rotCreated = await createUserWithEmailAndPassword(auth, rotatedAuthEmail, effectivePassword);
          return rotCreated.user;
        } catch {
          try {
            const uniqueEmail = `std_${resolvedUsername}_${Date.now().toString(36)}@jaystarbliss-studios.firebaseapp.com`;
            const cred4 = await createUserWithEmailAndPassword(auth, uniqueEmail, effectivePassword);
            return cred4.user;
          } catch {
            return resolveFallbackStudentAuthUser();
          }
        }
      }
    };

    try {
      if (!hasExistingAuthLink) {
        const created = await createUserWithEmailAndPassword(auth, effectiveAuthEmail, effectivePassword);
        activeUser = created.user;
      } else {
        const cred = await signInWithEmailAndPassword(auth, effectiveAuthEmail, effectivePassword);
        activeUser = cred.user;
      }
    } catch (err1: any) {
      if (err1.code === 'auth/email-already-in-use') {
        try {
          const cred = await signInWithEmailAndPassword(auth, effectiveAuthEmail, effectivePassword);
          activeUser = cred.user;
        } catch {
          activeUser = await signInOrCreateRotatedSession();
        }
      } else if (err1.code === 'auth/user-not-found' || err1.code === 'auth/invalid-credential' || err1.code === 'auth/invalid-login-credentials') {
        try {
          const cred2 = await createUserWithEmailAndPassword(auth, effectiveAuthEmail, effectivePassword);
          activeUser = cred2.user;
        } catch (err2: any) {
          if (err2.code === 'auth/email-already-in-use') {
            activeUser = await signInOrCreateRotatedSession();
          } else {
            activeUser = resolveFallbackStudentAuthUser();
          }
        }
      } else if (err1.code === 'auth/wrong-password') {
        activeUser = await signInOrCreateRotatedSession();
      } else {
        activeUser = resolveFallbackStudentAuthUser();
      }
    }

    if (!activeUser) {
      activeUser = resolveFallbackStudentAuthUser();
    }

    const studentName = studentData.fullName || studentData.studentName || studentData.name || resolvedUsername;
    const schoolId = String(studentData.schoolId || studentData.schoolDocId || studentData.school_id || '').trim();
    const schoolName = String(studentData.schoolName || studentData.school || '').trim();
    const classCandidates = [
      studentData.class,
      studentData.className,
      studentData.grade,
      studentData.classLevel,
      studentData.level,
    ]
      .map((v) => String(v || '').trim())
      .filter(Boolean);
    const studentClass =
      classCandidates.find((c) => !['general', 'none', 'n/a', 'unassigned'].includes(c.toLowerCase())) ||
      classCandidates[0] ||
      '';
    const regType = studentData.isIndependent === true || (!schoolId && !studentData.parentId) ? 'individual' : studentData.parentId ? 'parent' : 'school';

    // Store session first so ProtectedRoute has full student context immediately
    storeSession('student', activeUser.uid, studentName, {
      studentDocId: studentDocId || activeUser.uid,
      studentUsername: resolvedUsername,
      studentClass,
      schoolId,
      schoolName,
      studentRegistrationType: regType
    });

    // Update users/{uid} profile so ProtectedRoute & App authorizations succeed,
    // but never overwrite an existing non-student account (e.g., SCHOOL, ADMIN, STAFF, PARENT)
    let canSyncStudentUid = true;
    try {
      const existingUserSnap = await getDoc(doc(db, 'users', activeUser.uid)).catch(() => null);
      const existingRole = String(existingUserSnap?.data()?.role || '').toUpperCase();
      if (
        existingUserSnap?.exists() &&
        existingRole &&
        !['STUDENT', 'SCHOLAR', 'CADET', 'INDIVIDUAL_STUDENT'].includes(existingRole)
      ) {
        canSyncStudentUid = false;
      } else if (existingUserSnap?.exists()) {
        await setDoc(doc(db, 'users', activeUser.uid), {
          name: studentName,
          fullName: studentName,
          username: resolvedUsername,
          ...(schoolName ? { schoolName } : {}),
          ...(studentClass ? { class: studentClass, className: studentClass } : {}),
          portalAccessEnabled: true,
          updatedAt: serverTimestamp()
        }, { merge: true });
      } else {
        await setDoc(doc(db, 'users', activeUser.uid), {
          uid: activeUser.uid,
          name: studentName,
          fullName: studentName,
          email: effectiveAuthEmail,
          role: 'STUDENT',
          studentDocId: studentDocId || activeUser.uid,
          username: resolvedUsername,
          schoolId: schoolId || null,
          schoolName: schoolName || '',
          ...(studentClass ? { class: studentClass, className: studentClass } : {}),
          accountStatus: 'ACTIVE',
          status: 'ACTIVE',
          portalAccessEnabled: true,
          updatedAt: serverTimestamp()
        }, { merge: true });
      }
    } catch (uErr) {
      console.warn('User profile sync notice:', uErr);
    }

    // Link back only allowed identity fields onto existing student document(s) so Firestore rules
    // (which disallow non-admin mutations of schoolId/schoolName) never reject the firebaseUid link.
    if (studentDocId && canSyncStudentUid) {
      const syncFields: Record<string, any> = {
        firebaseUid: activeUser.uid,
        userId: activeUser.uid,
        portalAccessEnabled: true,
        lastLoginAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        ...(studentClass && studentClass.toLowerCase() !== 'general' ? { class: studentClass } : {}),
        ...(studentName ? { fullName: studentName } : {}),
      };
      const [stdSnap, indSnap] = await Promise.all([
        getDoc(doc(db, 'students', studentDocId)).catch(() => null),
        getDoc(doc(db, 'individualStudents', studentDocId)).catch(() => null),
      ]);
      const updates: Promise<any>[] = [];
      if (stdSnap?.exists()) {
        updates.push(setDoc(doc(db, 'students', studentDocId), syncFields, { merge: true }).catch(() => null));
      }
      if (indSnap?.exists()) {
        updates.push(setDoc(doc(db, 'individualStudents', studentDocId), syncFields, { merge: true }).catch(() => null));
      }
      if (updates.length > 0) {
        await Promise.all(updates);
      }
    }

    toast.success(`Welcome ${String(studentName).split(' ')[0]}! Logged in successfully.`);
    const resolvedFallbackType =
      sessionStorage.getItem('studentRegistrationType') === 'parent'
        ? 'parent'
        : sessionStorage.getItem('studentRegistrationType') === 'school' || Boolean(schoolId)
        ? 'school'
        : 'individual';
    navigate(resolvePostLoginRoute('student', resolvedFallbackType));
  };

  const loginManagedAccount = async (target: 'school' | 'staff' | 'client') => {
    const email = identifier.trim().toLowerCase(); 
    if (!email || !password) throw new Error('Enter your email address and password.');
    let user: any = null;
    try {
      const credential = await signInWithEmailAndPassword(auth, email, password);
      user = credential.user;
    } catch (signInErr: any) {
      if (target === 'school' && typeof window !== 'undefined' && window.crypto?.subtle) {
        const enteredBuf = new TextEncoder().encode(password.trim());
        const hashBuf = await window.crypto.subtle.digest('SHA-256', enteredBuf);
        const enteredHash = Array.from(new Uint8Array(hashBuf))
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('');

        const [inviteSnap, schoolByContactSnap, schoolByEmailSnap] = await Promise.all([
          getDoc(doc(db, 'invites', email)).catch(() => null),
          getDocs(query(collection(db, 'schools'), where('contactEmail', '==', email), limit(1))).catch(() => null),
          getDocs(query(collection(db, 'schools'), where('email', '==', email), limit(1))).catch(() => null),
        ]);

        const candidateDocs: any[] = [];
        if (inviteSnap?.exists()) candidateDocs.push(inviteSnap.data());
        if (schoolByContactSnap && !schoolByContactSnap.empty) {
          const d = schoolByContactSnap.docs[0];
          candidateDocs.push({ ...d.data(), schoolId: d.id, schoolName: d.data()?.name });
        }
        if (schoolByEmailSnap && !schoolByEmailSnap.empty) {
          const d = schoolByEmailSnap.docs[0];
          candidateDocs.push({ ...d.data(), schoolId: d.id, schoolName: d.data()?.name });
        }

        const matchedTempRecord = candidateDocs.find((rec) => {
          if (!rec?.tempPasswordHash || rec.tempPasswordHash !== enteredHash) return false;
          if (rec.tempPasswordExpiresAt) {
            const expMs = new Date(rec.tempPasswordExpiresAt).getTime();
            if (Number.isFinite(expMs) && expMs < Date.now()) return false;
          }
          return true;
        });

        if (matchedTempRecord) {
          try {
            const created = await createUserWithEmailAndPassword(auth, email, password.trim());
            user = created.user;
          } catch {
            // Account already exists in Firebase Auth with a different password; establish school admin session with forced password reset
            const resolvedSchoolId = matchedTempRecord.schoolId || matchedTempRecord.id || 'school';
            const resolvedSchoolName = matchedTempRecord.schoolName || matchedTempRecord.name || 'Partner School';
            routeManagedAccount(
              {
                uid: matchedTempRecord.adminUid || `school-${resolvedSchoolId}`,
                email,
                name: matchedTempRecord.contactName || `${resolvedSchoolName} Administrator`,
                fullName: matchedTempRecord.contactName || `${resolvedSchoolName} Administrator`,
                role: 'SCHOOL',
                schoolId: resolvedSchoolId,
                schoolName: resolvedSchoolName,
                schoolCode: matchedTempRecord.schoolCode || '',
                accountStatus: 'ACTIVE',
                forcePasswordReset: true,
                tempPasswordSingleUse: true,
                tempPasswordExpiresAt: matchedTempRecord.tempPasswordExpiresAt,
              },
              {
                uid: matchedTempRecord.adminUid || `school-${resolvedSchoolId}`,
                email,
                displayName: matchedTempRecord.contactName || `${resolvedSchoolName} Administrator`,
              } as any
            );
            return;
          }
        }
      }
      if (!user) throw signInErr;
    }
    if (['johnrufai242@gmail.com', 'admin@jaystarbliss.com', 'admin@jaystarbliss-studios.name.ng'].includes(email)) {
      await setDoc(doc(db, 'users', user.uid), { 
        uid: user.uid, 
        name: user.displayName || 'Super Admin', 
        fullName: user.displayName || 'Super Admin', 
        email: user.email, 
        role: 'SUPER_ADMIN', 
        accountStatus: 'ACTIVE', 
        status: 'ACTIVE', 
        updatedAt: serverTimestamp() 
      }, { merge: true });
      storeSession('super_admin', user.uid, user.displayName || 'Administrator', { userEmail: user.email || '' }); 
      navigate('/admin'); 
      return;
    }
    let snap = await getDoc(doc(db, 'users', user.uid)); 
    let data: any = snap.exists() ? snap.data() || {} : {};

    const schoolRoles = ['SCHOOL', 'SCHOOL_ADMIN', 'SCHOOLADMIN', 'PARTNER_SCHOOL', 'INSTITUTION'];
    if (target === 'school' && (!snap.exists() || !data.schoolId || !schoolRoles.includes(String(data.role || '').toUpperCase()))) {
      const schoolLookups = await Promise.all([
        getDocs(query(collection(db, 'schools'), where('contactEmail', '==', email), limit(1))).catch(() => null),
        getDocs(query(collection(db, 'schools'), where('email', '==', email), limit(1))).catch(() => null),
        getDocs(query(collection(db, 'schools'), where('adminEmail', '==', email), limit(1))).catch(() => null),
        getDocs(query(collection(db, 'schools'), where('adminUid', '==', user.uid), limit(1))).catch(() => null),
        getDocs(query(collection(db, 'schools'), where('userId', '==', user.uid), limit(1))).catch(() => null),
      ]);
      const matchedSchoolSnap = schoolLookups.find(res => res && !res.empty);
      if (matchedSchoolSnap && !matchedSchoolSnap.empty) {
        const s = matchedSchoolSnap.docs[0]; 
        const sd = s.data();
        await setDoc(doc(db, 'users', user.uid), { 
          uid: user.uid, 
          name: user.displayName || sd.contactName || sd.name || 'School Administrator', 
          fullName: user.displayName || sd.contactName || sd.name || 'School Administrator', 
          email, 
          role: 'SCHOOL', 
          schoolId: s.id, 
          schoolCode: sd.schoolCode || '',
          schoolName: sd.name || '', 
          accountStatus: 'ACTIVE', 
          status: 'ACTIVE', 
          portalAccessEnabled: true,
          updatedAt: serverTimestamp() 
        }, { merge: true });
        snap = await getDoc(doc(db, 'users', user.uid)); 
        data = snap.data() || {};
      }
    }
    // Check if account is a registered Parent (via users, parents collection, legacy email doc, or linked children)
    const initialRoleUpper = String(data.role || '').toUpperCase();
    let isVerifiedParent = initialRoleUpper === 'PARENT';
    let parentName = data.fullName || data.name || user.displayName || '';
    try {
      const reconciled = await reconcileParentAndChildrenAccount(user.uid, email, parentName);
      if (reconciled.isParent) {
        isVerifiedParent = true;
        parentName = reconciled.parentName || parentName;
      }
      if (!isVerifiedParent) {
        const parentDoc = await getDoc(doc(db, 'parents', user.uid)).catch(() => null);
        if (parentDoc?.exists()) {
          isVerifiedParent = true;
          parentName = parentName || parentDoc.data()?.fullName || parentDoc.data()?.name || '';
        }
      }
      if (!isVerifiedParent && email) {
        const legacyParentSnap = await getDocs(query(collection(db, 'users'), where('email', '==', email), limit(5))).catch(() => null);
        if (legacyParentSnap && !legacyParentSnap.empty) {
          const matchedParentDoc = legacyParentSnap.docs.find(d => String(d.data()?.role || '').toUpperCase() === 'PARENT');
          if (matchedParentDoc) {
            isVerifiedParent = true;
            parentName = parentName || matchedParentDoc.data()?.fullName || matchedParentDoc.data()?.name || '';
          }
        }
      }
      if (!isVerifiedParent && email) {
        const childSnap = await getDocs(query(collection(db, 'individualStudents'), where('parentEmail', '==', email), limit(1))).catch(() => null);
        if (childSnap && !childSnap.empty) {
          isVerifiedParent = true;
          parentName = parentName || childSnap.docs[0].data()?.parentName || '';
        }
      }
    } catch (parentCheckErr) {
      console.warn('Parent verification notice:', parentCheckErr);
    }

    if (isVerifiedParent && !initialRoleUpper.includes('ADMIN')) {
      const resolvedParentName = parentName || email.split('@')[0];
      const parentProfile = {
        ...data,
        uid: user.uid,
        name: resolvedParentName,
        fullName: resolvedParentName,
        email,
        role: 'PARENT',
        isParent: true,
        accountStatus: data.accountStatus || 'ACTIVE',
        status: data.status || 'ACTIVE',
      };
      await setDoc(doc(db, 'users', user.uid), {
        ...parentProfile,
        updatedAt: serverTimestamp()
      }, { merge: true }).catch(() => null);
      await setDoc(doc(db, 'parents', user.uid), {
        uid: user.uid,
        name: resolvedParentName,
        fullName: resolvedParentName,
        email,
        role: 'parent',
        status: 'ACTIVE',
        accountStatus: 'ACTIVE',
        updatedAt: serverTimestamp()
      }, { merge: true }).catch(() => null);
      await deleteDoc(doc(db, 'tutors', user.uid)).catch(() => null);
      data = parentProfile;
    }

    // Check if account has approved tutor / staff profile in tutors, staff, or tutor_applications
    let isApprovedTutor = false;
    let tutorName = '';
    if (!isVerifiedParent && !['PARENT', 'STUDENT', 'SCHOOL', 'SCHOOL_ADMIN'].includes(String(data.role || '').toUpperCase())) {
      try {
        const tutorDoc = await getDoc(doc(db, 'tutors', user.uid)).catch(() => null);
        if (tutorDoc?.exists() && tutorDoc.data()?.status !== 'BANNED' && tutorDoc.data()?.status !== 'SUSPENDED') {
          isApprovedTutor = true;
          tutorName = tutorDoc.data()?.name || tutorDoc.data()?.fullName || '';
        }
        if (!isApprovedTutor) {
          const staffDoc = await getDoc(doc(db, 'staff', user.uid)).catch(() => null);
          if (staffDoc?.exists() && staffDoc.data()?.status !== 'BANNED' && staffDoc.data()?.status !== 'SUSPENDED') {
            isApprovedTutor = true;
            tutorName = staffDoc.data()?.name || staffDoc.data()?.fullName || '';
          }
        }
        if (!isApprovedTutor && email) {
          const tSnap = await getDocs(query(collection(db, 'tutors'), where('email', '==', email), limit(1))).catch(() => null);
          if (tSnap && !tSnap.empty && tSnap.docs[0].data()?.status !== 'BANNED' && tSnap.docs[0].data()?.status !== 'SUSPENDED') {
            isApprovedTutor = true;
            tutorName = tSnap.docs[0].data()?.name || tSnap.docs[0].data()?.fullName || '';
          }
        }
        if (!isApprovedTutor && email) {
          const sSnap = await getDocs(query(collection(db, 'staff'), where('email', '==', email), limit(1))).catch(() => null);
          if (sSnap && !sSnap.empty && sSnap.docs[0].data()?.status !== 'BANNED' && sSnap.docs[0].data()?.status !== 'SUSPENDED') {
            isApprovedTutor = true;
            tutorName = sSnap.docs[0].data()?.name || sSnap.docs[0].data()?.fullName || '';
          }
        }
        if (!isApprovedTutor && email) {
          const appSnap = await getDocs(query(collection(db, 'tutor_applications'), where('email', '==', email), where('status', '==', 'approved'), limit(1))).catch(() => null);
          if (appSnap && !appSnap.empty) {
            isApprovedTutor = true;
            tutorName = appSnap.docs[0].data()?.name || '';
          }
        }
      } catch (checkErr) {
        console.warn('Tutor verification warning:', checkErr);
      }
    }

    if (isApprovedTutor && !isVerifiedParent && !String(data.role || '').toUpperCase().includes('ADMIN')) {
      const resolvedName = tutorName || data.name || user.displayName || email.split('@')[0];
      const staffProfile = {
        ...data,
        uid: user.uid,
        name: resolvedName,
        fullName: resolvedName,
        email,
        role: 'STAFF',
        accountStatus: data.accountStatus || 'ACTIVE',
        status: data.status || 'ACTIVE',
      };
      try {
        await setDoc(doc(db, 'users', user.uid), {
          ...staffProfile,
          updatedAt: serverTimestamp()
        }, { merge: true });
      } catch (err) {
        console.warn('Staff users sync warning:', err);
      }
      try {
        await setDoc(doc(db, 'tutors', user.uid), {
          role: 'staff',
          status: 'ACTIVE',
          email,
          name: resolvedName,
          updatedAt: serverTimestamp()
        }, { merge: true });
      } catch (err) {
        console.warn('Staff tutors sync warning:', err);
      }

      snap = await getDoc(doc(db, 'users', user.uid)).catch(() => snap);
      data = snap?.exists() ? { ...staffProfile, ...(snap.data() || {}), role: 'STAFF' } : staffProfile;
    }

    if (!snap.exists() && !data.role) { 
      await signOut(auth).catch(() => undefined); 
      throw new Error('No active portal profile was found for this account.'); 
    }
    if (blocked(data)) { 
      await signOut(auth).catch(() => undefined); 
      throw new Error(`This account is ${String(data.accountStatus || data.status).toLowerCase()}. Please contact an administrator.`); 
    }
    const role = String(data.role || '').toUpperCase();
    if (target === 'school' && !schoolRoles.includes(role) && !role.includes('ADMIN')) { 
      await signOut(auth).catch(() => undefined); 
      throw new Error('This account is not registered as an affiliated school administrator.'); 
    }
    routeManagedAccount(data, user);
  };

  const handleLogin = async (event?: React.FormEvent) => {
    event?.preventDefault(); 
    setError(''); 
    setLoading(true);
    try {
      if (!identifier.trim() || !password.trim()) {
        throw new Error(
          portalMode === 'client' 
            ? 'Enter your Client Email Address and Password.' 
            : instituteTab === 'student' 
            ? 'Enter your Student Username / Email and Password or Access Code.' 
            : instituteTab === 'school' 
            ? 'Enter your School Administrator Email and Password.' 
            : 'Enter your Faculty / Staff Email and Password.'
        );
      }
      if (portalMode === 'client') { 
        await loginManagedAccount('client'); 
        toast.success('Signed in successfully.'); 
      }
      else if (instituteTab === 'student') { 
        await loginStudentWithFallback(); 
      }
      else if (instituteTab === 'school') { 
        await loginManagedAccount('school'); 
        toast.success('School administrator signed in successfully.'); 
      }
      else { 
        await loginManagedAccount('staff'); 
        toast.success('Faculty workspace signed in successfully.'); 
      }
    } catch (err: any) { 
      logInternalDiagnostic('SecurePortalLogin::submit', err, { instituteTab, portalMode });
      setError(getFriendlyErrorMessage(err, 'Sign in was unsuccessful. Please check your credentials and try again.')); 
    }
    finally { 
      setLoading(false); 
    }
  };

  const handlePasswordReset = async () => {
    const email = identifier.trim().toLowerCase();
    if (!email) {
      setError('Enter your registered email address first, then select “Forgot password?”.');
      return;
    }
    setError('');
    setLoading(true);
    let sent = false;
    try {
      const res = await fetch('/.netlify/functions/auth-password-reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email })
      });
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        if (!data.fallback) {
          sent = true;
          toast.success(data.message || 'Password reset link sent to your email.');
          setError('Check your email inbox (and spam folder) for the password reset link.');
          return;
        }
      }
    } catch {
      // Netlify function unavailable in local dev preview, fall through to client Firebase
    }

    if (!sent) {
      try {
        await sendPasswordResetEmail(auth, email);
        toast.success('If an account exists for that email, a password reset link has been sent.');
        setError('Check your email inbox (and spam folder) for the password reset link.');
      } catch (e: any) {
        logInternalDiagnostic('SecurePortalLogin::passwordReset', e, { email });
        setError(getFriendlyErrorMessage(e, 'Unable to send password recovery email right now. Please try again shortly.'));
      } finally {
        setLoading(false);
      }
    } else {
      setLoading(false);
    }
  };

  const processGoogleSignIn = async (
    user: User,
    context: {
      portalMode: PortalMode;
      instituteTab: InstituteRole;
      returnTo?: string | null;
      programId?: string | null;
      programSlug?: string | null;
    }
  ) => {
    const effectivePortalMode = context.portalMode;
    const effectiveInstituteTab = context.instituteTab;
    const email = (user.email || '').toLowerCase();

    if (['johnrufai242@gmail.com', 'admin@jaystarbliss.com', 'admin@jaystarbliss-studios.name.ng'].includes(email)) {
      await setDoc(doc(db, 'users', user.uid), { 
        uid: user.uid, 
        name: user.displayName || 'Super Admin', 
        fullName: user.displayName || 'Super Admin', 
        email: user.email, 
        role: 'SUPER_ADMIN', 
        accountStatus: 'ACTIVE', 
        status: 'ACTIVE', 
        updatedAt: serverTimestamp() 
      }, { merge: true });
      const safeReturn =
        validateSameOriginReturnPath(context.returnTo) ||
        validateSameOriginReturnPath(rawReturnTo) ||
        readPortalReturnDestination();
      clearPortalReturnDestination();
      storeSession('super_admin', user.uid, user.displayName || 'Super Admin', { userEmail: user.email || '' });
      toast.success('Signed in with Google.');
      navigate(safeReturn && safeReturn.startsWith('/admin') ? safeReturn : '/admin');
      return;
    }

    let snap = await getDoc(doc(db, 'users', user.uid)); 
    let data: any = snap.exists() ? snap.data() || {} : {};
    const schoolRoles = ['SCHOOL', 'SCHOOL_ADMIN', 'SCHOOLADMIN', 'PARTNER_SCHOOL', 'INSTITUTION'];

    if (effectivePortalMode === 'institute' && effectiveInstituteTab === 'school' && (!snap.exists() || !schoolRoles.includes(String(data.role || '').toUpperCase()))) {
      const schoolLookups = await Promise.all([
        getDocs(query(collection(db, 'schools'), where('contactEmail', '==', email), limit(1))).catch(() => null),
        getDocs(query(collection(db, 'schools'), where('email', '==', email), limit(1))).catch(() => null),
        getDocs(query(collection(db, 'schools'), where('adminEmail', '==', email), limit(1))).catch(() => null),
        getDocs(query(collection(db, 'schools'), where('adminUid', '==', user.uid), limit(1))).catch(() => null),
        getDocs(query(collection(db, 'schools'), where('userId', '==', user.uid), limit(1))).catch(() => null),
      ]);
      const matchedSchoolSnap = schoolLookups.find(res => res && !res.empty);
      if (matchedSchoolSnap && !matchedSchoolSnap.empty) {
        const s = matchedSchoolSnap.docs[0]; 
        const sd = s.data();
        await setDoc(doc(db, 'users', user.uid), { 
          uid: user.uid, 
          name: user.displayName || sd.contactName || sd.name || 'School Administrator', 
          fullName: user.displayName || sd.contactName || sd.name || 'School Administrator', 
          email: user.email || email, 
          role: 'SCHOOL', 
          schoolId: s.id, 
          schoolCode: sd.schoolCode || '',
          schoolName: sd.name || '', 
          accountStatus: 'ACTIVE', 
          status: 'ACTIVE', 
          portalAccessEnabled: true,
          updatedAt: serverTimestamp() 
        }, { merge: true });
        snap = await getDoc(doc(db, 'users', user.uid)); 
        data = snap.data() || {};
      }
    }

    // Check if this Google account is a Parent
    const googleInitialRoleUpper = String(data.role || '').toUpperCase();
    let googleIsParent = googleInitialRoleUpper === 'PARENT';
    let googleParentName = data.fullName || data.name || user.displayName || '';
    try {
      const pDoc = await getDoc(doc(db, 'parents', user.uid)).catch(() => null);
      if (pDoc?.exists()) {
        googleIsParent = true;
        googleParentName = googleParentName || pDoc.data()?.fullName || pDoc.data()?.name || '';
      }
      if (!googleIsParent && email) {
        const legacyParentSnap = await getDocs(query(collection(db, 'users'), where('email', '==', email), limit(5))).catch(() => null);
        if (legacyParentSnap && !legacyParentSnap.empty) {
          const matchedParentDoc = legacyParentSnap.docs.find(d => String(d.data()?.role || '').toUpperCase() === 'PARENT');
          if (matchedParentDoc) {
            googleIsParent = true;
            googleParentName = googleParentName || matchedParentDoc.data()?.fullName || matchedParentDoc.data()?.name || '';
          }
        }
      }
      if (!googleIsParent && email) {
        const childSnap = await getDocs(query(collection(db, 'individualStudents'), where('parentEmail', '==', email), limit(1))).catch(() => null);
        if (childSnap && !childSnap.empty) {
          googleIsParent = true;
          googleParentName = googleParentName || childSnap.docs[0].data()?.parentName || '';
        }
      }
    } catch (pErr) {
      console.warn('Google parent check notice:', pErr);
    }

    if (googleIsParent && !googleInitialRoleUpper.includes('ADMIN')) {
      const resolvedParentName = googleParentName || email.split('@')[0];
      const parentProfile = {
        ...data,
        uid: user.uid,
        name: resolvedParentName,
        fullName: resolvedParentName,
        email: user.email || email,
        role: 'PARENT',
        isParent: true,
        accountStatus: data.accountStatus || 'ACTIVE',
        status: data.status || 'ACTIVE',
      };
      await setDoc(doc(db, 'users', user.uid), {
        ...parentProfile,
        updatedAt: serverTimestamp()
      }, { merge: true }).catch(() => null);
      await setDoc(doc(db, 'parents', user.uid), {
        uid: user.uid,
        name: resolvedParentName,
        fullName: resolvedParentName,
        email: user.email || email,
        role: 'parent',
        status: 'ACTIVE',
        accountStatus: 'ACTIVE',
        updatedAt: serverTimestamp()
      }, { merge: true }).catch(() => null);
      await deleteDoc(doc(db, 'tutors', user.uid)).catch(() => null);
      data = parentProfile;
    }

    // Check if this Google account is an approved tutor in tutors, staff, or tutor_applications
    let googleIsApprovedTutor = false;
    let googleTutorName = '';
    if (!googleIsParent && !['PARENT', 'STUDENT', 'SCHOOL', 'SCHOOL_ADMIN'].includes(String(data.role || '').toUpperCase())) {
      try {
        const tDoc = await getDoc(doc(db, 'tutors', user.uid)).catch(() => null);
        if (tDoc?.exists() && tDoc.data()?.status !== 'BANNED' && tDoc.data()?.status !== 'SUSPENDED') {
          googleIsApprovedTutor = true;
          googleTutorName = tDoc.data()?.name || tDoc.data()?.fullName || '';
        }
        if (!googleIsApprovedTutor) {
          const sDoc = await getDoc(doc(db, 'staff', user.uid)).catch(() => null);
          if (sDoc?.exists() && sDoc.data()?.status !== 'BANNED' && sDoc.data()?.status !== 'SUSPENDED') {
            googleIsApprovedTutor = true;
            googleTutorName = sDoc.data()?.name || sDoc.data()?.fullName || '';
          }
        }
        if (!googleIsApprovedTutor && email) {
          const tSnap = await getDocs(query(collection(db, 'tutors'), where('email', '==', email), limit(1))).catch(() => null);
          if (tSnap && !tSnap.empty && tSnap.docs[0].data()?.status !== 'BANNED' && tSnap.docs[0].data()?.status !== 'SUSPENDED') {
            googleIsApprovedTutor = true;
            googleTutorName = tSnap.docs[0].data()?.name || tSnap.docs[0].data()?.fullName || '';
          }
        }
        if (!googleIsApprovedTutor && email) {
          const sSnap = await getDocs(query(collection(db, 'staff'), where('email', '==', email), limit(1))).catch(() => null);
          if (sSnap && !sSnap.empty && sSnap.docs[0].data()?.status !== 'BANNED' && sSnap.docs[0].data()?.status !== 'SUSPENDED') {
            googleIsApprovedTutor = true;
            googleTutorName = sSnap.docs[0].data()?.name || sSnap.docs[0].data()?.fullName || '';
          }
        }
        if (!googleIsApprovedTutor && email) {
          const appSnap = await getDocs(query(collection(db, 'tutor_applications'), where('email', '==', email), where('status', '==', 'approved'), limit(1))).catch(() => null);
          if (appSnap && !appSnap.empty) {
            googleIsApprovedTutor = true;
            googleTutorName = appSnap.docs[0].data()?.name || '';
          }
        }
      } catch (checkErr) {
        console.warn('Google tutor check notice:', checkErr);
      }
    }

    if (googleIsApprovedTutor && !googleIsParent && !String(data.role || '').toUpperCase().includes('ADMIN')) {
      const resolvedName = googleTutorName || data.name || user.displayName || email.split('@')[0];
      const staffProfile = {
        ...data,
        uid: user.uid,
        name: resolvedName,
        fullName: resolvedName,
        email: user.email || email,
        role: 'STAFF',
        accountStatus: data.accountStatus || 'ACTIVE',
        status: data.status || 'ACTIVE',
      };
      try {
        await setDoc(doc(db, 'users', user.uid), {
          ...staffProfile,
          updatedAt: serverTimestamp()
        }, { merge: true });
      } catch (err) {
        console.warn('Google staff users sync warning:', err);
      }
      try {
        await setDoc(doc(db, 'tutors', user.uid), {
          role: 'staff',
          status: 'ACTIVE',
          email: user.email || email,
          name: resolvedName,
          updatedAt: serverTimestamp()
        }, { merge: true });
      } catch (err) {
        console.warn('Google staff tutors sync warning:', err);
      }

      snap = await getDoc(doc(db, 'users', user.uid)).catch(() => snap);
      data = snap?.exists() ? { ...staffProfile, ...(snap.data() || {}), role: 'STAFF' } : staffProfile;
    }

    if (!snap.exists() && !data.role) { 
      await signOut(auth).catch(() => undefined); 
      throw new Error('No active portal profile was found for this Google account.'); 
    }
    if (blocked(data)) { 
      await signOut(auth).catch(() => undefined); 
      throw new Error('This account is currently disabled. Please contact an administrator.'); 
    }

    const role = String(data.role || '').toUpperCase();
    if (effectivePortalMode === 'institute' && effectiveInstituteTab === 'school' && !schoolRoles.includes(role) && !role.includes('ADMIN')) { 
      await signOut(auth).catch(() => undefined); 
      throw new Error('This Google account is not registered as a school administrator.'); 
    }
    if (effectivePortalMode === 'institute' && effectiveInstituteTab === 'staff' && !['STAFF', 'TUTOR', 'INSTRUCTOR', 'FACULTY'].includes(role) && !role.includes('ADMIN')) { 
      await signOut(auth).catch(() => undefined); 
      throw new Error('This Google account is not registered as staff.'); 
    }

    routeManagedAccount(data, user, {
      returnTo: context.returnTo,
      programId: context.programId,
      programSlug: context.programSlug,
    }); 
    toast.success('Signed in with Google.');
  };

  React.useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  React.useEffect(() => {
    if (redirectHandledRef.current) return;
    redirectHandledRef.current = true;

    const pendingContext = initialRedirectContextRef.current || readGoogleRedirectContext();

    const resolveGoogleRedirectReturn = async () => {
      if (pendingContext) {
        setPortalMode(pendingContext.portalMode);
        setInstituteTab(pendingContext.instituteTab);
        setLoading(true);
        setError('');
      }

      try {
        const result = await getRedirectResult(auth);
        if (!isMountedRef.current) return;

        if (!result || !result.user) {
          // Normal page load or user navigated back before completing Google sign-in.
          // Do not treat null as a failure and do not sign out existing sessions.
          clearGoogleRedirectContext();
          return;
        }

        const effectiveContext = pendingContext || {
          portalMode,
          instituteTab,
          returnTo: validateSameOriginReturnPath(rawReturnTo) || readPortalReturnDestination(),
          programId: queryProgramId,
          programSlug: queryProgramSlug,
          initiatedAt: Date.now(),
        };

        clearGoogleRedirectContext();
        setLoading(true);
        setError('');

        await processGoogleSignIn(result.user, {
          portalMode: effectiveContext.portalMode,
          instituteTab: effectiveContext.instituteTab,
          returnTo: effectiveContext.returnTo,
          programId: effectiveContext.programId,
          programSlug: effectiveContext.programSlug,
        });
      } catch (err: unknown) {
        clearGoogleRedirectContext();
        if (!isMountedRef.current) return;
        logInternalDiagnostic('SecurePortalLogin::googleRedirectResult', err, {
          portalMode: pendingContext?.portalMode || portalMode,
          instituteTab: pendingContext?.instituteTab || instituteTab,
        });
        const friendlyMessage = mapGoogleRedirectAuthError(err);
        setError(friendlyMessage);
        toast.error(friendlyMessage);
      } finally {
        if (isMountedRef.current) {
          setLoading(false);
        }
      }
    };

    void resolveGoogleRedirectReturn();
    // Run once per page mount; guarded by redirectHandledRef for React 19 StrictMode.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleGoogle = async () => {
    setError(''); 
    setLoading(true);
    try {
      const safeReturn =
        validateSameOriginReturnPath(rawReturnTo) || readPortalReturnDestination();
      if (safeReturn) {
        savePortalReturnDestination(safeReturn);
      }
      saveGoogleRedirectContext({
        portalMode,
        instituteTab,
        returnTo: safeReturn,
        programId: queryProgramId,
        programSlug: queryProgramSlug,
      });
      await signInWithRedirect(auth, googleProvider);
    } catch (err: unknown) { 
      clearGoogleRedirectContext();
      logInternalDiagnostic('SecurePortalLogin::googleRedirectStart', err, {
        portalMode,
        instituteTab,
      });
      const friendlyMessage = mapGoogleRedirectAuthError(err);
      setError(friendlyMessage);
      toast.error(friendlyMessage);
      setLoading(false); 
    }
  };

  const tabs: [InstituteRole, string, React.ReactNode][] = [
    ['student', 'Students', <GraduationCap size={14} key="std"/>],
    ['school', 'Schools', <School size={14} key="sch"/>],
    ['staff', 'Staff', <Users size={14} key="stf"/>]
  ];
  const googleAllowed = portalMode === 'client' || instituteTab === 'school' || instituteTab === 'staff';

  return (
    <div className={`jdh-portal ${theme === 'dark' ? 'dark' : 'light'}`}>
      <div className="jdh-portal-bg-viewport" aria-hidden="true">
        <img src={portalWallpaper} alt="" />
        <div className="bg-overlay" />
      </div>
      <SEO 
        title="Academy &amp; Client Portal — Jaystarbliss Studios" 
        description="Secure access to student dashboards, school portals, parent progress reports, staff workspaces, and administrative panels." 
      />
      <div className="scanlines" />

      <div className="card glass-modal-card">
        <div className="glass-header text-center pt-1 pb-2">
          <div className="flex items-center justify-center gap-2.5">
            {isStandalone ? (
              <span className="inline-flex items-center">
                <JaystarblissIcon className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg" />
              </span>
            ) : (
              <Link
                to="/"
                title="Back to main website"
                aria-label="Back to main website"
                className="inline-flex items-center cursor-pointer hover:opacity-85 transition-opacity"
              >
                <JaystarblissIcon className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg" />
              </Link>
            )}
            <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight m-0">Welcome Back</h1>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 mb-3.5 p-1 bg-black/40 rounded-2xl border border-white/10 backdrop-blur-md">
          <button 
            type="button" 
            onClick={() => { setPortalMode('institute'); resetFields(); }} 
            className={`py-2 px-3 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 transition-all ${
              portalMode === 'institute' ? 'bg-[#B91C1C] hover:bg-[#991B1B] text-white shadow-md' : 'text-slate-300 hover:bg-white/5'
            }`}
          >
            <School size={14} />Login to Institute
          </button>
          <button 
            type="button" 
            onClick={() => { setPortalMode('client'); resetFields(); }} 
            className={`py-2 px-3 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 transition-all ${
              portalMode === 'client' ? 'bg-[#B91C1C] hover:bg-[#991B1B] text-white shadow-md' : 'text-slate-300 hover:bg-white/5'
            }`}
          >
            <UserCheck size={14} />Login as Client
          </button>
        </div>

        {portalMode === 'institute' && (
          <div className="glass-role-tabs mb-3.5">
            {tabs.map(([id, label, icon]) => (
              <button 
                key={id} 
                type="button" 
                className={`glass-role-tab ${instituteTab === id ? 'active' : ''}`} 
                onClick={() => { setInstituteTab(id); resetFields(); }}
              >
                {icon}
                <span className="text-[11px] font-bold">{label}</span>
              </button>
            ))}
          </div>
        )}

        {error && (
          <div className="msg msg-error show mb-3 text-xs py-2 px-3" role="alert">
            {error}
          </div>
        )}

        <form onSubmit={handleLogin} autoComplete="on" className="space-y-3">
          <div className="field mb-2.5">
            <label className="text-[11px] font-bold text-white uppercase tracking-wider block mb-1">
              {portalMode === 'client' 
                ? 'Client Email Address' 
                : instituteTab === 'student' 
                ? 'Student Username or Email' 
                : instituteTab === 'school' 
                ? 'School Administrator Email' 
                : 'Faculty / Staff Email'}
            </label>
            <div className="input-wrap relative">
              <span className="input-icon"><Mail size={14} /></span>
              <input 
                type={portalMode === 'institute' && instituteTab === 'student' ? 'text' : 'email'} 
                required 
                value={identifier} 
                onChange={e => setIdentifier(e.target.value)} 
                placeholder={
                  portalMode === 'client' 
                    ? 'client@example.com' 
                    : instituteTab === 'student' 
                    ? 'student@example.com or username' 
                    : instituteTab === 'school' 
                    ? 'school@example.com' 
                    : 'faculty@jaystarbliss-studios.name.ng'
                } 
                className="glass-input" 
              />
            </div>
          </div>

          <div className="field mb-2.5">
            <div className="flex items-center justify-between mb-1">
              <label className="text-[11px] font-bold text-white uppercase tracking-wider">
                {portalMode === 'institute' && instituteTab === 'student' ? 'Password or Access Code' : 'Password'}
              </label>
              {(portalMode === 'client' || instituteTab === 'school' || instituteTab === 'staff' || instituteTab === 'student') && (
                <button 
                  type="button" 
                  onClick={handlePasswordReset} 
                  disabled={loading} 
                  className="text-[11px] font-semibold text-sky-200 hover:text-white bg-transparent border-0 p-0"
                >
                  Forgot Password?
                </button>
              )}
            </div>
            <div className="input-wrap relative">
              <span className="input-icon"><Lock size={14} /></span>
              <input 
                type={showPassword ? 'text' : 'password'} 
                required 
                value={password} 
                onChange={e => setPassword(e.target.value)} 
                placeholder={portalMode === 'institute' && instituteTab === 'student' ? 'Password or Access Code (e.g. JBS-XXXX)' : '••••••••••••'} 
                className="glass-input has-eye" 
              />
              <button 
                type="button" 
                className="pw-eye" 
                onClick={() => setShowPassword(v => !v)} 
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between pt-0.5 pb-0.5">
            <label htmlFor="rememberMe" className="flex items-center gap-1.5 text-[11px] font-medium text-white cursor-pointer">
              <input 
                id="rememberMe" 
                type="checkbox" 
                checked={rememberMe} 
                onChange={e => setRememberMe(e.target.checked)} 
                className="rounded bg-white/10 border-white/40" 
              />
              Remember me
            </label>
            <span className="text-[10px] text-slate-200">
              {portalMode === 'client' 
                ? 'Parent & Independent Scholar' 
                : instituteTab === 'school' 
                ? 'Institutional Partner' 
                : instituteTab === 'staff' 
                ? 'Faculty & Tutor Portal' 
                : 'Enrolled Scholar'}
            </span>
          </div>

          <button 
            type="submit" 
            disabled={loading} 
            className="glass-submit-btn w-full mt-2 py-2.5 px-4 rounded-xl font-bold text-white text-sm flex items-center justify-center gap-2 cursor-pointer transition-all shadow-md active:scale-98"
          >
            {loading ? (
              <div className="h-4 w-4 rounded-full border-2 border-white/30 border-t-white animate-spin" />
            ) : (
              <span>
                {portalMode === 'client' 
                  ? 'Sign In as Client' 
                  : instituteTab === 'student' 
                  ? 'Access Student Portal' 
                  : instituteTab === 'school' 
                  ? 'Login as School Admin' 
                  : 'Login as Faculty Staff'}
              </span>
            )}
          </button>
        </form>

        {googleAllowed && (
          <div className="mt-3 pt-3 border-t border-white/15 text-center">
            <p className="text-[11px] font-medium text-slate-100/90 mb-2">
              {portalMode === 'client' 
                ? 'Quick client authentication' 
                : instituteTab === 'school' 
                ? 'School administrator Google sign-in' 
                : 'Staff Google sign-in'}
            </p>
            <button 
              type="button" 
              onClick={handleGoogle} 
              disabled={loading} 
              className="google-btn w-full flex items-center justify-center gap-2 py-2 px-3 rounded-xl text-white font-medium text-xs bg-white/10 border border-white/25 hover:bg-white/20 shadow-sm cursor-pointer"
            >
              <span aria-hidden="true" className="font-black text-sm text-amber-300">G</span>
              <span>Continue with Google</span>
            </button>
          </div>
        )}

        <div className="text-center pt-2.5 pb-0.5 text-xs text-slate-200">
          Are You New Member? <Link to={registerLinkHref} className="text-white font-bold hover:underline ml-1">Sign UP</Link>
        </div>
        {!isStandalone && (
          <div className="text-center pt-1.5 pb-0.5">
            <Link
              to="/"
              className="inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-slate-300 hover:text-white hover:underline transition-colors"
            >
              <ArrowLeft size={13} />
              <span>Back to main website</span>
            </Link>
          </div>
        )}
        <PWAInstallButton variant="portal-auth" />
        <div className="mt-3 flex items-center justify-center gap-1.5 text-[9px] text-slate-300/80">
          <ShieldCheck size={11} />Secure portal authentication
        </div>
      </div>
    </div>
  );
};

export default SecurePortalLogin;
