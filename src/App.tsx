import { Suspense, useEffect, useState } from "react";
import { lazyWithRetry as lazy } from "./utils/lazyWithRetry";
import { doc, getDoc } from "firebase/firestore";
import { auth, db } from "./lib/firebase";
import {
  fetchStudentProgrammeEnrollments,
  resolveStudentPortalEligibility,
  shouldUnlockStudentBillingTab,
} from "./lib/programmeEnrollments";
import { ThemeProvider } from "./contexts/ThemeContext";
import { ToastProvider } from "./contexts/ToastContext";
import { SessionTimeoutProvider } from "./contexts/SessionTimeoutContext";
import { MetaTagsProvider } from "./contexts/MetaTagsContext";
import { SearchProvider } from "./contexts/SearchContext";
import ErrorBoundary from "./components/ui/ErrorBoundary";
import PageLoader from "./components/ui/PageLoader";
import AuditActivityTracker from "./components/ui/AuditActivityTracker";
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation } from "react-router-dom";
import PageTransition from "./components/ui/PageTransition";
import BrandLoader from "./components/ui/BrandLoader";
import { isPortalAppRoute, useStandalonePWA } from "./utils/pwa";
import Home from "./pages/Home";
import { NotificationProvider } from "./contexts/NotificationContext";
import { NotificationDrawer } from "./components/notifications/NotificationDrawer";
import ScrollToTop from "./components/ScrollToTop";
import GlassRippleListener from "./components/ui/GlassRippleListener";
import HorizontalWheelScrollListener from "./components/ui/HorizontalWheelScrollListener";
import MarqueeBanner from "./components/ui/MarqueeBanner";
import FirstVisitPromoPopup from "./components/promotions/FirstVisitPromoPopup";
import AdminImpersonationBanner from "./components/common/AdminImpersonationBanner";
import { FloatingWhatsApp } from "./components/ui/FloatingWhatsApp";
import { CookieConsentProvider } from "./contexts/CookieConsentContext";
import { AtmosphereProvider } from "./contexts/AtmosphereContext";
import CookieConsentManager from "./components/legal/CookieConsentManager";

const AtmosphereLayer = lazy(() => import("./components/atmosphere/AtmosphereLayer"));
const SkybirdQuickLauncher = lazy(() => import("./components/coding-lab/SkybirdQuickLauncher"));

const About = lazy(() => import("./pages/About"));
const Programs = lazy(() => import("./pages/Programs"));
const ProgramDetails = lazy(() => import("./pages/ProgramDetails"));
const Services = lazy(() => import("./pages/Services"));
const ServiceDetails = lazy(() => import("./pages/ServiceDetails"));
const Portfolio = lazy(() => import("./pages/Portfolio"));
const Contact = lazy(() => import("./pages/Contact"));
const ProjectRequest = lazy(() => import("./pages/ProjectRequest"));
const SchoolPartnership = lazy(() => import("./pages/SchoolPartnershipV2"));
const TutorApplication = lazy(() => import("./pages/TutorApplication"));
const FAQ = lazy(() => import("./pages/FAQ"));
const FindTutor = lazy(() => import("./pages/FindTutor"));
const SecurePortalLogin = lazy(() => import("./pages/SecurePortalLogin"));
const Register = lazy(() => import("./pages/Register"));
const Resources = lazy(() => import("./pages/Resources"));
const Blog = lazy(() => import("./pages/Blog"));
const BlogPostDetails = lazy(() => import("./pages/BlogPostDetails"));
const PrivacyPolicy = lazy(() => import("./pages/PrivacyPolicy"));
const TermsOfService = lazy(() => import("./pages/TermsOfService"));
const CookiePolicy = lazy(() => import("./pages/CookiePolicy"));
const RefundPolicy = lazy(() => import("./pages/RefundPolicy"));
const PrivacyRequest = lazy(() => import("./pages/PrivacyRequest"));
const Unsubscribe = lazy(() => import("./pages/Unsubscribe"));

const CodingLabPlaygroundPage = lazy(() => import("./pages/CodingLabPlaygroundPage"));
const CodingLabAssessmentPage = lazy(() => import("./pages/CodingLabAssessmentPage"));
const CodingLabStudioPage = lazy(() => import("./pages/portal/CodingLabStudioPage"));
const PortalLayout = lazy(() => import("./components/portal/PortalLayout"));
const PortalHomeWithBilling = lazy(() => import("./pages/portal/PortalHomeWithBilling"));
const BillingCenter = lazy(() => import("./pages/portal/BillingCenter"));
const AssignmentCenter = lazy(() => import("./pages/portal/AssignmentCenter"));
const MilestoneCenter = lazy(() => import("./pages/portal/MilestoneCenter"));
const AssessmentCenter = lazy(() => import("./pages/portal/AssessmentCenter"));
const ParentExaminationResults = lazy(() => import("./pages/portal/ParentExaminationResults"));
const StudentExaminations = lazy(() => import("./pages/portal/StudentExaminations"));
const ExaminationHistory = lazy(() => import("./pages/portal/ExaminationHistory"));
const SchoolExaminationOverview = lazy(() => import("./pages/portal/SchoolExaminationOverview"));
const TutorExaminations = lazy(() => import("./pages/portal/TutorExaminations"));
const StudentExamAttempt = lazy(() => import("./pages/portal/StudentExamAttempt"));
const ResourceLibrary = lazy(() => import("./pages/portal/ResourceLibrary"));
const PortalCourses = lazy(() => import("./pages/portal/PortalCourses"));
const ParentLearningTracksPage = lazy(() => import("./pages/portal/ParentLearningTracksPage"));
const ParentCodingLabPage = lazy(() => import("./pages/portal/ParentCodingLabPage"));
const PortalLiveClasses = lazy(() => import("./pages/portal/PortalLiveClasses"));
const PortalCalendar = lazy(() => import("./pages/portal/PortalCalendar"));
const PortalSettings = lazy(() => import("./pages/portal/PortalSettings"));
const StaffStudentWorkspace = lazy(() => import("./pages/portal/StaffStudentWorkspace"));
const StudentCredentialCenter = lazy(() => import("./pages/portal/StudentCredentialCenter"));
const SchoolDashboard = lazy(() => import("./pages/portal/SchoolDashboard"));
const SchoolLearnerInsights = lazy(() => import("./pages/portal/SchoolLearnerInsights"));
const StudentAchievements = lazy(() => import("./pages/portal/StudentAchievements"));
const StudentLiveClassrooms = lazy(() => import("./pages/portal/StudentLiveClassrooms"));
const SchoolRoster = lazy(() => import("./pages/portal/SchoolRoster"));
const SchoolStudentOnboarding = lazy(() => import("./pages/portal/SchoolStudentOnboardingV2"));
const TutorSubjects = lazy(() => import("./pages/portal/TutorSubjects"));
const PortalSupport = lazy(() => import("./pages/portal/PortalSupport"));
const AgreementsCenter = lazy(() => import("./pages/portal/AgreementsCenter"));

const AdminLayout = lazy(() => import("./components/admin/AdminLayout"));
const AdminClassSchedules = lazy(() => import("./pages/admin/AdminClassSchedules"));
const ProtectedRoute = lazy(() => import("./components/admin/ProtectedRoute"));
const AdminPages = lazy(() => import("./pages/admin/AdminPages"));
const AdminPageForm = lazy(() => import("./pages/admin/AdminPageForm"));
const AdminUsers = lazy(() => import("./pages/admin/AdminUsers"));
const AdminDashboard = lazy(() => import("./pages/admin/AdminDashboard"));
const AdminPrograms = lazy(() => import("./pages/admin/AdminPrograms"));
const AdminProgramForm = lazy(() => import("./pages/admin/AdminProgramForm"));
const AdminServices = lazy(() => import("./pages/admin/AdminServices"));
const AdminServiceForm = lazy(() => import("./pages/admin/AdminServiceForm"));
const AdminBlog = lazy(() => import("./pages/admin/AdminBlog"));
const AdminBlogForm = lazy(() => import("./pages/admin/AdminBlogForm"));
const AdminPortfolio = lazy(() => import("./pages/admin/AdminPortfolio"));
const AdminPortfolioForm = lazy(() => import("./pages/admin/AdminPortfolioForm"));
const AdminKidsProjects = lazy(() => import("./pages/admin/AdminKidsProjects"));
const AdminInquiries = lazy(() => import("./pages/admin/AdminInquiries"));
const AdminApprovals = lazy(() => import("./pages/admin/AdminApprovals"));
const AdminSettings = lazy(() => import("./pages/admin/AdminSettings"));
const AdminStudents = lazy(() => import("./pages/admin/AdminStudents"));
const AdminParents = lazy(() => import("./pages/admin/AdminParents"));
const AdminStaff = lazy(() => import("./pages/admin/AdminStaff"));
const AdminSchools = lazy(() => import("./pages/admin/AdminSchools"));
const AdminSchoolOnboarding = lazy(() => import("./pages/admin/AdminSchoolOnboarding"));
const AdminResources = lazy(() => import("./pages/admin/AdminResources"));
const AdminNotifications = lazy(() => import("./pages/admin/AdminNotifications"));
const AdminActivityLogs = lazy(() => import("./pages/admin/AdminActivityLogs"));
const AdminBilling = lazy(() => import("./pages/admin/AdminBilling"));
const AdminReports = lazy(() => import("./pages/admin/AdminReports"));
const AdminTutorSubjects = lazy(() => import("./pages/admin/AdminTutorSubjects"));
const AdminPromotions = lazy(() => import("./pages/admin/AdminPromotions"));
const StudentEdgeClub = lazy(() => import("./pages/portal/StudentEdgeClub"));
const AdminSupportCenter = lazy(() => import("./pages/admin/AdminSupportCenter"));
const AcademicReportingCenter = lazy(() => import("./pages/portal/AcademicReportingCenter"));
const ReferenceVerificationCenter = lazy(() => import("./pages/portal/ReferenceVerificationCenter"));
const AdminEcosystem = lazy(() => import("./pages/admin/AdminEcosystem"));
const AdminShowcaseSubmissions = lazy(() => import("./pages/admin/AdminShowcaseSubmissions"));
const BuildBudsSsoStart = lazy(() => import("./pages/BuildBudsSsoStart"));
const BuildBudsPortalReturn = lazy(() => import("./pages/BuildBudsPortalReturn"));
import RestrictedStudentRouteGuard from "./components/portal/RestrictedStudentRouteGuard";
import { getPortalCache } from "./lib/portalDataCache";
import { isMasqueradingActive } from "./utils/impersonation";
import { hasActiveCodingLabOverrideGrant, type PortalEntitlementResult } from "../api/_lib/subscription-core";

const StudentBillingGate = () => {
  const [decision, setDecision] = useState<"checking" | "allow" | "deny">(() => {
    const regType = sessionStorage.getItem("studentRegistrationType");
    if (regType === "individual") return "allow";
    if (regType === "parent" || sessionStorage.getItem("parentId") || sessionStorage.getItem("studentParentId")) {
      return "deny";
    }
    return "checking";
  });

  useEffect(() => {
    if (decision === "allow" || decision === "deny") return;
    let active = true;
    const verifyEligibility = async () => {
      try {
        const uid = auth.currentUser?.uid || sessionStorage.getItem("userId") || "";
        const studentDocId = sessionStorage.getItem("studentDocId") || "";
        if (!uid) {
          if (active) setDecision("deny");
          return;
        }
        const [userSnap, studentSnap, indStudentSnap, enrollments] = await Promise.all([
          getDoc(doc(db, "users", uid)).catch(() => null),
          studentDocId ? getDoc(doc(db, "students", studentDocId)).catch(() => null) : Promise.resolve(null),
          getDoc(doc(db, "individualStudents", studentDocId || uid)).catch(() => null),
          fetchStudentProgrammeEnrollments(uid).catch(() => []),
        ]);
        const userDoc = userSnap?.exists() ? (userSnap.data() as Record<string, any>) : null;
        const studentDoc = studentSnap?.exists() ? (studentSnap.data() as Record<string, any>) : null;
        const indStudentDoc = indStudentSnap?.exists() ? (indStudentSnap.data() as Record<string, any>) : null;

        const linkedParentId = String(
          indStudentDoc?.parentId ||
            indStudentDoc?.parentUid ||
            studentDoc?.parentId ||
            studentDoc?.parentUid ||
            userDoc?.parentId ||
            userDoc?.parentUid ||
            ""
        ).trim();
        const isManagedByParent =
          Boolean(linkedParentId) ||
          indStudentDoc?.managedByParent === true ||
          studentDoc?.managedByParent === true ||
          userDoc?.managedByParent === true;

        if (isManagedByParent) {
          if (active) setDecision("deny");
          return;
        }

        if (
          userDoc?.onboardingManaged === true ||
          studentDoc?.onboardingManaged === true ||
          indStudentDoc?.onboardingManaged === true ||
          userDoc?.registrationType === "individual" ||
          studentDoc?.registrationType === "individual" ||
          indStudentDoc?.registrationType === "individual"
        ) {
          if (active) setDecision("allow");
          return;
        }
        const eligibility = resolveStudentPortalEligibility({
          registrationType:
            indStudentDoc?.registrationType ||
            userDoc?.studentRegistrationType ||
            studentDoc?.registrationType ||
            sessionStorage.getItem("studentRegistrationType"),
          registrationSource:
            indStudentDoc?.registrationSource ||
            studentDoc?.registrationSource ||
            userDoc?.registrationSource ||
            sessionStorage.getItem("studentRegistrationSource"),
          parentId:
            linkedParentId ||
            sessionStorage.getItem("parentId") ||
            sessionStorage.getItem("studentParentId"),
          parentUid: indStudentDoc?.parentUid || studentDoc?.parentUid || userDoc?.parentUid,
          schoolId:
            studentDoc?.schoolId ||
            userDoc?.schoolId ||
            sessionStorage.getItem("schoolId"),
          isIndependent: indStudentDoc?.isIndependent ?? userDoc?.isIndependent ?? studentDoc?.isIndependent,
        });
        const unlocked = shouldUnlockStudentBillingTab({
          eligibility,
          selfFundedEnrollments: enrollments,
        });
        if (active) setDecision(unlocked ? "allow" : "deny");
      } catch {
        if (active) setDecision("deny");
      }
    };
    void verifyEligibility();
    return () => {
      active = false;
    };
  }, [decision]);

  if (decision === "checking") {
    return <BrandLoader />;
  }
  return decision === "allow" ? (
    <BillingCenter role="student" />
  ) : (
    <Navigate to="/portal/student" replace />
  );
};

const StudentCapabilityGuard: React.FC<{
  capability: "assessments" | "codingLabAssessment";
  children: React.ReactNode;
}> = ({ capability, children }) => {
  const ENTITLEMENT_TTL_MS = 12 * 60 * 60 * 1000;

  const evaluateDecision = (
    entitlement: PortalEntitlementResult | null,
    isClientFallback = false
  ): "allow" | "deny" => {
    if (!entitlement) return "allow";
    const codingLabDecision = entitlement.effectiveCapabilities?.codingLabAccess;
    if (
      capability === "codingLabAssessment" &&
      (codingLabDecision?.source === "STUDENT_REVOKE_OVERRIDE" ||
        codingLabDecision?.source === "ACCOUNT_BLOCKED" ||
        entitlement.hasNonPaymentRestriction ||
        entitlement.isManuallyLocked)
    ) {
      return isClientFallback ? "allow" : "deny";
    }
    if (capability === "codingLabAssessment" && hasActiveCodingLabOverrideGrant(entitlement)) {
      return "allow";
    }
    // Allow viewing/interacting with assessments when in historical mode (completed assessments/reports),
    // and only hard-block when the account is genuinely locked by an authoritative entitlement check.
    if (entitlement.isLocked && !entitlement.basicHistoricalOnlyMode) {
      return isClientFallback ? "allow" : "deny";
    }
    if (entitlement.basicHistoricalOnlyMode && capability !== "assessments") {
      return isClientFallback ? "allow" : "deny";
    }
    const caps = entitlement.effectiveCapabilities;
    if (caps && (caps.hasActiveProgrammes || caps.hasOnlyExpiredProgrammes)) {
      const permitted =
        capability === "assessments"
          ? caps.hasAssessments
          : Boolean(caps.hasCodingLab || caps.hasAssessments);
      if (!permitted && !isClientFallback) {
        return "deny";
      }
    }
    return "allow";
  };

  const [status, setStatus] = useState<"checking" | "allow" | "deny">(() => {
    if (typeof window !== "undefined" && !isMasqueradingActive()) {
      const cached = getPortalCache<PortalEntitlementResult>(
        "entitlement",
        "student",
        ENTITLEMENT_TTL_MS
      );
      if (cached?.data) {
        return evaluateDecision(cached.data, false);
      }
    }
    return "checking";
  });

  useEffect(() => {
    let active = true;
    const verify = async () => {
      try {
        const { resolveAuthoritativePortalEntitlement } = await import(
          "./lib/authoritativeEntitlement"
        );
        const res = await resolveAuthoritativePortalEntitlement("student");
        if (!active) return;
        if (res.status === "ok") {
          setStatus(
            evaluateDecision(res.entitlement, res.source === "client_fallback")
          );
          return;
        }
        setStatus("allow");
      } catch {
        if (active) setStatus("allow");
      }
    };
    void verify();
    return () => {
      active = false;
    };
  }, [capability]);

  if (status === "checking") {
    return <BrandLoader />;
  }
  if (status === "deny") {
    return <Navigate to="/portal/student" replace />;
  }
  return <>{children}</>;
};

const LazyFallback = () => {
  return <BrandLoader />;
};

function AnimatedRoutes() {
  const location = useLocation();
  const isStandalone = useStandalonePWA();

  if (isStandalone && !isPortalAppRoute(location.pathname)) {
    return <Navigate to="/portal" replace />;
  }

  return (
    <Suspense fallback={<LazyFallback />}>
      <Routes>
        <Route
          path="/"
          element={
            isStandalone ? (
              <Navigate to="/portal" replace />
            ) : (
              <PageTransition><Home /></PageTransition>
            )
          }
        />
        <Route
          path="/portal-preview"
          element={
            <ProtectedRoute>
              <Navigate to="/admin/programs" replace />
            </ProtectedRoute>
          }
        />
        <Route
          path="/portal-preview/programs-courses"
          element={
            <ProtectedRoute>
              <Navigate to="/admin/programs" replace />
            </ProtectedRoute>
          }
        />
        <Route path="/about" element={<PageTransition><About /></PageTransition>} />
        <Route path="/programs" element={<PageTransition><Programs /></PageTransition>} />
        <Route path="/programs/:slug" element={<PageTransition><ProgramDetails /></PageTransition>} />
        <Route path="/services" element={<PageTransition><Services /></PageTransition>} />
        <Route path="/services/:slug" element={<PageTransition><ServiceDetails /></PageTransition>} />
        <Route path="/portfolio" element={<PageTransition><Portfolio /></PageTransition>} />
        <Route path="/magic-particles" element={<Navigate to="/portfolio" replace />} />
        <Route path="/kids-zone/magic" element={<Navigate to="/portfolio" replace />} />
        <Route path="/coding-game" element={<CodingLabPlaygroundPage />} />
        <Route
          path="/coding-lab"
          element={
            <RestrictedStudentRouteGuard>
              <CodingLabPlaygroundPage />
            </RestrictedStudentRouteGuard>
          }
        />
        <Route
          path="/coding-lab/assessment/:attemptId"
          element={
            <ProtectedRoute
              allowedRoles={['STUDENT', 'INDIVIDUAL_STUDENT', 'INDIVIDUALSTUDENT']}
              redirectPath="/portal"
            >
              <RestrictedStudentRouteGuard>
                <StudentCapabilityGuard capability="codingLabAssessment">
                  <CodingLabAssessmentPage />
                </StudentCapabilityGuard>
              </RestrictedStudentRouteGuard>
            </ProtectedRoute>
          }
        />
        <Route path="/contact" element={<PageTransition><Contact /></PageTransition>} />
        <Route path="/support" element={<PageTransition><PortalSupport /></PageTransition>} />
        <Route path="/resources" element={<PageTransition><Resources /></PageTransition>} />
        <Route path="/blog" element={<PageTransition><Blog /></PageTransition>} />
        <Route path="/blog/:slug" element={<PageTransition><BlogPostDetails /></PageTransition>} />
        <Route path="/project-request" element={<PageTransition><ProjectRequest /></PageTransition>} />
        <Route path="/school-partnership" element={<PageTransition><SchoolPartnership /></PageTransition>} />
        <Route path="/tutors" element={<PageTransition><FindTutor /></PageTransition>} />
        <Route path="/find-tutor" element={<PageTransition><FindTutor /></PageTransition>} />
        <Route path="/tutor-application" element={<PageTransition><TutorApplication /></PageTransition>} />
        <Route path="/faq" element={<PageTransition><FAQ /></PageTransition>} />
        <Route path="/privacy-policy" element={<PageTransition><PrivacyPolicy /></PageTransition>} />
        <Route path="/terms-of-service" element={<PageTransition><TermsOfService /></PageTransition>} />
        <Route path="/cookie-policy" element={<PageTransition><CookiePolicy /></PageTransition>} />
        <Route path="/refund-policy" element={<PageTransition><RefundPolicy /></PageTransition>} />
        <Route path="/privacy-request" element={<PageTransition><PrivacyRequest /></PageTransition>} />
        <Route path="/unsubscribe" element={<PageTransition><Unsubscribe /></PageTransition>} />
        <Route path="/portal" element={<PageTransition><SecurePortalLogin /></PageTransition>} />
        <Route path="/register" element={<PageTransition><Register /></PageTransition>} />
        <Route path="/sso/build-buds" element={<BuildBudsSsoStart />} />
        <Route path="/auth/build-buds/start" element={<BuildBudsSsoStart />} />
        <Route path="/sso/build-buds/return" element={<BuildBudsPortalReturn />} />

        <Route
          path="/portal/student/exams/:attemptId"
          element={
            <ProtectedRoute
              allowedRoles={['STUDENT', 'INDIVIDUAL_STUDENT', 'INDIVIDUALSTUDENT']}
              redirectPath="/portal"
            >
              <RestrictedStudentRouteGuard>
                <StudentCapabilityGuard capability="assessments">
                  <StudentExamAttempt />
                </StudentCapabilityGuard>
              </RestrictedStudentRouteGuard>
            </ProtectedRoute>
          }
        />

        <Route path="/portal/student" element={<ProtectedRoute allowedRoles={['STUDENT', 'INDIVIDUAL_STUDENT', 'INDIVIDUALSTUDENT']} redirectPath="/portal"><PortalLayout /></ProtectedRoute>}>
          <Route index element={<PortalHomeWithBilling role="student" />} />
          <Route path="agreements" element={<AgreementsCenter role="student" />} />
          <Route path="payments" element={<StudentBillingGate />} />
          <Route path="billing" element={<StudentBillingGate />} />
          <Route path="resources" element={<RestrictedStudentRouteGuard><ResourceLibrary role="student" /></RestrictedStudentRouteGuard>} />
          <Route path="achievements" element={<RestrictedStudentRouteGuard><StudentAchievements /></RestrictedStudentRouteGuard>} />
          <Route path="live-classrooms" element={<RestrictedStudentRouteGuard><StudentLiveClassrooms /></RestrictedStudentRouteGuard>} />
          <Route path="live-classes" element={<RestrictedStudentRouteGuard><StudentLiveClassrooms /></RestrictedStudentRouteGuard>} />
          <Route path="calendar" element={<RestrictedStudentRouteGuard><PortalCalendar /></RestrictedStudentRouteGuard>} />
          <Route path="schedules" element={<RestrictedStudentRouteGuard><PortalCalendar /></RestrictedStudentRouteGuard>} />
          <Route path="courses" element={<RestrictedStudentRouteGuard><PortalCourses /></RestrictedStudentRouteGuard>} />
          <Route path="edge-club" element={<RestrictedStudentRouteGuard><StudentEdgeClub /></RestrictedStudentRouteGuard>} />
          <Route path="coding-lab" element={<RestrictedStudentRouteGuard><Navigate to="/coding-lab" replace /></RestrictedStudentRouteGuard>} />
          <Route path="assignments" element={<RestrictedStudentRouteGuard><AssignmentCenter role="student" /></RestrictedStudentRouteGuard>} />
          <Route path="milestones" element={<RestrictedStudentRouteGuard><MilestoneCenter role="student" /></RestrictedStudentRouteGuard>} />
          <Route path="assessments" element={<RestrictedStudentRouteGuard><StudentExaminations /></RestrictedStudentRouteGuard>} />
          <Route path="exams" element={<RestrictedStudentRouteGuard><StudentExaminations /></RestrictedStudentRouteGuard>} />
          <Route path="support" element={<RestrictedStudentRouteGuard><PortalSupport /></RestrictedStudentRouteGuard>} />
          <Route path="settings" element={<RestrictedStudentRouteGuard><PortalSettings /></RestrictedStudentRouteGuard>} />
        </Route>

        <Route path="/portal/staff" element={<ProtectedRoute allowedRoles={['TUTOR', 'STAFF', 'INSTRUCTOR']} redirectPath="/portal"><PortalLayout /></ProtectedRoute>}>
          <Route index element={<PortalHomeWithBilling role="staff" />} />
          <Route path="students" element={<PortalHomeWithBilling role="staff" />} />
          <Route path="resources" element={<ResourceLibrary role="staff" />} />
          <Route path="subjects" element={<TutorSubjects />} />
          <Route path="classes" element={<PortalLiveClasses />} />
          <Route path="students/:studentId" element={<StaffStudentWorkspace />} />
          <Route path="student/:studentId" element={<StaffStudentWorkspace />} />
          <Route path="credentials" element={<StudentCredentialCenter role="staff" />} />
          <Route path="assignments" element={<AssignmentCenter role="staff" />} />
          <Route path="milestones" element={<MilestoneCenter role="staff" />} />
          <Route path="assessments" element={<TutorExaminations />} />
          <Route path="coding-lab" element={<CodingLabStudioPage />} />
          <Route path="exams" element={<TutorExaminations />} />
          <Route path="exam-history" element={<ExaminationHistory mode="history" />} />
          <Route path="exam-authoring" element={<TutorExaminations />} />
          <Route path="academic-reporting" element={<AcademicReportingCenter />} />
          <Route path="reference-lookup" element={<ReferenceVerificationCenter />} />
          <Route path="agreements" element={<AgreementsCenter role="staff" />} />
          <Route path="calendar" element={<PortalCalendar />} />
          <Route path="payments" element={<BillingCenter role="staff" />} />
          <Route path="support" element={<PortalSupport />} />
          <Route path="settings" element={<PortalSettings />} />
        </Route>

        <Route path="/portal/parent" element={<ProtectedRoute allowedRoles={['PARENT']} redirectPath="/portal"><PortalLayout /></ProtectedRoute>}>
          <Route index element={<PortalHomeWithBilling role="parent" />} />
          <Route path="learning-tracks" element={<ParentLearningTracksPage />} />
          <Route path="coding-lab" element={<ParentCodingLabPage />} />
          <Route path="resources" element={<ResourceLibrary role="parent" />} />
          <Route path="assignments" element={<AssignmentCenter role="parent" />} />
          <Route path="milestones" element={<MilestoneCenter role="parent" />} />
          <Route path="assessments" element={<AssessmentCenter role="parent" />} />
          <Route path="examinations" element={<ParentExaminationResults />} />
          <Route path="agreements" element={<AgreementsCenter role="parent" />} />
          <Route path="calendar" element={<PortalCalendar />} />
          <Route path="schedules" element={<PortalCalendar />} />
          <Route path="payments" element={<BillingCenter role="parent" />} />
          <Route path="support" element={<PortalSupport />} />
          <Route path="settings" element={<PortalSettings />} />
        </Route>

        <Route path="/portal/school" element={<ProtectedRoute allowedRoles={['SCHOOL', 'SCHOOL_ADMIN']} redirectPath="/portal"><PortalLayout /></ProtectedRoute>}>
          <Route index element={<PortalHomeWithBilling role="school" />} />
          <Route path="roster" element={<SchoolRoster />} />
          <Route path="learner-progress" element={<SchoolLearnerInsights />} />
          <Route path="onboard-student" element={<SchoolStudentOnboarding />} />
          <Route path="credentials" element={<StudentCredentialCenter role="school" />} />
          <Route path="exams" element={<SchoolExaminationOverview />} />
          <Route path="exam-history" element={<ExaminationHistory mode="history" />} />
          <Route path="reference-lookup" element={<ReferenceVerificationCenter />} />
          <Route path="agreements" element={<AgreementsCenter role="school" />} />
          <Route path="links" element={<SchoolDashboard initialTab="links" />} />
          <Route path="schedules" element={<SchoolDashboard initialTab="schedules" />} />
          <Route path="partnership" element={<SchoolDashboard initialTab="partnership" />} />
          <Route path="resources" element={<ResourceLibrary role="school" />} />
          <Route path="assignments" element={<Navigate to="/portal/school/learner-progress" replace />} />
          <Route path="milestones" element={<Navigate to="/portal/school/learner-progress" replace />} />
          <Route path="assessments" element={<SchoolLearnerInsights />} />
          <Route path="calendar" element={<PortalCalendar />} />
          <Route path="payments" element={<BillingCenter role="school" />} />
          <Route path="support" element={<PortalSupport />} />
          <Route path="settings" element={<PortalSettings />} />
        </Route>

        <Route path="/admin/login" element={<Navigate to="/portal" replace />} />
        <Route path="/login" element={<Navigate to="/portal" replace />} />
        <Route path="/admin" element={<ProtectedRoute><AdminLayout /></ProtectedRoute>}>
          <Route index element={<AdminDashboard />} />
          <Route path="schedules" element={<AdminClassSchedules />} />
          <Route path="assessments" element={<TutorExaminations />} />
          <Route path="coding-lab" element={<CodingLabStudioPage />} />
          <Route path="examinations" element={<TutorExaminations />} />
          <Route path="examination-history" element={<ExaminationHistory mode="history" />} />
          <Route path="academic-reporting" element={<AcademicReportingCenter />} />
          <Route path="reference-lookup" element={<ReferenceVerificationCenter />} />
          <Route path="agreements" element={<AgreementsCenter role="admin" />} />
          <Route path="billing" element={<AdminBilling />} />
          <Route path="reports" element={<AdminReports />} />
          <Route path="programs" element={<AdminPrograms />} />
          <Route path="programs/new" element={<AdminProgramForm />} />
          <Route path="programs/:id" element={<AdminProgramForm />} />
          <Route path="services" element={<AdminServices />} />
          <Route path="services/new" element={<AdminServiceForm />} />
          <Route path="services/:id" element={<AdminServiceForm />} />
          <Route path="blog" element={<AdminBlog />} />
          <Route path="blog/new" element={<AdminBlogForm />} />
          <Route path="blog/:id" element={<AdminBlogForm />} />
          <Route path="portfolio" element={<AdminPortfolio />} />
          <Route path="portfolio/new" element={<AdminPortfolioForm />} />
          <Route path="portfolio/:id" element={<AdminPortfolioForm />} />
          <Route path="kids-projects" element={<AdminKidsProjects />} />
          <Route path="inquiries" element={<AdminInquiries />} />
          <Route path="approvals" element={<AdminApprovals />} />
          <Route path="users" element={<AdminUsers />} />
          <Route path="pages" element={<AdminPages />} />
          <Route path="pages/new" element={<AdminPageForm />} />
          <Route path="pages/:id" element={<AdminPageForm />} />
          <Route path="promotions" element={<AdminPromotions />} />
          <Route path="students" element={<AdminStudents />} />
          <Route path="parents" element={<AdminParents />} />
          <Route path="staff" element={<AdminStaff />} />
          <Route path="tutor-subjects" element={<AdminTutorSubjects />} />
          <Route path="schools" element={<AdminSchools />} />
          <Route path="schools/onboard" element={<AdminSchoolOnboarding />} />
          <Route path="resources" element={<AdminResources />} />
          <Route path="notifications" element={<AdminNotifications />} />
          <Route path="activity" element={<AdminActivityLogs />} />
          <Route path="ecosystem" element={<AdminEcosystem />} />
          <Route path="ecosystem/showcase-submissions" element={<AdminShowcaseSubmissions />} />
          <Route path="support" element={<AdminSupportCenter />} />
          <Route path="settings" element={<AdminSettings />} />
        </Route>
        {isStandalone && <Route path="*" element={<Navigate to="/portal" replace />} />}
      </Routes>
    </Suspense>
  );
}

function AppContent() {
  const isStandalone = useStandalonePWA();
  const location = useLocation();
  const pathnameLower = location.pathname.toLowerCase();
  const isCodingLabRoute =
    pathnameLower === "/coding-lab" ||
    pathnameLower.startsWith("/coding-lab/") ||
    pathnameLower.endsWith("/coding-lab") ||
    pathnameLower.includes("/coding-lab/") ||
    pathnameLower === "/coding-game" ||
    pathnameLower.startsWith("/coding-game/");
  const isStudentAssessmentRoute = pathnameLower.startsWith("/portal/student/exams/");
  const isDistractionFreeRoute = isCodingLabRoute || isStudentAssessmentRoute;

  useEffect(() => {
    if (
      isCodingLabRoute ||
      pathnameLower === "/portal" ||
      pathnameLower === "/login" ||
      pathnameLower === "/register"
    ) {
      return;
    }
    try {
      sessionStorage.setItem(
        "jdi_coding_lab_return_path",
        `${location.pathname}${location.search}${location.hash}`
      );
    } catch {
      // Ignore storage errors
    }
  }, [isCodingLabRoute, pathnameLower, location.pathname, location.search, location.hash]);

  return (
    <>
      <AdminImpersonationBanner />
      <PageLoader />
      <ScrollToTop />
      {!isDistractionFreeRoute && <GlassRippleListener />}
      <HorizontalWheelScrollListener />
      <AuditActivityTracker />
      <AnimatedRoutes />
      {!isDistractionFreeRoute && <NotificationDrawer />}
      {!isStandalone && !isDistractionFreeRoute && <FirstVisitPromoPopup />}
      {!isStandalone && !isDistractionFreeRoute && <MarqueeBanner />}
      {!isStandalone && !isDistractionFreeRoute && <FloatingWhatsApp />}
      {!isDistractionFreeRoute && <CookieConsentManager />}
      <Suspense fallback={null}>
        <AtmosphereLayer />
        <SkybirdQuickLauncher />
      </Suspense>
    </>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <ToastProvider>
          <SessionTimeoutProvider>
            <CookieConsentProvider>
              <Router>
                <AtmosphereProvider>
                  <NotificationProvider>
                    <MetaTagsProvider>
                      <SearchProvider>
                        <AppContent />
                      </SearchProvider>
                    </MetaTagsProvider>
                  </NotificationProvider>
                </AtmosphereProvider>
              </Router>
            </CookieConsentProvider>
          </SessionTimeoutProvider>
        </ToastProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
