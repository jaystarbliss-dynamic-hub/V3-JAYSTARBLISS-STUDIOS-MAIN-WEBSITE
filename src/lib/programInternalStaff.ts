import {
  collection,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  setDoc,
  where,
  type Firestore,
} from 'firebase/firestore';
import { type ProgrammeTutorAssignment } from './programHierarchy';
import {
  computeCleanUniqueProgramSlug,
  extractPublicAndInternalProgramData,
  isCorruptedLegacyProgramSlug,
  normalizeTutorAssignmentsSafe,
  slugifyCleanProgramTitle,
} from './programSlugAndStaffUtils.ts';

export {
  computeCleanUniqueProgramSlug,
  isCorruptedLegacyProgramSlug,
  slugifyCleanProgramTitle,
};

export const PROGRAM_INTERNAL_STAFF_COLLECTION = 'programInternalStaff';

export interface ProgramInternalStaffDoc {
  programId: string;
  tutorAssignments: ProgrammeTutorAssignment[];
  assignedTutorIds: string[];
  updatedAt: string;
}

/**
 * Strips private staff assignment fields (`tutorAssignments`, `assignedTutorIds`)
 * from an outgoing public `programs/{id}` write payload while preserving them for
 * the private `programInternalStaff/{id}` collection.
 */
export function splitPublicProgramPayload<T extends Record<string, any>>(
  payload: T
): {
  publicPayload: Record<string, any>;
  tutorAssignments: ProgrammeTutorAssignment[];
  assignedTutorIds: string[];
} {
  return extractPublicAndInternalProgramData(payload, deleteField());
}

export async function saveProgramInternalStaff(
  database: Firestore,
  programId: string,
  tutorAssignments: ProgrammeTutorAssignment[],
  extraTutorIds: string[] = []
): Promise<ProgramInternalStaffDoc> {
  const normalized = normalizeTutorAssignmentsSafe(tutorAssignments);
  const assignedTutorIds = Array.from(
    new Set([
      ...normalized.map((a) => a.tutorId),
      ...extraTutorIds.map((id) => String(id || '').trim()).filter(Boolean),
    ])
  );
  const record: ProgramInternalStaffDoc = {
    programId,
    tutorAssignments: normalized,
    assignedTutorIds,
    updatedAt: new Date().toISOString(),
  };
  await setDoc(doc(database, PROGRAM_INTERNAL_STAFF_COLLECTION, programId), record, {
    merge: true,
  });
  return record;
}

export async function fetchProgramInternalStaffById(
  database: Firestore,
  programId: string
): Promise<ProgramInternalStaffDoc | null> {
  try {
    const snap = await getDoc(doc(database, PROGRAM_INTERNAL_STAFF_COLLECTION, programId));
    if (!snap.exists()) return null;
    const data = snap.data() || {};
    const tutorAssignments = normalizeTutorAssignmentsSafe(data.tutorAssignments);
    const assignedTutorIds = Array.isArray(data.assignedTutorIds)
      ? data.assignedTutorIds.map((id: unknown) => String(id || '').trim()).filter(Boolean)
      : tutorAssignments.map((a) => a.tutorId);
    return {
      programId,
      tutorAssignments,
      assignedTutorIds,
      updatedAt: String(data.updatedAt || ''),
    };
  } catch {
    return null;
  }
}

export async function fetchAllProgramInternalStaffMap(
  database: Firestore
): Promise<Map<string, ProgramInternalStaffDoc>> {
  const map = new Map<string, ProgramInternalStaffDoc>();
  try {
    const snap = await getDocs(
      query(collection(database, PROGRAM_INTERNAL_STAFF_COLLECTION), limit(250))
    );
    snap.docs.forEach((d) => {
      const data = d.data() || {};
      const tutorAssignments = normalizeTutorAssignmentsSafe(data.tutorAssignments);
      const assignedTutorIds = Array.isArray(data.assignedTutorIds)
        ? data.assignedTutorIds.map((id: unknown) => String(id || '').trim()).filter(Boolean)
        : tutorAssignments.map((a) => a.tutorId);
      map.set(d.id, {
        programId: d.id,
        tutorAssignments,
        assignedTutorIds,
        updatedAt: String(data.updatedAt || ''),
      });
    });
  } catch {
    // Non-admin callers cannot list all internal staff records
  }
  return map;
}

export async function fetchTutorAssignedProgramStaffMap(
  database: Firestore,
  tutorUid: string
): Promise<Map<string, ProgramInternalStaffDoc>> {
  const map = new Map<string, ProgramInternalStaffDoc>();
  const cleanUid = String(tutorUid || '').trim();
  if (!cleanUid) return map;
  try {
    const snap = await getDocs(
      query(
        collection(database, PROGRAM_INTERNAL_STAFF_COLLECTION),
        where('assignedTutorIds', 'array-contains', cleanUid),
        limit(100)
      )
    );
    snap.docs.forEach((d) => {
      const data = d.data() || {};
      const tutorAssignments = normalizeTutorAssignmentsSafe(data.tutorAssignments);
      const assignedTutorIds = Array.isArray(data.assignedTutorIds)
        ? data.assignedTutorIds.map((id: unknown) => String(id || '').trim()).filter(Boolean)
        : tutorAssignments.map((a) => a.tutorId);
      map.set(d.id, {
        programId: d.id,
        tutorAssignments,
        assignedTutorIds,
        updatedAt: String(data.updatedAt || ''),
      });
    });
  } catch {
    // Gracefully fall back if staff doc not yet migrated
  }
  return map;
}
