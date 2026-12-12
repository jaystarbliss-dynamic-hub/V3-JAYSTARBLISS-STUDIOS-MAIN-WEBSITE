import {
  CANONICAL_CLASSES,
  normalizeClassName,
  expandCanonicalClassRangeString,
  buildSchoolProgrammeSubscriptionId,
  normalizeSchoolProgrammeRecord,
  computeSchoolProgrammeCheckoutSelection,
  isSchoolProgrammeActiveForTerm,
  doesProgrammeCoverClass,
  isSchoolBillingEntitledForOperations,
  isSpecificSchoolProgrammeEntitled,
  resolveSchoolCodingLabEligibility,
  resolveSchoolProgrammeCapabilities,
  evaluateSchoolCodingLabOverrideStatus,
  isCodingLabOverrideExpired,
  isStudentAccountBlockedForCodingLab,
  normalizeSchoolCodingLabOverride,
  normalizeStudentCodingLabOverride,
  pickLatestStudentCodingLabOverride,
  resolveEffectiveCodingLabAccess,
  type CodingLabAccessSource,
  type CodingLabOverrideStatus,
  type EffectiveCodingLabAccessResult,
  type SchoolCodingLabAccessOverride,
  type SchoolCodingLabOverrideMode,
  type SchoolCodingLabOverrideSummary,
  type StudentCodingLabAccessOverride,
  type StudentCodingLabOverrideMode,
  type SchoolPartnershipLifecycleStatus,
  type SchoolProgrammePaymentStatus,
  type SchoolProgrammeAccessStatus,
  type ProgrammeCapabilityFlags,
  type NormalizedSchoolProgramme,
  type SchoolProgrammeAllocationItem,
  type SchoolProgrammeCheckoutValidationError,
  type SchoolProgrammeCheckoutSummary,
} from '../../src/lib/schoolProgrammeEntitlement';
import {
  getLagosCalendarDateKey,
  computeComplimentaryOfferEndDate,
  evaluateComplimentaryOfferStatus,
  type ProgramLifecyclePolicy,
  type ProgramRenewalMethod,
  type ComplimentaryOfferType,
  type ComplimentaryOfferStatus,
  type ComplimentaryOfferConfig,
  type ComplimentaryOfferEvaluation,
} from '../../src/lib/programHierarchy';

export {
  CANONICAL_CLASSES,
  normalizeClassName,
  expandCanonicalClassRangeString,
  buildSchoolProgrammeSubscriptionId,
  normalizeSchoolProgrammeRecord,
  computeSchoolProgrammeCheckoutSelection,
  isSchoolProgrammeActiveForTerm,
  doesProgrammeCoverClass,
  isSchoolBillingEntitledForOperations,
  isSpecificSchoolProgrammeEntitled,
  resolveSchoolCodingLabEligibility,
  resolveSchoolProgrammeCapabilities,
  evaluateSchoolCodingLabOverrideStatus,
  isCodingLabOverrideExpired,
  isStudentAccountBlockedForCodingLab,
  normalizeSchoolCodingLabOverride,
  normalizeStudentCodingLabOverride,
  pickLatestStudentCodingLabOverride,
  resolveEffectiveCodingLabAccess,
  getLagosCalendarDateKey,
  computeComplimentaryOfferEndDate,
  evaluateComplimentaryOfferStatus,
  type CodingLabAccessSource,
  type CodingLabOverrideStatus,
  type EffectiveCodingLabAccessResult,
  type SchoolCodingLabAccessOverride,
  type SchoolCodingLabOverrideMode,
  type SchoolCodingLabOverrideSummary,
  type StudentCodingLabAccessOverride,
  type StudentCodingLabOverrideMode,
  type SchoolPartnershipLifecycleStatus,
  type SchoolProgrammePaymentStatus,
  type SchoolProgrammeAccessStatus,
  type ProgrammeCapabilityFlags,
  type NormalizedSchoolProgramme,
  type SchoolProgrammeAllocationItem,
  type SchoolProgrammeCheckoutValidationError,
  type SchoolProgrammeCheckoutSummary,
  type ProgramLifecyclePolicy,
  type ProgramRenewalMethod,
  type ComplimentaryOfferType,
  type ComplimentaryOfferStatus,
  type ComplimentaryOfferConfig,
  type ComplimentaryOfferEvaluation,
};

export async function loadSchoolRosterCountAndProgrammeSubs(
  db: FirebaseFirestore.Firestore,
  schoolId: string
): Promise<{
  rosterStudentCount: number;
  subscriptionDocsByProgramId: Map<string, Record<string, any>>;
  programmeSubDocs: Array<Record<string, any>>;
}> {
  const cleanSchoolId = String(schoolId || '').trim();
  const subscriptionDocsByProgramId = new Map<string, Record<string, any>>();
  if (!cleanSchoolId) {
    return { rosterStudentCount: 0, subscriptionDocsByProgramId, programmeSubDocs: [] };
  }

  const [studentsSnap, indStudentsSnap, usersSnap, subsSnap] = await Promise.all([
    db.collection('students').where('schoolId', '==', cleanSchoolId).limit(500).get().catch(() => ({ docs: [] as any[] })),
    db.collection('individualStudents').where('schoolId', '==', cleanSchoolId).limit(500).get().catch(() => ({ docs: [] as any[] })),
    db.collection('users').where('schoolId', '==', cleanSchoolId).limit(500).get().catch(() => ({ docs: [] as any[] })),
    db.collection('billingSubscriptions').where('schoolId', '==', cleanSchoolId).limit(200).get().catch(() => ({ docs: [] as any[] })),
  ]);

  const studentIdSet = new Set<string>();
  for (const docSnap of [...studentsSnap.docs, ...indStudentsSnap.docs]) {
    const data = docSnap.data() || {};
    const key = String(data.studentDocId || docSnap.id).trim();
    if (key) studentIdSet.add(key);
  }
  for (const docSnap of usersSnap.docs) {
    const data = docSnap.data() || {};
    const roleVal = String(data.role || '').trim().toUpperCase();
    if (!['STUDENT', 'SCHOLAR', 'CADET'].includes(roleVal) && !data.studentDocId) continue;
    const key = String(data.studentDocId || docSnap.id).trim();
    if (key) studentIdSet.add(key);
  }

  const programmeSubDocs: Array<Record<string, any>> = [];
  for (const subSnap of subsSnap.docs) {
    const subData = subSnap.data() || {};
    const entry = { id: subSnap.id, ...subData };
    const progId = String(subData.programId || subData.programmeId || '').trim();
    const isProgrammeSub =
      subSnap.id.startsWith(`school_${cleanSchoolId}_programme_`) ||
      String(subData.accountType || '').toUpperCase() === 'SCHOOL_PROGRAMME';
    if (isProgrammeSub) {
      programmeSubDocs.push(entry);
      subscriptionDocsByProgramId.set(subSnap.id, entry);
      if (progId) {
        subscriptionDocsByProgramId.set(progId, entry);
      }
    }
  }

  return {
    rosterStudentCount: studentIdSet.size,
    subscriptionDocsByProgramId,
    programmeSubDocs,
  };
}


