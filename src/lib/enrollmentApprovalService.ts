import {
  addDoc,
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
  type Firestore,
} from 'firebase/firestore';
import { db, getAllClientDatabases, getStandbyFirestore } from './firebase';
import { syncStudentAccessIndexEntryAcrossDbs } from './studentAccessIndex';
import {
  type ProgramDeliveryOption,
  type ProgramRecord,
  getProgramBreadcrumbs,
} from './programHierarchy';
import { resolveEnrolmentScope } from './learningPathwayEngine';
import { normalizeClassName, resolveStudentEducationStage } from './classes';
import { claimGlobalUsername, ensureUniqueGeneratedUsername } from './usernameRegistry';
import { invalidatePortalCacheByTag } from './portalDataCache';
import {
  classifyProgrammeBillingSource,
  isSchoolStudentRecord,
} from '../../api/_lib/billing-responsibility';

export interface ApproveEnrollmentRequestInput {
  request: any;
  selectedProgramIds: string[];
  optionalProgramIds?: string[];
  priorRecognisedProgramIds?: string[];
  deliveryType: ProgramDeliveryOption;
  agreedFee: number;
  assignedTutorId?: string;
  assignedTutorName?: string;
  programsMap: Map<string, ProgramRecord>;
  actorUid?: string;
  actorName?: string;
  actorEmail?: string;
}

export interface ApproveEnrollmentRequestResult {
  studentId: string;
  studentName: string;
  username: string;
  accessCode: string;
  sourceCollection: 'enrollment_requests' | 'student_requests';
  requestId: string;
  parentId: string | null;
  pathwayStatus: 'CONFIGURED' | 'PENDING_PROGRAMME_CONFIRMATION';
  displayProgramName: string;
  agreedFee: number;
}

function generateAccessCode(length = 7): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const arr = new Uint8Array(length);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < length; i += 1) {
      arr[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(arr, (b) => chars[b % chars.length]).join('');
}

function makeUsernameSeed(name: string, email: string, requestId: string): string {
  const cleanName = String(name || '').trim();
  const cleanEmailPrefix = String(email || '').split('@')[0] || '';
  const source = cleanName || cleanEmailPrefix || 'student';
  const base =
    source
      .normalize('NFKD')
      .replace(/[^a-zA-Z0-9]+/g, '')
      .toLowerCase()
      .slice(0, 18) || 'student';
  const suffix = String(requestId || '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .slice(-5)
    .toLowerCase();
  return suffix ? `${base}_${suffix}` : base;
}

function normalizeSubjectList(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw
      .map((item) => String(item ?? '').trim())
      .filter(Boolean);
  }
  if (typeof raw === 'string') {
    return raw
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}

async function resolveSourceRequest(
  request: any
): Promise<{
  sourceCollection: 'enrollment_requests' | 'student_requests';
  mergedRequest: any;
  existsInAlternatePending: boolean;
}> {
  const requestId = String(request?.id || '').trim();
  const explicitType = String(request?.reqType || request?.requestCollection || '').trim().toLowerCase();

  let enrollmentSnapData: Record<string, any> | null = null;
  let studentReqSnapData: Record<string, any> | null = null;

  if (requestId) {
    const [enrSnap, stdSnap] = await Promise.all([
      getDoc(doc(db, 'enrollment_requests', requestId)).catch(() => null),
      getDoc(doc(db, 'student_requests', requestId)).catch(() => null),
    ]);
    if (enrSnap?.exists()) enrollmentSnapData = enrSnap.data() || {};
    if (stdSnap?.exists()) studentReqSnapData = stdSnap.data() || {};
  }

  let sourceCollection: 'enrollment_requests' | 'student_requests';
  if (explicitType === 'student_request' || explicitType === 'student_requests') {
    sourceCollection =
      studentReqSnapData || !enrollmentSnapData ? 'student_requests' : 'enrollment_requests';
  } else if (explicitType === 'enrollment' || explicitType === 'enrollment_requests') {
    sourceCollection =
      enrollmentSnapData || !studentReqSnapData ? 'enrollment_requests' : 'student_requests';
  } else if (enrollmentSnapData) {
    sourceCollection = 'enrollment_requests';
  } else if (studentReqSnapData) {
    sourceCollection = 'student_requests';
  } else {
    sourceCollection =
      request?.parentId || request?.parentEmail || request?.studentName
        ? 'enrollment_requests'
        : 'student_requests';
  }

  const authoritativeData =
    sourceCollection === 'enrollment_requests' ? enrollmentSnapData : studentReqSnapData;
  const alternateData =
    sourceCollection === 'enrollment_requests' ? studentReqSnapData : enrollmentSnapData;

  const existsInAlternatePending = Boolean(
    alternateData &&
      String(alternateData.status || '').trim().toLowerCase() === 'pending'
  );

  return {
    sourceCollection,
    mergedRequest: {
      ...(authoritativeData || {}),
      ...(request || {}),
      id: requestId,
    },
    existsInAlternatePending,
  };
}

async function resolveParentUid(
  req: any,
  normalizedParentEmail: string
): Promise<string | null> {
  const directUid = String(req.parentId || req.parentUid || '').trim();
  if (directUid) return directUid;
  if (!normalizedParentEmail) return null;

  try {
    const usersSnap = await getDocs(
      query(collection(db, 'users'), where('email', '==', normalizedParentEmail), limit(3))
    );
    const parentUserDoc =
      usersSnap.docs.find((d) => String(d.data()?.role || '').toLowerCase() === 'parent') ||
      usersSnap.docs[0];
    if (parentUserDoc) return parentUserDoc.id;
  } catch {
    // non-fatal lookup fallback
  }

  try {
    const parentsSnap = await getDocs(
      query(collection(db, 'parents'), where('email', '==', normalizedParentEmail), limit(1))
    );
    if (!parentsSnap.empty) return parentsSnap.docs[0].id;
  } catch {
    // non-fatal lookup fallback
  }

  return null;
}

/**
 * Authoritatively approves a parent-submitted child enrollment request (`enrollment_requests`)
 * or legacy student registration request (`student_requests`):
 * 1. Resolves the configured recursive programme pathway & pricing arrangement.
 * 2. Creates/activates the student record in `students` and `individualStudents` with username & access code.
 * 3. Links the child to the parent's `parents/{parentId}` and `users/{parentId}` records.
 * 4. Marks the originating request document as `approved` so it leaves the pending queue and updates Parent Dashboard.
 * 5. Records prior learning recognitions, sends a parent notification, logs activity, and invalidates portal caches.
 */
export async function approveStudentEnrollmentRequest(
  input: ApproveEnrollmentRequestInput
): Promise<ApproveEnrollmentRequestResult> {
  const rawRequest = input.request;
  const requestId = String(rawRequest?.id || '').trim();
  if (!requestId) {
    throw new Error('Cannot approve enrollment: missing request ID.');
  }

  const { sourceCollection, mergedRequest: req, existsInAlternatePending } =
    await resolveSourceRequest(rawRequest);

  const studentName = String(
    req.studentName || req.fullName || req.name || 'Student'
  ).trim();
  const parentEmail = String(
    req.parentEmail || (sourceCollection === 'enrollment_requests' ? req.email : '') || ''
  )
    .trim()
    .toLowerCase();
  const studentEmail = String(
    req.studentEmail || (sourceCollection === 'student_requests' ? req.email : '') || ''
  )
    .trim()
    .toLowerCase();
  const parentName = String(req.parentName || req.guardianName || '').trim();
  const parentId = await resolveParentUid(req, parentEmail);

  const isParentEnrollment =
    sourceCollection === 'enrollment_requests' || Boolean(parentId) || Boolean(parentEmail);

  const existingLinkedStudentId = String(
    req.studentId || req.linkedStudentId || req.studentDocId || ''
  ).trim();
  const studentRecordId =
    existingLinkedStudentId ||
    (sourceCollection === 'enrollment_requests' ? `enr_${requestId}` : `std_${requestId}`);

  // Check if a student doc already exists so we preserve any existing credentials if re-approved
  const [existingIndivSnap, existingStudentSnap] = await Promise.all([
    getDoc(doc(db, 'individualStudents', studentRecordId)).catch(() => null),
    getDoc(doc(db, 'students', studentRecordId)).catch(() => null),
  ]);
  const existingStudentData = {
    ...(existingStudentSnap?.exists() ? existingStudentSnap.data() : {}),
    ...(existingIndivSnap?.exists() ? existingIndivSnap.data() : {}),
  } as Record<string, any>;

  const accessCode =
    String(existingStudentData.accessCode || req.accessCode || '').trim() ||
    generateAccessCode();

  const existingUsername = String(
    existingStudentData.username || req.username || ''
  ).trim();
  const username = existingUsername
    ? existingUsername
    : await ensureUniqueGeneratedUsername(
        makeUsernameSeed(studentName, studentEmail || parentEmail, requestId),
        [studentRecordId, String(req.firebaseUid || req.studentUid || '').trim()].filter(Boolean)
      );

  // Resolve recursive programme pathway
  const selectedProgramIds = Array.from(
    new Set((input.selectedProgramIds || []).filter((id) => Boolean(id) && input.programsMap.has(id)))
  );
  const optionalProgramIds = Array.from(
    new Set((input.optionalProgramIds || []).filter((id) => Boolean(id) && input.programsMap.has(id)))
  );
  const priorRecognisedProgramIds = Array.from(
    new Set(
      (input.priorRecognisedProgramIds || []).filter((id) => Boolean(id) && input.programsMap.has(id))
    )
  );

  const scope = resolveEnrolmentScope(selectedProgramIds, input.programsMap, {
    optionalProgramIds,
  });

  const pathwayStatus: 'CONFIGURED' | 'PENDING_PROGRAMME_CONFIRMATION' =
    scope.selectedNodes.length > 0 ? 'CONFIGURED' : 'PENDING_PROGRAMME_CONFIRMATION';

  const rootIds = scope.enrolledRootPrograms.map((r) => r.id);
  const rootTitles = scope.enrolledRootPrograms.map((r) => r.title);
  const selectedNodeIds = scope.selectedNodes.map((n) => n.id);
  const selectedTitles = scope.selectedNodes.map((n) => n.title);
  const assignedUnitIds = scope.assignedLearningUnits.map((u) => u.id);
  const assignedUnitTitles = scope.assignedLearningUnits.map((u) => u.title);

  const existingIsSchoolStudent = Boolean(
    existingStudentData && Object.keys(existingStudentData).length > 0 && isSchoolStudentRecord(existingStudentData)
  );
  const approvedProgrammeBillingSource = isParentEnrollment
    ? 'PARENT_FUNDED'
    : 'STUDENT_SELF_FUNDED';

  const enrolledProgramsMetadata = scope.selectedNodes.map((node) => {
    const breadcrumbs = getProgramBreadcrumbs(node.id, input.programsMap);
    return {
      programId: node.id,
      title: node.title,
      breadcrumbPath: breadcrumbs.map((b) => b.title).join(' › '),
      nodeType: node.nodeType,
      rootProgramId: node.rootProgramId || node.id,
      deliveryType: input.deliveryType,
      billingResponsibility: approvedProgrammeBillingSource,
      parentSelected: isParentEnrollment,
      enrolledByParent: isParentEnrollment,
      source: sourceCollection === 'enrollment_requests' ? 'parent_enrollment' : 'student_request',
      ...(isParentEnrollment ? { parentId: parentId || null } : {}),
    };
  });

  const fallbackPlan = String(req.plan || req.chosenProgram || req.programName || '').trim();
  const displayProgramName =
    selectedTitles.length > 0
      ? selectedTitles.join(', ')
      : fallbackPlan || 'Pending Programme Confirmation';

  const requestSubjects = normalizeSubjectList(req.subjects);
  const combinedSubjects =
    assignedUnitTitles.length > 0
      ? assignedUnitTitles.slice(0, 12)
      : requestSubjects.length > 0
      ? requestSubjects
      : selectedTitles;

  const isIndependentStudent = !isParentEnrollment;
  const rawGradeInput =
    req.educationLevel || req.class || req.grade || req.studentClass || req.studentAge;
  const canonicalClass = isIndependentStudent
    ? resolveStudentEducationStage(rawGradeInput, {
        isIndependent: true,
        fallback: 'University / Undergraduate',
      })
    : normalizeClassName(rawGradeInput, 'Grade 1');

  const agreedFee = Number.isFinite(Number(input.agreedFee))
    ? Math.max(0, Number(input.agreedFee))
    : 0;

  const pricingArrangement = {
    mode: input.deliveryType === 'PRIVATE_MENTORSHIP' ? ('PRIVATE_MENTORSHIP' as const) : ('PUBLIC_GROUP' as const),
    amount: agreedFee,
    currency: 'NGN',
    billingCycle: 'per term',
  };

  const assignedTutorId = String(input.assignedTutorId || req.assignedTutorId || '').trim();
  const assignedTutorName = String(input.assignedTutorName || req.assignedTutorName || '').trim();

  const tutorFields = assignedTutorId
    ? {
        assignedTutorId,
        tutorId: assignedTutorId,
        ...(assignedTutorName
          ? { assignedTutorName, tutorName: assignedTutorName }
          : {}),
      }
    : {};

  const studentFirebaseUid = String(
    existingStudentData.firebaseUid || req.firebaseUid || req.studentUid || ''
  ).trim();

  // If this is an existing SCHOOL student receiving an additional PARENT_FUNDED programme,
  // strictly preserve school affiliation, school-sponsored core programme fields, and billing responsibility!
  const preservedExistingMeta: any[] = Array.isArray(existingStudentData.enrolledProgramsMetadata)
    ? existingStudentData.enrolledProgramsMetadata.map((item: any) =>
        item && typeof item === 'object'
          ? {
              ...item,
              billingResponsibility: classifyProgrammeBillingSource(item, existingStudentData),
            }
          : item
      )
    : [];
  const existingMetaIds = new Set(
    preservedExistingMeta.map((m: any) => String(m?.programId || m?.id || '').trim()).filter(Boolean)
  );
  const mergedProgramsMetadata = existingIsSchoolStudent
    ? [
        ...preservedExistingMeta,
        ...enrolledProgramsMetadata.filter((m) => !existingMetaIds.has(String(m.programId || '').trim())),
      ]
    : enrolledProgramsMetadata;

  const existingRootIds: string[] = Array.isArray(existingStudentData.enrolledRootProgramIds)
    ? existingStudentData.enrolledRootProgramIds
    : [];
  const existingRootTitles: string[] = Array.isArray(existingStudentData.enrolledRootProgramTitles)
    ? existingStudentData.enrolledRootProgramTitles
    : [];
  const existingSelectedIds: string[] = Array.isArray(existingStudentData.selectedProgramIds)
    ? existingStudentData.selectedProgramIds
    : [];
  const existingAssignedIds: string[] = Array.isArray(existingStudentData.assignedProgramIds)
    ? existingStudentData.assignedProgramIds
    : [];
  const existingEnrolledTitles: string[] = Array.isArray(existingStudentData.enrolledPrograms)
    ? existingStudentData.enrolledPrograms
        .map((p: any) => (typeof p === 'string' ? p : String(p?.title || p?.name || p?.programName || '').trim()))
        .filter(Boolean)
    : [];
  const existingStructuredPrograms: any[] = Array.isArray(existingStudentData.enrolledPrograms)
    ? existingStudentData.enrolledPrograms
        .filter((p: any) => p && typeof p === 'object')
        .map((p: any) => ({
          ...p,
          billingResponsibility: classifyProgrammeBillingSource(p, existingStudentData),
        }))
    : [];

  const mergedEnrolledPrograms = existingIsSchoolStudent
    ? existingStructuredPrograms.length > 0
      ? [
          ...existingStructuredPrograms,
          ...enrolledProgramsMetadata
            .filter(
              (m) =>
                !existingStructuredPrograms.some(
                  (ep: any) => String(ep.programId || ep.id || '').trim() === String(m.programId || '').trim()
                )
            )
            .map((m) => ({
              ...m,
              fee: agreedFee,
              tuitionFee: agreedFee,
              paymentStatus: 'UNPAID',
            })),
        ]
      : Array.from(new Set([...existingEnrolledTitles, ...selectedTitles]))
    : selectedTitles;

  const sharedStudentPayload: Record<string, any> = {
    fullName: studentName,
    name: studentName,
    username,
    email: studentEmail,
    phone: String(req.phone || existingStudentData.phone || '').trim(),
    parentPhone: String(req.parentPhone || existingStudentData.parentPhone || '').trim(),
    parentId: parentId || existingStudentData.parentId || null,
    parentUid: parentId || existingStudentData.parentUid || null,
    parentEmail: parentEmail || existingStudentData.parentEmail || '',
    parentName: parentName || existingStudentData.parentName || '',
    studentDocId: studentRecordId,
    linkedStudentId: studentRecordId,
    isIndependent: existingIsSchoolStudent ? false : isIndependentStudent,
    ...(existingIsSchoolStudent
      ? {
          studentType: 'school',
          registrationType: 'school',
          billingResponsibility: 'SCHOOL_FUNDED',
          schoolId: existingStudentData.schoolId || '',
          schoolName: existingStudentData.schoolName || '',
          managedByParent: true,
          parentCanMonitor: true,
          parentCanPayOutsideServices: true,
        }
      : {
          registrationType: isParentEnrollment ? 'parent' : 'individual',
          billingResponsibility: approvedProgrammeBillingSource,
        }),
    registrationSource: existingIsSchoolStudent
      ? existingStudentData.registrationSource || 'school'
      : sourceCollection === 'enrollment_requests'
        ? 'parent-enrollment'
        : 'student-request',
    enrollmentRequestId: requestId,
    class: existingIsSchoolStudent
      ? existingStudentData.class || canonicalClass
      : canonicalClass,
    grade: existingIsSchoolStudent
      ? existingStudentData.grade || canonicalClass
      : canonicalClass,
    ...(req.educationLevel ? { educationLevel: canonicalClass } : {}),
    accessCode,
    status: 'ACTIVE',
    accountStatus: 'ACTIVE',
    portalAccessEnabled: true,
    portalAccessStatus: 'active',
    approvalStatus: 'approved',
    // Programme pathway & scope (never wipe school core programmes!)
    pathwayStatus,
    enrolledRootProgramIds: existingIsSchoolStudent
      ? Array.from(new Set([...existingRootIds, ...rootIds]))
      : rootIds,
    enrolledRootProgramTitles: existingIsSchoolStudent
      ? Array.from(new Set([...existingRootTitles, ...rootTitles]))
      : rootTitles,
    enrolledSeriesIds: scope.enrolledSeriesIds,
    selectedProgramIds: existingIsSchoolStudent
      ? Array.from(new Set([...existingSelectedIds, ...selectedNodeIds]))
      : selectedNodeIds,
    assignedProgramIds: existingIsSchoolStudent
      ? Array.from(new Set([...existingAssignedIds, ...assignedUnitIds]))
      : assignedUnitIds,
    assignedTrackIds: existingIsSchoolStudent
      ? Array.from(new Set([...existingSelectedIds, ...selectedNodeIds]))
      : selectedNodeIds,
    optionalProgramIds,
    priorRecognisedProgramIds,
    enrolledPrograms: mergedEnrolledPrograms,
    enrolledProgramsMetadata: mergedProgramsMetadata,
    ...(existingIsSchoolStudent
      ? {
          // Keep core school-sponsored programme identity & billing intact
          programId: existingStudentData.programId || selectedNodeIds[0] || null,
          programName: existingStudentData.programName || selectedTitles[0] || fallbackPlan || null,
          plan: existingStudentData.plan || displayProgramName,
          track: existingStudentData.track || displayProgramName,
          subjects: Array.from(
            new Set([
              ...(Array.isArray(existingStudentData.subjects) ? existingStudentData.subjects : []),
              ...combinedSubjects,
            ])
          ),
        }
      : {
          programId: selectedNodeIds[0] || null,
          programName: selectedTitles[0] || fallbackPlan || null,
          plan: displayProgramName,
          track: displayProgramName,
          subjects: combinedSubjects,
          deliveryType: input.deliveryType,
          // Pricing / billing
          pricingArrangement,
          agreedFee,
          approvedFee: agreedFee,
          tuitionFee: agreedFee,
          amount: agreedFee,
          billingModel: pricingArrangement.mode,
          paymentStatus: String(existingStudentData.paymentStatus || req.paymentStatus || 'UNPAID'),
        }),
    // Tutor assignment
    ...(existingIsSchoolStudent ? {} : tutorFields),
    approvedByUid: input.actorUid || 'admin',
    approvedByName: input.actorName || 'Administrator',
    approvedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...(existingStudentData.createdAt ? {} : { createdAt: serverTimestamp() }),
    ...(existingStudentData.registeredAt ? {} : { registeredAt: serverTimestamp() }),
  };

  // 1. Write active student record across both `students` and `individualStudents`
  const dbs = getAllClientDatabases();
  await Promise.all([
    ...dbs.flatMap((database: Firestore) => [
      setDoc(doc(database, 'students', studentRecordId), sharedStudentPayload, { merge: true }),
      setDoc(
        doc(database, 'individualStudents', studentRecordId),
        {
          ...sharedStudentPayload,
          firebaseUid: studentFirebaseUid || null,
        },
        { merge: true }
      ),
    ]),
    syncStudentAccessIndexEntryAcrossDbs(db, getStandbyFirestore(), studentRecordId, sharedStudentPayload),
  ]);

  // Mirror to `users/{studentFirebaseUid}` only if the student has a real Firebase Auth account
  if (studentFirebaseUid) {
    await updateDoc(doc(db, 'users', studentFirebaseUid), {
      status: 'ACTIVE',
      accountStatus: 'ACTIVE',
      portalAccessEnabled: true,
      pathwayStatus,
      selectedProgramIds: selectedNodeIds,
      assignedProgramIds: assignedUnitIds,
      enrolledRootProgramIds: rootIds,
      track: displayProgramName,
      plan: displayProgramName,
      agreedFee,
      approvedFee: agreedFee,
      pricingArrangement,
      ...tutorFields,
      updatedAt: serverTimestamp(),
    }).catch(() => null);
  }

  // 2. Claim global username (non-fatal if already owned by this student)
  await claimGlobalUsername(username, {
    uid: studentFirebaseUid || studentRecordId,
    docId: studentRecordId,
    role: 'STUDENT',
    email: studentEmail || parentEmail,
    name: studentName,
  }).catch((err) => {
    console.warn('Global username claim notice during enrollment approval:', err);
  });

  // 3. Link child to parent's `parents/{parentId}` and `users/{parentId}` documents
  if (parentId) {
    await Promise.all([
      setDoc(
        doc(db, 'parents', parentId),
        {
          children: arrayUnion(studentRecordId),
          linkedStudentIds: arrayUnion(studentRecordId),
          ...(parentEmail ? { email: parentEmail } : {}),
          ...(parentName ? { fullName: parentName, name: parentName } : {}),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      ).catch((err) => {
        console.warn('Could not update parents/{parentId} children array:', err);
      }),
      updateDoc(doc(db, 'users', parentId), {
        children: arrayUnion(studentRecordId),
        linkedStudentIds: arrayUnion(studentRecordId),
        updatedAt: serverTimestamp(),
      }).catch(() => null),
    ]);
  }

  // 4. Mark the originating request document as approved (critical so it leaves pending queue!)
  const requestApprovalUpdate: Record<string, any> = {
    status: 'approved',
    approvalStatus: 'approved',
    studentId: studentRecordId,
    linkedStudentId: studentRecordId,
    studentDocId: studentRecordId,
    username,
    accessCode,
    pathwayStatus,
    enrolledRootProgramIds: rootIds,
    selectedProgramIds: selectedNodeIds,
    assignedProgramIds: assignedUnitIds,
    optionalProgramIds,
    priorRecognisedProgramIds,
    deliveryType: input.deliveryType,
    programId: selectedNodeIds[0] || null,
    programName: selectedTitles[0] || fallbackPlan || null,
    plan: displayProgramName,
    track: displayProgramName,
    agreedFee,
    approvedFee: agreedFee,
    tuitionFee: agreedFee,
    amount: agreedFee,
    pricingArrangement,
    ...tutorFields,
    approvedByUid: input.actorUid || 'admin',
    approvedByName: input.actorName || 'Administrator',
    approvedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  await setDoc(doc(db, sourceCollection, requestId), requestApprovalUpdate, { merge: true });

  // If a duplicate pending doc with the same ID existed in the alternate collection, approve it too
  if (existsInAlternatePending) {
    const alternateCollection =
      sourceCollection === 'enrollment_requests' ? 'student_requests' : 'enrollment_requests';
    await setDoc(doc(db, alternateCollection, requestId), requestApprovalUpdate, {
      merge: true,
    }).catch(() => null);
  }

  // 5. Record any prior learning recognitions selected during approval
  if (priorRecognisedProgramIds.length > 0) {
    await Promise.all(
      priorRecognisedProgramIds.map((programId) => {
        const program = input.programsMap.get(programId);
        const breadcrumbs = getProgramBreadcrumbs(programId, input.programsMap);
        const recognitionDocId = `${studentRecordId}_${programId}`;
        return setDoc(
          doc(db, 'priorLearningRecognitions', recognitionDocId),
          {
            studentId: studentRecordId,
            studentName,
            enrolmentId: requestId,
            programId,
            programTitle: program?.title || programId,
            programPath: breadcrumbs.map((b) => b.title).join(' › '),
            status: 'APPROVED',
            recognitionType: 'PRIOR_COMPLETION',
            evidenceReference: 'Verified during administrative enrollment approval',
            verificationNotes: 'Marked as prior learning completed during pathway setup.',
            requestedByUid: input.actorUid || 'admin',
            requestedByName: input.actorName || 'Administrator',
            requestedByRole: 'ADMIN',
            verifiedByUid: input.actorUid || 'admin',
            verifiedByName: input.actorName || 'Administrator',
            verifiedByRole: 'ADMIN',
            requestedAt: serverTimestamp(),
            verifiedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ).catch(() => null);
      })
    );
  }

  // 6. Send parent notification (non-fatal)
  if (parentId) {
    await addDoc(collection(db, 'notifications'), {
      recipientUid: parentId,
      userId: parentId,
      targetRole: 'parent',
      audience: 'parent',
      type: 'enrollment_approved',
      category: 'enrollment',
      title: `Enrolment Approved: ${studentName}`,
      message: `${studentName}'s enrolment in ${displayProgramName} has been approved and activated. Username: @${username} • Access Code: ${accessCode}.`,
      studentId: studentRecordId,
      studentName,
      enrollmentRequestId: requestId,
      read: false,
      isRead: false,
      createdAt: serverTimestamp(),
    }).catch(() => null);
  }

  // 7. Write audit activity log (non-fatal)
  await addDoc(collection(db, 'activityLogs'), {
    actorId: input.actorUid || 'admin',
    actorName: input.actorName || 'Administrator',
    actorEmail: input.actorEmail || '',
    action: 'STUDENT_ENROLLMENT_APPROVED',
    targetId: studentRecordId,
    targetType: 'student',
    timestamp: serverTimestamp(),
    metadata: {
      requestId,
      sourceCollection,
      studentName,
      parentId,
      parentEmail,
      username,
      selectedProgramIds: selectedNodeIds,
      pathwayStatus,
      agreedFee,
      assignedTutorId: assignedTutorId || null,
    },
  }).catch(() => null);

  // 8. Invalidate relevant portal caches so dashboards reflect the approval immediately
  invalidatePortalCacheByTag('admin_dashboard');
  invalidatePortalCacheByTag('parent_dashboard');
  invalidatePortalCacheByTag('parent');
  invalidatePortalCacheByTag('students');
  invalidatePortalCacheByTag('enrollments');

  return {
    studentId: studentRecordId,
    studentName,
    username,
    accessCode,
    sourceCollection,
    requestId,
    parentId,
    pathwayStatus,
    displayProgramName,
    agreedFee,
  };
}
