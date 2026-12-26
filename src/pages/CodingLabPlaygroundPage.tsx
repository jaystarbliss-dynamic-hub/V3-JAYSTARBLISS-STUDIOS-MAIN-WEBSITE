import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { onAuthStateChanged } from 'firebase/auth';
import { collection, doc, getDoc, getDocs, limit, query, where } from 'firebase/firestore';
import {
  ArrowLeft,
  ChevronRight,
  Code2,
  Compass,
  ExternalLink,
  FolderKanban,
  Gamepad2,
  Home,
  Loader2,
  Lock,
  Moon,
  Rocket,
  Settings,
  ShieldCheck,
  Star,
  Sun,
  TrendingUp,
  Trophy,
  User,
  Wrench,
} from 'lucide-react';
import { auth, db } from '../lib/firebase';
import { useTheme } from '../contexts/ThemeContext';
import SEO from '../components/ui/SEO';
import { CODING_LAB_CONFIG } from '../config/codingLabConfig';
import {
  ACTIVE_CURRICULUM_RELEASE_MANIFEST,
  ALL_BUILTIN_CODING_LAB_LEVELS,
  CODING_LAB_GAME_REGISTRY,
  CODING_LAB_WORLDS,
  computeProgressionState,
  getCurriculumCapacitySummary,
  hasUnseenCurriculumRelease,
  isLevelSequentiallyUnlocked,
  resolveAgeBandFromStudentProfile,
  resolveCurrentAdventureLevel,
} from '../../api/_lib/coding-lab-game/curriculum';
import { DIFFICULTY_TIER_META } from '../../api/_lib/coding-lab-game/complexity';
import type {
  ArcadeEngineConfig,
  CodingLabGameTypeId,
  CodingLabLearningPath,
  CodingLabLevelDefinition,
  HeroStyleId,
  StudentPortfolioProject,
} from '../../api/_lib/coding-lab-game/types';
import {
  acknowledgeCurriculumRelease,
  checkCurrentUserCodingStudioAccess,
  fetchStudentCodingLabHubData,
  submitAssignmentGameEvidence,
  updateSelectedHeroPreference,
  verifyAndRecordGameRun,
  type CodingLabStudentHubData,
} from '../services/codingLab/CodingLabGameService';
import {
  computeProgressMetricsForLeaderboard,
  computeUnlockedArcadeBonusStages,
  type ArcadeBonusStageDefinition,
  type ArcadeGameId,
} from '../../api/_lib/coding-lab-game/arcade';
import {
  fetchStudentArcadeState,
  type StudentArcadeState,
} from '../services/codingLab/CodingLabArcadeService';
import { listStudentPortfolioProjects } from '../services/codingLab/CodingLabPortfolioService';
import { CodingLabUpdateModal } from '../components/coding-lab/game/CodingLabUpdateModal';
import {
  CharacterCarousel3D,
  CharacterSelectionModal,
} from '../components/coding-lab/game/CharacterCarousel3D';
import {
  CompanionAvatarBadge,
  getCompanionById,
} from '../components/coding-lab/game/companions';
import {
  evaluateCodingLabLaunchEligibility,
  resolveAuthoritativePortalEntitlement,
} from '../lib/authoritativeEntitlement';

import {
  ARENA_ILLUSTRATIONS,
  WORLD_ILLUSTRATIONS,
} from '../lib/codingLabMedia';
import codingLabSkyKingdomBg from '../assets/images/coding_lab_sky_kingdom_bg_1798197185822.jpg';
import codingLabMazePreview from '../assets/images/coding_lab_maze_preview_1798197185813.jpg';
import { CodingLabNavCarousel3D, type CodingLabNavCarouselItem } from '../components/coding-lab/CodingLabNavCarousel3D';
import {
  clearActiveCodingLabSession,
  readActiveCodingLabSession,
  writeActiveCodingLabSession,
} from '../services/skybirdLauncherService';

const CodingLabEditorHost = lazy(() => import('../components/coding-lab/CodingLabEditorHost'));
const CodingLabGamePlayer = lazy(() =>
  import('../components/coding-lab/game/CodingLabGamePlayer').then((m) => ({
    default: m.CodingLabGamePlayer,
  }))
);
const ContinuousAdventureMap = lazy(() =>
  import('../components/coding-lab/game/ContinuousAdventureMap').then((m) => ({
    default: m.ContinuousAdventureMap,
  }))
);
const StudentPortfolioPanel = lazy(() =>
  import('../components/coding-lab/game/StudentPortfolioPanel').then((m) => ({
    default: m.StudentPortfolioPanel,
  }))
);
const TutorCodingLabProgressPanel = lazy(() =>
  import('../components/coding-lab/TutorCodingLabProgressPanel').then((m) => ({
    default: m.TutorCodingLabProgressPanel,
  }))
);
const ArcadeHubPanel = lazy(() =>
  import('../components/coding-lab/arcade/ArcadeHubPanel').then((m) => ({
    default: m.ArcadeHubPanel,
  }))
);
const ArcadeGameModal = lazy(() =>
  import('../components/coding-lab/arcade/ArcadeGameModal').then((m) => ({
    default: m.ArcadeGameModal,
  }))
);
const GlobalLeaderboardPanel = lazy(() =>
  import('../components/coding-lab/leaderboard/GlobalLeaderboardPanel').then((m) => ({
    default: m.GlobalLeaderboardPanel,
  }))
);

const AGE_BAND_LABELS: Record<string, string> = {
  early_6_8: 'Ages 6–8 · Foundations Track',
  primary_9_11: 'Ages 9–11 · Builder Track',
  junior_12_14: 'Ages 12–14 · Logic & Systems Track',
  senior_15_18: 'Ages 15–18 · Algorithms & Architecture Track',
};

function extractFirstName(rawCandidates: Array<unknown>): string {
  const genericWords = new Set(['learner', 'student', 'user', 'coder', 'guest', 'member', '']);
  for (const candidate of rawCandidates) {
    const cleaned = String(candidate || '').trim();
    if (!cleaned) continue;
    // If email was passed as last fallback, take portion before '@'
    const base = cleaned.includes('@') ? cleaned.split('@')[0] : cleaned;
    const token = base
      .replace(/[._-]+/g, ' ')
      .trim()
      .split(/\s+/)[0];
    if (!token) continue;
    if (genericWords.has(token.toLowerCase())) continue;
    return token.charAt(0).toUpperCase() + token.slice(1);
  }
  return 'Friend';
}

function getInitials(name?: string): string {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'EX';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}



const CodingLabPlaygroundPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { isDark, setTheme } = useTheme();

  const [checkingAuth, setCheckingAuth] = useState(true);
  const [accessDeniedMessage, setAccessDeniedMessage] = useState<string | null>(null);
  const [verificationError, setVerificationError] = useState<string | null>(null);
  const [authRetryNonce, setAuthRetryNonce] = useState(0);
  const [userProfile, setUserProfile] = useState<{
    uid: string;
    name: string;
    firstName: string;
    role: string;
    verifiedPlatformAdmin?: boolean;
    schoolId: string;
    studentClass: string;
    ageBand: string;
  } | null>(null);

  const [hubData, setHubData] = useState<CodingLabStudentHubData | null>(null);
  const [selectedHero, setSelectedHero] = useState<HeroStyleId>('explorer_bot');
  const [viewMode, setViewMode] = useState<
    'home' | 'map' | 'arcade' | 'leaderboard' | 'studio' | 'portfolio' | 'students'
  >(() => {
    const initialView = searchParams.get('view');
    if (initialView === 'students') return 'students';
    if (initialView === 'portfolio') return 'portfolio';
    if (initialView === 'studio') return 'studio';
    if (initialView === 'arcade') return 'arcade';
    if (initialView === 'leaderboard') return 'leaderboard';
    if (initialView === 'map') return 'map';
    return 'home';
  });
  const [mapFocusWorldNumber, setMapFocusWorldNumber] = useState<number | null>(null);
  const [selectedArenaFilter, setSelectedArenaFilter] = useState<CodingLabGameTypeId | null>(null);
  const [hasCodingStudioAccess, setHasCodingStudioAccess] = useState<boolean>(false);
  const [activeLevel, setActiveLevel] = useState<CodingLabLevelDefinition | null>(null);
  const [activeAssignmentId, setActiveAssignmentId] = useState<string | null>(null);
  const [activePath, setActivePath] = useState<CodingLabLearningPath | null>(null);
  const [activePortfolioProject, setActivePortfolioProject] =
    useState<StudentPortfolioProject | null>(null);
  const [portfolioProjects, setPortfolioProjects] = useState<StudentPortfolioProject[]>([]);
  const [arcadeState, setArcadeState] = useState<StudentArcadeState>({
    unlockedBonusStageIds: [],
    personalBests: {},
  });
  const [activeArcadeModal, setActiveArcadeModal] = useState<{
    gameId: ArcadeGameId;
    bonusStage?: ArcadeBonusStageDefinition | null;
  } | null>(null);
  const [showUpdateModal, setShowUpdateModal] = useState(false);
  const [showComplianceModal, setShowComplianceModal] = useState(false);
  const [showGuestGateModal, setShowGuestGateModal] = useState(false);
  const [showCharacterModal, setShowCharacterModal] = useState(false);
  const [hubSettingsOpen, setHubSettingsOpen] = useState(false);
  const [hubOwnerOpen, setHubOwnerOpen] = useState(false);
  const hubSettingsRef = React.useRef<HTMLDivElement>(null);
  const hubOwnerRef = React.useRef<HTMLDivElement>(null);
  const GUEST_TRIAL_LEVEL_LIMIT = 20;

  // Signal to global widgets (such as FloatingWhatsApp) that Coding Lab is active
  useEffect(() => {
    document.body.dataset.codingLabActive = '1';
    window.dispatchEvent(new Event('jdi-coding-lab-visibility'));
    return () => {
      delete document.body.dataset.codingLabActive;
      window.dispatchEvent(new Event('jdi-coding-lab-visibility'));
    };
  }, []);

  useEffect(() => {
    if (!hubSettingsOpen && !hubOwnerOpen) return;
    const handleOutside = (e: PointerEvent) => {
      const target = e.target as Node;
      if (hubSettingsOpen && hubSettingsRef.current && !hubSettingsRef.current.contains(target)) {
        setHubSettingsOpen(false);
      }
      if (hubOwnerOpen && hubOwnerRef.current && !hubOwnerRef.current.contains(target)) {
        setHubOwnerOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setHubSettingsOpen(false);
        setHubOwnerOpen(false);
      }
    };
    document.addEventListener('pointerdown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('pointerdown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [hubSettingsOpen, hubOwnerOpen]);

  // Universal authenticated access + reliable first-name lookup across all student/user collections
  useEffect(() => {
    let active = true;
    const unsub = onAuthStateChanged(auth, async (user) => {
      if (!active) return;
      const uid = user?.uid || '';
      if (!uid) {
        try {
          const guestData = await fetchStudentCodingLabHubData({
            uid: 'guest_trial',
            schoolId: '',
            studentClass: '',
          });
          if (!active) return;
          setUserProfile({
            uid: 'guest_trial',
            name: 'Guest Explorer',
            firstName: 'Explorer',
            role: 'guest',
            schoolId: '',
            studentClass: '',
            ageBand: 'primary_9_11',
          });
          setHubData(guestData);
          setSelectedHero(guestData.progress.selectedHero || 'explorer_bot');
          setMapFocusWorldNumber(null);
          setCheckingAuth(false);
        } catch {
          if (active) setCheckingAuth(false);
        }
        return;
      }

      try {
        setAccessDeniedMessage(null);
        setVerificationError(null);
        const cachedStudentId =
          sessionStorage.getItem('studentDocId') || sessionStorage.getItem('studentId') || '';
        const sessionStudentName =
          sessionStorage.getItem('studentName') || sessionStorage.getItem('userName') || '';

        const directFetches = [
          getDoc(doc(db, 'users', uid)).catch(() => null),
          getDoc(doc(db, 'students', uid)).catch(() => null),
          getDoc(doc(db, 'individualStudents', uid)).catch(() => null),
          cachedStudentId && cachedStudentId !== uid
            ? getDoc(doc(db, 'students', cachedStudentId)).catch(() => null)
            : Promise.resolve(null),
          cachedStudentId && cachedStudentId !== uid
            ? getDoc(doc(db, 'individualStudents', cachedStudentId)).catch(() => null)
            : Promise.resolve(null),
        ];

        const [userSnap, studentSnap, indivSnap, cachedStudentSnap, cachedIndivSnap] =
          await Promise.all(directFetches);

        const userDoc = userSnap?.exists() ? (userSnap.data() as Record<string, any>) : {};
        let resolvedStudentDocId = String(
          userDoc.studentDocId ||
            userDoc.individualStudentId ||
            cachedStudentId ||
            (studentSnap?.exists() ? studentSnap.id : indivSnap?.exists() ? indivSnap.id : '') ||
            ''
        ).trim();
        let studentDoc: Record<string, any> = {
          ...(cachedIndivSnap?.exists() ? (cachedIndivSnap.data() as Record<string, any>) : {}),
          ...(indivSnap?.exists() ? (indivSnap.data() as Record<string, any>) : {}),
          ...(cachedStudentSnap?.exists() ? (cachedStudentSnap.data() as Record<string, any>) : {}),
          ...(studentSnap?.exists() ? (studentSnap.data() as Record<string, any>) : {}),
        };

        // Always query linked student docs by firebaseUid / userId when doc ID differs or profile fields are incomplete
        const needsLinkedLookup =
          !resolvedStudentDocId ||
          !studentDoc.schoolId ||
          (!studentDoc.firstName && !studentDoc.fullName && !studentDoc.name);
        if (needsLinkedLookup) {
          const fallbackQueries = await Promise.all([
            getDocs(query(collection(db, 'students'), where('firebaseUid', '==', uid), limit(1))).catch(
              () => null
            ),
            getDocs(
              query(collection(db, 'individualStudents'), where('firebaseUid', '==', uid), limit(1))
            ).catch(() => null),
            getDocs(query(collection(db, 'students'), where('userId', '==', uid), limit(1))).catch(
              () => null
            ),
            getDocs(
              query(collection(db, 'individualStudents'), where('userId', '==', uid), limit(1))
            ).catch(() => null),
          ]);
          for (const snap of fallbackQueries) {
            if (snap && !snap.empty) {
              const matched = snap.docs[0];
              if (!resolvedStudentDocId) resolvedStudentDocId = matched.id;
              studentDoc = {
                ...studentDoc,
                ...(matched.data() as Record<string, any>),
              };
            }
          }
        }

        const accountStatus = String(
          userDoc.accountStatus || userDoc.status || studentDoc.accountStatus || ''
        ).toUpperCase();

        if (
          accountStatus === 'SUSPENDED' ||
          accountStatus === 'DISABLED' ||
          accountStatus === 'BANNED'
        ) {
          if (active) {
            setAccessDeniedMessage(
              'Your account is currently suspended. Please contact Jaystarbliss Studios support.'
            );
            setCheckingAuth(false);
          }
          return;
        }

        // Verify platform admin role authoritatively from Firestore (`admins/{uid}` or `users/{uid}`),
        // never trusting client-only sessionStorage for admin bypass.
        const adminSnap = await getDoc(doc(db, 'admins', uid)).catch(() => null);
        const firestoreUserRole = String(userDoc.role || '').trim().toLowerCase();
        const verifiedPlatformAdmin = Boolean(
          adminSnap?.exists() ||
            firestoreUserRole === 'admin' ||
            firestoreUserRole === 'super_admin' ||
            firestoreUserRole === 'superadmin'
        );

        const role = verifiedPlatformAdmin
          ? String(adminSnap?.data()?.role || firestoreUserRole || 'admin').toLowerCase()
          : String(userDoc.role || sessionStorage.getItem('userRole') || 'student').toLowerCase();

        const isTutorOrAdminRole =
          verifiedPlatformAdmin ||
          [
            'staff',
            'tutor',
            'instructor',
            'teacher',
            'admin',
            'super_admin',
            'superadmin',
          ].includes(role);

        if (!isTutorOrAdminRole) {
          const entResolution = await resolveAuthoritativePortalEntitlement(
            role === 'parent' ? 'parent' : 'student'
          );
          if (!active) return;

          if (entResolution.status !== 'ok') {
            setVerificationError(
              entResolution.status === 'error'
                ? entResolution.message
                : 'Unable to verify Coding Lab access right now. Please retry.'
            );
            setCheckingAuth(false);
            return;
          }

          const portalEntitlement = entResolution.entitlement;
          const isRestrictedOnboarding =
            String(userDoc.portalAccessStatus || studentDoc.portalAccessStatus || '')
              .trim()
              .toLowerCase() === 'restricted';

          const launchEligibility = evaluateCodingLabLaunchEligibility(portalEntitlement, {
            isRestrictedOnboarding,
            isTutorOrAdmin: false,
          });

          if (!launchEligibility.allowed) {
            if (active) {
              setAccessDeniedMessage(launchEligibility.message);
              setCheckingAuth(false);
            }
            return;
          }
        }

        const fullName = String(
          studentDoc.fullName ||
            studentDoc.name ||
            userDoc.fullName ||
            userDoc.name ||
            sessionStudentName ||
            user?.displayName ||
            ''
        ).trim();

        const firstName = extractFirstName([
          studentDoc.firstName,
          studentDoc.first_name,
          userDoc.firstName,
          userDoc.first_name,
          studentDoc.fullName,
          studentDoc.name,
          userDoc.fullName,
          userDoc.name,
          sessionStudentName,
          user?.displayName,
          user?.email,
        ]);

        const schoolId = String(
          studentDoc.schoolId || userDoc.schoolId || sessionStorage.getItem('schoolId') || ''
        );
        const studentClass = String(
          studentDoc.class || studentDoc.grade || userDoc.educationLevel || ''
        );
        const ageBandInfo = resolveAgeBandFromStudentProfile({
          age: Number(studentDoc.age || userDoc.age || 0) || undefined,
          className: studentClass,
        });
        const ageBand = ageBandInfo.label;

        const [data, studioAccess] = await Promise.all([
          fetchStudentCodingLabHubData({
            uid,
            schoolId,
            studentClass,
            studentDocId: resolvedStudentDocId || undefined,
          }),
          role === 'staff' ||
          role === 'tutor' ||
          role === 'instructor' ||
          role === 'admin' ||
          role === 'super_admin'
            ? checkCurrentUserCodingStudioAccess(uid)
            : Promise.resolve(false),
        ]);

        if (!active) return;
        setHasCodingStudioAccess(studioAccess);
        setUserProfile({
          uid,
          name: fullName || firstName,
          firstName,
          role,
          verifiedPlatformAdmin,
          schoolId,
          studentClass,
          ageBand,
        });
        setHubData(data);
        setSelectedHero(data.progress.selectedHero || 'explorer_bot');
        setMapFocusWorldNumber(null);
        void listStudentPortfolioProjects(uid)
          .then((list) => {
            if (active) setPortfolioProjects(list);
          })
          .catch(() => null);
        void fetchStudentArcadeState(uid)
          .then((state) => {
            if (active) setArcadeState(state);
          })
          .catch(() => null);

        // Deep-link launch from Assignments or Learning Paths (strictly respects world & sequential locks for non-admins)
        const qAssignmentId = searchParams.get('assignmentId');
        const qChallengeId = searchParams.get('challengeId');
        const qPathId = searchParams.get('pathId');
        let launchedDeepLink = false;

        if (qAssignmentId) {
          const task = data.assignedTasks.find((t) => t.id === qAssignmentId);
          if (task?.challengeSnapshot) {
            setActiveAssignmentId(task.id);
            setActiveLevel(task.challengeSnapshot);
            launchedDeepLink = true;
          } else if (task?.challengeId) {
            const match =
              data.levels.find((l) => l.id === task.challengeId) ||
              data.customChallenges.find((c) => c.id === task.challengeId);
            if (match) {
              setActiveAssignmentId(task.id);
              setActiveLevel(match);
              launchedDeepLink = true;
            }
          }
        } else if (qChallengeId) {
          const customMatch = data.customChallenges.find((c) => c.id === qChallengeId);
          const builtinMatch = data.levels.find((l) => l.id === qChallengeId);
          if (customMatch) {
            setActiveLevel(customMatch);
            launchedDeepLink = true;
          } else if (builtinMatch) {
            const worldLevels = data.levels.filter(
              (l) => l.worldNumber === builtinMatch.worldNumber
            );
            const canEnter =
              verifiedPlatformAdmin ||
              isLevelSequentiallyUnlocked({
                level: builtinMatch,
                worldLevels,
                completedLevelIds: data.progress.completedLevelIds || [],
                unlockedWorlds: data.progress.unlockedWorlds || [1],
              });
            if (canEnter) {
              setActiveLevel(builtinMatch);
              launchedDeepLink = true;
            } else {
              // Enforce strict sequential & world lock on direct URL access for students
              setMapFocusWorldNumber(builtinMatch.worldNumber);
              setViewMode('map');
            }
          }
        } else if (qPathId) {
          const pathMatch = data.learningPaths.find((p) => p.id === qPathId);
          if (pathMatch && pathMatch.challengeIds.length > 0) {
            setActivePath(pathMatch);
            const firstId = pathMatch.challengeIds[0];
            const firstLvl =
              pathMatch.challengeSnapshots?.find((s) => s.id === firstId) ||
              data.levels.find((l) => l.id === firstId) ||
              data.customChallenges.find((c) => c.id === firstId);
            if (firstLvl) {
              setActiveLevel(firstLvl);
              launchedDeepLink = true;
            }
          }
        } else if (searchParams.get('resume') === '1') {
          const savedSession = readActiveCodingLabSession(uid);
          const completedLookup = new Set(data.progress.completedLevelIds || []);
          if (savedSession && savedSession.levelId && !completedLookup.has(savedSession.levelId)) {
            const match =
              data.levels.find((l) => l.id === savedSession.levelId) ||
              data.customChallenges.find((c) => c.id === savedSession.levelId);
            if (match) {
              const worldLevels = data.levels.filter((l) => l.worldNumber === match.worldNumber);
              const canEnter =
                verifiedPlatformAdmin ||
                match.isCustom ||
                isLevelSequentiallyUnlocked({
                  level: match,
                  worldLevels,
                  completedLevelIds: data.progress.completedLevelIds || [],
                  unlockedWorlds: data.progress.unlockedWorlds || [1],
                });
              if (canEnter) {
                setActiveLevel(match);
                launchedDeepLink = true;
              }
            }
          }
          if (!launchedDeepLink) {
            setViewMode('map');
          }
        }

        // Show one-time Coding Lab 3.0 release update modal for authenticated students who have not seen it yet
        if (!launchedDeepLink && !verifiedPlatformAdmin && hasUnseenCurriculumRelease(data.progress)) {
          setShowUpdateModal(true);
        }

        setCheckingAuth(false);
      } catch {
        if (active) {
          const fallbackFirstName = extractFirstName([
            sessionStorage.getItem('studentName'),
            sessionStorage.getItem('userName'),
            user?.displayName,
            user?.email,
          ]);
          setHubData({
            levels: ALL_BUILTIN_CODING_LAB_LEVELS,
            customChallenges: [],
            learningPaths: [],
            progress: {
              studentUid: uid,
              totalXp: 0,
              completedCount: 0,
              completedLevelIds: [],
              masteredConcepts: [],
              unlockedWorlds: [1],
              currentWorldNumber: 1,
              selectedHero: 'explorer_bot',
              activeLearningPathIds: [],
            },
            completedMap: {},
            assignedTasks: [],
          });
          setUserProfile({
            uid,
            name: fallbackFirstName,
            firstName: fallbackFirstName,
            role: String(sessionStorage.getItem('userRole') || 'student').toLowerCase(),
            schoolId: '',
            studentClass: '',
            ageBand: 'primary_9_11',
          });
          setCheckingAuth(false);
        }
      }
    });

    return () => {
      active = false;
      unsub();
    };
  }, [navigate, searchParams, authRetryNonce]);

  const isGuestTrial =
    !userProfile?.uid || userProfile.uid === 'guest_trial' || userProfile.role === 'guest';

  const isVerifiedAdmin = Boolean(userProfile?.verifiedPlatformAdmin);

  const isStaffOrAdmin =
    isVerifiedAdmin ||
    userProfile?.role === 'staff' ||
    userProfile?.role === 'tutor' ||
    userProfile?.role === 'admin' ||
    userProfile?.role === 'super_admin' ||
    userProfile?.role === 'instructor';

  const location = useLocation();

  const portalBackPath = useMemo(() => {
    if (!userProfile || isGuestTrial) return '/';
    if (userProfile.role === 'admin' || userProfile.role === 'super_admin') return '/admin';
    if (
      userProfile.role === 'staff' ||
      userProfile.role === 'tutor' ||
      userProfile.role === 'instructor'
    ) {
      return '/portal/staff';
    }
    if (userProfile.role === 'school' || userProfile.role === 'school_admin') {
      return '/portal/school';
    }
    if (userProfile.role === 'parent') return '/portal/parent';
    return '/portal/student';
  }, [userProfile, isGuestTrial]);

  const returnBackPath = useMemo(() => {
    const isCodingLabUrl = (path: string) => {
      const lower = path.toLowerCase();
      return (
        lower.startsWith('/coding-lab') ||
        lower.startsWith('/coding-game') ||
        lower.includes('/coding-lab')
      );
    };
    const stateFrom = (location.state as { from?: string } | null)?.from;
    if (typeof stateFrom === 'string' && stateFrom.startsWith('/') && !isCodingLabUrl(stateFrom)) {
      return stateFrom;
    }
    try {
      const stored = sessionStorage.getItem('jdi_coding_lab_return_path');
      if (stored && stored.startsWith('/') && !isCodingLabUrl(stored)) {
        return stored;
      }
    } catch {
      // Ignore storage errors
    }
    return portalBackPath;
  }, [location.state, portalBackPath]);

  const exitBackLabel = useMemo(() => {
    if (returnBackPath === '/') return 'Home';
    if (returnBackPath.startsWith('/portal') || returnBackPath.startsWith('/admin')) {
      return 'Portal';
    }
    return 'Back';
  }, [returnBackPath]);

  const exitBackTitle = useMemo(() => {
    if (returnBackPath === '/') return 'Back to Home';
    if (returnBackPath.startsWith('/portal') || returnBackPath.startsWith('/admin')) {
      return 'Back to Portal';
    }
    return 'Back to Previous Page';
  }, [returnBackPath]);

  const handleExitCodingLab = useCallback(() => {
    navigate(returnBackPath);
  }, [navigate, returnBackPath]);

  const allLevels = hubData?.levels || ALL_BUILTIN_CODING_LAB_LEVELS;

  const unlockedWorldSet = useMemo(() => {
    if (isVerifiedAdmin) {
      return new Set(CODING_LAB_WORLDS.map((w) => w.worldNumber));
    }
    return new Set(hubData?.progress?.unlockedWorlds || [1]);
  }, [hubData, isVerifiedAdmin]);

  const completedSet = useMemo(
    () => new Set(hubData?.progress?.completedLevelIds || []),
    [hubData]
  );

  const capacitySummary = useMemo(
    () => getCurriculumCapacitySummary(allLevels),
    [allLevels]
  );

  const unlockedBonusStages = useMemo(
    () =>
      computeUnlockedArcadeBonusStages(hubData?.progress?.completedLevelIds || [], allLevels),
    [hubData?.progress?.completedLevelIds, allLevels]
  );

  const highestCompletedGlobalLevel = useMemo(
    () =>
      computeProgressMetricsForLeaderboard(
        hubData?.progress?.completedLevelIds || [],
        allLevels
      ).highestCompletedGlobalLevel,
    [hubData?.progress?.completedLevelIds, allLevels]
  );

  const progressionState = useMemo(
    () =>
      computeProgressionState(hubData?.progress?.completedLevelIds || [], {
        completionRecords: hubData?.completedMap,
        assignedChallengeIds: (hubData?.assignedTasks || [])
          .map((t) => t.challengeId)
          .filter((id): id is string => Boolean(id)),
      }),
    [hubData]
  );

  const totalStarsEarned = useMemo(() => {
    const map = hubData?.completedMap || {};
    return Object.values(map).reduce((sum, rec) => sum + Number(rec?.bestStars || 0), 0);
  }, [hubData]);

  // Next recommended level for the Continue Playing spotlight using strict continuous progression
  const nextRecommendedLevel = useMemo(() => {
    const recId = progressionState.recommendedNextMission?.levelId;
    if (recId) {
      const match = allLevels.find((l) => l.id === recId);
      if (match) return match;
    }
    return (
      resolveCurrentAdventureLevel({
        allLevels,
        completedLevelIds: hubData?.progress?.completedLevelIds || [],
        unlockedWorlds: Array.from(unlockedWorldSet),
      }) || allLevels[0]
    );
  }, [allLevels, hubData?.progress?.completedLevelIds, unlockedWorldSet, progressionState]);

  const featuredArena = useMemo(() => {
    const type = nextRecommendedLevel?.gameType || 'maze_adventures';
    return (
      CODING_LAB_GAME_REGISTRY.find((g) => g.id === type) || CODING_LAB_GAME_REGISTRY[0]
    );
  }, [nextRecommendedLevel]);

  const handleSelectHero = (hero: HeroStyleId) => {
    setSelectedHero(hero);
    void updateSelectedHeroPreference(hero);
  };

  const handleReleaseModalAction = async (
    action: 'explore_updates' | 'try_updated_level' | 'continue_learning' | 'maybe_later',
    suggestedLevelId?: string
  ) => {
    setShowUpdateModal(false);
    if (hubData?.progress) {
      const updatedProgress = await acknowledgeCurriculumRelease(hubData.progress, action).catch(
        () => null
      );
      if (updatedProgress) {
        setHubData((prev) => (prev ? { ...prev, progress: updatedProgress } : prev));
      }
    }

    if (action === 'try_updated_level') {
      const candidate =
        (suggestedLevelId ? allLevels.find((l) => l.id === suggestedLevelId) : null) ||
        nextRecommendedLevel ||
        allLevels[0];
      if (candidate) {
        const wLevels = allLevels.filter((l) => l.worldNumber === candidate.worldNumber);
        const canLaunch =
          isVerifiedAdmin ||
          isLevelSequentiallyUnlocked({
            level: candidate,
            worldLevels: wLevels,
            completedLevelIds: hubData?.progress?.completedLevelIds || [],
            unlockedWorlds: Array.from(unlockedWorldSet),
          });
        if (canLaunch) {
          setActiveAssignmentId(null);
          setActivePath(null);
          setActivePortfolioProject(null);
          setActiveLevel(candidate);
        } else {
          setMapFocusWorldNumber(candidate.worldNumber);
          setViewMode('map');
        }
      }
      return;
    }

    if (action === 'explore_updates') {
      setSelectedArenaFilter(null);
      setMapFocusWorldNumber(null);
      setViewMode('map');
      return;
    }

    if (action === 'continue_learning' && nextRecommendedLevel) {
      setActiveAssignmentId(null);
      setActivePath(null);
      setActivePortfolioProject(null);
      setActiveLevel(nextRecommendedLevel);
    }
  };

  const handleOpenPortfolioProject = (project: StudentPortfolioProject) => {
    const baseLevel =
      allLevels.find((l) => l.id === project.sourceLevelId) ||
      allLevels.find((l) => l.worldNumber === 10 && l.engineType === 'creator') ||
      allLevels.find((l) => l.worldNumber === 10) ||
      allLevels[0];
    if (!baseLevel) return;
    setActiveAssignmentId(null);
    setActivePath(null);
    setActivePortfolioProject(project);
    setActiveLevel(baseLevel);
  };

  const handleLaunchCreatorStudio = () => {
    setActiveAssignmentId(null);
    setActivePath(null);
    setActivePortfolioProject(null);
    setActiveLevel(null);
    setViewMode('studio');
  };

  const getNextPlayableLevel = useCallback((): CodingLabLevelDefinition | null => {
    if (!activeLevel) return null;
    if (activePath) {
      const idx = activePath.challengeIds.indexOf(activeLevel.id);
      if (idx >= 0 && idx + 1 < activePath.challengeIds.length) {
        const nextId = activePath.challengeIds[idx + 1];
        return (
          activePath.challengeSnapshots?.find((s) => s.id === nextId) ||
          hubData?.levels.find((l) => l.id === nextId) ||
          hubData?.customChallenges.find((c) => c.id === nextId) ||
          null
        );
      }
      return null;
    }
    const idx = allLevels.findIndex((l) => l.id === activeLevel.id);
    if (idx >= 0 && idx + 1 < allLevels.length) {
      return allLevels[idx + 1];
    }
    return null;
  }, [activeLevel, activePath, allLevels, hubData]);

  // Crash-proof level completion handler (never throws inside setState updater!)
  const handleVerifyPlaygroundRun = useCallback(
    async ({
      workspaceJson,
      compiledAst,
      sourceCode,
      execution,
      heroStyle,
      durationMs,
      durationSeconds,
      retriesBeforePass,
      sessionAttempts,
      arcadeInputs,
      customArcadeConfig,
    }: {
      workspaceJson: Record<string, unknown>;
      compiledAst: any;
      sourceCode?: string;
      execution: { stars: number; totalBlocks: number; stepsExecuted: number; passed: boolean };
      heroStyle: HeroStyleId;
      durationMs?: number;
      durationSeconds?: number;
      retriesBeforePass?: number;
      sessionAttempts?: number;
      arcadeInputs?: Array<{ tick: number; key: 'up' | 'down' | 'left' | 'right' }>;
      customArcadeConfig?: Partial<ArcadeEngineConfig>;
    }) => {
      if (!activeLevel) return { xpAwarded: 0 };
      const levelSnapshot = activeLevel;

      // Verified Admin Preview / Test Mode: NEVER awards XP, NEVER mutates student progress or leaderboards
      if (isVerifiedAdmin) {
        await verifyAndRecordGameRun({
          levelId: levelSnapshot.id,
          challengeId: levelSnapshot.isCustom ? levelSnapshot.id : undefined,
          challengeSnapshot: levelSnapshot,
          workspaceJson,
          compiledAst,
          sourceCode,
          adminPreviewMode: true,
          heroStyle,
        }).catch(() => null);
        return { xpAwarded: 0 };
      }

      // Clear genuine resumable session record once this level is completed
      if (execution.passed) {
        const currentUid = userProfile?.uid || (isGuestTrial ? 'guest_trial' : '');
        if (currentUid) {
          clearActiveCodingLabSession(currentUid, levelSnapshot.id);
        }
      }

      const applyLocalCompletion = (
        serverProgress?: CodingLabStudentHubData['progress'] | null,
        serverRunId?: string,
        serverStars?: number,
        serverBlocks?: number,
        serverSteps?: number,
        xpDelta?: number
      ) => {
        setHubData((prev) => {
          if (!prev) return prev;
          const prevCompletedMap = prev.completedMap || {};
          const prevRec = prevCompletedMap[levelSnapshot.id];
          const prevIds = Array.isArray(prev.progress?.completedLevelIds)
            ? prev.progress.completedLevelIds
            : [];
          const mergedCompletedIds = Array.from(new Set([...prevIds, levelSnapshot.id]));
          const derived = computeProgressionState(mergedCompletedIds);

          const safeProgress: CodingLabStudentHubData['progress'] =
            serverProgress && typeof serverProgress === 'object'
              ? {
                  studentUid: serverProgress.studentUid || prev.progress.studentUid,
                  totalXp: Number(serverProgress.totalXp ?? prev.progress.totalXp ?? 0),
                  completedCount: Number(
                    serverProgress.completedCount ?? mergedCompletedIds.length
                  ),
                  completedLevelIds: Array.isArray(serverProgress.completedLevelIds)
                    ? serverProgress.completedLevelIds
                    : mergedCompletedIds,
                  masteredConcepts: Array.isArray(serverProgress.masteredConcepts)
                    ? serverProgress.masteredConcepts
                    : derived.masteredConcepts,
                  unlockedWorlds: Array.isArray(serverProgress.unlockedWorlds)
                    ? serverProgress.unlockedWorlds
                    : derived.unlockedWorlds,
                  currentWorldNumber: Number(
                    serverProgress.currentWorldNumber ??
                      prev.progress.currentWorldNumber ??
                      1
                  ),
                  selectedHero: serverProgress.selectedHero || heroStyle,
                  activeLearningPathIds: Array.isArray(serverProgress.activeLearningPathIds)
                    ? serverProgress.activeLearningPathIds
                    : prev.progress.activeLearningPathIds || [],
                  updatedAt: serverProgress.updatedAt || new Date().toISOString(),
                }
              : {
                  ...prev.progress,
                  totalXp:
                    Number(prev.progress.totalXp || 0) +
                    (prevRec?.completed ? 0 : Number(xpDelta ?? levelSnapshot.xpReward ?? 50)),
                  completedCount: mergedCompletedIds.length,
                  completedLevelIds: mergedCompletedIds,
                  masteredConcepts: derived.masteredConcepts,
                  unlockedWorlds: derived.unlockedWorlds,
                  currentWorldNumber:
                    derived.unlockedWorlds[derived.unlockedWorlds.length - 1] ||
                    prev.progress.currentWorldNumber ||
                    1,
                  selectedHero: heroStyle,
                  updatedAt: new Date().toISOString(),
                };

          const prevRetries = Number(prevRec?.retries || 0);
          const addedRetries = prevRec?.completed
            ? Math.max(1, Number(sessionAttempts || 1))
            : Math.max(0, Number(retriesBeforePass || 0));

          return {
            ...prev,
            progress: safeProgress,
            completedMap: {
              ...prevCompletedMap,
              [levelSnapshot.id]: {
                levelId: levelSnapshot.id,
                levelTitle: levelSnapshot.title,
                worldNumber: levelSnapshot.worldNumber,
                levelNumber: levelSnapshot.levelNumber,
                completed: true,
                bestStars: Math.max(
                  Number(prevRec?.bestStars || 0),
                  Number(serverStars ?? execution.stars ?? 1)
                ),
                bestBlocks: Number(serverBlocks ?? execution.totalBlocks ?? 0),
                bestSteps: Number(serverSteps ?? execution.stepsExecuted ?? 0),
                attempts: Number(prevRec?.attempts || 0) + Math.max(1, Number(sessionAttempts || 1)),
                retries: prevRetries + addedRetries,
                ...(durationSeconds
                  ? {
                      lastDurationSeconds: durationSeconds,
                      bestDurationSeconds: prevRec?.bestDurationSeconds
                        ? Math.min(prevRec.bestDurationSeconds, durationSeconds)
                        : durationSeconds,
                    }
                  : {}),
                lastRunId: serverRunId || prevRec?.lastRunId || 'verified-session',
                lastCompletedAt: new Date().toISOString(),
              },
            },
          };
        });
      };

      try {
        const resp = await verifyAndRecordGameRun({
          levelId: levelSnapshot.id,
          challengeId: levelSnapshot.isCustom ? levelSnapshot.id : undefined,
          workspaceJson,
          compiledAst,
          sourceCode,
          heroStyle,
          durationMs,
          durationSeconds,
          retriesBeforePass,
          sessionAttempts,
          arcadeInputs,
          customArcadeConfig,
        });
        applyLocalCompletion(
          resp.progress,
          resp.runId,
          resp.execution?.stars,
          resp.execution?.totalBlocks,
          resp.execution?.stepsExecuted,
          resp.xpAwarded
        );
        return { xpAwarded: Number(resp.xpAwarded ?? 0) };
      } catch (err) {
        const alreadyDone = Boolean(hubData?.completedMap?.[levelSnapshot.id]?.completed);
        const fallbackXp = alreadyDone ? 0 : Number(levelSnapshot.xpReward || 50);
        applyLocalCompletion(
          null,
          undefined,
          execution.stars,
          execution.totalBlocks,
          execution.stepsExecuted,
          fallbackXp
        );
        console.warn('Coding Lab server verification notice:', err);
        return { xpAwarded: fallbackXp };
      }
    },
    [activeLevel, hubData?.completedMap, isVerifiedAdmin, userProfile?.uid, isGuestTrial]
  );

  // Record genuine unfinished gameplay session while a student is actively playing a level
  useEffect(() => {
    const uid = userProfile?.uid || (isGuestTrial ? 'guest_trial' : '');
    if (!uid || !activeLevel || isVerifiedAdmin) return;
    if (completedSet.has(activeLevel.id)) return;
    writeActiveCodingLabSession(uid, {
      levelId: activeLevel.id,
      levelTitle: activeLevel.title,
      worldNumber: activeLevel.worldNumber,
      levelNumber: activeLevel.levelNumber,
      globalLevelNumber: activeLevel.globalLevelNumber,
      updatedAt: new Date().toISOString(),
    });
  }, [activeLevel, userProfile?.uid, isGuestTrial, isVerifiedAdmin, completedSet]);

  const studioPath =
    userProfile?.role === 'admin' || userProfile?.role === 'super_admin'
      ? '/admin/coding-lab'
      : '/portal/staff/coding-lab';

  const accountOwnerInfo = {
    name: userProfile?.name || userProfile?.firstName || 'Explorer',
    firstName: userProfile?.firstName,
    roleLabel: isGuestTrial
      ? 'Public Trial Explorer'
      : isStaffOrAdmin
        ? 'Staff · Coding Lab'
        : AGE_BAND_LABELS[userProfile?.ageBand || 'primary_9_11'],
    xp: hubData?.progress?.totalXp || 0,
    stars: totalStarsEarned,
    completedCount: hubData?.progress?.completedCount || 0,
    isGuest: isGuestTrial,
    onPortal: () => navigate(isGuestTrial ? '/portal' : portalBackPath),
    portalLabel: isGuestTrial ? 'Sign In to Portal' : 'Open Portal',
    onStudio:
      isStaffOrAdmin && hasCodingStudioAccess ? () => navigate(studioPath) : undefined,
  };

  if (!CODING_LAB_CONFIG.enabled) {
    return (
      <div
        className={`min-h-screen flex items-center justify-center p-6 ${
          isDark ? 'bg-slate-950 text-slate-100' : 'bg-[#F8FAFC] text-slate-900'
        }`}
      >
        <div
          className={`max-w-md text-center space-y-4 rounded-xl border shadow-sm p-8 ${
            isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'
          }`}
        >
          <Code2 className={`w-10 h-10 mx-auto ${isDark ? 'text-red-400' : 'text-[#B91C1C]'}`} />
          <h1 className={`text-xl font-bold ${isDark ? 'text-white' : 'text-slate-900'}`}>
            Coding Lab Unavailable
          </h1>
          <p className={`text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
            Coding Lab is currently turned off in platform settings.
          </p>
          <button
            type="button"
            onClick={handleExitCodingLab}
            className="px-5 py-2.5 rounded-lg bg-[#B91C1C] hover:bg-red-800 text-white text-sm font-bold cursor-pointer"
          >
            {exitBackTitle}
          </button>
        </div>
      </div>
    );
  }

  if (checkingAuth) {
    return (
      <div
        className={`min-h-[100dvh] flex flex-col items-center justify-center gap-3 ${
          isDark ? 'bg-slate-950 text-slate-200' : 'bg-[#F8FAFC] text-slate-700'
        }`}
      >
        <Loader2 className={`w-8 h-8 animate-spin ${isDark ? 'text-red-400' : 'text-[#B91C1C]'}`} />
        <p className={`text-sm font-semibold ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
          Opening Coding Lab...
        </p>
      </div>
    );
  }

  if (verificationError) {
    return (
      <div
        className={`min-h-[100dvh] flex items-center justify-center p-6 ${
          isDark ? 'bg-slate-950 text-slate-100' : 'bg-[#F8FAFC] text-slate-900'
        }`}
      >
        <div
          className={`max-w-md text-center space-y-4 rounded-xl border shadow-sm p-8 ${
            isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'
          }`}
        >
          <ShieldCheck className={`w-10 h-10 mx-auto ${isDark ? 'text-red-400' : 'text-[#B91C1C]'}`} />
          <h1 className={`text-xl font-bold ${isDark ? 'text-white' : 'text-slate-900'}`}>
            Unable to Verify Coding Lab Access
          </h1>
          <p className={`text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
            {verificationError}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => {
                setCheckingAuth(true);
                setVerificationError(null);
                setAuthRetryNonce((n) => n + 1);
              }}
              className="px-5 py-2.5 rounded-lg bg-[#B91C1C] hover:bg-red-800 text-white text-sm font-bold cursor-pointer"
            >
              Retry Verification
            </button>
            <button
              type="button"
              onClick={handleExitCodingLab}
              className="px-5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-sm font-bold cursor-pointer"
            >
              {exitBackTitle}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (accessDeniedMessage) {
    return (
      <div
        className={`min-h-[100dvh] flex items-center justify-center p-6 ${
          isDark ? 'bg-slate-950 text-slate-100' : 'bg-[#F8FAFC] text-slate-900'
        }`}
      >
        <div
          className={`max-w-md text-center space-y-4 rounded-xl border shadow-sm p-8 ${
            isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'
          }`}
        >
          <Lock className={`w-10 h-10 mx-auto ${isDark ? 'text-red-400' : 'text-[#B91C1C]'}`} />
          <h1 className={`text-xl font-bold ${isDark ? 'text-white' : 'text-slate-900'}`}>
            Coding Lab Access Restricted
          </h1>
          <p className={`text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
            {accessDeniedMessage}
          </p>
          <button
            type="button"
            onClick={handleExitCodingLab}
            className="px-5 py-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 text-white text-sm font-bold cursor-pointer"
          >
            {exitBackTitle}
          </button>
        </div>
      </div>
    );
  }

  // Active 3D Gameplay Session
  if (activeLevel) {
    const nextLvl = getNextPlayableLevel();
    const isUpdatedLevelReplay = Boolean(!activeAssignmentId && completedSet.has(activeLevel.id));
    return (
      <>
        <SEO
          title={`${activeLevel.title} | Coding Lab`}
          description="Play, think, build, and code in the 3D Coding Lab."
        />
        <Suspense
          fallback={
            <div
              className={`min-h-[100dvh] w-full flex flex-col items-center justify-center gap-3 text-sm font-bold ${
                isDark ? 'bg-slate-950 text-slate-200' : 'bg-slate-50 text-slate-800'
              }`}
            >
              <Loader2 className="w-8 h-8 animate-spin text-[#B91C1C]" />
              <span>Loading 3D Coding Mission…</span>
            </div>
          }
        >
          <CodingLabGamePlayer
            level={activeLevel}
            mode={activeAssignmentId ? 'assignment' : isVerifiedAdmin ? 'preview' : 'playground'}
            isAdminPreview={isVerifiedAdmin && !activeAssignmentId}
            isUpdatedLevelReplay={isUpdatedLevelReplay}
            studentUid={userProfile?.uid}
            studentName={userProfile?.name}
            initialPortfolioProject={activePortfolioProject}
            onPortfolioSaved={(_saved, all) => setPortfolioProjects(all)}
            initialHero={selectedHero}
            onHeroChange={handleSelectHero}
            accountOwner={accountOwnerInfo}
            backLabel={activeAssignmentId ? 'Exit Assignment' : 'Level Map'}
            onBack={() => {
              setActiveLevel(null);
              setActiveAssignmentId(null);
              setActivePath(null);
              setActivePortfolioProject(null);
              setMapFocusWorldNumber(null);
              setViewMode('map');
              if (searchParams.toString()) setSearchParams({});
            }}
            nextLevelLabel={
              isGuestTrial && nextLvl && nextLvl.globalLevelNumber > GUEST_TRIAL_LEVEL_LIMIT
                ? `Sign In for All ${capacitySummary.publishedPlayableCount.toLocaleString()} Levels`
                : nextLvl
                  ? `Next: ${nextLvl.title}`
                  : 'Back to Level Map'
            }
            onNextLevel={() => {
              if (nextLvl) {
                if (isGuestTrial && nextLvl.globalLevelNumber > GUEST_TRIAL_LEVEL_LIMIT) {
                  setActiveLevel(null);
                  setShowGuestGateModal(true);
                  return;
                }
                const nextWorldLevels = allLevels.filter(
                  (l) => l.worldNumber === nextLvl.worldNumber
                );
                const canEnterNext =
                  isVerifiedAdmin ||
                  Boolean(activePath) ||
                  isLevelSequentiallyUnlocked({
                    level: nextLvl,
                    worldLevels: nextWorldLevels,
                    completedLevelIds: hubData?.progress?.completedLevelIds || [],
                    unlockedWorlds: Array.from(unlockedWorldSet),
                  });
                if (!canEnterNext) {
                  setActiveLevel(null);
                  setMapFocusWorldNumber(null);
                  setViewMode('map');
                  return;
                }
                setActiveLevel(nextLvl);
              } else {
                setActiveLevel(null);
                setMapFocusWorldNumber(null);
                setViewMode('map');
              }
            }}
            onPlayBonusStage={(stage) => {
              setActiveLevel(null);
              setActiveArcadeModal({ gameId: stage.gameId, bonusStage: stage });
            }}
            onVerifyPlaygroundRun={handleVerifyPlaygroundRun}
            onSubmitOfficialWork={
              activeAssignmentId
                ? async ({ workspaceJson, compiledAst, sourceCode, heroStyle }) => {
                    await submitAssignmentGameEvidence({
                      assignmentId: activeAssignmentId,
                      challengeId: activeLevel.id,
                      workspaceJson,
                      compiledAst,
                      sourceCode,
                      heroStyle,
                    });
                    setActiveLevel(null);
                    setActiveAssignmentId(null);
                    navigate('/portal/student/assignments');
                  }
                : undefined
            }
          />
        </Suspense>
      </>
    );
  }

  // Full-Viewport Free-Creation Scratch / TurboWarp Student Creator Studio
  if (viewMode === 'studio') {
    return (
      <>
        <SEO
          title="Creator Studio — Build Your Own Games | Jaystarbliss Coding Lab"
          description="Free-creation Scratch and TurboWarp block coding studio where students design sprites, code logic, and build their own games."
        />
        <Suspense
          fallback={
            <div
              className={`min-h-[100dvh] w-full flex flex-col items-center justify-center gap-3 text-sm font-bold ${
                isDark ? 'bg-slate-950 text-slate-200' : 'bg-slate-50 text-slate-800'
              }`}
            >
              <Loader2 className="w-8 h-8 animate-spin text-[#B91C1C]" />
              <span>Opening Creator Studio…</span>
            </div>
          }
        >
          <CodingLabEditorHost
            mode="playground"
            fullViewport
            initialTitle="My Scratch Game"
            onExit={() => setViewMode('home')}
            exitLabel="Back to Coding Lab"
          />
        </Suspense>
      </>
    );
  }

  const featuredArenaLevels = allLevels.filter((l) => l.gameType === featuredArena.id);
  const featuredArenaDone = featuredArenaLevels.filter((l) => completedSet.has(l.id)).length;
  const featuredArenaPercent =
    featuredArenaLevels.length > 0
      ? Math.round((featuredArenaDone / featuredArenaLevels.length) * 100)
      : 0;

  const headerNavItems: CodingLabNavCarouselItem[] = [
    {
      id: 'home',
      label: 'Overview',
      shortLabel: 'Home',
      icon: <Home className="w-5 h-5" />,
      onSelect: () => setViewMode('home'),
    },
    {
      id: 'map',
      label: 'Level Map',
      shortLabel: 'Map',
      icon: <Compass className="w-5 h-5" />,
      onSelect: () => {
        setSelectedArenaFilter(null);
        setMapFocusWorldNumber(null);
        setViewMode('map');
      },
    },
    {
      id: 'arcade',
      label: 'Arcade',
      shortLabel: 'Arcade',
      icon: <Gamepad2 className="w-5 h-5" />,
      badge: unlockedBonusStages.length,
      onSelect: () => setViewMode('arcade'),
    },
    {
      id: 'leaderboard',
      label: 'Leaderboard',
      shortLabel: 'Ranks',
      icon: <Trophy className="w-5 h-5" />,
      onSelect: () => setViewMode('leaderboard'),
    },
    {
      id: 'creator',
      label: 'Creator Studio',
      shortLabel: 'Studio',
      icon: <Code2 className="w-5 h-5" />,
      onSelect: handleLaunchCreatorStudio,
    },
    {
      id: 'portfolio',
      label: 'My Projects',
      shortLabel: 'Projects',
      icon: <FolderKanban className="w-5 h-5" />,
      badge: portfolioProjects.length,
      onSelect: () => setViewMode('portfolio'),
    },
    ...(isStaffOrAdmin
      ? [
          {
            id: 'students',
            label: 'Students',
            shortLabel: 'Students',
            icon: <TrendingUp className="w-5 h-5" />,
            onSelect: () => setViewMode('students'),
          },
        ]
      : []),
  ];

  const cardSurface = isDark
    ? 'bg-slate-900 border-slate-800 text-slate-100'
    : 'bg-white border-slate-200 text-slate-900';
  const subtleText = isDark ? 'text-slate-400' : 'text-slate-500';
  const bodyText = isDark ? 'text-slate-300' : 'text-slate-600';
  const headingText = isDark ? 'text-slate-50' : 'text-slate-900';
  const accentText = isDark ? 'text-red-400' : 'text-[#B91C1C]';

  return (
    <div
      className={`relative min-h-[100dvh] overflow-x-clip ${
        viewMode === 'map' ? 'pb-0' : 'pb-12'
      } transition-colors duration-200 ${
        viewMode === 'map'
          ? isDark
            ? 'bg-[#174B38] text-slate-100'
            : 'bg-[#2C934F] text-slate-900'
          : isDark
            ? 'bg-[#090D24] text-slate-100'
            : 'bg-[#E5F6FF] text-slate-900'
      }`}
    >
      {/* Soft Floating-Island Sky-Kingdom Illustrated Backdrop for Coding Lab Hub & Overview Views */}
      {viewMode !== 'map' && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-0 overflow-hidden select-none"
        >
          <img
            src={codingLabSkyKingdomBg}
            alt=""
            className={`w-full h-full object-cover object-center transition-opacity duration-300 ${
              isDark ? 'opacity-45 brightness-75 saturate-90' : 'opacity-100'
            }`}
          />
          <div
            className="absolute inset-0"
            style={{
              background: isDark
                ? 'linear-gradient(180deg, rgba(8, 14, 42, 0.72) 0%, rgba(12, 24, 62, 0.62) 48%, rgba(8, 16, 44, 0.78) 100%)'
                : 'linear-gradient(180deg, rgba(56, 130, 246, 0.16) 0%, rgba(191, 226, 255, 0.12) 45%, rgba(255, 255, 255, 0.24) 100%)',
            }}
          />
        </div>
      )}

      <SEO
        title="Coding Lab — Play. Think. Build. Code. | Jaystarbliss Studios"
        description="Structured 3D game-based programming centre for Jaystarbliss Studios learners."
      />

      {/* Minimalist Full-Width Sticky Navigation Bar (Back/Home pinned at true top-left corner, no duplicate title) */}
      <header
        className={`sticky top-0 z-40 border-b px-2.5 sm:px-4 h-[60px] flex items-center transition-colors ${
          isDark
            ? 'bg-slate-950/92 border-slate-800/80 text-slate-100'
            : 'bg-white/92 border-slate-200/80 text-slate-900'
        } backdrop-blur-md`}
      >
        <div className="w-full h-full grid grid-cols-[1fr_auto_1fr] items-center gap-2">
          {/* True Top-Left Corner: Home / Back to Coding Lab (or Back to Previous Page on Overview) */}
          <div className="flex items-center justify-start min-w-0">
            <button
              type="button"
              onClick={() => (viewMode !== 'home' ? setViewMode('home') : handleExitCodingLab())}
              title={viewMode !== 'home' ? 'Back to Coding Lab' : exitBackTitle}
              aria-label={viewMode !== 'home' ? 'Back to Coding Lab' : exitBackTitle}
              className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full text-xs font-extrabold transition-colors cursor-pointer whitespace-nowrap shrink-0 border ${
                viewMode !== 'home'
                  ? isDark
                    ? 'bg-slate-900/90 border-slate-700/80 text-sky-200 hover:bg-slate-800 hover:text-white'
                    : 'bg-sky-50/90 border-sky-200 text-[#1D4ED8] hover:bg-sky-100'
                  : isDark
                    ? 'border-transparent text-slate-300 hover:bg-slate-800/80 hover:text-white'
                    : 'border-transparent text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              {viewMode !== 'home' ? (
                <Home className="w-4 h-4 shrink-0" />
              ) : (
                <ArrowLeft className="w-4 h-4 shrink-0" />
              )}
              <span className="hidden sm:inline">
                {viewMode !== 'home' ? 'Back to Coding Lab' : exitBackLabel}
              </span>
            </button>
          </div>

          {/* Center: Compact 3D Perspective Navigation Carousel (Bigger Icons + Labels Below) */}
          <CodingLabNavCarousel3D
            items={headerNavItems}
            activeId={viewMode}
            isDark={isDark}
          />

          {/* Top-Right Corner: Cleanly Grouped Utility Icons (Theme · Settings · Account) */}
          <div className="flex items-center justify-end gap-2 shrink-0">

            {/* Unified Utility Cluster: Theme · Settings · Account */}
            <div
              className={`flex items-center gap-0.5 p-0.5 rounded-full border ${
                isDark
                  ? 'bg-slate-900/90 border-slate-800'
                  : 'bg-slate-100/90 border-slate-200/90'
              }`}
            >
              <button
                type="button"
                onClick={() => setTheme(isDark ? 'light' : 'dark')}
                aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
                title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
                className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                  isDark
                    ? 'text-slate-300 hover:bg-slate-800 hover:text-white'
                    : 'text-slate-600 hover:bg-white hover:text-slate-900'
                }`}
              >
                {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              </button>

              {/* Settings Popover Trigger */}
              <div ref={hubSettingsRef} className="relative z-50">
                <button
                  type="button"
                  onClick={() => {
                    setHubOwnerOpen(false);
                    setHubSettingsOpen((o) => !o);
                  }}
                  aria-label="Coding Lab settings"
                  aria-expanded={hubSettingsOpen}
                  title="Settings & Companion"
                  className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                    hubSettingsOpen
                      ? isDark
                        ? 'bg-slate-700 text-white'
                        : 'bg-slate-900 text-white'
                      : isDark
                        ? 'text-slate-300 hover:bg-slate-800 hover:text-white'
                        : 'text-slate-600 hover:bg-white hover:text-slate-900'
                  }`}
                >
                  <Settings className="w-3.5 h-3.5" />
                </button>

                {hubSettingsOpen && (
                  <div
                    className={`absolute right-0 mt-2.5 w-72 max-w-[calc(100vw-1rem)] rounded-2xl border shadow-2xl p-4 z-50 space-y-3.5 ${
                      isDark
                        ? 'bg-slate-900 border-slate-800 text-slate-100'
                        : 'bg-white border-slate-200 text-slate-900'
                    }`}
                  >
                    <div className="space-y-1.5">
                      <div className={`text-[11px] font-bold uppercase tracking-wider ${subtleText}`}>
                        Theme Mode
                      </div>
                      <div
                        className={`grid grid-cols-2 gap-1 p-1 rounded-full ${
                          isDark ? 'bg-slate-950' : 'bg-slate-100'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setTheme('light')}
                          className={`flex items-center justify-center gap-1.5 py-1.5 rounded-full text-xs font-bold transition-colors cursor-pointer ${
                            !isDark
                              ? 'bg-white text-slate-900 shadow-2xs'
                              : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          <Sun className="w-3.5 h-3.5" />
                          <span>Light</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setTheme('dark')}
                          className={`flex items-center justify-center gap-1.5 py-1.5 rounded-full text-xs font-bold transition-colors cursor-pointer ${
                            isDark
                              ? 'bg-slate-800 text-white shadow-2xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <Moon className="w-3.5 h-3.5" />
                          <span>Dark</span>
                        </button>
                      </div>
                    </div>

                    <div className={`pt-3 border-t space-y-2 ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
                      <div className={`text-[11px] font-bold uppercase tracking-wider ${subtleText}`}>
                        Coding Companion
                      </div>
                      <div className="flex items-center justify-between gap-2.5">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <CompanionAvatarBadge heroId={selectedHero} size="sm" />
                          <div className="min-w-0">
                            <div className="text-xs font-extrabold truncate">
                              {getCompanionById(selectedHero).name}
                            </div>
                            <div className={`text-[10px] truncate ${subtleText}`}>
                              {getCompanionById(selectedHero).tagline}
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setHubSettingsOpen(false);
                            setShowCharacterModal(true);
                          }}
                          className={`shrink-0 px-3 py-1.5 rounded-full text-[11px] font-bold transition-colors cursor-pointer ${
                            isDark
                              ? 'bg-slate-800 hover:bg-slate-700 text-white'
                              : 'bg-slate-900 hover:bg-slate-800 text-white'
                          }`}
                        >
                          Change
                        </button>
                      </div>
                    </div>

                    <div className={`pt-2.5 border-t space-y-1 ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
                      <button
                        type="button"
                        onClick={() => {
                          setHubSettingsOpen(false);
                          setShowUpdateModal(true);
                        }}
                        className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                          isDark
                            ? 'hover:bg-slate-800 text-sky-300'
                            : 'hover:bg-slate-100 text-sky-700'
                        }`}
                      >
                        <span className="inline-flex items-center gap-2">
                          <Rocket className="w-3.5 h-3.5" />
                          <span>What&apos;s New in Coding Lab 3.0</span>
                        </span>
                        <ChevronRight className="w-3.5 h-3.5 opacity-60" />
                      </button>

                      {isStaffOrAdmin && hasCodingStudioAccess && (
                        <button
                          type="button"
                          onClick={() => {
                            setHubSettingsOpen(false);
                            navigate(studioPath);
                          }}
                          className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                            isDark
                              ? 'hover:bg-slate-800 text-slate-200'
                              : 'hover:bg-slate-100 text-slate-800'
                          }`}
                        >
                          <span className="inline-flex items-center gap-2">
                            <Wrench className="w-3.5 h-3.5" />
                            <span>Open Coding Studio</span>
                          </span>
                          <ExternalLink className="w-3.5 h-3.5 opacity-60" />
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Account Profile Button */}
              <div ref={hubOwnerRef} className="relative z-50">
                <button
                  type="button"
                  onClick={() => {
                    setHubSettingsOpen(false);
                    setHubOwnerOpen((o) => !o);
                  }}
                  aria-label="Account profile"
                  aria-expanded={hubOwnerOpen}
                  title={`Account: ${accountOwnerInfo.name}`}
                  className={`w-7 h-7 rounded-full text-[11px] font-extrabold flex items-center justify-center transition-colors cursor-pointer ${
                    hubOwnerOpen
                      ? 'bg-[#B91C1C] text-white'
                      : isDark
                        ? 'bg-slate-800 hover:bg-slate-700 text-slate-100'
                        : 'bg-white hover:bg-slate-200 text-slate-800 shadow-2xs'
                  }`}
                >
                  {userProfile?.name ? getInitials(userProfile.name) : <User className="w-3.5 h-3.5" />}
                </button>

                {hubOwnerOpen && (
                  <div
                    className={`absolute right-0 mt-2.5 w-64 max-w-[calc(100vw-1rem)] rounded-2xl border shadow-2xl p-4 z-50 space-y-3.5 ${
                      isDark
                        ? 'bg-slate-900 border-slate-800 text-slate-100'
                        : 'bg-white border-slate-200 text-slate-900'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <div className="w-9 h-9 rounded-full bg-[#B91C1C] text-white flex items-center justify-center text-xs font-extrabold shrink-0">
                        {getInitials(accountOwnerInfo.name)}
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-extrabold truncate">{accountOwnerInfo.name}</div>
                        <div className={`text-[11px] font-medium truncate ${subtleText}`}>
                          {accountOwnerInfo.roleLabel}
                        </div>
                      </div>
                    </div>

                    <div
                      className={`grid grid-cols-3 gap-2 py-2.5 text-center border-y ${
                        isDark ? 'border-slate-800' : 'border-slate-100'
                      }`}
                    >
                      <div>
                        <div className="text-xs font-extrabold tabular-nums">{accountOwnerInfo.xp}</div>
                        <div className={`text-[10px] font-semibold ${subtleText}`}>XP</div>
                      </div>
                      <div>
                        <div className="text-xs font-extrabold tabular-nums">
                          {accountOwnerInfo.stars}
                        </div>
                        <div className={`text-[10px] font-semibold ${subtleText}`}>Stars</div>
                      </div>
                      <div>
                        <div className={`text-xs font-extrabold tabular-nums ${accentText}`}>
                          {accountOwnerInfo.completedCount}
                        </div>
                        <div className={`text-[10px] font-semibold ${subtleText}`}>Cleared</div>
                      </div>
                    </div>

                    {/* Clean Unboxed Clickable Coding Companion Row (Icon + Name Only) */}
                    <button
                      type="button"
                      onClick={() => {
                        setHubOwnerOpen(false);
                        setShowCharacterModal(true);
                      }}
                      title="Switch Coding Companion"
                      className={`w-full flex items-center gap-2.5 px-1.5 py-1.5 rounded-xl text-left transition-colors cursor-pointer ${
                        isDark ? 'hover:bg-slate-800/80' : 'hover:bg-slate-100/80'
                      }`}
                    >
                      <CompanionAvatarBadge heroId={selectedHero} size="sm" />
                      <span className="text-xs font-extrabold truncate">
                        {getCompanionById(selectedHero).name}
                      </span>
                    </button>

                    <div className={`pt-2 border-t space-y-1.5 ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
                      {accountOwnerInfo.onStudio && (
                        <button
                          type="button"
                          onClick={() => {
                            setHubOwnerOpen(false);
                            accountOwnerInfo.onStudio?.();
                          }}
                          className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                            isDark
                              ? 'hover:bg-slate-800 text-slate-200'
                              : 'hover:bg-slate-100 text-slate-800'
                          }`}
                        >
                          <span className="inline-flex items-center gap-2">
                            <Wrench className="w-3.5 h-3.5" />
                            <span>Coding Studio</span>
                          </span>
                          <ExternalLink className="w-3.5 h-3.5 opacity-60" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setHubOwnerOpen(false);
                          accountOwnerInfo.onPortal();
                        }}
                        className="w-full flex items-center justify-between px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 text-white text-xs font-bold transition-colors cursor-pointer"
                      >
                        <span>{accountOwnerInfo.portalLabel}</span>
                        <ExternalLink className="w-3.5 h-3.5 opacity-80" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </header>

      {/* =================================================================== */}
      {/* VIEW 0 (TUTORS / ADMINS): ASSIGNED STUDENTS PROGRESS MONITOR        */}
      {/* =================================================================== */}
      {viewMode === 'students' && isStaffOrAdmin && (
        <main className="relative z-10 max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 sm:pt-8">
          <Suspense
            fallback={
              <div className="py-16 flex items-center justify-center gap-2 text-sm font-bold text-slate-500">
                <Loader2 className="w-5 h-5 animate-spin text-[#B91C1C]" />
                <span>Loading student progress…</span>
              </div>
            }
          >
            <TutorCodingLabProgressPanel
              isAdmin={userProfile?.role === 'admin' || userProfile?.role === 'super_admin'}
            />
          </Suspense>
        </main>
      )}

      {/* =================================================================== */}
      {/* VIEW 0B: STUDENT PROJECT PORTFOLIO                                  */}
      {/* =================================================================== */}
      {viewMode === 'portfolio' && (
        <main className="relative z-10 max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 sm:pt-8">
          <Suspense
            fallback={
              <div className="py-16 flex items-center justify-center gap-2 text-sm font-bold text-slate-500">
                <Loader2 className="w-5 h-5 animate-spin text-[#B91C1C]" />
                <span>Loading portfolio…</span>
              </div>
            }
          >
            <StudentPortfolioPanel
              projects={portfolioProjects}
              isDark={isDark}
              onOpenProject={(proj) => handleOpenPortfolioProject(proj)}
              onStartNewCreation={handleLaunchCreatorStudio}
            />
          </Suspense>
        </main>
      )}

      {/* =================================================================== */}
      {/* VIEW 0C: 2D CARTOON ARCADE BONUS HUB (300 STAGES · 14 MINI-GAMES)   */}
      {/* =================================================================== */}
      {viewMode === 'arcade' && (
        <main className="relative z-10 max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 sm:pt-8">
          <Suspense
            fallback={
              <div className="py-16 flex items-center justify-center gap-2 text-sm font-bold text-slate-500">
                <Loader2 className="w-5 h-5 animate-spin text-[#B91C1C]" />
                <span>Loading Arcade Hub…</span>
              </div>
            }
          >
            <ArcadeHubPanel
              highestCompletedGlobalLevel={highestCompletedGlobalLevel}
              unlockedBonusStages={unlockedBonusStages}
              arcadeState={arcadeState}
              isAdminPreview={isVerifiedAdmin}
              onLaunchGame={(gameId, bonusStage) =>
                setActiveArcadeModal({ gameId, bonusStage: bonusStage ?? null })
              }
              onJumpToLevelMap={() => setViewMode('map')}
            />
          </Suspense>
        </main>
      )}

      {/* =================================================================== */}
      {/* VIEW 0D: GLOBAL STUDENT LEADERBOARD (XP · LEVEL PROGRESS · ARCADE)  */}
      {/* =================================================================== */}
      {viewMode === 'leaderboard' && (
        <main className="relative z-10 max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 sm:pt-8">
          <Suspense
            fallback={
              <div className="py-16 flex items-center justify-center gap-2 text-sm font-bold text-slate-500">
                <Loader2 className="w-5 h-5 animate-spin text-[#B91C1C]" />
                <span>Loading Global Student Leaderboard…</span>
              </div>
            }
          >
            <GlobalLeaderboardPanel
              currentUid={userProfile?.uid || ''}
              onPlayArcadeGame={(gameId) => {
                const canPlay =
                  isVerifiedAdmin || unlockedBonusStages.some((st) => st.gameId === gameId);
                if (canPlay) {
                  setActiveArcadeModal({ gameId, bonusStage: null });
                } else {
                  setViewMode('arcade');
                }
              }}
            />
          </Suspense>
        </main>
      )}

      {/* =================================================================== */}
      {/* VIEW 1: CLEAN SOFT FLOATING-ISLAND CODING LAB OVERVIEW              */}
      {/* =================================================================== */}
      {viewMode === 'home' && (
        <main className="relative z-10 max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-7 sm:pt-9 space-y-6">
          {/* Centered Main Header (Aligned cleanly to the center of the screen across mobile, tablet & PC) */}
          <section className="flex flex-col items-center text-center gap-3">
            <div className="space-y-1 max-w-2xl">
              <h1
                className="text-3xl sm:text-4xl lg:text-[42px] font-black tracking-tight text-white"
                style={{
                  textShadow: '0 3px 14px rgba(15, 34, 88, 0.48), 0 1px 2px rgba(15, 34, 88, 0.58)',
                }}
              >
                Coding Lab
              </h1>
              <p
                className="text-xs sm:text-sm font-semibold text-white/95"
                style={{
                  textShadow: '0 1px 6px rgba(15, 34, 88, 0.52)',
                }}
              >
                {isGuestTrial
                  ? `Welcome, Explorer · Try ${GUEST_TRIAL_LEVEL_LIMIT} free 3D levels (${Math.min(completedSet.size, GUEST_TRIAL_LEVEL_LIMIT)}/${GUEST_TRIAL_LEVEL_LIMIT} cleared)`
                  : isStaffOrAdmin
                    ? `Welcome back, ${userProfile?.firstName || 'Tutor'} · ${capacitySummary.publishedPlayableCount.toLocaleString()} playable 3D levels across 10 worlds`
                    : `Welcome back, ${userProfile?.firstName || 'Explorer'} · Open the Level Map to pick up right where you stopped`}
              </p>
            </div>

            {isStaffOrAdmin && (
              <div className="flex flex-wrap items-center justify-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setViewMode('students')}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white/90 hover:bg-white text-[#102552] text-xs font-extrabold shadow-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <TrendingUp className="w-3.5 h-3.5 text-[#2563EB]" />
                  <span>Student Progress</span>
                </button>
                {hasCodingStudioAccess && (
                  <button
                    type="button"
                    onClick={() => navigate(studioPath)}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#102552]/85 hover:bg-[#102552] border border-sky-200/40 text-white text-xs font-extrabold shadow-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Wrench className="w-3.5 h-3.5 text-sky-300" />
                    <span>Coding Studio</span>
                  </button>
                )}
              </div>
            )}
          </section>

          {/* Focused 2-Column Hero Split: Soft White Map Spotlight Card | Choose Your Coding Companion */}
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-7 items-stretch">
            {/* LEFT: Soft Rounded Map Spotlight Card (Always opens Level Map + compact progress stats) */}
            <div className="lg:col-span-6 flex">
              <div
                role="button"
                tabIndex={0}
                onClick={() => {
                  setSelectedArenaFilter(null);
                  setMapFocusWorldNumber(null);
                  setViewMode('map');
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedArenaFilter(null);
                    setMapFocusWorldNumber(null);
                    setViewMode('map');
                  }
                }}
                aria-label={`Open Level Map at World ${nextRecommendedLevel?.worldNumber || 1}, Level ${nextRecommendedLevel?.levelNumber || 1}`}
                className={`group w-full flex flex-col justify-between rounded-[28px] p-3.5 sm:p-4 border transition-all duration-200 cursor-pointer hover:-translate-y-0.5 ${
                  isDark
                    ? 'bg-[#0F1E46]/90 border-sky-300/25 shadow-[0_24px_54px_-16px_rgba(3,10,32,0.75)]'
                    : 'bg-white/94 border-white/90 shadow-[0_22px_50px_-14px_rgba(15,39,102,0.28)]'
                } backdrop-blur-md`}
              >
                {/* Scenic Garden Maze / World Preview Frame */}
                <div className="relative overflow-hidden rounded-[22px] aspect-16/10 bg-sky-100/70 dark:bg-slate-900">
                  <img
                    src={
                      (nextRecommendedLevel?.worldNumber || 1) === 1
                        ? codingLabMazePreview
                        : WORLD_ILLUSTRATIONS[nextRecommendedLevel?.worldNumber || 1] ||
                          ARENA_ILLUSTRATIONS[featuredArena.id] ||
                          codingLabMazePreview
                    }
                    alt={`World ${nextRecommendedLevel?.worldNumber || 1} scenic map preview`}
                    className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                  />
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-slate-950/35 to-transparent" />
                  <div className="absolute bottom-3 left-3 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-950/60 backdrop-blur-sm text-[11px] font-bold text-white border border-white/25">
                    <CompanionAvatarBadge heroId={selectedHero} size="sm" className="!w-5 !h-5 !rounded-full" />
                    <span>
                      {getCompanionById(selectedHero).name} is waiting on the Level Map
                    </span>
                  </div>
                </div>

                {/* Soft Card Details + Circular Chevron Open-Map Button */}
                <div className="pt-4 px-1.5 pb-1 flex flex-col gap-3.5 flex-1 justify-between">
                  <div className="flex items-center justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 text-xs sm:text-sm font-bold">
                        <span
                          aria-hidden="true"
                          className="w-5 h-5 rounded-full bg-gradient-to-br from-sky-400 to-blue-600 inline-flex items-center justify-center text-[10px] text-white shadow-xs shrink-0"
                        >
                          <svg viewBox="0 0 20 20" className="w-3.5 h-3.5 fill-current">
                            <circle cx="10" cy="10" r="8" fill="#38BDF8" />
                            <path d="M6 6 C9 5, 11 7, 10 10 C9 12, 11 14, 9 16 C6 15, 5 11, 6 6 Z" fill="#84CC16" />
                            <path d="M12 7 C14 7, 16 9, 15 12 C14 14, 12 14, 12 11 Z" fill="#84CC16" />
                          </svg>
                        </span>
                        <span className={isDark ? 'text-sky-200' : 'text-[#284078]'}>
                          World {nextRecommendedLevel?.worldNumber || 1} · Level{' '}
                          {nextRecommendedLevel?.levelNumber || 1}
                          {nextRecommendedLevel && DIFFICULTY_TIER_META[nextRecommendedLevel.difficulty]
                            ? ` · ${DIFFICULTY_TIER_META[nextRecommendedLevel.difficulty].label}`
                            : ''}
                        </span>
                      </div>
                      <h2
                        className={`text-xl sm:text-2xl font-black tracking-tight truncate ${
                          isDark ? 'text-white' : 'text-[#112450]'
                        }`}
                      >
                        {nextRecommendedLevel?.title || featuredArena.title}
                      </h2>
                      <p className={`text-xs font-medium line-clamp-1 ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
                        Open the Level Map to pick up right where you stopped
                      </p>
                    </div>

                    <span
                      aria-hidden="true"
                      className="w-11 h-11 sm:w-12 sm:h-12 rounded-full bg-gradient-to-br from-[#6366F1] to-[#3B82F6] group-hover:from-[#4F46E5] group-hover:to-[#2563EB] text-white flex items-center justify-center shrink-0 shadow-[0_8px_20px_-4px_rgba(79,70,229,0.55)] transition-transform duration-200 group-hover:scale-105"
                    >
                      <ChevronRight className="w-6 h-6 stroke-[2.6]" />
                    </span>
                  </div>

                  {/* Compact Integrated Progress Footer Strip (XP · Levels · Stars · Worlds) */}
                  <div
                    className={`rounded-2xl px-3.5 py-2.5 space-y-2 ${
                      isDark
                        ? 'bg-[#172B60]/90 border border-sky-300/15'
                        : 'bg-[#EEF3FF] border border-[#DCE6FF]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-3">
                      <div className="inline-flex items-center gap-1.5 shrink-0">
                        <Star className="w-4 h-4 fill-amber-400 text-amber-500" />
                        <span
                          className={`text-xs sm:text-sm font-extrabold tabular-nums ${
                            isDark ? 'text-white' : 'text-[#1B2F63]'
                          }`}
                        >
                          {hubData?.progress?.totalXp || 0} XP
                        </span>
                      </div>

                      <div
                        className={`h-2.5 flex-1 min-w-[80px] rounded-full overflow-hidden ${
                          isDark ? 'bg-slate-800/90' : 'bg-[#D7E2FF]'
                        }`}
                      >
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-[#6366F1] via-[#4F46E5] to-[#38BDF8] transition-all duration-300"
                          style={{ width: `${Math.max(6, featuredArenaPercent)}%` }}
                        />
                      </div>

                      <span
                        className={`text-xs font-bold tabular-nums whitespace-nowrap ${
                          isDark ? 'text-sky-200' : 'text-[#314A82]'
                        }`}
                      >
                        {hubData?.progress?.completedCount || 0}/{allLevels.length} Cleared
                      </span>
                    </div>

                    <div
                      className={`flex items-center justify-between gap-2 text-[11px] font-bold tabular-nums pt-0.5 ${
                        isDark ? 'text-sky-200/85' : 'text-[#3B5591]'
                      }`}
                    >
                      <span>{totalStarsEarned} Stars Earned</span>
                      <span>
                        {unlockedWorldSet.size}/{CODING_LAB_WORLDS.length} Worlds Open
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* RIGHT: Open, Unboxed Choose Your Coding Companion (Zero card/box border — untouched 3D CharacterCarousel3D!) */}
            <div className="lg:col-span-6 flex flex-col justify-between space-y-2 py-1">
              <h2
                className="text-center lg:text-left text-base sm:text-lg font-black tracking-tight text-white px-2"
                style={{
                  textShadow: '0 2px 10px rgba(15, 34, 88, 0.52), 0 1px 2px rgba(15, 34, 88, 0.65)',
                }}
              >
                Choose Your Coding Companion
              </h2>

              <div className="flex-1 flex flex-col justify-center">
                <CharacterCarousel3D
                  selectedHero={selectedHero}
                  onSelectHero={handleSelectHero}
                  isDark={true}
                  variant="hub"
                  frameless={true}
                />
              </div>
            </div>
          </section>
        </main>
      )}

      {/* =================================================================== */}
      {/* VIEW 2: FULL-PAGE BOTTOM-TO-TOP LEVEL MAP (LEVELS 1 → 3,000)        */}
      {/* =================================================================== */}
      {viewMode === 'map' && (
        <main className="relative z-10 w-full">
          <Suspense
            fallback={
              <div className="min-h-[70vh] flex flex-col items-center justify-center gap-3 text-sm font-bold text-slate-600">
                <Loader2 className="w-7 h-7 animate-spin text-[#B91C1C]" />
                <span>Loading Level Map…</span>
              </div>
            }
          >
            <ContinuousAdventureMap
              worlds={CODING_LAB_WORLDS}
              allLevels={allLevels}
              completedLevelIds={hubData?.progress?.completedLevelIds || []}
              levelBestStars={Object.entries(hubData?.completedMap || {}).reduce<
                Record<string, number>
              >((acc, [id, rec]) => {
                acc[id] = Number(rec?.bestStars || 0);
                return acc;
              }, {})}
              unlockedWorlds={Array.from(unlockedWorldSet)}
              worldStats={progressionState.worldStats}
              selectedHero={selectedHero}
              isVerifiedAdmin={isVerifiedAdmin}
              isGuest={isGuestTrial}
              guestTrialMaxLevels={GUEST_TRIAL_LEVEL_LIMIT}
              isDark={isDark}
              focusWorldNumber={mapFocusWorldNumber}
              onStartLevel={(lvl) => {
                setActiveAssignmentId(null);
                setActivePath(null);
                setActivePortfolioProject(null);
                setActiveLevel(lvl);
              }}
              onOpenBonusStage={(stage) =>
                setActiveArcadeModal({ gameId: stage.gameId, bonusStage: stage })
              }
              onOpenGuestGate={() => setShowGuestGateModal(true)}
              onChangeHeroClick={() => setShowCharacterModal(true)}
              onGoHome={() => setViewMode('home')}
            />
          </Suspense>
        </main>
      )}

      {/* Open-Source Attributions Modal */}
      {showComplianceModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className={`max-w-lg w-full rounded-xl border shadow-xl p-6 space-y-4 ${cardSurface}`}>
            <h3 className={`text-base font-extrabold ${headingText}`}>
              Coding Lab Open-Source Attributions
            </h3>
            <p className={`text-xs leading-relaxed ${bodyText}`}>
              {CODING_LAB_CONFIG.compliance.independentProductNotice}
            </p>
            <ul className={`space-y-2 text-xs ${bodyText}`}>
              {CODING_LAB_CONFIG.compliance.gameEngineLicenses.map((item) => (
                <li
                  key={item.name}
                  className={`flex items-center justify-between rounded-lg border px-3.5 py-2.5 ${
                    isDark
                      ? 'bg-slate-800/80 border-slate-700'
                      : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <span className={`font-bold ${headingText}`}>{item.name}</span>
                  <span className={`font-mono font-semibold ${subtleText}`}>{item.license}</span>
                </li>
              ))}
            </ul>
            <p className={`text-[11px] ${subtleText}`}>
              {CODING_LAB_CONFIG.compliance.requiredScratchAttribution}
            </p>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setShowComplianceModal(false)}
                className="px-5 py-2 rounded-lg bg-[#B91C1C] hover:bg-red-800 text-white text-xs font-bold cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 20-Level Guest Trial Gate Modal */}
      {showGuestGateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4">
          <div className={`max-w-md w-full rounded-xl border shadow-2xl p-6 sm:p-8 text-center space-y-5 ${cardSurface}`}>
            <div className={`w-14 h-14 rounded-xl border flex items-center justify-center mx-auto ${
              isDark ? 'bg-slate-800 border-slate-700 text-red-400' : 'bg-slate-50 border-slate-200 text-[#B91C1C]'
            }`}>
              <Trophy className="w-7 h-7" />
            </div>
            <div className="space-y-2">
              <div className={`text-[11px] font-bold uppercase tracking-wider ${accentText}`}>
                20-Level Free Trial Limit Reached
              </div>
              <h3 className={`text-xl sm:text-2xl font-extrabold ${headingText}`}>
                Sign In to Unlock All {capacitySummary.publishedPlayableCount.toLocaleString()} Playable Levels
              </h3>
              <p className={`text-xs sm:text-sm leading-relaxed ${bodyText}`}>
                You have explored the public 20-level Coding Game trial. Sign in to your Jaystarbliss Studios Portal account to continue playing all {capacitySummary.publishedPlayableCount.toLocaleString()} verified playable levels across 10 worlds, save your cloud progress, and earn official coding badges.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowGuestGateModal(false)}
                className={`w-full sm:w-auto px-5 py-2.5 rounded-lg border text-xs font-bold transition-colors cursor-pointer ${
                  isDark
                    ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                    : 'bg-white hover:bg-slate-50 border-slate-300 text-slate-700'
                }`}
              >
                Back to Trial Levels
              </button>
              <button
                type="button"
                onClick={() => navigate('/portal')}
                className="w-full sm:w-auto px-6 py-2.5 rounded-lg bg-[#B91C1C] hover:bg-red-800 text-white text-xs font-bold shadow-sm transition-colors cursor-pointer"
              >
                Sign In to Portal
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Shared 3D Character Selection Modal (Opened from Hub Profile / Settings Dropdown) */}
      <CharacterSelectionModal
        open={showCharacterModal}
        onClose={() => setShowCharacterModal(false)}
        selectedHero={selectedHero}
        onSelectHero={handleSelectHero}
        isDark={isDark}
      />

      {/* Coding Lab 3.0 One-Time Release Update Modal */}
      {hubData?.progress && (
        <CodingLabUpdateModal
          open={showUpdateModal}
          manifest={ACTIVE_CURRICULUM_RELEASE_MANIFEST}
          progress={hubData.progress}
          isDark={isDark}
          onAction={(action, suggestedId) => void handleReleaseModalAction(action, suggestedId)}
        />
      )}

      {/* Playable 2D Cartoon Arcade Bonus Mini-Game Modal */}
      {activeArcadeModal && (
        <Suspense
          fallback={
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm">
              <div className="flex items-center gap-2.5 rounded-2xl bg-slate-900 border border-slate-800 px-5 py-3.5 text-sm font-bold text-white">
                <Loader2 className="w-5 h-5 animate-spin text-sky-400" />
                <span>Launching Arcade Game…</span>
              </div>
            </div>
          }
        >
          <ArcadeGameModal
            gameId={activeArcadeModal.gameId}
            bonusStage={activeArcadeModal.bonusStage ?? null}
            personalBest={
              arcadeState.personalBests[activeArcadeModal.gameId]?.bestScore || 0
            }
            currentUid={userProfile?.uid || ''}
            onClose={() => setActiveArcadeModal(null)}
            onRecordUpdated={(gameId, bestScore, gamesPlayed) => {
              setArcadeState((prev) => ({
                ...prev,
                personalBests: {
                  ...prev.personalBests,
                  [gameId]: {
                    bestScore: Math.max(bestScore, prev.personalBests[gameId]?.bestScore || 0),
                    bestDistance: prev.personalBests[gameId]?.bestDistance || 0,
                    gamesPlayed,
                    lastPlayedAt: new Date().toISOString(),
                  },
                },
              }));
            }}
          />
        </Suspense>
      )}
    </div>
  );
};

export default CodingLabPlaygroundPage;
