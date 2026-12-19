import type { Handler } from "@netlify/functions";
import { adminAuth, adminDb, applyRequestDatabaseHeader } from "../../api/_lib/firebase-admin";
import {
  calculateCustomerCharge,
  computeStudentProgrammePayableAmount,
  getFeePolicy,
  getPaymentConfig,
  getUserRecord,
  normaliseRole,
  isActiveRecord,
  isPartiallyPaidStatus,
  PAYABLE_PROGRAMME_ENROLLMENT_STATUSES,
  resolveTrustedStudentFeeAndTutor,
  PaymentPlan,
} from "../../api/_lib/billing";
import {
  buildPaystackInitializePayload,
  computeCheckoutIdempotencyKey,
  detectPaystackKeyEnvironment,
  generatePaystackTransactionReference,
  validatePaymentPolicyAcceptance,
  type PaystackAttemptRecord,
} from "../../api/_lib/paystack-policy";
import {
  checkIndividualStudentPaymentGates,
  isSelfRegisteredIndividualStudentRecord,
} from "../../api/_lib/individual-onboarding";
import {
  computeSchoolProgrammeCheckoutSelection,
  loadSchoolRosterCountAndProgrammeSubs,
  type SchoolProgrammeAllocationItem,
} from "../../api/_lib/school-programme-entitlement";
import {
  classifyProgrammeBillingSource,
  doesChildSubCoverProgramme,
  doesStudentDocBelongToParentStrict,
  isSubscriptionRecordCurrentlyCovered,
  selectPreferredStudentSubscription,
} from "../../api/_lib/billing-responsibility";

const tokenFromEvent = (event: any) => {
  const h = event.headers?.authorization || event.headers?.Authorization || "";
  return h.startsWith("Bearer ") ? h.slice(7) : "";
};

const json = (statusCode: number, body: Record<string, unknown>) => ({
  statusCode,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  body: JSON.stringify(body),
});

const ACTIVE_CHECKOUT_REUSE_WINDOW_MS = 15 * 60 * 1000;

function resolveCanonicalOrigin(event: any): string {
  const configured = String(process.env.PUBLIC_APP_URL || process.env.URL || "").trim();
  const originHeader = String(event.headers?.origin || event.headers?.Origin || "").trim();
  const hostHeader = String(
    event.headers?.["x-forwarded-host"] || event.headers?.host || ""
  ).trim();
  const protoHeader = String(event.headers?.["x-forwarded-proto"] || "https").trim();

  const candidates = [
    configured,
    originHeader,
    hostHeader ? `${protoHeader}://${hostHeader}` : "",
  ];

  for (const raw of candidates) {
    if (!raw) continue;
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === "https:" || parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1") {
        return parsed.origin;
      }
    } catch {
      // Try next candidate
    }
  }
  return "";
}

async function verifyParentOwnsStudent(
  studentId: string,
  parentUid: string,
  parentEmail?: string
): Promise<Record<string, any> | null> {
  if (!studentId) return null;
  const emailNorm = String(parentEmail || "").trim().toLowerCase();

  for (const colName of ["individualStudents", "students"]) {
    const snap = await adminDb.collection(colName).doc(studentId).get();
    if (!snap.exists) continue;
    const data = snap.data() || {};
    const sParentId = String(
      data.parentId || data.parentUid || data.parentUserId || data.guardianId || ""
    ).trim();
    const owned = doesStudentDocBelongToParentStrict(data, parentUid);
    if (!owned) {
      throw new Error("FORBIDDEN_STUDENT_ACCESS");
    }
    return { id: snap.id, ...data };
  }

  return null;
}

async function isStudentTargetAlreadyCoveredForCheckout(params: {
  studentDoc: Record<string, any>;
  parentUid?: string;
  matchedEnrData?: Record<string, any> | null;
  matchedProgEntry?: Record<string, any> | null;
  programId?: string;
  now?: Date;
}): Promise<boolean> {
  const now = params.now || new Date();
  const sDoc = params.studentDoc || {};
  const sId = String(sDoc.id || "").trim();
  const sFbUid = String(sDoc.firebaseUid || "").trim();
  const parentUid = String(params.parentUid || sDoc.parentId || sDoc.parentUid || "").trim();
  const matchedEnr = params.matchedEnrData || null;
  const matchedProg = params.matchedProgEntry || null;

  if (matchedEnr && isSubscriptionRecordCurrentlyCovered(matchedEnr, now)) {
    return true;
  }

  const candidateSubIds = Array.from(
    new Set(
      [
        matchedEnr ? `prog_enr_${matchedEnr.id}` : "",
        parentUid && sId ? `parent_${parentUid}_child_${sId}` : "",
        parentUid && sFbUid ? `parent_${parentUid}_child_${sFbUid}` : "",
        sId ? `student_${sId}` : "",
        sFbUid ? `student_${sFbUid}` : "",
      ].filter(Boolean)
    )
  );

  const [subSnaps, userSnap] = await Promise.all([
    Promise.all(
      candidateSubIds.map((sid) => adminDb.collection("billingSubscriptions").doc(sid).get().catch(() => null))
    ),
    sFbUid
      ? adminDb.collection("users").doc(sFbUid).get().catch(() => null)
      : Promise.resolve(null),
  ]);

  const subsMap = new Map<string, any>();
  for (const snap of subSnaps) {
    if (snap?.exists) {
      subsMap.set(snap.id, { id: snap.id, ...(snap.data() || {}) });
    }
  }

  if (matchedEnr) {
    const enrSub = subsMap.get(`prog_enr_${matchedEnr.id}`);
    if (enrSub) {
      return isSubscriptionRecordCurrentlyCovered(enrSub, now);
    }
  }

  const childLevelSubs = Array.from(subsMap.values()).filter(
    (s) => !String(s.id || "").startsWith("prog_enr_")
  );
  const preferredChildSub = selectPreferredStudentSubscription(childLevelSubs, now);
  const childUserBilling = userSnap?.exists ? userSnap.data()?.billing || null : null;

  const targetProgramme =
    matchedEnr ||
    matchedProg ||
    (params.programId ? { programId: params.programId } : null);

  if (preferredChildSub) {
    if (matchedEnr) {
      return doesChildSubCoverProgramme(preferredChildSub, matchedEnr, now);
    }
    return doesChildSubCoverProgramme(preferredChildSub, targetProgramme, now);
  }

  if (matchedProg && isSubscriptionRecordCurrentlyCovered(matchedProg, now)) {
    return true;
  }

  if (
    !matchedEnr &&
    (isSubscriptionRecordCurrentlyCovered(sDoc, now) ||
      isSubscriptionRecordCurrentlyCovered(childUserBilling, now))
  ) {
    return true;
  }

  return false;
}

/**
 * Checks for an existing active checkout attempt with the same deterministic
 * idempotency key within the reuse window (15 minutes) to prevent duplicate
 * Paystack checkouts from double-clicks, network retries, or page refreshes.
 */
async function findReusableActiveAttempt(params: {
  idempotencyKey: string;
  userId: string;
  expectedAmountKobo: number;
  nowMs?: number;
}): Promise<PaystackAttemptRecord | null> {
  const nowMs = params.nowMs ?? Date.now();
  try {
    const snap = await adminDb
      .collection("paystackPaymentAttempts")
      .where("idempotencyKey", "==", params.idempotencyKey)
      .limit(5)
      .get();

    if (snap.empty) return null;

    const candidates = snap.docs
      .map((d) => d.data() as PaystackAttemptRecord)
      .filter((att) => {
        if (!att || att.userId !== params.userId) return false;
        if (att.expectedAmountKobo !== params.expectedAmountKobo) return false;
        if (att.status !== "PENDING" && att.status !== "INITIATED") return false;
        if (!att.authorizationUrl || !att.reference) return false;
        const initMs = new Date(att.initializedAt || 0).getTime();
        if (!Number.isFinite(initMs) || nowMs - initMs > ACTIVE_CHECKOUT_REUSE_WINDOW_MS) {
          return false;
        }
        return true;
      })
      .sort(
        (a, b) =>
          new Date(b.initializedAt || 0).getTime() - new Date(a.initializedAt || 0).getTime()
      );

    return candidates[0] || null;
  } catch {
    return null;
  }
}

function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    const cleaned: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        cleaned[k] = stripUndefinedDeep(v);
      }
    }
    return cleaned as T;
  }
  return value;
}

/**
 * Atomically reserves a unique application-owned transaction reference in
 * `paystackPaymentAttempts/{reference}` BEFORE calling Paystack `/transaction/initialize`.
 * Retries up to 3 times if an extremely improbable reference collision occurs.
 */
async function reservePaystackAttemptAtomically(
  buildRecord: (reference: string, nowIso: string) => PaystackAttemptRecord
): Promise<PaystackAttemptRecord> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const now = new Date();
    const reference = generatePaystackTransactionReference(now);
    const record = stripUndefinedDeep(buildRecord(reference, now.toISOString()));
    const attemptRef = adminDb.collection("paystackPaymentAttempts").doc(reference);
    const paymentRef = adminDb.collection("payments").doc(reference);

    try {
      await adminDb.runTransaction(async (tx) => {
        const [existingAttempt, existingPayment] = await Promise.all([
          tx.get(attemptRef),
          tx.get(paymentRef),
        ]);
        if (existingAttempt.exists || existingPayment.exists) {
          throw new Error("REFERENCE_COLLISION");
        }
        tx.create(attemptRef, record);
      });
      return record;
    } catch (err: any) {
      if (err instanceof Error && err.message === "REFERENCE_COLLISION" && attempt < 2) {
        continue;
      }
      throw err;
    }
  }
  throw new Error("Unable to reserve unique payment reference.");
}

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader(event.headers as any);
  if (event.httpMethod !== "POST") return json(405, { error: "Method Not Allowed" });
  try {
    const secretKey = String(process.env.PAYSTACK_SECRET_KEY || "").trim();
    const keyEnv = detectPaystackKeyEnvironment(secretKey);
    if (keyEnv === "unconfigured" || keyEnv === "invalid") {
      return json(503, {
        error: "Paystack server key is not configured yet. Add a valid PAYSTACK_SECRET_KEY in the deployment environment.",
      });
    }

    const token = tokenFromEvent(event);
    if (!token) return json(401, { error: "Authentication required." });
    const decoded = await adminAuth.verifyIdToken(token);
    const user = await getUserRecord(decoded.uid, decoded.email);
    const actualRole = normaliseRole(user.role);
    if (!isActiveRecord(user)) {
      return json(403, { error: "Your account is not active." });
    }

    const body = JSON.parse(event.body || "{}");

    // Mandatory payment & fee policy acceptance validation before Paystack redirection
    const policyValidation = validatePaymentPolicyAcceptance(body);
    if (!policyValidation.valid) {
      return json(400, { error: policyValidation.error });
    }

    const requestedRole = body.role ? normaliseRole(body.role) : actualRole;
    if (requestedRole !== actualRole) {
      return json(403, { error: "Your account role cannot start this payment." });
    }
    if (!["parent", "school", "student"].includes(actualRole)) {
      return json(403, {
        error: "Only school, parent and student accounts can initialize tuition payments.",
      });
    }

    const config = await getPaymentConfig();

    // =========================================================================
    // DEDICATED SELF-FUNDED STUDENT PROGRAMME ENROLMENT CHECKOUT BRANCH
    // =========================================================================
    const programmeEnrollmentId = String(body.programmeEnrollmentId || "").trim();
    if (actualRole === "student" && programmeEnrollmentId) {
      const parentIdOnUser = String((user as any).parentId || (user as any).parentUid || "").trim();
      if (parentIdOnUser) {
        return json(403, {
          error: "Parent-managed child accounts cannot initialize self-funded student payments.",
        });
      }

      const enrollSnap = await adminDb
        .collection("programme_enrollments")
        .doc(programmeEnrollmentId)
        .get();
      if (!enrollSnap.exists) {
        return json(404, { error: "Programme enrolment was not found." });
      }
      const enrollment = enrollSnap.data() || {};

      if (String(enrollment.studentUid || "").trim() !== decoded.uid) {
        return json(403, { error: "This programme enrolment does not belong to your account." });
      }
      if (String(enrollment.billingResponsibility || "") !== "STUDENT_SELF_FUNDED") {
        return json(403, {
          error: "Only self-funded student programme enrolments can be paid from the student billing center.",
        });
      }

      // Enforce approval + signed agreement + issued invoice + unpaid gates for self-registered individual students
      const studentDocIdForGate = String((user as any).studentDocId || decoded.uid).trim();
      const studentRequestIdForGate = String((user as any).studentRequestId || "").trim();
      const [indSnapForGate, reqSnapForGate] = await Promise.all([
        adminDb.collection("individualStudents").doc(studentDocIdForGate).get().catch(() => null),
        studentRequestIdForGate
          ? adminDb.collection("student_requests").doc(studentRequestIdForGate).get().catch(() => null)
          : Promise.resolve(null),
      ]);
      const gateResult = checkIndividualStudentPaymentGates({
        userDoc: user as Record<string, any>,
        studentDoc: indSnapForGate?.exists ? (indSnapForGate.data() as Record<string, any>) : null,
        requestDoc: reqSnapForGate?.exists ? (reqSnapForGate.data() as Record<string, any>) : null,
        enrollmentDoc: enrollment,
      });
      if (!gateResult.allowed) {
        return json(403, {
          error: gateResult.message,
          code: gateResult.code,
        });
      }

      // Per-programme electronic agreement gate (blocks Paystack checkout until signed)
      if (
        enrollment.requiresAgreement === true &&
        String(enrollment.agreementStatus || "").toLowerCase() !== "signed"
      ) {
        return json(403, {
          error:
            "Please review and electronically sign your programme agreement before proceeding to payment.",
          code: "PROGRAMME_AGREEMENT_REQUIRED",
        });
      }

      const enrollmentStatus = String(enrollment.enrollmentStatus || "").toUpperCase();
      if (
        !PAYABLE_PROGRAMME_ENROLLMENT_STATUSES.includes(
          enrollmentStatus as (typeof PAYABLE_PROGRAMME_ENROLLMENT_STATUSES)[number]
        )
      ) {
        return json(400, {
          error:
            enrollmentStatus === "PENDING_ADMIN_REVIEW"
              ? "This programme enrolment is awaiting administrator approval and fee assignment."
              : "This programme enrolment is not currently eligible for payment.",
        });
      }

      const requestedOption = String(body.paymentOption || "full")
        .trim()
        .toLowerCase() as "full" | "deposit" | "balance" | "renewal";

      const billingType =
        String(enrollment.billingType || "").toUpperCase() === "RECURRING"
          ? "RECURRING"
          : "ONE_TIME";
      const validPaystackIntervals = new Set([
        "daily",
        "weekly",
        "monthly",
        "quarterly",
        "biannually",
        "annually",
      ]);
      const rawInterval = String(enrollment.billingInterval || "monthly").toLowerCase();
      const billingInterval =
        billingType === "RECURRING"
          ? validPaystackIntervals.has(rawInterval)
            ? rawInterval
            : "monthly"
          : null;

      if (billingType === "RECURRING" && body.recurringConsentAccepted !== true) {
        return json(400, {
          error:
            "Please confirm your consent to recurring automatic Paystack billing before proceeding.",
          code: "RECURRING_CONSENT_REQUIRED",
        });
      }

      const payable = computeStudentProgrammePayableAmount({
        enrollment,
        paymentOption: requestedOption,
      });

      if (!(payable.payableAmount > 0)) {
        return json(400, {
          error: "This programme enrolment has no outstanding payable balance.",
        });
      }

      const candidateEmails = [
        String(body.payerEmail || "").trim(),
        String(enrollment.studentEmail || "").trim(),
        String(decoded.email || (user as any).email || "").trim(),
      ];
      const validEmail = candidateEmails.find(
        (em) =>
          em.includes("@") &&
          !em.endsWith(".local") &&
          !em.endsWith(".invalid")
      );
      if (!validEmail) {
        return json(400, {
          error: "Please provide a valid personal email address for your Paystack payment receipt.",
        });
      }

      const origin = resolveCanonicalOrigin(event);
      if (!origin) {
        return json(500, { error: "Public application URL is not configured." });
      }

      const feePolicy = getFeePolicy(config, "student_self_funded");
      const charge = calculateCustomerCharge(payable.payableAmount, feePolicy);
      const expectedAmountKobo = Math.round(charge.baseAmount * 100);
      const planId = `prog_enr_${String(enrollment.programId || programmeEnrollmentId)}`;
      const planName = String(enrollment.programTitle || "Self-Funded Programme");
      const invoiceId = String(enrollment.invoiceId || `inv_prog_${programmeEnrollmentId}`);

      // For recurring programmes, resolve or create a Paystack Plan (cached in paystackPlans)
      let paystackPlanCode: string | null = null;
      if (billingType === "RECURRING" && billingInterval) {
        const safeProgKey = String(enrollment.programId || programmeEnrollmentId)
          .replace(/[^A-Za-z0-9_-]/g, "_")
          .slice(0, 60);
        const planCacheKey = `${safeProgKey}_${expectedAmountKobo}_${billingInterval}_${keyEnv}`;
        const planCacheRef = adminDb.collection("paystackPlans").doc(planCacheKey);
        const cachedPlanSnap = await planCacheRef.get().catch(() => null);
        if (cachedPlanSnap?.exists && cachedPlanSnap.data()?.planCode) {
          paystackPlanCode = String(cachedPlanSnap.data()?.planCode);
        } else {
          const planCreateRes = await fetch("https://api.paystack.co/plan", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${secretKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              name: `${planName} (${billingInterval})`.slice(0, 120),
              interval: billingInterval,
              amount: expectedAmountKobo,
              currency: "NGN",
              ...(Number(enrollment.billingCycleCount || 0) > 0
                ? { invoice_limit: Math.floor(Number(enrollment.billingCycleCount)) }
                : {}),
            }),
          });
          const planCreateJson = (await planCreateRes.json().catch(() => ({}))) as any;
          if (!planCreateRes.ok || !planCreateJson?.status || !planCreateJson?.data?.plan_code) {
            return json(502, {
              error:
                planCreateJson?.message ||
                "Unable to create recurring billing plan with Paystack right now.",
            });
          }
          paystackPlanCode = String(planCreateJson.data.plan_code);
          await planCacheRef
            .set(
              {
                planKey: planCacheKey,
                planCode: paystackPlanCode,
                paystackPlanId: planCreateJson.data.id || null,
                programId: String(enrollment.programId || ""),
                programTitle: planName,
                amountMinorUnits: expectedAmountKobo,
                currency: "NGN",
                interval: billingInterval,
                environment: keyEnv,
                createdAt: new Date().toISOString(),
              },
              { merge: true }
            )
            .catch(() => undefined);
        }
      }

      const idempotencyKey = computeCheckoutIdempotencyKey({
        userId: decoded.uid,
        billingRole: "student",
        billingContext: "STUDENT_PROGRAMME_ENROLLMENT",
        targetId: programmeEnrollmentId,
        planId,
        expectedAmountKobo,
        clientIdempotencyKey: String(body.idempotencyKey || ""),
      });

      const existingAttempt = await findReusableActiveAttempt({
        idempotencyKey,
        userId: decoded.uid,
        expectedAmountKobo,
      });

      if (existingAttempt && existingAttempt.authorizationUrl) {
        return json(200, {
          authorizationUrl: existingAttempt.authorizationUrl,
          accessCode: existingAttempt.accessCode,
          reference: existingAttempt.reference,
          reusedExistingAttempt: true,
          charge: {
            baseAmount: existingAttempt.expectedBaseAmountNaira,
            estimatedTransactionFee: existingAttempt.expectedTransactionFeeNaira,
            estimatedTotalAmount: existingAttempt.expectedAmountNaira,
            paystackBaseAmount: existingAttempt.expectedBaseAmountNaira,
            planName: existingAttempt.planName,
            paymentOption: payable.resolvedOption,
          },
        });
      }

      const callbackUrl = `${origin}/portal/student/payments?enrollmentId=${encodeURIComponent(
        programmeEnrollmentId
      )}`;

      const recurringConsentAcceptedAt =
        billingType === "RECURRING" ? new Date().toISOString() : null;

      const metadataPayload = {
        userId: decoded.uid,
        role: "student",
        billingContext: "STUDENT_PROGRAMME_ENROLLMENT",
        billingResponsibility: "STUDENT_SELF_FUNDED",
        programmeEnrollmentId,
        invoiceId,
        programId: String(enrollment.programId || ""),
        programTitle: planName,
        planId,
        planName: `${planName} (${payable.resolvedOption.toUpperCase()})`,
        billingType,
        billingInterval,
        paystackPlanCode,
        recurringConsentAccepted: billingType === "RECURRING",
        recurringConsentAcceptedAt,
        studentId: String(enrollment.studentDocId || (user as any).studentDocId || decoded.uid),
        studentName: String(enrollment.studentName || (user as any).name || "Student"),
        schoolId: null,
        affiliatedSchoolId: String(enrollment.schoolId || ""),
        paymentOption: payable.resolvedOption,
        isRenewal: payable.isRenewal,
        baseAmount: charge.baseAmount,
        estimatedTransactionFee: charge.transactionFee,
        estimatedCustomerTotal: charge.totalAmount,
        fullApprovedFee: Number(enrollment.approvedFee || charge.baseAmount),
        durationWeeks: Number(enrollment.durationWeeks || 8),
        teachingMode: String(enrollment.deliveryOption || "PUBLIC_GROUP"),
        paymentMethod: "paystack",
        paymentSource: "Student Self-Funded Programme Payment",
        paymentPolicyAccepted: true,
        paymentPolicyVersion: policyValidation.policyVersion,
        paymentPolicyAcceptedAt: policyValidation.acceptedAtIso,
      };

      const reservedAttempt = await reservePaystackAttemptAtomically((reference, nowIso) => ({
        reference,
        idempotencyKey,
        accountId: decoded.uid,
        userId: decoded.uid,
        payerEmail: validEmail,
        billingRole: "student",
        billingContext: "STUDENT_PROGRAMME_ENROLLMENT",
        schoolId: null,
        studentId: String(enrollment.studentDocId || (user as any).studentDocId || decoded.uid),
        programmeEnrollmentId,
        enrollmentRequestId: null,
        planId,
        planName,
        expectedBaseAmountNaira: charge.baseAmount,
        expectedTransactionFeeNaira: charge.transactionFee,
        expectedAmountNaira: charge.baseAmount,
        expectedAmountKobo,
        currency: "NGN",
        paymentEnvironment: keyEnv,
        status: "INITIATED",
        paystackRawStatus: null,
        paystackTransactionId: null,
        authorizationUrl: null,
        accessCode: null,
        callbackUrl,
        initializedAt: nowIso,
        lastVerifiedAt: null,
        paidAt: null,
        reconciledAt: null,
        reversedAt: null,
        gatewayResponse: null,
        failureReason: null,
        verificationSource: null,
        metadata: metadataPayload,
        updatedAt: nowIso,
      }));

      // Record plan code & recurring consent on enrollment for webhook matching
      if (billingType === "RECURRING") {
        await adminDb
          .collection("programme_enrollments")
          .doc(programmeEnrollmentId)
          .set(
            {
              paystackPlanCode,
              recurringConsentAccepted: true,
              recurringConsentAcceptedAt,
              updatedAt: new Date(),
            },
            { merge: true }
          )
          .catch(() => undefined);
      }

      const initializePayload = buildPaystackInitializePayload({
        reference: reservedAttempt.reference,
        email: validEmail,
        baseAmountNaira: charge.baseAmount,
        callbackUrl,
        ...(paystackPlanCode ? { plan: paystackPlanCode } : {}),
        metadata: metadataPayload,
      });

      const psRes = await fetch("https://api.paystack.co/transaction/initialize", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${secretKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(initializePayload),
      });
      const psData = (await psRes.json().catch(() => ({}))) as any;
      if (!psRes.ok || !psData.status || !psData.data?.authorization_url) {
        await adminDb
          .collection("paystackPaymentAttempts")
          .doc(reservedAttempt.reference)
          .set(
            {
              status: "FAILED",
              failureReason: String(psData.message || `Paystack initialize HTTP ${psRes.status}`),
              updatedAt: new Date().toISOString(),
            },
            { merge: true }
          )
          .catch(() => undefined);
        return json(502, {
          error: psData.message || "Paystack could not initialize this programme payment.",
        });
      }

      const returnedRef = String(psData.data.reference || reservedAttempt.reference).trim();
      if (returnedRef !== reservedAttempt.reference) {
        await adminDb
          .collection("paystackPaymentAttempts")
          .doc(reservedAttempt.reference)
          .set(
            {
              status: "FAILED",
              failureReason: "Paystack returned a mismatched transaction reference.",
              updatedAt: new Date().toISOString(),
            },
            { merge: true }
          )
          .catch(() => undefined);
        return json(502, {
          error: "Paystack reference mismatch during checkout initialization.",
        });
      }

      await adminDb
        .collection("paystackPaymentAttempts")
        .doc(reservedAttempt.reference)
        .set(
          {
            status: "PENDING",
            authorizationUrl: String(psData.data.authorization_url),
            accessCode: String(psData.data.access_code || ""),
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        );

      return json(200, {
        authorizationUrl: psData.data.authorization_url,
        accessCode: psData.data.access_code,
        reference: reservedAttempt.reference,
        charge: {
          baseAmount: charge.baseAmount,
          estimatedTransactionFee: charge.transactionFee,
          estimatedTotalAmount: charge.totalAmount,
          paystackBaseAmount: charge.baseAmount,
          planName: String(enrollment.programTitle || "Programme"),
          paymentOption: payable.resolvedOption,
        },
      });
    }

    // =========================================================================
    // GENERAL SCHOOL / PARENT / INDIVIDUAL STUDENT CHECKOUT BRANCH
    // =========================================================================
    // Block self-registered individual students in onboarding from bypassing approval/agreement gates via generic plans
    if (
      actualRole === "student" &&
      isSelfRegisteredIndividualStudentRecord(user as Record<string, any>)
    ) {
      return json(403, {
        error:
          "Individual student accounts must settle their approved programme invoice after admissions approval and agreement signature.",
        code: "INDIVIDUAL_STUDENT_INVOICE_REQUIRED",
      });
    }

    const planId = String(body.planId || "custom_billing").trim();
    const enrollmentRequestId = String(body.enrollmentRequestId || "").trim();

    let assignedBilling = (user as any).billing || null;
    let schoolDocData: Record<string, any> | null = null;
    const resolvedSchoolId =
      actualRole === "school"
        ? String((user as any).schoolId || decoded.uid).trim()
        : "";

    if (actualRole === "school" && resolvedSchoolId) {
      const schoolSnap = await adminDb.collection("schools").doc(resolvedSchoolId).get();
      if (schoolSnap.exists) {
        schoolDocData = schoolSnap.data() || {};
        if (schoolDocData.billing) {
          assignedBilling = schoolDocData.billing;
        }
      }
    }

    let plan: PaymentPlan | undefined = config.plans[planId];
    let verifiedSelectedItems: Array<{
      id: string;
      childId: string;
      childName: string;
      programId: string;
      programName: string;
      tutorId: string;
      tutorName: string;
      amount: number;
    }> = [];
    let verifiedSchoolAllocations: SchoolProgrammeAllocationItem[] = [];
    let verifiedSchoolProgramIds: string[] = [];
    let resolvedStudentId = String(body.studentId || "").trim();
    let resolvedStudentName = "";
    let fullSchoolContractAmount = 0;
    let remainingSchoolBalance = 0;
    let appliedPercentage = 100;

    // 1. Authoritative Parent Multi-Item Checkout
    if (
      actualRole === "parent" &&
      Array.isArray(body.selectedItems) &&
      body.selectedItems.length > 0
    ) {
      for (const rawItem of body.selectedItems) {
        const cId = String(rawItem?.childId || "").trim();
        if (!cId) {
          return json(400, { error: "Each selected fee item must specify a valid child ID." });
        }
        const studentDoc = await verifyParentOwnsStudent(cId, decoded.uid, decoded.email);
        if (!studentDoc) {
          return json(404, { error: "Selected student record was not found." });
        }

        // Check if this item references a specific programme_enrollments record
        let matchedEnrData: Record<string, any> | null = null;
        const requestedEnrId = String(rawItem?.programmeEnrollmentId || "").trim();
        if (requestedEnrId) {
          const enrSnap = await adminDb.collection("programme_enrollments").doc(requestedEnrId).get().catch(() => null);
          if (enrSnap?.exists) {
            matchedEnrData = { id: enrSnap.id, ...(enrSnap.data() || {}) };
          }
        }
        const enrolledList = Array.isArray(studentDoc.enrolledPrograms) ? studentDoc.enrolledPrograms : [];
        const matchedProgEntry = enrolledList.find((ep: any) => {
          if (!ep || typeof ep !== "object") return false;
          const pId = String(ep.id || ep.programId || "").trim();
          const pName = String(ep.name || ep.programName || ep.title || "").trim().toLowerCase();
          return (
            (rawItem?.programId && pId === String(rawItem.programId).trim()) ||
            (rawItem?.programName && pName === String(rawItem.programName).trim().toLowerCase())
          );
        });
        const billingSource = classifyProgrammeBillingSource(matchedEnrData || matchedProgEntry || null, studentDoc);
        if (billingSource === "SCHOOL_FUNDED") {
          return json(403, {
            code: "SCHOOL_FUNDED_PROGRAMME",
            error: "School-sponsored programmes are billed to the affiliated school and cannot be charged to a parent account.",
          });
        }
        if (billingSource === "COMPLIMENTARY") {
          return json(400, {
            code: "COMPLIMENTARY_PROGRAMME",
            error: "Complimentary programmes do not require payment.",
          });
        }
        const itemAlreadyCovered = await isStudentTargetAlreadyCoveredForCheckout({
          studentDoc,
          parentUid: decoded.uid,
          matchedEnrData,
          matchedProgEntry: matchedProgEntry || null,
          programId: String(rawItem?.programId || ""),
        });
        if (itemAlreadyCovered) {
          return json(409, {
            code: "ALREADY_ACTIVE_SUBSCRIPTION",
            error: `${
              studentDoc.fullName || studentDoc.name || "This student"
            } already has an active paid subscription for the current billing period.`,
          });
        }

        const resolved = matchedEnrData
          ? {
              amount: Number(
                matchedEnrData.remainingBalance ??
                  matchedEnrData.agreedFee ??
                  matchedEnrData.tuitionFee ??
                  matchedEnrData.fee ??
                  matchedEnrData.amount ??
                  0
              ),
              tutorId: String(matchedEnrData.tutorId || matchedEnrData.assignedTutorId || studentDoc.tutorId || studentDoc.assignedTutorId || "").trim(),
              tutorName: String(matchedEnrData.tutorName || matchedEnrData.assignedTutorName || studentDoc.tutorName || studentDoc.assignedTutorName || "Assigned Tutor").trim(),
              programId: String(matchedEnrData.programId || rawItem?.programId || matchedEnrData.id).trim(),
              programName: String(matchedEnrData.programTitle || matchedEnrData.programName || rawItem?.programName || "Enrolled Programme").trim(),
            }
          : await resolveTrustedStudentFeeAndTutor({
              student: studentDoc,
              programId: String(rawItem?.programId || ""),
              programName: String(rawItem?.programName || ""),
              config,
              parentBilling: assignedBilling,
            });
        if (resolved.amount <= 0) {
          return json(400, {
            error: `No valid tuition fee is configured in the database for ${
              studentDoc.fullName || studentDoc.name || "this student"
            }.`,
          });
        }
        verifiedSelectedItems.push({
          id: String(rawItem?.id || `${cId}_${resolved.programId}`),
          childId: cId,
          childName: String(
            studentDoc.fullName ||
              studentDoc.studentName ||
              studentDoc.name ||
              rawItem?.childName ||
              "Enrolled Child"
          ),
          programId: resolved.programId,
          programName: resolved.programName,
          ...(matchedEnrData ? { programmeEnrollmentId: matchedEnrData.id } : {}),
          tutorId: resolved.tutorId,
          tutorName: resolved.tutorName || "Assigned Tutor",
          amount: resolved.amount,
        } as any);
      }

      const totalBase = Number(
        verifiedSelectedItems.reduce((acc, it) => acc + it.amount, 0).toFixed(2)
      );
      const uniqueNames = Array.from(
        new Set(verifiedSelectedItems.map((i) => i.childName).filter(Boolean))
      );
      resolvedStudentId = verifiedSelectedItems[0]?.childId || "";
      resolvedStudentName = uniqueNames.join(", ");

      plan = {
        id: "parent_multi_tuition",
        name: String(
          body.planName ||
            (uniqueNames.length > 0
              ? `Tuition: ${uniqueNames.join(", ")}`
              : "Tuition Settlement")
        ),
        role: "student",
        baseAmount: totalBase,
        durationWeeks: 4,
        teachingModes: ["Standard Delivery", "Hybrid / Physical"],
        description: "Database-verified multi-programme tuition settlement",
        active: true,
      };
    }

    // 2. Authoritative Single Student / Parent Checkout
    if ((actualRole === "parent" || actualRole === "student") && verifiedSelectedItems.length === 0) {
      if (actualRole === "student") {
        resolvedStudentId = String((user as any).studentDocId || body.studentId || "").trim();
      }
      if (resolvedStudentId) {
        let studentDoc: Record<string, any> | null = null;
        if (actualRole === "parent") {
          studentDoc = await verifyParentOwnsStudent(
            resolvedStudentId,
            decoded.uid,
            decoded.email
          );
        } else {
          for (const colName of ["individualStudents", "students"]) {
            const snap = await adminDb.collection(colName).doc(resolvedStudentId).get();
            if (snap.exists) {
              const sData = snap.data() || {};
              if (
                String(sData.firebaseUid || sData.userId || "") === decoded.uid ||
                String((user as any).studentDocId || "") === resolvedStudentId
              ) {
                studentDoc = { id: snap.id, ...sData };
                break;
              }
            }
          }
        }
        if (!studentDoc) {
          return json(404, { error: "Selected student record was not found." });
        }
        if (actualRole === "parent") {
          const singleBillingSource = classifyProgrammeBillingSource(
            planId ? { programId: planId, programName: String(body.planName || "") } : null,
            studentDoc
          );
          if (singleBillingSource === "SCHOOL_FUNDED") {
            return json(403, {
              code: "SCHOOL_FUNDED_PROGRAMME",
              error: "School-sponsored programmes are billed to the affiliated school and cannot be charged to a parent account.",
            });
          }
        }
        const alreadyCoveredSingle = await isStudentTargetAlreadyCoveredForCheckout({
          studentDoc,
          parentUid: actualRole === "parent" ? decoded.uid : String(studentDoc.parentId || ""),
          programId: planId,
        });
        if (alreadyCoveredSingle) {
          return json(409, {
            code: "ALREADY_ACTIVE_SUBSCRIPTION",
            error: `${
              studentDoc.fullName || studentDoc.name || "This account"
            } already has an active paid subscription for the current billing period.`,
          });
        }
        resolvedStudentName = String(
          studentDoc.fullName || studentDoc.studentName || studentDoc.name || ""
        );
        const resolved = await resolveTrustedStudentFeeAndTutor({
          student: studentDoc,
          programId: planId,
          programName: String(body.planName || ""),
          config,
          parentBilling: assignedBilling,
        });
        if (resolved.amount > 0) {
          plan = {
            id: resolved.programId || planId || "assigned_student_plan",
            name: resolved.programName,
            role: "student",
            baseAmount: resolved.amount,
            durationWeeks: 4,
            teachingModes: ["Standard Delivery", "Hybrid / Physical"],
            description: "Database-verified student tuition plan",
            active: true,
          };
        }
      }

      if (!plan && enrollmentRequestId) {
        const enrSnap = await adminDb
          .collection("enrollment_requests")
          .doc(enrollmentRequestId)
          .get();
        if (!enrSnap.exists) {
          return json(404, { error: "Enrollment request was not found." });
        }
        const enr = enrSnap.data() || {};
        if (String(enr.parentId || "") !== decoded.uid) {
          return json(403, {
            error: "This enrollment request does not belong to your account.",
          });
        }
        if (String(enr.paymentStatus || "").toUpperCase() === "PAID") {
          return json(409, {
            error: "This enrollment request has already been paid.",
          });
        }
        const enrAmount = Number(
          enr.tuitionFee ?? enr.fee ?? enr.amount ?? enr.paymentBaseAmount ?? 0
        );
        if (enrAmount > 0) {
          resolvedStudentName =
            resolvedStudentName || String(enr.studentName || enr.childName || "");
          plan = {
            id: String(enr.planId || planId || "assigned_enrollment_plan"),
            name: String(
              enr.paymentPlanName || enr.programName || enr.plan || "Assigned Tuition Plan"
            ),
            role: "student",
            baseAmount: enrAmount,
            durationWeeks: Number(enr.durationWeeks || 4),
            teachingModes: ["Standard Delivery", "Hybrid / Physical"],
            description: "Database-verified enrollment plan",
            active: true,
          };
        }
      }
    }

    // 3. Authoritative School Billing Checkout (supports selective per-programme checkout + legacy single-contract fallback)
    if (actualRole === "school") {
      const requestedSchoolProgramIds: string[] = Array.isArray(body.selectedProgramIds)
        ? body.selectedProgramIds.map((id: unknown) => String(id || "").trim()).filter(Boolean)
        : body.programId
        ? [String(body.programId).trim()].filter(Boolean)
        : [];
      const hasRawSchoolPrograms =
        Array.isArray(schoolDocData?.programs) && schoolDocData!.programs.length > 0;

      let handledSelectiveSchool = false;
      if (hasRawSchoolPrograms && resolvedSchoolId) {
        const { rosterStudentCount, subscriptionDocsByProgramId } =
          await loadSchoolRosterCountAndProgrammeSubs(adminDb, resolvedSchoolId);

        const checkoutEval = computeSchoolProgrammeCheckoutSelection({
          rawPrograms: schoolDocData!.programs,
          schoolId: resolvedSchoolId,
          rosterStudentCount,
          subscriptionDocsByProgramId,
          selectedProgramIds: requestedSchoolProgramIds,
          requestedPercentage: Number(body.paymentPercentage || 100),
          requireExplicitSelection: true,
        });

        if (!checkoutEval.isLegacyGlobalMode || requestedSchoolProgramIds.length > 0) {
          handledSelectiveSchool = true;
          if (!checkoutEval.valid || checkoutEval.allocations.length === 0) {
            return json(400, {
              error:
                checkoutEval.error?.message ||
                "Please select at least one valid outstanding school programme.",
              code: checkoutEval.error?.code || "SCHOOL_PROGRAMME_SELECTION_REQUIRED",
            });
          }

          verifiedSchoolAllocations = checkoutEval.allocations;
          verifiedSchoolProgramIds = checkoutEval.allocations.map((a) => a.programId);
          appliedPercentage = checkoutEval.validPercentage;
          fullSchoolContractAmount = checkoutEval.totalStandardSelected;
          remainingSchoolBalance = checkoutEval.totalRemainingAfterPayment;

          const firstAlloc = verifiedSchoolAllocations[0];
          const durWeeks =
            verifiedSchoolAllocations.length === 1
              ? firstAlloc.durationWeeks
              : firstAlloc.billingFrequency === "monthly"
              ? 4
              : 12;

          const planTitle =
            verifiedSchoolAllocations.length === 1
              ? `${firstAlloc.programName}${appliedPercentage < 100 ? ` (${appliedPercentage}% Upfront)` : ""}`
              : `School Programmes (${verifiedSchoolAllocations.length} Selected${appliedPercentage < 100 ? ` · ${appliedPercentage}%` : ""})`;

          plan = {
            id:
              verifiedSchoolAllocations.length === 1
                ? `school_prog_${firstAlloc.programId}`
                : "school_selective_programmes",
            name: planTitle,
            role: "school",
            baseAmount: checkoutEval.totalPayableNow,
            durationWeeks: durWeeks,
            teachingModes: ["Standard Delivery", "Hybrid / Physical"],
            description: "Database-verified selective school programme invoice",
            active: true,
          };
        }
      }

      // Legacy single-contract school billing fallback (when no per-programme fee config exists)
      if (!handledSelectiveSchool) {
        let schoolBase = Number(assignedBilling?.baseAmount || 0);
        let schoolPlanName = String(
          assignedBilling?.planName || body.planName || "School Learning Partnership"
        );
        if (schoolBase <= 0 && config.plans[planId]?.role === "school") {
          schoolBase = Number(config.plans[planId].baseAmount);
          schoolPlanName = config.plans[planId].name;
        }

        if (schoolBase > 0) {
          fullSchoolContractAmount = schoolBase;
          const isPartial = isPartiallyPaidStatus(assignedBilling?.status);
          const existingRemaining = Number(assignedBilling?.remainingBalance || 0);
          const requestedPct = Number(body.paymentPercentage || 100);
          appliedPercentage = [100, 70, 50].includes(requestedPct) ? requestedPct : 100;

          let expectedPayable = schoolBase;
          if (isPartial && existingRemaining > 0 && appliedPercentage === 100) {
            expectedPayable = existingRemaining;
            remainingSchoolBalance = 0;
          } else if (appliedPercentage < 100) {
            expectedPayable = Number(((schoolBase * appliedPercentage) / 100).toFixed(2));
            remainingSchoolBalance = Number(
              Math.max(0, schoolBase - expectedPayable).toFixed(2)
            );
          }

          const cycle = String(assignedBilling?.cycle || "termly").toLowerCase();
          plan = {
            id: String(assignedBilling?.planId || planId || "school_assigned_plan"),
            name: schoolPlanName,
            role: "school",
            baseAmount: expectedPayable,
            durationWeeks: cycle === "termly" ? 12 : 4,
            teachingModes: ["Standard Delivery", "Hybrid / Physical"],
            description: "Admin-assigned school billing plan",
            active: true,
          };
        }
      }
    }

    // 4. Fallback to admin-assigned billing on user record
    if (
      !plan &&
      assignedBilling &&
      Number(assignedBilling.baseAmount) > 0 &&
      String(assignedBilling.status || "ACTIVE").toUpperCase() !== "DISABLED"
    ) {
      const cycle = String(assignedBilling.cycle || "monthly").toLowerCase();
      const isPartial = isPartiallyPaidStatus(assignedBilling.status);
      const existingRemaining = Number(assignedBilling.remainingBalance || 0);
      const expectedBase =
        isPartial && existingRemaining > 0
          ? existingRemaining
          : Number(assignedBilling.baseAmount);
      plan = {
        id: String(assignedBilling.planId || planId || "assigned_plan"),
        name: String(
          assignedBilling.planName ||
            body.planName ||
            (actualRole === "school"
              ? "School Learning Partnership"
              : "Assigned Tuition Plan")
        ),
        role: actualRole === "school" ? "school" : "student",
        baseAmount: expectedBase,
        durationWeeks: cycle === "termly" ? 12 : 4,
        teachingModes: ["Standard Delivery", "Hybrid / Physical"],
        description: "Admin-assigned billing plan",
        active: true,
      };
    }

    if (!plan || !plan.active || !(Number(plan.baseAmount) > 0)) {
      return json(400, {
        error:
          "No valid tuition plan or database fee configuration was found for this checkout.",
      });
    }
    if (actualRole === "school" && plan.role !== "school") {
      return json(403, { error: "School accounts can only pay school plans." });
    }
    if (actualRole !== "school" && plan.role !== "student") {
      return json(403, {
        error: "Parent and student accounts can only pay student tuition plans.",
      });
    }

    const email = String(decoded.email || (user as any).email || "").trim();
    if (!email || !email.includes("@")) {
      return json(400, { error: "A valid account email is required for Paystack checkout." });
    }

    const origin = resolveCanonicalOrigin(event);
    if (!origin) {
      return json(500, {
        error: "Public application URL is not configured for Paystack callbacks.",
      });
    }

    const feeRole = actualRole === "school" ? "school" : "parent";
    const charge = calculateCustomerCharge(plan.baseAmount, getFeePolicy(config, feeRole));
    const expectedAmountKobo = Math.round(charge.baseAmount * 100);
    const billingPath =
      actualRole === "school"
        ? "/portal/school/billing"
        : actualRole === "parent"
          ? "/portal/parent/billing"
          : "/portal/student/billing";
    const callbackUrl = `${origin}${billingPath}`;

    const targetId =
      actualRole === "school"
        ? resolvedSchoolId || decoded.uid
        : resolvedStudentId || enrollmentRequestId || decoded.uid;

    const idempotencyKey = computeCheckoutIdempotencyKey({
      userId: decoded.uid,
      billingRole: actualRole,
      billingContext: actualRole === "school" ? "SCHOOL_SUBSCRIPTION" : "TUITION_SETTLEMENT",
      targetId,
      planId: plan.id,
      expectedAmountKobo,
      selectedItemIds:
        verifiedSelectedItems.length > 0
          ? verifiedSelectedItems.map((i) => i.id)
          : verifiedSchoolProgramIds.length > 0
          ? verifiedSchoolProgramIds.map((pid) => `school_prog:${pid}:${appliedPercentage}`)
          : [],
      clientIdempotencyKey: String(body.idempotencyKey || ""),
    });

    const existingAttempt = await findReusableActiveAttempt({
      idempotencyKey,
      userId: decoded.uid,
      expectedAmountKobo,
    });

    if (existingAttempt && existingAttempt.authorizationUrl) {
      return json(200, {
        authorizationUrl: existingAttempt.authorizationUrl,
        accessCode: existingAttempt.accessCode,
        reference: existingAttempt.reference,
        reusedExistingAttempt: true,
        charge: {
          baseAmount: existingAttempt.expectedBaseAmountNaira,
          estimatedTransactionFee: existingAttempt.expectedTransactionFeeNaira,
          estimatedTotalAmount: existingAttempt.expectedAmountNaira,
          paystackBaseAmount: existingAttempt.expectedBaseAmountNaira,
          planName: existingAttempt.planName,
          durationWeeks: plan.durationWeeks,
          selectedProgramIds:
            verifiedSchoolProgramIds.length > 0 ? verifiedSchoolProgramIds : undefined,
          schoolProgrammeAllocations:
            verifiedSchoolAllocations.length > 0 ? verifiedSchoolAllocations : undefined,
        },
      });
    }

    const metadataPayload = {
      userId: decoded.uid,
      role: actualRole,
      billingContext: actualRole === "school" ? "SCHOOL_SUBSCRIPTION" : "TUITION_SETTLEMENT",
      planId: plan.id,
      planName: plan.name,
      baseAmount: charge.baseAmount,
      estimatedTransactionFee: charge.transactionFee,
      estimatedCustomerTotal: charge.totalAmount,
      fullContractAmount: fullSchoolContractAmount || charge.baseAmount,
      remainingBalance: actualRole === "school" ? remainingSchoolBalance : 0,
      paymentPercentage: appliedPercentage,
      durationWeeks: plan.durationWeeks,
      teachingMode: String(body.teachingMode || plan.teachingModes[0] || "Standard Delivery"),
      paymentMethod: "paystack",
      paymentSource: String(body.paymentSource || "This Quarter's Escrow Account"),
      enrollmentRequestId,
      studentId: resolvedStudentId,
      studentName: resolvedStudentName,
      ...(verifiedSelectedItems.length > 0 ? { selectedItems: verifiedSelectedItems } : {}),
      ...(verifiedSchoolProgramIds.length > 0 ? { selectedProgramIds: verifiedSchoolProgramIds } : {}),
      ...(verifiedSchoolAllocations.length > 0
        ? { schoolProgrammeAllocations: verifiedSchoolAllocations }
        : {}),
      schoolId: resolvedSchoolId,
      paymentPolicyAccepted: true,
      paymentPolicyVersion: policyValidation.policyVersion,
      paymentPolicyAcceptedAt: policyValidation.acceptedAtIso,
    };

    const reservedAttempt = await reservePaystackAttemptAtomically((reference, nowIso) => ({
      reference,
      idempotencyKey,
      accountId: actualRole === "school" ? resolvedSchoolId || decoded.uid : decoded.uid,
      userId: decoded.uid,
      payerEmail: email,
      billingRole: actualRole as "school" | "parent" | "student",
      billingContext: actualRole === "school" ? "SCHOOL_SUBSCRIPTION" : "TUITION_SETTLEMENT",
      schoolId: resolvedSchoolId || null,
      studentId: resolvedStudentId || null,
      programmeEnrollmentId: null,
      enrollmentRequestId: enrollmentRequestId || null,
      planId: plan!.id,
      planName: plan!.name,
      expectedBaseAmountNaira: charge.baseAmount,
      expectedTransactionFeeNaira: charge.transactionFee,
      expectedAmountNaira: charge.baseAmount,
      expectedAmountKobo,
      currency: "NGN",
      paymentEnvironment: keyEnv,
      status: "INITIATED",
      paystackRawStatus: null,
      paystackTransactionId: null,
      authorizationUrl: null,
      accessCode: null,
      callbackUrl,
      initializedAt: nowIso,
      lastVerifiedAt: null,
      paidAt: null,
      reconciledAt: null,
      reversedAt: null,
      gatewayResponse: null,
      failureReason: null,
      verificationSource: null,
      metadata: metadataPayload,
      updatedAt: nowIso,
    }));

    const initializePayload = buildPaystackInitializePayload({
      reference: reservedAttempt.reference,
      email,
      baseAmountNaira: charge.baseAmount,
      callbackUrl,
      metadata: metadataPayload,
    });

    const response = await fetch("https://api.paystack.co/transaction/initialize", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secretKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(initializePayload),
    });
    const data = (await response.json().catch(() => ({}))) as any;
    if (!response.ok || !data.status || !data.data?.authorization_url) {
      await adminDb
        .collection("paystackPaymentAttempts")
        .doc(reservedAttempt.reference)
        .set(
          {
            status: "FAILED",
            failureReason: String(data.message || `Paystack initialize HTTP ${response.status}`),
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        )
        .catch(() => undefined);
      return json(502, {
        error: data.message || "Paystack could not initialize this payment.",
      });
    }

    const returnedRef = String(data.data.reference || reservedAttempt.reference).trim();
    if (returnedRef !== reservedAttempt.reference) {
      await adminDb
        .collection("paystackPaymentAttempts")
        .doc(reservedAttempt.reference)
        .set(
          {
            status: "FAILED",
            failureReason: "Paystack returned a mismatched transaction reference.",
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        )
        .catch(() => undefined);
      return json(502, {
        error: "Paystack reference mismatch during checkout initialization.",
      });
    }

    await adminDb
      .collection("paystackPaymentAttempts")
      .doc(reservedAttempt.reference)
      .set(
        {
          status: "PENDING",
          authorizationUrl: String(data.data.authorization_url),
          accessCode: String(data.data.access_code || ""),
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );

    return json(200, {
      authorizationUrl: data.data.authorization_url,
      accessCode: data.data.access_code,
      reference: reservedAttempt.reference,
      charge: {
        baseAmount: charge.baseAmount,
        estimatedTransactionFee: charge.transactionFee,
        estimatedTotalAmount: charge.totalAmount,
        paystackBaseAmount: charge.baseAmount,
        planName: plan.name,
        durationWeeks: plan.durationWeeks,
      },
    });
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    if (code === "FORBIDDEN_STUDENT_ACCESS") {
      return json(403, {
        error: "You can only initialize tuition payments for children linked to your account.",
      });
    }
    console.error("Paystack initialization failed:", error);
    return json(500, { error: "Unable to initialize payment." });
  }
};
