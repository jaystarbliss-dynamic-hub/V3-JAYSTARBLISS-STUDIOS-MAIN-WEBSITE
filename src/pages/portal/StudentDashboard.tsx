import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  Award,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Clock,
  ExternalLink,
  FileText,
  Link as LinkIcon,
  Loader2,
  Lock,
  Radio,
  Send,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import { BuildBudsLogoContainer, BuildBudsWordmark } from '../../components/common/BuildBudsBrand';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  where,
  updateDoc,
} from 'firebase/firestore';
import { auth, db, getAllClientDatabases } from '../../lib/firebase';
import SEO from '../../components/ui/SEO';
import {
  StudentAnalyticsVisualizer,
  type LearningProgressItem,
  type StudentGradeRecord,
} from '../../components/portal/StudentAnalyticsVisualizer';
import { TypingMastersAcademyCard } from '../../components/portal/TypingMastersAcademyCard';
import { useToast } from '../../contexts/ToastContext';
import { useSubscriptionEntitlement } from '../../contexts/SubscriptionEntitlementContext';
import { PortalLockdownView } from '../../components/portal/PortalLockdownView';
import PortalHeroBanner, {
  PORTAL_BANNER_BTN_LIGHT,
  PORTAL_BANNER_BTN_PRIMARY,
} from '../../components/portal/PortalHeroBanner';
import {
  calculateGradeLetter,
  calculateScorePercentage,
  computeExamMaxScore,
  isAttemptResultReleased,
  isStudentEligibleForWork,
  mergeExamRecordByPrecedence,
  normalizeWorkType,
  resolveCanonicalExamStatus,
} from '../../lib/classes';
import {
  PORTAL_CACHE_TTL,
  getPortalCache,
  setPortalCache,
} from '../../lib/portalDataCache';
import { buildEntitlementSnapshotFingerprint } from '../../lib/authoritativeEntitlement';
import { usePortalScrollRestoration } from '../../hooks/usePortalPageState';
import { getActiveImpersonation, getEffectiveAuth } from '../../utils/impersonation';
import {
  doesScheduleMatchStudent,
  formatDateKeyFriendly,
  getLagosNowParts,
  isScheduleVisibleToNonAdmin,
  normalizeScheduleWithAuthoritativeStatus,
  resolveAuthoritativeScheduleStatus,
  resolveFullStudentEnrollmentContext,
} from '../../lib/scheduleEngine';
import { useTimeZone } from '../../contexts/TimeZoneContext';
import {
  type LinkedLearnerProfile,
  fetchAssignmentsForLearner,
} from '../../lib/academicSyncEngine';
import { SyllabusTopicsList } from '../../components/portal/SyllabusTopicsList';
import { fetchAllProgramsMap } from '../../lib/programHierarchy';
import {
  calculateStudentPathwayProgress,
  computeAttendanceDerivedProgress,
  fetchStudentAttendanceRecords,
  fetchStudentPriorLearningRecognitions,
  fetchStudentProgressRecords,
} from '../../lib/learningPathwayEngine';
import {
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Tooltip as RechartsTooltip,
} from 'recharts';
import {
  fetchStudentBuildBudsLinkStatus,
  launchBuildBudsStudentSso,
  type StudentBuildBudsLinkStatusResponse,
} from '../../services/ecosystemService';
import BuildBudsShareModal from '../../components/portal/BuildBudsShareModal';

interface StudentInfo {
  id?: string;
  fullName?: string;
  name?: string;
  username?: string;
  email?: string;
  parentId?: string;
  parentEmail?: string;
  accessCode?: string;
  passcode?: string;
  class?: string;
  grade?: string;
  schoolId?: string;
  schoolName?: string;
  schoolCode?: string;
  school?: string;
  plan?: string;
  track?: string;
  subjects?: string[];
  schedule?: string;
  status?: string;
  notes?: string;
}

interface ProgramModule {
  id: string;
  title: string;
  stageName: string;
  stageNumber: number;
  trackName: string;
  completed: boolean;
  completionDate?: string;
  score?: string;
  competencies: string[];
  instructor: string;
}

interface ResourceItem {
  id: string;
  title: string;
  url?: string;
  fileUrl?: string;
  type?: string;
  docType?: string;
  description?: string;
  subject?: string;
  targetClass?: string;
  class?: string;
  classLevel?: string;
  assignedClasses?: string[];
  schoolId?: string;
  schoolName?: string;
  school?: string;
  isClassSpecific?: boolean;
  dateAdded?: string;
  createdAt?: string;
}

interface LinkItem {
  id: string;
  title: string;
  url: string;
  platform?: string;
  description?: string;
  meetingTime?: string;
}

interface ExamItem {
  id: string;
  title: string;
  link?: string;
  url?: string;
  subject?: string;
  workType?: string;
  status?: string;
  dueDate?: string;
  duration?: string;
  durationMinutes?: number;
  targetClass?: string;
  class?: string;
  passcodeProtected?: boolean;
}

interface DynamicMilestone {
  id: string;
  title: string;
  description?: string;
  status: 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED' | 'BLOCKED';
  dueDate?: string;
  completedAt?: string;
  position?: number;
}

interface DynamicAssignment {
  id: string;
  title: string;
  instructions?: string;
  tutorName?: string;
  studentName?: string;
  dueDate?: string;
  status: string;
  grade?: number;
  feedback?: string;
  submissionText?: string;
  submissionUrl?: string;
  submittedAt?: string;
  reviewedAt?: string;
  reviewStatus?: string;
  resourceUrl?: string;
  resourceTitle?: string;
}

const stableCredentialId = (studentKey: string, moduleId: string) => {
  let hash = 0;
  const source = `${studentKey}:${moduleId}`;
  for (let index = 0; index < source.length; index += 1) {
    hash = (hash * 31 + source.charCodeAt(index)) >>> 0;
  }
  return `JDS-CERT-${hash.toString(36).toUpperCase().padStart(7, '0').slice(-7)}`;
};

const normalizeSubjectsList = (raw: unknown): string[] => {
  if (Array.isArray(raw)) {
    return raw
      .flatMap((item) => {
        if (typeof item === 'string') return item.split(/[,;|]/);
        if (item && typeof item === 'object') {
          const name = (item as any).name || (item as any).title || (item as any).subject;
          return typeof name === 'string' ? [name] : [];
        }
        return [];
      })
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (typeof raw === 'string') {
    return raw
      .split(/[,;|]/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (raw && typeof raw === 'object') {
    return Object.values(raw as Record<string, unknown>)
      .filter((v): v is string => typeof v === 'string')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
};

const formatDate = (value?: string) => {
  if (!value) return 'No deadline set';
  try {
    const d = new Date(value);
    if (isNaN(d.getTime())) return value;
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  } catch {
    return value;
  }
};

export const StudentDashboard: React.FC = () => {
  const toast = useToast();
  const { effectiveTimeZone } = useTimeZone();
  const { entitlement, loading: entitlementLoading } = useSubscriptionEntitlement();

  const [student, setStudent] = useState<StudentInfo | null>(null);
  const [modules, setModules] = useState<ProgramModule[]>([]);
  const [, setClassResources] = useState<ResourceItem[]>([]);
  const [, setGeneralResources] = useState<ResourceItem[]>([]);
  const [, setPersonalResources] = useState<ResourceItem[]>([]);
  const [, setPersonalLinks] = useState<LinkItem[]>([]);
  const [exams, setExams] = useState<ExamItem[]>([]);
  const [releasedGrades, setReleasedGrades] = useState<StudentGradeRecord[]>([]);
  const [studentSchedules, setStudentSchedules] = useState<any[]>([]);
  const [dynamicMilestones, setDynamicMilestones] = useState<DynamicMilestone[]>([]);
  const [studentAssignments, setStudentAssignments] = useState<DynamicAssignment[]>([]);
  const [curriculumTopics, setCurriculumTopics] = useState<string[]>([]);
  const [enrolledProgramName, setEnrolledProgramName] = useState<string>('');
  const [attendanceProgressInfo, setAttendanceProgressInfo] = useState<{
    percentage: number;
    attendedSessions: number;
    expectedSessions: number;
    source: 'MANUAL_OVERRIDE' | 'AUTO_ATTENDANCE' | 'PRIOR_LEARNING' | 'NONE';
    completedTopics: string[];
  }>({
    percentage: 0,
    attendedSessions: 0,
    expectedSessions: 12,
    source: 'NONE',
    completedTopics: [],
  });
  const [isEdclubAllowed, setIsEdclubAllowed] = useState<boolean>(false);
  const [, setHasResourcesAllowed] = useState<boolean>(true);
  const [programDetails, setProgramDetails] = useState<{
    hasStages: boolean;
    stageNumber?: number;
    stageName?: string;
    seriesName?: string;
    nextProgramTitle?: string;
  }>({ hasStages: false });

  // Assignment Google Link Submission Modal
  const [submittingAssignment, setSubmittingAssignment] = useState<DynamicAssignment | null>(null);
  const [submissionGoogleUrl, setSubmissionGoogleUrl] = useState('');
  const [submissionNotes, setSubmissionNotes] = useState('');
  const [isSubmittingLink, setIsSubmittingLink] = useState(false);
  const [launchingBuildBuds, setLaunchingBuildBuds] = useState(false);
  const [buildBudsStatus, setBuildBudsStatus] = useState<StudentBuildBudsLinkStatusResponse | null>(null);
  const [buildBudsStatusLoading, setBuildBudsStatusLoading] = useState(false);
  const [shareBuildBudsOpen, setShareBuildBudsOpen] = useState(false);

  const [loading, setLoading] = useState(true);

  usePortalScrollRestoration('student_dashboard', 'student');

  const currentEntitlementFingerprint = buildEntitlementSnapshotFingerprint(entitlement);

  const fetchStudentData = async (forceRefresh = false) => {
    const cachedSnapshot = !forceRefresh
      ? getPortalCache<{
          entitlementFingerprint?: string;
          student: StudentInfo | null;
          modules: ProgramModule[];
          exams: ExamItem[];
          releasedGrades: StudentGradeRecord[];
          studentSchedules: any[];
          dynamicMilestones: DynamicMilestone[];
          studentAssignments: DynamicAssignment[];
          curriculumTopics: string[];
          enrolledProgramName: string;
          attendanceProgressInfo: {
            percentage: number;
            attendedSessions: number;
            expectedSessions: number;
            source: 'MANUAL_OVERRIDE' | 'AUTO_ATTENDANCE' | 'PRIOR_LEARNING' | 'NONE';
            completedTopics: string[];
          };
          isEdclubAllowed: boolean;
          programDetails: {
            hasStages: boolean;
            stageNumber?: number;
            stageName?: string;
            seriesName?: string;
            nextProgramTitle?: string;
          };
        }>('student_dashboard_snapshot', 'student', PORTAL_CACHE_TTL.DASHBOARD_FRESH_MS, {
          allowStale: true,
          staleMaxAgeMs: PORTAL_CACHE_TTL.DASHBOARD_STALE_MS,
        })
      : null;

    const snapshotMatchesEntitlement =
      Boolean(cachedSnapshot?.data?.student) &&
      cachedSnapshot?.data?.entitlementFingerprint === currentEntitlementFingerprint;

    if (cachedSnapshot?.data?.student) {
      const snap = cachedSnapshot.data;
      setStudent(snap.student);
      setModules(snap.modules || []);
      setExams(snap.exams || []);
      setReleasedGrades(snap.releasedGrades || []);
      setStudentSchedules(snap.studentSchedules || []);
      setDynamicMilestones(snap.dynamicMilestones || []);
      setStudentAssignments(snap.studentAssignments || []);
      setCurriculumTopics(snap.curriculumTopics || []);
      setEnrolledProgramName(snap.enrolledProgramName || '');
      if (snap.attendanceProgressInfo) setAttendanceProgressInfo(snap.attendanceProgressInfo);
      setIsEdclubAllowed(Boolean(snap.isEdclubAllowed));
      if (snap.programDetails) setProgramDetails(snap.programDetails);
      setLoading(false);
      // Fresh cache hit only skips re-fetch when authoritative entitlement matches the snapshot
      if (cachedSnapshot.isFresh && snapshotMatchesEntitlement) {
        return;
      }
    } else {
      setLoading(true);
    }

    try {
      const authUser = auth.currentUser;
      const effectiveAuth = getEffectiveAuth();
      const activeImp = getActiveImpersonation();
      const isMasquerading = Boolean(effectiveAuth.isMasquerading && activeImp?.targetUser);
      const impTarget = isMasquerading ? activeImp?.targetUser : null;
      const adminAuthUid = authUser?.uid || '';
      const rawImpUid = isMasquerading ? String(effectiveAuth.effectiveUid || impTarget?.uid || '').trim() : '';
      const lookupUid = isMasquerading
        ? rawImpUid && rawImpUid !== adminAuthUid
          ? rawImpUid
          : undefined
        : authUser?.uid;
      const studentUsername = isMasquerading ? '' : sessionStorage.getItem('studentUsername');
      const studentAccessCode = isMasquerading ? '' : sessionStorage.getItem('studentAccessCode');
      const cachedStudentId = isMasquerading
        ? String(effectiveAuth.effectiveStudentDocId || impTarget?.studentDocId || impTarget?.id || '').trim() || null
        : sessionStorage.getItem('studentDocId');
      const cachedClass = isMasquerading
        ? String(effectiveAuth.effectiveClass || impTarget?.class || impTarget?.classLevel || '').trim() || null
        : sessionStorage.getItem('studentClass');
      const fallbackSchoolId = isMasquerading
        ? String(effectiveAuth.effectiveSchoolId || impTarget?.schoolId || '').trim()
        : sessionStorage.getItem('schoolId') || sessionStorage.getItem('studentSchoolId') || '';
      const fallbackSchoolName = isMasquerading
        ? String(impTarget?.schoolName || '').trim()
        : sessionStorage.getItem('schoolName') || sessionStorage.getItem('studentSchoolName') || '';

      let studentRecord: StudentInfo | null = null;
      let studentId = cachedStudentId || '';

      // 1. Direct document query if ID available (merge students + individualStudents so partial stubs never mask school/class)
      if (cachedStudentId) {
        try {
          const [directDoc, indivDoc] = await Promise.all([
            getDoc(doc(db, 'students', cachedStudentId)).catch(() => null),
            getDoc(doc(db, 'individualStudents', cachedStudentId)).catch(() => null),
          ]);
          if (directDoc?.exists() || indivDoc?.exists()) {
            const stdData = (directDoc?.exists() ? directDoc.data() : {}) as Record<string, any>;
            const indData = (indivDoc?.exists() ? indivDoc.data() : {}) as Record<string, any>;
            studentRecord = {
              id: cachedStudentId,
              ...indData,
              ...stdData,
              schoolId: stdData.schoolId || indData.schoolId || fallbackSchoolId || '',
              schoolName:
                stdData.schoolName ||
                stdData.school ||
                indData.schoolName ||
                indData.school ||
                fallbackSchoolName ||
                '',
              class: stdData.class || stdData.grade || indData.class || indData.grade || cachedClass || '',
              fullName: stdData.fullName || stdData.name || indData.fullName || indData.name || '',
            } as StudentInfo;
          }
        } catch (e) {
          console.warn('Direct studentDoc lookup warning:', e);
        }
      }

      // 2. Query collections by username / accessCode / uid
      if (!studentRecord) {
        const queryList: any[] = [];
        if (lookupUid) {
          queryList.push(query(collection(db, 'students'), where('firebaseUid', '==', lookupUid), limit(1)));
          queryList.push(query(collection(db, 'individualStudents'), where('firebaseUid', '==', lookupUid), limit(1)));
          queryList.push(query(collection(db, 'students'), where('userId', '==', lookupUid), limit(1)));
          queryList.push(query(collection(db, 'individualStudents'), where('userId', '==', lookupUid), limit(1)));
        }
        if (studentUsername) {
          queryList.push(query(collection(db, 'students'), where('username', '==', studentUsername), limit(1)));
          queryList.push(query(collection(db, 'individualStudents'), where('username', '==', studentUsername), limit(1)));
        }
        if (studentAccessCode) {
          queryList.push(query(collection(db, 'students'), where('accessCode', '==', studentAccessCode), limit(1)));
          queryList.push(query(collection(db, 'individualStudents'), where('accessCode', '==', studentAccessCode), limit(1)));
        }

        const snapshots = await Promise.all(queryList.map((q) => getDocs(q).catch(() => null)));
        for (const snap of snapshots) {
          if (snap && !snap.empty) {
            const targetDoc = snap.docs[0];
            studentRecord = { id: targetDoc.id, ...(targetDoc.data() as object) } as StudentInfo;
            studentId = targetDoc.id;
            break;
          }
        }
      }

      // 3. Fallback to session credentials
      if (!studentRecord) {
        const sessionName = isMasquerading
          ? effectiveAuth.effectiveName || impTarget?.name || ''
          : sessionStorage.getItem('studentName') || sessionStorage.getItem('userName');
        const sessionEmail = isMasquerading
          ? effectiveAuth.effectiveEmail || impTarget?.email || ''
          : sessionStorage.getItem('studentEmail') || authUser?.email || '';
        const sessionSchool = fallbackSchoolName;
        const sessionSchoolId = fallbackSchoolId;
        const sessionClass = cachedClass || '';
        const sessionPlan = isMasquerading ? '' : sessionStorage.getItem('studentPlan') || '';

        if (sessionName || sessionEmail || lookupUid) {
          studentRecord = {
            id: cachedStudentId || lookupUid || 'session-student',
            fullName: sessionName || 'Student',
            name: sessionName || 'Student',
            email: sessionEmail,
            schoolName: sessionSchool,
            schoolId: sessionSchoolId,
            class: sessionClass,
            plan: sessionPlan
          };
        }
      }

      if (!studentRecord) {
        setStudent(null);
        setLoading(false);
        return;
      }

      // Resolve school name & school info dynamically
      if (!studentRecord.schoolName && studentRecord.school) {
        studentRecord.schoolName = studentRecord.school;
      }
      if (!studentRecord.schoolName && fallbackSchoolName) {
        studentRecord.schoolName = fallbackSchoolName;
      }
      if (!studentRecord.schoolId && fallbackSchoolId) {
        studentRecord.schoolId = fallbackSchoolId;
      }

      let progName = (studentRecord as any).programName || (studentRecord as any).program || studentRecord.plan || (studentRecord as any).track || '';
      let edclubAccess = false;
      let resAccess = true;

      studentRecord.subjects = normalizeSubjectsList(studentRecord.subjects);

      const assignedProgramsList: string[] = Array.from(new Set([
        studentRecord.plan,
        (studentRecord as any).track,
        (studentRecord as any).programName,
        (studentRecord as any).programTitle,
        ...normalizeSubjectsList((studentRecord as any).enrolledPrograms),
        ...studentRecord.subjects,
        ...normalizeSubjectsList((studentRecord as any).plans),
        ...normalizeSubjectsList((studentRecord as any).programs)
      ])).filter(Boolean).map(s => String(s).trim().toLowerCase());

      const schoolAliasSet = new Set<string>();
      const schoolProgramIdSet = new Set<string>();
      const schoolProgramTitleSet = new Set<string>();
      const addSchoolAlias = (v: unknown) => {
        const s = String(v ?? '').trim();
        if (s && s !== 'private' && s !== 'none') schoolAliasSet.add(s);
      };
      const collectSchoolPrograms = (schData: Record<string, any>) => {
        const schPrograms: any[] = Array.isArray(schData.programs) ? schData.programs : [];
        schPrograms.forEach((p: any) => {
          if (typeof p === 'string' && p.trim()) {
            schoolProgramTitleSet.add(p.trim());
          } else if (p && typeof p === 'object') {
            if (p.id) schoolProgramIdSet.add(String(p.id).trim());
            if (p.programId) schoolProgramIdSet.add(String(p.programId).trim());
            if (p.name) schoolProgramTitleSet.add(String(p.name).trim());
            if (p.title) schoolProgramTitleSet.add(String(p.title).trim());
          }
        });
      };

      // If student belongs to a school, inspect the school's configured programs & details
      if (studentRecord.schoolId) {
        addSchoolAlias(studentRecord.schoolId);
        try {
          let schDoc: any = await getDoc(doc(db, 'schools', studentRecord.schoolId));
          if (!schDoc.exists()) {
            const [bySid, byScode, byCode] = await Promise.all([
              getDocs(query(collection(db, 'schools'), where('schoolId', '==', studentRecord.schoolId), limit(1))).catch(() => ({ docs: [] } as any)),
              getDocs(query(collection(db, 'schools'), where('schoolCode', '==', studentRecord.schoolId), limit(1))).catch(() => ({ docs: [] } as any)),
              getDocs(query(collection(db, 'schools'), where('code', '==', studentRecord.schoolId), limit(1))).catch(() => ({ docs: [] } as any)),
            ]);
            const found = bySid.docs?.[0] || byScode.docs?.[0] || byCode.docs?.[0];
            if (found) schDoc = found;
          }
          if (schDoc?.exists?.()) {
            const schData = schDoc.data() || {};
            studentRecord.schoolId = schDoc.id;
            addSchoolAlias(schDoc.id);
            addSchoolAlias(schData.schoolId);
            addSchoolAlias(schData.code);
            addSchoolAlias(schData.schoolCode);
            addSchoolAlias(schData.name);
            addSchoolAlias(schData.schoolName);
            collectSchoolPrograms(schData);
            if (schData.name && !studentRecord.schoolName) {
              studentRecord.schoolName = schData.name;
            }
            sessionStorage.setItem('studentSchoolName', schData.name || studentRecord.schoolName || '');
            sessionStorage.setItem('studentSchoolId', schDoc.id);
            sessionStorage.setItem('schoolId', schDoc.id);
            if (schData.name) sessionStorage.setItem('schoolName', schData.name);

            const schPrograms: any[] = Array.isArray(schData.programs) ? schData.programs : [];
            if (schPrograms.length > 0) {
              const studentProgId = (studentRecord as any).programId || (studentRecord as any).assignedProgramId;
              schPrograms.forEach(p => {
                const pName = String(p.name || p.title || '').trim().toLowerCase();
                const isAssigned = (studentProgId && p.id === studentProgId) ||
                  assignedProgramsList.length === 0 ||
                  assignedProgramsList.some(ap => ap === pName || ap.includes(pName) || pName.includes(ap));

                if (isAssigned) {
                  if (!progName) progName = p.name;
                  if (p.hasEdclub === true || p.hasEdClub === true || pName.includes('digital literacy') || pName.includes('typing')) {
                    edclubAccess = true;
                  }
                  if (p.hasResources !== false) {
                    resAccess = true;
                  }
                }
              });

              if (!progName) {
                const explicitGeneral = schPrograms.find(p => p.isGeneralProgram === true);
                if (explicitGeneral) {
                  progName = explicitGeneral.name || explicitGeneral.title || '';
                  if (explicitGeneral.hasEdclub || String(explicitGeneral.name || '').toLowerCase().includes('digital literacy')) {
                    edclubAccess = true;
                  }
                }
              }
            }
          }
        } catch (e) {
          console.warn('School lookup notice in student dashboard:', e);
        }
      } else if (studentRecord.schoolName) {
        addSchoolAlias(studentRecord.schoolName);
        // Query school by name
        try {
          const schQuery = query(collection(db, 'schools'), where('name', '==', studentRecord.schoolName), limit(1));
          const schSnap = await getDocs(schQuery);
          if (!schSnap.empty) {
            const schDoc = schSnap.docs[0];
            const schData = schDoc.data();
            studentRecord.schoolId = schDoc.id;
            addSchoolAlias(schDoc.id);
            addSchoolAlias(schData.schoolId);
            addSchoolAlias(schData.code);
            addSchoolAlias(schData.schoolCode);
            addSchoolAlias(schData.name);
            addSchoolAlias(schData.schoolName);
            collectSchoolPrograms(schData);
            sessionStorage.setItem('studentSchoolId', schDoc.id);
            sessionStorage.setItem('schoolId', schDoc.id);
            sessionStorage.setItem('studentSchoolName', schData.name || studentRecord.schoolName);
            if (schData.name) sessionStorage.setItem('schoolName', schData.name);
            if (Array.isArray(schData.programs) && schData.programs.length > 0 && !progName) {
              const explicitGen = schData.programs.find((p: any) => p.isGeneralProgram === true);
              if (explicitGen) {
                progName = explicitGen.name || explicitGen.title || '';
              }
            }
          }
        } catch (e) {
          console.warn('School by name query notice:', e);
        }
      }

      if (studentRecord.schoolId) {
        try {
          const spSnap = await getDocs(
            query(collection(db, 'schoolPrograms'), where('schoolId', '==', studentRecord.schoolId))
          ).catch(() => ({ docs: [] } as any));
          (spSnap.docs || []).forEach((spDoc: any) => {
            const sp = spDoc.data() || {};
            if (spDoc.id) schoolProgramIdSet.add(String(spDoc.id).trim());
            if (sp.programId) schoolProgramIdSet.add(String(sp.programId).trim());
            if (sp.title) schoolProgramTitleSet.add(String(sp.title).trim());
            if (sp.name) schoolProgramTitleSet.add(String(sp.name).trim());
          });
        } catch {
          // non-fatal
        }
      }

      // Reuse cached programs catalog map (avoids duplicate full-collection download of `programs`)
      let matchedProgramDoc: any = null;
      let cachedAllProgramsMap = new Map<string, any>();
      const selectedIds: string[] = Array.isArray((studentRecord as any).selectedProgramIds)
        ? (studentRecord as any).selectedProgramIds
        : Array.isArray((studentRecord as any).assignedTrackIds)
        ? (studentRecord as any).assignedTrackIds
        : [];
      try {
        cachedAllProgramsMap = await fetchAllProgramsMap().catch(() => new Map());
        cachedAllProgramsMap.forEach((p: any, progId: string) => {
          const pTitle = String(p.title || p.name || '').trim().toLowerCase();
          const isIdMatch = selectedIds.includes(progId) || (studentRecord as any).programId === progId;
          const isMatch =
            isIdMatch ||
            assignedProgramsList.some(ap => ap === pTitle || ap.includes(pTitle) || pTitle.includes(ap)) ||
            (progName && (pTitle === progName.toLowerCase().trim() || pTitle.includes(progName.toLowerCase().trim()) || progName.toLowerCase().trim().includes(pTitle)));
          if (isMatch) {
            if (!matchedProgramDoc) matchedProgramDoc = p;
            if (!progName) progName = p.title || p.name || '';
            if (p.hasEdclub === true || p.hasEdClub === true || pTitle.includes('digital literacy') || pTitle.includes('typing')) {
              edclubAccess = true;
            }
          }
        });
      } catch (e) {
        console.warn('Programs lookup error:', e);
      }

      const isDigitalLitOrTyping = assignedProgramsList.some(ap => 
        ap.includes('digital literacy') || 
        ap.includes('digitalliteracy') || 
        ap.includes('typing') || 
        ap.includes('edclub') || 
        ap.includes('keyboard')
      ) || String(progName || '').toLowerCase().includes('digital literacy') || String(studentRecord.plan || '').toLowerCase().includes('digital literacy');

      if (!edclubAccess && isDigitalLitOrTyping) {
        edclubAccess = true;
      }

      const resolvedProgramTitle =
        progName ||
        studentRecord.plan ||
        (studentRecord as any).track ||
        'Pending Programme Confirmation';
      setEnrolledProgramName(resolvedProgramTitle);
      setIsEdclubAllowed(edclubAccess);
      setHasResourcesAllowed(resAccess);

      setStudent(studentRecord);

      // Determine Stages Configuration:
      const hasSeries = Boolean(
        matchedProgramDoc?.seriesName ||
        matchedProgramDoc?.hasStages ||
        (matchedProgramDoc?.stageNumber && Number(matchedProgramDoc.stageNumber) > 1)
      );

      const resolvedProgramDetails = {
        hasStages: hasSeries,
        stageNumber: matchedProgramDoc?.stageNumber ? Number(matchedProgramDoc.stageNumber) : undefined,
        stageName: matchedProgramDoc?.stageName || undefined,
        seriesName: matchedProgramDoc?.seriesName || undefined,
        nextProgramTitle: matchedProgramDoc?.nextProgramTitle || undefined,
      };
      setProgramDetails(resolvedProgramDetails);

      // Weekly curriculum topics from program definition (if set by admin/tutor)
      let resolvedCurriculumTopics: string[] = [];
      if (Array.isArray(matchedProgramDoc?.curriculum) && matchedProgramDoc.curriculum.length > 0) {
        resolvedCurriculumTopics = matchedProgramDoc.curriculum;
        setCurriculumTopics(matchedProgramDoc.curriculum);
      } else {
        setCurriculumTopics([]);
      }

      const assignedClass = (studentRecord.class || studentRecord.grade || cachedClass || '').trim();
      const currentStudentId = studentId;
      const recordLinkedUid = String(
        (studentRecord as any).firebaseUid || (studentRecord as any).userId || ''
      ).trim();
      const currentUid = isMasquerading
        ? (recordLinkedUid && recordLinkedUid !== adminAuthUid ? recordLinkedUid : lookupUid) || undefined
        : authUser?.uid;

      let resolvedAttendanceProgressInfo: {
        percentage: number;
        attendedSessions: number;
        expectedSessions: number;
        source: 'MANUAL_OVERRIDE' | 'AUTO_ATTENDANCE' | 'PRIOR_LEARNING' | 'NONE';
        completedTopics: string[];
      } = {
        percentage: 0,
        attendedSessions: 0,
        expectedSessions: 12,
        source: 'NONE',
        completedTopics: [],
      };

      // 0. Attendance-Driven Automatic Learning Progress (respects manual tutor overrides & prior learning)
      try {
        const studentIdKeys = Array.from(
          new Set([currentStudentId, currentUid, (studentRecord as any).studentId].filter(Boolean) as string[])
        );
        const [allProgramsMap, progressRecs, priorRecs, attendanceRecs] = await Promise.all([
          cachedAllProgramsMap.size > 0
            ? Promise.resolve(cachedAllProgramsMap)
            : fetchAllProgramsMap().catch(() => new Map()),
          currentStudentId ? fetchStudentProgressRecords(currentStudentId).catch(() => []) : Promise.resolve([]),
          currentStudentId ? fetchStudentPriorLearningRecognitions(currentStudentId).catch(() => []) : Promise.resolve([]),
          fetchStudentAttendanceRecords(studentIdKeys).catch(() => []),
        ]);

        const pathway = calculateStudentPathwayProgress({
          studentRecord,
          programsMap: allProgramsMap,
          progressRecords: progressRecs,
          priorLearningRecords: priorRecs,
          attendanceRecords: attendanceRecs,
        });

        const activeUnit =
          pathway.currentUnits[0] ||
          pathway.nextRecommendedUnits[0] ||
          pathway.completedUnitsList[0] ||
          null;

        if (activeUnit) {
          resolvedAttendanceProgressInfo = {
            percentage: activeUnit.selfProgress,
            attendedSessions: activeUnit.attendedSessionsCount,
            expectedSessions: activeUnit.expectedDurationSessions,
            source: activeUnit.progressSource,
            completedTopics: activeUnit.completedTopics || [],
          };
          setAttendanceProgressInfo(resolvedAttendanceProgressInfo);
          if (
            (!Array.isArray(matchedProgramDoc?.curriculum) || matchedProgramDoc.curriculum.length === 0) &&
            Array.isArray(activeUnit.program.curriculum) &&
            activeUnit.program.curriculum.length > 0
          ) {
            resolvedCurriculumTopics = activeUnit.program.curriculum;
            setCurriculumTopics(activeUnit.program.curriculum);
          }
        } else {
          const fallbackTopicsLen = Array.isArray(matchedProgramDoc?.curriculum)
            ? matchedProgramDoc.curriculum.length
            : 0;
          const derived = computeAttendanceDerivedProgress(attendanceRecs, matchedProgramDoc, {
            studentIds: studentIdKeys,
            fallbackTopicsCount: fallbackTopicsLen,
          });
          resolvedAttendanceProgressInfo = {
            percentage: derived.percentage,
            attendedSessions: derived.attendedSessions,
            expectedSessions: derived.expectedSessions,
            source: derived.attendedSessions > 0 ? 'AUTO_ATTENDANCE' : 'NONE',
            completedTopics: [],
          };
          setAttendanceProgressInfo(resolvedAttendanceProgressInfo);
        }
      } catch (progErr) {
        console.warn('Attendance-driven learning progress lookup warning:', progErr);
      }

      // 1. Fetch Dynamic Milestones from Firestore
      const milestoneList: DynamicMilestone[] = [];
      try {
        const milestoneQueries = [
          getDocs(query(collection(db, 'milestones'), where('targetType', '==', 'STUDENT'), where('targetId', '==', currentStudentId))),
          ...(currentUid ? [getDocs(query(collection(db, 'milestones'), where('studentUserId', '==', currentUid)))] : []),
          ...(studentRecord.schoolId ? [getDocs(query(collection(db, 'milestones'), where('targetType', '==', 'SCHOOL'), where('targetId', '==', studentRecord.schoolId)))] : [])
        ];
        const milestoneSnaps = await Promise.all(milestoneQueries.map(q => q.catch(() => ({ docs: [] } as any))));
        const seenMilestones = new Set<string>();
        milestoneSnaps.forEach(snap => {
          snap.docs?.forEach((d: any) => {
            if (!seenMilestones.has(d.id)) {
              seenMilestones.add(d.id);
              const data = d.data();
              milestoneList.push({
                id: d.id,
                title: data.title || 'Curriculum Milestone',
                description: data.description,
                status: data.status || 'NOT_STARTED',
                dueDate: data.dueDate?.toDate ? data.dueDate.toDate().toISOString() : data.dueDate,
                completedAt: data.completedAt?.toDate ? data.completedAt.toDate().toISOString() : data.completedAt,
                position: Number(data.position) || 0,
              });
            }
          });
        });
        milestoneList.sort((a, b) => (a.position || 0) - (b.position || 0));
      } catch (mErr) {
        console.warn('Milestones fetch warning:', mErr);
      }
      setDynamicMilestones(milestoneList);

      // 2. Fetch Real Assignments from Unified Academic Sync Engine + Firestore & Netlify Functions
      const assignmentList: DynamicAssignment[] = [];
      const seenAssignments = new Set<string>();
      try {
        const learnerProfileForSync: LinkedLearnerProfile = {
          id: currentStudentId || currentUid || 'student',
          studentUid: currentUid || '',
          allIds: Array.from(new Set([currentStudentId, currentUid].filter(Boolean) as string[])),
          fullName: studentRecord.fullName || studentRecord.name || 'Student',
          username: studentRecord.username,
          email: studentRecord.email,
          className: assignedClass || 'Grade 1',
          schoolId: studentRecord.schoolId || '',
          schoolAliases: [
            studentRecord.schoolId,
            studentRecord.schoolCode,
            studentRecord.schoolName,
            studentRecord.school,
          ]
            .map((v) => String(v || '').trim())
            .filter(Boolean),
          schoolName: studentRecord.schoolName || studentRecord.school || '',
          programName: resolvedProgramTitle,
          programIds: Array.from(
            new Set([
              ...((studentRecord as any).selectedProgramIds || []),
              ...((studentRecord as any).assignedProgramIds || []),
              ...((studentRecord as any).assignedTrackIds || []),
              ...((studentRecord as any).enrolledProgramIds || []),
              ...((studentRecord as any).programId ? [(studentRecord as any).programId] : []),
            ].filter(Boolean))
          ),
          programTitles: Array.from(
            new Set([
              resolvedProgramTitle,
              (studentRecord as any).programName,
              (studentRecord as any).track,
              studentRecord.plan,
            ].filter(Boolean))
          ),
          track: (studentRecord as any).track || studentRecord.plan || '',
          isSchoolStudent: Boolean(studentRecord.schoolId || studentRecord.schoolName),
          source: studentRecord.schoolId ? 'students' : 'individualStudents',
        };

        const syncedList = await fetchAssignmentsForLearner(learnerProfileForSync).catch(() => []);
        syncedList.forEach((a) => {
          if (!seenAssignments.has(a.id)) {
            seenAssignments.add(a.id);
            assignmentList.push({
              id: a.id,
              title: a.title,
              instructions: a.instructions,
              tutorName: a.tutorName,
              studentName: a.studentName,
              dueDate: a.dueDate || undefined,
              status: a.status === 'PENDING' || a.status === 'OVERDUE' ? 'PUBLISHED' : a.status,
              grade: a.grade ?? undefined,
              feedback: a.feedback || undefined,
              submissionText: a.submissionText || undefined,
              submissionUrl: a.submissionUrl || undefined,
              submittedAt: a.submittedAt || undefined,
              reviewedAt: a.reviewedAt || undefined,
              reviewStatus: a.reviewStatus || undefined,
              resourceUrl: a.resourceUrl || undefined,
              resourceTitle: a.resourceTitle || undefined,
            });
          }
        });

        if (!isMasquerading) {
          const token = await authUser?.getIdToken();
          if (token) {
            const assRes = await fetch('/.netlify/functions/academic-assignments', {
              headers: { Authorization: `Bearer ${token}` }
            }).catch(() => null);
            if (assRes && assRes.ok) {
              const assData = await assRes.json().catch(() => ({}));
              if (Array.isArray(assData.assignments)) {
                assData.assignments.forEach((a: any) => {
                  if (!seenAssignments.has(a.id)) {
                    seenAssignments.add(a.id);
                    assignmentList.push(a);
                  }
                });
              }
            }
          }
        }
      } catch (aErr) {
        console.warn('Assignments fetch warning:', aErr);
      }
      setStudentAssignments(assignmentList);

      // 3. Resources & Schedules
      let personalResourceResults: any[] = [];
      let personalLinkResults: any[] = [];
      let resourceSnapshot: any = { docs: [] };
      let examSnapshot: any = { docs: [] };

      try {
        const pResQueries = currentStudentId || currentUid
          ? [
              getDocs(query(collection(db, 'personalResources'), where('studentId', '==', currentStudentId))).catch(() => ({ docs: [] } as any)),
              ...(currentUid
                ? [getDocs(query(collection(db, 'personalResources'), where('userId', '==', currentUid))).catch(() => ({ docs: [] } as any))]
                : []),
            ]
          : [];

        const pLinkQueries = currentStudentId || currentUid
          ? [
              getDocs(query(collection(db, 'personalLinks'), where('studentId', '==', currentStudentId))).catch(() => ({ docs: [] } as any)),
              ...(currentUid
                ? [getDocs(query(collection(db, 'personalLinks'), where('userId', '==', currentUid))).catch(() => ({ docs: [] } as any))]
                : []),
              ...(studentRecord.schoolId
                ? [getDocs(query(collection(db, 'personalLinks'), where('schoolId', '==', studentRecord.schoolId))).catch(() => ({ docs: [] } as any))]
                : []),
            ]
          : [];

        const scopedSchoolId = String(studentRecord.schoolId || '').trim();
        const [pRes, pLink, rSnap, eSnap, jdiExamsSnap, schoolExamsSnap] = await Promise.all([
          Promise.all(pResQueries),
          Promise.all(pLinkQueries),
          getDocs(query(collection(db, 'resources'), limit(25))).catch(() => ({ docs: [] } as any)),
          getDocs(query(collection(db, 'exams'), limit(50))).catch(() => ({ docs: [] } as any)),
          getDocs(
            query(
              collection(db, 'jdiExams'),
              where('status', 'in', ['active', 'published', 'scheduled', 'ongoing', 'ACTIVE', 'PUBLISHED']),
              limit(80)
            )
          ).catch(() =>
            getDocs(query(collection(db, 'jdiExams'), limit(80))).catch(() => ({ docs: [] } as any))
          ),
          scopedSchoolId
            ? getDocs(
                query(collection(db, 'schoolExams'), where('schoolId', '==', scopedSchoolId), limit(60))
              ).catch(() => ({ docs: [] } as any))
            : Promise.resolve({ docs: [] } as any),
        ]);

        personalResourceResults = pRes;
        personalLinkResults = pLink;
        resourceSnapshot = rSnap;
        examSnapshot = {
          eDocs: eSnap.docs || [],
          schoolDocs: schoolExamsSnap.docs || [],
          jdiDocs: jdiExamsSnap.docs || [],
        };
      } catch (rErr) {
        console.warn('Resources & schedules fetch warning:', rErr);
      }

      const personalResourceMap = new Map<string, ResourceItem>();
      personalResourceResults.forEach((snap) => {
        snap?.docs?.forEach?.((item: any) => personalResourceMap.set(item.id, { id: item.id, ...item.data() } as ResourceItem)) ||
        snap?.forEach?.((item: any) => personalResourceMap.set(item.id, { id: item.id, ...item.data() } as ResourceItem));
      });
      setPersonalResources(Array.from(personalResourceMap.values()));

      const personalLinkMap = new Map<string, LinkItem>();
      personalLinkResults.forEach((snap) => {
        snap?.docs?.forEach?.((item: any) => personalLinkMap.set(item.id, { id: item.id, ...item.data() } as LinkItem)) ||
        snap?.forEach?.((item: any) => personalLinkMap.set(item.id, { id: item.id, ...item.data() } as LinkItem));
      });
      setPersonalLinks(Array.from(personalLinkMap.values()));

      const classList: ResourceItem[] = [];
      const generalList: ResourceItem[] = [];

      const isUniversalResource = (item: any) => {
        const itemClasses: string[] = Array.isArray(item.assignedClasses) 
          ? item.assignedClasses 
          : (item.targetClass ? [item.targetClass] : (item.class ? [item.class] : []));
        const cl = (item.classLevel || item.gradeLevel || '').toLowerCase().trim();
        const category = (item.category || '').toLowerCase().trim();

        if (category === 'both' || category === 'universal' || category === 'general' || category === 'all') return true;
        if (itemClasses.some(c => ['all classes', 'all', 'general', 'universal'].includes(c.toLowerCase().trim()))) return true;
        if (cl === 'all classes' || cl === 'all' || cl === 'general' || cl === 'universal' || (!cl && itemClasses.length === 0)) return true;
        return false;
      };

      const isItemForClass = (item: any) => {
        if (!assignedClass) return false;
        const target = assignedClass.toLowerCase().trim();
        const itemClasses: string[] = Array.isArray(item.assignedClasses) 
          ? item.assignedClasses 
          : (item.targetClass ? [item.targetClass] : (item.class ? [item.class] : []));
        
        if (itemClasses.length > 0) {
          return itemClasses.some(c => {
            const lc = c.toLowerCase().trim();
            return lc === target || lc.includes(target) || target.includes(lc);
          });
        }

        const cl = (item.classLevel || item.gradeLevel || '').toLowerCase().trim();
        if (cl && cl !== 'all classes' && cl !== 'all' && cl !== 'general') {
          return cl === target || cl.includes(target) || target.includes(cl);
        }

        return false;
      };

      (resourceSnapshot.docs || []).forEach((resourceDoc: any) => {
        const item = { id: resourceDoc.id, ...resourceDoc.data() } as ResourceItem;
        if (isItemForClass(item)) {
          classList.push({ ...item, isClassSpecific: true });
        } else if (isUniversalResource(item)) {
          generalList.push({ ...item, isClassSpecific: false });
        }
      });

      const activeSchoolId = studentRecord.schoolId || sessionStorage.getItem('schoolId') || studentRecord.school;
      try {
        const schoolResourceSnap = await getDocs(
          activeSchoolId
            ? query(collection(db, 'schoolResources'), where('schoolId', '==', activeSchoolId), limit(50))
            : query(collection(db, 'schoolResources'), limit(50))
        ).catch(() => ({ docs: [] } as any));

        schoolResourceSnap.docs?.forEach((resourceDoc: any) => {
          const item = { id: resourceDoc.id, ...resourceDoc.data() } as ResourceItem;
          if (!activeSchoolId || !item.schoolId || item.schoolId === activeSchoolId || item.schoolName === studentRecord?.schoolName || item.school === studentRecord?.school) {
            const isMatch = isItemForClass(item);
            const isUniv = isUniversalResource(item);
            if (isMatch) {
              if (!classList.some((resource) => resource.id === item.id)) {
                classList.push({ ...item, isClassSpecific: true });
              }
            } else if (isUniv) {
              if (!generalList.some((resource) => resource.id === item.id)) {
                generalList.push({ ...item, isClassSpecific: false });
              }
            }
          }
        });
      } catch (error) {
        console.warn('School resource lookup failed:', error);
      }

      setClassResources(classList);
      setGeneralResources(generalList);

      const examMap = new Map<string, ExamItem>();
      const rawExamLookup = new Map<string, any>();
      const studentSchoolAliases = Array.from(
        new Set(
          [
            ...Array.from(schoolAliasSet),
            activeSchoolId,
            studentRecord.schoolId,
            (studentRecord as any).schoolDocId,
            studentRecord.schoolCode,
            studentRecord.schoolName,
            studentRecord.school,
            sessionStorage.getItem('schoolId'),
            sessionStorage.getItem('studentSchoolId'),
            sessionStorage.getItem('schoolName'),
            sessionStorage.getItem('studentSchoolName'),
          ]
            .map((v) => String(v || '').trim())
            .filter(Boolean)
        )
      );
      const studentIdentityAliases = Array.from(
        new Set(
          [
            currentStudentId,
            currentUid,
            studentRecord.id,
            (studentRecord as any).firebaseUid,
            (studentRecord as any).userId,
            (studentRecord as any).studentDocId,
            isMasquerading ? '' : sessionStorage.getItem('studentDocId'),
          ]
            .map((v) => String(v || '').trim())
            .filter((v) => Boolean(v) && (!isMasquerading || !adminAuthUid || v !== adminAuthUid))
        )
      );

      const nowMs = Date.now();
      const registerRawExam = (examDoc: any, source: 'exams' | 'schoolExams' | 'jdiExams') => {
        if (!examDoc?.id) return;
        const raw = examDoc.data?.() || {};
        const merged = mergeExamRecordByPrecedence(
          rawExamLookup.get(examDoc.id),
          { id: examDoc.id, ...raw },
          source,
          nowMs
        );
        rawExamLookup.set(examDoc.id, merged);
      };

      (examSnapshot.eDocs || []).forEach((d: any) => registerRawExam(d, 'exams'));
      (examSnapshot.schoolDocs || []).forEach((d: any) => registerRawExam(d, 'schoolExams'));
      (examSnapshot.jdiDocs || []).forEach((d: any) => registerRawExam(d, 'jdiExams'));

      rawExamLookup.forEach((raw, examId) => {
        const canonicalStatus = resolveCanonicalExamStatus(raw, nowMs);
        if (canonicalStatus === 'draft' || canonicalStatus === 'archived' || canonicalStatus === 'completed') {
          return;
        }
        const normalizedRaw = { ...raw, status: canonicalStatus };
        if (
          isStudentEligibleForWork(
            {
              id: currentStudentId,
              uid: currentUid,
              studentIds: studentIdentityAliases,
              schoolId: activeSchoolId || '',
              schoolAliases: studentSchoolAliases,
              schoolName: studentRecord?.schoolName || '',
              class: assignedClass,
              programIds: (studentRecord as any).programIds,
              schoolProgramIds: Array.from(schoolProgramIdSet),
              schoolProgramTitles: Array.from(schoolProgramTitleSet),
              selectedProgramIds: (studentRecord as any).selectedProgramIds,
              assignedProgramIds: (studentRecord as any).assignedProgramIds,
              assignedTrackIds: (studentRecord as any).assignedTrackIds,
              enrolledProgramIds: (studentRecord as any).enrolledProgramIds,
              enrolledPrograms: (studentRecord as any).enrolledPrograms,
              programs: (studentRecord as any).programs,
              subjects: studentRecord.subjects,
              programId: (studentRecord as any).programId,
              programName: resolvedProgramTitle,
              track: (studentRecord as any).track || studentRecord.plan || '',
            },
            normalizedRaw
          )
        ) {
          examMap.set(examId, {
            id: examId,
            ...normalizedRaw,
            workType: normalizeWorkType(normalizedRaw.workType, normalizedRaw),
          } as ExamItem);
        }
      });
      const parseTimeMs = (val: any): number => {
        if (!val) return 0;
        if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
        if (typeof val?.toMillis === 'function') return val.toMillis();
        if (typeof val?.toDate === 'function') return val.toDate().getTime();
        if (typeof val?.seconds === 'number') return val.seconds * 1000;
        const parsed = new Date(String(val)).getTime();
        return Number.isFinite(parsed) ? parsed : 0;
      };

      const resolvedExamsList = Array.from(examMap.values()).sort((a: any, b: any) => {
        const tB = Math.max(
          parseTimeMs(b.manuallyClosedAt),
          parseTimeMs(b.updatedAt),
          parseTimeMs(b.publishedAt),
          parseTimeMs(b.availableFrom),
          parseTimeMs(b.createdAt)
        );
        const tA = Math.max(
          parseTimeMs(a.manuallyClosedAt),
          parseTimeMs(a.updatedAt),
          parseTimeMs(a.publishedAt),
          parseTimeMs(a.availableFrom),
          parseTimeMs(a.createdAt)
        );
        return tB - tA;
      });
      setExams(resolvedExamsList);

      // Load released exam/test attempts scoped strictly to this student (eliminates full-collection scan)
      let resolvedReleasedGrades: StudentGradeRecord[] = [];
      try {
        const allDbs = getAllClientDatabases();
        const aliasBatch = studentIdentityAliases.slice(0, 10);
        const attemptSnaps =
          aliasBatch.length > 0
            ? await Promise.all(
                allDbs.flatMap((inst) => [
                  getDocs(
                    query(
                      collection(inst, 'jdiExamAttempts'),
                      where('studentUid', 'in', aliasBatch),
                      limit(80)
                    )
                  ).catch(() => ({ docs: [] } as any)),
                  getDocs(
                    query(
                      collection(inst, 'jdiExamAttempts'),
                      where('studentId', 'in', aliasBatch),
                      limit(80)
                    )
                  ).catch(() => ({ docs: [] } as any)),
                ])
              )
            : [];
        const gradesMap = new Map<string, StudentGradeRecord>();
        const studentIdentitySet = new Set(studentIdentityAliases);
        attemptSnaps.forEach((snap: any) => {
          snap?.docs?.forEach?.((ad: any) => {
            const a = ad.data() || {};
            const aUid = String(a.studentUid || '').trim();
            const aSid = String(a.studentId || '').trim();
            const matchesStudent =
              (aUid && studentIdentitySet.has(aUid)) ||
              (aSid && studentIdentitySet.has(aSid));
            if (!matchesStudent) return;
            const parentExam = rawExamLookup.get(String(a.examId || '')) || {};
            if (!isAttemptResultReleased(a, parentExam)) return;
            const maxScore = computeExamMaxScore(parentExam, a);
            const rawScore = typeof a.score === 'number' ? a.score : Number(a.score || 0);
            const percentage =
              typeof a.percentage === 'number' && Number.isFinite(a.percentage)
                ? Math.round(a.percentage)
                : calculateScorePercentage(rawScore, maxScore);
            const dateVal =
              typeof a.submittedAt?.toDate === 'function'
                ? a.submittedAt.toDate().toISOString()
                : typeof a.releasedAt?.toDate === 'function'
                ? a.releasedAt.toDate().toISOString()
                : String(a.submittedAt || a.releasedAt || a.updatedAt || '');
            gradesMap.set(ad.id, {
              id: ad.id,
              date: dateVal,
              assessment: String(parentExam.title || a.examTitle || 'Assessment'),
              subject: String(parentExam.subject || a.subject || resolvedProgramTitle || 'General'),
              grade: percentage,
              score: rawScore,
              maxScore,
              tier: calculateGradeLetter(percentage),
              workType: normalizeWorkType(parentExam.workType || a.workType, parentExam),
            });
          });
        });
        resolvedReleasedGrades = Array.from(gradesMap.values()).sort(
          (a, b) => parseTimeMs(b.date) - parseTimeMs(a.date)
        );
        setReleasedGrades(resolvedReleasedGrades);
      } catch (gErr) {
        console.warn('Student released grades lookup notice:', gErr);
        setReleasedGrades([]);
      }

      // Student verified modules (for certificates)
      let resolvedModulesList: ProgramModule[] = [];
      try {
        const moduleQueries = [
          getDocs(query(collection(db, 'studentModules'), where('studentId', '==', currentStudentId))).catch(() => ({ docs: [] } as any)),
          ...(currentUid
            ? [getDocs(query(collection(db, 'studentModules'), where('studentId', '==', currentUid))).catch(() => ({ docs: [] } as any))]
            : []),
        ];
        const moduleMap = new Map<string, ProgramModule>();
        const moduleSnapshots = await Promise.all(moduleQueries);
        moduleSnapshots.forEach((snap: any) => {
          snap?.docs?.forEach?.((moduleDoc: any) => {
            const data = moduleDoc.data();
            if (
              data.studentId === currentStudentId ||
              data.studentId === currentUid ||
              data.studentUsername === studentUsername
            ) {
              moduleMap.set(moduleDoc.id, {
                id: moduleDoc.id,
                title: data.title || 'Module',
                stageName: data.stageName || `Stage ${Number(data.stageNumber) || 1}`,
                stageNumber: Number(data.stageNumber) || 1,
                trackName: data.trackName || 'Learning Track',
                completed: Boolean(data.completed),
                completionDate: data.completionDate || '',
                score: data.score || '',
                competencies: Array.isArray(data.competencies) ? data.competencies : [],
                instructor: data.instructor || '',
              });
            }
          });
        });
        resolvedModulesList = Array.from(moduleMap.values()).sort((a, b) => a.stageNumber - b.stageNumber);
        setModules(resolvedModulesList);
      } catch (error) {
        console.warn('Student module lookup failed:', error);
        setModules([]);
      }

      // Class schedules: /.netlify/functions/class-schedules is authoritative; scoped Firestore queries act only as offline fallback
      let resolvedSchedulesList: any[] = [];
      try {
        const schId = (studentRecord?.schoolId || '').trim();
        const schName = (studentRecord?.schoolName || studentRecord?.school || '').trim().toLowerCase();
        const sName = (studentRecord?.fullName || studentRecord?.name || '').trim().toLowerCase();
        const sEmail = (studentRecord?.email || '').trim().toLowerCase();
        const pEmail = (studentRecord?.parentEmail || '').trim().toLowerCase();
        const pId = studentRecord?.parentId;
        const currentProg = resolvedProgramTitle.toLowerCase().trim();

        let apiSchedules: any[] = [];
        let apiSucceeded = false;

        if (authUser) {
          try {
            const token = await authUser.getIdToken();
            if (token) {
              const res = await fetch(
                `/.netlify/functions/class-schedules?viewerTimeZone=${encodeURIComponent(effectiveTimeZone)}`,
                {
                  headers: { Authorization: `Bearer ${token}` },
                }
              );
              if (res.ok) {
                const payload = await res.json();
                if (Array.isArray(payload?.schedules)) {
                  apiSchedules = payload.schedules;
                  apiSucceeded = true;
                }
              }
            }
          } catch {
            // Fall through to scoped offline fallback below
          }
        }

        let combinedRaw: any[] = apiSchedules;
        if (!apiSucceeded) {
          const scopedScheduleQueries: Promise<any>[] = [];
          if (currentStudentId) {
            scopedScheduleQueries.push(
              getDocs(query(collection(db, 'classSchedules'), where('studentId', '==', currentStudentId), limit(60))).catch(
                () => ({ docs: [] } as any)
              )
            );
          }
          if (currentUid && currentUid !== currentStudentId) {
            scopedScheduleQueries.push(
              getDocs(query(collection(db, 'classSchedules'), where('studentId', '==', currentUid), limit(60))).catch(
                () => ({ docs: [] } as any)
              )
            );
          }
          if (schId) {
            scopedScheduleQueries.push(
              getDocs(query(collection(db, 'classSchedules'), where('schoolId', '==', schId), limit(80))).catch(
                () => ({ docs: [] } as any)
              )
            );
          }
          if (pId) {
            scopedScheduleQueries.push(
              getDocs(query(collection(db, 'classSchedules'), where('parentId', '==', String(pId)), limit(60))).catch(
                () => ({ docs: [] } as any)
              )
            );
          }
          const scopedScheduleSnaps = await Promise.all(scopedScheduleQueries);
          combinedRaw = scopedScheduleSnaps.flatMap((snap: any) =>
            (snap?.docs || []).map((d: any) => ({ id: d.id, ...d.data() }))
          );
        }

        const enrollmentCtx = await resolveFullStudentEnrollmentContext(lookupUid || currentStudentId);
        if (currentStudentId) enrollmentCtx.ids.add(currentStudentId);
        if (sEmail) enrollmentCtx.emails.add(sEmail);
        if (sName) enrollmentCtx.names.add(sName);
        if (schId && !enrollmentCtx.schoolId) {
          enrollmentCtx.schoolId = schId;
          enrollmentCtx.isSchoolStudent = true;
        }
        if (schName && !enrollmentCtx.schoolName) {
          enrollmentCtx.schoolName = schName;
          enrollmentCtx.isSchoolStudent = true;
        }
        if (currentProg) enrollmentCtx.programNames.add(currentProg);
        if (pId) enrollmentCtx.parentIds.add(String(pId));
        if (pEmail) enrollmentCtx.parentEmails.add(pEmail);

        const lagosNow = getLagosNowParts();
        const seenScheduleIds = new Set<string>();
        const filtered = combinedRaw
          .filter((r: any) => {
            if (!r || !r.id || seenScheduleIds.has(r.id)) return false;
            seenScheduleIds.add(r.id);
            if (!isScheduleVisibleToNonAdmin(r)) return false;
            return doesScheduleMatchStudent(r, enrollmentCtx);
          })
          .map((r: any) => normalizeScheduleWithAuthoritativeStatus(r, lagosNow, effectiveTimeZone));

        resolvedSchedulesList = filtered;
        setStudentSchedules(filtered);
      } catch (err) {
        console.warn('Student class schedules fetch error:', err);
      }

      setPortalCache(
        'student_dashboard_snapshot',
        {
          entitlementFingerprint: currentEntitlementFingerprint,
          student: studentRecord,
          modules: resolvedModulesList,
          exams: resolvedExamsList,
          releasedGrades: resolvedReleasedGrades,
          studentSchedules: resolvedSchedulesList,
          dynamicMilestones: milestoneList,
          studentAssignments: assignmentList,
          curriculumTopics: resolvedCurriculumTopics,
          enrolledProgramName: resolvedProgramTitle,
          attendanceProgressInfo: resolvedAttendanceProgressInfo,
          isEdclubAllowed: edclubAccess,
          programDetails: resolvedProgramDetails,
        },
        {
          roleHint: 'student',
          storage: 'session',
          tags: ['student_dashboard', 'assignments', 'exams', 'schedules'],
        }
      );
    } catch (error) {
      console.error('Error loading student dashboard:', error);
      toast.error('Some student dashboard data could not be loaded.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (entitlementLoading) return;
    if (entitlement?.isLocked) {
      setLoading(false);
      return;
    }
    fetchStudentData();
  }, [entitlementLoading, entitlement?.isLocked, currentEntitlementFingerprint]);

  // Real Dynamic Milestone Calculations
  const completedMilestonesCount = useMemo(() => {
    return dynamicMilestones.filter(m => m.status === 'COMPLETED').length;
  }, [dynamicMilestones]);

  const curriculumScorePercentage = useMemo(() => {
    if (attendanceProgressInfo.source !== 'NONE') {
      return attendanceProgressInfo.percentage;
    }
    if (dynamicMilestones.length > 0) {
      return Math.round((completedMilestonesCount / dynamicMilestones.length) * 100);
    }
    return attendanceProgressInfo.percentage;
  }, [attendanceProgressInfo, dynamicMilestones.length, completedMilestonesCount]);

  const curriculumProgressSubtitle = useMemo(() => {
    if (attendanceProgressInfo.source === 'MANUAL_OVERRIDE') {
      return 'Tutor-verified progress';
    }
    if (attendanceProgressInfo.source === 'PRIOR_LEARNING') {
      return 'Prior-learning credit approved';
    }
    if (attendanceProgressInfo.source === 'AUTO_ATTENDANCE') {
      return `${attendanceProgressInfo.attendedSessions} of ${attendanceProgressInfo.expectedSessions} sessions attended`;
    }
    if (dynamicMilestones.length > 0) {
      return `${completedMilestonesCount} of ${dynamicMilestones.length} milestones`;
    }
    return `0 of ${attendanceProgressInfo.expectedSessions} sessions attended`;
  }, [attendanceProgressInfo, dynamicMilestones.length, completedMilestonesCount]);

  // Real Dynamic Assignment Statistics
  const assignmentStats = useMemo(() => {
    let completed = 0;
    let inProgress = 0;
    let pending = 0;

    studentAssignments.forEach((a) => {
      const s = String(a.status || a.reviewStatus || '').toUpperCase();
      if (s === 'COMPLETED' || s === 'REVIEWED' || s === 'GRADED') {
        completed++;
      } else if (['SUBMITTED', 'IN_PROGRESS', 'AWAITING_REVIEW', 'RESUBMISSION_REQUIRED'].includes(s)) {
        inProgress++;
      } else {
        pending++;
      }
    });

    const total = studentAssignments.length;
    const rate = total > 0 ? Math.round((completed / total) * 100) : 0;
    const chartData = [
      { name: 'Completed', value: completed, color: '#1E293B' },
      { name: 'In Progress', value: inProgress, color: '#B91C1C' },
      { name: 'Pending', value: pending, color: '#94A3B8' },
    ].filter(item => item.value > 0);

    return { completed, inProgress, pending, total, rate, chartData };
  }, [studentAssignments]);

  const analyticsLearningTracks = useMemo<LearningProgressItem[]>(() => {
    if (modules.length > 0) {
      const trackMap = new Map<string, { total: number; done: number }>();
      modules.forEach((m) => {
        const name = m.trackName || enrolledProgramName || 'Learning Track';
        const cur = trackMap.get(name) || { total: 0, done: 0 };
        cur.total += 1;
        if (m.completed) cur.done += 1;
        trackMap.set(name, cur);
      });
      return Array.from(trackMap.entries()).map(([subject, counts]) => ({
        subject,
        modulesDone: counts.done,
        modulesTotal: counts.total,
        progress: counts.total > 0 ? Math.round((counts.done / counts.total) * 100) : 0,
      }));
    }
    if (enrolledProgramName && enrolledProgramName !== 'Pending Programme Confirmation') {
      return [
        {
          subject: enrolledProgramName,
          modulesDone:
            attendanceProgressInfo.source === 'AUTO_ATTENDANCE'
              ? attendanceProgressInfo.attendedSessions
              : completedMilestonesCount,
          modulesTotal:
            attendanceProgressInfo.source === 'AUTO_ATTENDANCE'
              ? attendanceProgressInfo.expectedSessions
              : Math.max(1, dynamicMilestones.length || attendanceProgressInfo.expectedSessions),
          progress: curriculumScorePercentage,
        },
      ];
    }
    return [];
  }, [modules, dynamicMilestones, enrolledProgramName, completedMilestonesCount, curriculumScorePercentage, attendanceProgressInfo]);

  const enrolledSubjectNames = useMemo(() => {
    const set = new Set<string>();
    normalizeSubjectsList(student?.subjects).forEach((s) => s && set.add(s));
    if (enrolledProgramName && enrolledProgramName !== 'Pending Programme Confirmation') {
      set.add(enrolledProgramName);
    }
    (Array.isArray(releasedGrades) ? releasedGrades : []).forEach((g) => g?.subject && set.add(g.subject));
    return Array.from(set);
  }, [student?.subjects, enrolledProgramName, releasedGrades]);

  // Real-time Africa/Lagos comparison for Live vs Upcoming classes
  const scheduleAnalysis = useMemo(() => {
    const lagosNow = getLagosNowParts();

    let liveSession: any = null;
    const upcoming: any[] = [];

    studentSchedules.forEach((s) => {
      const date = String(s.date || '').slice(0, 10);
      const resolved = resolveAuthoritativeScheduleStatus(s as Record<string, unknown>, lagosNow);

      if (
        resolved.status === 'COMPLETED' ||
        resolved.status === 'ATTENDED' ||
        resolved.status === 'CANCELLED' ||
        resolved.status === 'ABSENT' ||
        resolved.status === 'RESCHEDULED' ||
        resolved.status === 'NOT_COMPLETED'
      ) {
        return;
      }

      const formattedDate = date ? formatDateKeyFriendly(date) : '';

      if (resolved.isLiveNow || resolved.status === 'ONGOING') {
        if (!liveSession) {
          liveSession = {
            ...s,
            status: 'ONGOING',
            formattedDate,
            isLive: true,
          };
        } else {
          upcoming.push({ ...s, status: resolved.status, formattedDate, isLive: false });
        }
        return;
      }

      upcoming.push({ ...s, status: resolved.status, formattedDate, isLive: false });
    });

    upcoming.sort(
      (a, b) =>
        String(a.date || '').localeCompare(String(b.date || '')) ||
        String(a.startTime || '').localeCompare(String(b.startTime || '')) ||
        String(a.id || '').localeCompare(String(b.id || ''))
    );

    return { liveSession, upcoming: upcoming.slice(0, 3) };
  }, [studentSchedules]);

  // Submit Google Link for an assignment
  const handleOpenSubmitModal = (assignment: DynamicAssignment) => {
    setSubmittingAssignment(assignment);
    setSubmissionGoogleUrl(assignment.submissionUrl || '');
    setSubmissionNotes(assignment.submissionText || '');
  };

  const handleSubmitGoogleAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!submittingAssignment) return;
    const url = submissionGoogleUrl.trim();
    if (!url) {
      toast.error('Please enter your Google Drive / Docs / Project link.');
      return;
    }

    setIsSubmittingLink(true);
    try {
      const user = auth.currentUser;
      const token = await user?.getIdToken();
      let submittedSuccessfully = false;

      if (token) {
        const res = await fetch('/.netlify/functions/academic-assignments', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({
            action: 'submit',
            assignmentId: submittingAssignment.id,
            submissionUrl: url,
            submissionText: submissionNotes.trim()
          })
        }).catch(() => null);

        if (res && res.ok) {
          submittedSuccessfully = true;
        }
      }

      // Firestore direct update fallback
      if (!submittedSuccessfully) {
        const docRef = doc(db, 'assignments', submittingAssignment.id);
        await updateDoc(docRef, {
          submissionUrl: url,
          submissionText: submissionNotes.trim(),
          submittedAt: new Date().toISOString(),
          status: 'SUBMITTED',
          reviewStatus: 'AWAITING_REVIEW',
          updatedAt: new Date().toISOString()
        });
        submittedSuccessfully = true;
      }

      toast.success('Assignment submitted with your Google link! Your tutor has been notified for review.');
      setSubmittingAssignment(null);
      setSubmissionGoogleUrl('');
      setSubmissionNotes('');
      await fetchStudentData();
    } catch (err: any) {
      console.error('Assignment submission error:', err);
      toast.error(err?.message || 'Failed to submit assignment link. Please try again.');
    } finally {
      setIsSubmittingLink(false);
    }
  };

  useEffect(() => {
    if (getActiveImpersonation()?.isMasquerading || !student) return;
    let cancelled = false;
    const loadStatus = async () => {
      setBuildBudsStatusLoading(true);
      try {
        const status = await fetchStudentBuildBudsLinkStatus();
        if (!cancelled) setBuildBudsStatus(status);
      } catch {
        // non-fatal: keep neutral fallback state
      } finally {
        if (!cancelled) setBuildBudsStatusLoading(false);
      }
    };
    void loadStatus();
    return () => {
      cancelled = true;
    };
  }, [student?.id]);

  const handleLaunchBuildBudsSso = async () => {
    setLaunchingBuildBuds(true);
    try {
      const handoff = await launchBuildBudsStudentSso();
      window.location.assign(handoff.redirectUrl);
    } catch (err: any) {
      toast.error(err?.message || 'Unable to launch Build Buds right now. Please try again.');
      setLaunchingBuildBuds(false);
    }
  };

  const schoolDisplayName = student?.schoolName || student?.school || sessionStorage.getItem('studentSchoolName');

  const hasProgrammeCapabilities = Boolean(
    entitlement?.effectiveCapabilities &&
      (entitlement.effectiveCapabilities.hasActiveProgrammes ||
        entitlement.effectiveCapabilities.hasOnlyExpiredProgrammes)
  );
  const inHistoricalMode = Boolean(
    entitlement?.basicHistoricalOnlyMode ||
      entitlement?.effectiveCapabilities?.basicHistoricalOnlyMode
  );
  const capAssessments = hasProgrammeCapabilities
    ? Boolean(entitlement?.effectiveCapabilities?.hasAssessments) && !inHistoricalMode
    : true;
  const capLiveClasses = hasProgrammeCapabilities
    ? Boolean(entitlement?.effectiveCapabilities?.hasLiveClasses) && !inHistoricalMode
    : true;
  const capEdclub = hasProgrammeCapabilities
    ? Boolean(entitlement?.effectiveCapabilities?.hasEdclub) && !inHistoricalMode
    : true;
  const effectiveEdclubAllowed = hasProgrammeCapabilities
    ? capEdclub && !entitlement?.isLocked
    : isEdclubAllowed;

  if (entitlement?.isLocked) {
    return <PortalLockdownView entitlement={entitlement} />;
  }

  if (loading || entitlementLoading) {
    return (
      <div className="min-h-[360px] flex items-center justify-center p-8">
        <div className="text-center">
          <div
            className="mx-auto h-9 w-9 animate-spin rounded-full border-4 border-gray-200 border-t-brand-red dark:border-slate-800 dark:border-t-brand-red"
            aria-hidden="true"
          />
          <p className="mt-4 text-sm font-medium text-gray-600 dark:text-slate-300">
            Loading your learning workspace…
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="dashboard-interface space-y-6 md:space-y-8 bg-transparent text-slate-900 dark:text-slate-100">
      <SEO
        title="Student Workspace Dashboard"
        description="A focused overview of your learning progress, programme assignment and class analytics."
        noindex={true}
      />

      {!student ? (
        <section className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 p-8 text-center shadow-sm">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-red/10 text-brand-red">
            <Lock size={26} aria-hidden="true" />
          </div>
          <h1 className="mt-4 text-xl font-black text-slate-900 dark:text-white">Student profile not available</h1>
          <p className="mx-auto mt-2 max-w-lg text-sm text-slate-500 dark:text-slate-400">
            Your portal session is active, but a student record could not be located. Please sign in again or contact an administrator.
          </p>
          <Link to="/portal" className="mt-5 inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-brand-red px-5 py-2.5 text-sm font-bold text-white hover:bg-red-700">
            Return to Portal <ArrowRight size={15} aria-hidden="true" />
          </Link>
        </section>
      ) : (
        <>
          <PortalHeroBanner
            role="student"
            title={student.fullName || student.name || 'Student'}
            actions={
              inHistoricalMode ? (
                <>
                  <Link
                    to="/portal/student/courses"
                    className={PORTAL_BANNER_BTN_PRIMARY}
                  >
                    <span>Completed Tracks</span>
                    <ArrowRight size={12} aria-hidden="true" />
                  </Link>
                  <Link
                    to="/portal/student/achievements"
                    className={PORTAL_BANNER_BTN_LIGHT}
                  >
                    <span>Certificates</span>
                  </Link>
                </>
              ) : capAssessments ? (
                <>
                  <Link
                    to="/portal/student/assessments"
                    className={PORTAL_BANNER_BTN_PRIMARY}
                  >
                    <span>Assessments</span>
                    <ArrowRight size={12} aria-hidden="true" />
                  </Link>
                  <Link
                    to="/portal/student/assignments"
                    className={PORTAL_BANNER_BTN_LIGHT}
                  >
                    <span>Assignments</span>
                  </Link>
                </>
              ) : (
                <Link
                  to="/portal/student/courses"
                  className={PORTAL_BANNER_BTN_PRIMARY}
                >
                  <span>Learning &amp; Tracks</span>
                  <ArrowRight size={12} aria-hidden="true" />
                </Link>
              )
            }
          />

          {/* Jaystarbliss Ecosystem — Build Buds Connected Launcher & Project Sharing */}
          {!getActiveImpersonation()?.isMasquerading && !inHistoricalMode && (
            <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#FFCB05]/[0.09] via-white to-[#D4006A]/[0.08] dark:from-[#FFCB05]/[0.08] dark:via-slate-900 dark:to-[#D4006A]/[0.14] border border-[#F97316]/35 dark:border-[#FFCB05]/25 p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 shadow-sm">
              <div className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-[#FFCB05] via-[#F97316] to-[#D4006A]" />
              <div className="flex items-start gap-3.5 min-w-0">
                <BuildBudsLogoContainer size="md" active={Boolean(buildBudsStatus?.linked)} />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white flex flex-wrap items-baseline gap-1.5">
                      <BuildBudsWordmark className="text-lg sm:text-xl leading-none" />
                      <span>Student Community</span>
                    </h2>
                    {buildBudsStatusLoading ? (
                      <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                        Checking link status…
                      </span>
                    ) : buildBudsStatus?.linked ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900/50">
                        <CheckCircle2 size={11} aria-hidden="true" />
                        Account Linked
                      </span>
                    ) : buildBudsStatus?.identityStatus === 'PENDING_JAYSTARBLISS_APPROVAL' ||
                      buildBudsStatus?.identityStatus === 'ADDITIONAL_VERIFICATION_REQUESTED' ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900/50">
                        <Clock size={11} aria-hidden="true" />
                        Link Pending Approval
                      </span>
                    ) : buildBudsStatus?.identityStatus === 'REVOKED' ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-red-50 text-[#B91C1C] border border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-900/50">
                        <AlertCircle size={11} aria-hidden="true" />
                        Link Revoked
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-white/80 text-slate-700 border border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700">
                        Not Yet Linked
                      </span>
                    )}
                    {buildBudsStatus && (
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                          buildBudsStatus.privateHubEligible
                            ? 'bg-slate-900 text-white dark:bg-slate-700'
                            : 'bg-white/80 text-slate-700 border border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
                        }`}
                      >
                        {buildBudsStatus.privateHubEligible
                          ? 'Private Hub Entitled'
                          : 'Public Community Access'}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-1.5 leading-relaxed">
                    {buildBudsStatus?.linked
                      ? 'Your official Jaystarbliss student account is verified and linked with Build Buds. Launch Build Buds with one click or share a project directly to your community.'
                      : buildBudsStatus?.identityStatus === 'PENDING_JAYSTARBLISS_APPROVAL' ||
                        buildBudsStatus?.identityStatus === 'ADDITIONAL_VERIFICATION_REQUESTED'
                      ? 'Your Build Buds identity-link request is awaiting Jaystarbliss Super Admin approval. Once approved, single sign-on and direct project sharing will unlock automatically.'
                      : buildBudsStatus?.identityStatus === 'REVOKED'
                      ? 'Your Build Buds identity link has been revoked by an administrator. Contact support if you need your link reviewed.'
                      : 'Ask your Build Buds administrator to submit an identity-link request for your official Jaystarbliss student account to unlock single sign-on and direct project sharing.'}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {buildBudsStatus?.linked && (
                  <button
                    type="button"
                    onClick={() => setShareBuildBudsOpen(true)}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-[#D4006A]/35 dark:border-[#D4006A]/50 bg-white dark:bg-slate-800 hover:bg-[#D4006A]/10 dark:hover:bg-[#D4006A]/20 text-slate-900 dark:text-white text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Send size={13} className="text-[#D4006A] dark:text-[#FF6EB4]" aria-hidden="true" />
                    <span>Share Project</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={launchingBuildBuds || (buildBudsStatus !== null && !buildBudsStatus.linked)}
                  onClick={() => void handleLaunchBuildBudsSso()}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#111827] hover:bg-[#1E293B] dark:bg-[#1E293B] dark:hover:bg-slate-700 border border-[#FFCB05]/60 text-white text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shadow-sm"
                >
                  {launchingBuildBuds ? (
                    <>
                      <Loader2 size={14} className="animate-spin text-[#FFCB05]" aria-hidden="true" />
                      <span>Connecting...</span>
                    </>
                  ) : (
                    <>
                      <span>Open</span>
                      <BuildBudsWordmark variant="on-dark" className="text-sm leading-none" />
                      <ExternalLink size={13} className="text-[#FFCB05]" aria-hidden="true" />
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          {inHistoricalMode && (
            <div className="rounded-xl bg-[#14284B]/[0.06] dark:bg-[#111827] border border-[#14284B]/20 dark:border-slate-700 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <p className="text-xs font-bold uppercase tracking-wider text-[#B91C1C] dark:text-red-400">
                  Completed &amp; Historical Programme Mode
                </p>
                <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                  Your previous programme term has ended, so active classroom tools are paused. All completed learning tracks, milestones, certificates, and billing history remain preserved.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Link
                  to="/portal/student/courses?tab=explore"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#B91C1C] hover:bg-red-800 text-white text-xs font-bold transition-colors"
                >
                  <span>Explore Programmes</span>
                  <ArrowRight size={13} aria-hidden="true" />
                </Link>
                <Link
                  to="/portal/student/achievements"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-[#14284B] dark:text-white hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                >
                  <Award size={13} aria-hidden="true" />
                  <span>Certificates</span>
                </Link>
              </div>
            </div>
          )}

          {/* Active Live Class Banner */}
          {capLiveClasses && scheduleAnalysis.liveSession && (
            <div className="rounded-xl bg-[#1E293B] border border-[#B91C1C]/60 p-5 text-white">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2 mb-1 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-bold uppercase tracking-wider text-red-300">
                      <Radio size={13} aria-hidden="true" /> Live Class in Session
                    </span>
                    <span className="text-slate-400" aria-hidden="true">·</span>
                    <span className="text-slate-200 font-medium">
                      {scheduleAnalysis.liveSession.formattedDate || 'Today'}
                    </span>
                  </div>
                  <h2 className="text-base sm:text-lg font-bold text-white">
                    {scheduleAnalysis.liveSession.title || scheduleAnalysis.liveSession.programName || 'Live Classroom Session'}
                  </h2>
                  <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-300">
                    {scheduleAnalysis.liveSession.startTime && (
                      <span className="font-mono tabular-nums inline-flex items-center gap-1">
                        <Clock size={12} aria-hidden="true" />
                        {scheduleAnalysis.liveSession.startTime} – {scheduleAnalysis.liveSession.endTime}
                      </span>
                    )}
                    {scheduleAnalysis.liveSession.tutorName && (
                      <span className="inline-flex items-center gap-1">
                        <UserCheck size={13} className="text-red-300" aria-hidden="true" />
                        Instructor: {scheduleAnalysis.liveSession.tutorName}
                      </span>
                    )}
                  </div>
                </div>

                {scheduleAnalysis.liveSession.meetingLink && (
                  <a
                    href={scheduleAnalysis.liveSession.meetingLink}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-[#B91C1C] px-5 py-2 text-xs font-bold text-white hover:bg-red-800 transition-colors shrink-0"
                  >
                    Join Live Room <ExternalLink size={14} aria-hidden="true" />
                  </a>
                )}
              </div>
            </div>
          )}

          {/* Programme & Deliverables Overview */}
          <section className="rounded-xl bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 p-5 sm:p-6">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-7 space-y-5">
                <div>
                  <h2 className="text-lg sm:text-xl font-bold text-[#14284B] dark:text-white tracking-tight">
                    {enrolledProgramName || student.plan || 'Digital Literacy'}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
                    {student.class || student.grade ? `Class Cohort: ${student.class || student.grade}` : 'Standard Curriculum Track'}
                    {(student.schoolName || schoolDisplayName) ? ` · ${student.schoolName || schoolDisplayName}` : ''}
                  </p>
                </div>

                {/* Divided Metrics Strip */}
                <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-zinc-800 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/60 dark:bg-[#18181B]">
                  <div className="p-4">
                    <p className="text-[11px] font-semibold text-slate-500 dark:text-zinc-400">
                      Curriculum Progress
                    </p>
                    <p className="text-xl font-bold text-[#14284B] dark:text-white mt-1 tabular-nums">
                      {curriculumScorePercentage}%
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-zinc-400 mt-0.5 tabular-nums">
                      {curriculumProgressSubtitle}
                    </p>
                  </div>
                  <div className="p-4">
                    <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      Assigned Tasks
                    </p>
                    <p className="text-xl font-bold text-[#1E293B] dark:text-white mt-1 tabular-nums">
                      {assignmentStats.total}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                      {assignmentStats.completed} verified complete
                    </p>
                  </div>
                  <div className="p-4">
                    <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      Current Stage
                    </p>
                    <p className="text-base font-bold text-[#1E293B] dark:text-white mt-1 truncate">
                      {programDetails.hasStages
                        ? (programDetails.stageName || `Stage ${programDetails.stageNumber || 1}`)
                        : (student.class || student.grade || 'Standard Track')}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                      {programDetails.hasStages
                        ? (programDetails.nextProgramTitle ? `Next: ${programDetails.nextProgramTitle}` : 'Series Track')
                        : 'Enrolled Course'}
                    </p>
                  </div>
                </div>
              </div>

              {/* Deliverables Donut Overview */}
              <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 p-4 sm:p-5 flex flex-col justify-between">
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[#1E293B] dark:text-white">
                    Deliverables Summary
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    Assignment completion across current tasks
                  </p>
                </div>

                <div className="h-44 w-full relative flex items-center justify-center my-2">
                  {assignmentStats.total === 0 ? (
                    <div className="text-center p-4">
                      <ClipboardList size={26} className="mx-auto text-slate-400 mb-1.5" aria-hidden="true" />
                      <p className="text-xs font-bold text-[#1E293B] dark:text-white">No active assignments</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        Tasks assigned by your tutor will appear here.
                      </p>
                    </div>
                  ) : (
                    <>
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            data={assignmentStats.chartData}
                            cx="50%"
                            cy="50%"
                            innerRadius={48}
                            outerRadius={68}
                            paddingAngle={3}
                            dataKey="value"
                          >
                            {assignmentStats.chartData.map((entry, index) => (
                              <Cell key={`donut-${index}`} fill={entry.color} stroke="transparent" />
                            ))}
                          </Pie>
                          <RechartsTooltip
                            content={({ active, payload }: any) => {
                              if (active && payload && payload.length) {
                                const d = payload[0];
                                return (
                                  <div className="bg-[#1E293B] text-white border border-slate-700 rounded-lg p-2.5 text-xs shadow-lg">
                                    <p className="font-semibold flex items-center gap-1.5">
                                      <span className="w-2 h-2 rounded-xs inline-block" style={{ backgroundColor: d.payload.color }} />
                                      {d.name}: <span className="font-mono font-bold tabular-nums">{d.value}</span>
                                    </p>
                                  </div>
                                );
                              }
                              return null;
                            }}
                          />
                        </PieChart>
                      </ResponsiveContainer>
                      <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                        <span className="text-2xl font-bold text-[#1E293B] dark:text-white tabular-nums leading-none">
                          {assignmentStats.rate}%
                        </span>
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mt-1">
                          Completed
                        </span>
                      </div>
                    </>
                  )}
                </div>

                <div className="grid grid-cols-3 divide-x divide-slate-200 dark:divide-slate-800 border-t border-slate-200 dark:border-slate-800 pt-2.5 text-center">
                  <div>
                    <p className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">Done</p>
                    <p className="text-xs font-bold text-[#1E293B] dark:text-white font-mono tabular-nums">
                      {assignmentStats.completed}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-semibold text-[#B91C1C]">In Progress</p>
                    <p className="text-xs font-bold text-[#1E293B] dark:text-white font-mono tabular-nums">
                      {assignmentStats.inProgress}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">Pending</p>
                    <p className="text-xs font-bold text-[#1E293B] dark:text-white font-mono tabular-nums">
                      {assignmentStats.pending}
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* Structured Vertical Syllabus Topics List */}
            {curriculumTopics.length > 0 && (
              <div className="mt-6 pt-5 border-t border-slate-200 dark:border-zinc-800">
                <SyllabusTopicsList
                  topics={curriculumTopics}
                  overallProgress={curriculumScorePercentage}
                  completedTopics={attendanceProgressInfo.completedTopics}
                  heading="Syllabus Topics"
                  collapsedLimit={8}
                  headerAction={
                    <Link
                      to="/portal/student/courses"
                      className="text-xs font-semibold text-[#B91C1C] dark:text-red-400 hover:underline inline-flex items-center gap-1"
                    >
                      Open Curriculum <ArrowRight size={11} aria-hidden="true" />
                    </Link>
                  }
                />
              </div>
            )}
          </section>

          {/* Academic Analytics Visualizer (Real Data) */}
          <StudentAnalyticsVisualizer
            studentName={student.fullName || student.name || 'Student'}
            studentClass={student.class || student.grade || 'Standard Track'}
            enrolledSubjects={enrolledSubjectNames}
            completedModulesCount={modules.filter((m) => m.completed).length}
            totalModulesCount={modules.length}
            learningTracks={analyticsLearningTracks}
            assignments={studentAssignments}
            gradeRecords={releasedGrades}
            milestones={dynamicMilestones}
          />

          {/* Assigned Assessments & Work */}
          {capAssessments && (
          <section className="rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="p-5 sm:px-6 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-[#1E293B] dark:text-white tracking-tight flex items-center gap-2">
                  <FileText size={17} className="text-[#B91C1C]" aria-hidden="true" />
                  <span>Assigned Assessments &amp; Work ({exams.length})</span>
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Class tests, formal assessments, and activities assigned to your class or account.
                </p>
              </div>
              <Link
                to="/portal/student/assessments"
                className="text-xs font-semibold text-[#B91C1C] inline-flex items-center gap-1 hover:underline shrink-0"
              >
                Open Assessments &amp; Work <ArrowRight size={13} aria-hidden="true" />
              </Link>
            </div>

            {exams.length === 0 ? (
              <div className="p-8 text-center">
                <p className="text-xs font-bold text-[#1E293B] dark:text-white">No active assessments right now</p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Any test, quiz, activity, or assessment assigned to your class will appear here.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {exams.slice(0, 6).map((ex) => (
                  <div
                    key={ex.id}
                    className="px-5 py-3.5 sm:px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                  >
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold text-[#1E293B] dark:text-white truncate">
                        {ex.title}
                      </h3>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-semibold text-[#B91C1C] uppercase">
                          {ex.workType || 'EXAMINATION'}
                        </span>
                        <span className="mx-1.5" aria-hidden="true">·</span>
                        <span>{ex.subject || 'Technology'}</span>
                        {ex.targetClass && (
                          <>
                            <span className="mx-1.5" aria-hidden="true">·</span>
                            <span>{ex.targetClass}</span>
                          </>
                        )}
                        {ex.durationMinutes ? (
                          <>
                            <span className="mx-1.5" aria-hidden="true">·</span>
                            <span className="tabular-nums">{ex.durationMinutes} mins</span>
                          </>
                        ) : null}
                      </p>
                    </div>
                    <Link
                      to="/portal/student/assessments"
                      className="min-h-8 px-3.5 py-1.5 rounded-lg bg-[#B91C1C] hover:bg-red-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors self-start sm:self-auto shrink-0"
                    >
                      <span>
                        Open {ex.workType ? ex.workType.charAt(0).toUpperCase() + ex.workType.slice(1).toLowerCase() : 'Assessment'}
                      </span>
                      <ArrowRight size={12} aria-hidden="true" />
                    </Link>
                  </div>
                ))}
              </div>
            )}
          </section>

          )}

          {/* Active Assignments & Google Link Submission */}
          {capAssessments && (
          <section className="rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="p-5 sm:px-6 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-[#1E293B] dark:text-white tracking-tight flex items-center gap-2">
                  <ClipboardList size={17} className="text-[#B91C1C]" aria-hidden="true" />
                  <span>Active Assignments &amp; Tasks ({studentAssignments.length})</span>
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Submit completed homework, practical drills, or Google Drive project links for tutor review.
                </p>
              </div>
              <Link
                to="/portal/student/assignments"
                className="text-xs font-semibold text-[#B91C1C] inline-flex items-center gap-1 hover:underline shrink-0"
              >
                All Assignments <ArrowRight size={13} aria-hidden="true" />
              </Link>
            </div>

            {studentAssignments.length === 0 ? (
              <div className="p-8 text-center">
                <ClipboardList size={26} className="mx-auto text-slate-400 mb-1.5" aria-hidden="true" />
                <p className="text-xs font-bold text-[#1E293B] dark:text-white">No assignments currently assigned</p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Tasks and projects assigned by your instructor will appear here.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {studentAssignments.map((a) => {
                  const statusUpper = String(a.status || a.reviewStatus || '').toUpperCase();
                  const isSubmitted = ['SUBMITTED', 'AWAITING_REVIEW'].includes(statusUpper);
                  const isCompleted = ['COMPLETED', 'REVIEWED', 'GRADED'].includes(statusUpper);
                  const isResubmit = statusUpper === 'RESUBMISSION_REQUIRED';

                  return (
                    <div
                      key={a.id}
                      className="px-5 py-4 sm:px-6 flex flex-col lg:flex-row lg:items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                    >
                      <div className="min-w-0 space-y-1 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-bold text-[#1E293B] dark:text-white truncate">
                            {a.title}
                          </h3>
                          <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
                          <span
                            className={`inline-flex items-center gap-1 text-xs font-semibold ${
                              isCompleted
                                ? 'text-[#1E293B] dark:text-slate-200'
                                : isResubmit
                                ? 'text-[#B91C1C]'
                                : 'text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            {isCompleted ? (
                              <CheckCircle2 size={12} aria-hidden="true" />
                            ) : isSubmitted ? (
                              <Clock size={12} aria-hidden="true" />
                            ) : (
                              <AlertCircle size={12} className="text-[#B91C1C]" aria-hidden="true" />
                            )}
                            {isCompleted
                              ? 'Completed'
                              : isSubmitted
                              ? 'Under Review'
                              : isResubmit
                              ? 'Resubmission Requested'
                              : 'Active Task'}
                          </span>
                          {a.dueDate && (
                            <>
                              <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
                              <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                                Due {formatDate(a.dueDate)}
                              </span>
                            </>
                          )}
                        </div>

                        {a.instructions && (
                          <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">
                            {a.instructions}
                          </p>
                        )}

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                          {a.tutorName && (
                            <span className="inline-flex items-center gap-1">
                              <UserCheck size={12} className="text-[#B91C1C]" aria-hidden="true" />
                              Assigned by <strong className="text-[#1E293B] dark:text-slate-200">{a.tutorName}</strong>
                            </span>
                          )}
                          {a.submissionUrl && (
                            <a
                              href={a.submissionUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-[#1E293B] dark:text-slate-200 font-semibold hover:text-[#B91C1C] hover:underline truncate max-w-xs"
                            >
                              <LinkIcon size={12} aria-hidden="true" />
                              <span className="truncate">{a.submissionUrl}</span>
                            </a>
                          )}
                        </div>

                        {a.feedback && (
                          <p className="text-xs text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 mt-1.5">
                            <strong>Tutor Feedback:</strong> {a.feedback}
                            {a.grade !== undefined && <span className="font-mono tabular-nums"> ({a.grade}/100)</span>}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-2.5 shrink-0">
                        {a.resourceUrl && (
                          <a
                            href={a.resourceUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="min-h-8 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1"
                          >
                            <FileText size={12} aria-hidden="true" />
                            <span>{a.resourceTitle || 'Resource'}</span>
                          </a>
                        )}

                        {isCompleted ? (
                          <span className="text-xs font-semibold text-[#1E293B] dark:text-slate-200 inline-flex items-center gap-1">
                            <CheckCircle2 size={13} aria-hidden="true" /> Verified
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleOpenSubmitModal(a)}
                            className="min-h-8 px-3.5 py-1.5 rounded-lg bg-[#B91C1C] hover:bg-red-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                          >
                            <Upload size={12} aria-hidden="true" />
                            <span>{isSubmitted ? 'Update Link' : 'Submit Google Link'}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          )}

          {/* Typing Masters Academy Workspace */}
          {effectiveEdclubAllowed && (
            <TypingMastersAcademyCard
              studentName={student.fullName || student.name || 'Student'}
              studentClass={student.class || student.grade}
              schoolId={student.schoolId}
              isAllowed={effectiveEdclubAllowed}
              enrolledProgramName={enrolledProgramName || student.plan || 'Digital Literacy'}
            />
          )}

          {/* Upcoming Class Schedule */}
          {capLiveClasses && (
          <section className="rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="p-5 sm:px-6 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-[#1E293B] dark:text-white tracking-tight flex items-center gap-2">
                  <Calendar size={17} className="text-[#B91C1C]" aria-hidden="true" />
                  <span>Upcoming Class Schedule</span>
                </h2>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Upcoming virtual classrooms, timetable sessions, and tutor schedules.
                </p>
              </div>
              <div className="flex items-center gap-4 shrink-0">
                <Link
                  to="/portal/student/calendar"
                  className="text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-[#B91C1C] inline-flex items-center gap-1 transition-colors"
                >
                  <Calendar size={12} aria-hidden="true" /> Timetable
                </Link>
                <Link
                  to="/portal/student/live-classrooms"
                  className="text-xs font-semibold text-[#B91C1C] inline-flex items-center gap-1 hover:underline"
                >
                  All Live Classes <ArrowRight size={13} aria-hidden="true" />
                </Link>
              </div>
            </div>

            {scheduleAnalysis.upcoming.length > 0 ? (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {scheduleAnalysis.upcoming.map((occ: any) => (
                  <div
                    key={occ.id}
                    className="px-5 py-3.5 sm:px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                  >
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold text-[#1E293B] dark:text-white truncate">
                        {occ.title || occ.programName || 'Class Session'}
                      </h3>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-semibold text-[#B91C1C]">
                          {occ.formattedDate || occ.date}
                        </span>
                        {occ.startTime && (
                          <>
                            <span className="mx-1.5" aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              {occ.startTime} – {occ.endTime}
                            </span>
                          </>
                        )}
                        <span className="mx-1.5" aria-hidden="true">·</span>
                        <span>{occ.classLevel || 'Assigned Cohort'}</span>
                        {occ.tutorName && (
                          <>
                            <span className="mx-1.5" aria-hidden="true">·</span>
                            <span>Faculty: {occ.tutorName}</span>
                          </>
                        )}
                      </p>
                    </div>
                    <div className="shrink-0">
                      {occ.meetingLink ? (
                        <a
                          href={occ.meetingLink}
                          target="_blank"
                          rel="noreferrer"
                          className="min-h-8 px-3.5 py-1.5 rounded-lg bg-[#1E293B] hover:bg-[#B91C1C] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                        >
                          Join Room <ExternalLink size={12} aria-hidden="true" />
                        </a>
                      ) : (
                        <span className="text-xs text-slate-400">Link available at start</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-8 text-center">
                <Calendar size={26} className="mx-auto text-slate-400" aria-hidden="true" />
                <p className="mt-2 text-xs font-bold text-[#1E293B] dark:text-white">No upcoming class sessions scheduled</p>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Upcoming timetable sessions will appear here once published by your instructor.
                </p>
                <Link
                  to="/portal/student/calendar"
                  className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-[#B91C1C] hover:underline"
                >
                  View Full Schedule <ArrowRight size={12} aria-hidden="true" />
                </Link>
              </div>
            )}
          </section>
          )}

          {/* Curriculum Milestones & Recent Activity Feeds */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className="rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 overflow-hidden">
              <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-[#1E293B] dark:text-white tracking-tight">
                    Curriculum Milestones
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Target milestones calibrated by your instructor.
                  </p>
                </div>
                <Link
                  to="/portal/student/milestones"
                  className="text-xs font-semibold text-[#B91C1C] inline-flex items-center gap-1 hover:underline shrink-0"
                >
                  All Milestones <ArrowRight size={13} aria-hidden="true" />
                </Link>
              </div>

              {dynamicMilestones.length === 0 ? (
                <div className="p-8 text-center">
                  <p className="text-xs font-bold text-[#1E293B] dark:text-white">No milestones published yet</p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Your tutor will publish term milestones dynamically for your programme.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-72 overflow-y-auto custom-scrollbar">
                  {dynamicMilestones.map((m, idx) => (
                    <div key={m.id} className="px-5 py-3.5 flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <span className="mt-0.5 text-xs font-mono font-bold text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                          {m.status === 'COMPLETED' ? (
                            <CheckCircle2 size={15} className="text-[#1E293B] dark:text-slate-200" aria-hidden="true" />
                          ) : (
                            `${String(idx + 1).padStart(2, '0')}.`
                          )}
                        </span>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#1E293B] dark:text-white">{m.title}</p>
                          {m.description && (
                            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                              {m.description}
                            </p>
                          )}
                        </div>
                      </div>
                      <span
                        className={`text-[11px] font-semibold shrink-0 ${
                          m.status === 'COMPLETED'
                            ? 'text-[#1E293B] dark:text-slate-200'
                            : m.status === 'IN_PROGRESS'
                            ? 'text-[#B91C1C]'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {m.status.replace(/_/g, ' ')}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 overflow-hidden">
              <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-[#1E293B] dark:text-white tracking-tight">
                    Recent Learning Activity
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Verified module completions recorded for your account.
                  </p>
                </div>
                <Award size={16} className="text-[#B91C1C]" aria-hidden="true" />
              </div>

              {modules.filter((m) => m.completed).length === 0 ? (
                <div className="p-8 text-center">
                  <p className="text-xs font-bold text-[#1E293B] dark:text-white">No completed activity yet</p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Completed modules will appear here chronologically once verified by your tutor.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {modules
                    .filter((m) => m.completed)
                    .slice(0, 6)
                    .map((module) => (
                      <div key={module.id} className="px-5 py-3.5 flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          <CheckCircle2
                            size={15}
                            className="mt-0.5 text-[#1E293B] dark:text-slate-200 shrink-0"
                            aria-hidden="true"
                          />
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-[#1E293B] dark:text-white truncate">
                              {module.title}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              {module.trackName} · {module.stageName}
                            </p>
                          </div>
                        </div>
                        <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                          {module.completionDate ? formatDate(module.completionDate) : 'Completed'}
                        </span>
                      </div>
                    ))}
                </div>
              )}
            </section>
          </div>

          {/* Modal: Submit Assignment via Google Link */}
          {submittingAssignment && (
            <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
              <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 shadow-2xl p-6">
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h3 className="text-base font-bold text-[#1E293B] dark:text-white">
                      Submit Assignment Work
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {submittingAssignment.title}
                    </p>
                  </div>
                  <button
                    onClick={() => setSubmittingAssignment(null)}
                    type="button"
                    className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
                    aria-label="Close"
                  >
                    <X size={18} />
                  </button>
                </div>

                <form onSubmit={handleSubmitGoogleAssignment} className="space-y-4">
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300">
                    <p className="font-bold text-[#1E293B] dark:text-white flex items-center gap-1.5 mb-1">
                      <LinkIcon size={14} className="text-[#B91C1C]" aria-hidden="true" /> Google Link Submission
                    </p>
                    <p className="leading-relaxed">
                      Share your Google Docs, Google Drive, Slides, or project URL below and ensure sharing is set to{' '}
                      <em>&ldquo;Anyone with the link can view&rdquo;</em>.
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                      Google Drive / Docs / Project URL *
                    </label>
                    <input
                      required
                      type="url"
                      value={submissionGoogleUrl}
                      onChange={(e) => setSubmissionGoogleUrl(e.target.value)}
                      placeholder="https://docs.google.com/... or https://drive.google.com/..."
                      className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono text-[#1E293B] dark:text-white focus:ring-2 focus:ring-[#B91C1C] outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                      Optional Notes or Message to Tutor
                    </label>
                    <textarea
                      rows={3}
                      value={submissionNotes}
                      onChange={(e) => setSubmissionNotes(e.target.value)}
                      placeholder="Any additional explanations or questions for your instructor..."
                      className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-sm text-[#1E293B] dark:text-white focus:ring-2 focus:ring-[#B91C1C] outline-none resize-y"
                    />
                  </div>

                  <div className="flex items-center justify-end gap-2.5 pt-2">
                    <button
                      type="button"
                      onClick={() => setSubmittingAssignment(null)}
                      className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={isSubmittingLink}
                      className="px-5 py-2 rounded-lg bg-[#B91C1C] hover:bg-red-800 text-white text-xs font-bold inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                    >
                      {isSubmittingLink ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                      <span>{isSubmittingLink ? 'Submitting…' : 'Submit to Tutor'}</span>
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}

          {/* Modal: Share Project Directly to Build Buds */}
          <BuildBudsShareModal
            open={shareBuildBudsOpen}
            onClose={() => setShareBuildBudsOpen(false)}
            privateHubEligible={Boolean(buildBudsStatus?.privateHubEligible)}
          />
        </>
      )}
    </div>
  );
};

export default StudentDashboard;
