import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { onAuthStateChanged } from 'firebase/auth';
import { collection, doc, getDoc, getDocs, limit, query, where } from 'firebase/firestore';
import {
  ArrowLeft,
  ChevronRight,
  ClipboardList,
  Code2,
  ExternalLink,
  FolderKanban,
  Gamepad2,
  GraduationCap,
  Loader2,
  Lock,
  Moon,
  Play,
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
  clearCodingLabActiveSessionDraft,
  readCodingLabActiveSessionDraft,
} from '../services/skybirdLauncherService';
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
  arenaMazeImg,
} from '../lib/codingLabMedia';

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

interface CircularRingProps {
  percent: number;
  valueLabel: string;
  caption: string;
  strokeHex: string;
  trackHex?: string;
  isDark?: boolean;
}

const CircularStatRing: React.FC<CircularRingProps> = ({
  percent,
  valueLabel,
  caption,
  strokeHex,
  trackHex,
  isDark = false,
}) => {
  const clamped = Math.max(0, Math.min(100, percent));
  const radius = 34;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (clamped / 100) * circumference;
  const effectiveTrack = trackHex || (isDark ? '#1E293B' : '#E2EEF8');

  return (
    <div className="flex flex-col items-center gap-2">
      <div className="relative w-20 h-20 flex items-center justify-center">
        <svg className="w-20 h-20 -rotate-90" viewBox="0 0 84 84" aria-hidden="true">
          <circle
            cx="42"
            cy="42"
            r={radius}
            fill="none"
            stroke={effectiveTrack}
            strokeWidth="7"
          />
          <circle
            cx="42"
            cy="42"
            r={radius}
            fill="none"
            stroke={strokeHex}
            strokeWidth="7"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={offset}
          />
        </svg>
        <span
          className={`absolute text-sm font-extrabold tabular-nums ${
            isDark ? 'text-slate-100' : 'text-slate-800'
          }`}
        >
          {valueLabel}
        </span>
      </div>
      <span
        className={`text-xs font-semibold text-center ${
          isDark ? 'text-slate-400' : 'text-slate-500'
        }`}
      >
        {caption}
      </span>
    </div>
  );
};

interface ArenaArtworkProps {
  src: string;
  alt: string;
  accentHex: string;
  className?: string;
}

const ArenaArtwork: React.FC<ArenaArtworkProps> = ({ src, alt, accentHex, className = '' }) => {
  const [failed, setFailed] = useState(false);

  if (failed || !src) {
    return (
      <div
        className={`flex items-center justify-center text-white ${className}`}
        style={{
          background: `linear-gradient(135deg, ${accentHex} 0%, #38BDF8 100%)`,
        }}
      >
        <Gamepad2 className="w-8 h-8 opacity-90" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
};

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
          const qChallengeId = searchParams.get('challengeId');
          if (qChallengeId) {
            const guestMatch = guestData.levels.find(
              (l) => l.id === qChallengeId && l.globalLevelNumber <= GUEST_TRIAL_LEVEL_LIMIT
            );
            if (guestMatch) {
              setActiveLevel(guestMatch);
            }
          }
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

  const portalBackPath = useMemo(() => {
    if (!userProfile || isGuestTrial) return '/portfolio';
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

  const maxAvailableStars = allLevels.length * 3;
  const overallProgressPercent =
    allLevels.length > 0
      ? Math.round(((hubData?.progress?.completedCount || 0) / allLevels.length) * 100)
      : 0;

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

  const recommendedReason =
    progressionState.recommendedNextMission?.reason ||
    'Continue your continuous coding adventure along the path.';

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

  const openArenaLevelMap = (gameId: CodingLabGameTypeId) => {
    const entry = CODING_LAB_GAME_REGISTRY.find((g) => g.id === gameId);
    setSelectedArenaFilter(gameId);
    setMapFocusWorldNumber(
      entry && entry.primaryWorldNumbers.length > 0 ? entry.primaryWorldNumbers[0] : null
    );
    setViewMode('map');
  };

  const openWorldLevelMap = (worldNumber: number) => {
    setSelectedArenaFilter(null);
    setMapFocusWorldNumber(worldNumber);
    setViewMode('map');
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
      clearCodingLabActiveSessionDraft(userProfile?.uid, levelSnapshot.id);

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
    [activeLevel, hubData?.completedMap, isVerifiedAdmin]
  );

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
    onPortal: () =>
      navigate(
        isGuestTrial ? '/portal?role=student&returnTo=%2Fcoding-lab' : portalBackPath
      ),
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
            onClick={() => navigate('/portal')}
            className="px-5 py-2.5 rounded-lg bg-[#B91C1C] hover:bg-red-800 text-white text-sm font-bold cursor-pointer"
          >
            Return to Portal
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
    const roleBackPath =
      sessionStorage.getItem('userRole')?.toLowerCase() === 'parent'
        ? '/portal/parent'
        : '/portal/student';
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
              onClick={() => navigate(roleBackPath)}
              className="px-5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-sm font-bold cursor-pointer"
            >
              Back to Portal
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (accessDeniedMessage) {
    const roleBackPath =
      sessionStorage.getItem('userRole')?.toLowerCase() === 'parent'
        ? '/portal/parent'
        : '/portal/student';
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
            onClick={() => navigate(roleBackPath)}
            className="px-5 py-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 text-white text-sm font-bold cursor-pointer"
          >
            Back to Portal
          </button>
        </div>
      </div>
    );
  }

  // Active 3D Gameplay Session
  if (activeLevel) {
    const nextLvl = getNextPlayableLevel();
    const isUpdatedLevelReplay = Boolean(!activeAssignmentId && completedSet.has(activeLevel.id));
    const shouldResumeDraft = searchParams.get('resume') === '1';
    const activeDraft =
      shouldResumeDraft && !activeAssignmentId && !activePortfolioProject
        ? readCodingLabActiveSessionDraft(userProfile?.uid)
        : null;
    const matchingDraft =
      activeDraft && activeDraft.levelId === activeLevel.id && !completedSet.has(activeLevel.id)
        ? activeDraft
        : null;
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
            isCompletedLevel={completedSet.has(activeLevel.id)}
            studentUid={userProfile?.uid}
            studentName={userProfile?.name}
            initialPortfolioProject={activePortfolioProject}
            initialDraftWorkspaceJson={matchingDraft?.workspaceJson || null}
            initialDraftTextCode={matchingDraft?.textCode || null}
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

  const activeArenaMeta = selectedArenaFilter
    ? CODING_LAB_GAME_REGISTRY.find((g) => g.id === selectedArenaFilter) || null
    : null;

  const featuredArenaLevels = allLevels.filter((l) => l.gameType === featuredArena.id);
  const featuredArenaDone = featuredArenaLevels.filter((l) => completedSet.has(l.id)).length;
  const featuredArenaPercent =
    featuredArenaLevels.length > 0
      ? Math.round((featuredArenaDone / featuredArenaLevels.length) * 100)
      : 0;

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
        viewMode === 'map' ? 'pb-0' : 'pb-16'
      } transition-colors duration-200 ${
        viewMode === 'map'
          ? isDark
            ? 'bg-[#09071C] text-slate-100'
            : 'bg-[#BBEBFF] text-slate-900'
          : isDark
            ? 'bg-[#090D24] text-slate-100'
            : 'bg-[#E5F6FF] text-slate-900'
      }`}
    >
      {/* Level-Map-Inspired Illustrated Atmospheric Backdrop for Overview & Hub Views */}
      {viewMode !== 'map' && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-0 overflow-hidden select-none"
          style={{
            background: isDark
              ? 'linear-gradient(180deg, #090C24 0%, #121B42 42%, #112248 76%, #0D1933 100%)'
              : 'linear-gradient(180deg, #CBEDFF 0%, #E7F6FF 38%, #F6FBFF 74%, #E3F7EC 100%)',
          }}
        >
          <svg
            className="w-full h-full"
            viewBox="0 0 1440 900"
            preserveAspectRatio="xMidYMid slice"
          >
            <defs>
              <radialGradient id="jb-ov-glow" cx="78%" cy="16%" r="36%">
                <stop
                  offset="0%"
                  stopColor={isDark ? '#6366F1' : '#FFFFFF'}
                  stopOpacity={isDark ? '0.26' : '0.85'}
                />
                <stop
                  offset="100%"
                  stopColor={isDark ? '#1E1B4B' : '#BAE6FD'}
                  stopOpacity="0"
                />
              </radialGradient>
              <linearGradient id="jb-ov-hill-1" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={isDark ? '#1B385C' : '#9DE5B5'} stopOpacity={isDark ? '0.45' : '0.48'} />
                <stop offset="100%" stopColor={isDark ? '#0F223D' : '#58C482'} stopOpacity={isDark ? '0.62' : '0.35'} />
              </linearGradient>
              <linearGradient id="jb-ov-hill-2" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={isDark ? '#1E4663' : '#7DD89B'} stopOpacity={isDark ? '0.52' : '0.42'} />
                <stop offset="100%" stopColor={isDark ? '#102A3E' : '#45B874'} stopOpacity={isDark ? '0.68' : '0.32'} />
              </linearGradient>
            </defs>

            {/* Soft sun / cosmic nebula ambient glow */}
            <rect width="1440" height="900" fill="url(#jb-ov-glow)" />

            {/* Subtle stars & ringed planet in dark mode */}
            {isDark && (
              <g opacity="0.65">
                {[
                  [110, 95, 2.2],
                  [280, 145, 1.8],
                  [490, 78, 2.5],
                  [720, 118, 2],
                  [940, 86, 2.6],
                  [1190, 134, 2.2],
                  [1350, 88, 2.8],
                  [190, 310, 1.8],
                  [1290, 290, 2.2],
                ].map(([cx, cy, r], i) => (
                  <circle key={i} cx={cx} cy={cy} r={r} fill={i % 2 === 0 ? '#E0F2FE' : '#DDD6FE'} />
                ))}
                <circle cx="1220" cy="145" r="44" fill="#4338CA" opacity="0.34" />
                <ellipse
                  cx="1220"
                  cy="145"
                  rx="78"
                  ry="16"
                  transform="rotate(-14 1220 145)"
                  fill="none"
                  stroke="#93C5FD"
                  strokeWidth="3.5"
                  opacity="0.32"
                />
              </g>
            )}

            {/* Soft puffy clouds echoing the Level Map sky */}
            <g opacity={isDark ? 0.12 : 0.72}>
              <g transform="translate(135, 145)">
                <ellipse cx="0" cy="18" rx="92" ry="26" fill="#FFFFFF" />
                <circle cx="-36" cy="4" r="32" fill="#FFFFFF" />
                <circle cx="10" cy="-4" r="38" fill="#FFFFFF" />
                <circle cx="52" cy="8" r="26" fill="#FFFFFF" />
              </g>
              <g transform="translate(1265, 210)">
                <ellipse cx="0" cy="18" rx="108" ry="28" fill="#FFFFFF" />
                <circle cx="-44" cy="4" r="34" fill="#FFFFFF" />
                <circle cx="12" cy="-6" r="42" fill="#FFFFFF" />
                <circle cx="60" cy="8" r="28" fill="#FFFFFF" />
              </g>
              <g transform="translate(760, 118) scale(0.75)">
                <ellipse cx="0" cy="16" rx="85" ry="24" fill="#FFFFFF" />
                <circle cx="-30" cy="2" r="28" fill="#FFFFFF" />
                <circle cx="14" cy="-4" r="34" fill="#FFFFFF" />
              </g>
            </g>

            {/* Distant floating sky-island silhouette on far right & far left */}
            <g transform="translate(88, 560)" opacity={isDark ? 0.35 : 0.45}>
              <path d="M -52 0 Q 0 -18 52 0 L 22 46 Q 0 58 -22 46 Z" fill={isDark ? '#334155' : '#94A3B8'} />
              <ellipse cx="0" cy="-2" rx="54" ry="14" fill={isDark ? '#2563EB' : '#6EDB88'} />
            </g>
            <g transform="translate(1355, 510)" opacity={isDark ? 0.35 : 0.45}>
              <path d="M -60 0 Q 0 -20 60 0 L 26 54 Q 0 68 -26 54 Z" fill={isDark ? '#334155' : '#94A3B8'} />
              <ellipse cx="0" cy="-2" rx="62" ry="15" fill={isDark ? '#4F46E5' : '#6EDB88'} />
            </g>

            {/* Gentle rolling meadow hills anchored cleanly along the bottom */}
            <path
              d="M 0 770 Q 320 695 690 755 T 1440 720 L 1440 900 L 0 900 Z"
              fill="url(#jb-ov-hill-1)"
            />
            <path
              d="M 0 820 Q 380 760 820 815 T 1440 785 L 1440 900 L 0 900 Z"
              fill="url(#jb-ov-hill-2)"
            />
          </svg>
        </div>
      )}

      <SEO
        title="Coding Lab — Play. Think. Build. Code. | Jaystarbliss Studios"
        description="Structured 3D game-based programming centre for Jaystarbliss Studios learners."
      />

      {/* Minimalist Single-Row Sticky Navigation Bar */}
      <header
        className={`sticky top-0 z-40 border-b px-3 sm:px-6 lg:px-8 h-14 flex items-center transition-colors ${
          isDark
            ? 'bg-slate-950/92 border-slate-800/80 text-slate-100'
            : 'bg-white/92 border-slate-200/80 text-slate-900'
        } backdrop-blur-md`}
      >
        <div className="w-full max-w-6xl mx-auto h-full flex items-center justify-between gap-3">
          {/* Left: Back Icon + Brand Title */}
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => (viewMode !== 'home' ? setViewMode('home') : navigate(portalBackPath))}
              title={viewMode !== 'home' ? 'Back to Overview' : isGuestTrial ? 'Back to Projects' : 'Back to Portal'}
              aria-label={viewMode !== 'home' ? 'Back to Overview' : isGuestTrial ? 'Back to Projects' : 'Back to Portal'}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                isDark
                  ? 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <ArrowLeft className="w-4 h-4" />
              <span className="hidden md:inline">
                {viewMode !== 'home' ? 'Overview' : isGuestTrial ? 'Projects' : 'Portal'}
              </span>
            </button>
            <span className={`hidden sm:inline-block h-4 w-px ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`} />
            <span className={`text-sm sm:text-base font-extrabold tracking-tight truncate ${headingText}`}>
              {isGuestTrial ? 'Coding Game' : 'Coding Lab'}
            </span>
          </div>

          {/* Center: Clean Unboxed Navigation Tabs */}
          <nav
            aria-label="Coding Lab sections"
            className="h-full flex items-center gap-1 sm:gap-5 text-xs font-bold overflow-x-auto no-scrollbar"
          >
            <button
              type="button"
              onClick={() => setViewMode('home')}
              className={`relative h-full inline-flex items-center px-2 sm:px-1 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                viewMode === 'home'
                  ? isDark
                    ? 'text-white'
                    : 'text-slate-950'
                  : isDark
                    ? 'text-slate-400 hover:text-slate-100'
                    : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              <span>Overview</span>
              {viewMode === 'home' && (
                <span className="absolute bottom-0 inset-x-0 h-0.5 rounded-full bg-[#B91C1C]" />
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedArenaFilter(null);
                setMapFocusWorldNumber(null);
                setViewMode('map');
              }}
              className={`relative h-full inline-flex items-center px-2 sm:px-1 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                viewMode === 'map'
                  ? isDark
                    ? 'text-white'
                    : 'text-slate-950'
                  : isDark
                    ? 'text-slate-400 hover:text-slate-100'
                    : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              <span>Level Map</span>
              {viewMode === 'map' && (
                <span className="absolute bottom-0 inset-x-0 h-0.5 rounded-full bg-[#B91C1C]" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setViewMode('arcade')}
              className={`relative h-full inline-flex items-center gap-1.5 px-2 sm:px-1 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                viewMode === 'arcade'
                  ? isDark
                    ? 'text-white'
                    : 'text-slate-950'
                  : isDark
                    ? 'text-slate-400 hover:text-slate-100'
                    : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              <Gamepad2 className="w-3.5 h-3.5 hidden sm:inline opacity-75" />
              <span>
                Arcade{unlockedBonusStages.length > 0 ? ` (${unlockedBonusStages.length})` : ''}
              </span>
              {viewMode === 'arcade' && (
                <span className="absolute bottom-0 inset-x-0 h-0.5 rounded-full bg-[#B91C1C]" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setViewMode('leaderboard')}
              className={`relative h-full inline-flex items-center gap-1.5 px-2 sm:px-1 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                viewMode === 'leaderboard'
                  ? isDark
                    ? 'text-white'
                    : 'text-slate-950'
                  : isDark
                    ? 'text-slate-400 hover:text-slate-100'
                    : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              <Trophy className="w-3.5 h-3.5 hidden sm:inline opacity-75" />
              <span>Leaderboard</span>
              {viewMode === 'leaderboard' && (
                <span className="absolute bottom-0 inset-x-0 h-0.5 rounded-full bg-[#B91C1C]" />
              )}
            </button>
            <button
              type="button"
              onClick={handleLaunchCreatorStudio}
              className={`relative h-full inline-flex items-center gap-1.5 px-2 sm:px-1 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                isDark
                  ? 'text-slate-400 hover:text-slate-100'
                  : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              <Code2 className="w-3.5 h-3.5 hidden sm:inline opacity-75" />
              <span>Creator Studio</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('portfolio')}
              className={`relative h-full inline-flex items-center gap-1.5 px-2 sm:px-1 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                viewMode === 'portfolio'
                  ? isDark
                    ? 'text-white'
                    : 'text-slate-950'
                  : isDark
                    ? 'text-slate-400 hover:text-slate-100'
                    : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              <FolderKanban className="w-3.5 h-3.5 hidden sm:inline opacity-75" />
              <span>
                My Projects{portfolioProjects.length > 0 ? ` (${portfolioProjects.length})` : ''}
              </span>
              {viewMode === 'portfolio' && (
                <span className="absolute bottom-0 inset-x-0 h-0.5 rounded-full bg-[#B91C1C]" />
              )}
            </button>
            {isStaffOrAdmin && (
              <button
                type="button"
                onClick={() => setViewMode('students')}
                className={`relative h-full inline-flex items-center px-2 sm:px-1 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  viewMode === 'students'
                    ? isDark
                      ? 'text-white'
                      : 'text-slate-950'
                    : isDark
                      ? 'text-slate-400 hover:text-slate-100'
                      : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                <span>Student Progress</span>
                {viewMode === 'students' && (
                  <span className="absolute bottom-0 inset-x-0 h-0.5 rounded-full bg-[#B91C1C]" />
                )}
              </button>
            )}
          </nav>

          {/* Right: Primary Play Next + Cleanly Grouped Utility Icons */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (nextRecommendedLevel) {
                  if (
                    isGuestTrial &&
                    (nextRecommendedLevel.globalLevelNumber > GUEST_TRIAL_LEVEL_LIMIT ||
                      completedSet.size >= GUEST_TRIAL_LEVEL_LIMIT)
                  ) {
                    setShowGuestGateModal(true);
                    return;
                  }
                  setActiveAssignmentId(null);
                  setActivePath(null);
                  setActiveLevel(nextRecommendedLevel);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span className="hidden sm:inline">Play Next</span>
            </button>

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
      {/* VIEW 1: CLEAN OVERVIEW HOME                                         */}
      {/* =================================================================== */}
      {viewMode === 'home' && (
        <main className="relative z-10 max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-8 sm:pt-10 space-y-12">
          {/* Greeting Row + Aligned Tutor Controls */}
          <section className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div className="space-y-1">
              <h1 className={`text-2xl sm:text-3xl font-extrabold tracking-tight ${headingText}`}>
                {isGuestTrial
                  ? 'Interactive 3D Coding Game'
                  : `Welcome back, ${userProfile?.firstName || 'Explorer'}`}
              </h1>
              <p className={`text-sm font-medium ${bodyText}`}>
                {isGuestTrial
                  ? `Play the first ${GUEST_TRIAL_LEVEL_LIMIT} interactive 3D coding levels for free (${Math.min(completedSet.size, GUEST_TRIAL_LEVEL_LIMIT)}/${GUEST_TRIAL_LEVEL_LIMIT} completed).`
                  : isStaffOrAdmin
                    ? `${capacitySummary.publishedPlayableCount.toLocaleString()} verified playable 3D levels across 10 progressive coding worlds.`
                    : `${AGE_BAND_LABELS[userProfile?.ageBand || 'primary_9_11']} · ${capacitySummary.publishedPlayableCount.toLocaleString()} verified 3D missions across 10 worlds.`}
              </p>
            </div>

            {isStaffOrAdmin && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setViewMode('students')}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <TrendingUp className="w-3.5 h-3.5" />
                  <span>Student Progress</span>
                </button>
                {hasCodingStudioAccess && (
                  <button
                    type="button"
                    onClick={() => navigate(studioPath)}
                    className={`inline-flex items-center gap-2 px-4 py-2 rounded-full border text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      isDark
                        ? 'bg-transparent hover:bg-slate-800 border-slate-700 text-slate-200'
                        : 'bg-transparent hover:bg-slate-100 border-slate-300 text-slate-800'
                    }`}
                  >
                    <Wrench className="w-3.5 h-3.5" />
                    <span>Coding Studio</span>
                  </button>
                )}
              </div>
            )}
          </section>

          {/* Top Open Split: Featured Next Mission | Progress + Companion (No Heavy Outer Boxes) */}
          <section className={`grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start pt-6 border-t ${isDark ? 'border-slate-800/80' : 'border-slate-200/80'}`}>
            {/* Left: Featured Next Mission */}
            <div className="lg:col-span-6 flex flex-col justify-between gap-5">
              <div className="space-y-4">
                <div
                  className={`overflow-hidden rounded-2xl aspect-16/10 ${
                    isDark ? 'bg-slate-900' : 'bg-slate-100'
                  }`}
                >
                  <ArenaArtwork
                    src={ARENA_ILLUSTRATIONS[featuredArena.id]}
                    alt={`${featuredArena.title} miniature 3D coding world`}
                    accentHex="#B91C1C"
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
                    <span className={accentText}>
                      Up Next · World {nextRecommendedLevel?.worldNumber || 1} · Level{' '}
                      {nextRecommendedLevel?.levelNumber || 1}
                    </span>
                    {nextRecommendedLevel && DIFFICULTY_TIER_META[nextRecommendedLevel.difficulty] && (
                      <span className={subtleText}>
                        · {DIFFICULTY_TIER_META[nextRecommendedLevel.difficulty].label}
                      </span>
                    )}
                  </div>
                  <h2 className={`text-xl sm:text-2xl font-extrabold tracking-tight ${headingText}`}>
                    {nextRecommendedLevel?.title || featuredArena.title}
                  </h2>
                  <p className={`text-xs sm:text-sm leading-relaxed ${bodyText}`}>
                    {recommendedReason}
                  </p>
                </div>
              </div>

              <div className="space-y-3 pt-1">
                <div className={`flex items-center justify-between text-xs font-bold tabular-nums ${bodyText}`}>
                  <span>{hubData?.progress?.totalXp || 0} XP</span>
                  <span>
                    {featuredArenaDone}/{featuredArenaLevels.length} Levels · {totalStarsEarned}{' '}
                    Stars
                  </span>
                </div>
                <div className={`h-1.5 w-full rounded-full overflow-hidden ${isDark ? 'bg-slate-800' : 'bg-slate-200/80'}`}>
                  <div
                    className="h-full rounded-full bg-[#B91C1C] transition-all"
                    style={{ width: `${Math.max(4, featuredArenaPercent)}%` }}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-3 pt-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      if (nextRecommendedLevel) {
                        if (
                          isGuestTrial &&
                          (nextRecommendedLevel.globalLevelNumber > GUEST_TRIAL_LEVEL_LIMIT ||
                            completedSet.size >= GUEST_TRIAL_LEVEL_LIMIT)
                        ) {
                          setShowGuestGateModal(true);
                          return;
                        }
                        setActiveAssignmentId(null);
                        setActivePath(null);
                        setActiveLevel(nextRecommendedLevel);
                      }
                    }}
                    className="inline-flex items-center justify-center gap-2 py-2.5 px-6 rounded-full bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs sm:text-sm font-bold transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    <span>Continue Mission</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedArenaFilter(null);
                      setMapFocusWorldNumber(null);
                      setViewMode('map');
                    }}
                    className={`py-2.5 px-5 rounded-full border text-xs sm:text-sm font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      isDark
                        ? 'bg-transparent hover:bg-slate-800 border-slate-700 text-slate-200'
                        : 'bg-transparent hover:bg-slate-100 border-slate-300 text-slate-800'
                    }`}
                  >
                    Open Level Map
                  </button>
                </div>
              </div>
            </div>

            {/* Right: Restrained Progress Rings + 3D Companion Selector */}
            <div
              className={`lg:col-span-6 lg:border-l lg:pl-10 flex flex-col justify-between gap-7 ${
                isDark ? 'lg:border-slate-800/80' : 'lg:border-slate-200/80'
              }`}
            >
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className={`text-base font-extrabold ${headingText}`}>Your Coding Progress</h2>
                  <span className={`text-xs font-semibold tabular-nums ${subtleText}`}>
                    {progressionState.masteredConcepts.length} concepts · {unlockedWorldSet.size}/10 worlds open
                  </span>
                </div>
                {(hubData?.progress?.legacyCompletedLevelIds?.length || 0) > 0 && (
                  <p className={`text-xs leading-relaxed ${subtleText}`}>
                    <strong className={headingText}>Legacy History Preserved:</strong>{' '}
                    {hubData?.progress?.legacyCompletedLevelIds?.length} previous v1 completions
                    and all earned XP remain archived alongside your upgraded chapters.
                  </p>
                )}

                <div className="grid grid-cols-3 gap-4 py-1">
                  <CircularStatRing
                    percent={overallProgressPercent}
                    valueLabel={`${hubData?.progress?.completedCount || 0}/${allLevels.length}`}
                    caption="Levels Cleared"
                    strokeHex="#B91C1C"
                    trackHex={isDark ? '#1E293B' : '#E2E8F0'}
                    isDark={isDark}
                  />
                  <CircularStatRing
                    percent={
                      maxAvailableStars > 0
                        ? Math.round((totalStarsEarned / maxAvailableStars) * 100)
                        : 0
                    }
                    valueLabel={`${totalStarsEarned}`}
                    caption="Stars Earned"
                    strokeHex={isDark ? '#CBD5E1' : '#334155'}
                    trackHex={isDark ? '#1E293B' : '#E2E8F0'}
                    isDark={isDark}
                  />
                  <CircularStatRing
                    percent={Math.round((unlockedWorldSet.size / CODING_LAB_WORLDS.length) * 100)}
                    valueLabel={`${unlockedWorldSet.size}/10`}
                    caption="Worlds Open"
                    strokeHex={isDark ? '#94A3B8' : '#0F172A'}
                    trackHex={isDark ? '#1E293B' : '#E2E8F0'}
                    isDark={isDark}
                  />
                </div>
              </div>

              {/* Unified 3D Companion Carousel */}
              <div className={`pt-6 border-t space-y-3 ${isDark ? 'border-slate-800/80' : 'border-slate-200/80'}`}>
                <h2 className={`text-base font-extrabold tracking-tight ${headingText}`}>
                  Choose Your Coding Companion
                </h2>

                <CharacterCarousel3D
                  selectedHero={selectedHero}
                  onSelectHero={handleSelectHero}
                  isDark={isDark}
                  variant="hub"
                />
              </div>
            </div>
          </section>

          {/* Assigned Missions & Learning Paths — Clean Hairline List */}
          {((hubData?.assignedTasks.length || 0) > 0 ||
            (hubData?.learningPaths.length || 0) > 0) && (
            <section className="space-y-3">
              <div className="flex items-center gap-2">
                <ClipboardList className={`w-5 h-5 ${accentText}`} />
                <h2 className={`text-lg font-extrabold ${headingText}`}>
                  Assigned Missions &amp; Paths
                </h2>
              </div>

              <div className={`border-y divide-y ${isDark ? 'border-slate-800/80 divide-slate-800/80' : 'border-slate-200/80 divide-slate-200/80'}`}>
                {hubData?.assignedTasks.map((task) => (
                  <div
                    key={task.id}
                    className={`flex flex-col sm:flex-row sm:items-center justify-between gap-4 py-4 px-2 rounded-lg transition-colors ${
                      isDark ? 'hover:bg-slate-900/60' : 'hover:bg-slate-100/60'
                    }`}
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className={`text-xs font-bold ${accentText}`}>
                        Tutor Assignment · {task.subject}
                        {task.dueDate ? ` · Due ${task.dueDate}` : ''}
                      </div>
                      <h3 className={`text-sm sm:text-base font-extrabold truncate ${headingText}`}>
                        {task.title}
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const target =
                          task.challengeSnapshot ||
                          allLevels.find((l) => l.id === task.challengeId) ||
                          hubData.customChallenges.find((c) => c.id === task.challengeId);
                        if (target) {
                          setActiveAssignmentId(task.id);
                          setActiveLevel(target);
                        }
                      }}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-full bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-bold transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>Start Assignment</span>
                    </button>
                  </div>
                ))}

                {hubData?.learningPaths.map((lp) => {
                  const doneInPath = lp.challengeIds.filter((id) => completedSet.has(id)).length;
                  return (
                    <div
                      key={lp.id}
                      className={`flex flex-col sm:flex-row sm:items-center justify-between gap-4 py-4 px-2 rounded-lg transition-colors ${
                        isDark ? 'hover:bg-slate-900/60' : 'hover:bg-slate-100/60'
                      }`}
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className={`text-xs font-bold tabular-nums ${subtleText}`}>
                          Learning Path · {doneInPath}/{lp.challengeIds.length} Completed
                        </div>
                        <h3 className={`text-sm sm:text-base font-extrabold truncate ${headingText}`}>
                          {lp.title}
                        </h3>
                        {lp.description && (
                          <p className={`text-xs line-clamp-1 ${subtleText}`}>{lp.description}</p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const nextId =
                            lp.challengeIds.find((id) => !completedSet.has(id)) ||
                            lp.challengeIds[0];
                          const lvl =
                            lp.challengeSnapshots?.find((s) => s.id === nextId) ||
                            allLevels.find((l) => l.id === nextId) ||
                            hubData.customChallenges.find((c) => c.id === nextId);
                          if (lvl) {
                            setActivePath(lp);
                            setActiveAssignmentId(null);
                            setActiveLevel(lvl);
                          }
                        }}
                        className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-full bg-slate-900 hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 text-white text-xs font-bold transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                        <span>Play Path</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Game Arenas — Open Hairline-Divided Editorial Rows */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className={`text-lg sm:text-xl font-extrabold ${headingText}`}>
                Coding Game Arenas
              </h2>
              <span className={`text-xs font-semibold ${subtleText}`}>
                Select an arena to open its level map
              </span>
            </div>

            <div className={`border-y divide-y ${isDark ? 'border-slate-800/80 divide-slate-800/80' : 'border-slate-200/80 divide-slate-200/80'}`}>
              {CODING_LAB_GAME_REGISTRY.map((game) => {
                const arenaLevels = allLevels.filter((l) => l.gameType === game.id);
                const doneCount = arenaLevels.filter((l) => completedSet.has(l.id)).length;
                const pct =
                  arenaLevels.length > 0 ? Math.round((doneCount / arenaLevels.length) * 100) : 0;

                return (
                  <div
                    key={game.id}
                    onClick={() => openArenaLevelMap(game.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        openArenaLevelMap(game.id);
                      }
                    }}
                    className={`group flex flex-col sm:flex-row sm:items-center gap-4 sm:gap-6 py-5 px-2 -mx-2 rounded-xl transition-colors cursor-pointer ${
                      isDark ? 'hover:bg-slate-900/60' : 'hover:bg-slate-100/70'
                    }`}
                  >
                    <div
                      className={`w-full sm:w-44 h-36 sm:h-26 rounded-xl overflow-hidden shrink-0 ${
                        isDark ? 'bg-slate-900' : 'bg-slate-100'
                      }`}
                    >
                      <ArenaArtwork
                        src={ARENA_ILLUSTRATIONS[game.id]}
                        alt={`${game.title} diorama`}
                        accentHex="#B91C1C"
                        className="w-full h-full object-cover group-hover:scale-103 transition-transform duration-200"
                      />
                    </div>

                    <div className="flex-1 min-w-0 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className={`text-base sm:text-lg font-extrabold transition-colors group-hover:text-[#B91C1C] ${headingText}`}>
                          {game.title}
                        </h3>
                        <span className={`text-xs font-bold tabular-nums ${subtleText}`}>
                          {doneCount}/{arenaLevels.length} Cleared
                        </span>
                      </div>
                      <p className={`text-sm leading-snug ${bodyText}`}>{game.tagline}</p>
                      <div className={`text-xs ${subtleText}`}>
                        Skills: {game.conceptsSummary}
                      </div>
                      <div className={`h-1.5 w-full max-w-md rounded-full overflow-hidden ${isDark ? 'bg-slate-800' : 'bg-slate-200/80'}`}>
                        <div
                          className="h-full rounded-full bg-[#B91C1C] transition-all"
                          style={{ width: `${Math.max(doneCount > 0 ? 6 : 0, pct)}%` }}
                        />
                      </div>
                    </div>

                    <div className="flex sm:flex-col items-center justify-end shrink-0">
                      <span
                        className={`inline-flex items-center gap-1 text-xs font-bold transition-colors whitespace-nowrap ${
                          isDark
                            ? 'text-slate-300 group-hover:text-white'
                            : 'text-slate-700 group-hover:text-[#B91C1C]'
                        }`}
                      >
                        <span>Open Levels</span>
                        <ChevronRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* 10 Coding Worlds — Clean Open 2-Column Editorial List (No Heavy Card Boxes) */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className={`text-lg sm:text-xl font-extrabold ${headingText}`}>
                All 10 Coding Worlds
              </h2>
              <span className={`text-xs font-semibold tabular-nums ${subtleText}`}>
                {capacitySummary.publishedPlayableCount.toLocaleString()} verified levels · 7 playable engines
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-10 gap-y-1">
              {CODING_LAB_WORLDS.map((w) => {
                const unlocked = unlockedWorldSet.has(w.worldNumber);
                const worldLevels = allLevels.filter((l) => l.worldNumber === w.worldNumber);
                const worldDone = worldLevels.filter((l) => completedSet.has(l.id)).length;
                const worldPct =
                  worldLevels.length > 0 ? Math.round((worldDone / worldLevels.length) * 100) : 0;

                return (
                  <div
                    key={w.id}
                    onClick={() => openWorldLevelMap(w.worldNumber)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        openWorldLevelMap(w.worldNumber);
                      }
                    }}
                    className={`group border-t py-4 px-2 -mx-2 rounded-lg transition-colors cursor-pointer flex items-start gap-4 ${
                      isDark
                        ? 'border-slate-800/80 hover:bg-slate-900/60'
                        : 'border-slate-200/80 hover:bg-slate-100/70'
                    } ${unlocked ? '' : 'opacity-70 hover:opacity-95'}`}
                  >
                    <div
                      className={`relative w-18 h-18 rounded-xl overflow-hidden shrink-0 ${
                        isDark ? 'bg-slate-900' : 'bg-slate-100'
                      }`}
                    >
                      <ArenaArtwork
                        src={WORLD_ILLUSTRATIONS[w.worldNumber] || arenaMazeImg}
                        alt={`World ${w.worldNumber}: ${w.name}`}
                        accentHex={w.accentHex}
                        className={`w-full h-full object-cover ${
                          unlocked ? 'group-hover:scale-105 transition-transform duration-200' : 'grayscale opacity-65'
                        }`}
                      />
                      {!unlocked && (
                        <div className="absolute inset-0 bg-slate-900/45 flex items-center justify-center">
                          <Lock className="w-4 h-4 text-white" />
                        </div>
                      )}
                    </div>

                    <div className="flex-1 min-w-0 space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-xs font-bold">
                        <span style={{ color: unlocked ? w.accentHex : undefined }} className={unlocked ? '' : subtleText}>
                          World {w.worldNumber} · {w.engineType}
                        </span>
                        <span className={`tabular-nums ${subtleText}`}>
                          {worldDone}/{worldLevels.length}
                        </span>
                      </div>
                      <h3 className={`text-sm sm:text-base font-extrabold truncate group-hover:text-[#B91C1C] transition-colors ${headingText}`}>
                        {w.name}
                      </h3>
                      <p className={`text-xs leading-snug line-clamp-1 ${bodyText}`}>
                        {w.subtitle} — {w.description}
                      </p>

                      <div className="pt-1 flex items-center justify-between gap-3">
                        <div className={`h-1 flex-1 max-w-44 rounded-full overflow-hidden ${isDark ? 'bg-slate-800' : 'bg-slate-200/80'}`}>
                          <div
                            className="h-full rounded-full transition-all"
                            style={{
                              width: `${Math.max(worldDone > 0 ? 8 : 0, worldPct)}%`,
                              backgroundColor: w.accentHex,
                            }}
                          />
                        </div>
                        {unlocked ? (
                          <span className={`inline-flex items-center gap-0.5 text-xs font-bold shrink-0 ${headingText} group-hover:text-[#B91C1C]`}>
                            <span>Explore</span>
                            <ChevronRight className="w-3.5 h-3.5" />
                          </span>
                        ) : (
                          <span className={`inline-flex items-center gap-1 text-xs font-semibold shrink-0 ${subtleText}`}>
                            <Lock className="w-3 h-3" />
                            <span>Locked</span>
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Tutor-Created Custom Challenges — Clean Hairline List */}
          {(hubData?.customChallenges.length || 0) > 0 && (
            <section className="space-y-3">
              <div className="flex items-center gap-2">
                <GraduationCap className={`w-5 h-5 ${accentText}`} />
                <h2 className={`text-lg font-extrabold ${headingText}`}>Tutor Challenges</h2>
              </div>
              <div className={`border-y divide-y ${isDark ? 'border-slate-800/80 divide-slate-800/80' : 'border-slate-200/80 divide-slate-200/80'}`}>
                {hubData?.customChallenges.map((ch) => (
                  <div
                    key={ch.id}
                    className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-4 px-2 rounded-lg transition-colors ${
                      isDark ? 'hover:bg-slate-900/60' : 'hover:bg-slate-100/60'
                    }`}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className={`text-xs font-bold ${accentText}`}>
                        Custom Challenge · World {ch.worldNumber}
                      </div>
                      <h3 className={`text-sm sm:text-base font-extrabold truncate ${headingText}`}>
                        {ch.title}
                      </h3>
                      <p className={`text-xs line-clamp-1 ${subtleText}`}>{ch.objective}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveAssignmentId(null);
                        setActivePath(null);
                        setActiveLevel(ch);
                      }}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-full bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-bold cursor-pointer shrink-0 whitespace-nowrap"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>Play</span>
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Footer */}
          <footer className={`pt-4 flex flex-wrap items-center justify-between gap-3 text-xs border-t ${isDark ? 'border-slate-800' : 'border-slate-200'} ${subtleText}`}>
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>
                Coding Lab · Powered by Google Blockly (Apache-2.0) &amp; Three.js (MIT)
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowComplianceModal(true)}
              className={`font-bold hover:underline cursor-pointer ${headingText}`}
            >
              Open-Source Licensing &amp; Attributions
            </button>
          </footer>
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
                onClick={() => navigate('/portal?role=student&returnTo=%2Fcoding-lab')}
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
