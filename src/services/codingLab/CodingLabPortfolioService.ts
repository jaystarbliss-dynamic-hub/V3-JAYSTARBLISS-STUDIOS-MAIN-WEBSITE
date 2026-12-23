/**
 * Student Project Portfolio Service for Jaystarbliss Coding Lab 3.0.
 *
 * Stores versioned Creator Studio & Capstone projects strictly scoped to each student (`ownerUid`),
 * using the authorized `codingLabProgress/{uid}.portfolioProjects` Firestore document + localStorage
 * backup + server-verified Netlify function sync (no extra production Firestore rules needed).
 */

import { doc, getDoc, setDoc } from 'firebase/firestore';
import { auth, db, getDatabaseHeaders } from '../../lib/firebase';
import type {
  ArcadeEngineConfig,
  CodingLabEngineType,
  StudentPortfolioProject,
  StudentPortfolioVersion,
} from '../../../api/_lib/coding-lab-game/types';

function getPortfolioStorageKey(uid: string): string {
  return `jdi_coding_lab_portfolio_${uid}`;
}

function readLocalPortfolio(uid: string): StudentPortfolioProject[] {
  if (typeof window === 'undefined' || !uid) return [];
  try {
    const raw = window.localStorage.getItem(getPortfolioStorageKey(uid));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? (parsed as StudentPortfolioProject[]).filter((p) => p && p.ownerUid === uid)
      : [];
  } catch {
    return [];
  }
}

function writeLocalPortfolio(uid: string, projects: StudentPortfolioProject[]): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    window.localStorage.setItem(getPortfolioStorageKey(uid), JSON.stringify(projects));
  } catch {
    // Ignore storage quota errors
  }
}

export interface PortfolioVersionDiffSummary {
  versionA: StudentPortfolioVersion;
  versionB: StudentPortfolioVersion;
  blockDelta: number;
  codeLinesA: number;
  codeLinesB: number;
  playtestStatusChanged: boolean;
  summary: string;
}

export function comparePortfolioVersions(
  vA: StudentPortfolioVersion,
  vB: StudentPortfolioVersion
): PortfolioVersionDiffSummary {
  const blockDelta = (vB.blockCount || 0) - (vA.blockCount || 0);
  const codeLinesA = (vA.sourceCode || '').split('\n').filter((l) => l.trim()).length;
  const codeLinesB = (vB.sourceCode || '').split('\n').filter((l) => l.trim()).length;
  const playtestStatusChanged = Boolean(vA.passedPlaytest) !== Boolean(vB.passedPlaytest);

  const parts: string[] = [];
  if (blockDelta > 0) parts.push(`+${blockDelta} blocks`);
  else if (blockDelta < 0) parts.push(`${blockDelta} blocks`);
  else parts.push('same block count');

  if (playtestStatusChanged) {
    parts.push(vB.passedPlaytest ? 'now passes playtest' : 'playtest needs fixes');
  } else {
    parts.push(vB.passedPlaytest ? 'both versions pass playtest' : 'draft iteration');
  }

  return {
    versionA: vA,
    versionB: vB,
    blockDelta,
    codeLinesA,
    codeLinesB,
    playtestStatusChanged,
    summary: parts.join(' · '),
  };
}

export async function listStudentPortfolioProjects(uid: string): Promise<StudentPortfolioProject[]> {
  if (!uid) return [];
  const localProjects = readLocalPortfolio(uid);
  if (uid === 'guest_trial') return localProjects;

  try {
    const snap = await getDoc(doc(db, 'codingLabProgress', uid));
    const remoteProjects = snap.exists() && Array.isArray(snap.data()?.portfolioProjects)
      ? (snap.data()!.portfolioProjects as StudentPortfolioProject[]).filter(
          (p) => p && p.ownerUid === uid
        )
      : [];

    // Merge remote & local by ID keeping the one with higher currentVersion / newer updatedAt
    const mergedMap = new Map<string, StudentPortfolioProject>();
    for (const p of [...localProjects, ...remoteProjects]) {
      const prev = mergedMap.get(p.id);
      if (
        !prev ||
        p.currentVersion > prev.currentVersion ||
        (p.currentVersion === prev.currentVersion && p.updatedAt > prev.updatedAt)
      ) {
        mergedMap.set(p.id, p);
      }
    }
    const merged = Array.from(mergedMap.values()).sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt)
    );
    writeLocalPortfolio(uid, merged);
    return merged;
  } catch {
    return localProjects;
  }
}

export async function saveStudentPortfolioProject(params: {
  uid: string;
  ownerName?: string;
  projectId?: string;
  title: string;
  description?: string;
  engineType: CodingLabEngineType;
  templateId?: string;
  worldNumber: number;
  sourceLevelId: string;
  note?: string;
  workspaceJson: Record<string, unknown>;
  sourceCode?: string;
  customArcadeConfig?: Partial<ArcadeEngineConfig>;
  passedPlaytest: boolean;
  blockCount: number;
}): Promise<{ project: StudentPortfolioProject; projects: StudentPortfolioProject[] }> {
  const { uid } = params;
  const nowIso = new Date().toISOString();
  const currentList = await listStudentPortfolioProjects(uid);

  const projectId =
    params.projectId && /^[a-zA-Z0-9_-]{3,100}$/.test(params.projectId)
      ? params.projectId
      : `proj_${uid.slice(0, 8)}_${Date.now()}`;

  const existingIdx = currentList.findIndex((p) => p.id === projectId);
  const existing = existingIdx >= 0 ? currentList[existingIdx] : null;
  const nextVersionNum = existing ? existing.currentVersion + 1 : 1;

  const newVersion: StudentPortfolioVersion = {
    version: nextVersionNum,
    savedAt: nowIso,
    note: (params.note || `Version ${nextVersionNum}`).trim().slice(0, 140),
    workspaceJson: params.workspaceJson || {},
    sourceCode: params.sourceCode,
    customArcadeConfig: params.customArcadeConfig,
    passedPlaytest: params.passedPlaytest,
    blockCount: params.blockCount,
  };

  const savedProject: StudentPortfolioProject = {
    id: projectId,
    ownerUid: uid,
    ownerName: params.ownerName || existing?.ownerName,
    title: params.title.trim().slice(0, 100) || 'My Coding Lab Creation',
    description: (params.description || existing?.description || '').trim().slice(0, 400),
    engineType: params.engineType,
    templateId: params.templateId || existing?.templateId,
    worldNumber: params.worldNumber,
    sourceLevelId: params.sourceLevelId,
    currentVersion: nextVersionNum,
    versions: [...(existing?.versions || []), newVersion].slice(-20),
    createdAt: existing?.createdAt || nowIso,
    updatedAt: nowIso,
  };

  const nextList =
    existingIdx >= 0
      ? currentList.map((p, idx) => (idx === existingIdx ? savedProject : p))
      : [savedProject, ...currentList].slice(0, 40);

  writeLocalPortfolio(uid, nextList);

  if (uid && uid !== 'guest_trial') {
    const cleanList = JSON.parse(JSON.stringify(nextList));
    void setDoc(
      doc(db, 'codingLabProgress', uid),
      {
        studentUid: uid,
        portfolioProjects: cleanList,
        updatedAt: nowIso,
      },
      { merge: true }
    ).catch(() => null);

    // Best-effort sync to server-verified Netlify function
    try {
      const user = auth.currentUser;
      if (user) {
        const token = await user.getIdToken();
        await fetch('/.netlify/functions/coding-lab-game', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            ...getDatabaseHeaders(),
          },
          body: JSON.stringify({
            action: 'save_portfolio_project',
            project: savedProject,
          }),
        }).catch(() => null);
      }
    } catch {
      // Non-blocking server sync; Firestore + local backup already persisted
    }
  }

  return { project: savedProject, projects: nextList };
}
