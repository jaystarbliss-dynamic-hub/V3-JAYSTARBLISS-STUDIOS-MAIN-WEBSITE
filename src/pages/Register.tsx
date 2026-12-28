import React, { useState, useEffect } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { 
  CheckCircle2, Users, GraduationCap, 
  User, Phone, Mail, Lock, BookOpen, 
  ArrowLeft, ArrowRight, Award, Calendar,
  Clock, MapPin, Eye, EyeOff, Check,
  ShieldCheck, AlertCircle, HelpCircle, Presentation
} from 'lucide-react';
import { auth, db } from '../lib/firebase';
import { createUserWithEmailAndPassword, sendEmailVerification, updateProfile } from 'firebase/auth';
import { collection, addDoc, doc, setDoc, serverTimestamp, getDoc, deleteDoc } from 'firebase/firestore';
import {
  buildCanonicalTutorApplicationPayload,
} from '../lib/tutorDirectory';
import { useTheme } from '../hooks/useTheme';
import SEO from '../components/ui/SEO';
import { useStandalonePWA } from '../utils/pwa';
import { useToast } from '../contexts/ToastContext';
import registerCommunityHero from '../assets/images/login_community_hub_1798393991823.jpg';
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
import {
  checkEmailAvailability,
  claimGlobalEmail,
  EMAIL_DUPLICATE_MESSAGE,
} from '../lib/emailRegistry';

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
  const { theme } = useTheme();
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

  // Steps definition (Parents go straight from Basic Info -> Password & Finish)
  const steps: { key: StepKey; title: string; subtitle: string }[] =
    mode === 'parent'
      ? [
          { key: 'role', title: 'Account Type', subtitle: 'Choose profile' },
          { key: 'basic', title: 'Basic Info', subtitle: 'Contact details' },
          { key: 'security', title: 'Password & Finish', subtitle: 'Final setup' },
        ]
      : [
          { key: 'role', title: 'Account Type', subtitle: 'Choose profile' },
          { key: 'basic', title: 'Basic Info', subtitle: 'Contact details' },
          {
            key: 'details',
            title: mode === 'student' ? 'Programmes & Goals' : 'Specialization',
            subtitle: 'Preferences',
          },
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
        const [availability, emailAvail] = await Promise.all([
          checkUsernameAvailability(candidateUname),
          checkEmailAvailability(email),
        ]);
        if (!emailAvail.available) {
          const msg = emailAvail.reason || EMAIL_DUPLICATE_MESSAGE;
          setError(msg);
          toast.error(msg);
          return;
        }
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
    const [unameCheck, emailCheck] = await Promise.all([
      checkUsernameAvailability(cleanUname),
      checkEmailAvailability(email),
    ]);
    if (!emailCheck.available) {
      const msg = emailCheck.reason || EMAIL_DUPLICATE_MESSAGE;
      setError(msg);
      toast.error(msg);
      setLoading(false);
      return;
    }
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
          programCategories: selectedCategories,
          preferredTracks: resolvedSelectedProgramSubjects,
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
        await claimGlobalEmail(email.trim().toLowerCase(), {
          ownerId: cred.user.uid,
          role: 'PARENT',
          fullName: fullName.trim(),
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
        await claimGlobalEmail(cleanEmail, {
          ownerId: cred.user.uid,
          role: 'STUDENT',
          fullName: cleanFullName,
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
            await claimGlobalEmail(cleanEmail, {
              ownerId: tutorUid,
              role: 'STAFF',
              fullName: cleanName,
            });
            await sendEmailVerification(cred.user).catch(() => null);
            await notifyAdminsOfRegistration(cred.user);
          } catch (authErr: any) {
            if (authErr?.code === 'auth/email-already-in-use') {
              setError(EMAIL_DUPLICATE_MESSAGE);
              toast.error(EMAIL_DUPLICATE_MESSAGE);
              setLoading(false);
              return;
            }
            console.warn('Tutor auth account creation notice:', authErr);
            throw authErr;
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

  const currentStep = steps[Math.min(currentStepIndex, steps.length - 1)];
  const isDark = theme === 'dark';

  const inputBaseClass =
    'w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 transition-colors focus:outline-none focus:border-slate-900 dark:focus:border-slate-300 focus:ring-2 focus:ring-slate-900/10 dark:focus:ring-white/10';
  const labelBaseClass =
    'block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5';

  const roleOptions: Array<{
    id: RegisterMode;
    title: string;
    icon: React.ReactNode;
    iconColorClass: string;
  }> = [
    {
      id: 'parent',
      title: 'Parent or Guardian',
      icon: <Users className="w-[18px] h-[18px]" />,
      iconColorClass: 'text-[#DC2626] dark:text-[#F87171]',
    },
    {
      id: 'student',
      title: 'Individual Student',
      icon: <GraduationCap className="w-[18px] h-[18px]" />,
      iconColorClass: 'text-[#EA580C] dark:text-[#FB923C]',
    },
    {
      id: 'tutor',
      title: 'Staff or Tutor',
      icon: <Presentation className="w-[18px] h-[18px]" />,
      iconColorClass: 'text-slate-700 dark:text-slate-300',
    },
  ];

  const handleRoleContinue = () => {
    setSlideDirection('forward');
    setError('');
    setCurrentStepIndex(1);
  };

  const progressPercent = Math.round(((currentStepIndex + 1) / steps.length) * 100);

  return (
    <div
      className={`min-h-screen lg:h-screen lg:overflow-hidden w-full flex flex-col lg:flex-row bg-white dark:bg-[#090D16] text-slate-900 dark:text-slate-100 transition-colors duration-200 relative overflow-x-clip ${
        isDark ? 'dark' : ''
      }`}
    >
      <SEO
        title="Account Registration | Jaystarbliss Studios"
        description="Register for global digital literacy, coding, robotics, and creative technology programmes for kids and adults at Jaystarbliss Studios."
      />

      {/* LEFT PANEL: Clean Brand-Aligned Registration Workspace */}
      <div className="relative z-10 w-full lg:w-[53%] xl:w-[51%] min-h-screen lg:min-h-0 lg:h-full lg:overflow-y-auto custom-scrollbar flex flex-col justify-between bg-white dark:bg-[#090D16]">
        {/* Warm Brand Corner Wave Accent (Bottom-Left) */}
        <svg
          aria-hidden="true"
          viewBox="0 0 360 150"
          fill="none"
          className="pointer-events-none select-none fixed lg:absolute bottom-0 left-0 w-52 sm:w-64 h-auto z-0 opacity-95 dark:opacity-75"
        >
          <path
            d="M0 42C54 44 102 74 148 108C182 133 220 144 268 150H0V42Z"
            fill="#F59E0B"
            fillOpacity="0.24"
          />
          <path
            d="M0 68C58 68 106 96 154 126C180 142 206 148 234 150H0V68Z"
            fill="#DC2626"
            fillOpacity="0.88"
          />
          <path
            d="M0 98C46 98 88 118 128 142C140 148 154 150 170 150H0V98Z"
            fill="#991B1B"
          />
        </svg>

        {/* Top Brand Header (No Theme Toggle) */}
        <header className="relative z-10 w-full px-6 sm:px-10 py-6 flex items-center justify-between">
          {isStandalone ? (
            <div className="inline-flex items-center gap-3 select-none">
              <img
                src="/logo.png"
                alt="Jaystarbliss Studios"
                className="w-9 h-9 object-contain shrink-0"
              />
              <span className="text-[15px] font-bold tracking-tight text-slate-900 dark:text-white">
                Jaystarbliss Studios
              </span>
            </div>
          ) : (
            <Link
              to="/"
              title="Back to Jaystarbliss Studios"
              aria-label="Back to main website"
              className="inline-flex items-center gap-3 hover:opacity-85 transition-opacity"
            >
              <img
                src="/logo.png"
                alt="Jaystarbliss Studios"
                className="w-9 h-9 object-contain shrink-0"
              />
              <span className="text-[15px] font-bold tracking-tight text-slate-900 dark:text-white">
                Jaystarbliss Studios
              </span>
            </Link>
          )}

          {/* Mobile Sign In link (desktop Sign In sits on top-right of the visual panel) */}
          <Link
            to="/portal"
            className="lg:hidden px-4 py-1.5 rounded-full border border-slate-200 dark:border-slate-700 text-xs sm:text-sm font-semibold text-slate-700 hover:text-[#DC2626] dark:text-slate-200 dark:hover:text-white transition-colors"
          >
            Sign in
          </Link>
        </header>

        {/* Main Centered Form Content */}
        <main className="relative z-10 flex-1 flex flex-col justify-center px-6 sm:px-10 py-6 sm:py-10">
          <div className="w-full max-w-[440px] mx-auto">
            {/* Minimal Step Progress */}
            {currentStepIndex > 0 && (
              <div className="mb-8">
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 mb-2.5">
                  <button
                    type="button"
                    onClick={handleBack}
                    disabled={loading}
                    className="inline-flex items-center gap-1.5 font-medium text-slate-600 hover:text-slate-950 dark:text-slate-300 dark:hover:text-white transition-colors cursor-pointer disabled:opacity-40"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Back
                  </button>
                  <span className="tabular-nums font-medium">
                    Step {currentStepIndex + 1} of {steps.length} &middot; {currentStep.title}
                  </span>
                </div>
                <div className="h-1 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-[#DC2626] transition-all duration-300 rounded-full"
                    style={{ width: `${progressPercent}%` }}
                  />
                </div>
              </div>
            )}

            {/* Selected Programme Interest Strip */}
            {preselectedProgram && (
              <div className="mb-6 flex items-start justify-between gap-3 px-4 py-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                <div className="flex items-start gap-2.5 min-w-0">
                  <BookOpen className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Applying for programme
                    </p>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                      {preselectedProgram.title}
                    </p>
                    {preselectedBreadcrumb && (
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {preselectedBreadcrumb}
                      </p>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPreselectedProgram(null);
                    setPreselectedBreadcrumb('');
                  }}
                  className="text-xs font-medium text-slate-400 hover:text-slate-800 dark:hover:text-white underline shrink-0 cursor-pointer"
                >
                  Clear
                </button>
              </div>
            )}

            {/* Feedback Banners */}
            {error && (
              <div
                role="alert"
                className="mb-6 flex items-start gap-2.5 px-4 py-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 text-xs sm:text-sm text-red-700 dark:text-red-300"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span className="leading-relaxed">{error}</span>
              </div>
            )}

            {success && (
              <div
                role="status"
                className="mb-6 flex items-start gap-2.5 px-4 py-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/60 text-xs sm:text-sm text-emerald-800 dark:text-emerald-200"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
                <span className="leading-relaxed">{success}</span>
              </div>
            )}

            {/* ── STEP 1: ROLE SELECTION ── */}
            {currentStep.key === 'role' && (
              <div key={`step-role-${slideDirection}`}>
                <div className="mb-7">
                  <h1 className="text-3xl sm:text-[36px] font-extrabold tracking-tight text-[#0F172A] dark:text-white leading-[1.14]">
                    What brings you to
                    <span className="block text-[#DC2626] dark:text-[#F87171]">
                      Jaystarbliss?
                    </span>
                  </h1>
                  <p className="text-sm sm:text-[15px] text-slate-500 dark:text-slate-400 mt-2.5">
                    Choose an option to continue
                  </p>
                </div>

                <div className="space-y-1.5" role="radiogroup" aria-label="Account type">
                  {roleOptions.map((opt) => {
                    const selected = mode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => {
                          setMode(opt.id);
                          setError('');
                        }}
                        onDoubleClick={() => handleSelectRole(opt.id)}
                        className="group w-full text-left flex items-center gap-3.5 px-2 py-3 rounded-xl bg-transparent border-0 transition-colors cursor-pointer hover:bg-slate-100/60 dark:hover:bg-white/[0.04] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#DC2626]/40"
                      >
                        <span
                          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition-all duration-150 ${
                            selected
                              ? 'border-[#DC2626] bg-[#DC2626] shadow-xs shadow-red-600/30 scale-105'
                              : 'border-slate-300 dark:border-slate-600 bg-transparent group-hover:border-slate-400 dark:group-hover:border-slate-500'
                          }`}
                        >
                          {selected && <span className="h-2 w-2 rounded-full bg-white" />}
                        </span>
                        <span
                          className={`shrink-0 transition-opacity ${
                            selected ? opt.iconColorClass : 'text-slate-400 dark:text-slate-500 group-hover:text-slate-600 dark:group-hover:text-slate-300'
                          }`}
                        >
                          {opt.icon}
                        </span>
                        <span
                          className={`text-[15px] sm:text-base tracking-tight transition-colors ${
                            selected
                              ? 'font-semibold text-slate-950 dark:text-white'
                              : 'font-medium text-slate-600 dark:text-slate-300 group-hover:text-slate-900 dark:group-hover:text-white'
                          }`}
                        >
                          {opt.title}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="mt-8 flex justify-center">
                  <button
                    type="button"
                    onClick={handleRoleContinue}
                    className="w-full sm:w-[270px] py-3.5 px-8 rounded-full bg-gradient-to-r from-[#DC2626] to-[#B91C1C] hover:from-[#B91C1C] hover:to-[#991B1B] text-white text-[15px] font-semibold shadow-lg shadow-red-600/25 hover:shadow-red-600/35 transition-all inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    Continue
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>

                <div className="mt-6 text-center space-y-2">
                  <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                    Already have an account?{' '}
                    <Link
                      to="/portal"
                      className="font-semibold text-[#DC2626] dark:text-[#F87171] underline underline-offset-4 hover:text-[#991B1B]"
                    >
                      Sign in
                    </Link>
                  </p>
                  <p className="text-xs text-slate-400 dark:text-slate-500">
                    Partnering as a school?{' '}
                    <Link
                      to="/school-partnership"
                      className="font-medium text-slate-600 dark:text-slate-300 hover:underline underline-offset-4"
                    >
                      Explore school partnerships
                    </Link>
                  </p>
                </div>
              </div>
            )}

            {/* ── STEP 2: BASIC INFO ── */}
            {currentStep.key === 'basic' && (
              <div key={`step-basic-${slideDirection}`} className="space-y-5">
                <div>
                  <h1 className="text-2xl font-bold tracking-tight text-slate-950 dark:text-white">
                    {mode === 'parent'
                      ? 'Parent or guardian details'
                      : mode === 'student'
                      ? 'Tell us about yourself'
                      : 'Instructor profile details'}
                  </h1>
                  <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
                    {mode === 'parent'
                      ? 'We will send your welcome email and portal verification here.'
                      : mode === 'student'
                      ? 'Independent student accounts require learners to be 18 or older.'
                      : 'Share your contact details to begin your faculty application.'}
                  </p>
                </div>

                <div className="space-y-4">
                  <div>
                    <label htmlFor="reg-fullname" className={labelBaseClass}>
                      {mode === 'parent'
                        ? 'Parent / Guardian full name'
                        : mode === 'student'
                        ? 'Student full name'
                        : 'Instructor full name'}
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="reg-fullname"
                        type="text"
                        required
                        value={fullName}
                        onChange={(e) => {
                          const val = e.target.value;
                          setFullName(val);
                          if (!usernameEdited) {
                            setUsername(normalizeUsername(val));
                          }
                        }}
                        placeholder="e.g. Adebayo Ogunlesi"
                        className={`${inputBaseClass} pl-10`}
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="reg-username" className={labelBaseClass}>
                      Unique portal username
                    </label>
                    <div className="relative">
                      <span className="text-xs font-semibold text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none">
                        @
                      </span>
                      <input
                        id="reg-username"
                        type="text"
                        required
                        value={username}
                        onChange={(e) => {
                          setUsernameEdited(true);
                          setUsername(normalizeUsername(e.target.value));
                        }}
                        placeholder="adebayo_ogunlesi"
                        className={`${inputBaseClass} pl-8 font-mono text-xs sm:text-sm`}
                      />
                    </div>
                    <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-1">
                      Lowercase letters, numbers, dots, and underscores.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="reg-email" className={labelBaseClass}>
                        Email address
                      </label>
                      <div className="relative">
                        <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="reg-email"
                          type="email"
                          required
                          value={email}
                          onChange={(e) => {
                            const val = e.target.value;
                            setEmail(val);
                            if (!usernameEdited && !fullName.trim() && val.includes('@')) {
                              setUsername(normalizeUsername(val.split('@')[0]));
                            }
                          }}
                          placeholder="you@example.com"
                          className={`${inputBaseClass} pl-10`}
                        />
                      </div>
                    </div>

                    <div>
                      <label htmlFor="reg-phone" className={labelBaseClass}>
                        Phone / WhatsApp
                      </label>
                      <div className="relative">
                        <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="reg-phone"
                          type="tel"
                          required
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          placeholder="+234 800 000 0000"
                          className={`${inputBaseClass} pl-10`}
                        />
                      </div>
                    </div>
                  </div>

                  {mode === 'student' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                      <div>
                        <label htmlFor="reg-dob" className={labelBaseClass}>
                          Date of birth (18+ required)
                        </label>
                        <div className="relative">
                          <Calendar className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="reg-dob"
                            type="date"
                            required
                            max={new Date().toISOString().split('T')[0]}
                            value={dateOfBirth}
                            onChange={(e) => setDateOfBirth(e.target.value)}
                            className={`${inputBaseClass} pl-10`}
                          />
                        </div>
                        {dateOfBirth && calculateAge(dateOfBirth) < 18 && (
                          <p className="text-[11px] text-red-600 dark:text-red-400 mt-1">
                            Under 18 learners must be registered via a Parent account.
                          </p>
                        )}
                      </div>

                      <div>
                        <label htmlFor="reg-guardian-phone" className={labelBaseClass}>
                          Emergency phone (optional)
                        </label>
                        <div className="relative">
                          <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="reg-guardian-phone"
                            type="tel"
                            value={parentPhone}
                            onChange={(e) => setParentPhone(e.target.value)}
                            placeholder="+234 800 000 0000"
                            className={`${inputBaseClass} pl-10`}
                          />
                        </div>
                      </div>
                    </div>
                  )}

                  {mode === 'tutor' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                      <div>
                        <label htmlFor="reg-location" className={labelBaseClass}>
                          City / Location
                        </label>
                        <div className="relative">
                          <MapPin className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="reg-location"
                            type="text"
                            value={location}
                            onChange={(e) => setLocation(e.target.value)}
                            placeholder="e.g. Lagos, Abuja, or Remote"
                            className={`${inputBaseClass} pl-10`}
                          />
                        </div>
                      </div>

                      <div>
                        <label htmlFor="reg-exp" className={labelBaseClass}>
                          Teaching experience
                        </label>
                        <select
                          id="reg-exp"
                          value={experienceYears}
                          onChange={(e) => setExperienceYears(e.target.value)}
                          className={inputBaseClass}
                        >
                          <option value="Less than 1 Year">Less than 1 Year</option>
                          <option value="1–3 Years">1–3 Years</option>
                          <option value="3–5 Years">3–5 Years</option>
                          <option value="5+ Years">5+ Years Senior Instructor</option>
                        </select>
                      </div>
                    </div>
                  )}
                </div>

                <div className="pt-3">
                  <button
                    type="button"
                    onClick={() => void handleNext()}
                    disabled={checkingUsername}
                    className="w-full py-3.5 px-6 rounded-full bg-slate-950 hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-200 text-white dark:text-slate-950 text-sm font-semibold transition-colors inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    {checkingUsername ? 'Checking username...' : 'Continue'}
                    {!checkingUsername && <ArrowRight className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            )}

            {/* ── STEP 3: PROGRAMMES / SPECIALIZATION ── */}
            {currentStep.key === 'details' && (
              <div key={`step-details-${slideDirection}`} className="space-y-5">
                <div>
                  <h1 className="text-2xl font-bold tracking-tight text-slate-950 dark:text-white">
                    {mode === 'student'
                      ? 'Academic stage & programmes'
                      : 'Specialization & availability'}
                  </h1>
                  <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
                    {mode === 'student'
                      ? 'Select your educational level and the programmes you want to master.'
                      : 'Choose the tracks you teach along with your schedule and rate.'}
                  </p>
                </div>

                {mode === 'student' && (
                  <div>
                    <label htmlFor="reg-level" className={labelBaseClass}>
                      Educational level
                    </label>
                    <select
                      id="reg-level"
                      value={studentClass}
                      onChange={(e) => setStudentClass(e.target.value)}
                      className={inputBaseClass}
                    >
                      {INDEPENDENT_STUDENT_EDUCATION_LEVELS.map((lvl) => (
                        <option key={lvl} value={lvl}>
                          {lvl}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {mode === 'tutor' && (
                  <div>
                    <label htmlFor="reg-qualification" className={labelBaseClass}>
                      Academic qualification
                    </label>
                    <select
                      id="reg-qualification"
                      value={qualification}
                      onChange={(e) => setQualification(e.target.value)}
                      className={inputBaseClass}
                    >
                      {QUALIFICATIONS.map((q) => (
                        <option key={q} value={q}>
                          {q}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Clean Grouped Programme List */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className={labelBaseClass}>
                      {mode === 'student'
                        ? 'Select programmes'
                        : 'Programmes & tracks you teach'}
                    </span>
                    <span className="text-[11px] tabular-nums text-slate-400">
                      {selectedCategories.length} selected
                    </span>
                  </div>
                  <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                    {REGISTRATION_PROGRAM_CATEGORIES.map((cat) => {
                      const isSelected = selectedCategories.includes(cat.id);
                      return (
                        <div key={cat.id} className="bg-white dark:bg-slate-900/50">
                          <button
                            type="button"
                            onClick={() => handleCategoryToggle(cat.id)}
                            className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                          >
                            <div className="min-w-0">
                              <div className="text-sm font-semibold text-slate-900 dark:text-white">
                                {cat.label}
                              </div>
                              <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                                {cat.tagline}
                              </div>
                            </div>
                            <span
                              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors ${
                                isSelected
                                  ? 'border-[#B91C1C] bg-[#B91C1C] text-white'
                                  : 'border-slate-300 dark:border-slate-600'
                              }`}
                            >
                              {isSelected && <Check className="w-3.5 h-3.5" />}
                            </span>
                          </button>

                          {isSelected && (
                            <div className="px-4 pb-3.5 pt-2 bg-slate-50/70 dark:bg-slate-950/40 flex flex-wrap gap-1.5 border-t border-slate-100 dark:border-slate-800/80">
                              {cat.tracks.map((track) => {
                                const active = selectedSubjects.includes(track);
                                return (
                                  <button
                                    key={track}
                                    type="button"
                                    onClick={() => handleSubjectToggle(track)}
                                    className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
                                      active
                                        ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-950 dark:border-white'
                                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-400'
                                    }`}
                                  >
                                    {track}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {mode === 'student' && (
                  <div className="space-y-2">
                    <label htmlFor="reg-goals" className={labelBaseClass}>
                      Primary learning goal (optional)
                    </label>
                    <textarea
                      id="reg-goals"
                      rows={2}
                      value={studentGoals}
                      onChange={(e) => setStudentGoals(e.target.value)}
                      placeholder={goalGuidance.placeholder}
                      className={inputBaseClass}
                    />
                    {goalGuidance.suggestedGoals.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        {goalGuidance.suggestedGoals.map((goal) => {
                          const isChosen = studentGoals.trim() === goal;
                          return (
                            <button
                              key={goal}
                              type="button"
                              onClick={() => setStudentGoals(goal)}
                              className={`px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer text-left ${
                                isChosen
                                  ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-950 dark:border-white'
                                  : 'bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-slate-400'
                              }`}
                            >
                              {goal}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {mode === 'tutor' && (
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label htmlFor="reg-days" className={labelBaseClass}>
                          Weekly availability
                        </label>
                        <select
                          id="reg-days"
                          value={daysPerWeek}
                          onChange={(e) => setDaysPerWeek(e.target.value)}
                          className={inputBaseClass}
                        >
                          {DAYS_OPTIONS.map((d) => (
                            <option key={d} value={d}>
                              {d}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label htmlFor="reg-timeslot" className={labelBaseClass}>
                          Preferred time slot
                        </label>
                        <div className="relative">
                          <Clock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <select
                            id="reg-timeslot"
                            value={timeSlot}
                            onChange={(e) => setTimeSlot(e.target.value)}
                            className={`${inputBaseClass} pl-10`}
                          >
                            {TIME_SLOTS.map((t) => (
                              <option key={t} value={t}>
                                {t}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label htmlFor="reg-salary" className={labelBaseClass}>
                          Expected monthly / hourly rate
                        </label>
                        <input
                          id="reg-salary"
                          type="text"
                          required
                          value={expectedSalary}
                          onChange={(e) => setExpectedSalary(e.target.value)}
                          placeholder="e.g. ₦150,000 / month"
                          className={inputBaseClass}
                        />
                      </div>

                      <div>
                        <label htmlFor="reg-cv" className={labelBaseClass}>
                          CV / Portfolio link (optional)
                        </label>
                        <input
                          id="reg-cv"
                          type="url"
                          value={cvUrl}
                          onChange={(e) => setCvUrl(e.target.value)}
                          placeholder="https://..."
                          className={inputBaseClass}
                        />
                      </div>
                    </div>

                    <div>
                      <label htmlFor="reg-bio" className={labelBaseClass}>
                        Short teaching bio (optional)
                      </label>
                      <textarea
                        id="reg-bio"
                        rows={2}
                        value={tutorBio}
                        onChange={(e) => setTutorBio(e.target.value)}
                        placeholder="Summarize your teaching background or notable projects..."
                        className={inputBaseClass}
                      />
                    </div>
                  </div>
                )}

                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => void handleNext()}
                    className="w-full py-3.5 px-6 rounded-full bg-slate-950 hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-200 text-white dark:text-slate-950 text-sm font-semibold transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    Continue to security
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {/* ── STEP 4: PASSWORD, CONSENT & FINISH ── */}
            {currentStep.key === 'security' && (
              <div key={`step-security-${slideDirection}`} className="space-y-5">
                <div>
                  <h1 className="text-2xl font-bold tracking-tight text-slate-950 dark:text-white">
                    {mode === 'tutor' ? 'Review & set password' : 'Secure your account'}
                  </h1>
                  <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
                    Create a strong password and confirm our terms to finish registration.
                  </p>
                </div>

                {/* Quiet Profile Review Strip */}
                <div className="px-4 py-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs grid grid-cols-2 gap-y-2 gap-x-4">
                  <div>
                    <span className="block text-[11px] text-slate-400">Name</span>
                    <span className="font-semibold text-slate-900 dark:text-white">{fullName}</span>
                  </div>
                  <div>
                    <span className="block text-[11px] text-slate-400">Username</span>
                    <span className="font-mono font-semibold text-slate-900 dark:text-white">@{username}</span>
                  </div>
                  <div className="truncate">
                    <span className="block text-[11px] text-slate-400">Email</span>
                    <span className="font-medium text-slate-700 dark:text-slate-200">{email}</span>
                  </div>
                  <div>
                    <span className="block text-[11px] text-slate-400">Role</span>
                    <span className="font-semibold uppercase text-[#B91C1C]">{mode}</span>
                  </div>
                </div>

                <div className="space-y-4">
                  <div>
                    <label htmlFor="reg-password" className={labelBaseClass}>
                      Password
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="reg-password"
                        type={showPassword ? 'text' : 'password'}
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="At least 8 characters"
                        className={`${inputBaseClass} pl-10 pr-10`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>

                    {password.length > 0 && (
                      <div className="mt-2">
                        <div className="flex gap-1.5 h-1">
                          {[0, 1, 2, 3].map((idx) => (
                            <div
                              key={idx}
                              className="flex-1 rounded-full transition-colors"
                              style={{
                                backgroundColor:
                                  idx < pwScore
                                    ? pwColors[Math.max(0, pwScore - 1)]
                                    : isDark
                                    ? '#1e293b'
                                    : '#e2e8f0',
                              }}
                            />
                          ))}
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                          Strength:{' '}
                          <span className="font-semibold text-slate-700 dark:text-slate-200">
                            {pwLabels[Math.max(0, pwScore - 1)]}
                          </span>
                        </p>
                      </div>
                    )}
                  </div>

                  <div>
                    <label htmlFor="reg-confirm-password" className={labelBaseClass}>
                      Confirm password
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="reg-confirm-password"
                        type={showConfirmPassword ? 'text' : 'password'}
                        required
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Re-enter your password"
                        className={`${inputBaseClass} pl-10 pr-10`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowConfirmPassword((prev) => !prev)}
                        aria-label={showConfirmPassword ? 'Hide confirmation password' : 'Show confirmation password'}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                      >
                        {showConfirmPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>

                {/* Clean Consent Checkboxes */}
                <div className="pt-3 space-y-3 border-t border-slate-200 dark:border-slate-800">
                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={agreeTerms}
                      onChange={(e) => setAgreeTerms(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-slate-700 accent-[#B91C1C]"
                    />
                    <span className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      I have read and agree to the{' '}
                      <Link to="/terms-of-service" target="_blank" rel="noopener noreferrer" className="font-medium underline text-slate-900 dark:text-white">
                        Terms of Service
                      </Link>
                      ,{' '}
                      <Link to="/privacy-policy" target="_blank" rel="noopener noreferrer" className="font-medium underline text-slate-900 dark:text-white">
                        Privacy Policy
                      </Link>
                      , and{' '}
                      <Link to="/refund-policy" target="_blank" rel="noopener noreferrer" className="font-medium underline text-slate-900 dark:text-white">
                        Refund Policy
                      </Link>{' '}
                      (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          setShowTermsModal(true);
                        }}
                        className="text-slate-500 hover:text-slate-900 dark:hover:text-white underline cursor-pointer"
                      >
                        summary
                      </button>
                      ).
                    </span>
                  </label>

                  {mode === 'parent' && (
                    <label className="flex items-start gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={guardianAuthorityAttested}
                        onChange={(e) => setGuardianAuthorityAttested(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-slate-700 accent-[#B91C1C]"
                      />
                      <span className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                        I confirm that I am the parent or legally authorised guardian of any minor child I enrol under this account.
                      </span>
                    </label>
                  )}

                  {(mode === 'parent' || mode === 'student') && (
                    <label className="flex items-start gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={studentMediaOptIn}
                        onChange={(e) => setStudentMediaOptIn(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-slate-700 accent-[#B91C1C]"
                      />
                      <span className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                        Optional: Allow approved student showcase projects to be featured publicly (revocable anytime).
                      </span>
                    </label>
                  )}

                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={marketingOptIn}
                      onChange={(e) => setMarketingOptIn(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-slate-700 accent-[#B91C1C]"
                    />
                    <span className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                      Optional: Send me programme openings and newsletter updates from Jaystarbliss Studios.
                    </span>
                  </label>
                </div>

                <div className="pt-2">
                  <button
                    type="button"
                    onClick={handleSubmit}
                    disabled={loading}
                    className="w-full py-3.5 px-6 rounded-full bg-[#B91C1C] hover:bg-[#991B1B] text-white text-sm font-semibold transition-colors inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    {loading ? (
                      <span>Creating your account...</span>
                    ) : (
                      <>
                        <ShieldCheck className="w-4 h-4" />
                        <span>
                          {mode === 'parent'
                            ? 'Create Parent Account'
                            : mode === 'student'
                            ? 'Create Student Account'
                            : 'Submit Instructor Application'}
                        </span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}
          </div>
        </main>

        {/* Quiet Footer */}
        <footer className="relative z-10 px-6 sm:px-10 py-5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 dark:text-slate-500">
          <span>&copy; {new Date().getFullYear()} Jaystarbliss Studios</span>
          <div className="flex items-center gap-4">
            <Link to="/privacy-policy" className="hover:text-slate-700 dark:hover:text-slate-300">
              Privacy
            </Link>
            <Link to="/terms-of-service" className="hover:text-slate-700 dark:hover:text-slate-300">
              Terms
            </Link>
            <Link
              to="/contact"
              className="inline-flex items-center gap-1 hover:text-slate-700 dark:hover:text-slate-300"
            >
              <HelpCircle className="w-3 h-3" />
              Help
            </Link>
          </div>
        </footer>
      </div>

      {/* RIGHT PANEL: Curved Organic Wave Illustrated Studio Panel (Desktop Only — Persists Full Viewport Height) */}
      <aside className="hidden lg:flex lg:w-[47%] xl:w-[49%] lg:h-full shrink-0 relative overflow-hidden bg-[#0B1120]">
        {/* Organic Curved Wave Edge Blending Left Panel into Right Illustrated Panel */}
        <svg
          aria-hidden="true"
          viewBox="0 0 110 900"
          preserveAspectRatio="none"
          className="pointer-events-none select-none absolute left-0 top-0 h-full w-20 xl:w-24 z-20 text-white dark:text-[#090D16]"
        >
          <path
            d="M0 0H86C42 135 16 268 44 438C70 595 28 742 54 900H0V0Z"
            fill="currentColor"
          />
          <path
            d="M86 0C42 135 16 268 44 438C70 595 28 742 54 900H72C46 744 88 598 62 438C34 268 62 136 104 0H86Z"
            fill="#DC2626"
            fillOpacity="0.16"
          />
        </svg>

        {/* Top-Right Sign In Button ONLY (No Theme Toggle) */}
        <div className="absolute top-6 right-8 z-30 flex items-center">
          <Link
            to="/portal"
            className="px-5 py-2 rounded-full border border-white/25 bg-white/10 hover:bg-white/20 text-white text-sm font-medium backdrop-blur-xs transition-colors"
          >
            Sign in
          </Link>
        </div>

        {/* Full-Bleed Jaystarbliss Community Hero Photography */}
        <img
          src={registerCommunityHero}
          alt="Students, tutors, parents, and school administrators collaborating together at Jaystarbliss Studios"
          className="absolute inset-0 w-full h-full object-cover object-center"
        />

        {/* Subtle Top Gradient for Sign-in Button Legibility */}
        <div className="absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-[#0B1120]/55 to-transparent pointer-events-none z-10" />

        {/* Bottom-Right Brand Crimson Wave Accent */}
        <svg
          aria-hidden="true"
          viewBox="0 0 280 90"
          fill="none"
          className="pointer-events-none select-none absolute bottom-0 right-0 w-60 h-auto z-20"
        >
          <path
            d="M42 90C96 58 168 32 280 12V90H42Z"
            fill="#DC2626"
          />
          <path
            d="M112 90C160 66 214 48 280 34V90H112Z"
            fill="#991B1B"
          />
        </svg>
      </aside>

      {/* Clean Policy Summary Modal */}
      {showTermsModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="register-terms-title"
          onClick={() => setShowTermsModal(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <h3 id="register-terms-title" className="text-base font-bold text-slate-900 dark:text-white">
                Legal &amp; Privacy Summary (v{LEGAL_POLICY_VERSION})
              </h3>
              <button
                type="button"
                onClick={() => setShowTermsModal(false)}
                className="text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                Close
              </button>
            </div>
            <div className="text-xs text-slate-600 dark:text-slate-300 space-y-2.5 leading-relaxed max-h-[55vh] overflow-y-auto pr-1">
              <p>
                By creating a Jaystarbliss Studios account, you confirm that your registration information is accurate and authorised for yourself, your ward, or your teaching profile under Nigerian law and the NDPA 2023.
              </p>
              <p>
                <strong className="text-slate-900 dark:text-white">Portal Access &amp; Conduct:</strong> Account credentials are personal and must not be shared. Enrolment in paid programmes requires administrative approval and confirmed payment.
              </p>
              <p>
                <strong className="text-slate-900 dark:text-white">Data Protection &amp; Student Media:</strong> Personal and academic data are processed strictly to deliver education, guardian reporting, and billing. Public student showcase features are strictly opt-in only.
              </p>
              <p>
                <strong className="text-slate-900 dark:text-white">Refunds:</strong> Eligible tuition qualifies for a 100% refund up to 7 days before programme start under our{' '}
                <Link to="/refund-policy" target="_blank" rel="noopener noreferrer" className="text-[#B91C1C] underline">
                  Refund &amp; Cancellation Policy
                </Link>
                .
              </p>
              <div className="flex flex-wrap gap-4 pt-2 border-t border-slate-200 dark:border-slate-800">
                <Link to="/terms-of-service" target="_blank" rel="noopener noreferrer" className="font-semibold underline text-slate-900 dark:text-white">
                  Full Terms of Service
                </Link>
                <Link to="/privacy-policy" target="_blank" rel="noopener noreferrer" className="font-semibold underline text-slate-900 dark:text-white">
                  Full Privacy Policy
                </Link>
                <Link to="/cookie-policy" target="_blank" rel="noopener noreferrer" className="font-semibold underline text-slate-900 dark:text-white">
                  Cookie Policy
                </Link>
              </div>
            </div>
            <div className="pt-2 flex justify-end">
              <button
                type="button"
                onClick={() => {
                  setAgreeTerms(true);
                  setShowTermsModal(false);
                }}
                className="px-4 py-2 rounded-lg bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-semibold cursor-pointer"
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

