import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { onAuthStateChanged } from 'firebase/auth';
import { collection, doc, getDoc, getDocs, limit, query, where } from 'firebase/firestore';
import {
  ArrowLeft,
  Bot,
  Bug,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Code2,
  Cog,
  Compass,
  Cpu,
  ExternalLink,
  Flag,
  Gamepad2,
  Gem,
  GitBranch,
  GraduationCap,
  KeyRound,
  Loader2,
  Lock,
  Moon,
  Play,
  Repeat,
  Settings,
  ShieldCheck,
  Sliders,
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
  ALL_BUILTIN_CODING_LAB_LEVELS,
  CODING_LAB_GAME_REGISTRY,
  CODING_LAB_WORLDS,
  computeProgressionState,
  getCurriculumCapacitySummary,
  getPublishedChaptersForWorld,
  resolveAgeBandFromStudentProfile,
} from '../../api/_lib/coding-lab-game/curriculum';
import { DIFFICULTY_TIER_META } from '../../api/_lib/coding-lab-game/complexity';
import type {
  CodingLabGameTypeId,
  CodingLabLearningPath,
  CodingLabLevelDefinition,
  HeroStyleId,
} from '../../api/_lib/coding-lab-game/types';
import {
  checkCurrentUserCodingStudioAccess,
  fetchStudentCodingLabHubData,
  submitAssignmentGameEvidence,
  updateSelectedHeroPreference,
  verifyAndRecordGameRun,
  type CodingLabStudentHubData,
} from '../services/codingLab/CodingLabGameService';
import { CodingLabGamePlayer } from '../components/coding-lab/game/CodingLabGamePlayer';
import { CodingLandBackdrop } from '../components/coding-lab/game/CodingLandBackdrop';
import {
  evaluateCodingLabLaunchEligibility,
  resolveAuthoritativePortalEntitlement,
} from '../lib/authoritativeEntitlement';

import {
  ARENA_ILLUSTRATIONS,
  WORLD_ILLUSTRATIONS,
  arenaMazeImg,
} from '../lib/codingLabMedia';

const HERO_OPTIONS: Array<{
  id: HeroStyleId;
  label: string;
  tagline: string;
  tintBg: string;
  tintText: string;
}> = [
  {
    id: 'explorer_bot',
    label: 'Explorer Bot',
    tagline: 'Friendly walking bot',
    tintBg: 'bg-sky-50 border-sky-200',
    tintText: 'text-sky-600',
  },
  {
    id: 'autonomous_rover',
    label: 'Solar Rover',
    tagline: '4-wheel adventure rover',
    tintBg: 'bg-sky-50 border-sky-200',
    tintText: 'text-sky-600',
  },
  {
    id: 'hover_drone',
    label: 'Hover Drone',
    tagline: 'Flying scout drone',
    tintBg: 'bg-sky-50 border-sky-200',
    tintText: 'text-sky-600',
  },
];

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

function renderMissionTypeIcon(level: CodingLabLevelDefinition, className = 'w-7 h-7') {
  const hasKeys = level.objects.some((o) => o.type === 'key' || o.type === 'door');
  const hasGems = level.objects.some((o) => o.type === 'gem' || o.type === 'battery');
  const hasSwitches = level.objects.some((o) => o.type === 'switch');

  if (level.gameType === 'debugging_arena') return <Bug className={className} />;
  if (level.gameType === 'robot_factory') return <Cog className={className} />;
  if (level.gameType === 'space_explorer') return <Sliders className={className} />;
  if (level.gameType === 'creator_universe') return <Trophy className={className} />;
  if (level.gameType === 'pattern_planet') return <Repeat className={className} />;
  if (hasKeys) return <KeyRound className={className} />;
  if (hasSwitches) return <GitBranch className={className} />;
  if (hasGems) return <Gem className={className} />;
  if (level.worldNumber === 3) return <Repeat className={className} />;
  if (level.worldNumber === 6) return <Cpu className={className} />;
  if (level.levelNumber === 1) return <Flag className={className} />;
  return <Compass className={className} />;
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
    schoolId: string;
    studentClass: string;
    ageBand: string;
  } | null>(null);

  const [hubData, setHubData] = useState<CodingLabStudentHubData | null>(null);
  const [selectedHero, setSelectedHero] = useState<HeroStyleId>('explorer_bot');
  const [viewMode, setViewMode] = useState<'home' | 'map'>('home');
  const [selectedWorldNumber, setSelectedWorldNumber] = useState<number>(1);
  const [selectedArenaFilter, setSelectedArenaFilter] = useState<CodingLabGameTypeId | null>(null);
  const [selectedChapterPage, setSelectedChapterPage] = useState<number>(0);
  const [hasCodingStudioAccess, setHasCodingStudioAccess] = useState<boolean>(false);
  const [activeLevel, setActiveLevel] = useState<CodingLabLevelDefinition | null>(null);
  const [activeAssignmentId, setActiveAssignmentId] = useState<string | null>(null);
  const [activePath, setActivePath] = useState<CodingLabLearningPath | null>(null);
  const [showComplianceModal, setShowComplianceModal] = useState(false);
  const [showGuestGateModal, setShowGuestGateModal] = useState(false);
  const [worldDropdownOpen, setWorldDropdownOpen] = useState(false);
  const [hubSettingsOpen, setHubSettingsOpen] = useState(false);
  const [hubOwnerOpen, setHubOwnerOpen] = useState(false);
  const worldDropdownRef = React.useRef<HTMLDivElement>(null);
  const hubSettingsRef = React.useRef<HTMLDivElement>(null);
  const hubOwnerRef = React.useRef<HTMLDivElement>(null);
  const GUEST_TRIAL_LEVEL_LIMIT = 20;

  useEffect(() => {
    if (!worldDropdownOpen && !hubSettingsOpen && !hubOwnerOpen) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (worldDropdownOpen && worldDropdownRef.current && !worldDropdownRef.current.contains(target)) {
        setWorldDropdownOpen(false);
      }
      if (hubSettingsOpen && hubSettingsRef.current && !hubSettingsRef.current.contains(target)) {
        setHubSettingsOpen(false);
      }
      if (hubOwnerOpen && hubOwnerRef.current && !hubOwnerRef.current.contains(target)) {
        setHubOwnerOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setWorldDropdownOpen(false);
        setHubSettingsOpen(false);
        setHubOwnerOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [worldDropdownOpen, hubSettingsOpen, hubOwnerOpen]);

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
          setSelectedWorldNumber(1);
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

        const role = String(
          userDoc.role || sessionStorage.getItem('userRole') || 'student'
        ).toLowerCase();

        const isTutorOrAdminRole = [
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
          schoolId,
          studentClass,
          ageBand,
        });
        setHubData(data);
        setSelectedHero(data.progress.selectedHero || 'explorer_bot');
        setSelectedWorldNumber(data.progress.currentWorldNumber || 1);

        // Deep-link launch from Assignments or Learning Paths
        const qAssignmentId = searchParams.get('assignmentId');
        const qChallengeId = searchParams.get('challengeId');
        const qPathId = searchParams.get('pathId');

        if (qAssignmentId) {
          const task = data.assignedTasks.find((t) => t.id === qAssignmentId);
          if (task?.challengeSnapshot) {
            setActiveAssignmentId(task.id);
            setActiveLevel(task.challengeSnapshot);
          } else if (task?.challengeId) {
            const match =
              data.levels.find((l) => l.id === task.challengeId) ||
              data.customChallenges.find((c) => c.id === task.challengeId);
            if (match) {
              setActiveAssignmentId(task.id);
              setActiveLevel(match);
            }
          }
        } else if (qChallengeId) {
          const match =
            data.levels.find((l) => l.id === qChallengeId) ||
            data.customChallenges.find((c) => c.id === qChallengeId);
          if (match) {
            setActiveLevel(match);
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
            if (firstLvl) setActiveLevel(firstLvl);
          }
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

  const isStaffOrAdmin =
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
    return new Set(hubData?.progress?.unlockedWorlds || [1]);
  }, [hubData]);

  const completedSet = useMemo(
    () => new Set(hubData?.progress?.completedLevelIds || []),
    [hubData]
  );

  // Strict step-by-step sequential unlocking:
  // Level 1 is unlocked; every subsequent level requires the preceding level to be completed.
  const sequentiallyUnlockedLevelIds = useMemo(() => {
    const unlockedIds = new Set<string>();
    if (allLevels.length === 0) return unlockedIds;

    // First global level is always unlocked
    unlockedIds.add(allLevels[0].id);

    for (let i = 0; i < allLevels.length; i++) {
      const current = allLevels[i];
      if (completedSet.has(current.id)) {
        unlockedIds.add(current.id);
        if (i + 1 < allLevels.length) {
          unlockedIds.add(allLevels[i + 1].id);
        }
      }
    }

    // Also ensure within any unlocked world or arena filter, level 1 of an unlocked world is playable
    // and completing level k in the current view unlocks level k+1 in that view.
    for (const w of CODING_LAB_WORLDS) {
      if (unlockedWorldSet.has(w.worldNumber)) {
        const firstInWorld = allLevels.find(
          (l) => l.worldNumber === w.worldNumber && l.levelNumber === 1
        );
        if (firstInWorld) unlockedIds.add(firstInWorld.id);
      }
    }

    return unlockedIds;
  }, [allLevels, completedSet, unlockedWorldSet]);

  const capacitySummary = useMemo(
    () => getCurriculumCapacitySummary(allLevels),
    [allLevels]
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

  // Next recommended level for the Continue Playing spotlight using smart progression engine
  const nextRecommendedLevel = useMemo(() => {
    const recId = progressionState.recommendedNextMission?.levelId;
    if (recId) {
      const match = allLevels.find((l) => l.id === recId);
      if (match) return match;
    }
    return (
      allLevels.find(
        (l) => !completedSet.has(l.id) && sequentiallyUnlockedLevelIds.has(l.id)
      ) ||
      allLevels.find((l) => !completedSet.has(l.id)) ||
      allLevels[0]
    );
  }, [allLevels, completedSet, sequentiallyUnlockedLevelIds, progressionState]);

  const recommendedReason =
    progressionState.recommendedNextMission?.reason ||
    'Continue your structured coding progression.';

  const featuredArena = useMemo(() => {
    const type = nextRecommendedLevel?.gameType || 'maze_adventures';
    return (
      CODING_LAB_GAME_REGISTRY.find((g) => g.id === type) || CODING_LAB_GAME_REGISTRY[0]
    );
  }, [nextRecommendedLevel]);

  const worldChapters = useMemo(
    () => (selectedArenaFilter ? [] : getPublishedChaptersForWorld(selectedWorldNumber)),
    [selectedArenaFilter, selectedWorldNumber]
  );

  const visibleLevelsForMap = useMemo(() => {
    if (selectedArenaFilter) {
      return allLevels
        .filter((l) => l.gameType === selectedArenaFilter)
        .sort((a, b) => a.globalLevelNumber - b.globalLevelNumber);
    }
    return allLevels
      .filter((l) => l.worldNumber === selectedWorldNumber)
      .sort((a, b) => a.levelNumber - b.levelNumber);
  }, [allLevels, selectedArenaFilter, selectedWorldNumber]);

  const CHAPTER_SIZE = selectedArenaFilter ? 20 : 10;
  const totalChaptersForMap = useMemo(() => {
    if (!selectedArenaFilter && worldChapters.length > 0) return worldChapters.length;
    return Math.max(1, Math.ceil(visibleLevelsForMap.length / CHAPTER_SIZE));
  }, [selectedArenaFilter, worldChapters, visibleLevelsForMap.length, CHAPTER_SIZE]);

  const safeChapterPage = Math.min(selectedChapterPage, totalChaptersForMap - 1);
  const activeChapterMeta =
    !selectedArenaFilter && worldChapters.length > 0
      ? worldChapters[safeChapterPage] || worldChapters[0]
      : null;

  const paginatedLevelsForMap = useMemo(() => {
    if (activeChapterMeta) {
      const byChapter = visibleLevelsForMap.filter(
        (l) => l.chapterNumber === activeChapterMeta.chapterNumber
      );
      if (byChapter.length > 0) return byChapter;
    }
    const startIdx = safeChapterPage * CHAPTER_SIZE;
    return visibleLevelsForMap.slice(startIdx, startIdx + CHAPTER_SIZE);
  }, [visibleLevelsForMap, activeChapterMeta, safeChapterPage, CHAPTER_SIZE]);

  const handleSelectHero = (hero: HeroStyleId) => {
    setSelectedHero(hero);
    void updateSelectedHeroPreference(hero);
  };

  const openArenaLevelMap = (gameId: CodingLabGameTypeId) => {
    const entry = CODING_LAB_GAME_REGISTRY.find((g) => g.id === gameId);
    setSelectedArenaFilter(gameId);
    setSelectedChapterPage(0);
    if (entry && entry.primaryWorldNumbers.length > 0) {
      setSelectedWorldNumber(entry.primaryWorldNumbers[0]);
    }
    setViewMode('map');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openWorldLevelMap = (worldNumber: number) => {
    setSelectedArenaFilter(null);
    setSelectedWorldNumber(worldNumber);
    setSelectedChapterPage(0);
    setViewMode('map');
    window.scrollTo({ top: 0, behavior: 'smooth' });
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
      execution,
      heroStyle,
    }: {
      workspaceJson: Record<string, unknown>;
      compiledAst: any;
      execution: { stars: number; totalBlocks: number; stepsExecuted: number; passed: boolean };
      heroStyle: HeroStyleId;
    }) => {
      if (!activeLevel) return { xpAwarded: 0 };
      const levelSnapshot = activeLevel;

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

          return {
            ...prev,
            progress: safeProgress,
            completedMap: {
              ...prevCompletedMap,
              [levelSnapshot.id]: {
                levelId: levelSnapshot.id,
                worldNumber: levelSnapshot.worldNumber,
                levelNumber: levelSnapshot.levelNumber,
                completed: true,
                bestStars: Math.max(
                  Number(prevRec?.bestStars || 0),
                  Number(serverStars ?? execution.stars ?? 1)
                ),
                bestBlocks: Number(serverBlocks ?? execution.totalBlocks ?? 0),
                bestSteps: Number(serverSteps ?? execution.stepsExecuted ?? 0),
                attempts: Number(prevRec?.attempts || 0) + 1,
                lastRunId: serverRunId || prevRec?.lastRunId || 'verified-session',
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
          heroStyle,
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
        // Never crash the page when completing a level! Update local session progress cleanly
        // and surface a gentle non-blocking sync notice in the victory dialog.
        const alreadyDone = Boolean(hubData?.completedMap?.[levelSnapshot.id]?.completed);
        const fallbackXp = alreadyDone ? 0 : Number(levelSnapshot.xpReward || 50);
        applyLocalCompletion(null, undefined, execution.stars, execution.totalBlocks, execution.stepsExecuted, fallbackXp);
        console.warn('Coding Lab server verification notice:', err);
        return { xpAwarded: fallbackXp };
      }
    },
    [activeLevel, hubData?.completedMap]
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
    onPortal: () => navigate(isGuestTrial ? '/portal' : portalBackPath),
    portalLabel: isGuestTrial ? 'Sign In to Portal' : 'Open Portal',
    onStudio:
      isStaffOrAdmin && hasCodingStudioAccess ? () => navigate(studioPath) : undefined,
  };

  if (!CODING_LAB_CONFIG.enabled) {
    return (
      <div
        className={`min-h-screen flex items-center justify-center p-6 ${
          isDark ? 'bg-[#070D19] text-slate-100' : 'bg-[#EEF7FF] text-slate-800'
        }`}
      >
        <div
          className={`max-w-md text-center space-y-4 rounded-3xl border shadow-sm p-8 ${
            isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-sky-100'
          }`}
        >
          <Code2 className="w-10 h-10 text-sky-500 mx-auto" />
          <h1 className={`text-xl font-bold ${isDark ? 'text-white' : 'text-slate-900'}`}>
            Coding Lab Unavailable
          </h1>
          <p className={`text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
            Coding Lab is currently turned off in platform settings.
          </p>
          <button
            type="button"
            onClick={() => navigate('/portal')}
            className="px-5 py-2.5 rounded-full bg-sky-600 hover:bg-sky-500 text-white text-sm font-bold cursor-pointer"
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
          isDark ? 'bg-[#070D19] text-slate-200' : 'bg-[#EEF7FF] text-slate-700'
        }`}
      >
        <Loader2 className="w-8 h-8 animate-spin text-sky-500" />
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
          isDark ? 'bg-[#070D19] text-slate-100' : 'bg-[#EEF7FF] text-slate-800'
        }`}
      >
        <div
          className={`max-w-md text-center space-y-4 rounded-2xl border shadow-sm p-8 ${
            isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-sky-100'
          }`}
        >
          <ShieldCheck className="w-10 h-10 text-amber-500 mx-auto" />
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
          isDark ? 'bg-[#070D19] text-slate-100' : 'bg-[#EEF7FF] text-slate-800'
        }`}
      >
        <div
          className={`max-w-md text-center space-y-4 rounded-2xl border shadow-sm p-8 ${
            isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-sky-100'
          }`}
        >
          <Lock className="w-10 h-10 text-rose-500 mx-auto" />
          <h1 className={`text-xl font-bold ${isDark ? 'text-white' : 'text-slate-900'}`}>
            Coding Lab Access Restricted
          </h1>
          <p className={`text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
            {accessDeniedMessage}
          </p>
          <button
            type="button"
            onClick={() => navigate(roleBackPath)}
            className="px-5 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-sm font-bold cursor-pointer"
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
    return (
      <>
        <SEO
          title={`${activeLevel.title} | Jaystarbliss Coding Lab`}
          description="Play, think, build, and code in Jaystarbliss Studios 3D Coding Lab."
        />
        <CodingLabGamePlayer
          level={activeLevel}
          mode={activeAssignmentId ? 'assignment' : 'playground'}
          initialHero={selectedHero}
          onHeroChange={handleSelectHero}
          accountOwner={accountOwnerInfo}
          backLabel={activeAssignmentId ? 'Exit Assignment' : 'Level Map'}
          onBack={() => {
            setActiveLevel(null);
            setActiveAssignmentId(null);
            setActivePath(null);
            if (searchParams.toString()) setSearchParams({});
          }}
          nextLevelLabel={
            isGuestTrial && nextLvl && nextLvl.globalLevelNumber > GUEST_TRIAL_LEVEL_LIMIT
              ? `Sign In for All ${capacitySummary.publishedPlayableCount.toLocaleString()} Levels`
              : nextLvl
                ? `Next: ${nextLvl.title}`
                : 'Back to Levels'
          }
          onNextLevel={() => {
            if (nextLvl) {
              if (isGuestTrial && nextLvl.globalLevelNumber > GUEST_TRIAL_LEVEL_LIMIT) {
                setActiveLevel(null);
                setShowGuestGateModal(true);
                return;
              }
              setSelectedWorldNumber(nextLvl.worldNumber);
              setActiveLevel(nextLvl);
            } else {
              setActiveLevel(null);
            }
          }}
          onVerifyPlaygroundRun={handleVerifyPlaygroundRun}
          onSubmitOfficialWork={
            activeAssignmentId
              ? async ({ workspaceJson, compiledAst, heroStyle }) => {
                  await submitAssignmentGameEvidence({
                    assignmentId: activeAssignmentId,
                    challengeId: activeLevel.id,
                    workspaceJson,
                    compiledAst,
                    heroStyle,
                  });
                  setActiveLevel(null);
                  setActiveAssignmentId(null);
                  navigate('/portal/student/assignments');
                }
              : undefined
          }
        />
      </>
    );
  }

  const currentWorldMeta =
    CODING_LAB_WORLDS.find((w) => w.worldNumber === selectedWorldNumber) || CODING_LAB_WORLDS[0];
  const activeArenaMeta = selectedArenaFilter
    ? CODING_LAB_GAME_REGISTRY.find((g) => g.id === selectedArenaFilter) || null
    : null;
  const mapAccentHex = activeArenaMeta?.accentHex || currentWorldMeta.accentHex;

  const featuredArenaLevels = allLevels.filter((l) => l.gameType === featuredArena.id);
  const featuredArenaDone = featuredArenaLevels.filter((l) => completedSet.has(l.id)).length;
  const featuredArenaPercent =
    featuredArenaLevels.length > 0
      ? Math.round((featuredArenaDone / featuredArenaLevels.length) * 100)
      : 0;

  const cardSurface = isDark
    ? 'bg-slate-900/95 border-slate-800 text-slate-100'
    : 'bg-white border-sky-100 text-slate-800';
  const subtleText = isDark ? 'text-slate-400' : 'text-slate-500';
  const bodyText = isDark ? 'text-slate-300' : 'text-slate-600';
  const headingText = isDark ? 'text-white' : 'text-slate-900';

  return (
    <div
      className={`relative min-h-[100dvh] overflow-x-hidden pb-16 transition-colors duration-200 ${
        isDark ? 'text-slate-100' : 'text-slate-800'
      }`}
    >
      <SEO
        title="Coding Lab — Play. Think. Build. Code. | Jaystarbliss Studios"
        description="Friendly 3D game-based programming centre for Jaystarbliss Studios learners."
      />

      {/* Animated Cheerful or Night Coding Land Backdrop */}
      <CodingLandBackdrop
        variant={viewMode === 'map' ? 'world' : 'home'}
        accentHex={mapAccentHex}
        isDark={isDark}
      />

      {/* Clean 3-Zone Top Header: Back + Title | Home / Level Map | Play Next + ONE Settings + ONE Account Owner Icon */}
      <header
        className={`sticky top-0 z-40 border-b px-3 sm:px-6 lg:px-8 py-2.5 shadow-xs transition-colors ${
          isDark
            ? 'bg-slate-900/95 border-slate-800 text-slate-100'
            : 'bg-white/95 border-sky-100 text-slate-800'
        }`}
      >
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-2 sm:gap-4">
          {/* Zone 1: Back + Brand Wordmark */}
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => (viewMode === 'map' ? setViewMode('home') : navigate(portalBackPath))}
              className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                isDark
                  ? 'bg-slate-800 hover:bg-slate-700 text-sky-300'
                  : 'bg-sky-50 hover:bg-sky-100 text-sky-700'
              }`}
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden xs:inline sm:inline">
                {viewMode === 'map' ? 'Home' : isGuestTrial ? 'Projects' : 'Portal'}
              </span>
            </button>
            <span
              className={`text-sm sm:text-lg font-extrabold tracking-tight truncate ${headingText}`}
            >
              {isGuestTrial ? 'Coding Game' : 'Coding Lab'}
            </span>
          </div>

          {/* Zone 2: Clean Segmented Home / Level Map Nav */}
          <nav
            className={`flex items-center gap-1 p-1 rounded-full border text-xs font-bold ${
              isDark ? 'bg-slate-800 border-slate-700' : 'bg-sky-50 border-sky-100'
            }`}
          >
            <button
              type="button"
              onClick={() => setViewMode('home')}
              className={`px-3 sm:px-4 py-1.5 rounded-full transition-colors cursor-pointer whitespace-nowrap ${
                viewMode === 'home'
                  ? 'bg-sky-600 text-white shadow-xs'
                  : isDark
                    ? 'text-slate-300 hover:text-white'
                    : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Home
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedArenaFilter(null);
                setViewMode('map');
              }}
              className={`px-3 sm:px-4 py-1.5 rounded-full transition-colors cursor-pointer whitespace-nowrap ${
                viewMode === 'map'
                  ? 'bg-sky-600 text-white shadow-xs'
                  : isDark
                    ? 'text-slate-300 hover:text-white'
                    : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Level Map
            </button>
          </nav>

          {/* Zone 3: Play Next + ONE Settings Button + ONE Account Owner Profile Button */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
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
              className="inline-flex items-center gap-1.5 px-3 sm:px-4 py-2 rounded-full bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-extrabold shadow-xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span className="hidden sm:inline">Play Next</span>
            </button>

            {/* ONE Consolidated Hub Settings Button */}
            <div ref={hubSettingsRef} className="relative z-50">
              <button
                type="button"
                onClick={() => {
                  setHubOwnerOpen(false);
                  setHubSettingsOpen((o) => !o);
                }}
                aria-label="Coding Lab settings"
                aria-expanded={hubSettingsOpen}
                title="Settings (Bright/Dark Theme & 3D Buddy)"
                className={`w-9 h-9 rounded-full border flex items-center justify-center transition-colors cursor-pointer ${
                  hubSettingsOpen
                    ? 'bg-sky-600 border-sky-600 text-white'
                    : isDark
                      ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                      : 'bg-sky-50 hover:bg-sky-100 border-sky-200 text-sky-700'
                }`}
              >
                <Settings className="w-4 h-4" />
              </button>

              {hubSettingsOpen && (
                <div
                  className={`absolute right-0 mt-2 w-72 max-w-[calc(100vw-1rem)] rounded-2xl border shadow-2xl p-3 z-50 space-y-3 ${
                    isDark
                      ? 'bg-slate-900 border-slate-700 text-slate-100'
                      : 'bg-white border-sky-100 text-slate-800'
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className={`text-[11px] font-extrabold uppercase tracking-wider ${subtleText}`}>
                      Theme Mode
                    </div>
                    <div
                      className={`grid grid-cols-2 gap-1 p-1 rounded-xl ${
                        isDark ? 'bg-slate-800' : 'bg-sky-50'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setTheme('light')}
                        className={`flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-extrabold transition-colors cursor-pointer ${
                          !isDark
                            ? 'bg-white text-sky-700 shadow-xs'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        <Sun className="w-3.5 h-3.5 text-amber-500" />
                        <span>Bright</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setTheme('dark')}
                        className={`flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-extrabold transition-colors cursor-pointer ${
                          isDark
                            ? 'bg-slate-700 text-sky-300 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <Moon className="w-3.5 h-3.5 text-sky-400" />
                        <span>Dark</span>
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className={`text-[11px] font-extrabold uppercase tracking-wider ${subtleText}`}>
                      3D Coding Buddy
                    </div>
                    <div className="space-y-1">
                      {HERO_OPTIONS.map((hero) => {
                        const active = selectedHero === hero.id;
                        return (
                          <button
                            key={hero.id}
                            type="button"
                            onClick={() => handleSelectHero(hero.id)}
                            className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border text-left transition-colors cursor-pointer ${
                              active
                                ? isDark
                                  ? 'bg-sky-950/70 border-sky-600 text-sky-100'
                                  : 'bg-sky-50 border-sky-200 text-sky-900'
                                : isDark
                                  ? 'border-transparent hover:bg-slate-800 text-slate-300'
                                  : 'border-transparent hover:bg-slate-50 text-slate-700'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <Bot
                                className={`w-4 h-4 shrink-0 ${
                                  active ? 'text-sky-500' : subtleText
                                }`}
                              />
                              <div className="min-w-0">
                                <div className="text-xs font-extrabold truncate">{hero.label}</div>
                                <div className={`text-[10px] truncate ${subtleText}`}>
                                  {hero.tagline}
                                </div>
                              </div>
                            </div>
                            {active && <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {isStaffOrAdmin && hasCodingStudioAccess && (
                    <button
                      type="button"
                      onClick={() => {
                        setHubSettingsOpen(false);
                        navigate(studioPath);
                      }}
                      className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                        isDark
                          ? 'bg-slate-800 hover:bg-slate-700 text-sky-300'
                          : 'bg-sky-50 hover:bg-sky-100 text-sky-700'
                      }`}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Wrench className="w-3.5 h-3.5" />
                        <span>Enter Coding Studio</span>
                      </span>
                      <ExternalLink className="w-3.5 h-3.5 opacity-70" />
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* ONE Account Owner Profile Button */}
            <div ref={hubOwnerRef} className="relative z-50">
              <button
                type="button"
                onClick={() => {
                  setHubSettingsOpen(false);
                  setHubOwnerOpen((o) => !o);
                }}
                aria-label="Account owner profile"
                aria-expanded={hubOwnerOpen}
                title={`Account: ${accountOwnerInfo.name}`}
                className={`w-9 h-9 rounded-full border text-xs font-black flex items-center justify-center transition-colors cursor-pointer ${
                  hubOwnerOpen
                    ? 'bg-sky-600 border-sky-600 text-white'
                    : isDark
                      ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-sky-300'
                      : 'bg-sky-100 hover:bg-sky-200 border-sky-200 text-sky-800'
                }`}
              >
                {userProfile?.name ? getInitials(userProfile.name) : <User className="w-4 h-4" />}
              </button>

              {hubOwnerOpen && (
                <div
                  className={`absolute right-0 mt-2 w-64 max-w-[calc(100vw-1rem)] rounded-2xl border shadow-2xl p-3.5 z-50 space-y-3 ${
                    isDark
                      ? 'bg-slate-900 border-slate-700 text-slate-100'
                      : 'bg-white border-sky-100 text-slate-800'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <div
                      className={`w-10 h-10 rounded-full flex items-center justify-center text-sm font-black shrink-0 ${
                        isDark ? 'bg-sky-900 text-sky-200' : 'bg-sky-600 text-white'
                      }`}
                    >
                      {getInitials(accountOwnerInfo.name)}
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-extrabold truncate">{accountOwnerInfo.name}</div>
                      <div className={`text-[11px] font-semibold truncate ${subtleText}`}>
                        {accountOwnerInfo.roleLabel}
                      </div>
                    </div>
                  </div>

                  <div
                    className={`grid grid-cols-3 gap-1.5 rounded-xl p-2 text-center border ${
                      isDark
                        ? 'bg-slate-800/80 border-slate-700'
                        : 'bg-sky-50/80 border-sky-100'
                    }`}
                  >
                    <div>
                      <div className="text-xs font-black tabular-nums">{accountOwnerInfo.xp}</div>
                      <div className={`text-[10px] font-semibold ${subtleText}`}>XP</div>
                    </div>
                    <div>
                      <div className="text-xs font-black tabular-nums text-amber-500">
                        {accountOwnerInfo.stars}
                      </div>
                      <div className={`text-[10px] font-semibold ${subtleText}`}>Stars</div>
                    </div>
                    <div>
                      <div className="text-xs font-black tabular-nums text-emerald-500">
                        {accountOwnerInfo.completedCount}
                      </div>
                      <div className={`text-[10px] font-semibold ${subtleText}`}>Cleared</div>
                    </div>
                  </div>

                  <div className="space-y-1.5 pt-1">
                    {accountOwnerInfo.onStudio && (
                      <button
                        type="button"
                        onClick={() => {
                          setHubOwnerOpen(false);
                          accountOwnerInfo.onStudio?.();
                        }}
                        className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                          isDark
                            ? 'bg-slate-800 hover:bg-slate-700 text-sky-300'
                            : 'bg-sky-50 hover:bg-sky-100 text-sky-700'
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <Wrench className="w-3.5 h-3.5" />
                          <span>Enter Coding Studio</span>
                        </span>
                        <ExternalLink className="w-3.5 h-3.5 opacity-70" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setHubOwnerOpen(false);
                        accountOwnerInfo.onPortal();
                      }}
                      className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                        isDark
                          ? 'bg-sky-600 hover:bg-sky-500 text-white'
                          : 'bg-slate-900 hover:bg-slate-800 text-white'
                      }`}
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
      </header>

      {/* =================================================================== */}
      {/* VIEW 1: SIMPLE, CHEERFUL WELCOME HOME                               */}
      {/* =================================================================== */}
      {viewMode === 'home' && (
        <main className="relative z-10 max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 sm:pt-9 space-y-8 sm:space-y-10">
          {/* Personalized Friendly Greeting + Teacher Entry Switcher */}
          <section className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <h1 className={`text-2xl sm:text-4xl font-extrabold tracking-tight ${headingText}`}>
                {isGuestTrial
                  ? 'Welcome to the Jaystarbliss Coding Game!'
                  : `Hello, ${userProfile?.firstName || 'Friend'}.`}
              </h1>
              <p className={`text-sm sm:text-base font-medium ${bodyText}`}>
                {isGuestTrial
                  ? `Play the first ${GUEST_TRIAL_LEVEL_LIMIT} interactive 3D coding levels for free (${Math.min(completedSet.size, GUEST_TRIAL_LEVEL_LIMIT)}/${GUEST_TRIAL_LEVEL_LIMIT} completed). Sign in to unlock all ${capacitySummary.publishedPlayableCount.toLocaleString()} verified playable levels across 10 worlds.`
                  : isStaffOrAdmin
                    ? `You are viewing the live student Coding Lab (${capacitySummary.publishedPlayableCount.toLocaleString()} verified playable levels published across 10 worlds · ${capacitySummary.totalCapacity.toLocaleString()}-level curriculum roadmap).`
                    : `${AGE_BAND_LABELS[userProfile?.ageBand || 'primary_9_11']} · ${capacitySummary.publishedPlayableCount.toLocaleString()} verified 3D missions across 10 progressive coding worlds.`}
              </p>
            </div>

            {isStaffOrAdmin && hasCodingStudioAccess && (
              <div className="shrink-0">
                <button
                  type="button"
                  onClick={() => navigate(studioPath)}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-sky-600 hover:bg-sky-500 text-white text-xs font-extrabold shadow-xs transition-colors cursor-pointer"
                >
                  <Wrench className="w-3.5 h-3.5" />
                  <span>Enter Coding Studio</span>
                </button>
              </div>
            )}
          </section>

          {/* Top Split: One Featured Spotlight Tile + Soft Rounded Progress Panel */}
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            {/* Left: Single Featured Course / Continue Playing Tile */}
            <div className={`lg:col-span-5 rounded-3xl border shadow-sm p-5 flex flex-col justify-between gap-4 ${cardSurface}`}>
              <div className="space-y-4">
                <div className={`overflow-hidden rounded-2xl aspect-4/3 ${isDark ? 'bg-slate-800' : 'bg-sky-50'}`}>
                  <ArenaArtwork
                    src={ARENA_ILLUSTRATIONS[featuredArena.id]}
                    alt={`${featuredArena.title} game world illustration`}
                    accentHex={featuredArena.accentHex}
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="space-y-1.5">
                  <div className={`flex flex-wrap items-center gap-2 text-xs font-bold ${isDark ? 'text-sky-400' : 'text-sky-600'}`}>
                    <span>
                      Up Next · World {nextRecommendedLevel?.worldNumber || 1}
                      {nextRecommendedLevel?.chapterNumber
                        ? `, Ch ${nextRecommendedLevel.chapterNumber}`
                        : ''}
                      , Level {nextRecommendedLevel?.levelNumber || 1}
                    </span>
                    {nextRecommendedLevel && DIFFICULTY_TIER_META[nextRecommendedLevel.difficulty] && (
                      <span
                        className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-extrabold"
                        style={{
                          backgroundColor:
                            DIFFICULTY_TIER_META[nextRecommendedLevel.difficulty].badgeBg,
                          color: DIFFICULTY_TIER_META[nextRecommendedLevel.difficulty].badgeText,
                        }}
                      >
                        {DIFFICULTY_TIER_META[nextRecommendedLevel.difficulty].label}
                      </span>
                    )}
                  </div>
                  <h2 className={`text-xl font-extrabold ${headingText}`}>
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
                <div className={`h-2.5 w-full rounded-full overflow-hidden ${isDark ? 'bg-slate-800' : 'bg-sky-100'}`}>
                  <div
                    className="h-full rounded-full bg-emerald-500 transition-all"
                    style={{ width: `${Math.max(4, featuredArenaPercent)}%` }}
                  />
                </div>
                <div className="flex items-center gap-2.5 pt-1">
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
                    className="flex-1 inline-flex items-center justify-center gap-2 py-3 px-5 rounded-full bg-emerald-500 hover:bg-emerald-600 text-white text-sm font-extrabold shadow-sm transition-colors cursor-pointer"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    <span>Continue Adventure</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openArenaLevelMap(featuredArena.id)}
                    className={`py-3 px-4 rounded-full text-sm font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      isDark
                        ? 'bg-slate-800 hover:bg-slate-700 text-sky-300'
                        : 'bg-sky-50 hover:bg-sky-100 text-sky-700'
                    }`}
                  >
                    Levels
                  </button>
                </div>
              </div>
            </div>

            {/* Right: Soft Rounded Progress Rings + Companion Selector */}
            <div className={`lg:col-span-7 rounded-3xl border shadow-sm p-6 flex flex-col justify-between gap-6 ${cardSurface}`}>
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className={`text-base font-extrabold ${headingText}`}>Your Coding Journey</h2>
                  <span className={`text-xs font-semibold tabular-nums ${subtleText}`}>
                    {progressionState.masteredConcepts.length} concepts mastered ·{' '}
                    {progressionState.completedChapterIds.length}/100 chapters cleared
                  </span>
                </div>
                {(hubData?.progress?.legacyCompletedLevelIds?.length || 0) > 0 && (
                  <div
                    className={`rounded-2xl border px-3.5 py-2.5 text-xs flex items-center justify-between gap-2 ${
                      isDark
                        ? 'bg-slate-800/80 border-slate-700 text-sky-200'
                        : 'bg-sky-50/80 border-sky-100 text-sky-900'
                    }`}
                  >
                    <span>
                      <strong>Legacy History Preserved:</strong>{' '}
                      {hubData?.progress?.legacyCompletedLevelIds?.length} previous v1 completions
                      and all earned XP are safely archived while you explore the upgraded v2
                      chapters.
                    </span>
                  </div>
                )}

                <div className="grid grid-cols-3 gap-4 py-2">
                  <CircularStatRing
                    percent={overallProgressPercent}
                    valueLabel={`${hubData?.progress?.completedCount || 0}/${allLevels.length}`}
                    caption="Levels Cleared"
                    strokeHex="#22C55E"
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
                    strokeHex="#F59E0B"
                    isDark={isDark}
                  />
                  <CircularStatRing
                    percent={Math.round((unlockedWorldSet.size / CODING_LAB_WORLDS.length) * 100)}
                    valueLabel={`${unlockedWorldSet.size}/10`}
                    caption="Worlds Open"
                    strokeHex="#0EA5E9"
                    isDark={isDark}
                  />
                </div>
              </div>

              {/* Companion Switcher */}
              <div className={`pt-4 border-t space-y-3 ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
                <div className="flex items-center justify-between text-xs">
                  <span className={`font-extrabold ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
                    Choose Your 3D Coding Buddy
                  </span>
                  <span className={subtleText}>Appears inside every 3D world</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {HERO_OPTIONS.map((hero) => {
                    const active = selectedHero === hero.id;
                    return (
                      <button
                        key={hero.id}
                        type="button"
                        onClick={() => handleSelectHero(hero.id)}
                        className={`flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-2xl border text-left transition-all cursor-pointer ${
                          active
                            ? isDark
                              ? 'bg-sky-950/70 border-sky-500 ring-2 ring-sky-400/40'
                              : `${hero.tintBg} ring-2 ring-sky-400/50`
                            : isDark
                              ? 'bg-slate-800/70 border-slate-700 hover:bg-slate-800'
                              : 'bg-slate-50/70 border-slate-200/80 hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <Bot
                            className={`w-4 h-4 shrink-0 ${
                              active ? 'text-sky-500' : isDark ? 'text-slate-400' : 'text-slate-400'
                            }`}
                          />
                          <div className="min-w-0">
                            <div className={`text-xs font-extrabold truncate ${headingText}`}>
                              {hero.label}
                            </div>
                            <div className={`text-[11px] truncate ${subtleText}`}>
                              {hero.tagline}
                            </div>
                          </div>
                        </div>
                        {active && (
                          <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </section>

          {/* Assigned Missions & Learning Paths */}
          {((hubData?.assignedTasks.length || 0) > 0 ||
            (hubData?.learningPaths.length || 0) > 0) && (
            <section className="space-y-3">
              <div className="flex items-center gap-2">
                <ClipboardList className="w-5 h-5 text-amber-500" />
                <h2 className={`text-lg font-extrabold ${headingText}`}>
                  Your Assigned Missions &amp; Paths
                </h2>
              </div>

              <div className={`rounded-3xl border shadow-sm divide-y overflow-hidden ${cardSurface} ${isDark ? 'divide-slate-800' : 'divide-slate-100'}`}>
                {hubData?.assignedTasks.map((task) => (
                  <div
                    key={task.id}
                    className={`flex flex-col sm:flex-row sm:items-center justify-between gap-4 px-5 py-4 transition-colors ${
                      isDark ? 'hover:bg-slate-800/70' : 'hover:bg-amber-50/40'
                    }`}
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="text-xs font-bold text-amber-500">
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
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-full bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold transition-colors cursor-pointer shrink-0"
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
                      className={`flex flex-col sm:flex-row sm:items-center justify-between gap-4 px-5 py-4 transition-colors ${
                        isDark ? 'hover:bg-slate-800/70' : 'hover:bg-sky-50/40'
                      }`}
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className={`text-xs font-bold tabular-nums ${isDark ? 'text-sky-400' : 'text-sky-600'}`}>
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
                        className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-full bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold transition-colors cursor-pointer shrink-0"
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

          {/* Game Arenas — Clean Illustrated List */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className={`text-lg sm:text-xl font-extrabold ${headingText}`}>
                Coding Game Arenas
              </h2>
              <span className={`text-xs font-semibold ${subtleText}`}>
                Pick an arena to open its numbered level map
              </span>
            </div>

            <div className={`rounded-3xl border shadow-sm divide-y overflow-hidden ${cardSurface} ${isDark ? 'divide-slate-800' : 'divide-slate-100'}`}>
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
                    className={`group flex flex-col sm:flex-row sm:items-center gap-4 sm:gap-5 p-4 sm:p-5 transition-colors cursor-pointer ${
                      isDark ? 'hover:bg-slate-800/75' : 'hover:bg-sky-50/55'
                    }`}
                  >
                    <div className={`w-full sm:w-40 h-36 sm:h-28 rounded-2xl overflow-hidden shrink-0 shadow-xs ${isDark ? 'bg-slate-800' : 'bg-sky-50'}`}>
                      <ArenaArtwork
                        src={ARENA_ILLUSTRATIONS[game.id]}
                        alt={`${game.title} illustration`}
                        accentHex={game.accentHex}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                      />
                    </div>

                    <div className="flex-1 min-w-0 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className={`text-base sm:text-lg font-extrabold transition-colors ${headingText} ${isDark ? 'group-hover:text-sky-400' : 'group-hover:text-sky-700'}`}>
                          {game.title}
                        </h3>
                        <span className={`text-xs font-bold tabular-nums ${subtleText}`}>
                          {doneCount}/{arenaLevels.length} Levels Cleared
                        </span>
                      </div>
                      <p className={`text-sm leading-snug ${bodyText}`}>{game.tagline}</p>
                      <div className={`text-xs ${subtleText}`}>
                        Skills: {game.conceptsSummary}
                      </div>
                      <div className={`h-2 w-full max-w-md rounded-full overflow-hidden ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`}>
                        <div
                          className="h-full rounded-full transition-all"
                          style={{
                            width: `${Math.max(doneCount > 0 ? 6 : 0, pct)}%`,
                            backgroundColor: game.accentHex,
                          }}
                        />
                      </div>
                    </div>

                    <div className="flex sm:flex-col items-center justify-end shrink-0">
                      <span
                        className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-bold transition-colors whitespace-nowrap ${
                          isDark
                            ? 'bg-slate-800 group-hover:bg-sky-600 text-sky-300 group-hover:text-white'
                            : 'bg-sky-50 group-hover:bg-sky-600 text-sky-700 group-hover:text-white'
                        }`}
                      >
                        <span>Open Levels</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* 10 Coding Worlds */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className={`text-lg sm:text-xl font-extrabold ${headingText}`}>
                All 10 Coding Worlds
              </h2>
              <span className={`text-xs font-semibold tabular-nums ${subtleText}`}>
                {capacitySummary.publishedPlayableCount.toLocaleString()} verified playable levels
                (100 per world) · {capacitySummary.totalCapacity.toLocaleString()}-level roadmap
              </span>
            </div>

            <div className={`rounded-3xl border shadow-sm divide-y overflow-hidden ${cardSurface} ${isDark ? 'divide-slate-800' : 'divide-slate-100'}`}>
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
                    className={`group flex flex-col sm:flex-row sm:items-center gap-4 px-4 sm:px-5 py-3.5 transition-colors cursor-pointer ${
                      unlocked
                        ? isDark
                          ? 'hover:bg-slate-800/75'
                          : 'hover:bg-emerald-50/40'
                        : isDark
                          ? 'bg-slate-900/50 hover:bg-slate-800/50'
                          : 'bg-slate-50/45 hover:bg-slate-50'
                    }`}
                  >
                    <div className={`relative w-24 h-16 rounded-2xl overflow-hidden shrink-0 ${isDark ? 'bg-slate-800' : 'bg-sky-50'}`}>
                      <ArenaArtwork
                        src={WORLD_ILLUSTRATIONS[w.worldNumber] || arenaMazeImg}
                        alt={`World ${w.worldNumber}: ${w.name}`}
                        accentHex={w.accentHex}
                        className={`w-full h-full object-cover ${
                          unlocked ? '' : 'grayscale opacity-70'
                        }`}
                      />
                      {!unlocked && (
                        <div className="absolute inset-0 bg-slate-900/45 flex items-center justify-center">
                          <Lock className="w-4 h-4 text-white" />
                        </div>
                      )}
                    </div>

                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
                        <span style={{ color: w.accentHex }}>World {w.worldNumber}</span>
                        <span className={isDark ? 'text-slate-600' : 'text-slate-300'}>·</span>
                        <span className={subtleText}>{w.subtitle}</span>
                      </div>
                      <div className={`text-sm sm:text-base font-extrabold truncate ${headingText}`}>
                        {w.name}
                      </div>
                      <div className="flex flex-wrap items-center gap-3">
                        <div className={`h-1.5 w-32 rounded-full overflow-hidden ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`}>
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${Math.max(worldDone > 0 ? 8 : 0, worldPct)}%`,
                              backgroundColor: w.accentHex,
                            }}
                          />
                        </div>
                        <span className={`text-xs font-semibold tabular-nums ${subtleText}`}>
                          {worldDone}/{worldLevels.length} verified levels cleared · 10 chapters ·
                          300-slot world roadmap
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-end shrink-0">
                      {unlocked ? (
                        <span
                          className={`inline-flex items-center gap-1 px-3.5 py-1.5 rounded-full text-xs font-bold transition-colors whitespace-nowrap ${
                            isDark
                              ? 'bg-emerald-950/70 group-hover:bg-emerald-600 text-emerald-300 group-hover:text-white'
                              : 'bg-emerald-50 group-hover:bg-emerald-500 text-emerald-700 group-hover:text-white'
                          }`}
                        >
                          <span>Explore</span>
                          <ChevronRight className="w-3.5 h-3.5" />
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-400 whitespace-nowrap">
                          <Lock className="w-3.5 h-3.5" />
                          <span>Locked</span>
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Tutor-Created Custom Challenges */}
          {(hubData?.customChallenges.length || 0) > 0 && (
            <section className="space-y-3">
              <div className="flex items-center gap-2">
                <GraduationCap className="w-5 h-5 text-sky-500" />
                <h2 className={`text-lg font-extrabold ${headingText}`}>Tutor Challenges</h2>
              </div>
              <div className={`rounded-3xl border shadow-sm divide-y overflow-hidden ${cardSurface} ${isDark ? 'divide-slate-800' : 'divide-slate-100'}`}>
                {hubData?.customChallenges.map((ch) => (
                  <div
                    key={ch.id}
                    className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-4 transition-colors ${
                      isDark ? 'hover:bg-slate-800/75' : 'hover:bg-sky-50/40'
                    }`}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className={`text-xs font-bold ${isDark ? 'text-sky-400' : 'text-sky-600'}`}>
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
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-full bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold cursor-pointer shrink-0"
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
          <footer className={`pt-4 flex flex-wrap items-center justify-between gap-3 text-xs ${subtleText}`}>
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-slate-400" />
              <span>
                Jaystarbliss Coding Lab · Powered by Google Blockly (Apache-2.0) &amp; Three.js (MIT)
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowComplianceModal(true)}
              className={`font-semibold hover:underline cursor-pointer ${
                isDark ? 'text-sky-400' : 'text-sky-700'
              }`}
            >
              Open-Source Licensing &amp; Attributions
            </button>
          </footer>
        </main>
      )}

      {/* =================================================================== */}
      {/* VIEW 2: NUMBERED LEVEL MAP OVER ANIMATED CODING LAND                */}
      {/* =================================================================== */}
      {viewMode === 'map' && (
        <main className="relative z-10 max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 space-y-6">
          <section className={`rounded-3xl border shadow-sm p-4 sm:p-5 ${cardSurface}`}>
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex items-start sm:items-center gap-3.5 sm:gap-4 min-w-0">
                <div className={`w-16 h-14 sm:w-20 sm:h-16 rounded-2xl overflow-hidden shrink-0 shadow-xs ${isDark ? 'bg-slate-800' : 'bg-sky-50'}`}>
                  <ArenaArtwork
                    src={
                      activeArenaMeta
                        ? ARENA_ILLUSTRATIONS[activeArenaMeta.id]
                        : WORLD_ILLUSTRATIONS[currentWorldMeta.worldNumber] || arenaMazeImg
                    }
                    alt={activeArenaMeta ? activeArenaMeta.title : currentWorldMeta.name}
                    accentHex={mapAccentHex}
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="min-w-0 space-y-0.5">
                  <div className="text-xs font-bold" style={{ color: mapAccentHex }}>
                    {activeArenaMeta
                      ? 'Game Arena Level Map'
                      : `World ${currentWorldMeta.worldNumber} · ${currentWorldMeta.subtitle}`}
                  </div>
                  <h1 className={`text-lg sm:text-2xl font-extrabold truncate ${headingText}`}>
                    {activeArenaMeta ? activeArenaMeta.title : currentWorldMeta.name}
                  </h1>
                  <p className={`text-xs sm:text-sm leading-snug ${bodyText}`}>
                    {activeArenaMeta ? activeArenaMeta.tagline : currentWorldMeta.description}
                  </p>
                </div>
              </div>

              {/* Right Column: Progress Readout + Combined World Switcher Dropdown Button */}
              <div className="flex flex-wrap items-center justify-between md:justify-end gap-3 shrink-0">
                <div className={`flex items-center gap-3 text-xs sm:text-sm font-bold tabular-nums ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
                  <span className="inline-flex items-center gap-1">
                    <Star className="w-4 h-4 fill-amber-400 text-amber-400" />
                    {totalStarsEarned} Stars
                  </span>
                  <span className={isDark ? 'text-slate-600' : 'text-slate-300'}>·</span>
                  <span className="inline-flex items-center gap-1">
                    <Trophy className="w-4 h-4 text-sky-500" />
                    {hubData?.progress?.totalXp || 0} XP
                  </span>
                  <span className={isDark ? 'text-slate-600' : 'text-slate-300'}>·</span>
                  <span className="inline-flex items-center gap-1 text-emerald-500">
                    <TrendingUp className="w-4 h-4" />
                    {overallProgressPercent}%
                  </span>
                </div>

                {/* Single Combined World Switcher Button + Illustrated Dropdown List */}
                <div ref={worldDropdownRef} className="relative">
                  <button
                    type="button"
                    onClick={() => setWorldDropdownOpen((o) => !o)}
                    className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-full border text-xs font-extrabold shadow-2xs transition-colors cursor-pointer whitespace-nowrap ${
                      isDark
                        ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-sky-300'
                        : 'bg-sky-50 hover:bg-sky-100 border-sky-200 text-sky-800'
                    }`}
                  >
                    <Compass className={`w-3.5 h-3.5 shrink-0 ${isDark ? 'text-sky-400' : 'text-sky-600'}`} />
                    <span>
                      {selectedArenaFilter
                        ? 'Switch Coding World'
                        : `World ${currentWorldMeta.worldNumber}: ${currentWorldMeta.name}`}
                    </span>
                    <ChevronDown
                      className={`w-3.5 h-3.5 transition-transform ${
                        isDark ? 'text-sky-400' : 'text-sky-600'
                      } ${worldDropdownOpen ? 'rotate-180' : ''}`}
                    />
                  </button>

                  {worldDropdownOpen && (
                    <div
                      className={`absolute right-0 mt-2 w-80 sm:w-96 max-w-[calc(100vw-1.5rem)] max-h-[380px] overflow-y-auto rounded-3xl border shadow-2xl p-2 z-50 divide-y ${
                        isDark
                          ? 'bg-slate-900 border-slate-700 divide-slate-800'
                          : 'bg-white border-sky-100 divide-slate-100'
                      }`}
                    >
                      <div className={`px-3 py-2 flex items-center justify-between text-[11px] font-extrabold ${subtleText}`}>
                        <span>Choose a Coding World</span>
                        <span>{unlockedWorldSet.size}/10 Open</span>
                      </div>
                      {CODING_LAB_WORLDS.map((w) => {
                        const isSelected =
                          !selectedArenaFilter && selectedWorldNumber === w.worldNumber;
                        const unlocked = unlockedWorldSet.has(w.worldNumber);
                        const wLevels = allLevels.filter((l) => l.worldNumber === w.worldNumber);
                        const wDone = wLevels.filter((l) => completedSet.has(l.id)).length;

                        return (
                          <button
                            key={w.id}
                            type="button"
                            onClick={() => {
                              setSelectedArenaFilter(null);
                              setSelectedWorldNumber(w.worldNumber);
                              setSelectedChapterPage(0);
                              setWorldDropdownOpen(false);
                            }}
                            className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 text-left transition-colors cursor-pointer first:rounded-t-2xl last:rounded-b-2xl ${
                              isSelected
                                ? isDark
                                  ? 'bg-sky-950/70 text-sky-100'
                                  : 'bg-sky-50 text-sky-950'
                                : isDark
                                  ? 'hover:bg-slate-800 text-slate-200'
                                  : 'hover:bg-slate-50 text-slate-800'
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <div className={`relative w-11 h-9 rounded-xl overflow-hidden shrink-0 ${isDark ? 'bg-slate-800' : 'bg-sky-50'}`}>
                                <ArenaArtwork
                                  src={WORLD_ILLUSTRATIONS[w.worldNumber] || arenaMazeImg}
                                  alt={w.name}
                                  accentHex={w.accentHex}
                                  className={`w-full h-full object-cover ${
                                    unlocked ? '' : 'grayscale opacity-70'
                                  }`}
                                />
                              </div>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 text-[11px] font-extrabold">
                                  <span style={{ color: w.accentHex }}>World {w.worldNumber}</span>
                                  {!unlocked && <Lock className="w-3 h-3 text-slate-400" />}
                                </div>
                                <div className={`text-xs font-extrabold truncate ${headingText}`}>
                                  {w.name}
                                </div>
                                <div className={`text-[10px] truncate ${subtleText}`}>
                                  {w.subtitle}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <span className={`text-[11px] font-bold tabular-nums ${subtleText}`}>
                                {wDone}/{wLevels.length}
                              </span>
                              {isSelected && (
                                <Check className="w-4 h-4 text-emerald-500 shrink-0" />
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </section>

          {/* Locked World Notice */}
          {!selectedArenaFilter && !unlockedWorldSet.has(currentWorldMeta.worldNumber) ? (
            <section className={`rounded-3xl border shadow-sm p-8 text-center max-w-lg mx-auto space-y-3 ${cardSurface}`}>
              <div className={`w-14 h-14 rounded-2xl flex items-center justify-center mx-auto ${isDark ? 'bg-amber-950/60 text-amber-400' : 'bg-amber-50 text-amber-500'}`}>
                <Lock className="w-7 h-7" />
              </div>
              <h2 className={`text-lg font-extrabold ${headingText}`}>
                Unlock {currentWorldMeta.name}
              </h2>
              <p className={`text-sm leading-relaxed ${bodyText}`}>
                Complete at least{' '}
                <strong className={headingText}>
                  {currentWorldMeta.requiredMasteredFromPrevWorld}
                </strong>{' '}
                mastery levels in World {currentWorldMeta.worldNumber - 1} to open these challenges!
              </p>
              <button
                type="button"
                onClick={() => setSelectedWorldNumber(Math.max(1, currentWorldMeta.worldNumber - 1))}
                className="px-5 py-2.5 rounded-full bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold cursor-pointer"
              >
                Go to World {Math.max(1, currentWorldMeta.worldNumber - 1)}
              </button>
            </section>
          ) : (
            <section className="space-y-5">
              {/* World -> Chapter Progression Selector */}
              {!selectedArenaFilter && worldChapters.length > 0 && (
                <div className={`rounded-3xl border shadow-xs p-4 sm:p-5 space-y-4 ${cardSurface}`}>
                  <div className="grid grid-cols-2 sm:grid-cols-5 lg:grid-cols-10 gap-1.5">
                    {worldChapters.map((ch, idx) => {
                      const chLevels = visibleLevelsForMap.filter(
                        (l) => l.chapterNumber === ch.chapterNumber
                      );
                      const chDone = chLevels.filter((l) => completedSet.has(l.id)).length;
                      const isActive = idx === safeChapterPage;
                      const isComplete = chLevels.length > 0 && chDone >= chLevels.length;
                      return (
                        <button
                          key={ch.id}
                          type="button"
                          onClick={() => setSelectedChapterPage(idx)}
                          className={`px-2.5 py-2 rounded-2xl border text-left transition-all cursor-pointer ${
                            isActive
                              ? 'bg-sky-600 border-sky-600 text-white shadow-xs'
                              : isComplete
                                ? isDark
                                  ? 'bg-emerald-950/60 border-emerald-800 text-emerald-300 hover:bg-emerald-950'
                                  : 'bg-emerald-50 border-emerald-200 text-emerald-900 hover:bg-emerald-100'
                                : isDark
                                  ? 'bg-slate-800/80 border-slate-700 text-slate-300 hover:bg-slate-800'
                                  : 'bg-sky-50/50 border-sky-100 text-slate-700 hover:bg-sky-50'
                          }`}
                        >
                          <div className="flex items-center justify-between text-[11px] font-extrabold">
                            <span>Ch {ch.chapterNumber}</span>
                            {isComplete && (
                              <Check
                                className={`w-3 h-3 ${isActive ? 'text-white' : 'text-emerald-500'}`}
                              />
                            )}
                          </div>
                          <div
                            className={`text-[10px] font-bold tabular-nums mt-0.5 ${
                              isActive ? 'text-sky-100' : subtleText
                            }`}
                          >
                            {chDone}/{chLevels.length || 10}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {activeChapterMeta && (
                    <div className={`flex flex-col md:flex-row md:items-center justify-between gap-3 pt-2 border-t ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs font-extrabold">
                          <span style={{ color: mapAccentHex }}>
                            Chapter {activeChapterMeta.chapterNumber} of {worldChapters.length}
                          </span>
                          <span className={isDark ? 'text-slate-600' : 'text-slate-300'}>·</span>
                          <span className={headingText}>{activeChapterMeta.title}</span>
                          <span className={`font-semibold tabular-nums ${subtleText}`}>
                            (Levels {activeChapterMeta.slotStart}–{activeChapterMeta.slotEnd})
                          </span>
                        </div>
                        <p className={`text-xs leading-relaxed ${bodyText}`}>
                          {activeChapterMeta.learningObjective}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={safeChapterPage <= 0}
                          onClick={() => setSelectedChapterPage((p) => Math.max(0, p - 1))}
                          className={`px-3 py-1.5 rounded-full disabled:opacity-40 text-xs font-extrabold cursor-pointer disabled:cursor-not-allowed ${
                            isDark
                              ? 'bg-slate-800 hover:bg-slate-700 text-sky-300'
                              : 'bg-sky-50 hover:bg-sky-100 text-sky-700'
                          }`}
                        >
                          Prev Ch
                        </button>
                        <button
                          type="button"
                          disabled={safeChapterPage >= totalChaptersForMap - 1}
                          onClick={() =>
                            setSelectedChapterPage((p) => Math.min(totalChaptersForMap - 1, p + 1))
                          }
                          className={`px-3 py-1.5 rounded-full disabled:opacity-40 text-xs font-extrabold cursor-pointer disabled:cursor-not-allowed ${
                            isDark
                              ? 'bg-slate-800 hover:bg-slate-700 text-sky-300'
                              : 'bg-sky-50 hover:bg-sky-100 text-sky-700'
                          }`}
                        >
                          Next Ch
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Compact Page Selector for Arena-Filtered Level Map */}
              {selectedArenaFilter && totalChaptersForMap > 1 && (
                <div className={`rounded-3xl border shadow-xs px-4 py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-4 ${cardSurface}`}>
                  <div className="flex flex-wrap items-center gap-3">
                    <span className={`text-xs font-extrabold whitespace-nowrap ${headingText}`}>
                      Page {safeChapterPage + 1} of {totalChaptersForMap}
                    </span>
                    <div className="relative">
                      <select
                        aria-label="Select level range"
                        value={safeChapterPage}
                        onChange={(e) => setSelectedChapterPage(Number(e.target.value))}
                        className={`appearance-none rounded-full border pl-3.5 pr-8 py-1.5 text-xs font-extrabold cursor-pointer focus:outline-hidden focus:ring-2 focus:ring-sky-400 ${
                          isDark
                            ? 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-sky-300'
                            : 'bg-sky-50 hover:bg-sky-100 border-sky-200 text-sky-800'
                        }`}
                      >
                        {Array.from({ length: totalChaptersForMap }, (_, chIdx) => {
                          const startL = chIdx * CHAPTER_SIZE + 1;
                          const endL = Math.min(
                            (chIdx + 1) * CHAPTER_SIZE,
                            visibleLevelsForMap.length
                          );
                          return (
                            <option key={chIdx} value={chIdx}>
                              Levels {startL}–{endL}
                            </option>
                          );
                        })}
                      </select>
                      <ChevronDown className={`w-3.5 h-3.5 pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 ${isDark ? 'text-sky-400' : 'text-sky-700'}`} />
                    </div>
                    <span className={`text-[11px] font-semibold ${subtleText}`}>
                      {visibleLevelsForMap.length} Verified Playable Levels
                    </span>
                  </div>

                  <div className="flex items-center gap-2.5 flex-1 max-w-md">
                    <button
                      type="button"
                      disabled={safeChapterPage <= 0}
                      onClick={() => setSelectedChapterPage((p) => Math.max(0, p - 1))}
                      className={`px-2.5 py-1 rounded-full disabled:opacity-40 text-xs font-extrabold transition-colors cursor-pointer disabled:cursor-not-allowed shrink-0 ${
                        isDark
                          ? 'bg-slate-800 hover:bg-slate-700 text-sky-300'
                          : 'bg-sky-50 hover:bg-sky-100 text-sky-700'
                      }`}
                    >
                      Prev
                    </button>
                    <input
                      type="range"
                      aria-label="Slide across level pages"
                      min={0}
                      max={totalChaptersForMap - 1}
                      step={1}
                      value={safeChapterPage}
                      onChange={(e) => setSelectedChapterPage(Number(e.target.value))}
                      className={`w-full h-2 rounded-lg appearance-none accent-sky-600 cursor-pointer ${
                        isDark ? 'bg-slate-800' : 'bg-sky-100'
                      }`}
                    />
                    <button
                      type="button"
                      disabled={safeChapterPage >= totalChaptersForMap - 1}
                      onClick={() =>
                        setSelectedChapterPage((p) => Math.min(totalChaptersForMap - 1, p + 1))
                      }
                      className={`px-2.5 py-1 rounded-full disabled:opacity-40 text-xs font-extrabold transition-colors cursor-pointer disabled:cursor-not-allowed shrink-0 ${
                        isDark
                          ? 'bg-slate-800 hover:bg-slate-700 text-sky-300'
                          : 'bg-sky-50 hover:bg-sky-100 text-sky-700'
                      }`}
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
                {paginatedLevelsForMap.map((lvl) => {
                  const mapIndex = visibleLevelsForMap.findIndex((item) => item.id === lvl.id);
                  const prevInMap = mapIndex > 0 ? visibleLevelsForMap[mapIndex - 1] : null;
                  const rec = hubData?.completedMap?.[lvl.id];
                  const isDone = Boolean(rec?.completed || completedSet.has(lvl.id));
                  const isGuestBeyondTrial =
                    isGuestTrial && lvl.globalLevelNumber > GUEST_TRIAL_LEVEL_LIMIT;
                  const isSequentialUnlocked =
                    isDone ||
                    sequentiallyUnlockedLevelIds.has(lvl.id) ||
                    (mapIndex === 0 && unlockedWorldSet.has(lvl.worldNumber)) ||
                    Boolean(prevInMap && completedSet.has(prevInMap.id));
                  const isUnlocked = !isGuestBeyondTrial && isSequentialUnlocked;
                  const bestStars = Number(rec?.bestStars || 0);
                  const worldMeta =
                    CODING_LAB_WORLDS.find((w) => w.worldNumber === lvl.worldNumber) ||
                    currentWorldMeta;
                  const tierMeta = DIFFICULTY_TIER_META[lvl.difficulty];

                  return (
                    <button
                      key={lvl.id}
                      type="button"
                      disabled={!isUnlocked && !isGuestBeyondTrial}
                      onClick={() => {
                        if (isGuestBeyondTrial) {
                          setShowGuestGateModal(true);
                          return;
                        }
                        if (!isUnlocked) return;
                        setActiveAssignmentId(null);
                        setActivePath(null);
                        setActiveLevel(lvl);
                      }}
                      className={`group relative rounded-2xl border overflow-hidden text-left transition-all flex flex-col justify-between min-h-[188px] ${
                        isUnlocked
                          ? isDark
                            ? 'bg-slate-900/95 border-slate-800 shadow-sm hover:shadow-md hover:-translate-y-1 hover:border-sky-700 cursor-pointer'
                            : 'bg-white border-sky-100 shadow-sm hover:shadow-md hover:-translate-y-1 cursor-pointer'
                          : isGuestBeyondTrial
                            ? isDark
                              ? 'bg-slate-900/80 border-slate-700 hover:border-sky-500 cursor-pointer'
                              : 'border-sky-200/80 bg-white/85 hover:border-sky-400 cursor-pointer'
                            : isDark
                              ? 'border-slate-800 bg-slate-900/55 opacity-65 cursor-not-allowed'
                              : 'border-slate-200/80 bg-white/75 opacity-75 cursor-not-allowed'
                      }`}
                    >
                      <div
                        className="h-1.5 w-full"
                        style={{
                          backgroundColor: isUnlocked
                            ? worldMeta.accentHex
                            : isDark
                              ? '#334155'
                              : '#CBD5E1',
                        }}
                      />

                      <div className="flex items-center justify-between gap-1 px-3 pt-2.5">
                        <span className={`text-lg font-black tabular-nums leading-none ${headingText}`}>
                          {selectedArenaFilter ? lvl.globalLevelNumber : lvl.levelNumber}
                        </span>
                        <div className="flex items-center gap-1">
                          {tierMeta && (
                            <span
                              className="px-1.5 py-0.5 rounded-md text-[10px] font-extrabold leading-none"
                              style={{
                                backgroundColor: tierMeta.badgeBg,
                                color: tierMeta.badgeText,
                              }}
                              title={`Complexity Score: ${lvl.complexityScore ?? '-'}/100`}
                            >
                              {tierMeta.label}
                            </span>
                          )}
                          {!isUnlocked && <Lock className="w-3.5 h-3.5 text-slate-400" />}
                        </div>
                      </div>

                      <div className="flex flex-col items-center justify-center px-3 py-1.5 gap-1.5">
                        <div
                          className="w-11 h-11 rounded-2xl flex items-center justify-center transition-transform group-hover:scale-105"
                          style={{
                            backgroundColor: isUnlocked
                              ? `${worldMeta.accentHex}22`
                              : isDark
                                ? '#1E293B'
                                : '#F1F5F9',
                            color: isUnlocked ? worldMeta.accentHex : '#94A3B8',
                          }}
                        >
                          {renderMissionTypeIcon(lvl, 'w-5 h-5')}
                        </div>

                        {isDone ? (
                          <div className="flex items-center justify-center gap-1 -mt-0.5">
                            <div className="flex items-center gap-0.5">
                              {[1, 2, 3].map((n) => (
                                <Star
                                  key={n}
                                  className={`w-3.5 h-3.5 ${
                                    n <= bestStars
                                      ? 'text-amber-400 fill-amber-400 drop-shadow-xs'
                                      : isDark
                                        ? 'text-slate-700 fill-slate-800'
                                        : 'text-slate-200 fill-slate-100'
                                  }`}
                                />
                              ))}
                            </div>
                            <span
                              className="ml-0.5 w-4.5 h-4.5 rounded-full bg-emerald-500 text-white inline-flex items-center justify-center shadow-xs"
                              title={rec?.mastered ? 'Mastered' : 'Completed'}
                            >
                              <Check className="w-2.5 h-2.5 stroke-[3]" />
                            </span>
                          </div>
                        ) : (
                          <div className="flex items-center gap-0.5 h-4">
                            {[1, 2, 3].map((n) => (
                              <Star
                                key={n}
                                className={`w-3.5 h-3.5 ${isDark ? 'text-slate-700' : 'text-slate-200'}`}
                              />
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="px-3 pb-3 pt-0.5 text-center space-y-0.5">
                        <div className={`text-xs font-bold truncate ${headingText}`}>{lvl.title}</div>
                        <div className={`text-[10px] font-semibold truncate ${subtleText}`}>
                          {lvl.masteryRequired ? '★ Mastery · ' : ''}
                          {lvl.concepts?.[0] || lvl.stageGroup}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Clean Honest Curriculum Capacity Footnote */}
              <div className={`flex flex-wrap items-center justify-between gap-2 px-4 py-3 rounded-2xl border text-xs ${cardSurface} ${bodyText}`}>
                <span>
                  Showing <strong className={headingText}>{visibleLevelsForMap.length}</strong>{' '}
                  verified playable levels
                  {!selectedArenaFilter
                    ? ` across 10 chapters in World ${currentWorldMeta.worldNumber} (${Math.max(0, currentWorldMeta.totalLevelSlots - visibleLevelsForMap.length)} planned expansion slots reserved for future releases).`
                    : ` in ${activeArenaMeta?.title || 'this arena'}.`}
                </span>
                {isStaffOrAdmin && hasCodingStudioAccess && (
                  <button
                    type="button"
                    onClick={() => navigate(studioPath)}
                    className={`inline-flex items-center gap-1 font-bold hover:underline cursor-pointer ${
                      isDark ? 'text-sky-400' : 'text-sky-700'
                    }`}
                  >
                    <Wrench className="w-3.5 h-3.5" />
                    <span>Open Coding Studio</span>
                  </button>
                )}
              </div>
            </section>
          )}
        </main>
      )}

      {/* Open-Source Attributions Modal */}
      {showComplianceModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className={`max-w-lg w-full rounded-3xl border shadow-xl p-6 space-y-4 ${cardSurface}`}>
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
                  className={`flex items-center justify-between rounded-2xl border px-3.5 py-2.5 ${
                    isDark
                      ? 'bg-slate-800/80 border-slate-700'
                      : 'bg-sky-50/70 border-sky-100'
                  }`}
                >
                  <span className={`font-bold ${headingText}`}>{item.name}</span>
                  <span className="text-emerald-500 font-mono font-semibold">{item.license}</span>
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
                className="px-5 py-2 rounded-full bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold cursor-pointer"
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
          <div className={`max-w-md w-full rounded-3xl border shadow-2xl p-6 sm:p-8 text-center space-y-5 ${cardSurface}`}>
            <div className={`w-16 h-16 rounded-2xl border flex items-center justify-center mx-auto shadow-xs ${
              isDark ? 'bg-slate-800 border-slate-700 text-sky-400' : 'bg-sky-50 border-sky-100 text-sky-600'
            }`}>
              <Trophy className="w-8 h-8" />
            </div>
            <div className="space-y-2">
              <span className={`inline-block px-3 py-1 rounded-full text-xs font-extrabold ${
                isDark ? 'bg-emerald-950/70 text-emerald-300' : 'bg-emerald-50 text-emerald-700'
              }`}>
                20-Level Free Trial Limit Reached
              </span>
              <h3 className={`text-xl sm:text-2xl font-extrabold ${headingText}`}>
                Sign In to Unlock All {capacitySummary.publishedPlayableCount.toLocaleString()} Playable Levels
              </h3>
              <p className={`text-xs sm:text-sm leading-relaxed ${bodyText}`}>
                You have explored the public 20-level Coding Game trial! Sign in to your Jaystarbliss Studios Portal account to continue playing all {capacitySummary.publishedPlayableCount.toLocaleString()} verified playable levels across 10 worlds, save your cloud progress, and earn official coding badges.
              </p>
            </div>
            <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowGuestGateModal(false)}
                className={`w-full sm:w-auto px-5 py-2.5 rounded-full text-xs font-extrabold transition-colors cursor-pointer ${
                  isDark
                    ? 'bg-slate-800 hover:bg-slate-700 text-slate-200'
                    : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                }`}
              >
                Back to Trial Levels
              </button>
              <button
                type="button"
                onClick={() => navigate('/portal')}
                className="w-full sm:w-auto px-6 py-2.5 rounded-full bg-sky-600 hover:bg-sky-500 text-white text-xs font-extrabold shadow-sm transition-colors cursor-pointer"
              >
                Sign In to Portal
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default CodingLabPlaygroundPage;
