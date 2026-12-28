import React, { useState, useEffect, useMemo } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  AlertCircle,
  ArrowRight,
  Sun,
  Moon,
} from 'lucide-react';
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  updateProfile,
  sendEmailVerification,
} from 'firebase/auth';
import { collection, doc, getDocs, limit, query, setDoc, serverTimestamp } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { cachedRead } from '../lib/firestoreReadCache';
import { CANONICAL_CLASSES } from '../lib/classes';
import { useTheme } from '../contexts/ThemeContext';
import FormPrivacyNotice from '../components/legal/FormPrivacyNotice';
import { recordLegalConsent } from '../lib/legalConsent';
import { readPendingProgrammeSelection } from '../lib/pendingProgrammeSelection';
import { checkEmailAvailability, claimGlobalEmail, EMAIL_DUPLICATE_MESSAGE } from '../lib/emailRegistry';

interface ProgramOption {
  id: string;
  title: string;
  category: string;
}

const DEFAULT_PROGRAM_OPTIONS: ProgramOption[] = [
  { id: 'coding-for-kids', title: 'Coding for Kids & Visual Programming', category: 'Technology' },
  { id: 'robotics-iot', title: 'Robotics, Hardware & IoT Engineering', category: 'Engineering' },
  { id: 'ai-machine-learning', title: 'Artificial Intelligence & Future Tech', category: 'Technology' },
  { id: 'web-app-development', title: 'Web & Software Application Development', category: 'Software' },
  { id: 'digital-literacy-edclub', title: 'Digital Literacy, Typing & Computing Foundations', category: 'Foundations' },
  { id: 'creative-media-design', title: 'Creative Design, Animation & Digital Media', category: 'Creative' },
];

const NIGERIAN_STATES = [
  'Lagos',
  'Abuja (FCT)',
  'Ogun',
  'Oyo',
  'Rivers',
  'Delta',
  'Edo',
  'Enugu',
  'Anambra',
  'Kaduna',
  'Kano',
  'Akwa Ibom',
  'Cross River',
  'Kwara',
  'Osun',
  'Ondo',
  'Ekiti',
  'Plateau',
  'Abia',
  'Imo',
  'Other / International',
];

export const validatePartnershipPassword = (password: string, confirmPassword: string) => {
  const minLength = password.length >= 8;
  const hasUppercase = /[A-Z]/.test(password);
  const hasLowercase = /[a-z]/.test(password);
  const hasNumberOrSymbol = /[0-9!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?]/.test(password);
  const matches = password.length > 0 && password === confirmPassword;
  const isValid = minLength && hasUppercase && hasLowercase && hasNumberOrSymbol && matches;
  return {
    minLength,
    hasUppercase,
    hasLowercase,
    hasNumberOrSymbol,
    matches,
    isValid,
  };
};

const RequiredMark: React.FC = () => (
  <span className="text-red-600 dark:text-red-400 font-semibold ml-1" aria-hidden="true">
    *
  </span>
);

export const SchoolPartnershipV2: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { isDark, setTheme } = useTheme();
  const pendingSelection = useMemo(() => readPendingProgrammeSelection(), []);
  const incomingProgramId =
    searchParams.get('programId') || pendingSelection?.programId || '';
  const incomingProgramSlug =
    searchParams.get('programSlug') || pendingSelection?.programSlug || '';
  const incomingOnboardingFocus =
    searchParams.get('onboardingFocus') || pendingSelection?.onboardingFocus || '';

  const [programs, setPrograms] = useState<ProgramOption[]>(DEFAULT_PROGRAM_OPTIONS);
  const [selectedPrograms, setSelectedPrograms] = useState<string[]>(() =>
    incomingProgramId ? [incomingProgramId] : []
  );
  const [selectedClasses, setSelectedClasses] = useState<string[]>([]);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [form, setForm] = useState({
    schoolName: '',
    name: '',
    email: '',
    phone: '',
    role: 'Principal / School Owner',
    address: '',
    addressCity: '',
    state: 'Lagos',
    deliveryTier: 'Full Co-Curricular Integration (On-Site Tutors)',
    estimatedStudents: '50 - 150 Students',
    preferredDays: '',
    additionalRequirements:
      incomingOnboardingFocus === 'staff'
        ? 'Onboarding focus: School staff / educators.'
        : incomingOnboardingFocus === 'learners'
        ? 'Onboarding focus: School learners.'
        : incomingOnboardingFocus === 'both'
        ? 'Onboarding focus: Both school learners and staff/educators.'
        : '',
    password: '',
    confirmPassword: '',
  });

  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [submittedEmail, setSubmittedEmail] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    cachedRead('public_partnership_programs_v1', 10 * 60 * 1000, async () => {
      const snap = await getDocs(query(collection(db, 'programs'), limit(200)));
      const list: ProgramOption[] = [];
      snap.forEach((d) => {
        const data = d.data();
        if (data.status === 'ACTIVE' || !data.status) {
          list.push({
            id: d.id,
            title: data.title || data.name || 'Program',
            category: data.primaryCategory || data.category || 'Curriculum',
          });
        }
      });
      return list;
    })
      .then((list) => {
        if (list.length > 0) {
          setPrograms(list);
          if (incomingProgramId || incomingProgramSlug) {
            const matched = list.find(
              (p) =>
                p.id === incomingProgramId ||
                p.id.toLowerCase() === incomingProgramSlug.toLowerCase() ||
                (pendingSelection?.title &&
                  p.title.toLowerCase() === pendingSelection.title.toLowerCase())
            );
            if (matched) {
              setSelectedPrograms((prev) =>
                prev.includes(matched.id) ? prev : [...prev, matched.id]
              );
            }
          }
        }
      })
      .catch(() => {
        // Keep default program options on offline/permission fallback
      });
  }, [incomingProgramId, incomingProgramSlug, pendingSelection?.title]);

  const toggleProgram = (id: string) => {
    setSelectedPrograms((prev) =>
      prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id]
    );
  };

  const toggleClass = (cls: string) => {
    setSelectedClasses((prev) =>
      prev.includes(cls) ? prev.filter((c) => c !== cls) : [...prev, cls]
    );
  };

  const selectClassGroup = (group: 'primary' | 'junior' | 'senior' | 'all' | 'clear') => {
    if (group === 'clear') {
      setSelectedClasses([]);
    } else if (group === 'all') {
      setSelectedClasses([...CANONICAL_CLASSES]);
    } else if (group === 'primary') {
      setSelectedClasses(['Grade 1', 'Grade 2', 'Grade 3', 'Grade 4', 'Grade 5', 'Grade 6']);
    } else if (group === 'junior') {
      setSelectedClasses(['Grade 7', 'Grade 8', 'Grade 9']);
    } else if (group === 'senior') {
      setSelectedClasses(['Grade 10', 'Grade 11', 'Grade 12']);
    }
  };

  const passwordChecks = useMemo(
    () => validatePartnershipPassword(form.password, form.confirmPassword),
    [form.password, form.confirmPassword]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const normalizedEmail = form.email.trim().toLowerCase();
    if (!form.schoolName.trim() || !form.name.trim() || !normalizedEmail || !form.phone.trim()) {
      setError('Please complete all required institutional and administrator contact details.');
      return;
    }

    if (!form.address.trim() || !form.addressCity.trim()) {
      setError('Please enter your school street address and city/location.');
      return;
    }

    if (selectedPrograms.length === 0) {
      setError('Please select at least one programme of interest for your school.');
      return;
    }

    if (selectedClasses.length === 0) {
      setError('Please select at least one target learner class/grade group.');
      return;
    }

    if (!passwordChecks.minLength || !passwordChecks.hasUppercase || !passwordChecks.hasLowercase || !passwordChecks.hasNumberOrSymbol) {
      setError(
        'Your administrator password must be at least 8 characters and include uppercase, lowercase, and a number or symbol.'
      );
      return;
    }

    if (!passwordChecks.matches) {
      setError('Password and Confirm Password do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const selectedTitles = programs
        .filter((p) => selectedPrograms.includes(p.id))
        .map((p) => p.title);

      // Step 1: Enforce global email uniqueness before creating a new school administrator account
      const emailCheck = await checkEmailAvailability(normalizedEmail);
      if (!emailCheck.available) {
        throw new Error(emailCheck.reason || EMAIL_DUPLICATE_MESSAGE);
      }

      let firebaseUser = auth.currentUser;
      if (!firebaseUser || String(firebaseUser.email || '').toLowerCase() !== normalizedEmail) {
        try {
          const cred = await createUserWithEmailAndPassword(auth, normalizedEmail, form.password);
          firebaseUser = cred.user;
        } catch (authErr: any) {
          const authCode = String(authErr?.code || '');
          if (authCode === 'auth/email-already-in-use') {
            throw new Error(EMAIL_DUPLICATE_MESSAGE);
          } else if (authCode === 'auth/invalid-email') {
            throw new Error('Please enter a valid official email address.');
          } else if (authCode === 'auth/weak-password') {
            throw new Error('Please choose a stronger password (at least 8 characters).');
          } else {
            throw new Error(authErr?.message || 'Unable to create your administrator account.');
          }
        }
      }

      if (!firebaseUser) {
        throw new Error('Unable to establish an authenticated session for your school account.');
      }

      await claimGlobalEmail(normalizedEmail, {
        ownerId: firebaseUser.uid,
        role: 'SCHOOL',
        fullName: form.name.trim(),
      });
      await updateProfile(firebaseUser, { displayName: form.name.trim() }).catch(() => undefined);
      await sendEmailVerification(firebaseUser).catch(() => undefined);
      const idToken = await firebaseUser.getIdToken(true);

      const submissionBody = {
        schoolName: form.schoolName.trim(),
        name: form.name.trim(),
        email: normalizedEmail,
        phone: form.phone.trim(),
        role: form.role,
        address: form.address.trim(),
        addressCity: form.addressCity.trim(),
        state: form.state,
        deliveryTier: form.deliveryTier,
        estimatedStudents: form.estimatedStudents,
        preferredDays: form.preferredDays.trim(),
        targetClasses: selectedClasses,
        programIds: selectedPrograms,
        programsOfInterest: selectedTitles,
        additionalRequirements: form.additionalRequirements.trim(),
        otherRelevantInfo: form.additionalRequirements.trim(),
      };

      // Step 2: Submit authenticated application to backend endpoint
      const res = await fetch('/.netlify/functions/school-partnership-submit', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify(submissionBody),
      });

      const data = await res.json().catch(() => ({}));

      // Fallback to direct idempotent Firestore persistence if local preview has no Admin SDK credentials
      if (!res.ok && (res.status === 503 || data?.fallbackAllowed)) {
        const uid = firebaseUser.uid;
        const nowIso = new Date().toISOString();
        const inquiryId = `sp_${uid}`;
        const locationSummary = [form.address.trim(), form.addressCity.trim(), form.state]
          .filter(Boolean)
          .join(', ');

        await Promise.all([
          setDoc(
            doc(db, 'users', uid),
            {
              uid,
              name: form.name.trim(),
              fullName: form.name.trim(),
              displayName: form.name.trim(),
              email: normalizedEmail,
              phone: form.phone.trim(),
              position: form.role,
              schoolName: form.schoolName.trim(),
              address: form.address.trim(),
              addressCity: form.addressCity.trim(),
              state: form.state,
              role: 'SCHOOL',
              accountStatus: 'PENDING_APPROVAL',
              onboardingStatus: 'PENDING_APPROVAL',
              applicationStatus: 'PENDING_APPROVAL',
              partnershipInquiryId: inquiryId,
              createdAt: nowIso,
              updatedAt: nowIso,
            },
            { merge: true }
          ),
          setDoc(
            doc(db, 'schoolPartnershipApplications', uid),
            {
              id: uid,
              applicantUid: uid,
              inquiryId,
              schoolName: form.schoolName.trim(),
              adminName: form.name.trim(),
              adminEmail: normalizedEmail,
              adminRole: form.role,
              phone: form.phone.trim(),
              address: form.address.trim(),
              addressCity: form.addressCity.trim(),
              state: form.state,
              locationSummary,
              estimatedStudents: form.estimatedStudents,
              preferredDays: form.preferredDays.trim(),
              deliveryTier: form.deliveryTier,
              targetClasses: selectedClasses,
              requestedProgramIds: selectedPrograms,
              requestedPrograms: selectedTitles,
              additionalRequirements: form.additionalRequirements.trim(),
              applicationStatus: 'PENDING_APPROVAL',
              onboardingStatus: 'PENDING_APPROVAL',
              createdAt: nowIso,
              updatedAt: nowIso,
            },
            { merge: true }
          ),
          setDoc(
            doc(db, 'inquiries', inquiryId),
            {
              type: 'SCHOOL_PARTNERSHIP_PROPOSAL',
              applicantUid: uid,
              schoolName: form.schoolName.trim(),
              name: form.name.trim(),
              email: normalizedEmail,
              phone: form.phone.trim(),
              role: form.role,
              address: form.address.trim(),
              addressCity: form.addressCity.trim(),
              state: form.state,
              locationSummary,
              deliveryTier: form.deliveryTier,
              estimatedStudents: form.estimatedStudents,
              preferredDays: form.preferredDays.trim(),
              targetClasses: selectedClasses,
              programIds: selectedPrograms,
              programsOfInterest: selectedTitles,
              additionalRequirements: form.additionalRequirements.trim(),
              otherRelevantInfo: form.additionalRequirements.trim(),
              message:
                form.additionalRequirements.trim() ||
                `School Partnership Application from ${form.schoolName.trim()}`,
              applicationStatus: 'PENDING_APPROVAL',
              onboardingStatus: 'PENDING_APPROVAL',
              status: 'NEW',
              source: 'school-partnership-v2',
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          ),
        ]);
      } else if (!res.ok) {
        throw new Error(data.error || 'Submission failed. Please try again.');
      }

      void recordLegalConsent({
        userId: firebaseUser.uid,
        email: normalizedEmail,
        userRole: 'school',
        consentContext: 'school_partnership',
        acceptedDocuments: ['terms_of_service', 'privacy_policy', 'refund_policy', 'schools_schedule'],
        sourceRoute: '/school-partnership',
      });

      sessionStorage.setItem('userRole', 'school');
      setSubmittedEmail(normalizedEmail);
      setSubmitted(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit partnership application.');
    } finally {
      setSubmitting(false);
    }
  };

  // Shared typographic and control styles for uniform input heights, spacing, and contrast in both Light and Dark themes
  const labelClass = 'block text-sm font-medium text-slate-800 dark:text-slate-200 mb-1.5';
  const inputClass =
    'w-full h-11 px-3.5 rounded-lg bg-white dark:bg-[#0B0F17] border border-slate-300 dark:border-slate-800 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-red-600 dark:focus:border-red-500 focus:outline-none focus:ring-2 focus:ring-red-600/15 transition-colors';

  const renderThemeToggle = () => (
    <div
      className="inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
      role="group"
      aria-label="Theme appearance toggle"
    >
      <button
        type="button"
        onClick={() => setTheme('light')}
        aria-pressed={!isDark}
        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
          !isDark
            ? 'bg-white text-slate-900 shadow-sm border border-slate-200/80'
            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
        }`}
      >
        <Sun size={14} />
        <span>Light</span>
      </button>
      <button
        type="button"
        onClick={() => setTheme('dark')}
        aria-pressed={isDark}
        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
          isDark
            ? 'bg-slate-800 text-white shadow-sm border border-slate-700'
            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
        }`}
      >
        <Moon size={14} />
        <span>Dark</span>
      </button>
    </div>
  );

  if (submitted) {
    return (
      <div className="min-h-screen bg-white dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 flex flex-col justify-center px-4 py-24 transition-colors">
        <div className="max-w-xl w-full mx-auto space-y-4">
          <div className="flex justify-end">{renderThemeToggle()}</div>
          <div className="bg-white dark:bg-[#111622] border border-slate-200 dark:border-slate-800 rounded-2xl p-8 md:p-10 text-center space-y-6 shadow-sm">
            <div className="w-14 h-14 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 flex items-center justify-center mx-auto text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 size={30} />
            </div>
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-400">
                Application Status: Pending Approval
              </p>
              <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                School Account Created &amp; Application Submitted
              </h1>
            </div>
            <p className="text-slate-600 dark:text-slate-400 text-sm leading-relaxed">
              Thank you, <strong className="text-slate-900 dark:text-white">{form.name}</strong>. Your
              school administrator account (
              <strong className="text-slate-900 dark:text-white">{submittedEmail}</strong>) for{' '}
              <strong className="text-slate-900 dark:text-white">{form.schoolName}</strong> has been
              created and your partnership application is now{' '}
              <strong className="text-amber-700 dark:text-amber-300">Pending Approval</strong>.
            </p>
            <div className="p-5 rounded-xl bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 text-left text-xs text-slate-600 dark:text-slate-300 space-y-2.5">
              <div className="font-semibold text-slate-900 dark:text-white uppercase tracking-wider text-[11px]">
                Next steps
              </div>
              <p>1. Our Partnerships &amp; Curriculum Directorate reviews your requested programmes and class cohorts.</p>
              <p>2. Once approved, your school programmes and term billing invoice are configured in your portal.</p>
              <p>3. Complete your initial programme payment in the Billing Center to activate learner onboarding, assessments, and labs.</p>
            </div>
            <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => navigate('/portal/school')}
                className="w-full sm:w-auto h-11 px-6 rounded-lg bg-red-600 hover:bg-red-700 dark:bg-red-600 dark:hover:bg-red-500 text-white font-semibold text-sm transition-colors inline-flex items-center justify-center gap-2"
              >
                <span>Open School Portal</span>
                <ArrowRight size={16} />
              </button>
              <Link
                to="/"
                className="w-full sm:w-auto h-11 px-6 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-semibold text-sm transition-colors inline-flex items-center justify-center"
              >
                Return to Homepage
              </Link>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-white dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100 pt-24 pb-24 px-4 sm:px-6 transition-colors">
      <div className="max-w-4xl mx-auto space-y-10">
        {/* Top Utility & Theme Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-6 border-b border-slate-200 dark:border-slate-800">
          <div className="text-xs font-semibold uppercase tracking-widest text-slate-500 dark:text-slate-400">
            Institutional Technology &amp; Creative Arts Partnership
          </div>
          <div className="flex items-center justify-between sm:justify-end gap-4">
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Already registered?{' '}
              <Link
                to="/portal/login"
                className="text-red-600 dark:text-red-400 hover:underline font-semibold"
              >
                Sign in to School Portal
              </Link>
            </p>
            {renderThemeToggle()}
          </div>
        </div>

        {/* Minimalist Editorial Header */}
        <header className="space-y-3 max-w-3xl">
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white leading-tight">
            School Partnership Application &amp; Administrator Registration
          </h1>
          <p className="text-slate-600 dark:text-slate-400 text-sm sm:text-base leading-relaxed">
            Register your institution, select your target programmes and learner classes, and create
            your School Administrator portal account in one streamlined process.
          </p>
        </header>

        {/* Minimalist 3-Step Onboarding Strip */}
        <div className="grid grid-cols-1 md:grid-cols-3 border border-slate-200 dark:border-slate-800 rounded-xl bg-slate-50/60 dark:bg-[#111622] divide-y md:divide-y-0 md:divide-x divide-slate-200 dark:divide-slate-800">
          {[
            {
              step: '01',
              title: 'Register & Apply',
              desc: 'Create your administrator account and submit your requested programmes and grades.',
            },
            {
              step: '02',
              title: 'Programme Approval',
              desc: 'Our academic team configures your approved programmes, cohorts, and termly billing.',
            },
            {
              step: '03',
              title: 'Billing & Activation',
              desc: 'Complete programme payment in your Billing Center to unlock onboarding and labs.',
            },
          ].map((item) => (
            <div key={item.step} className="p-5 space-y-1.5">
              <div className="flex items-center gap-2.5">
                <span className="text-xs font-bold tracking-wider text-red-600 dark:text-red-400 font-mono">
                  {item.step}
                </span>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  {item.title}
                </h2>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                {item.desc}
              </p>
            </div>
          ))}
        </div>

        {/* Required Fields Legend */}
        <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
          <span>Complete all three sections below to submit your school application.</span>
          <span>
            Fields marked with <strong className="text-red-600 dark:text-red-400">*</strong> are required
          </span>
        </div>

        {/* Main Application Form */}
        <form onSubmit={handleSubmit} className="space-y-8" noValidate>
          {error && (
            <div
              role="alert"
              className="p-4 rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 text-red-700 dark:text-red-300 text-sm font-medium flex items-start gap-3"
            >
              <AlertCircle size={18} className="shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
              <span>{error}</span>
            </div>
          )}

          {/* =================================================================
              SECTION 01: Institutional & Administrator Information
              ================================================================= */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] overflow-hidden shadow-sm">
            <div className="px-6 py-5 sm:px-8 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/50 flex items-start sm:items-center justify-between gap-4">
              <div className="flex items-start sm:items-center gap-4">
                <span className="w-10 h-10 rounded-lg bg-slate-900 dark:bg-red-600 text-white font-bold text-sm flex items-center justify-center shrink-0 font-mono">
                  01
                </span>
                <div>
                  <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                    Institutional &amp; Administrator Information
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Official school profile, primary contact person, and campus location details.
                  </p>
                </div>
              </div>
              <span className="hidden sm:inline-block text-xs font-medium text-slate-500 dark:text-slate-400 shrink-0">
                Section 1 of 3
              </span>
            </div>

            <div className="p-6 sm:p-8">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-5">
                <div>
                  <label htmlFor="sp-school-name" className={labelClass}>
                    Full School / Institution Name
                    <RequiredMark />
                  </label>
                  <input
                    id="sp-school-name"
                    required
                    value={form.schoolName}
                    onChange={(e) => setForm({ ...form, schoolName: e.target.value })}
                    placeholder="e.g. Royal Crest International Academy"
                    className={inputClass}
                  />
                </div>

                <div>
                  <label htmlFor="sp-admin-name" className={labelClass}>
                    School Administrator Full Name
                    <RequiredMark />
                  </label>
                  <input
                    id="sp-admin-name"
                    required
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="e.g. Dr. Mrs. Adewale Johnson"
                    className={inputClass}
                  />
                </div>

                <div>
                  <label htmlFor="sp-admin-email" className={labelClass}>
                    Administrator Official Email Address
                    <RequiredMark />
                  </label>
                  <input
                    id="sp-admin-email"
                    required
                    type="email"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    placeholder="admin@royalcrestacademy.edu.ng"
                    className={inputClass}
                  />
                </div>

                <div>
                  <label htmlFor="sp-admin-phone" className={labelClass}>
                    Phone / WhatsApp Number
                    <RequiredMark />
                  </label>
                  <input
                    id="sp-admin-phone"
                    required
                    type="tel"
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    placeholder="+234 803 000 0000"
                    className={inputClass}
                  />
                </div>

                <div>
                  <label htmlFor="sp-admin-role" className={labelClass}>
                    Administrator Position / Role
                    <RequiredMark />
                  </label>
                  <select
                    id="sp-admin-role"
                    value={form.role}
                    onChange={(e) => setForm({ ...form, role: e.target.value })}
                    className={inputClass}
                  >
                    <option>Principal / School Owner</option>
                    <option>Proprietor / Director</option>
                    <option>Vice Principal / Head of Academics</option>
                    <option>ICT Coordinator / STEM Lead</option>
                    <option>Administrator / Bursar</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="sp-estimated-learners" className={labelClass}>
                    Estimated Number of Learners
                    <RequiredMark />
                  </label>
                  <select
                    id="sp-estimated-learners"
                    value={form.estimatedStudents}
                    onChange={(e) => setForm({ ...form, estimatedStudents: e.target.value })}
                    className={inputClass}
                  >
                    <option>Under 50 Students</option>
                    <option>50 - 150 Students</option>
                    <option>150 - 300 Students</option>
                    <option>300 - 500 Students</option>
                    <option>500+ Students</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="sp-street-address" className={labelClass}>
                    School Street Address
                    <RequiredMark />
                  </label>
                  <input
                    id="sp-street-address"
                    required
                    value={form.address}
                    onChange={(e) => setForm({ ...form, address: e.target.value })}
                    placeholder="e.g. 14 Admiralty Way, Lekki Phase 1"
                    className={inputClass}
                  />
                </div>

                <div>
                  <label htmlFor="sp-city" className={labelClass}>
                    City / Town / LGA
                    <RequiredMark />
                  </label>
                  <input
                    id="sp-city"
                    required
                    value={form.addressCity}
                    onChange={(e) => setForm({ ...form, addressCity: e.target.value })}
                    placeholder="e.g. Lekki, Eti-Osa"
                    className={inputClass}
                  />
                </div>

                <div>
                  <label htmlFor="sp-state" className={labelClass}>
                    State / Region
                    <RequiredMark />
                  </label>
                  <select
                    id="sp-state"
                    value={form.state}
                    onChange={(e) => setForm({ ...form, state: e.target.value })}
                    className={inputClass}
                  >
                    {NIGERIAN_STATES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="sp-preferred-days" className={labelClass}>
                    Preferred Days &amp; Programme Schedule
                  </label>
                  <input
                    id="sp-preferred-days"
                    value={form.preferredDays}
                    onChange={(e) => setForm({ ...form, preferredDays: e.target.value })}
                    placeholder="e.g. Tuesdays & Thursdays (10:00 AM - 2:00 PM)"
                    className={inputClass}
                  />
                </div>
              </div>
            </div>
          </section>

          {/* =================================================================
              SECTION 02: Requested Programmes, Delivery Model & Target Classes
              ================================================================= */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] overflow-hidden shadow-sm">
            <div className="px-6 py-5 sm:px-8 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/50 flex items-start sm:items-center justify-between gap-4">
              <div className="flex items-start sm:items-center gap-4">
                <span className="w-10 h-10 rounded-lg bg-slate-900 dark:bg-red-600 text-white font-bold text-sm flex items-center justify-center shrink-0 font-mono">
                  02
                </span>
                <div>
                  <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                    Requested Programmes, Delivery Model &amp; Target Classes
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Choose the curriculum tracks, participating grades, and delivery format for your learners.
                  </p>
                </div>
              </div>
              <span className="hidden sm:inline-block text-xs font-medium text-slate-500 dark:text-slate-400 shrink-0">
                Section 2 of 3
              </span>
            </div>

            <div className="p-6 sm:p-8 space-y-8">
              {/* Requested Programmes (Two-column desktop arrangement, single-column mobile) */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-sm font-medium text-slate-800 dark:text-slate-200">
                    Select Requested Programme(s)
                    <RequiredMark />
                  </label>
                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    {selectedPrograms.length} selected
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {programs.map((p) => {
                    const active = selectedPrograms.includes(p.id);
                    return (
                      <button
                        type="button"
                        key={p.id}
                        onClick={() => toggleProgram(p.id)}
                        aria-pressed={active}
                        className={`w-full min-h-[46px] text-left px-4 py-2.5 rounded-lg border text-sm font-medium transition-colors flex items-center justify-between gap-3 ${
                          active
                            ? 'bg-red-50/80 dark:bg-red-500/15 border-red-600 dark:border-red-500 text-slate-900 dark:text-white'
                            : 'bg-white dark:bg-[#0B0F17] border-slate-300 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-400 dark:hover:border-slate-700'
                        }`}
                      >
                        <span className="leading-snug">{p.title}</span>
                        <span
                          className={`w-5 h-5 rounded flex items-center justify-center shrink-0 transition-colors ${
                            active
                              ? 'bg-red-600 text-white border border-red-600'
                              : 'border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900'
                          }`}
                        >
                          {active && <Check size={13} strokeWidth={3} />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Target Learner Classes / Grades */}
              <div className="space-y-3 pt-6 border-t border-slate-200 dark:border-slate-800">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div>
                    <label className="text-sm font-medium text-slate-800 dark:text-slate-200">
                      Target Learner Classes / Grades
                      <RequiredMark />
                    </label>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {selectedClasses.length} class{selectedClasses.length === 1 ? '' : 'es'} selected
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => selectClassGroup('primary')}
                      className="px-2.5 py-1.5 rounded-md bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 transition-colors"
                    >
                      Grade 1–6
                    </button>
                    <button
                      type="button"
                      onClick={() => selectClassGroup('junior')}
                      className="px-2.5 py-1.5 rounded-md bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 transition-colors"
                    >
                      Grade 7–9
                    </button>
                    <button
                      type="button"
                      onClick={() => selectClassGroup('senior')}
                      className="px-2.5 py-1.5 rounded-md bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 transition-colors"
                    >
                      Grade 10–12
                    </button>
                    <button
                      type="button"
                      onClick={() => selectClassGroup('all')}
                      className="px-2.5 py-1.5 rounded-md bg-red-50 hover:bg-red-100 dark:bg-red-500/15 dark:hover:bg-red-500/25 text-xs font-semibold text-red-700 dark:text-red-300 transition-colors"
                    >
                      Select All
                    </button>
                    {selectedClasses.length > 0 && (
                      <button
                        type="button"
                        onClick={() => selectClassGroup('clear')}
                        className="px-2.5 py-1.5 rounded-md text-xs font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 transition-colors"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 md:grid-cols-5 gap-2.5">
                  {CANONICAL_CLASSES.map((cls) => {
                    const checked = selectedClasses.includes(cls);
                    return (
                      <button
                        key={cls}
                        type="button"
                        onClick={() => toggleClass(cls)}
                        aria-pressed={checked}
                        className={`h-11 px-3.5 rounded-lg border text-xs font-medium transition-colors flex items-center justify-between gap-2 ${
                          checked
                            ? 'bg-red-50/80 dark:bg-red-500/15 border-red-600 dark:border-red-500 text-slate-900 dark:text-white'
                            : 'bg-white dark:bg-[#0B0F17] border-slate-300 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-400 dark:hover:border-slate-700'
                        }`}
                      >
                        <span className="truncate">{cls}</span>
                        <span
                          className={`w-4 h-4 rounded flex items-center justify-center shrink-0 ${
                            checked
                              ? 'bg-red-600 text-white'
                              : 'border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900'
                          }`}
                        >
                          {checked && <Check size={11} strokeWidth={3} />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Delivery Model & Additional Requirements (Two-column desktop arrangement) */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-5 pt-6 border-t border-slate-200 dark:border-slate-800">
                <div>
                  <label htmlFor="sp-delivery-model" className={labelClass}>
                    Preferred Delivery Model
                    <RequiredMark />
                  </label>
                  <select
                    id="sp-delivery-model"
                    value={form.deliveryTier}
                    onChange={(e) => setForm({ ...form, deliveryTier: e.target.value })}
                    className={inputClass}
                  >
                    <option>Full Co-Curricular Integration (On-Site Tutors)</option>
                    <option>After-School Club / Weekend Academy</option>
                    <option>Hybrid / Virtual Instructor-Led Lab</option>
                    <option>Train-the-Trainer &amp; Curriculum Licensing</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="sp-additional-reqs" className={labelClass}>
                    Additional Requirements &amp; Computer Lab Setup
                  </label>
                  <input
                    id="sp-additional-reqs"
                    value={form.additionalRequirements}
                    onChange={(e) => setForm({ ...form, additionalRequirements: e.target.value })}
                    placeholder="Lab capacity, internet availability, or curriculum notes..."
                    className={inputClass}
                  />
                </div>
              </div>
            </div>
          </section>

          {/* =================================================================
              SECTION 03: School Administrator Portal Account Credentials
              ================================================================= */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111622] overflow-hidden shadow-sm">
            <div className="px-6 py-5 sm:px-8 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/50 flex items-start sm:items-center justify-between gap-4">
              <div className="flex items-start sm:items-center gap-4">
                <span className="w-10 h-10 rounded-lg bg-slate-900 dark:bg-red-600 text-white font-bold text-sm flex items-center justify-center shrink-0 font-mono">
                  03
                </span>
                <div>
                  <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                    School Administrator Portal Account Credentials
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Create a password to sign in to the School Administrator Portal with{' '}
                    <strong className="text-slate-800 dark:text-slate-200">
                      {form.email || 'your official email address'}
                    </strong>
                    .
                  </p>
                </div>
              </div>
              <span className="hidden sm:inline-block text-xs font-medium text-slate-500 dark:text-slate-400 shrink-0">
                Section 3 of 3
              </span>
            </div>

            <div className="p-6 sm:p-8 space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-5">
                <div>
                  <label htmlFor="sp-password" className={labelClass}>
                    Create Administrator Password
                    <RequiredMark />
                  </label>
                  <div className="relative">
                    <input
                      id="sp-password"
                      required
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={form.password}
                      onChange={(e) => setForm({ ...form, password: e.target.value })}
                      placeholder="Minimum 8 characters"
                      className={`${inputClass} pr-11`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 p-1"
                      aria-label="Toggle password visibility"
                    >
                      {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </div>

                <div>
                  <label htmlFor="sp-confirm-password" className={labelClass}>
                    Confirm Administrator Password
                    <RequiredMark />
                  </label>
                  <div className="relative">
                    <input
                      id="sp-confirm-password"
                      required
                      type={showConfirmPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={form.confirmPassword}
                      onChange={(e) => setForm({ ...form, confirmPassword: e.target.value })}
                      placeholder="Re-enter your password"
                      className={`${inputClass} pr-11`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword((v) => !v)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 p-1"
                      aria-label="Toggle confirm password visibility"
                    >
                      {showConfirmPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </div>
              </div>

              {/* Minimalist Password Requirements Checklist */}
              <div className="grid grid-cols-1 sm:grid-cols-3 md:grid-cols-5 gap-2.5 pt-1">
                {[
                  { ok: passwordChecks.minLength, label: '8+ characters' },
                  { ok: passwordChecks.hasUppercase, label: 'Uppercase letter' },
                  { ok: passwordChecks.hasLowercase, label: 'Lowercase letter' },
                  { ok: passwordChecks.hasNumberOrSymbol, label: 'Number or symbol' },
                  { ok: passwordChecks.matches, label: 'Passwords match' },
                ].map((rule, idx) => (
                  <div
                    key={idx}
                    className={`px-3 py-2 rounded-lg border text-xs font-medium flex items-center gap-2 transition-colors ${
                      rule.ok
                        ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                        : 'bg-slate-50 dark:bg-[#0B0F17] border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    <span
                      className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] shrink-0 ${
                        rule.ok
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-200 dark:bg-slate-800 text-slate-500'
                      }`}
                    >
                      {rule.ok ? <Check size={10} strokeWidth={3} /> : '•'}
                    </span>
                    <span className="truncate">{rule.label}</span>
                  </div>
                ))}
              </div>
            </div>
          </section>

          <FormPrivacyNotice variant="school" />

          {/* =================================================================
              PROMINENT SUBMISSION FOOTER
              ================================================================= */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-[#111622] p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-5">
            <div className="space-y-1">
              <p className="text-sm font-semibold text-slate-900 dark:text-white">
                Ready to submit your school partnership application?
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Your administrator account will be created immediately and your application routed for approval.
              </p>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full sm:w-auto sm:min-w-[320px] h-12 px-7 rounded-xl bg-red-600 hover:bg-red-700 dark:bg-red-600 dark:hover:bg-red-500 disabled:opacity-50 text-white font-semibold text-sm flex items-center justify-center gap-2.5 transition-colors shadow-sm cursor-pointer shrink-0"
            >
              <span>
                {submitting
                  ? 'Creating Account & Submitting...'
                  : 'Create School Account & Submit Application'}
              </span>
              <ArrowRight size={16} />
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default SchoolPartnershipV2;
