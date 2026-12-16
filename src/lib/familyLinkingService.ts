import {
  arrayRemove,
  arrayUnion,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from './firebase';
import { triggerEntitlementRefresh } from '../contexts/SubscriptionEntitlementContext';
import {
  buildFamilyLinkUpdatePlan,
  buildFamilyUnlinkUpdatePlan,
  isLearnerLinkedToParent,
  resolveFamilyLearnerScope,
  type FamilyLearnerScope,
  type FamilyLinkUpdatePlan,
  type FamilyLinkableLearner,
  type FamilyParentOption,
  type FamilyUnlinkUpdatePlan,
} from './familyLinkingPlanner';

export {
  buildFamilyLinkUpdatePlan,
  buildFamilyUnlinkUpdatePlan,
  isLearnerLinkedToParent,
  resolveFamilyLearnerScope,
  type FamilyLearnerScope,
  type FamilyLinkUpdatePlan,
  type FamilyLinkableLearner,
  type FamilyParentOption,
  type FamilyUnlinkUpdatePlan,
};

/**
 * Loads all parent accounts from `parents` and `users` (role == PARENT) for Admin Family Linking.
 */
export async function fetchParentsDirectoryForAdmin(): Promise<FamilyParentOption[]> {
  const [parentsSnap, usersParentsSnap, usersLowerSnap] = await Promise.all([
    getDocs(query(collection(db, 'parents'), limit(250))).catch(() => null),
    getDocs(query(collection(db, 'users'), where('role', '==', 'PARENT'), limit(250))).catch(() => null),
    getDocs(query(collection(db, 'users'), where('role', '==', 'parent'), limit(250))).catch(() => null),
  ]);

  const byUid = new Map<string, FamilyParentOption>();

  const register = (uid: string, raw: Record<string, any>) => {
    const cleanUid = String(uid || raw.uid || raw.userId || '').trim();
    if (!cleanUid) return;
    const prev = byUid.get(cleanUid);
    const fullName = String(
      raw.fullName || raw.name || raw.displayName || prev?.fullName || raw.email || 'Parent Account'
    ).trim();
    const email = String(raw.email || prev?.email || '').trim().toLowerCase();
    const phone = String(raw.phone || raw.phoneNumber || prev?.phone || '').trim();
    const rawChildIds = [
      ...(prev?.linkedStudentIds || []),
      ...(Array.isArray(raw.children) ? raw.children : []),
      ...(Array.isArray(raw.linkedStudentIds) ? raw.linkedStudentIds : []),
      ...(Array.isArray(raw.studentIds) ? raw.studentIds : []),
    ]
      .map((x: any) => String(x && typeof x === 'object' ? x.id || x.studentId || '' : x || '').trim())
      .filter(Boolean);
    const rawChildUids = [
      ...(prev?.linkedStudentUids || []),
      ...(Array.isArray(raw.linkedStudentUids) ? raw.linkedStudentUids : []),
    ]
      .map((x: any) => String(x || '').trim())
      .filter(Boolean);

    byUid.set(cleanUid, {
      uid: cleanUid,
      fullName,
      email,
      phone,
      linkedStudentIds: Array.from(new Set(rawChildIds)),
      linkedStudentUids: Array.from(new Set(rawChildUids)),
    });
  };

  parentsSnap?.docs.forEach((d) => register(d.id, d.data() || {}));
  usersParentsSnap?.docs.forEach((d) => register(d.id, d.data() || {}));
  usersLowerSnap?.docs.forEach((d) => register(d.id, d.data() || {}));

  return Array.from(byUid.values()).sort((a, b) => a.fullName.localeCompare(b.fullName));
}

/**
 * Loads both private learners (`individualStudents`) and school learners (`students`) for Admin Family Linking.
 */
export async function fetchLinkableLearnersForAdmin(): Promise<FamilyLinkableLearner[]> {
  const [indSnap, stdSnap, schoolsSnap] = await Promise.all([
    getDocs(query(collection(db, 'individualStudents'), limit(400))).catch(() => null),
    getDocs(query(collection(db, 'students'), limit(400))).catch(() => null),
    getDocs(query(collection(db, 'schools'), limit(150))).catch(() => null),
  ]);

  const schoolNameById = new Map<string, string>();
  schoolsSnap?.docs.forEach((d) => {
    const s = d.data() || {};
    const name = String(s.schoolName || s.name || s.institutionName || '').trim();
    if (name) schoolNameById.set(d.id, name);
  });

  const merged = new Map<string, FamilyLinkableLearner>();

  const upsert = (
    docId: string,
    source: 'individualStudents' | 'students',
    raw: Record<string, any>
  ) => {
    const cleanId = String(docId || '').trim();
    if (!cleanId) return;
    const prev = merged.get(cleanId);
    const schoolId = String(raw.schoolId || prev?.schoolId || '').trim();
    const schoolName = String(
      raw.schoolName ||
        raw.school ||
        (schoolId ? schoolNameById.get(schoolId) || '' : '') ||
        prev?.schoolName ||
        ''
    ).trim();

    const parentId = String(raw.parentId || raw.parentUid || prev?.parentId || '').trim();
    const parentUid = String(raw.parentUid || raw.parentId || prev?.parentUid || '').trim();
    const firebaseUid = String(raw.firebaseUid || raw.userId || raw.uid || prev?.firebaseUid || '').trim();

    merged.set(cleanId, {
      id: cleanId,
      docSource: source === 'students' && schoolId ? 'students' : prev?.docSource || source,
      studentsDocId: source === 'students' ? cleanId : prev?.studentsDocId,
      individualStudentDocId: source === 'individualStudents' ? cleanId : prev?.individualStudentDocId,
      firebaseUid: firebaseUid || undefined,
      fullName: String(raw.fullName || raw.name || raw.studentName || prev?.fullName || 'Learner').trim(),
      email: String(raw.email || raw.studentEmail || prev?.email || '').trim().toLowerCase(),
      username: String(raw.username || prev?.username || '').trim(),
      className: String(raw.class || raw.grade || prev?.className || '').trim(),
      programName: String(raw.programName || raw.programTitle || raw.track || prev?.programName || '').trim(),
      schoolId,
      schoolName,
      parentId,
      parentUid,
      parentName: String(raw.parentName || raw.guardianName || prev?.parentName || '').trim(),
      parentEmail: String(raw.parentEmail || raw.guardianEmail || prev?.parentEmail || '').trim().toLowerCase(),
      parentPhone: String(raw.parentPhone || prev?.parentPhone || '').trim(),
      studentType: raw.studentType || prev?.studentType,
      registrationType: raw.registrationType || raw.studentRegistrationType || prev?.registrationType,
    });
  };

  indSnap?.docs.forEach((d) => upsert(d.id, 'individualStudents', d.data() || {}));
  stdSnap?.docs.forEach((d) => upsert(d.id, 'students', d.data() || {}));

  return Array.from(merged.values()).sort((a, b) => a.fullName.localeCompare(b.fullName));
}

/**
 * Links an existing private learner OR school learner to a parent family account.
 * Atomically updates learner docs, user doc, parent docs, and transfers open private
 * programme enrollments to PARENT_FUNDED so the student no longer has independent billing.
 */
export async function linkLearnerToParentAccount(params: {
  learner: FamilyLinkableLearner;
  parent: FamilyParentOption;
  actorUid?: string;
  actorName?: string;
}): Promise<{ learnerScope: FamilyLearnerScope; transferredEnrollmentsCount: number }> {
  const { learner, parent, actorUid, actorName } = params;
  const cleanParentUid = String(parent.uid || '').trim();
  if (!cleanParentUid) {
    throw new Error('Please select a valid parent account.');
  }

  // If learner was previously linked to a DIFFERENT parent, clean up the old parent arrays first
  const previousParentUid = String(learner.parentUid || learner.parentId || '').trim();
  const plan = buildFamilyLinkUpdatePlan({
    learner,
    parent,
    actorUid,
    actorName,
  });

  const writes: Promise<any>[] = [];

  if (previousParentUid && previousParentUid !== cleanParentUid) {
    const removalIds = Array.from(new Set([...plan.parentChildIdsToAdd, ...plan.parentChildUidsToAdd]));
    if (removalIds.length > 0) {
      writes.push(
        updateDoc(doc(db, 'parents', previousParentUid), {
          children: arrayRemove(...removalIds),
          linkedStudentIds: arrayRemove(...removalIds),
          linkedStudentUids: arrayRemove(...removalIds),
          updatedAt: serverTimestamp(),
        }).catch(() => undefined)
      );
      writes.push(
        updateDoc(doc(db, 'users', previousParentUid), {
          children: arrayRemove(...removalIds),
          linkedStudentIds: arrayRemove(...removalIds),
          linkedStudentUids: arrayRemove(...removalIds),
          updatedAt: serverTimestamp(),
        }).catch(() => undefined)
      );
    }
  }

  // Update the learner's primary & mirror collections
  const indDocId = learner.individualStudentDocId || (learner.docSource === 'individualStudents' ? learner.id : '');
  const stdDocId = learner.studentsDocId || (learner.docSource === 'students' ? learner.id : '');

  if (indDocId) {
    const indSnap = await getDoc(doc(db, 'individualStudents', indDocId)).catch(() => null);
    if (indSnap?.exists()) {
      writes.push(
        updateDoc(doc(db, 'individualStudents', indDocId), {
          ...plan.learnerPatch,
          updatedAt: serverTimestamp(),
        })
      );
    }
  }

  if (stdDocId) {
    const stdSnap = await getDoc(doc(db, 'students', stdDocId)).catch(() => null);
    if (stdSnap?.exists()) {
      writes.push(
        updateDoc(doc(db, 'students', stdDocId), {
          ...plan.learnerPatch,
          updatedAt: serverTimestamp(),
        })
      );
    }
  }

  // Fallback if neither was detected cleanly
  if (!indDocId && !stdDocId && learner.id) {
    const fallbackCol = plan.learnerScope === 'SCHOOL' ? 'students' : 'individualStudents';
    writes.push(
      setDoc(
        doc(db, fallbackCol, learner.id),
        {
          ...plan.learnerPatch,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      )
    );
  }

  // Sync users/{firebaseUid} if present
  const userUidCandidates = Array.from(
    new Set([learner.firebaseUid, learner.id].map((v) => String(v || '').trim()).filter(Boolean))
  );
  for (const uId of userUidCandidates) {
    const uSnap = await getDoc(doc(db, 'users', uId)).catch(() => null);
    if (uSnap?.exists()) {
      writes.push(
        updateDoc(doc(db, 'users', uId), {
          ...plan.userDocPatch,
          updatedAt: serverTimestamp(),
        }).catch(() => undefined)
      );
    }
  }

  // Sync parents/{parentUid} and users/{parentUid}
  const parentDocPayload: Record<string, any> = {
    uid: cleanParentUid,
    fullName: parent.fullName,
    email: parent.email,
    ...(parent.phone ? { phone: parent.phone } : {}),
    children: arrayUnion(...plan.parentChildIdsToAdd),
    linkedStudentIds: arrayUnion(...plan.parentChildIdsToAdd),
    linkedStudentUids: arrayUnion(...plan.parentChildUidsToAdd),
    updatedAt: serverTimestamp(),
  };

  writes.push(setDoc(doc(db, 'parents', cleanParentUid), parentDocPayload, { merge: true }));

  const parentUserSnap = await getDoc(doc(db, 'users', cleanParentUid)).catch(() => null);
  if (parentUserSnap?.exists()) {
    writes.push(
      updateDoc(doc(db, 'users', cleanParentUid), {
        children: arrayUnion(...plan.parentChildIdsToAdd),
        linkedStudentIds: arrayUnion(...plan.parentChildIdsToAdd),
        linkedStudentUids: arrayUnion(...plan.parentChildUidsToAdd),
        updatedAt: serverTimestamp(),
      }).catch(() => undefined)
    );
  }

  // Transfer open private learner programme enrollments to PARENT_FUNDED so Parent pays instead of Student
  let transferredEnrollmentsCount = 0;
  if (plan.shouldTransferOpenEnrollmentsToParent) {
    const candidateStudentIds = Array.from(
      new Set([learner.firebaseUid, learner.id, indDocId].map((v) => String(v || '').trim()).filter(Boolean))
    );
    const seenEnrollmentIds = new Set<string>();
    for (const sid of candidateStudentIds) {
      const [byUidSnap, byDocSnap] = await Promise.all([
        getDocs(query(collection(db, 'programme_enrollments'), where('studentUid', '==', sid), limit(30))).catch(
          () => null
        ),
        getDocs(query(collection(db, 'programme_enrollments'), where('studentDocId', '==', sid), limit(30))).catch(
          () => null
        ),
      ]);
      const docs = [...(byUidSnap?.docs || []), ...(byDocSnap?.docs || [])];
      for (const enrDoc of docs) {
        if (seenEnrollmentIds.has(enrDoc.id)) continue;
        seenEnrollmentIds.add(enrDoc.id);
        const enrData = enrDoc.data() || {};
        const status = String(enrData.enrollmentStatus || '').toUpperCase();
        if (status === 'CANCELLED' || status === 'REJECTED') continue;
        transferredEnrollmentsCount += 1;
        writes.push(
          updateDoc(doc(db, 'programme_enrollments', enrDoc.id), {
            billingResponsibility: 'PARENT_FUNDED',
            parentId: cleanParentUid,
            parentUid: cleanParentUid,
            parentName: parent.fullName,
            parentEmail: parent.email,
            updatedAt: serverTimestamp(),
          }).catch(() => undefined)
        );
      }
    }
  }

  await Promise.all(writes);
  triggerEntitlementRefresh();

  return {
    learnerScope: plan.learnerScope,
    transferredEnrollmentsCount,
  };
}

/**
 * Unlinks a learner from their current Parent family account.
 * Private learners return to independent self-funded status; school learners return to school-only.
 */
export async function unlinkLearnerFromParentAccount(params: {
  learner: FamilyLinkableLearner;
  actorUid?: string;
}): Promise<{ learnerScope: FamilyLearnerScope }> {
  const { learner, actorUid } = params;
  const oldParentUid = String(learner.parentUid || learner.parentId || '').trim();
  const plan = buildFamilyUnlinkUpdatePlan({ learner, actorUid });

  const writes: Promise<any>[] = [];

  const indDocId = learner.individualStudentDocId || (learner.docSource === 'individualStudents' ? learner.id : '');
  const stdDocId = learner.studentsDocId || (learner.docSource === 'students' ? learner.id : '');

  if (indDocId) {
    const indSnap = await getDoc(doc(db, 'individualStudents', indDocId)).catch(() => null);
    if (indSnap?.exists()) {
      writes.push(
        updateDoc(doc(db, 'individualStudents', indDocId), {
          ...plan.learnerPatch,
          updatedAt: serverTimestamp(),
        })
      );
    }
  }

  if (stdDocId) {
    const stdSnap = await getDoc(doc(db, 'students', stdDocId)).catch(() => null);
    if (stdSnap?.exists()) {
      writes.push(
        updateDoc(doc(db, 'students', stdDocId), {
          ...plan.learnerPatch,
          updatedAt: serverTimestamp(),
        })
      );
    }
  }

  const userUidCandidates = Array.from(
    new Set([learner.firebaseUid, learner.id].map((v) => String(v || '').trim()).filter(Boolean))
  );
  for (const uId of userUidCandidates) {
    const uSnap = await getDoc(doc(db, 'users', uId)).catch(() => null);
    if (uSnap?.exists()) {
      writes.push(
        updateDoc(doc(db, 'users', uId), {
          ...plan.userDocPatch,
          updatedAt: serverTimestamp(),
        }).catch(() => undefined)
      );
    }
  }

  if (oldParentUid) {
    const removalIds = Array.from(
      new Set([...plan.parentChildIdsToRemove, ...plan.parentChildUidsToRemove])
    );
    if (removalIds.length > 0) {
      writes.push(
        updateDoc(doc(db, 'parents', oldParentUid), {
          children: arrayRemove(...removalIds),
          linkedStudentIds: arrayRemove(...removalIds),
          linkedStudentUids: arrayRemove(...removalIds),
          updatedAt: serverTimestamp(),
        }).catch(() => undefined)
      );
      writes.push(
        updateDoc(doc(db, 'users', oldParentUid), {
          children: arrayRemove(...removalIds),
          linkedStudentIds: arrayRemove(...removalIds),
          linkedStudentUids: arrayRemove(...removalIds),
          updatedAt: serverTimestamp(),
        }).catch(() => undefined)
      );
    }
  }

  if (plan.shouldRestoreEnrollmentsToSelfFunded) {
    const candidateStudentIds = Array.from(
      new Set([learner.firebaseUid, learner.id, indDocId].map((v) => String(v || '').trim()).filter(Boolean))
    );
    const seenIds = new Set<string>();
    for (const sid of candidateStudentIds) {
      const snap = await getDocs(
        query(collection(db, 'programme_enrollments'), where('studentUid', '==', sid), limit(30))
      ).catch(() => null);
      for (const enrDoc of snap?.docs || []) {
        if (seenIds.has(enrDoc.id)) continue;
        seenIds.add(enrDoc.id);
        const enrData = enrDoc.data() || {};
        if (enrData.billingResponsibility === 'PARENT_FUNDED') {
          writes.push(
            updateDoc(doc(db, 'programme_enrollments', enrDoc.id), {
              billingResponsibility: 'STUDENT_SELF_FUNDED',
              parentId: null,
              parentUid: null,
              parentName: null,
              parentEmail: null,
              updatedAt: serverTimestamp(),
            }).catch(() => undefined)
          );
        }
      }
    }
  }

  await Promise.all(writes);
  triggerEntitlementRefresh();

  return { learnerScope: plan.learnerScope };
}
