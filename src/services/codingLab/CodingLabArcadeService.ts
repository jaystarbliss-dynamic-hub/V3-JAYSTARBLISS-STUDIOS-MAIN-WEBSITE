/**
 * Client service for Coding Lab Arcade Bonus Stages, Validated Arcade Score Submissions,
 * Per-Game Arcade Leaderboards, and Global Coding Lab Student Leaderboards.
 *
 * All writes and authoritative rank calculations route through the authenticated
 * `/.netlify/functions/coding-lab-game` backend. Never invents fake scores or mock students.
 */

import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  where,
} from 'firebase/firestore';
import { auth, db, getDatabaseHeaders } from '../../lib/firebase';
import {
  ARCADE_GAME_BY_ID,
  compareLevelLeaderboardEntries,
  compareXpLeaderboardEntries,
  computeGapToNextRank,
  getCurrentLeaderboardWeekKey,
  type ArcadeGameId,
  type ArcadeGameLeaderboardEntry,
  type ArcadeLeaderboardPeriod,
  type GlobalLeaderboardEntry,
} from '../../../api/_lib/coding-lab-game/arcade';

export interface GlobalLeaderboardResponse {
  tab: 'xp' | 'level';
  entries: GlobalLeaderboardEntry[];
  hasMore: boolean;
  nextCursorUid: string | null;
  myEntry: GlobalLeaderboardEntry | null;
  gapToNextRank: { amount: number; unit: 'XP' | 'level'; targetRank: number } | null;
  totalEligibleStudents: number;
  eligibleForRanking: boolean;
}

export interface ArcadeRunSession {
  runId: string;
  runToken: string;
  startedAtMs: number;
  gameId: ArcadeGameId;
  bonusStageId?: string | null;
  serverIssued: boolean;
}

export interface ArcadeScoreSubmitResponse {
  ok: boolean;
  accepted: boolean;
  isNewPersonalBest: boolean;
  bestScore: number;
  weeklyBestScore: number;
  gamesPlayed: number;
  rank: number | null;
  reason?: string;
}

export interface ArcadeGameLeaderboardResponse {
  gameId: ArcadeGameId;
  period: ArcadeLeaderboardPeriod;
  weekKey: string;
  entries: ArcadeGameLeaderboardEntry[];
  hasMore: boolean;
  nextCursorUid: string | null;
  myEntry: ArcadeGameLeaderboardEntry | null;
  totalRankedPlayers: number;
}

export interface StudentArcadeState {
  personalBests: Partial<Record<ArcadeGameId, { bestScore: number; bestDistance: number; gamesPlayed: number; lastPlayedAt?: string }>>;
  unlockedBonusStageIds: string[];
}

async function callArcadeBackend<T = Record<string, any>>(
  action: string,
  payload: Record<string, unknown> = {}
): Promise<T & { fallback?: boolean }> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Sign in to access leaderboards and save arcade records.');
  }
  const token = await user.getIdToken();
  const res = await fetch('/.netlify/functions/coding-lab-game', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...getDatabaseHeaders(),
    },
    body: JSON.stringify({ action, ...payload }),
  });

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.toLowerCase().includes('application/json')) {
    throw new Error(`Leaderboard service unavailable (${res.status}).`);
  }
  const data = await res.json().catch(() => null);
  if (data && data.fallback === true) {
    return data as T & { fallback: true };
  }
  if (!res.ok || !data || data.ok !== true) {
    throw new Error(String(data?.error || data?.message || `Request failed (${res.status}).`));
  }
  return data as T & { fallback?: boolean };
}

/**
 * Fetches the Global Coding Lab Student Leaderboard (XP or Level Progress).
 * Always returns the authenticated student's own exact rank even outside the Top 10.
 */
export async function fetchGlobalCodingLabLeaderboard(params: {
  tab: 'xp' | 'level';
  pageSize?: number;
  cursorUid?: string | null;
  schoolId?: string | null;
}): Promise<GlobalLeaderboardResponse> {
  const pageSize = Math.min(25, Math.max(5, params.pageSize ?? 10));
  const resp = await callArcadeBackend<GlobalLeaderboardResponse>('get_global_leaderboard', {
    tab: params.tab,
    pageSize,
    cursorUid: params.cursorUid || null,
    schoolId: params.schoolId || null,
  });

  if (!resp.fallback) {
    return resp;
  }

  // Local Vite dev fallback: read real authenticated Firestore projection docs (NEVER fake data!)
  const uid = auth.currentUser?.uid || '';
  const snap = await getDocs(
    query(
      collection(db, 'codingLabLeaderboard'),
      orderBy(params.tab === 'xp' ? 'totalCodingXP' : 'highestCompletedGlobalLevel', 'desc'),
      limit(100)
    )
  ).catch(() => null);

  const all: GlobalLeaderboardEntry[] = [];
  if (snap) {
    for (const d of snap.docs) {
      const raw = d.data() as Record<string, any>;
      if (raw.accountType !== 'student') continue;
      if (params.schoolId && raw.schoolId !== params.schoolId) continue;
      all.push({
        userId: d.id,
        displayName: String(raw.displayName || 'StarCoder'),
        avatarId: (raw.avatarId || 'explorer_bot') as any,
        totalCodingXP: Number(raw.totalCodingXP || 0),
        highestCompletedGlobalLevel: Number(raw.highestCompletedGlobalLevel || 0),
        currentGlobalLevel: Number(raw.currentGlobalLevel || 1),
        totalCompletedLevels: Number(raw.totalCompletedLevels || 0),
        accountType: 'student',
        schoolId: raw.schoolId || null,
        updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : undefined,
      });
    }
  }

  all.sort(params.tab === 'xp' ? compareXpLeaderboardEntries : compareLevelLeaderboardEntries);
  const ranked = all.map((entry, idx) => ({ ...entry, rank: idx + 1 }));

  let startIdx = 0;
  if (params.cursorUid) {
    const foundIdx = ranked.findIndex((e) => e.userId === params.cursorUid);
    if (foundIdx >= 0) startIdx = foundIdx + 1;
  }

  const page = ranked.slice(startIdx, startIdx + pageSize);
  const myIdx = ranked.findIndex((e) => e.userId === uid);
  const myEntry = myIdx >= 0 ? ranked[myIdx] : null;
  const aboveEntry = myIdx > 0 ? ranked[myIdx - 1] : null;

  return {
    tab: params.tab,
    entries: page,
    hasMore: startIdx + pageSize < ranked.length,
    nextCursorUid: page.length > 0 ? page[page.length - 1].userId : null,
    myEntry,
    gapToNextRank: myEntry ? computeGapToNextRank(myEntry, aboveEntry, params.tab) : null,
    totalEligibleStudents: ranked.length,
    eligibleForRanking: Boolean(myEntry),
  };
}

/**
 * Starts a server-verified arcade run session (issues runId + signed runToken).
 */
export async function startArcadeRunSession(params: {
  gameId: ArcadeGameId;
  bonusStageId?: string | null;
}): Promise<ArcadeRunSession> {
  const localRunId = `ar_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  const user = auth.currentUser;
  if (!user) {
    return {
      runId: localRunId,
      runToken: '',
      startedAtMs: Date.now(),
      gameId: params.gameId,
      bonusStageId: params.bonusStageId || null,
      serverIssued: false,
    };
  }

  try {
    const resp = await callArcadeBackend<{
      runId: string;
      runToken: string;
      startedAtMs: number;
    }>('start_arcade_run', {
      gameId: params.gameId,
      bonusStageId: params.bonusStageId || null,
    });
    if (!resp.fallback && resp.runId && resp.runToken) {
      return {
        runId: resp.runId,
        runToken: resp.runToken,
        startedAtMs: resp.startedAtMs || Date.now(),
        gameId: params.gameId,
        bonusStageId: params.bonusStageId || null,
        serverIssued: true,
      };
    }
  } catch {
    // Graceful local session when offline or dev preview fallback
  }

  return {
    runId: localRunId,
    runToken: '',
    startedAtMs: Date.now(),
    gameId: params.gameId,
    bonusStageId: params.bonusStageId || null,
    serverIssued: false,
  };
}

/**
 * Local best cache key (strictly per-browser personal best display when in guest/dev fallback;
 * never alters academic coding XP or global leaderboards).
 */
function getLocalArcadeBestKey(uid: string): string {
  return `jdi_coding_lab_arcade_bests_${uid || 'guest'}`;
}

export function readLocalArcadeBests(
  uid: string
): Partial<Record<ArcadeGameId, { bestScore: number; bestDistance: number; gamesPlayed: number }>> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(getLocalArcadeBestKey(uid));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeLocalArcadeBest(
  uid: string,
  gameId: ArcadeGameId,
  score: number,
  distance: number
): { bestScore: number; isNewBest: boolean; gamesPlayed: number } {
  const map = readLocalArcadeBests(uid);
  const prev = map[gameId] || { bestScore: 0, bestDistance: 0, gamesPlayed: 0 };
  const isNewBest = score > prev.bestScore;
  const next = {
    bestScore: Math.max(prev.bestScore, score),
    bestDistance: Math.max(prev.bestDistance, distance),
    gamesPlayed: prev.gamesPlayed + 1,
  };
  map[gameId] = next;
  try {
    window.localStorage.setItem(getLocalArcadeBestKey(uid), JSON.stringify(map));
  } catch {
    // Ignore storage quota
  }
  return { bestScore: next.bestScore, isNewBest, gamesPlayed: next.gamesPlayed };
}

/**
 * Submits a completed arcade run to the server for validation, personal best update,
 * and per-game leaderboard ranking. NEVER alters academic Coding Lab XP.
 */
export async function submitArcadeRunScore(params: {
  session: ArcadeRunSession;
  score: number;
  distance?: number;
  durationMs: number;
}): Promise<ArcadeScoreSubmitResponse> {
  const uid = auth.currentUser?.uid || 'guest';
  const cleanScore = Math.max(0, Math.round(params.score));
  const cleanDist = Math.max(0, Math.round(params.distance || 0));
  const game = ARCADE_GAME_BY_ID[params.session.gameId];

  if (!auth.currentUser) {
    const localRes = writeLocalArcadeBest('guest', params.session.gameId, cleanScore, cleanDist);
    return {
      ok: true,
      accepted: true,
      isNewPersonalBest: localRes.isNewBest,
      bestScore: localRes.bestScore,
      weeklyBestScore: localRes.bestScore,
      gamesPlayed: localRes.gamesPlayed,
      rank: null,
    };
  }

  try {
    const resp = await callArcadeBackend<ArcadeScoreSubmitResponse>('submit_arcade_score', {
      gameId: params.session.gameId,
      bonusStageId: params.session.bonusStageId || null,
      runId: params.session.runId,
      runToken: params.session.runToken,
      score: cleanScore,
      distance: cleanDist,
      durationMs: Math.max(game.minRunDurationMs, Math.round(params.durationMs)),
    });

    if (!resp.fallback) {
      writeLocalArcadeBest(uid, params.session.gameId, resp.bestScore, cleanDist);
      return resp;
    }
  } catch (err) {
    return {
      ok: false,
      accepted: false,
      isNewPersonalBest: false,
      bestScore: readLocalArcadeBests(uid)[params.session.gameId]?.bestScore || 0,
      weeklyBestScore: 0,
      gamesPlayed: readLocalArcadeBests(uid)[params.session.gameId]?.gamesPlayed || 0,
      rank: null,
      reason: err instanceof Error ? err.message : 'Unable to submit score right now.',
    };
  }

  // Local Vite dev fallback
  const localRes = writeLocalArcadeBest(uid, params.session.gameId, cleanScore, cleanDist);
  return {
    ok: true,
    accepted: true,
    isNewPersonalBest: localRes.isNewBest,
    bestScore: localRes.bestScore,
    weeklyBestScore: localRes.bestScore,
    gamesPlayed: localRes.gamesPlayed,
    rank: null,
  };
}

/**
 * Fetches the per-game high-score leaderboard (Top 10 + cursor pagination + personal rank).
 */
export async function fetchArcadeGameLeaderboard(params: {
  gameId: ArcadeGameId;
  period?: ArcadeLeaderboardPeriod;
  pageSize?: number;
  cursorUid?: string | null;
}): Promise<ArcadeGameLeaderboardResponse> {
  const period: ArcadeLeaderboardPeriod = params.period || 'all_time';
  const pageSize = Math.min(25, Math.max(5, params.pageSize ?? 10));
  const weekKey = getCurrentLeaderboardWeekKey();

  const resp = await callArcadeBackend<ArcadeGameLeaderboardResponse>('get_arcade_leaderboard', {
    gameId: params.gameId,
    period,
    pageSize,
    cursorUid: params.cursorUid || null,
  });

  if (!resp.fallback) {
    return resp;
  }

  // Local Vite dev fallback reading authentic Firestore records only
  const uid = auth.currentUser?.uid || '';
  const snap = await getDocs(
    query(
      collection(db, 'codingLabArcadeRecords'),
      where('gameId', '==', params.gameId),
      limit(100)
    )
  ).catch(() => null);

  const list: ArcadeGameLeaderboardEntry[] = [];
  if (snap) {
    for (const d of snap.docs) {
      const raw = d.data() as Record<string, any>;
      if (period === 'weekly' && raw.weekKey !== weekKey) continue;
      const effectiveScore =
        period === 'weekly' ? Number(raw.weeklyBestScore || 0) : Number(raw.bestScore || 0);
      if (effectiveScore <= 0) continue;
      list.push({
        userId: String(raw.userId || ''),
        gameId: params.gameId,
        displayName: String(raw.displayName || 'StarCoder'),
        avatarId: (raw.avatarId || 'explorer_bot') as any,
        bestScore: effectiveScore,
        bestDistance: Number(raw.bestDistance || 0),
        weeklyBestScore: Number(raw.weeklyBestScore || 0),
        weekKey: typeof raw.weekKey === 'string' ? raw.weekKey : undefined,
        gamesPlayed: Number(raw.gamesPlayed || 1),
        updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : undefined,
      });
    }
  }

  list.sort((a, b) =>
    b.bestScore !== a.bestScore ? b.bestScore - a.bestScore : a.userId.localeCompare(b.userId)
  );
  const ranked = list.map((e, i) => ({ ...e, rank: i + 1 }));
  let startIdx = 0;
  if (params.cursorUid) {
    const idx = ranked.findIndex((e) => e.userId === params.cursorUid);
    if (idx >= 0) startIdx = idx + 1;
  }
  const page = ranked.slice(startIdx, startIdx + pageSize);
  const myEntry = ranked.find((e) => e.userId === uid) || null;

  return {
    gameId: params.gameId,
    period,
    weekKey,
    entries: page,
    hasMore: startIdx + pageSize < ranked.length,
    nextCursorUid: page.length > 0 ? page[page.length - 1].userId : null,
    myEntry,
    totalRankedPlayers: ranked.length,
  };
}

/**
 * Loads the student's saved personal bests across all 14 arcade games.
 */
export async function fetchStudentArcadeState(uid: string): Promise<StudentArcadeState> {
  const localBests = readLocalArcadeBests(uid);
  if (!uid || uid === 'guest_trial' || !auth.currentUser) {
    return {
      personalBests: localBests,
      unlockedBonusStageIds: [],
    };
  }

  try {
    const resp = await callArcadeBackend<StudentArcadeState>('get_arcade_state', {});
    if (!resp.fallback && resp.personalBests) {
      return {
        personalBests: resp.personalBests,
        unlockedBonusStageIds: Array.isArray(resp.unlockedBonusStageIds)
          ? resp.unlockedBonusStageIds
          : [],
      };
    }
  } catch {
    // Fall back to direct read of own records in local preview
  }

  const snap = await getDocs(
    query(collection(db, 'codingLabArcadeRecords'), where('userId', '==', uid), limit(400))
  ).catch(() => null);

  const merged: StudentArcadeState['personalBests'] = { ...localBests };
  if (snap) {
    for (const d of snap.docs) {
      const raw = d.data() as Record<string, any>;
      const gid = raw.gameId as ArcadeGameId;
      if (!gid || !ARCADE_GAME_BY_ID[gid]) continue;
      merged[gid] = {
        bestScore: Math.max(Number(raw.bestScore || 0), merged[gid]?.bestScore || 0),
        bestDistance: Math.max(Number(raw.bestDistance || 0), merged[gid]?.bestDistance || 0),
        gamesPlayed: Math.max(Number(raw.gamesPlayed || 0), merged[gid]?.gamesPlayed || 0),
        lastPlayedAt: typeof raw.lastPlayedAt === 'string' ? raw.lastPlayedAt : undefined,
      };
    }
  }

  // Also check own unlocked bonus stage docs if present
  const unlockDoc = await getDoc(doc(db, 'codingLabProgress', uid)).catch(() => null);
  const unlockedBonusStageIds = Array.isArray(unlockDoc?.data()?.unlockedBonusStageIds)
    ? (unlockDoc!.data()!.unlockedBonusStageIds as string[])
    : [];

  return {
    personalBests: merged,
    unlockedBonusStageIds,
  };
}
