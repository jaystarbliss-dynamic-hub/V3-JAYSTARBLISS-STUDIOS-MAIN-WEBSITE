import React, { useState, useEffect } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { 
  Sun, Moon, CheckCircle2, Users, GraduationCap, 
  User, Phone, Mail, Lock, BookOpen, 
  ArrowLeft, ArrowRight, Award, Calendar,
  Clock, MapPin, Eye, EyeOff, Check,
  ShieldCheck, AlertCircle, HelpCircle
} from 'lucide-react';
import { auth, db } from '../lib/firebase';
import { createUserWithEmailAndPassword, sendEmailVerification, updateProfile } from 'firebase/auth';
import { collection, addDoc, doc, setDoc, serverTimestamp, getDoc, deleteDoc } from 'firebase/firestore';
import {
  buildCanonicalTutorApplicationPayload,
} from '../lib/tutorDirectory';
import { useTheme } from '../hooks/useTheme';
import SEO from '../components/ui/SEO';
import { JaystarblissIcon } from '../components/common/JaystarblissLogo';
import { useStandalonePWA } from '../utils/pwa';
import { useToast } from '../contexts/ToastContext';
import CyberLiquidButton from '../components/portal/CyberLiquidButton';
import portalWallpaper from '../assets/jdi login bg.png';
import {
  type ProgramRecord,
  fetchAllProgramsMap,
  getProgramBreadcrumbs,
  isProgramPubliclyEnrollable,
} from '../lib/programHierarchy';
import { submitStudentProgrammeApplication } from '../lib/programmeEnrollments';
import { dispatchActionableAlert } from '../lib/adminAlertDispatcher';
import {
  buildPortalProgramExplorePath,
  clearPortalReturnDestination,
  resolveProgramSlug,
  savePortalReturnDestination,
} from '../lib/sharing';
import {
  REGISTRATION_PROGRAM_CATEGORIES,
  buildGoalGuidanceForPrograms,
  resolveProgramCategoryLabel,
  type RegistrationProgramCategoryId,
} from '../lib/registrationCatalog';
import { buildInitialIndividualStudentOnboardingFields } from '../lib/individualOnboarding';
import { recordLegalConsent, submitNewsletterSubscription } from '../lib/legalConsent';
import { LEGAL_POLICY_VERSION } from '../lib/legalDocuments';
import './Portal.css';
import './SecurePortalTheme.css';

type RegisterMode = 'parent' | 'student' | 'tutor';
type StepKey = 'role' | 'basic' | 'details' | 'security';

import {
  INDEPENDENT_STUDENT_EDUCATION_LEVELS,
  resolveStudentEducationStage,
} from '../lib/classes';
import {
  checkUsernameAvailability,
  claimGlobalUsername,
  normalizeUsername,
} from '../lib/usernameRegistry';

const QUALIFICATIONS = [
  'B.Sc / B.Eng in Computer Science / Engineering',
  'B.Ed / Certified Education Specialist',
  'M.Sc / Postgraduate Degree',
  'HND / Higher National Diploma',
  'Professional Coding & Technology Instructor',
  'Undergraduate / Student Mentor',
  'Self-Taught Senior Software Engineer'
];

const DAYS_OPTIONS = [
  '1–2 Days per Week (Part-time / Weekday Evenings)',
  '3–4 Days per Week (Standard Cohort)',
  '5 Days per Week (Full-Time Academic Instructor)',
  'Weekends Only (Saturday & Sunday Intensive)'
];

const TIME_SLOTS = [
  'Morning Slots (8:00 AM – 12:00 PM)',
  'Afternoon Slots (12:00 PM – 4:00 PM)',
  'Evening Slots (4:00 PM – 8:00 PM)',
  'Flexible / Open Availability'
];

const Register: React.FC = () => {
  const { toast } = useToast();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const isStandalone = useStandalonePWA();
  
  const [mode, setMode] = useState<RegisterMode>('parent');
  const [currentStepIndex, setCurrentStepIndex] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [slideDirection, setSlideDirection] = useState<'forward' | 'backward'>('forward');
  
  // Passwords visibility
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  // Common Fields
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [usernameEdited, setUsernameEdited] = useState(false);
  const [checkingUsername, setCheckingUsername] = useState(false);
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  
  // Security
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [agreeTerms, setAgreeTerms] = useState(false);
  const [guardianAuthorityAttested, setGuardianAuthorityAttested] = useState(false);
  const [marketingOptIn, setMarketingOptIn] = useState(false);
  const [studentMediaOptIn, setStudentMediaOptIn] = useState(false);
  const [showTermsModal, setShowTermsModal] = useState(false);
  
  // Parent Fields
  const [childrenCount, setChildrenCount] = useState('1 Child');
  const [parentNotes, setParentNotes] = useState('');
  
  // Student & Programme Fields
  const [studentClass, setStudentClass] = useState<string>(INDEPENDENT_STUDENT_EDUCATION_LEVELS[0]);
  const [parentPhone, setParentPhone] = useState('');
  const [selectedCategories, setSelectedCategories] = useState<RegistrationProgramCategoryId[]>([]);
  const [selectedSubjects, setSelectedSubjects] = useState<string[]>([]);
  const [studentGoals, setStudentGoals] = useState('');

  // Age calculation helper
  const calculateAge = (dobString: string): number => {
    if (!dobString) return 0;
    const birthDate = new Date(dobString);
    if (isNaN(birthDate.getTime())) return 0;
    const today = new Date();
    let age = today.getFullYear() - birthDate.getFullYear();
    const m = today.getMonth() - birthDate.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < birthDate.getDate())) {
      age--;
    }
    return age;
  };

  // Tutor Specific Fields
  const [location, setLocation] = useState('');
  const [qualification, setQualification] = useState(QUALIFICATIONS[0]);
  const [cvUrl, setCvUrl] = useState('');
  const [experienceYears, setExperienceYears] = useState('1–3 Years');
  const [daysPerWeek, setDaysPerWeek] = useState(DAYS_OPTIONS[1]);
  const [timeSlot, setTimeSlot] = useState(TIME_SLOTS[2]);
  const [expectedSalary, setExpectedSalary] = useState('');
  const [tutorBio, setTutorBio] = useState('');

  // Programme interest carried from external programme link
  const [preselectedProgram, setPreselectedProgram] = useState<ProgramRecord | null>(null);
  const [preselectedBreadcrumb, setPreselectedBreadcrumb] = useState<string>('');

  // URL mode & programme preselection initialization
  useEffect(() => {
    const urlMode = searchParams.get('mode');
    const qProgId = searchParams.get('applyProgram') || searchParams.get('programId');
    const qProgSlug = searchParams.get('programSlug');
    const qReturnTo = searchParams.get('returnTo');

    if (qReturnTo) {
      savePortalReturnDestination(qReturnTo);
    }

    if (urlMode === 'tutor' || urlMode === 'student' || urlMode === 'parent') {
      setMode(urlMode);
      setCurrentStepIndex(1); // Skip to basic details if mode is in URL
    } else if (qProgId || qProgSlug) {
      setMode('student');
      setCurrentStepIndex(1);
    }

    if (!qProgId && !qProgSlug) return;

    let mounted = true;
    void fetchAllProgramsMap()
      .then((map) => {
        if (!mounted) return;
        const slugLower = String(qProgSlug || '').trim().toLowerCase();
        let found: ProgramRecord | undefined = qProgId ? map.get(qProgId) : undefined;
        if (!found && slugLower) {
          for (const p of map.values()) {
            if (p.slug.toLowerCase() === slugLower || p.id.toLowerCase() === slugLower) {
              found = p;
              break;
            }
          }
        }
        if (found && isProgramPubliclyEnrollable(found)) {
          setPreselectedProgram(found);
          const crumbs = getProgramBreadcrumbs(found.id, map);
          setPreselectedBreadcrumb(crumbs.map((c) => c.title).join(' › '));
          const rootLower = String(crumbs[0]?.title || found.primaryRootKey || found.title).toLowerCase();
          let matchedCategory: RegistrationProgramCategoryId | null = null;
          if (rootLower.includes('music')) matchedCategory = 'music';
          else if (rootLower.includes('art') || rootLower.includes('design')) matchedCategory = 'digital-arts';
          else if (rootLower.includes('academic')) matchedCategory = 'academic';
          else if (rootLower.includes('tech') || rootLower.includes('code') || rootLower.includes('robotics')) {
            matchedCategory = 'technology';
          }
          if (matchedCategory) {
            setSelectedCategories((prev) =>
              prev.includes(matchedCategory!) ? prev : [...prev, matchedCategory!]
            );
          }
          setSelectedSubjects((prev) =>
            prev.includes(found!.title) ? prev : [found!.title, ...prev]
          );
        }
      })
      .catch(() => undefined);

    return () => {
      mounted = false;
    };
  }, [searchParams]);

  // Steps definition
  const steps: { key: StepKey; title: string; subtitle: string }[] = [
    { key: 'role', title: 'Account Type', subtitle: 'Choose profile' },
    { key: 'basic', title: 'Basic Info', subtitle: 'Contact details' },
    { key: 'details', title: mode === 'parent' ? 'Learner Scope' : mode === 'student' ? 'Programmes & Goals' : 'Specialization', subtitle: 'Preferences' },
    { key: 'security', title: 'Password & Finish', subtitle: 'Final setup' },
  ];

  // Programme category & track toggling
  const handleCategoryToggle = (catId: RegistrationProgramCategoryId) => {
    setSelectedCategories((prev) => {
      if (prev.includes(catId)) {
        const cat = REGISTRATION_PROGRAM_CATEGORIES.find((c) => c.id === catId);
        if (cat) {
          setSelectedSubjects((subPrev) =>
            subPrev.filter((s) => !cat.tracks.includes(s))
          );
        }
        return prev.filter((id) => id !== catId);
      }
      return [...prev, catId];
    });
  };

  const handleSubjectToggle = (subj: string) => {
    setSelectedSubjects((prev) =>
      prev.includes(subj) ? prev.filter((s) => s !== subj) : [...prev, subj]
    );
  };

  const resolvedSelectedProgramSubjects = Array.from(
    new Set([
      ...selectedCategories.map((catId) => resolveProgramCategoryLabel(catId)),
      ...selectedSubjects,
    ])
  );

  const goalGuidance = buildGoalGuidanceForPrograms(selectedCategories);

  // Password strength
  const getPasswordStrength = (pw: string) => {
    let score = 0;
    if (pw.length >= 8) score++;
    if (/[A-Z]/.test(pw)) score++;
    if (/[0-9]/.test(pw)) score++;
    if (/[^A-Za-z0-9]/.test(pw)) score++;
    return score;
  };
  const pwScore = getPasswordStrength(password);
  const pwLabels = ['Too Weak', 'Fair', 'Good', 'Strong'];
  const pwColors = ['#ef4444', '#f59e0b', '#3b82f6', '#10b981'];

  // Role selector click
  const handleSelectRole = (selectedRole: RegisterMode) => {
    setMode(selectedRole);
    setSlideDirection('forward');
    setError('');
    setCurrentStepIndex(1);
  };

  // Step validation
  const validateCurrentStep = (): boolean => {
    setError('');
    const stepKey = steps[currentStepIndex].key;

    if (stepKey === 'role') {
      return true;
    }

    if (stepKey === 'basic') {
      if (!fullName.trim()) {
        setError('Please enter your full name.');
        return false;
      }
      const cleanUname = normalizeUsername(username || email.split('@')[0] || fullName);
      if (!cleanUname || cleanUname.length < 3) {
        setError('Please choose a valid username (at least 3 characters).');
        return false;
      }
      if (!email.trim() || !/\S+@\S+\.\S+/.test(email)) {
        setError('Please enter a valid email address.');
        return false;
      }
      if (!phone.trim() || phone.replace(/[^0-9]/g, '').length < 8) {
        setError('Please enter a valid phone number (at least 8 digits).');
        return false;
      }
      if (mode === 'student') {
        if (!dateOfBirth) {
          setError('Please provide your date of birth.');
          return false;
        }
        const age = calculateAge(dateOfBirth);
        if (age < 18) {
          setError('Access denied: You must be at least 18 years old to create an Independent Student account. Students under 18 must be registered through a Parent or Guardian account.');
          return false;
        }
      }
      return true;
    }

    if (stepKey === 'details') {
      if (mode === 'student') {
        if (selectedCategories.length === 0 && selectedSubjects.length === 0) {
          setError('Please select at least one programme you would like to master.');
          return false;
        }
      }
      if (mode === 'tutor') {
        if (selectedCategories.length === 0 && selectedSubjects.length === 0) {
          setError('Please select at least one programme or track you can teach.');
          return false;
        }
        if (!expectedSalary.trim()) {
          setError('Please specify your expected remuneration or rate.');
          return false;
        }
      }
      return true;
    }

    if (stepKey === 'security') {
      const cleanUname = normalizeUsername(username || email.split('@')[0] || fullName);
      if (!cleanUname || cleanUname.length < 3) {
        setError('Please enter a valid username (at least 3 characters).');
        return false;
      }
      if (password.length < 8) {
        setError('Password must be at least 8 characters long.');
        return false;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match. Please verify.');
        return false;
      }
      if (!agreeTerms) {
        setError('Please accept the Terms of Service, Privacy Policy, and Refund Policy to proceed.');
        return false;
      }
      if (mode === 'parent' && !guardianAuthorityAttested) {
        setError('Please confirm that you have legal parental or guardian authority to enrol minors.');
        return false;
      }
      return true;
    }

    return true;
  };

  const handleNext = async () => {
    if (!validateCurrentStep()) return;
    if (steps[currentStepIndex].key === 'basic') {
      const candidateUname = normalizeUsername(username || email.split('@')[0] || fullName);
      setCheckingUsername(true);
      try {
        const availability = await checkUsernameAvailability(candidateUname);
        if (!availability.available) {
          const msg = availability.reason || `The username "@${candidateUname}" is already taken. Please pick another username.`;
          setError(msg);
          toast.error(msg);
          return;
        }
        setUsername(availability.cleanUsername);
      } finally {
        setCheckingUsername(false);
      }
    }
    setSlideDirection('forward');
    setCurrentStepIndex(prev => Math.min(prev + 1, steps.length - 1));
  };

  const handleBack = () => {
    setError('');
    setSlideDirection('backward');
    setCurrentStepIndex(prev => Math.max(prev - 1, 0));
  };

  const notifyAdminsOfRegistration = async (user: import('firebase/auth').User) => {
    try {
      const token = await user.getIdToken();
      const response = await fetch('/.netlify/functions/admin-registration-notification', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });
      if (!response.ok) console.warn('Admin registration notification was not dispatched.');
    } catch (error) {
      // Registration must succeed even if the notification service is temporarily unavailable.
      console.warn('Admin registration notification unavailable:', error);
    }
  };

  // Form submission
  const handleSubmit = async () => {
    if (!validateCurrentStep()) return;
    setLoading(true);
    setError('');
    setSuccess('');

    const cleanUname = normalizeUsername(username || email.split('@')[0] || fullName);
    const unameCheck = await checkUsernameAvailability(cleanUname);
    if (!unameCheck.available) {
      const msg = unameCheck.reason || `The username "@${cleanUname}" is already taken. Please pick another username.`;
      setError(msg);
      toast.error(msg);
      setLoading(false);
      return;
    }

    if (mode === 'parent') {
      try {
        const cred = await createUserWithEmailAndPassword(auth, email.trim().toLowerCase(), password);
        await sendEmailVerification(cred.user).catch(() => undefined);
        
        let finalRole = email.trim().toLowerCase() === 'johnrufai242@gmail.com' ? 'super_admin' : 'parent';
        try {
          const inviteDocRef = doc(db, 'invites', email.trim().toLowerCase());
          const inviteSnap = await getDoc(inviteDocRef);
          if (inviteSnap.exists()) {
             finalRole = inviteSnap.data().role.toLowerCase();
             await deleteDoc(inviteDocRef);
          }
        } catch (err) {
          console.error('Invite lookup error:', err);
        }
        
        const data = {
          uid: cred.user.uid,
          name: fullName.trim(),
          fullName: fullName.trim(),
          username: unameCheck.cleanUsername,
          email: email.trim().toLowerCase(),
          phone: phone.trim(),
          role: finalRole,
          isParent: true,
          accountStatus: 'ACTIVE',
          status: 'ACTIVE',
          childrenCount,
          programCategories: selectedCategories,
          preferredTracks: resolvedSelectedProgramSubjects,
          notes: parentNotes.trim(),
          children: [],
          emailVerified: false,
          onboardingTourEligible: true,
          createdAt: serverTimestamp()
        };
        
        await setDoc(doc(db, 'parents', cred.user.uid), data);
        await setDoc(doc(db, 'users', cred.user.uid), data);
        await claimGlobalUsername(unameCheck.cleanUsername, {
          ownerId: cred.user.uid,
          role: 'PARENT',
          fullName: fullName.trim(),
          email: email.trim().toLowerCase(),
        });
        await notifyAdminsOfRegistration(cred.user);

        void recordLegalConsent({
          userId: cred.user.uid,
          email: email.trim().toLowerCase(),
          userRole: 'parent',
          consentContext: 'parent_enrollment',
          acceptedDocuments: ['terms_of_service', 'privacy_policy', 'refund_policy', 'parents_schedule'],
          optionalConsents: {
            marketingEmails: marketingOptIn,
            studentMediaShowcase: studentMediaOptIn,
          },
          guardianAuthorityAttested: true,
          sourceRoute: '/register',
        });
        if (marketingOptIn) {
          void submitNewsletterSubscription({
            email: email.trim().toLowerCase(),
            marketingOptInAccepted: true,
            source: 'register_parent',
          }).catch(() => undefined);
        }
        
        sessionStorage.setItem('userId', cred.user.uid);
        sessionStorage.setItem('userRole', 'parent');
        sessionStorage.setItem('userEmail', email.trim().toLowerCase());
        sessionStorage.setItem('userName', fullName.trim());
        
        setSuccess('Account created successfully! A verification email has been sent.');
        toast.success('Account created! Welcome to Jaystarbliss Studios.');
        
        const parentNextPath = preselectedProgram
          ? buildPortalProgramExplorePath({
              role: 'parent',
              programId: preselectedProgram.id,
              programSlug: resolveProgramSlug(preselectedProgram),
            })
          : '/portal/parent';
        setTimeout(() => {
          navigate(parentNextPath);
        }, 1200);
      } catch (err: any) {
        let msg = 'Registration failed. Please try again.';
        if (err.code === 'auth/email-already-in-use') msg = 'This email is already registered. Try logging in instead.';
        if (err.code === 'auth/weak-password') msg = 'Password is too weak — use at least 8 characters.';
        if (err.code === 'auth/invalid-email') msg = 'Please enter a valid email address.';
        if (err.code === 'auth/network-request-failed') msg = 'Network error. Please check your internet connection.';
        setError(msg);
        toast.error(msg);
      } finally {
        setLoading(false);
      }
    } else if (mode === 'student') {
      let createdUser: import('firebase/auth').User | null = null;
      const reqRef = doc(collection(db, 'student_requests'));
      try {
        const cleanEmail = email.trim().toLowerCase();
        const cleanFullName = fullName.trim();
        // Create Firebase Authentication email/password account immediately
        const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
        createdUser = cred.user;
        await updateProfile(cred.user, { displayName: cleanFullName }).catch(() => undefined);
        await sendEmailVerification(cred.user).catch(() => undefined);

        const resolvedStudentStage = resolveStudentEducationStage(studentClass, {
          isIndependent: true,
          fallback: INDEPENDENT_STUDENT_EDUCATION_LEVELS[0],
        });

        const baseOnboarding = buildInitialIndividualStudentOnboardingFields({
          uid: cred.user.uid,
          studentRequestId: reqRef.id,
          fullName: cleanFullName,
          username: unameCheck.cleanUsername,
          email: cleanEmail,
          phone: phone.trim(),
          parentPhone: parentPhone.trim(),
          dateOfBirth,
          age: calculateAge(dateOfBirth),
          academicLevel: resolvedStudentStage,
          programCategories: selectedCategories,
          subjects: resolvedSelectedProgramSubjects,
          additionalInfo: studentGoals.trim(),
          interestedProgramId: preselectedProgram?.id || null,
          interestedProgramSlug: preselectedProgram ? resolveProgramSlug(preselectedProgram) : null,
          interestedProgramTitle: preselectedProgram?.title || null,
        });

        const accountDocData = {
          ...baseOnboarding,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };

        await setDoc(doc(db, 'users', cred.user.uid), accountDocData);
        await setDoc(doc(db, 'individualStudents', cred.user.uid), accountDocData);
        await setDoc(doc(db, 'students', cred.user.uid), accountDocData);
        await setDoc(reqRef, {
          ...baseOnboarding,
          studentId: cred.user.uid,
          // Keep status='pending' so the request immediately surfaces in Admin Approvals -> Student Requests
          status: 'pending',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        await claimGlobalUsername(unameCheck.cleanUsername, {
          ownerId: cred.user.uid,
          role: 'STUDENT',
          fullName: cleanFullName,
          email: cleanEmail,
        });
        await notifyAdminsOfRegistration(cred.user).catch(() => undefined);

        void recordLegalConsent({
          userId: cred.user.uid,
          email: cleanEmail,
          userRole: 'student',
          consentContext: 'registration',
          acceptedDocuments: ['terms_of_service', 'privacy_policy', 'refund_policy', 'education_schedule'],
          optionalConsents: {
            marketingEmails: marketingOptIn,
            studentMediaShowcase: studentMediaOptIn,
          },
          guardianAuthorityAttested: false,
          sourceRoute: '/register',
        });
        if (marketingOptIn) {
          void submitNewsletterSubscription({
            email: cleanEmail,
            marketingOptInAccepted: true,
            source: 'register_student',
          }).catch(() => undefined);
        }

        void dispatchActionableAlert({
          category: 'student_request',
          categoryLabel: 'New Individual Student Application',
          notificationType: 'registration',
          priority: 'high',
          title: `New Individual Student Application: ${cleanFullName}`,
          message: `${cleanFullName} (${cleanEmail}) created an individual student account and submitted an onboarding application awaiting admissions review.`,
          actionPath: '/admin/approvals?tab=students',
          actionText: 'Review Student Application',
          notifyPlatformAdmins: true,
          details: [
            { label: 'Student', value: cleanFullName },
            { label: 'Email', value: cleanEmail },
            { label: 'Academic Level', value: resolvedStudentStage },
            { label: 'Username', value: unameCheck.cleanUsername },
          ],
          senderName: cleanFullName,
          senderRole: 'Individual Student Registration',
          replyTo: cleanEmail,
          dedupeKey: `stu_req_${reqRef.id}`,
        });

        // If user registered from a programme share/details link, record their programme interest cleanly
        if (preselectedProgram) {
          await submitStudentProgrammeApplication({
            studentUid: cred.user.uid,
            studentDocId: cred.user.uid,
            studentName: cleanFullName,
            studentEmail: cleanEmail,
            studentRegistrationType: 'individual',
            programId: preselectedProgram.id,
            programSlug: preselectedProgram.slug || preselectedProgram.id,
            programTitle: preselectedProgram.title,
            parentProgramId: preselectedProgram.parentProgramId || null,
            breadcrumbPath: preselectedBreadcrumb || preselectedProgram.title,
            deliveryOption: 'PUBLIC_GROUP',
            source: 'PUBLIC_REGISTER',
          }).catch((e) => console.warn('Initial programme application creation notice:', e));
        }

        sessionStorage.setItem('userId', cred.user.uid);
        sessionStorage.setItem('userRole', 'student');
        sessionStorage.setItem('studentRegistrationType', 'individual');
        sessionStorage.setItem('studentDocId', cred.user.uid);
        sessionStorage.setItem('userEmail', cleanEmail);
        sessionStorage.setItem('userName', cleanFullName);
        sessionStorage.setItem('studentUsername', unameCheck.cleanUsername);

        clearPortalReturnDestination();
        setSuccess(
          preselectedProgram
            ? `Your student account is ready and your application for ${preselectedProgram.title} has been submitted! You now have access to your onboarding portal while admissions reviews your application.`
            : 'Your student account has been created and your application has been submitted! You now have access to your onboarding portal while our admissions team reviews your application.'
        );
        toast.success('Account created! Opening your student onboarding dashboard...');

        setTimeout(() => {
          navigate('/portal/student');
        }, 1100);
      } catch (err: any) {
        // Roll back newly created Auth user if Firestore persistence failed so no orphaned/broken account remains
        if (createdUser) {
          const rollbackUid = createdUser.uid;
          await deleteDoc(reqRef).catch(() => undefined);
          await deleteDoc(doc(db, 'students', rollbackUid)).catch(() => undefined);
          await deleteDoc(doc(db, 'individualStudents', rollbackUid)).catch(() => undefined);
          await deleteDoc(doc(db, 'users', rollbackUid)).catch(() => undefined);
          await createdUser.delete().catch(() => undefined);
        }
        let msg = 'Registration failed. Please check your details and try again.';
        if (err.code === 'auth/email-already-in-use') msg = 'This email is already registered. Try logging in instead.';
        if (err.code === 'auth/weak-password') msg = 'Password is too weak — use at least 8 characters.';
        if (err.code === 'auth/invalid-email') msg = 'Please enter a valid email address.';
        if (err.code === 'auth/network-request-failed') msg = 'Network error. Please check your internet connection.';
        setError(msg);
        toast.error(msg);
      } finally {
        setLoading(false);
      }
    } else if (mode === 'tutor') {
      try {
        const cleanEmail = email.trim().toLowerCase();
        const cleanName = fullName.trim();
        let tutorUid = '';

        if (cleanEmail && password && password.length >= 6) {
          try {
            const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
            tutorUid = cred.user.uid;
            await updateProfile(cred.user, {
              displayName: cleanName,
            }).catch(() => null);
            await setDoc(doc(db, 'users', tutorUid), {
              uid: tutorUid,
              name: cleanName,
              fullName: cleanName,
              username: unameCheck.cleanUsername,
              email: cleanEmail,
              phone: phone.trim(),
              role: 'STAFF',
              accountStatus: 'PENDING',
              status: 'PENDING',
              approvalStatus: 'pending',
              publicProfileStatus: 'PENDING_REVIEW',
              onboardingTourEligible: true,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            }, { merge: true }).catch(() => null);
            await setDoc(doc(db, 'tutors', tutorUid), {
              uid: tutorUid,
              name: cleanName,
              fullName: cleanName,
              username: unameCheck.cleanUsername,
              email: cleanEmail,
              phone: phone.trim(),
              location: location.trim(),
              qualification: qualification.trim(),
              cvUrl: cvUrl.trim(),
              programCategories: selectedCategories,
              subjects: resolvedSelectedProgramSubjects,
              experienceYears,
              daysPerWeek,
              timeSlot,
              expectedSalary: expectedSalary.trim(),
              bio: tutorBio.trim(),
              role: 'staff',
              status: 'PENDING',
              approvalStatus: 'pending',
              publicProfileStatus: 'PENDING_REVIEW',
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            }, { merge: true }).catch(() => null);
            await claimGlobalUsername(unameCheck.cleanUsername, {
              ownerId: tutorUid,
              role: 'STAFF',
              fullName: cleanName,
              email: cleanEmail,
            });
          } catch (authErr: any) {
            if (authErr?.code !== 'auth/email-already-in-use') {
              console.warn('Tutor auth account creation notice:', authErr);
            }
          }
        }

        // Submit canonical tutor application for admin review (profile portrait uploaded after approval)
        const canonicalPayload = buildCanonicalTutorApplicationPayload({
          uid: tutorUid || null,
          name: cleanName,
          email: cleanEmail,
          phone: phone.trim(),
          whatsapp: phone.trim(),
          location: location.trim(),
          subjects: resolvedSelectedProgramSubjects,
          qualification: qualification.trim(),
          experienceYears,
          daysPerWeek,
          timeSlot,
          expectedSalary: expectedSalary.trim(),
          cvUrl: cvUrl.trim(),
          bio: tutorBio.trim(),
          source: 'REGISTER_FORM',
        });

        const tutorAppRef = await addDoc(collection(db, 'tutor_applications'), {
          ...canonicalPayload,
          ...(tutorUid ? { userId: tutorUid } : {}),
          programCategories: selectedCategories,
          username: unameCheck.cleanUsername,
          createdAt: serverTimestamp(),
        });

        void dispatchActionableAlert({
          category: 'tutor_application',
          categoryLabel: 'New Tutor Application',
          notificationType: 'registration',
          priority: 'high',
          title: `New Tutor Application: ${fullName.trim()}`,
          message: `${fullName.trim()} applied as an instructor (${resolvedSelectedProgramSubjects.slice(0, 3).join(', ') || 'General'}) and is awaiting admin review.`,
          actionPath: '/admin/approvals?tab=tutors',
          actionText: 'Review Tutor Application',
          notifyPlatformAdmins: true,
          details: [
            { label: 'Applicant', value: fullName.trim() },
            { label: 'Email', value: email.trim().toLowerCase() },
            { label: 'Subjects', value: resolvedSelectedProgramSubjects.join(', ') || '—' },
          ],
          senderName: fullName.trim(),
          senderRole: 'Tutor Applicant',
          replyTo: email.trim().toLowerCase(),
          dedupeKey: `tut_app_${tutorAppRef.id}`,
        });

        void recordLegalConsent({
          email: email.trim().toLowerCase(),
          userRole: 'tutor_applicant',
          consentContext: 'tutor_application',
          acceptedDocuments: ['terms_of_service', 'privacy_policy', 'tutors_schedule'],
          optionalConsents: {
            marketingEmails: marketingOptIn,
          },
          sourceRoute: '/register',
        });
        if (marketingOptIn) {
          void submitNewsletterSubscription({
            email: email.trim().toLowerCase(),
            marketingOptInAccepted: true,
            source: 'register_tutor',
          }).catch(() => undefined);
        }

        setSuccess('Instructor Application submitted! Once approved, you will upload your profile portrait inside your tutor portal to complete onboarding.');
        toast.success('Instructor application received! Our team will review and contact you soon.');

        setTimeout(() => {
          navigate('/portal');
        }, 3000);
      } catch (err: any) {
        setError(err?.message || 'Error submitting tutor application. Please try again or contact us.');
        toast.error(err?.message || 'Error submitting tutor application. Please try again.');
        console.error('Tutor application error:', err);
      } finally {
        setLoading(false);
      }
    }
  };

  const currentStep = steps[currentStepIndex];

  return (
    <div className={`jdh-portal ${theme === 'dark' ? 'dark' : 'light'}`}>
      <div className="jdh-portal-bg-viewport" aria-hidden="true">
        <img src={portalWallpaper} alt="" />
        <div className="bg-overlay" />
      </div>
      
      <SEO 
        title="Account Registration | Jaystarbliss Studios" 
        description="Register for coding programs, software engineering tracks, robotics courses, and academic curricula at Jaystarbliss Studios." 
      />
      <div className="scanlines" />
      
      <div className="card glass-modal-card register-modal-card max-w-xl mx-auto">
        {/* TOP BRAND HEADER - Clean without 'JAYSTARBLISS' text, logo beside 'Create your account' */}
        <div className="glass-header text-center pt-3 pb-4">
          <div className="flex items-center justify-center gap-3 select-none mx-auto mb-2">
            {isStandalone ? (
              <span className="inline-flex items-center">
                <JaystarblissIcon className="w-8 h-8 rounded-xl shrink-0 shadow-md" />
              </span>
            ) : (
              <Link
                to="/"
                title="Back to main website"
                aria-label="Back to main website"
                className="inline-flex items-center cursor-pointer hover:opacity-85 transition-opacity"
              >
                <JaystarblissIcon className="w-8 h-8 rounded-xl shrink-0 shadow-md" />
              </Link>
            )}
            <h1 className="text-2xl sm:text-3xl font-black text-white tracking-tight">
              Create your account
            </h1>
          </div>
          <p className="text-xs text-slate-300 font-medium max-w-md mx-auto">
            {currentStep.key === 'role' && 'Select your profile below to begin your personalized learning journey.'}
            {currentStep.key === 'basic' && `Fill in your basic information to set up your ${mode === 'parent' ? 'parent' : mode === 'student' ? 'independent student' : 'instructor'} account.`}
            {currentStep.key === 'details' && `Select your programmes, curriculum focus, and learning preferences.`}
            {currentStep.key === 'security' && `Set your secure credentials and finish account creation.`}
          </p>
        </div>

        {/* STEP PROGRESS INDICATOR */}
        {currentStepIndex > 0 && (
          <div className="px-6 py-2 border-b border-white/10 flex items-center justify-between text-xs">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleBack}
                className="p-1 rounded-lg bg-white/10 hover:bg-white/20 text-white transition flex items-center gap-1 text-[11px] font-bold"
              >
                <ArrowLeft size={13} /> Back
              </button>
              <span className="text-[11px] font-bold text-brand-red uppercase tracking-wider">
                Step 0{currentStepIndex + 1} of 0{steps.length}
              </span>
            </div>
            <span className="text-xs font-semibold text-slate-300">
              {currentStep.title} ({mode.toUpperCase()})
            </span>
          </div>
        )}

        {/* SELECTED PROGRAMME INTEREST BANNER */}
        {preselectedProgram && (
          <div className="mx-6 mt-3 p-3 rounded-xl bg-red-950/55 border border-red-500/35 text-xs flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[10px] font-black uppercase tracking-wider text-red-300">
                Selected Programme Interest
              </div>
              <div className="font-bold text-white truncate">{preselectedProgram.title}</div>
              {preselectedBreadcrumb && (
                <div className="text-[10px] text-slate-300 truncate">{preselectedBreadcrumb}</div>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setPreselectedProgram(null);
                setPreselectedBreadcrumb('');
              }}
              className="text-[10px] font-bold text-slate-300 hover:text-white underline shrink-0 cursor-pointer"
            >
              Clear
            </button>
          </div>
        )}

        {/* FEEDBACK BANNERS */}
        {error && (
          <div className="mx-6 mt-4 p-3.5 rounded-2xl bg-red-950/80 border border-red-500/50 text-red-200 text-xs flex items-center gap-2.5 animate-in fade-in">
            <AlertCircle size={16} className="text-red-400 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        {success && (
          <div className="mx-6 mt-4 p-3.5 rounded-2xl bg-emerald-950/80 border border-emerald-500/50 text-emerald-200 text-xs flex items-center gap-2.5 animate-in fade-in">
            <CheckCircle2 size={16} className="text-emerald-400 shrink-0" />
            <span>{success}</span>
          </div>
        )}

        {/* INTERACTIVE FORM BODY */}
        <div className="p-6">
          {/* STEP 1: INTERACTIVE ROLE SELECTION */}
          {currentStep.key === 'role' && (
            <div className="space-y-3 animate-in fade-in slide-in-from-right duration-300">
              <div className="text-center mb-4">
                <span className="text-[10px] font-mono uppercase tracking-widest text-slate-400">
                  Step 1 • Choose Your Role
                </span>
                <h2 className="text-lg font-bold text-white mt-1">
                  How will you be using the portal?
                </h2>
              </div>

              {/* Parent Card */}
              <button
                type="button"
                onClick={() => handleSelectRole('parent')}
                className="w-full text-left p-4 sm:p-4.5 rounded-2xl border border-white/15 bg-white/5 hover:bg-white/10 hover:border-brand-red transition-all group relative overflow-hidden flex items-center justify-between gap-4 shadow-sm"
              >
                <div className="flex items-center gap-3.5">
                  <div className="w-11 h-11 rounded-xl bg-red-500/20 text-brand-red border border-red-500/30 flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                    <Users size={22} />
                  </div>
                  <h3 className="font-bold text-sm sm:text-base text-white group-hover:text-red-400 transition-colors">
                    Parent or guardian account
                  </h3>
                </div>
                <div className="w-8 h-8 rounded-lg bg-white/10 flex items-center justify-center text-slate-300 group-hover:bg-brand-red group-hover:text-white transition-all shrink-0">
                  <ArrowRight size={15} />
                </div>
              </button>

              {/* Student Card */}
              <button
                type="button"
                onClick={() => handleSelectRole('student')}
                className="w-full text-left p-4 sm:p-4.5 rounded-2xl border border-white/15 bg-white/5 hover:bg-white/10 hover:border-brand-red transition-all group relative overflow-hidden flex items-center justify-between gap-4 shadow-sm"
              >
                <div className="flex items-center gap-3.5">
                  <div className="w-11 h-11 rounded-xl bg-blue-500/20 text-blue-400 border border-blue-500/30 flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                    <GraduationCap size={22} />
                  </div>
                  <h3 className="font-bold text-sm sm:text-base text-white group-hover:text-blue-400 transition-colors">
                    Independent student
                  </h3>
                </div>
                <div className="w-8 h-8 rounded-lg bg-white/10 flex items-center justify-center text-slate-300 group-hover:bg-brand-red group-hover:text-white transition-all shrink-0">
                  <ArrowRight size={15} />
                </div>
              </button>

              {/* Tutor Card */}
              <button
                type="button"
                onClick={() => handleSelectRole('tutor')}
                className="w-full text-left p-4 sm:p-4.5 rounded-2xl border border-white/15 bg-white/5 hover:bg-white/10 hover:border-brand-red transition-all group relative overflow-hidden flex items-center justify-between gap-4 shadow-sm"
              >
                <div className="flex items-center gap-3.5">
                  <div className="w-11 h-11 rounded-xl bg-purple-500/20 text-purple-400 border border-purple-500/30 flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                    <Award size={22} />
                  </div>
                  <h3 className="font-bold text-sm sm:text-base text-white group-hover:text-purple-400 transition-colors">
                    Tutor application
                  </h3>
                </div>
                <div className="w-8 h-8 rounded-lg bg-white/10 flex items-center justify-center text-slate-300 group-hover:bg-brand-red group-hover:text-white transition-all shrink-0">
                  <ArrowRight size={15} />
                </div>
              </button>
            </div>
          )}

          {/* STEP 2: BASIC INFO (NAME, EMAIL, PHONE, DOB) */}
          {currentStep.key === 'basic' && (
            <div className={`space-y-4 animate-in fade-in ${slideDirection === 'forward' ? 'slide-in-from-right' : 'slide-in-from-left'} duration-300`}>
              <div className="mb-2">
                <h2 className="text-base font-bold text-white">Basic Information</h2>
                <p className="text-xs text-slate-300 mt-0.5">
                  Enter your official name and contact information.
                </p>
              </div>

              <div className="field">
                <label className="text-xs font-bold text-slate-300 block mb-1.5">
                  {mode === 'parent' ? 'Parent / Guardian Full Name' : mode === 'student' ? 'Student Full Name' : 'Instructor Full Name'}
                </label>
                <div className="input-wrap relative flex items-center">
                  <span className="input-icon absolute left-3 text-slate-400"><User size={15} /></span>
                  <input 
                    type="text" 
                    required 
                    value={fullName} 
                    onChange={e => {
                      const val = e.target.value;
                      setFullName(val);
                      if (!usernameEdited) {
                        setUsername(normalizeUsername(val));
                      }
                    }} 
                    placeholder="e.g. Adebayo Ogunlesi" 
                    className="w-full bg-white/10 border border-white/20 rounded-xl pl-9 pr-3 py-2.5 text-sm text-white placeholder:text-slate-400 focus:outline-none focus:border-brand-red"
                  />
                </div>
              </div>

              <div className="field">
                <label className="text-xs font-bold text-slate-300 block mb-1.5">
                  Unique Portal Username
                </label>
                <div className="input-wrap relative flex items-center">
                  <span className="input-icon absolute left-3 text-slate-400 font-mono text-xs font-bold">@</span>
                  <input 
                    type="text" 
                    required 
                    value={username} 
                    onChange={e => {
                      setUsernameEdited(true);
                      setUsername(normalizeUsername(e.target.value));
                    }} 
                    placeholder="e.g. adebayo_ogunlesi" 
                    className="w-full bg-white/10 border border-white/20 rounded-xl pl-9 pr-3 py-2.5 text-sm font-mono text-white placeholder:text-slate-400 focus:outline-none focus:border-brand-red"
                  />
                </div>
                <span className="text-[10px] text-slate-400 mt-1 block">
                  Must be unique across the entire portal. Lowercase letters, numbers, dots, and underscores.
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="field">
                  <label className="text-xs font-bold text-slate-300 block mb-1.5">Email Address</label>
                  <div className="input-wrap relative flex items-center">
                    <span className="input-icon absolute left-3 text-slate-400"><Mail size={15} /></span>
                    <input 
                      type="email" 
                      required 
                      value={email} 
                      onChange={e => {
                        const val = e.target.value;
                        setEmail(val);
                        if (!usernameEdited && !fullName.trim() && val.includes('@')) {
                          setUsername(normalizeUsername(val.split('@')[0]));
                        }
                      }} 
                      placeholder="you@example.com" 
                      className="w-full bg-white/10 border border-white/20 rounded-xl pl-9 pr-3 py-2.5 text-sm text-white placeholder:text-slate-400 focus:outline-none focus:border-brand-red"
                    />
                  </div>
                </div>

                <div className="field">
                  <label className="text-xs font-bold text-slate-300 block mb-1.5">Phone Number</label>
                  <div className="input-wrap relative flex items-center">
                    <span className="input-icon absolute left-3 text-slate-400"><Phone size={15} /></span>
                    <input 
                      type="tel" 
                      required 
                      value={phone} 
                      onChange={e => setPhone(e.target.value)} 
                      placeholder="+234 800 000 0000" 
                      className="w-full bg-white/10 border border-white/20 rounded-xl pl-9 pr-3 py-2.5 text-sm text-white placeholder:text-slate-400 focus:outline-none focus:border-brand-red"
                    />
                  </div>
                </div>
              </div>

              {mode === 'student' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="field">
                    <label className="text-xs font-bold text-slate-300 block mb-1.5">
                      Date of Birth
                    </label>
                    <div className="input-wrap relative flex items-center">
                      <span className="input-icon absolute left-3 text-slate-400"><Calendar size={15} /></span>
                      <input 
                        type="date" 
                        required 
                        value={dateOfBirth} 
                        max={new Date().toISOString().split('T')[0]}
                        onChange={e => setDateOfBirth(e.target.value)} 
                        className="w-full bg-white/10 border border-white/20 rounded-xl pl-9 pr-3 py-2.5 text-sm text-white placeholder:text-slate-400 focus:outline-none focus:border-brand-red dark:[color-scheme:dark]"
                      />
                    </div>
                  </div>
                  <div className="field">
                    <label className="text-xs font-bold text-slate-300 block mb-1.5">
                      Parent / Guardian Phone (Optional)
                    </label>
                    <div className="input-wrap relative flex items-center">
                      <span className="input-icon absolute left-3 text-slate-400"><Phone size={15} /></span>
                      <input 
                        type="tel" 
                        value={parentPhone} 
                        onChange={e => setParentPhone(e.target.value)} 
                        placeholder="+234 800 000 0000" 
                        className="w-full bg-white/10 border border-white/20 rounded-xl pl-9 pr-3 py-2.5 text-sm text-white placeholder:text-slate-400 focus:outline-none focus:border-brand-red"
                      />
                    </div>
                  </div>
                </div>
              )}

              {mode === 'tutor' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div className="field">
                      <label className="text-xs font-bold text-slate-300 block mb-1.5">City / Location</label>
                      <div className="input-wrap relative flex items-center">
                        <span className="input-icon absolute left-3 text-slate-400"><MapPin size={15} /></span>
                        <input 
                          type="text" 
                          value={location} 
                          onChange={e => setLocation(e.target.value)} 
                          placeholder="e.g. Lagos, Abuja, or Remote" 
                          className="w-full bg-white/10 border border-white/20 rounded-xl pl-9 pr-3 py-2.5 text-sm text-white placeholder:text-slate-400 focus:outline-none focus:border-brand-red"
                        />
                      </div>
                    </div>

                    <div className="field">
                      <label className="text-xs font-bold text-slate-300 block mb-1.5">Teaching Experience</label>
                      <div className="input-wrap relative flex items-center">
                        <span className="input-icon absolute left-3 text-slate-400"><Clock size={15} /></span>
                        <select 
                          value={experienceYears} 
                          onChange={e => setExperienceYears(e.target.value)}
                          className="w-full bg-slate-900 border border-white/20 rounded-xl pl-9 pr-3 py-2.5 text-sm text-white focus:outline-none focus:border-brand-red"
                        >
                          <option value="Less than 1 Year">Less than 1 Year</option>
                          <option value="1–3 Years">1–3 Years</option>
                          <option value="3–5 Years">3–5 Years</option>
                          <option value="5+ Years">5+ Years Senior Instructor</option>
                        </select>
                      </div>
                    </div>
                  </div>
                </>
              )}

              {/* Continue Button */}
              <div className="pt-3">
                <button
                  type="button"
                  disabled={checkingUsername}
                  onClick={() => void handleNext()}
                  className="w-full inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-brand-red text-white text-xs font-black uppercase tracking-wider hover:bg-red-700 shadow-md transition-all disabled:opacity-50"
                >
                  {checkingUsername ? 'Verifying Username Availability…' : <>Continue to Step 03 <ArrowRight size={14} /></>}
                </button>
              </div>
            </div>
          )}

          {/* STEP 3: DETAILS (ROLE-SPECIFIC CUSTOMIZATION) */}
          {currentStep.key === 'details' && (
            <div className={`space-y-4 animate-in fade-in ${slideDirection === 'forward' ? 'slide-in-from-right' : 'slide-in-from-left'} duration-300`}>
              {/* PARENT DETAILS */}
              {mode === 'parent' && (
                <>
                  <div className="mb-2">
                    <h2 className="text-base font-bold text-white">Cadet &amp; Curriculum Scope</h2>
                    <p className="text-xs text-slate-300 mt-0.5">
                      Tell us about the learners you are enrolling and preferred subjects.
                    </p>
                  </div>

                  <div className="field">
                    <label className="text-xs font-bold text-slate-300 block mb-1.5">Number of Cadets to Enroll</label>
                    <div className="grid grid-cols-4 gap-2">
                      {['1 Child', '2 Children', '3 Children', '4+ Children'].map(c => (
                        <button
                          key={c}
                          type="button"
                          onClick={() => setChildrenCount(c)}
                          className={`py-2 px-3 rounded-xl text-xs font-bold border transition-all ${
                            childrenCount === c 
                              ? 'bg-brand-red text-white border-brand-red' 
                              : 'bg-white/5 border-white/15 text-slate-300 hover:bg-white/10'
                          }`}
                        >
                          {c}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="field">
                    <label className="text-xs font-bold text-slate-300 block mb-1.5">
                      Programmes of Interest
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {REGISTRATION_PROGRAM_CATEGORIES.map((cat) => {
                        const isCatSelected = selectedCategories.includes(cat.id);
                        return (
                          <button
                            key={cat.id}
                            type="button"
                            onClick={() => handleCategoryToggle(cat.id)}
                            className={`text-left p-2.5 rounded-xl border transition-all flex items-start justify-between gap-2 cursor-pointer ${
                              isCatSelected
                                ? 'bg-brand-red/20 border-brand-red text-white'
                                : 'bg-white/5 border-white/15 text-slate-200 hover:bg-white/10'
                            }`}
                          >
                            <div className="min-w-0">
                              <span className="block text-xs font-bold">{cat.label}</span>
                              <span className="block text-[10px] text-slate-300/80 leading-snug mt-0.5">
                                {cat.tagline}
                              </span>
                            </div>
                            {isCatSelected && <CheckCircle2 size={14} className="shrink-0 text-emerald-400 mt-0.5" />}
                          </button>
                        );
                      })}
                    </div>

                    {selectedCategories.length > 0 && (
                      <div className="mt-3 space-y-2 max-h-40 overflow-y-auto pr-1">
                        {REGISTRATION_PROGRAM_CATEGORIES.filter((c) => selectedCategories.includes(c.id)).map((cat) => (
                          <div key={cat.id} className="space-y-1.5">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                              {cat.label} Tracks (Optional Focus)
                            </span>
                            <div className="subject-grid">
                              {cat.tracks.map((subj) => {
                                const selected = selectedSubjects.includes(subj);
                                return (
                                  <button
                                    key={subj}
                                    type="button"
                                    onClick={() => handleSubjectToggle(subj)}
                                    className={`subject-chip ${selected ? 'selected' : ''}`}
                                  >
                                    <span>{subj}</span>
                                    {selected && <CheckCircle2 size={13} className="shrink-0 text-emerald-400" />}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="field">
                    <label className="text-xs font-bold text-slate-300 block mb-1.5">Special Goals or Schedule Notes (Optional)</label>
                    <textarea 
                      rows={2} 
                      value={parentNotes} 
                      onChange={e => setParentNotes(e.target.value)} 
                      placeholder="e.g. Weekend piano or coding lessons, exam preparation, or specific schedule preferences..." 
                      className="w-full bg-white/10 border border-white/20 rounded-xl p-3 text-xs text-white placeholder:text-slate-400 focus:outline-none focus:border-brand-red"
                    />
                  </div>
                </>
              )}

              {/* STUDENT DETAILS */}
              {mode === 'student' && (
                <>
                  <div className="mb-2">
                    <h2 className="text-base font-bold text-white">Academic Stage &amp; Learning Goals</h2>
                    <p className="text-xs text-slate-300 mt-0.5">
                      Select your current educational level, desired programmes, and primary learning goal.
                    </p>
                  </div>

                  <div className="field">
                    <label className="text-xs font-bold text-slate-300 block mb-1.5">
                      Educational Level
                    </label>
                    <div className="input-wrap relative flex items-center">
                      <span className="input-icon absolute left-3 text-slate-400"><BookOpen size={15} /></span>
                      <select 
                        value={studentClass} 
                        onChange={e => setStudentClass(e.target.value)}
                        className="w-full bg-slate-900 border border-white/20 rounded-xl pl-9 pr-3 py-2.5 text-sm text-white focus:outline-none focus:border-brand-red"
                      >
                        {INDEPENDENT_STUDENT_EDUCATION_LEVELS.map(level => (
                          <option key={level} value={level}>{level}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="field">
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="text-xs font-bold text-slate-300 block">
                        Select Programmes You Would Like to Master
                      </label>
                      <span className="text-[10px] font-mono text-slate-400">
                        {selectedCategories.length} {selectedCategories.length === 1 ? 'programme' : 'programmes'}
                      </span>
                    </div>

                    {/* Equal 4-category programme selector */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {REGISTRATION_PROGRAM_CATEGORIES.map((cat) => {
                        const isCatSelected = selectedCategories.includes(cat.id);
                        return (
                          <button
                            key={cat.id}
                            type="button"
                            onClick={() => handleCategoryToggle(cat.id)}
                            className={`text-left p-3 rounded-xl border transition-all flex items-start justify-between gap-2 cursor-pointer ${
                              isCatSelected
                                ? 'bg-brand-red/20 border-brand-red text-white shadow-xs'
                                : 'bg-white/5 border-white/15 text-slate-200 hover:bg-white/10'
                            }`}
                          >
                            <div className="min-w-0">
                              <span className="block text-xs font-bold">{cat.label}</span>
                              <span className="block text-[10px] text-slate-300/80 leading-snug mt-0.5">
                                {cat.tagline}
                              </span>
                            </div>
                            {isCatSelected && <CheckCircle2 size={15} className="shrink-0 text-emerald-400 mt-0.5" />}
                          </button>
                        );
                      })}
                    </div>

                    {/* Focused sub-tracks inside chosen programmes */}
                    {selectedCategories.length > 0 && (
                      <div className="mt-3 space-y-2.5 max-h-44 overflow-y-auto pr-1">
                        {REGISTRATION_PROGRAM_CATEGORIES.filter((c) => selectedCategories.includes(c.id)).map((cat) => (
                          <div key={cat.id} className="space-y-1.5">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                              {cat.label} Focus Areas (Optional)
                            </span>
                            <div className="subject-grid">
                              {cat.tracks.map((subj) => {
                                const selected = selectedSubjects.includes(subj);
                                return (
                                  <button
                                    key={subj}
                                    type="button"
                                    onClick={() => handleSubjectToggle(subj)}
                                    className={`subject-chip ${selected ? 'selected' : ''}`}
                                  >
                                    <span>{subj}</span>
                                    {selected && <CheckCircle2 size={13} className="shrink-0 text-emerald-400" />}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="field">
                    <label className="text-xs font-bold text-slate-300 block mb-1.5">
                      What is your primary goal?
                    </label>
                    <textarea 
                      rows={2} 
                      value={studentGoals} 
                      onChange={e => setStudentGoals(e.target.value)} 
                      placeholder={goalGuidance.placeholder} 
                      className="w-full bg-white/10 border border-white/20 rounded-xl p-3 text-xs text-white placeholder:text-slate-400 focus:outline-none focus:border-brand-red"
                    />
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {goalGuidance.suggestedGoals.map((goal) => {
                        const isChosen = studentGoals.trim() === goal;
                        return (
                          <button
                            key={goal}
                            type="button"
                            onClick={() => setStudentGoals(goal)}
                            className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold border transition-colors cursor-pointer text-left ${
                              isChosen
                                ? 'bg-brand-red/25 border-brand-red text-white'
                                : 'bg-white/5 border-white/15 text-slate-300 hover:bg-white/10 hover:text-white'
                            }`}
                          >
                            {goal}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </>
              )}

              {/* TUTOR DETAILS */}
              {mode === 'tutor' && (
                <>
                  <div className="mb-2">
                    <h2 className="text-base font-bold text-white">Teaching Specialization &amp; Availability</h2>
                    <p className="text-xs text-slate-300 mt-0.5">
                      Select the programmes and tracks you can teach along with your weekly availability.
                    </p>
                  </div>

                  <div className="field">
                    <label className="text-xs font-bold text-slate-300 block mb-1.5">Academic Qualification</label>
                    <div className="input-wrap relative flex items-center">
                      <span className="input-icon absolute left-3 text-slate-400"><Award size={15} /></span>
                      <select 
                        value={qualification} 
                        onChange={e => setQualification(e.target.value)}
                        className="w-full bg-slate-900 border border-white/20 rounded-xl pl-9 pr-3 py-2.5 text-sm text-white focus:outline-none focus:border-brand-red"
                      >
                        {QUALIFICATIONS.map(q => (
                          <option key={q} value={q}>{q}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="field">
                    <label className="text-xs font-bold text-slate-300 block mb-1.5">
                      Programmes &amp; Tracks You Teach
                    </label>
                    <div className="grid grid-cols-2 gap-2 mb-2">
                      {REGISTRATION_PROGRAM_CATEGORIES.map((cat) => {
                        const isCatSelected = selectedCategories.includes(cat.id);
                        return (
                          <button
                            key={cat.id}
                            type="button"
                            onClick={() => handleCategoryToggle(cat.id)}
                            className={`text-left px-3 py-2 rounded-xl border text-xs font-bold transition-all flex items-center justify-between gap-2 cursor-pointer ${
                              isCatSelected
                                ? 'bg-brand-red/20 border-brand-red text-white'
                                : 'bg-white/5 border-white/15 text-slate-200 hover:bg-white/10'
                            }`}
                          >
                            <span>{cat.label}</span>
                            {isCatSelected && <CheckCircle2 size={13} className="shrink-0 text-emerald-400" />}
                          </button>
                        );
                      })}
                    </div>
                    {selectedCategories.length > 0 && (
                      <div className="subject-grid max-h-36 overflow-y-auto pr-1">
                        {REGISTRATION_PROGRAM_CATEGORIES.filter((c) => selectedCategories.includes(c.id))
                          .flatMap((c) => c.tracks)
                          .map((subj) => {
                            const selected = selectedSubjects.includes(subj);
                            return (
                              <button
                                key={subj}
                                type="button"
                                onClick={() => handleSubjectToggle(subj)}
                                className={`subject-chip ${selected ? 'selected' : ''}`}
                              >
                                <span>{subj}</span>
                                {selected && <CheckCircle2 size={13} className="shrink-0 text-emerald-400" />}
                              </button>
                            );
                          })}
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="field">
                      <label className="text-xs font-bold text-slate-300 block mb-1.5">Availability</label>
                      <select 
                        value={daysPerWeek} 
                        onChange={e => setDaysPerWeek(e.target.value)}
                        className="w-full bg-slate-900 border border-white/20 rounded-xl p-2.5 text-xs text-white focus:outline-none focus:border-brand-red"
                      >
                        {DAYS_OPTIONS.map(d => (
                          <option key={d} value={d}>{d}</option>
                        ))}
                      </select>
                    </div>

                    <div className="field">
                      <label className="text-xs font-bold text-slate-300 block mb-1.5">Expected Monthly / Hourly Rate</label>
                      <input 
                        type="text" 
                        required 
                        value={expectedSalary} 
                        onChange={e => setExpectedSalary(e.target.value)} 
                        placeholder="e.g. ₦150,000 / month" 
                        className="w-full bg-white/10 border border-white/20 rounded-xl p-2.5 text-xs text-white placeholder:text-slate-400 focus:outline-none focus:border-brand-red"
                      />
                    </div>
                  </div>

                  <div className="field">
                    <label className="text-xs font-bold text-slate-300 block mb-1.5">CV / Portfolio Link (Optional)</label>
                    <input 
                      type="url" 
                      value={cvUrl} 
                      onChange={e => setCvUrl(e.target.value)} 
                      placeholder="https://linkedin.com/in/... or Google Drive URL" 
                      className="w-full bg-white/10 border border-white/20 rounded-xl p-2.5 text-xs text-white placeholder:text-slate-400 focus:outline-none focus:border-brand-red"
                    />
                  </div>
                </>
              )}

              {/* Continue to Step 4 */}
              <div className="pt-3">
                <button
                  type="button"
                  onClick={handleNext}
                  className="w-full inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-brand-red text-white text-xs font-black uppercase tracking-wider hover:bg-red-700 shadow-md transition-all"
                >
                  Continue to Step 04 <ArrowRight size={14} />
                </button>
              </div>
            </div>
          )}

          {/* STEP 4: SECURITY & FINAL ACCOUNT CREATION */}
          {currentStep.key === 'security' && (
            <div className={`space-y-4 animate-in fade-in ${slideDirection === 'forward' ? 'slide-in-from-right' : 'slide-in-from-left'} duration-300`}>
              <div className="mb-2">
                <h2 className="text-base font-bold text-white">
                  {mode === 'tutor' ? 'Review & Set Password' : 'Set Portal Password'}
                </h2>
                <p className="text-xs text-slate-300 mt-0.5">
                  Create a strong password for your secure portal access.
                </p>
              </div>

              {/* Account Summary review box */}
              <div className="p-3.5 rounded-2xl bg-white/5 border border-white/10 text-xs">
                <div className="flex items-center justify-between pb-2 border-b border-white/10 mb-2 font-mono text-[10px] uppercase text-slate-400">
                  <span>Profile Overview</span>
                  <span className="text-brand-red font-bold">{mode.toUpperCase()}</span>
                </div>
                <div className="grid grid-cols-2 gap-2 text-[11px]">
                  <div>
                    <span className="text-slate-400 block text-[10px]">Name</span>
                    <strong className="text-white">{fullName}</strong>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[10px]">Username</span>
                    <strong className="text-emerald-400 font-mono">@{username}</strong>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[10px]">Email</span>
                    <strong className="text-white truncate block">{email}</strong>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[10px]">Phone</span>
                    <strong className="text-white">{phone}</strong>
                  </div>
                </div>
              </div>

              {/* Confirm Unique Username when setting password */}
              <div className="field">
                <label className="text-xs font-bold text-slate-300 block mb-1.5">Confirm Unique Username</label>
                <div className="input-wrap relative flex items-center">
                  <span className="input-icon absolute left-3 text-slate-400 font-mono text-xs font-bold">@</span>
                  <input 
                    type="text" 
                    required 
                    value={username} 
                    onChange={e => {
                      setUsernameEdited(true);
                      setUsername(normalizeUsername(e.target.value));
                    }} 
                    placeholder="Choose a unique username" 
                    className="w-full bg-white/10 border border-white/20 rounded-xl pl-9 pr-3 py-2.5 text-sm font-mono text-white placeholder:text-slate-400 focus:outline-none focus:border-brand-red"
                  />
                </div>
              </div>

              {/* Password Fields */}
              <div className="field">
                <label className="text-xs font-bold text-slate-300 block mb-1.5">Create Password</label>
                <div className="input-wrap relative flex items-center">
                  <span className="input-icon absolute left-3 text-slate-400"><Lock size={15} /></span>
                  <input 
                    type={showPassword ? 'text' : 'password'} 
                    required 
                    value={password} 
                    onChange={e => setPassword(e.target.value)} 
                    placeholder="At least 8 characters" 
                    className="w-full bg-white/10 border border-white/20 rounded-xl pl-9 pr-10 py-2.5 text-sm text-white placeholder:text-slate-400 focus:outline-none focus:border-brand-red"
                  />
                  <button 
                    type="button" 
                    className="absolute right-3 text-slate-400 hover:text-white" 
                    onClick={() => setShowPassword(v => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
                {password && (
                  <div className="pw-strength-wrap mt-2">
                    <div className="pw-strength-bar bg-white/10 h-1.5 rounded-full overflow-hidden">
                      <div 
                        className="h-full transition-all" 
                        style={{ 
                          width: `${(pwScore / 4) * 100}%`, 
                          backgroundColor: pwColors[Math.max(0, pwScore - 1)] || '#ef4444' 
                        }} 
                      />
                    </div>
                    <span style={{ fontSize: '0.65rem', color: pwColors[Math.max(0, pwScore - 1)] || '#ef4444' }} className="font-mono mt-1 block">
                      Strength: {pwLabels[Math.max(0, pwScore - 1)] || 'Too Weak'}
                    </span>
                  </div>
                )}
              </div>

              <div className="field">
                <label className="text-xs font-bold text-slate-300 block mb-1.5">Confirm Password</label>
                <div className="input-wrap relative flex items-center">
                  <span className="input-icon absolute left-3 text-slate-400"><Lock size={15} /></span>
                  <input 
                    type={showConfirmPassword ? 'text' : 'password'} 
                    required 
                    value={confirmPassword} 
                    onChange={e => setConfirmPassword(e.target.value)} 
                    placeholder="Repeat password" 
                    className="w-full bg-white/10 border border-white/20 rounded-xl pl-9 pr-10 py-2.5 text-sm text-white placeholder:text-slate-400 focus:outline-none focus:border-brand-red"
                  />
                  <button 
                    type="button" 
                    className="absolute right-3 text-slate-400 hover:text-white" 
                    onClick={() => setShowConfirmPassword(v => !v)}
                    aria-label={showConfirmPassword ? 'Hide password' : 'Show password'}
                  >
                    {showConfirmPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>

              {/* Required Legal Acceptance */}
              <div className="space-y-2.5 pt-1">
                <label className="flex items-start gap-2.5 cursor-pointer text-xs text-slate-300 select-none leading-relaxed">
                  <input
                    type="checkbox"
                    checked={agreeTerms}
                    onChange={e => setAgreeTerms(e.target.checked)}
                    className="mt-0.5 rounded border-white/20 bg-white/10 accent-[#B91C1C] focus:ring-brand-red shrink-0"
                  />
                  <span>
                    I have read and agree to the Jaystarbliss Studios{' '}
                    <Link
                      to="/terms-of-service"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-white underline hover:text-red-400 font-semibold"
                    >
                      Terms of Service
                    </Link>
                    ,{' '}
                    <Link
                      to="/privacy-policy"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-white underline hover:text-red-400 font-semibold"
                    >
                      Privacy Policy
                    </Link>
                    , and{' '}
                    <Link
                      to="/refund-policy"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-white underline hover:text-red-400 font-semibold"
                    >
                      Refund Policy
                    </Link>{' '}
                    (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        setShowTermsModal(true);
                      }}
                      className="text-slate-200 underline hover:text-white font-medium cursor-pointer"
                    >
                      quick summary
                    </button>
                    ). <span className="text-red-400">*</span>
                  </span>
                </label>

                {mode === 'parent' && (
                  <label className="flex items-start gap-2.5 cursor-pointer text-xs text-slate-300 select-none leading-relaxed">
                    <input
                      type="checkbox"
                      checked={guardianAuthorityAttested}
                      onChange={e => setGuardianAuthorityAttested(e.target.checked)}
                      className="mt-0.5 rounded border-white/20 bg-white/10 accent-[#B91C1C] focus:ring-brand-red shrink-0"
                    />
                    <span>
                      I confirm that I am the parent or legally authorised guardian of any minor child I enrol under this account.{' '}
                      <span className="text-red-400">*</span>
                    </span>
                  </label>
                )}

                {(mode === 'parent' || mode === 'student') && (
                  <label className="flex items-start gap-2.5 cursor-pointer text-xs text-slate-400 select-none leading-relaxed">
                    <input
                      type="checkbox"
                      checked={studentMediaOptIn}
                      onChange={e => setStudentMediaOptIn(e.target.checked)}
                      className="mt-0.5 rounded border-white/20 bg-white/10 accent-[#B91C1C] focus:ring-brand-red shrink-0"
                    />
                    <span>
                      <strong className="text-slate-200">Optional:</strong> I opt in to allow approved student showcase projects or class photos to be featured publicly (never required for enrolment; revocable anytime).
                    </span>
                  </label>
                )}

                <label className="flex items-start gap-2.5 cursor-pointer text-xs text-slate-400 select-none leading-relaxed">
                  <input
                    type="checkbox"
                    checked={marketingOptIn}
                    onChange={e => setMarketingOptIn(e.target.checked)}
                    className="mt-0.5 rounded border-white/20 bg-white/10 accent-[#B91C1C] focus:ring-brand-red shrink-0"
                  />
                  <span>
                    <strong className="text-slate-200">Optional:</strong> Send me programme openings and newsletter updates from Jaystarbliss Studios (unsubscribe anytime).
                  </span>
                </label>
              </div>

              {/* Submit Button */}
              <div className="pt-2">
                <CyberLiquidButton 
                  type="button" 
                  onClick={handleSubmit} 
                  loading={loading}
                >
                  {mode === 'parent' ? 'CREATE PARENT ACCOUNT →' : mode === 'student' ? 'CREATE STUDENT ACCOUNT →' : 'SUBMIT INSTRUCTOR APPLICATION →'}
                </CyberLiquidButton>
              </div>
            </div>
          )}

          {/* SIGN IN LINK (HIGH CONTRAST & CLEAR READABILITY) */}
          <div className="mt-6 pt-4 border-t border-white/15 text-center text-xs text-slate-200">
            Already registered?{' '}
            <Link to="/portal" className="font-bold text-white underline hover:text-red-400 transition-colors ml-1">
              Sign In to Portal Hub →
            </Link>
          </div>
          {!isStandalone && (
            <div className="text-center pt-2">
              <Link
                to="/"
                className="inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-slate-300 hover:text-white hover:underline transition-colors"
              >
                <ArrowLeft size={13} />
                <span>Back to main website</span>
              </Link>
            </div>
          )}
        </div>

        {/* FOOTER */}
        <div className="glass-footer flex items-center justify-between px-6 py-4 border-t border-white/10 text-xs text-slate-400">
          {isStandalone ? (
            <Link to="/portal" className="back-link inline-flex items-center gap-1.5 text-slate-300 hover:text-white transition-colors">
              <ArrowLeft size={14} /> Portal Login
            </Link>
          ) : (
            <Link to="/" className="back-link inline-flex items-center gap-1.5 text-slate-300 hover:text-white transition-colors">
              <ArrowLeft size={14} /> Back to main website
            </Link>
          )}
          
          <div className="flex items-center gap-2">
            <span className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
              Secure 256-bit Portal
            </span>
            <button 
              type="button" 
              className="theme-btn p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white transition-all" 
              onClick={toggleTheme} 
              title="Toggle theme"
            >
              {theme === 'dark' ? <Moon size={14} /> : <Sun size={14} />}
            </button>
          </div>
        </div>
      </div>

      {showTermsModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="register-terms-title"
          onClick={() => setShowTermsModal(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl border border-white/15 bg-slate-900 text-slate-100 shadow-2xl p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <h3 id="register-terms-title" className="text-base font-bold text-white">
                Legal &amp; Privacy Summary (v{LEGAL_POLICY_VERSION})
              </h3>
              <button
                type="button"
                onClick={() => setShowTermsModal(false)}
                className="text-xs font-semibold text-slate-400 hover:text-white px-2 py-1 rounded-lg bg-white/5 cursor-pointer"
              >
                Close
              </button>
            </div>
            <div className="space-y-3 text-xs leading-relaxed text-slate-300 max-h-[60vh] overflow-y-auto pr-1 custom-scrollbar">
              <p>
                By creating a Jaystarbliss Studios account, you confirm that your registration information is accurate and authorised for yourself, your ward, or your teaching profile under Nigerian law and the NDPA 2023.
              </p>
              <p>
                <strong className="text-white">Portal Access &amp; Conduct:</strong> Account credentials are personal and must not be shared. Enrolment in paid programmes requires administrative approval and confirmed payment.
              </p>
              <p>
                <strong className="text-white">Data Protection &amp; Student Media:</strong> Personal and academic data are processed strictly to deliver education, guardian reporting, and billing. Public student photos or showcase features are strictly opt-in only.
              </p>
              <p>
                <strong className="text-white">Refunds:</strong> Eligible tuition qualifies for a 100% refund up to 7 days before programme start under our{' '}
                <Link to="/refund-policy" target="_blank" rel="noopener noreferrer" className="text-red-400 underline">
                  Refund &amp; Cancellation Policy
                </Link>
                .
              </p>
              <div className="flex flex-wrap gap-4 pt-2 border-t border-white/10">
                <Link to="/terms-of-service" target="_blank" rel="noopener noreferrer" className="text-white underline hover:text-red-400 font-semibold">
                  Full Terms of Service
                </Link>
                <Link to="/privacy-policy" target="_blank" rel="noopener noreferrer" className="text-white underline hover:text-red-400 font-semibold">
                  Full Privacy Policy
                </Link>
                <Link to="/cookie-policy" target="_blank" rel="noopener noreferrer" className="text-white underline hover:text-red-400 font-semibold">
                  Cookie Policy
                </Link>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-white/10">
              <button
                type="button"
                onClick={() => {
                  setAgreeTerms(true);
                  setShowTermsModal(false);
                }}
                className="px-4 py-2 rounded-xl bg-brand-red hover:bg-red-700 text-white text-xs font-bold transition-colors cursor-pointer"
              >
                Accept &amp; Continue
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Register;
