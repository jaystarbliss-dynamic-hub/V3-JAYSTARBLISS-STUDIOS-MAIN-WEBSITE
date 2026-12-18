export type FamilyLearnerScope = 'PRIVATE' | 'SCHOOL';

export interface FamilyParentOption {
  uid: string;
  fullName: string;
  email: string;
  phone?: string;
  linkedStudentIds: string[];
  linkedStudentUids: string[];
}

export interface FamilyLinkableLearner {
  id: string;
  docSource: 'individualStudents' | 'students' | 'users';
  studentsDocId?: string;
  individualStudentDocId?: string;
  firebaseUid?: string;
  fullName: string;
  email?: string;
  username?: string;
  className?: string;
  programName?: string;
  schoolId?: string;
  schoolName?: string;
  parentId?: string;
  parentUid?: string;
  parentName?: string;
  parentEmail?: string;
  parentPhone?: string;
  studentType?: 'personal' | 'parent' | 'school' | string;
  registrationType?: string;
}

export interface FamilyLinkUpdatePlan {
  learnerScope: FamilyLearnerScope;
  learnerPatch: Record<string, any>;
  userDocPatch: Record<string, any>;
  parentChildIdsToAdd: string[];
  parentChildUidsToAdd: string[];
  shouldTransferOpenEnrollmentsToParent: boolean;
}

export interface FamilyUnlinkUpdatePlan {
  learnerScope: FamilyLearnerScope;
  learnerPatch: Record<string, any>;
  userDocPatch: Record<string, any>;
  parentChildIdsToRemove: string[];
  parentChildUidsToRemove: string[];
  shouldRestoreEnrollmentsToSelfFunded: boolean;
}

const PRIVATE_SCHOOL_SENTINELS = new Set([
  '',
  'private',
  'individual',
  'none',
  'n/a',
  'null',
  'undefined',
  'self',
]);

/**
 * Classifies whether a learner is a SCHOOL learner or a PRIVATE learner,
 * preserving school identity even after linking a school learner to a parent.
 */
export function resolveFamilyLearnerScope(
  learner: Pick<FamilyLinkableLearner, 'docSource' | 'schoolId' | 'schoolName' | 'studentType'>
): FamilyLearnerScope {
  const sId = String(learner.schoolId || '').trim().toLowerCase();
  const sName = String(learner.schoolName || '').trim().toLowerCase();
  const hasRealSchoolId =
    Boolean(sId) && !PRIVATE_SCHOOL_SENTINELS.has(sId) && !sId.startsWith('private');
  const hasRealSchoolName =
    Boolean(sName) &&
    !PRIVATE_SCHOOL_SENTINELS.has(sName) &&
    !sName.includes('private') &&
    sName !== 'jaystarbliss dynamic institute';

  if (hasRealSchoolId || hasRealSchoolName || learner.studentType === 'school') {
    return 'SCHOOL';
  }
  return 'PRIVATE';
}

export function isLearnerLinkedToParent(
  learner: Pick<FamilyLinkableLearner, 'parentId' | 'parentUid'>
): boolean {
  return Boolean(String(learner.parentId || learner.parentUid || '').trim());
}

export function buildFamilyLinkUpdatePlan(params: {
  learner: FamilyLinkableLearner;
  parent: Pick<FamilyParentOption, 'uid' | 'fullName' | 'email' | 'phone'>;
  actorUid?: string;
  actorName?: string;
  nowIso?: string;
}): FamilyLinkUpdatePlan {
  const { learner, parent } = params;
  const nowIso = params.nowIso || new Date().toISOString();
  const learnerScope = resolveFamilyLearnerScope(learner);
  const cleanParentUid = String(parent.uid || '').trim();
  const cleanParentName = String(parent.fullName || 'Parent / Guardian').trim();
  const cleanParentEmail = String(parent.email || '').trim().toLowerCase();
  const cleanParentPhone = String(parent.phone || '').trim();

  const sharedParentFields: Record<string, any> = {
    parentId: cleanParentUid,
    parentUid: cleanParentUid,
    parentUserId: cleanParentUid,
    guardianId: cleanParentUid,
    parentName: cleanParentName,
    parentEmail: cleanParentEmail,
    parentPhone: cleanParentPhone,
    linkedToParentAt: nowIso,
    linkedToParentByUid: String(params.actorUid || '').trim(),
    linkedToParentByName: String(params.actorName || 'Administrator').trim(),
    parentCanMonitor: true,
    parentCanPayOutsideServices: true,
    unlinkedFromParent: false,
    unlinkedAt: null,
    unlinkedFromParentAt: null,
    unlinkedFromParentByUid: null,
    unlinkedFromParentId: null,
    updatedAtIso: nowIso,
  };

  const learnerPatch: Record<string, any> =
    learnerScope === 'PRIVATE'
      ? {
          ...sharedParentFields,
          studentType: 'parent',
          registrationType: 'parent',
          studentRegistrationType: 'parent',
          registrationSource: 'admin-family-linked',
          isIndependent: false,
          onboardingManaged: false,
          managedByParent: true,
          billingResponsibility: 'PARENT_FUNDED',
          portalAccessStatus: 'active',
        }
      : {
          ...sharedParentFields,
          studentType: 'school',
          registrationType: 'school',
          studentRegistrationType: 'school',
          billingResponsibility: 'SCHOOL_FUNDED',
          managedByParent: true,
          schoolId: learner.schoolId || '',
          schoolName: learner.schoolName || '',
        };

  const userDocPatch: Record<string, any> =
    learnerScope === 'PRIVATE'
      ? {
          ...sharedParentFields,
          studentRegistrationType: 'parent',
          registrationType: 'parent',
          registrationSource: 'admin-family-linked',
          isIndependent: false,
          onboardingManaged: false,
          managedByParent: true,
          billingResponsibility: 'PARENT_FUNDED',
          portalAccessStatus: 'active',
        }
      : {
          ...sharedParentFields,
          billingResponsibility: 'SCHOOL_FUNDED',
          managedByParent: true,
          ...(learner.schoolId ? { schoolId: learner.schoolId } : {}),
          ...(learner.schoolName ? { schoolName: learner.schoolName } : {}),
        };

  const childIds = Array.from(
    new Set(
      [learner.id, learner.individualStudentDocId, learner.studentsDocId]
        .map((v) => String(v || '').trim())
        .filter(Boolean)
    )
  );
  const childUids = Array.from(
    new Set(
      [learner.firebaseUid, learner.id, learner.individualStudentDocId, learner.studentsDocId]
        .map((v) => String(v || '').trim())
        .filter(Boolean)
    )
  );

  return {
    learnerScope,
    learnerPatch,
    userDocPatch,
    parentChildIdsToAdd: childIds,
    parentChildUidsToAdd: childUids,
    shouldTransferOpenEnrollmentsToParent: learnerScope === 'PRIVATE',
  };
}

export function buildFamilyUnlinkUpdatePlan(params: {
  learner: FamilyLinkableLearner;
  actorUid?: string;
  nowIso?: string;
}): FamilyUnlinkUpdatePlan {
  const { learner } = params;
  const nowIso = params.nowIso || new Date().toISOString();
  const learnerScope = resolveFamilyLearnerScope(learner);

  const clearedParentFields: Record<string, any> = {
    parentId: null,
    parentUid: null,
    parentUserId: null,
    guardianId: null,
    parentName: null,
    parentEmail: null,
    parentPhone: null,
    managedByParent: false,
    parentCanMonitor: false,
    parentCanPayOutsideServices: false,
    unlinkedFromParent: true,
    unlinkedAt: nowIso,
    unlinkedFromParentAt: nowIso,
    unlinkedFromParentByUid: String(params.actorUid || '').trim(),
    updatedAtIso: nowIso,
  };

  const learnerPatch: Record<string, any> =
    learnerScope === 'PRIVATE'
      ? {
          ...clearedParentFields,
          studentType: 'personal',
          registrationType: 'individual',
          studentRegistrationType: 'individual',
          isIndependent: true,
          billingResponsibility: 'STUDENT_SELF_FUNDED',
        }
      : {
          ...clearedParentFields,
          studentType: 'school',
          registrationType: 'school',
          studentRegistrationType: 'school',
        };

  const userDocPatch: Record<string, any> =
    learnerScope === 'PRIVATE'
      ? {
          ...clearedParentFields,
          studentRegistrationType: 'individual',
          registrationType: 'individual',
          isIndependent: true,
          billingResponsibility: 'STUDENT_SELF_FUNDED',
        }
      : {
          ...clearedParentFields,
        };

  const childIds = Array.from(
    new Set(
      [learner.id, learner.individualStudentDocId, learner.studentsDocId]
        .map((v) => String(v || '').trim())
        .filter(Boolean)
    )
  );
  const childUids = Array.from(
    new Set(
      [learner.firebaseUid, learner.id, learner.individualStudentDocId, learner.studentsDocId]
        .map((v) => String(v || '').trim())
        .filter(Boolean)
    )
  );

  return {
    learnerScope,
    learnerPatch,
    userDocPatch,
    parentChildIdsToRemove: childIds,
    parentChildUidsToRemove: childUids,
    shouldRestoreEnrollmentsToSelfFunded: learnerScope === 'PRIVATE',
  };
}
