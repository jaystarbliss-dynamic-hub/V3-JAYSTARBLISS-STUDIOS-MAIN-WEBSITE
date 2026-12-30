import { adminDb } from "./firebase-admin";
import {
  classifyProgrammeBillingSource,
  doesStudentDocBelongToParentStrict,
} from "./billing-responsibility";
import { FieldValue } from "firebase-admin/firestore";
import {
  calculateCustomerCharge,
  computeReconciledProgrammeEnrollmentState,
  computeStudentProgrammePayableAmount,
  getFeePolicy,
  getPaymentConfig,
  normaliseRole,
  isPartiallyPaidStatus,
  resolveTrustedStudentFeeAndTutor,
  type PaymentPlan
} from "./billing";
import { createPortalNotification, resolveDeliverableEmail, sendPaymentConfirmationEmail } from "./email";
import {
  detectPaystackKeyEnvironment,
  extractPolicyAuditFromMetadata,
  mapPaystackTransactionStatus,
  validatePaystackEnvironmentMatch,
  validatePaystackTransactionIntegrity,
  type PaystackAttemptRecord,
} from "./paystack-policy";
import {
  calculateRenewedPeriod,
  computeLockdownAt,
  formatLagosDate,
  parseDateSafe,
  resolvePlanDurationWeeks,
} from "./subscription-core";
import {
  buildCanonicalSubscriptionWritePayload,
  resolvePaymentRestrictionsOnPaymentSuccess,
} from "./subscription-service";
import {
  computeSchoolProgrammeCheckoutSelection,
  loadSchoolRosterCountAndProgrammeSubs,
  normalizeSchoolProgrammeRecord,
  type SchoolProgrammeAllocationItem,
} from "./school-programme-entitlement";
import {
  allocateProgrammeTutorEarningsForPayment,
  reverseProgrammeTutorEarningsForPayment,
} from "./programme-tutor-earnings-service";

const asString = (value: unknown) => String(value ?? "").trim();

async function verifyAndLoadStudent(studentId: string, ownerId: string, ownerRole: "parent" | "school" | "student", ownerEmail?: string) {
  if (!studentId) return null;
  const emailNorm = asString(ownerEmail).toLowerCase();
  for (const colName of ["individualStudents", "students"]) {
    const snap = await adminDb.collection(colName).doc(studentId).get();
    if (!snap.exists) continue;
    const data = snap.data() || {};
    let owned = false;
    if (ownerRole === "student") {
      owned = asString(data.firebaseUid || data.userId) === ownerId;
    } else if (ownerRole === "school") {
      owned = asString(data.schoolId) === ownerId;
    } else {
      owned = doesStudentDocBelongToParentStrict(data, ownerId);
    }
    if (!owned) throw new Error("PAYMENT_STUDENT_OWNER_MISMATCH");
    return { id: snap.id, ...data };
  }
  throw new Error("STUDENT_NOT_FOUND");
}

export async function reconcileSuccessfulCharge(tx: any, verifiedUserId?: string) {
  const reference = asString(tx.reference);
  if (!reference) throw new Error("PAYMENT_METADATA_INVALID");

  const attemptRef = adminDb.collection("paystackPaymentAttempts").doc(reference);
  const attemptSnap = await attemptRef.get().catch(() => null);
  const attemptDoc = attemptSnap?.exists
    ? (attemptSnap.data() as Partial<PaystackAttemptRecord>)
    : null;

  const metadata = tx.metadata && typeof tx.metadata === "object" ? tx.metadata : {};
  const userId = asString(metadata.userId || attemptDoc?.userId);
  const requestedRole = asString(metadata.role || attemptDoc?.billingRole).toLowerCase();
  const planId = asString(metadata.planId || attemptDoc?.planId);
  const enrollmentRequestId = asString(
    metadata.enrollmentRequestId || attemptDoc?.enrollmentRequestId
  );
  if (!reference || !userId || !planId) throw new Error("PAYMENT_METADATA_INVALID");
  if (verifiedUserId && userId !== verifiedUserId) throw new Error("PAYMENT_OWNER_MISMATCH");
  if (attemptDoc?.userId && asString(attemptDoc.userId) !== userId) {
    throw new Error("PAYMENT_OWNER_MISMATCH");
  }

  const secretKey = process.env.PAYSTACK_SECRET_KEY;
  if (secretKey && (tx.domain || attemptDoc?.paymentEnvironment)) {
    const envMatch = validatePaystackEnvironmentMatch({
      secretKey,
      transactionDomain: tx.domain,
      expectedEnvironment: attemptDoc?.paymentEnvironment,
    });
    if (!envMatch.matches) {
      throw new Error("PAYMENT_ENVIRONMENT_MISMATCH");
    }
  }
  const keyEnv = detectPaystackKeyEnvironment(secretKey);
  const paymentEnvironment: "live" | "test" =
    asString(tx.domain).toLowerCase() === "live" ||
    attemptDoc?.paymentEnvironment === "live" ||
    keyEnv === "live"
      ? "live"
      : "test";

  const config = await getPaymentConfig();
  const userSnap = await adminDb.collection("users").doc(userId).get();
  if (!userSnap.exists) throw new Error("PAYMENT_USER_NOT_FOUND");
  const userRecord = userSnap.data() || {};
  const authoritativeRole = normaliseRole(userRecord.role);
  if (requestedRole && requestedRole !== authoritativeRole) throw new Error("PAYMENT_ROLE_MISMATCH");
  const role = authoritativeRole;
  if (!["parent", "school", "student"].includes(role)) throw new Error("PAYMENT_ROLE_INVALID");

  // =========================================================================
  // DEDICATED SELF-FUNDED STUDENT PROGRAMME ENROLMENT RECONCILIATION
  // =========================================================================
  const programmeEnrollmentId = asString(
    metadata.programmeEnrollmentId || attemptDoc?.programmeEnrollmentId
  );
  if (
    role === "student" &&
    asString(metadata.billingContext) === "STUDENT_PROGRAMME_ENROLLMENT" &&
    programmeEnrollmentId
  ) {
    const enrollRef = adminDb.collection("programme_enrollments").doc(programmeEnrollmentId);
    const enrollSnapPre = await enrollRef.get();
    if (!enrollSnapPre.exists) throw new Error("PROGRAMME_ENROLLMENT_NOT_FOUND");
    const enrollPre = enrollSnapPre.data() || {};
    if (asString(enrollPre.studentUid) !== userId) throw new Error("PAYMENT_OWNER_MISMATCH");
    if (asString(enrollPre.billingResponsibility) !== "STUDENT_SELF_FUNDED") {
      throw new Error("PAYMENT_RESPONSIBILITY_MISMATCH");
    }

    const paymentOption = asString(metadata.paymentOption) as
      | "full"
      | "deposit"
      | "balance"
      | "renewal"
      | "";
    const payable = computeStudentProgrammePayableAmount({
      enrollment: enrollPre,
      paymentOption: paymentOption || undefined,
    });
    const expectedBaseAmount =
      payable.payableAmount > 0 ? payable.payableAmount : Number(metadata.baseAmount || 0);
    if (!(expectedBaseAmount > 0)) throw new Error("PAYMENT_AMOUNT_MISMATCH");

    const chargePreview = calculateCustomerCharge(
      expectedBaseAmount,
      getFeePolicy(config, "student_self_funded")
    );
    const providerAmountMinor = Math.round(Number(tx.amount || 0));
    const providerAmount = providerAmountMinor / 100;
    const expectedBaseMinor = Math.round(expectedBaseAmount * 100);
    const hasVerifiedGatewayFee = Number.isFinite(Number(tx.fees)) && Number(tx.fees) >= 0;
    const actualTransactionFeeMinor = hasVerifiedGatewayFee ? Math.round(Number(tx.fees)) : 0;
    const actualTransactionFee = hasVerifiedGatewayFee
      ? Number((actualTransactionFeeMinor / 100).toFixed(2))
      : chargePreview.transactionFee;

    const amountMatchesBase = providerAmountMinor === expectedBaseMinor;
    const amountMatchesBasePlusVerifiedFee =
      hasVerifiedGatewayFee && providerAmountMinor === expectedBaseMinor + actualTransactionFeeMinor;

    const integrity = validatePaystackTransactionIntegrity({
      requestedReference: reference,
      txData: tx,
      expectedAmountKobo: expectedBaseMinor,
      expectedBaseAmountKobo: expectedBaseMinor,
      expectedUserId: verifiedUserId || userId,
      expectedRole: role,
      secretKey,
      attemptRecord: attemptDoc,
    });
    if (!integrity.valid) {
      throw new Error(integrity.code || "PAYMENT_AMOUNT_MISMATCH");
    }
    if (!amountMatchesBase && !amountMatchesBasePlusVerifiedFee) {
      throw new Error("PAYMENT_AMOUNT_MISMATCH");
    }

    const canonicalPaymentRef = adminDb.collection("payments").doc(reference);
    let created = false;
    let paymentData: Record<string, any> = {};
    let reconciledStatus = "";

    await adminDb.runTransaction(async (transaction) => {
      const existingPaySnap = await transaction.get(canonicalPaymentRef);
      if (existingPaySnap.exists) return;

      const latestEnrollSnap = await transaction.get(enrollRef);
      if (!latestEnrollSnap.exists) throw new Error("PROGRAMME_ENROLLMENT_NOT_FOUND");
      const latestEnroll = latestEnrollSnap.data() || {};

      const subId = `prog_enr_${programmeEnrollmentId}`;
      const subRef = adminDb.collection("billingSubscriptions").doc(subId);
      const existingSubSnap = await transaction.get(subRef);
      const existingSub = existingSubSnap.exists ? existingSubSnap.data() || {} : null;

      const paidAt = tx.paid_at ? new Date(tx.paid_at) : new Date();
      const transition = computeReconciledProgrammeEnrollmentState({
        enrollment: latestEnroll,
        baseAmountPaidNow: expectedBaseAmount,
        isRenewal: payable.isRenewal || Boolean(metadata.isRenewal),
        paidAt,
      });
      reconciledStatus = transition.newEnrollmentStatus;

      const durationWeeks = resolvePlanDurationWeeks({
        durationWeeks: latestEnroll.durationWeeks,
        cycle: latestEnroll.billingCycle,
        fallbackWeeks: 8,
      });
      const isRenewalOrSettled = transition.newRemainingBalance === 0 || transition.accessUnlocked;
      const renewedPeriod = isRenewalOrSettled
        ? calculateRenewedPeriod({
            currentPeriodEndAt:
              existingSub?.currentPeriodEndAt ||
              existingSub?.nextDueAt ||
              latestEnroll.paidThrough ||
              latestEnroll.nextDueDate ||
              null,
            graceEndsAt: existingSub?.graceEndsAt || null,
            paidAt,
            durationWeeks,
          })
        : null;
      const finalPaidThroughIso = renewedPeriod
        ? renewedPeriod.periodEndAt.toISOString()
        : transition.paidThroughIso;
      const finalNextDueIso = renewedPeriod
        ? renewedPeriod.nextDueAt.toISOString()
        : transition.nextDueDateIso;

      const programId = asString(latestEnroll.programId || metadata.programId);
      const programTitle = asString(latestEnroll.programTitle || metadata.programTitle || "Programme");
      const studentDocId = asString(latestEnroll.studentDocId || userRecord.studentDocId || userId);
      const studentName = asString(latestEnroll.studentName || userRecord.name || "Student");
      const verifiedChannel = asString(tx.channel) || null;
      const policyAudit = extractPolicyAuditFromMetadata(metadata, userId, paidAt);

      // Perform any student doc & request reads BEFORE writes (Firestore transaction requirement)
      let indSnap: FirebaseFirestore.DocumentSnapshot | null = null;
      let stdSnap: FirebaseFirestore.DocumentSnapshot | null = null;
      let reqSnap: FirebaseFirestore.DocumentSnapshot | null = null;
      const indRef = studentDocId ? adminDb.collection("individualStudents").doc(studentDocId) : null;
      const stdRef = studentDocId ? adminDb.collection("students").doc(studentDocId) : null;
      const studentRequestId = asString(
        latestEnroll.studentRequestId || userRecord.studentRequestId || ""
      );
      const reqRef = studentRequestId
        ? adminDb.collection("student_requests").doc(studentRequestId)
        : null;
      if (transition.accessUnlocked) {
        [indSnap, stdSnap, reqSnap] = await Promise.all([
          indRef ? transaction.get(indRef) : Promise.resolve(null),
          stdRef ? transaction.get(stdRef) : Promise.resolve(null),
          reqRef ? transaction.get(reqRef) : Promise.resolve(null),
        ]);
      }

      // CRITICAL: schoolId is ALWAYS null so student self-funded payments NEVER mix with school invoices
      paymentData = {
        userId,
        parentId: null,
        schoolId: null,
        affiliatedSchoolId: asString(latestEnroll.schoolId) || null,
        billingContext: "STUDENT_PROGRAMME_ENROLLMENT",
        billingResponsibility: "STUDENT_SELF_FUNDED",
        programmeEnrollmentId,
        subscriptionId: subId,
        programId,
        programTitle,
        studentId: studentDocId,
        studentName,
        planId: `prog_enr_${programId || programmeEnrollmentId}`,
        plan: programTitle,
        baseAmount: expectedBaseAmount,
        fullContractAmount: Number(latestEnroll.approvedFee || expectedBaseAmount),
        remainingBalance: transition.newRemainingBalance,
        transactionFee: actualTransactionFee,
        estimatedTransactionFee: chargePreview.transactionFee,
        amount: providerAmount,
        amountInNaira: true,
        amountMinor: providerAmountMinor,
        providerAmount: providerAmountMinor,
        customerTotal: providerAmount,
        currency: "NGN",
        durationWeeks,
        teachingMode: asString(latestEnroll.deliveryOption || "PUBLIC_GROUP"),
        channel: verifiedChannel,
        paymentMethod: verifiedChannel || "paystack",
        checkoutProvider: "paystack",
        paymentSource: "Student Self-Funded Programme Payment",
        paidThrough: finalPaidThroughIso,
        nextDueDate: finalNextDueIso,
        renewalMode: renewedPeriod?.renewalMode || null,
        status: "PAID",
        reference,
        email: asString(tx.customer?.email || latestEnroll.studentEmail || userRecord.email),
        description: `${programTitle} (${payable.resolvedOption}) • ${studentName}`,
        providerTransactionId: tx.id || null,
        gatewayResponse: tx.gateway_response || null,
        gatewayFeeVerified: hasVerifiedGatewayFee,
        paymentEnvironment,
        verificationStatus: "PAYSTACK_VERIFIED",
        paidAt,
        createdAt: new Date(),
        verifiedAt: new Date(),
        verifiedBy: verifiedUserId ? "portal_return" : "paystack_webhook",
        ...policyAudit,
      };

      const historyEntry = {
        reference,
        amount: expectedBaseAmount,
        customerTotal: providerAmount,
        transactionFee: actualTransactionFee,
        paymentOption: payable.resolvedOption,
        paidAt: paidAt.toISOString(),
        channel: verifiedChannel || "paystack",
        status: "PAID",
      };

      transaction.set(canonicalPaymentRef, paymentData);
      transaction.set(
        attemptRef,
        {
          reference,
          userId,
          status: "SUCCESSFUL",
          paystackRawStatus: "success",
          paystackTransactionId: tx.id || null,
          paymentEnvironment,
          paidAt: paidAt.toISOString(),
          reconciledAt: new Date().toISOString(),
          lastVerifiedAt: new Date().toISOString(),
          gatewayResponse: tx.gateway_response || null,
          failureReason: null,
          verificationSource: verifiedUserId ? "portal_return" : "paystack_webhook",
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
      const invoiceId = asString(
        latestEnroll.invoiceId || metadata.invoiceId || `inv_prog_${programmeEnrollmentId}`
      );
      const nextInvoiceStatus =
        transition.newRemainingBalance <= 0
          ? "PAID"
          : transition.newAmountPaid > 0
          ? "PARTIALLY_PAID"
          : "ISSUED";
      const isRecurringBilling =
        asString(latestEnroll.billingType || metadata.billingType).toUpperCase() === "RECURRING";
      const resolvedPlanCode =
        asString(
          latestEnroll.paystackPlanCode ||
            metadata.paystackPlanCode ||
            tx.plan_object?.plan_code ||
            (typeof tx.plan === "string" ? tx.plan : tx.plan?.plan_code)
        ) || null;
      const resolvedCustomerCode = asString(tx.customer?.customer_code) || null;

      transaction.set(
        enrollRef,
        {
          amountPaid: transition.newAmountPaid,
          remainingBalance: transition.newRemainingBalance,
          paymentStatus: transition.newPaymentStatus,
          enrollmentStatus: transition.newEnrollmentStatus,
          applicationStatus: transition.accessUnlocked ? "active" : "awaiting_payment",
          invoiceId,
          invoiceStatus: nextInvoiceStatus,
          subscriptionId: subId,
          subscriptionStatus: isRecurringBilling ? "ACTIVE" : null,
          ...(resolvedPlanCode ? { paystackPlanCode: resolvedPlanCode } : {}),
          ...(resolvedCustomerCode ? { paystackCustomerCode: resolvedCustomerCode } : {}),
          paidThrough: finalPaidThroughIso,
          nextDueDate: finalNextDueIso,
          lastPaymentReference: reference,
          lastPaidAt: paidAt,
          paymentHistory: FieldValue.arrayUnion(historyEntry),
          updatedAt: new Date(),
        },
        { merge: true }
      );

      // Atomically reconcile linked authoritative invoice record
      const invoiceRef = adminDb.collection("invoices").doc(invoiceId);
      transaction.set(
        invoiceRef,
        {
          id: invoiceId,
          programmeEnrollmentId,
          studentUid: userId,
          programId,
          programTitle,
          status: nextInvoiceStatus,
          amountPaid: transition.newAmountPaid,
          remainingBalance: transition.newRemainingBalance,
          paymentReference: reference,
          paidAt: paidAt.toISOString(),
          updatedAt: new Date(),
        },
        { merge: true }
      );

      // Atomically upsert canonical billingSubscriptions record for this self-funded programme
      transaction.set(
        subRef,
        {
          ...buildCanonicalSubscriptionWritePayload({
            id: subId,
            accountType: "STUDENT_SELF_FUNDED_PROGRAMME",
            accountId: userId,
            accountName: studentName,
            recipientEmail:
              asString(tx.customer?.email || latestEnroll.studentEmail || userRecord.email) || null,
            studentId: studentDocId,
            studentName,
            programmeEnrollmentId,
            billingResponsibility: "STUDENT_SELF_FUNDED",
            status:
              transition.newRemainingBalance > 0 && !transition.accessUnlocked
                ? "PARTIALLY_PAID"
                : "ACTIVE",
            planId: `prog_enr_${programId || programmeEnrollmentId}`,
            planName: programTitle,
            programmeId: programId || null,
            programmeName: programTitle,
            amount: Number(latestEnroll.approvedFee || expectedBaseAmount),
            amountPaid: transition.newAmountPaid,
            remainingBalance: transition.newRemainingBalance,
            allowDepositAccess: Boolean(latestEnroll.allowDepositAccess),
            depositAmount: Number(latestEnroll.depositAmount || 0),
            currency: "NGN",
            billingCycle: asString(
              latestEnroll.billingCycle || (durationWeeks >= 12 ? "termly" : "monthly")
            ),
            durationWeeks,
            currentPeriodStartAt: renewedPeriod ? renewedPeriod.periodStartAt : paidAt,
            currentPeriodEndAt: finalPaidThroughIso,
            nextDueAt: finalNextDueIso,
            graceEndsAt: renewedPeriod
              ? renewedPeriod.graceEndsAt
              : finalNextDueIso
              ? computeLockdownAt(finalNextDueIso)
              : null,
            lastSuccessfulPaymentAt: paidAt,
            lastPaymentReference: reference,
          }),
          billingType: isRecurringBilling ? "RECURRING" : "ONE_TIME",
          billingInterval: latestEnroll.billingInterval || metadata.billingInterval || null,
          subscriptionStatus: isRecurringBilling ? "ACTIVE" : "ONE_TIME_PAID",
          cancelAtPeriodEnd: false,
          ...(resolvedPlanCode ? { paystackPlanCode: resolvedPlanCode } : {}),
          ...(resolvedCustomerCode ? { paystackCustomerCode: resolvedCustomerCode } : {}),
        },
        { merge: true }
      );

      // Activate the self-funded programme & unlock full portal access for individual students WITHOUT duplicating accounts or touching school tracks
      if (transition.accessUnlocked) {
        const activationFields: Record<string, any> = {
          ...(programId
            ? {
                selectedProgramIds: FieldValue.arrayUnion(programId),
                assignedProgramIds: FieldValue.arrayUnion(programId),
                selfFundedProgramIds: FieldValue.arrayUnion(programId),
                enrolledPrograms: FieldValue.arrayUnion(programTitle),
              }
            : {}),
          paymentStatus: "paid",
          portalAccessStatus: "active",
          status: "ACTIVE",
          accountStatus: "ACTIVE",
          amountPaid: transition.newAmountPaid,
          remainingBalance: transition.newRemainingBalance,
          lastPaymentReference: reference,
          lastPaidAt: paidAt.toISOString(),
          paidThrough: finalPaidThroughIso,
          nextDueDate: finalNextDueIso,
          onboardingActivatedAt: paidAt.toISOString(),
          updatedAt: new Date(),
        };

        const userRef = adminDb.collection("users").doc(userId);
        transaction.set(userRef, activationFields, { merge: true });

        if (indRef && indSnap?.exists) {
          transaction.set(indRef, activationFields, { merge: true });
        }
        if (stdRef && stdSnap?.exists) {
          transaction.set(stdRef, activationFields, { merge: true });
        }
        if (reqRef && reqSnap?.exists) {
          transaction.set(
            reqRef,
            {
              paymentStatus: "paid",
              portalAccessStatus: "active",
              amountPaid: transition.newAmountPaid,
              remainingBalance: transition.newRemainingBalance,
              lastPaymentReference: reference,
              lastPaidAt: paidAt.toISOString(),
              onboardingActivatedAt: paidAt.toISOString(),
              updatedAt: new Date(),
            },
            { merge: true }
          );
        }
      }

      created = true;
    });

    if (created) {
      await resolvePaymentRestrictionsOnPaymentSuccess({
        targetAccountIds: [programmeEnrollmentId, userId],
        subscriptionIds: [`prog_enr_${programmeEnrollmentId}`],
        programmeEnrollmentId,
        paymentReference: reference,
        resolvedByUid: verifiedUserId || "paystack_webhook",
      }).catch(() => undefined);

      await adminDb
        .collection("notifications")
        .doc(`prog_active_${reference}`)
        .set(
          {
            userId,
            recipientId: userId,
            title:
              reconciledStatus === "ACTIVE"
                ? `Programme Activated: ${paymentData.programTitle}`
                : `Deposit Recorded: ${paymentData.programTitle}`,
            message:
              reconciledStatus === "ACTIVE"
                ? `Payment of ₦${Number(paymentData.baseAmount || 0).toLocaleString()} confirmed. ${paymentData.programTitle} is now active in My Learning Tracks.`
                : `Deposit of ₦${Number(paymentData.baseAmount || 0).toLocaleString()} confirmed. Outstanding balance: ₦${Number(paymentData.remainingBalance || 0).toLocaleString()}.`,
            type: "PROGRAMME_PAYMENT_CONFIRMED",
            reference,
            programmeEnrollmentId,
            actionUrl: "/portal/student/courses",
            actionText: "Open My Learning Tracks",
            read: false,
            createdAt: new Date(),
          },
          { merge: true }
        )
        .catch(() => undefined);

      const selfFundedEmail = resolveDeliverableEmail([
        userRecord.verifiedProfileEmail,
        userRecord.contactEmail,
        paymentData.email,
        userRecord.email,
      ]).email;
      const paidAtIsoStr = asString(paymentData.paidAt || new Date().toISOString());
      if (selfFundedEmail) {
        await sendPaymentConfirmationEmail({
          to: selfFundedEmail,
          recipientName: asString(paymentData.studentName || userRecord.fullName || userRecord.name || "Student"),
          recipientUid: userId,
          recipientRole: "student",
          studentOrAccountName: asString(paymentData.studentName || userRecord.fullName || userRecord.name || "Student"),
          programOrPlanName: asString(paymentData.programTitle || paymentData.plan || "Programme"),
          amountPaid: Number(paymentData.customerTotal || paymentData.baseAmount || 0),
          baseAmount: Number(paymentData.baseAmount || 0),
          transactionFee: Number(paymentData.transactionFee || 0),
          remainingBalance: Number(paymentData.remainingBalance || 0),
          currency: "NGN",
          reference,
          paidAtIso: paidAtIsoStr,
          paidThroughLabel: paymentData.paidThrough
            ? formatLagosDate(paymentData.paidThrough) || new Date(paymentData.paidThrough).toLocaleDateString("en-NG")
            : undefined,
          paymentMethod: "Paystack Online Payment",
          billingPath: "/portal/student/courses",
          idempotencyKey: `payment_receipt_${reference}`,
        }).catch((err) => {
          console.error("[payment-reconciliation] Self-funded payment receipt email error:", err);
        });
      }

      await allocateProgrammeTutorEarningsForPayment(adminDb, {
        paymentReference: reference,
        programmeEnrollmentId,
        programId: asString(paymentData.programId) || null,
        programTitle: asString(paymentData.programTitle || paymentData.plan) || "Programme",
        studentId: asString(paymentData.studentId || userId) || null,
        studentName: asString(paymentData.studentName) || "Student",
        payerId: userId,
        payerRole: "student",
        paidAmount: Number(paymentData.baseAmount || 0),
        contractAmount: Number(paymentData.fullContractAmount || paymentData.baseAmount || 0),
        currency: "NGN",
        paymentSource: "PAYSTACK_ONLINE",
        paidAt: paidAtIsoStr,
        explicitDeliveryMode: asString(paymentData.teachingMode) || null,
        isRenewal: Boolean(payable.isRenewal || metadata.isRenewal),
      }).catch((err) => {
        console.error("[payment-reconciliation] Programme tutor earnings allocation failed:", err);
      });
    }

    return { created, payment: paymentData, reference };
  }

  let assignedBilling: Record<string, any> | null = userRecord.billing || null;
  let schoolDocData: Record<string, any> | null = null;
  const resolvedSchoolId = role === "school" ? asString(userRecord.schoolId || metadata.schoolId || userId) : asString(metadata.schoolId);

  if (role === "school" && resolvedSchoolId) {
    const assignedSchoolSnap = await adminDb.collection("schools").doc(resolvedSchoolId).get();
    if (assignedSchoolSnap.exists) {
      schoolDocData = assignedSchoolSnap.data() || {};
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
  let verifiedPrimaryTutorId = "";
  let fullSchoolContractAmount = 0;
  let remainingSchoolBalance = 0;

  // 1. Authoritative resolution for parent multi-item tuition checkout
  if (role === "parent" && Array.isArray(metadata.selectedItems) && metadata.selectedItems.length > 0) {
    for (const rawItem of metadata.selectedItems) {
      const cId = asString(rawItem?.childId);
      if (!cId) throw new Error("PAYMENT_METADATA_INVALID");
      const studentDoc: Record<string, any> | null = await verifyAndLoadStudent(cId, userId, "parent", userRecord.email);
      if (!studentDoc) throw new Error("STUDENT_NOT_FOUND");
      const requestedEnrId = asString(rawItem?.programmeEnrollmentId);
      let matchedEnrData: Record<string, any> | null = null;
      if (requestedEnrId) {
        const enrSnap = await adminDb.collection("programme_enrollments").doc(requestedEnrId).get().catch(() => null);
        if (enrSnap?.exists) {
          matchedEnrData = { id: enrSnap.id, ...(enrSnap.data() || {}) };
        }
      }
      const billingSource = classifyProgrammeBillingSource(matchedEnrData || rawItem || null, studentDoc);
      if (billingSource === "SCHOOL_FUNDED") {
        throw new Error("SCHOOL_FUNDED_PROGRAMME_FORBIDDEN");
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
            contractAmount: Number(
              matchedEnrData.agreedFee ??
                matchedEnrData.approvedFee ??
                matchedEnrData.tuitionFee ??
                matchedEnrData.fee ??
                matchedEnrData.amount ??
                0
            ),
            deliveryType: asString(
              matchedEnrData.deliveryType || matchedEnrData.deliveryOption || matchedEnrData.teachingMode
            ),
            // Strictly scope tutor to this matched enrolment — never leak generic studentDoc.tutorId across programmes
            tutorId: asString(matchedEnrData.tutorId || matchedEnrData.assignedTutorId),
            tutorName: asString(matchedEnrData.tutorName || matchedEnrData.assignedTutorName),
            programId: asString(matchedEnrData.programId || rawItem?.programId || matchedEnrData.id),
            programName: asString(matchedEnrData.programTitle || matchedEnrData.programName || rawItem?.programName || "Enrolled Programme"),
          }
        : {
            ...(await resolveTrustedStudentFeeAndTutor({
              student: studentDoc,
              programId: asString(rawItem?.programId),
              programName: asString(rawItem?.programName),
              config,
              parentBilling: assignedBilling
            })),
            contractAmount: 0,
            deliveryType: "",
          };
      if (resolved.amount <= 0) throw new Error("PAYMENT_PLAN_INVALID");
      verifiedSelectedItems.push({
        id: asString(rawItem?.id || `${cId}_${resolved.programId}`),
        childId: cId,
        childName: asString(studentDoc.fullName || studentDoc.studentName || studentDoc.name || rawItem?.childName || "Enrolled Child"),
        programId: resolved.programId,
        programName: resolved.programName,
        ...(matchedEnrData ? { programmeEnrollmentId: matchedEnrData.id } : {}),
        ...(resolved.contractAmount > 0 ? { contractAmount: resolved.contractAmount } : {}),
        ...(resolved.deliveryType ? { deliveryType: resolved.deliveryType } : {}),
        tutorId: resolved.tutorId,
        tutorName: resolved.tutorName || "",
        amount: resolved.amount
      } as any);
    }
    const totalVerifiedBase = Number(verifiedSelectedItems.reduce((acc, it) => acc + it.amount, 0).toFixed(2));
    verifiedPrimaryTutorId = verifiedSelectedItems.length === 1 ? (verifiedSelectedItems[0]?.tutorId || "") : "";
    const uniqueNames = Array.from(new Set(verifiedSelectedItems.map(i => i.childName).filter(Boolean)));
    plan = {
      id: "parent_multi_tuition",
      name: asString(metadata.planName || (uniqueNames.length > 0 ? `Tuition: ${uniqueNames.join(", ")}` : "Tuition Settlement")),
      role: "student",
      baseAmount: totalVerifiedBase,
      durationWeeks: 4,
      teachingModes: ["Standard Delivery", "Hybrid / Physical"],
      description: "Verified multi-programme parent tuition settlement",
      active: true
    };
  }

  // 2. Authoritative resolution for single student / parent payment
  if ((role === "parent" || role === "student") && verifiedSelectedItems.length === 0) {
    const targetSid = role === "student"
      ? asString(userRecord.studentDocId || metadata.studentId)
      : asString(metadata.studentId);

    if (targetSid) {
      const studentDoc: Record<string, any> | null = await verifyAndLoadStudent(targetSid, userId, role, userRecord.email);
      if (studentDoc) {
        const resolved = await resolveTrustedStudentFeeAndTutor({
          student: studentDoc,
          programId: planId,
          programName: asString(metadata.planName),
          config,
          parentBilling: assignedBilling
        });
        verifiedPrimaryTutorId = resolved.tutorId;
        if (resolved.amount > 0) {
          plan = {
            id: resolved.programId || planId || "assigned_student_plan",
            name: resolved.programName || asString(metadata.planName || "Assigned Tuition Plan"),
            role: "student",
            baseAmount: resolved.amount,
            durationWeeks: 4,
            teachingModes: ["Standard Delivery", "Hybrid / Physical"],
            description: "Database-verified student tuition plan",
            active: true
          };
        }
      }
    }

    if (!plan && enrollmentRequestId) {
      const enrSnap = await adminDb.collection("enrollment_requests").doc(enrollmentRequestId).get();
      if (enrSnap.exists) {
        const enrData = enrSnap.data() || {};
        const enrAmount = Number(enrData.tuitionFee ?? enrData.fee ?? enrData.amount ?? enrData.paymentBaseAmount ?? 0);
        verifiedPrimaryTutorId = verifiedPrimaryTutorId || asString(enrData.tutorId);
        if (enrAmount > 0) {
          plan = {
            id: asString(enrData.planId || planId || "assigned_enrollment_plan"),
            name: asString(enrData.paymentPlanName || enrData.programName || enrData.plan || metadata.planName || "Assigned Tuition Plan"),
            role: "student",
            baseAmount: enrAmount,
            durationWeeks: Number(enrData.durationWeeks || 4),
            teachingModes: ["Standard Delivery", "Hybrid / Physical"],
            description: "Database-verified enrollment plan",
            active: true
          };
        }
      }
    }
  }

  // 3. Authoritative resolution for school payment (supports selective per-programme checkout + legacy 100% / 70% / 50% installments)
  if (role === "school") {
    const attemptMeta =
      attemptDoc?.metadata && typeof attemptDoc.metadata === "object"
        ? (attemptDoc.metadata as Record<string, any>)
        : {};
    const metaSelectedIdsRaw = Array.isArray(metadata.selectedProgramIds)
      ? metadata.selectedProgramIds
      : Array.isArray(attemptMeta.selectedProgramIds)
      ? attemptMeta.selectedProgramIds
      : [];
    const requestedSchoolProgramIds: string[] = metaSelectedIdsRaw
      .map((id: unknown) => asString(id))
      .filter(Boolean);
    const metaPct = Number(metadata.paymentPercentage || attemptMeta.paymentPercentage || 100);

    let handledSelectiveSchool = false;
    if (
      requestedSchoolProgramIds.length > 0 &&
      resolvedSchoolId &&
      schoolDocData &&
      Array.isArray(schoolDocData.programs) &&
      schoolDocData.programs.length > 0
    ) {
      handledSelectiveSchool = true;
      const { rosterStudentCount, subscriptionDocsByProgramId } =
        await loadSchoolRosterCountAndProgrammeSubs(adminDb, resolvedSchoolId);

      const checkoutEval = computeSchoolProgrammeCheckoutSelection({
        rawPrograms: schoolDocData.programs,
        schoolId: resolvedSchoolId,
        rosterStudentCount,
        subscriptionDocsByProgramId,
        selectedProgramIds: requestedSchoolProgramIds,
        requestedPercentage: metaPct,
        requireExplicitSelection: true,
      });

      if (!checkoutEval.valid || checkoutEval.allocations.length === 0) {
        throw new Error(checkoutEval.error?.code || "INVALID_SCHOOL_PROGRAMME_SELECTION");
      }

      verifiedSchoolAllocations = checkoutEval.allocations;
      verifiedSchoolProgramIds = checkoutEval.allocations.map((a) => a.programId);
      fullSchoolContractAmount = checkoutEval.totalStandardSelected;
      remainingSchoolBalance = checkoutEval.totalRemainingAfterPayment;

      const firstAlloc = verifiedSchoolAllocations[0];
      const durWeeks =
        verifiedSchoolAllocations.length === 1
          ? firstAlloc.durationWeeks
          : firstAlloc.billingFrequency === "monthly"
          ? 4
          : 12;

      plan = {
        id:
          verifiedSchoolAllocations.length === 1
            ? `school_prog_${firstAlloc.programId}`
            : "school_selective_programmes",
        name: asString(
          metadata.planName ||
            (verifiedSchoolAllocations.length === 1
              ? firstAlloc.programName
              : `School Programmes (${verifiedSchoolAllocations.length} Selected)`)
        ),
        role: "school",
        baseAmount: checkoutEval.totalPayableNow,
        durationWeeks: durWeeks,
        teachingModes: ["Standard Delivery", "Hybrid / Physical"],
        description: "Database-verified selective school programme invoice",
        active: true,
      };
    }

    if (!handledSelectiveSchool) {
      let schoolBase = Number(assignedBilling?.baseAmount || 0);
      let schoolPlanName = asString(assignedBilling?.planName || metadata.planName || "School Learning Partnership");
      if (schoolBase <= 0 && schoolDocData && Array.isArray(schoolDocData.programs)) {
        const matchedProg = schoolDocData.programs.find((p: any) => p && typeof p === "object" && (p.id === planId || p.programId === planId)) || schoolDocData.programs[0];
        if (matchedProg && typeof matchedProg === "object") {
          schoolBase = Number(matchedProg.price ?? matchedProg.tuitionFee ?? matchedProg.fee ?? matchedProg.amount ?? 0);
          schoolPlanName = asString(matchedProg.title || matchedProg.name || schoolPlanName);
        }
      }
      if (schoolBase <= 0 && config.plans[planId]?.role === "school") {
        schoolBase = Number(config.plans[planId].baseAmount);
        schoolPlanName = config.plans[planId].name;
      }

      if (schoolBase > 0) {
        fullSchoolContractAmount = schoolBase;
        const isPartial = isPartiallyPaidStatus(assignedBilling?.status);
        const existingRemaining = Number(assignedBilling?.remainingBalance || 0);
        const validPct = [100, 70, 50].includes(metaPct) ? metaPct : 100;

        let expectedPayable = schoolBase;
        if (isPartial && existingRemaining > 0 && validPct === 100) {
          expectedPayable = existingRemaining;
          remainingSchoolBalance = 0;
        } else if (validPct < 100) {
          expectedPayable = Number(((schoolBase * validPct) / 100).toFixed(2));
          remainingSchoolBalance = Number(Math.max(0, schoolBase - expectedPayable).toFixed(2));
        }

        const cycle = asString(assignedBilling?.cycle || "termly").toLowerCase();
        plan = {
          id: asString(assignedBilling?.planId || planId || "school_assigned_plan"),
          name: schoolPlanName,
          role: "school",
          baseAmount: expectedPayable,
          durationWeeks: cycle === "termly" ? 12 : 4,
          teachingModes: ["Standard Delivery", "Hybrid / Physical"],
          description: "Admin-assigned school billing plan",
          active: true
        };
      }
    }
  }

  // 4. Fallback to admin-assigned billing on user record if not yet resolved
  if (!plan && assignedBilling && Number(assignedBilling.baseAmount) > 0 && asString(assignedBilling.status || "ACTIVE").toUpperCase() !== "DISABLED") {
    const cycle = asString(assignedBilling.cycle || "monthly").toLowerCase();
    const isPartial = isPartiallyPaidStatus(assignedBilling.status);
    const existingRemaining = Number(assignedBilling.remainingBalance || 0);
    const expectedBase = isPartial && existingRemaining > 0 ? existingRemaining : Number(assignedBilling.baseAmount);
    plan = {
      id: asString(assignedBilling.planId || planId || "assigned_plan"),
      name: asString(assignedBilling.planName || metadata.planName || (role === "school" ? "School Learning Partnership" : "Assigned Tuition Plan")),
      role: role === "school" ? "school" : "student",
      baseAmount: expectedBase,
      durationWeeks: cycle === "termly" ? 12 : 4,
      teachingModes: ["Standard Delivery", "Hybrid / Physical"],
      description: "Admin-assigned billing plan",
      active: true
    };
  }

  if (plan && !plan.active) {
    plan = { ...plan, active: true };
  }
  if (!plan || !(Number(plan.baseAmount) > 0)) {
    throw new Error("PAYMENT_PLAN_INVALID");
  }

  if (role === "school" && plan.role !== "school") throw new Error("PAYMENT_PLAN_ROLE_MISMATCH");
  if (role !== "school" && plan.role !== "student") throw new Error("PAYMENT_PLAN_ROLE_MISMATCH");

  const feeRole = role === "school" ? "school" : "parent";
  const chargePreview = calculateCustomerCharge(plan.baseAmount, getFeePolicy(config, feeRole));
  const providerAmountMinor = Math.round(Number(tx.amount || 0));
  const providerAmount = providerAmountMinor / 100;
  const expectedBaseMinor = Math.round(plan.baseAmount * 100);
  const hasVerifiedGatewayFee = Number.isFinite(Number(tx.fees)) && Number(tx.fees) >= 0;
  const actualTransactionFeeMinor = hasVerifiedGatewayFee ? Math.round(Number(tx.fees)) : 0;
  const actualTransactionFee = hasVerifiedGatewayFee
    ? Number((actualTransactionFeeMinor / 100).toFixed(2))
    : chargePreview.transactionFee;

  const amountMatchesBase = providerAmountMinor === expectedBaseMinor;
  const amountMatchesBasePlusVerifiedFee =
    hasVerifiedGatewayFee && providerAmountMinor === expectedBaseMinor + actualTransactionFeeMinor;

  const integrity = validatePaystackTransactionIntegrity({
    requestedReference: reference,
    txData: tx,
    expectedAmountKobo: expectedBaseMinor,
    expectedBaseAmountKobo: expectedBaseMinor,
    expectedUserId: verifiedUserId || userId,
    expectedRole: role,
    secretKey,
    attemptRecord: attemptDoc,
  });
  if (!integrity.valid) {
    throw new Error(integrity.code || "PAYMENT_AMOUNT_MISMATCH");
  }
  if (!amountMatchesBase && !amountMatchesBasePlusVerifiedFee) {
    throw new Error("PAYMENT_AMOUNT_MISMATCH");
  }

  const customerTotal = providerAmount;

  const canonicalPaymentRef = adminDb.collection("payments").doc(reference);
  const enrollmentRef = enrollmentRequestId ? adminDb.collection("enrollment_requests").doc(enrollmentRequestId) : null;
  let created = false;
  let paymentData: Record<string, any> = {};

  // All non-school tutor allocations run right after transaction commit through the single
  // authoritative server-side resolver (Public Group % splits vs Private Mentorship fixed-cycle payouts).

  await adminDb.runTransaction(async transaction => {
    const paymentSnap = await transaction.get(canonicalPaymentRef);
    if (paymentSnap.exists) return;
    const enrollmentSnap = enrollmentRef ? await transaction.get(enrollmentRef) : null;
    const enrollment = enrollmentSnap?.exists ? enrollmentSnap.data() || {} : {};

    if (enrollmentRequestId) {
      if (role !== "parent") throw new Error("PAYMENT_ENROLLMENT_ROLE_INVALID");
      if (!enrollmentSnap?.exists) throw new Error("ENROLLMENT_NOT_FOUND");
      if (asString(enrollment.parentId) !== userId) throw new Error("ENROLLMENT_OWNER_MISMATCH");
      if (asString(enrollment.planId) && asString(enrollment.planId) !== planId) throw new Error("ENROLLMENT_PLAN_MISMATCH");
      if (asString(enrollment.paymentStatus).toUpperCase() === "PAID") throw new Error("ENROLLMENT_ALREADY_PAID");
    }

    const studentId = asString(metadata.studentId || enrollment.studentId || (role === "student" ? userRecord.studentDocId : ""));
    const tutorId = asString(verifiedPrimaryTutorId || enrollment.tutorId);
    const schoolId = asString(resolvedSchoolId || enrollment.schoolId);
    const studentName = asString(metadata.studentName || enrollment.studentName || enrollment.enrollmentStudentName);
    const paidAt = tx.paid_at ? new Date(tx.paid_at) : new Date();

    if (role === "student") {
      const ownStudentId = asString(userRecord.studentDocId);
      if (!ownStudentId || (studentId && studentId !== ownStudentId)) throw new Error("PAYMENT_STUDENT_OWNER_MISMATCH");
    }
    if (role === "school" && schoolId && asString(userRecord.schoolId || userId) !== schoolId) {
      throw new Error("PAYMENT_SCHOOL_OWNER_MISMATCH");
    }
    if (role === "parent" && studentId && verifiedSelectedItems.length === 0) {
      let studentSnap = await transaction.get(adminDb.collection("individualStudents").doc(studentId));
      if (!studentSnap.exists) studentSnap = await transaction.get(adminDb.collection("students").doc(studentId));
      const sData = studentSnap.data() || {};
      const parentEmailNorm = asString(userRecord.email).toLowerCase();
      const sParentEmail = asString(sData.parentEmail || sData.guardianEmail).toLowerCase();
      const sParentId = asString(sData.parentId || sData.parentUid || sData.parentUserId);
      const ownedDirect = (Boolean(sParentId) && sParentId === userId) || (Boolean(parentEmailNorm) && sParentEmail === parentEmailNorm);
      if (!studentSnap.exists || !ownedDirect) {
        const list = [...(Array.isArray(userRecord.children) ? userRecord.children : []), ...(Array.isArray(userRecord.linkedStudentIds) ? userRecord.linkedStudentIds : [])];
        const inChildrenList = list.some((it: any) => asString(it && typeof it === "object" ? it.id || it.studentId : it) === studentId);
        if (!studentSnap.exists || !inChildrenList) throw new Error("PAYMENT_STUDENT_OWNER_MISMATCH");
      }
    }

    const durationWeeks = resolvePlanDurationWeeks({
      durationWeeks: metadata.durationWeeks || enrollment.durationWeeks || plan.durationWeeks,
      cycle: assignedBilling?.cycle || (plan.durationWeeks >= 12 ? "termly" : "monthly"),
      fallbackWeeks: 4,
    });
    const cycleDays = durationWeeks * 7;

    // Read existing canonical subscription(s) BEFORE any transaction writes
    const targetSchoolDocId = role === "school" ? schoolId || userId : "";
    const primarySubId =
      role === "school"
        ? `school_${targetSchoolDocId}`
        : role === "parent"
        ? `parent_${userId}`
        : `student_${userId}`;
    const primarySubRef = adminDb.collection("billingSubscriptions").doc(primarySubId);
    const primarySubSnap = await transaction.get(primarySubRef);
    const existingPrimarySub = primarySubSnap.exists ? primarySubSnap.data() || {} : null;

    const targetSchoolSnapForRenewal =
      role === "school" && targetSchoolDocId
        ? await transaction.get(adminDb.collection("schools").doc(targetSchoolDocId))
        : null;
    const existingSchoolBilling = targetSchoolSnapForRenewal?.exists
      ? targetSchoolSnapForRenewal.data()?.billing || {}
      : {};

    const targetStudentIds =
      role === "parent" || role === "student"
        ? verifiedSelectedItems.length > 0
          ? Array.from(new Set(verifiedSelectedItems.map((i) => i.childId)))
          : studentId
          ? [studentId]
          : []
        : [];

    const existingChildSubMap = new Map<string, Record<string, any> | null>();
    if (role === "parent" && targetStudentIds.length > 0) {
      for (const cid of targetStudentIds) {
        const cSubSnap = await transaction.get(
          adminDb.collection("billingSubscriptions").doc(`parent_${userId}_child_${cid}`)
        );
        existingChildSubMap.set(cid, cSubSnap.exists ? cSubSnap.data() || {} : null);
      }
    }

    const existingIndStudentSet = new Set<string>();
    const existingStdStudentSet = new Set<string>();
    if ((role === "parent" || role === "student") && targetStudentIds.length > 0) {
      for (const cid of targetStudentIds) {
        if (!cid) continue;
        const [indExistsSnap, stdExistsSnap] = await Promise.all([
          transaction.get(adminDb.collection("individualStudents").doc(cid)),
          transaction.get(adminDb.collection("students").doc(cid)),
        ]);
        if (indExistsSnap.exists) existingIndStudentSet.add(cid);
        if (stdExistsSnap.exists) existingStdStudentSet.add(cid);
      }
    }

    const existingSchoolProgSubMap = new Map<string, Record<string, any> | null>();
    if (role === "school" && verifiedSchoolAllocations.length > 0) {
      for (const alloc of verifiedSchoolAllocations) {
        const sSubSnap = await transaction.get(
          adminDb.collection("billingSubscriptions").doc(alloc.subscriptionId)
        );
        existingSchoolProgSubMap.set(alloc.subscriptionId, sSubSnap.exists ? sSubSnap.data() || {} : null);
      }
    }

    const priorPeriodEnd =
      existingPrimarySub?.currentPeriodEndAt ||
      existingPrimarySub?.nextDueAt ||
      (role === "school"
        ? existingSchoolBilling?.paidThrough || existingSchoolBilling?.nextDueDate
        : userRecord.billing?.paidThrough || userRecord.billing?.nextDueDate) ||
      null;
    const priorGraceEndsAt = existingPrimarySub?.graceEndsAt || null;

    const isSchoolPartial = role === "school" && remainingSchoolBalance > 0;
    const renewedPeriod = !isSchoolPartial
      ? calculateRenewedPeriod({
          currentPeriodEndAt: priorPeriodEnd,
          graceEndsAt: priorGraceEndsAt,
          paidAt,
          durationWeeks,
        })
      : null;

    const paidThrough = renewedPeriod
      ? renewedPeriod.periodEndAt
      : parseDateSafe(priorPeriodEnd) || new Date(paidAt.getTime() + cycleDays * 24 * 60 * 60 * 1000);
    const quarterNumber = Math.floor(paidAt.getMonth() / 3) + 1;
    const escrowQuarter = `Q${quarterNumber} ${paidAt.getFullYear()}`;
    const paymentSource = asString(metadata.paymentSource || "This Quarter's Escrow Account");

    let tutorName: string | null = null;
    let tutorEmail: string | null = null;
    if (tutorId) {
      const tutorSnap = await transaction.get(adminDb.collection("users").doc(tutorId));
      const tutor = tutorSnap.exists ? tutorSnap.data() || {} : {};
      tutorName = tutor.name || tutor.displayName || tutor.email || tutorId;
      tutorEmail = tutor.email || null;
    }

    const hasVerifiedTutorAllocation = Boolean(
      tutorId ||
      (verifiedSelectedItems.length > 0 && verifiedSelectedItems.some(i => Boolean(i.tutorId) && i.tutorId !== "lead_tutor"))
    );
    const verifiedChannel = asString(tx.channel) || null;
    const policyAudit = extractPolicyAuditFromMetadata(metadata, userId, paidAt);

    paymentData = {
      userId,
      parentId: role === "parent" ? userId : null,
      schoolId: role === "school" ? schoolId || userId : schoolId || null,
      studentId: studentId || null,
      studentName: studentName || null,
      studentIds: verifiedSelectedItems.length > 0 ? Array.from(new Set(verifiedSelectedItems.map(i => i.childId))) : (studentId ? [studentId] : []),
      selectedItems: verifiedSelectedItems.length > 0 ? verifiedSelectedItems : null,
      selectedProgramIds: verifiedSchoolProgramIds.length > 0 ? verifiedSchoolProgramIds : null,
      schoolProgrammeAllocations: verifiedSchoolAllocations.length > 0 ? verifiedSchoolAllocations : null,
      programmeId: verifiedSchoolProgramIds.length === 1 ? verifiedSchoolProgramIds[0] : null,
      tutorId: tutorId || null,
      tutorName,
      tutorEmail,
      enrollmentRequestId: enrollmentRequestId || null,
      enrollmentStudentName: studentName || null,
      subscriptionId:
        verifiedSchoolAllocations.length === 1
          ? verifiedSchoolAllocations[0].subscriptionId
          : primarySubId,
      planId,
      plan: plan.name,
      baseAmount: plan.baseAmount,
      fullContractAmount: fullSchoolContractAmount || plan.baseAmount,
      remainingBalance: role === "school" ? remainingSchoolBalance : 0,
      transactionFee: actualTransactionFee,
      estimatedTransactionFee: chargePreview.transactionFee,
      amount: customerTotal,
      amountInNaira: true,
      amountMinor: providerAmountMinor,
      providerAmount: providerAmountMinor,
      customerTotal,
      currency: "NGN",
      durationWeeks,
      cycleDays,
      renewalMode: renewedPeriod?.renewalMode || null,
      teachingMode: asString(metadata.teachingMode || enrollment.teachingMode || enrollment.modeOfTeaching || plan.teachingModes[0]),
      channel: verifiedChannel,
      paymentMethod: verifiedChannel || asString(metadata.paymentMethod) || "paystack",
      checkoutProvider: "paystack",
      paymentSource,
      escrowQuarter,
      paidThrough: paidThrough.toISOString(),
      nextDueDate: paidThrough.toISOString(),
      status: "PAID",
      reference,
      email: asString(tx.customer?.email || userRecord.email),
      description: `${plan.name} • ${studentName || (role === "school" ? "School account" : "Student account")}`,
      providerTransactionId: tx.id || null,
      gatewayResponse: tx.gateway_response || null,
      gatewayFeeVerified: Number.isFinite(Number(tx.fees)),
      paymentEnvironment,
      verificationStatus: "PAYSTACK_VERIFIED",
      paidAt,
      createdAt: new Date(),
      verifiedAt: new Date(),
      verifiedBy: verifiedUserId ? "portal_return" : "paystack_webhook",
      walletCredited: false,
      walletCreditedAmount: 0,
      ...policyAudit
    };

    transaction.create(canonicalPaymentRef, paymentData);
    transaction.set(
      attemptRef,
      {
        reference,
        userId,
        status: "SUCCESSFUL",
        paystackRawStatus: "success",
        paystackTransactionId: tx.id || null,
        paymentEnvironment,
        paidAt: paidAt.toISOString(),
        reconciledAt: new Date().toISOString(),
        lastVerifiedAt: new Date().toISOString(),
        gatewayResponse: tx.gateway_response || null,
        failureReason: null,
        verificationSource: verifiedUserId ? "portal_return" : "paystack_webhook",
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
    created = true;

    // Update school billing record & canonical subscription(s)
    if (role === "school" && (schoolId || userId)) {
      const targetSchoolRef = adminDb.collection("schools").doc(schoolId || userId);
      const schoolName = asString(
        targetSchoolSnapForRenewal?.data()?.schoolName ||
          targetSchoolSnapForRenewal?.data()?.name ||
          userRecord.name ||
          "School"
      );
      const schoolRecipientEmail = asString(tx.customer?.email || userRecord.email) || null;
      const nowIso = new Date().toISOString();

      if (verifiedSchoolAllocations.length > 0) {
        const latestSchoolData = targetSchoolSnapForRenewal?.exists
          ? targetSchoolSnapForRenewal.data() || {}
          : {};
        const allocById = new Map(verifiedSchoolAllocations.map((a) => [a.programId, a]));
        const rawPrograms = Array.isArray(latestSchoolData.programs)
          ? latestSchoolData.programs
          : [];

        const updatedPrograms = rawPrograms.map((rawProg: any, idx: number) => {
          if (!rawProg || typeof rawProg !== "object") return rawProg;
          const pid = asString(rawProg.id || rawProg.programId || `prog-${idx + 1}`);
          const alloc = allocById.get(pid);
          if (!alloc) {
            return rawProg;
          }

          const priorSub = existingSchoolProgSubMap.get(alloc.subscriptionId) || null;
          const progRenewed =
            alloc.remainingBalanceAfterPayment === 0
              ? calculateRenewedPeriod({
                  currentPeriodEndAt:
                    priorSub?.currentPeriodEndAt ||
                    priorSub?.nextDueAt ||
                    rawProg.paidThrough ||
                    rawProg.nextDueDate ||
                    null,
                  graceEndsAt: priorSub?.graceEndsAt || null,
                  paidAt,
                  durationWeeks: alloc.durationWeeks,
                })
              : null;

          const newAmountPaid = Number((alloc.priorAmountPaid + alloc.amountAllocated).toFixed(2));
          const newRemaining = alloc.remainingBalanceAfterPayment;
          const newPaymentStatus = alloc.paymentStatusAfterPayment;
          const progNextDueIso = progRenewed
            ? progRenewed.nextDueAt.toISOString()
            : asString(rawProg.nextDueDate || priorSub?.nextDueAt || paidThrough.toISOString());
          const progPaidThroughIso = progRenewed
            ? progRenewed.periodEndAt.toISOString()
            : asString(rawProg.paidThrough || priorSub?.currentPeriodEndAt || progNextDueIso);

          transaction.set(
            adminDb.collection("billingSubscriptions").doc(alloc.subscriptionId),
            {
              ...buildCanonicalSubscriptionWritePayload({
                id: alloc.subscriptionId,
                accountType: "SCHOOL_PROGRAMME",
                accountId: targetSchoolDocId,
                accountName: `${schoolName} · ${alloc.programName}`,
                recipientEmail: schoolRecipientEmail,
                schoolId: targetSchoolDocId,
                billingResponsibility: "SCHOOL",
                status: newPaymentStatus === "PAID" ? "ACTIVE" : "PARTIALLY_PAID",
                planId: alloc.programId,
                planName: alloc.programName,
                programmeName: alloc.programName,
                amount: alloc.standardFee,
                amountPaid: newAmountPaid,
                remainingBalance: newRemaining,
                currency: "NGN",
                billingCycle: alloc.billingFrequency,
                durationWeeks: alloc.durationWeeks,
                currentPeriodStartAt: progRenewed
                  ? progRenewed.periodStartAt
                  : priorSub?.currentPeriodStartAt || paidAt,
                currentPeriodEndAt: progPaidThroughIso,
                nextDueAt: progNextDueIso,
                graceEndsAt: progRenewed
                  ? progRenewed.graceEndsAt
                  : computeLockdownAt(progNextDueIso),
                lastSuccessfulPaymentAt: paidAt,
                lastPaymentReference: reference,
              }),
              programId: alloc.programId,
              programmeId: alloc.programId,
              lifecyclePolicy: alloc.lifecyclePolicy,
              renewalMethod: alloc.renewalMethod,
            },
            { merge: true }
          );

          return {
            ...rawProg,
            id: pid,
            standardFee: alloc.standardFee,
            amountPaid: newAmountPaid,
            remainingBalance: newRemaining,
            paymentStatus: newPaymentStatus,
            paidThrough: progPaidThroughIso,
            nextDueDate: progNextDueIso,
            lastPaidAt: paidAt.toISOString(),
            lastPaymentReference: reference,
            subscriptionId: alloc.subscriptionId,
            updatedAt: nowIso,
          };
        });

        // Compute aggregate ledger summary across all programmes on the school
        const normalizedAfter = updatedPrograms
          .filter((p: any) => p && typeof p === "object")
          .map((p: any, idx: number) =>
            normalizeSchoolProgrammeRecord(p, idx, { schoolId: targetSchoolDocId })
          );
        const aggBaseAmount = Number(
          normalizedAfter
            .reduce((sum: number, p: any) => sum + Number(p.computedFee || 0), 0)
            .toFixed(2)
        );
        const aggPaidTotal = Number(
          normalizedAfter
            .reduce((sum: number, p: any) => sum + Number(p.amountPaid || 0), 0)
            .toFixed(2)
        );
        const aggRemainingTotal = Number(
          normalizedAfter
            .reduce(
              (sum: number, p: any) =>
                p.isPayableNow || p.paymentStatus === "PARTIALLY_PAID" || p.paymentStatus === "PAYMENT_DUE"
                  ? sum + Number(p.remainingBalance || 0)
                  : sum,
              0
            )
            .toFixed(2)
        );
        const aggSchoolStatus = aggRemainingTotal <= 0 ? "PAID" : "PARTIALLY_PAID";
        const aggCycle = durationWeeks >= 12 ? "termly" : "monthly";

        transaction.set(
          targetSchoolRef,
          {
            status: "ACTIVE",
            onboardingStatus: "ACTIVE",
            partnershipStatus: "ACTIVE",
            paymentStatus: aggSchoolStatus,
            programs: updatedPrograms,
            billing: {
              ...existingSchoolBilling,
              perProgrammeBillingActive: true,
              status: aggSchoolStatus,
              initialPaymentRequired: false,
              lastPaidAt: paidAt.toISOString(),
              lastPaymentReference: reference,
              paymentSource,
              escrowQuarter,
              cycle: existingSchoolBilling?.cycle || aggCycle,
              durationWeeks,
              baseAmount: aggBaseAmount,
              amountPaid: aggPaidTotal,
              remainingBalance: aggRemainingTotal,
              updatedAt: nowIso,
            },
          },
          { merge: true }
        );

        transaction.set(
          primarySubRef,
          {
            ...buildCanonicalSubscriptionWritePayload({
              id: primarySubId,
              accountType: "SCHOOL",
              accountId: targetSchoolDocId,
              accountName: schoolName,
              recipientEmail: schoolRecipientEmail,
              schoolId: targetSchoolDocId,
              billingResponsibility: "SCHOOL",
              status: aggRemainingTotal <= 0 ? "ACTIVE" : "PARTIALLY_PAID",
              planId,
              planName: plan.name,
              amount: aggBaseAmount,
              amountPaid: aggPaidTotal,
              remainingBalance: aggRemainingTotal,
              currency: "NGN",
              billingCycle: aggCycle,
              durationWeeks,
              currentPeriodStartAt: existingPrimarySub?.currentPeriodStartAt || paidAt,
              currentPeriodEndAt: paidThrough.toISOString(),
              nextDueAt: paidThrough.toISOString(),
              graceEndsAt: computeLockdownAt(paidThrough),
              lastSuccessfulPaymentAt: paidAt,
              lastPaymentReference: reference,
            }),
            onboardingStatus: "ACTIVE",
            initialPaymentRequired: false,
            perProgrammeBillingActive: true,
          },
          { merge: true }
        );
      } else {
        const contractTotal = fullSchoolContractAmount > 0 ? fullSchoolContractAmount : plan.baseAmount;
        const amountPaidTotal = Number((contractTotal - remainingSchoolBalance).toFixed(2));
        const schoolBillingCycle = durationWeeks >= 12 ? "termly" : "monthly";
        const schoolNextDueIso = isSchoolPartial
          ? asString(existingSchoolBilling?.nextDueDate || existingPrimarySub?.nextDueAt || paidThrough.toISOString())
          : paidThrough.toISOString();

        transaction.set(targetSchoolRef, {
          status: "ACTIVE",
          onboardingStatus: "ACTIVE",
          partnershipStatus: "ACTIVE",
          paymentStatus: isSchoolPartial ? "PARTIALLY_PAID" : "PAID",
          billing: {
            status: isSchoolPartial ? "PARTIALLY_PAID" : "PAID",
            initialPaymentRequired: false,
            lastPaidAt: paidAt.toISOString(),
            paidThrough: schoolNextDueIso,
            nextDueDate: schoolNextDueIso,
            paymentSource,
            escrowQuarter,
            cycle: schoolBillingCycle,
            durationWeeks,
            baseAmount: contractTotal,
            amountPaid: amountPaidTotal,
            remainingBalance: remainingSchoolBalance,
            updatedAt: nowIso
          }
        }, { merge: true });

        transaction.set(
          primarySubRef,
          {
            ...buildCanonicalSubscriptionWritePayload({
              id: primarySubId,
              accountType: "SCHOOL",
              accountId: targetSchoolDocId,
              accountName: schoolName,
              recipientEmail: schoolRecipientEmail,
              schoolId: targetSchoolDocId,
              billingResponsibility: "SCHOOL",
              status: isSchoolPartial ? "PARTIALLY_PAID" : "ACTIVE",
              planId,
              planName: plan.name,
              amount: contractTotal,
              amountPaid: amountPaidTotal,
              remainingBalance: remainingSchoolBalance,
              currency: "NGN",
              billingCycle: schoolBillingCycle,
              durationWeeks,
              currentPeriodStartAt: renewedPeriod ? renewedPeriod.periodStartAt : (existingPrimarySub?.currentPeriodStartAt || paidAt),
              currentPeriodEndAt: schoolNextDueIso,
              nextDueAt: schoolNextDueIso,
              graceEndsAt: renewedPeriod ? renewedPeriod.graceEndsAt : computeLockdownAt(schoolNextDueIso),
              lastSuccessfulPaymentAt: paidAt,
              lastPaymentReference: reference,
            }),
            onboardingStatus: "ACTIVE",
            initialPaymentRequired: false,
          },
          { merge: true }
        );
      }

      transaction.set(adminDb.collection("users").doc(userId), {
        onboardingStatus: "ACTIVE",
        applicationStatus: "ACTIVE",
        accountStatus: "ACTIVE",
        updatedAt: nowIso
      }, { merge: true });

      transaction.set(adminDb.collection("schoolPartnershipApplications").doc(userId), {
        onboardingStatus: "ACTIVE",
        applicationStatus: "ACTIVE",
        activatedAt: paidAt.toISOString(),
        lastPaymentReference: reference,
        updatedAt: nowIso
      }, { merge: true });
    }

    if (role === "parent" || role === "student") {
      const targetUserRef = adminDb.collection("users").doc(userId);
      const userBillingCycle = durationWeeks >= 12 ? "termly" : "monthly";
      transaction.set(targetUserRef, {
        billing: {
          status: "PAID",
          lastPaidAt: paidAt.toISOString(),
          paidThrough: paidThrough.toISOString(),
          nextDueDate: paidThrough.toISOString(),
          paymentSource,
          escrowQuarter,
          cycle: userBillingCycle,
          durationWeeks,
          baseAmount: plan.baseAmount,
          amountPaid: plan.baseAmount,
          remainingBalance: 0,
          updatedAt: new Date().toISOString()
        }
      }, { merge: true });

      transaction.set(
        primarySubRef,
        buildCanonicalSubscriptionWritePayload({
          id: primarySubId,
          accountType: role === "parent" ? "PARENT" : "INDIVIDUAL_STUDENT",
          accountId: userId,
          accountName: asString(userRecord.fullName || userRecord.name || userRecord.email),
          recipientEmail: asString(tx.customer?.email || userRecord.email) || null,
          parentId: role === "parent" ? userId : null,
          studentId: role === "student" ? studentId || userId : null,
          studentName: role === "student" ? studentName || asString(userRecord.fullName || userRecord.name) : null,
          billingResponsibility: role === "parent" ? "PARENT" : "STUDENT",
          status: "ACTIVE",
          planId,
          planName: plan.name,
          amount: plan.baseAmount,
          amountPaid: plan.baseAmount,
          remainingBalance: 0,
          currency: "NGN",
          billingCycle: userBillingCycle,
          durationWeeks,
          currentPeriodStartAt: renewedPeriod ? renewedPeriod.periodStartAt : paidAt,
          currentPeriodEndAt: paidThrough,
          nextDueAt: paidThrough,
          graceEndsAt: renewedPeriod ? renewedPeriod.graceEndsAt : computeLockdownAt(paidThrough),
          lastSuccessfulPaymentAt: paidAt,
          lastPaymentReference: reference,
        }),
        { merge: true }
      );

      for (const targetSid of targetStudentIds) {
        if (!targetSid) continue;
        const itemForChild = verifiedSelectedItems.find((i) => i.childId === targetSid);
        const childPriorSub = existingChildSubMap.get(targetSid) || null;
        const childDurationWeeks = resolvePlanDurationWeeks({
          durationWeeks: (itemForChild as any)?.durationWeeks || durationWeeks,
          fallbackWeeks: durationWeeks,
        });
        const childRenewed = calculateRenewedPeriod({
          currentPeriodEndAt: childPriorSub?.currentPeriodEndAt || childPriorSub?.nextDueAt || null,
          graceEndsAt: childPriorSub?.graceEndsAt || null,
          paidAt,
          durationWeeks: childDurationWeeks,
        });
        const childPaidThroughIso = childRenewed.periodEndAt.toISOString();

        const indRef = adminDb.collection("individualStudents").doc(targetSid);
        const stdRef = adminDb.collection("students").doc(targetSid);
        const studentPaidPayload = {
          paymentStatus: "PAID",
          status: "ACTIVE",
          remainingBalance: 0,
          lastPaymentReference: reference,
          lastPaidAt: paidAt.toISOString(),
          paidThrough: childPaidThroughIso,
          nextDueDate: childPaidThroughIso
        };
        // Only update existing student documents so we NEVER create a nameless ghost stub doc in the mirror collection
        if (existingIndStudentSet.has(targetSid)) {
          transaction.set(indRef, studentPaidPayload, { merge: true });
        }
        if (existingStdStudentSet.has(targetSid)) {
          transaction.set(stdRef, studentPaidPayload, { merge: true });
        }

        if (role === "parent") {
          const childSubId = `parent_${userId}_child_${targetSid}`;
          const paidForChild = Number(itemForChild?.amount || (targetStudentIds.length === 1 ? plan.baseAmount : 0));
          const childContractAmt = Number(
            (itemForChild as any)?.contractAmount ||
              (itemForChild as any)?.agreedFee ||
              childPriorSub?.agreedFee ||
              childPriorSub?.amount ||
              paidForChild ||
              0
          );
          transaction.set(
            adminDb.collection("billingSubscriptions").doc(childSubId),
            buildCanonicalSubscriptionWritePayload({
              id: childSubId,
              accountType: "PARENT_CHILD",
              accountId: targetSid,
              accountName: asString(itemForChild?.childName || studentName || "Child Learner"),
              recipientEmail: asString(tx.customer?.email || userRecord.email) || null,
              parentId: userId,
              studentId: targetSid,
              studentName: asString(itemForChild?.childName || studentName || "Child Learner"),
              billingResponsibility: "PARENT",
              status: "ACTIVE",
              planId,
              planName: asString(itemForChild?.programName || plan.name),
              programmeName: asString(itemForChild?.programName || plan.name),
              amount: childContractAmt > 0 ? childContractAmt : paidForChild,
              amountPaid: paidForChild > 0 ? paidForChild : childContractAmt,
              remainingBalance: 0,
              currency: "NGN",
              billingCycle: childDurationWeeks >= 12 ? "termly" : "monthly",
              durationWeeks: childDurationWeeks,
              currentPeriodStartAt: childRenewed.periodStartAt,
              currentPeriodEndAt: childRenewed.periodEndAt,
              nextDueAt: childRenewed.nextDueAt,
              graceEndsAt: childRenewed.graceEndsAt,
              lastSuccessfulPaymentAt: paidAt,
              lastPaymentReference: reference,
            }),
            { merge: true }
          );
        }
      }
    }

    if (enrollmentRef) transaction.set(enrollmentRef, {
      paymentStatus: "PAID",
      paymentReference: reference,
      paymentPlanId: planId,
      paymentPlanName: plan.name,
      paymentBaseAmount: plan.baseAmount,
      paymentTransactionFee: actualTransactionFee,
      paymentEstimatedTransactionFee: chargePreview.transactionFee,
      paymentTotal: customerTotal,
      paymentProviderAmount: providerAmount,
      paymentFeeVerified: Number.isFinite(Number(tx.fees)),
      durationWeeks: paymentData.durationWeeks,
      teachingMode: paymentData.teachingMode,
      studentId: studentId || null,
      tutorId: tutorId || null,
      schoolId: schoolId || null,
      ...policyAudit,
      paidAt,
      updatedAt: new Date()
    }, { merge: true });

    // Non-school tutor wallet credits are handled exclusively by the authoritative post-commit
    // allocation resolver (`allocateProgrammeTutorEarningsForPayment`) so no payment can ever
    // double-credit or bypass delivery-mode / private payout-rate rules.
  });

  if (!created) return { created: false, payment: null };

  // Authoritative tutor revenue allocation for all non-school payments (Public Group % OR Private Fixed-Cycle)
  const allocatedTutorRecords: Array<{
    tutorId: string;
    tutorName: string;
    tutorEmail: string;
    earningAmount: number;
    programTitle: string;
    studentName: string;
    allocationModel?: string;
  }> = [];

  if (role !== "school") {
    const paidAtIso =
      paymentData.paidAt instanceof Date
        ? paymentData.paidAt.toISOString()
        : new Date().toISOString();

    if (verifiedSelectedItems.length > 0) {
      for (const item of verifiedSelectedItems) {
        if (item.amount <= 0) continue;
        const itemAny = item as Record<string, any>;
        const alloc = await allocateProgrammeTutorEarningsForPayment(adminDb, {
          paymentReference: reference,
          itemKey: item.id,
          programmeEnrollmentId: asString(itemAny.programmeEnrollmentId) || null,
          programId: item.programId || null,
          programTitle: item.programName || null,
          studentId: item.childId,
          studentName: item.childName,
          payerId: userId,
          payerRole: role,
          paidAmount: item.amount,
          contractAmount: Number(itemAny.contractAmount || item.amount),
          currency: "NGN",
          paymentSource: "PAYSTACK_ONLINE",
          paidAt: paidAtIso,
          explicitDeliveryMode: asString(itemAny.deliveryType) || null,
        }).catch((err) => {
          console.error("[payment-reconciliation] Authoritative tutor allocation failed for item:", item.id, err);
          return null;
        });
        if (alloc?.records?.length) {
          allocatedTutorRecords.push(...alloc.records);
        }
      }
    } else if (plan && plan.baseAmount > 0) {
      const alloc = await allocateProgrammeTutorEarningsForPayment(adminDb, {
        paymentReference: reference,
        programmeEnrollmentId: asString(metadata.programmeEnrollmentId) || null,
        programId: asString(metadata.programId || plan.id || planId) || null,
        programTitle: asString(metadata.programTitle || plan.name) || null,
        studentId: asString(paymentData.studentId || userId) || null,
        studentName: asString(paymentData.studentName) || "Student",
        payerId: userId,
        payerRole: role,
        paidAmount: plan.baseAmount,
        contractAmount: Number(paymentData.fullContractAmount || plan.baseAmount),
        currency: "NGN",
        paymentSource: "PAYSTACK_ONLINE",
        paidAt: paidAtIso,
        explicitDeliveryMode: asString(metadata.deliveryType || paymentData.teachingMode) || null,
      }).catch((err) => {
        console.error("[payment-reconciliation] Authoritative tutor allocation failed:", err);
        return null;
      });
      if (alloc?.records?.length) {
        allocatedTutorRecords.push(...alloc.records);
      }
    }
  }

  // Clear ONLY payment-related restrictions for this account; independent manual administrative restrictions remain active
  const settledTargetIds = [
    userId,
    resolvedSchoolId || "",
    paymentData.studentId || "",
    ...verifiedSelectedItems.map((it) => it.childId),
  ].filter(Boolean);
  const settledSubIds = [
    role === "school" && resolvedSchoolId ? `school_${resolvedSchoolId}` : "",
    role === "parent" ? `parent_${userId}` : "",
    role === "student" ? `student_${userId}` : "",
    ...verifiedSelectedItems.map((it) => `parent_${userId}_child_${it.childId}`),
    ...verifiedSchoolAllocations.map((a) => a.subscriptionId),
  ].filter(Boolean);
  await resolvePaymentRestrictionsOnPaymentSuccess({
    targetAccountIds: settledTargetIds,
    subscriptionIds: settledSubIds,
    paymentReference: reference,
    resolvedByUid: verifiedUserId || "paystack_webhook",
  }).catch(() => undefined);

  const adminUsers = await adminDb
    .collection("users")
    .where("role", "in", ["super_admin", "SUPER_ADMIN", "superadmin", "SUPERADMIN", "admin", "ADMIN"])
    .limit(30)
    .get();
  const paymentSummary = String(role === "school" ? "School" : role === "parent" ? "Parent" : "Student") + " payment received: " + String(paymentData.plan) + " — ₦" + Number(paymentData.customerTotal).toLocaleString() + " (reference " + reference + ").";
  await Promise.all(adminUsers.docs
    .map(d => createPortalNotification({
      recipientId: d.id,
      sendEmail: false,
      title: "Payment received",
      message: paymentSummary,
      type: "PAYMENT_RECEIVED_ADMIN",
      data: { paymentId: reference, payerId: userId, payerRole: role, schoolId: paymentData.schoolId, studentId: paymentData.studentId, amount: paymentData.customerTotal, currency: "NGN" }
    })));
  const payerPortalNotif = await createPortalNotification({
    recipientId: userId,
    title: "Payment confirmed",
    message: `${paymentData.plan} payment for ${paymentData.studentName || "your account"} was verified. Tuition: ₦${paymentData.baseAmount.toLocaleString()}, Paystack fee: ₦${paymentData.transactionFee.toLocaleString()}, customer total: ₦${paymentData.customerTotal.toLocaleString()}. Your paid-through date is ${formatLagosDate(paymentData.paidThrough) || new Date(paymentData.paidThrough).toLocaleDateString("en-NG")}.`,
    type: "PAYMENT_CONFIRMED",
    sendEmail: false,
    actionUrl: role === "school" ? "/portal/school/payments" : role === "parent" ? "/portal/parent/payments" : "/portal/student/payments",
    actionText: "Open Billing Center",
    data: { paymentId: reference, planId, studentId: paymentData.studentId, tutorId: paymentData.tutorId, baseAmount: paymentData.baseAmount, transactionFee: paymentData.transactionFee, customerTotal: paymentData.customerTotal },
  });
  const resolvedPayerEmail = resolveDeliverableEmail([
    userRecord?.verifiedProfileEmail,
    userRecord?.contactEmail,
    paymentData.email,
    userRecord?.email,
    schoolDocData?.billingEmail,
    schoolDocData?.contactEmail,
  ]).email;
  if (resolvedPayerEmail) {
    await sendPaymentConfirmationEmail({
      to: resolvedPayerEmail,
      recipientName: asString(
        role === "school"
          ? schoolDocData?.contactName || schoolDocData?.name || userRecord.name
          : userRecord.fullName || userRecord.name || paymentData.studentName || "Valued Member"
      ),
      recipientUid: userId,
      recipientRole: role,
      studentOrAccountName: asString(
        paymentData.studentName || schoolDocData?.name || userRecord.fullName || userRecord.name || "Your Account"
      ),
      programOrPlanName: asString(paymentData.plan || "Jaystarbliss Programme"),
      amountPaid: Number(paymentData.customerTotal || paymentData.baseAmount || 0),
      baseAmount: Number(paymentData.baseAmount || 0),
      transactionFee: Number(paymentData.transactionFee || 0),
      remainingBalance:
        typeof paymentData.remainingBalance === "number" ? Number(paymentData.remainingBalance) : undefined,
      currency: "NGN",
      reference,
      paidAtIso: asString(paymentData.paidAt || new Date().toISOString()),
      paidThroughLabel: paymentData.paidThrough
        ? formatLagosDate(paymentData.paidThrough) || new Date(paymentData.paidThrough).toLocaleDateString("en-NG")
        : undefined,
      paymentMethod: "Paystack Verified Payment",
      billingPath: role === "school" ? "/portal/school/payments" : role === "parent" ? "/portal/parent/payments" : "/portal/student/payments",
      relatedSubscriptionId: settledSubIds[0] || null,
      idempotencyKey: `payment_receipt_${reference}`,
    }).catch((err) => {
      console.error("[payment-reconciliation] Payment confirmation email error:", err);
    });
  }
  for (const rec of allocatedTutorRecords) {
    if (!rec.tutorId || rec.earningAmount <= 0) continue;
    const deliverableTutorEmail = resolveDeliverableEmail([rec.tutorEmail]).email;
    const modelLabel =
      rec.allocationModel === "PRIVATE_FIXED_CYCLE"
        ? "private mentorship payout"
        : "public group programme share";
    await createPortalNotification({
      recipientId: rec.tutorId,
      email: deliverableTutorEmail || undefined,
      recipientRole: "staff",
      category: "payment_confirmation",
      sendEmail: Boolean(deliverableTutorEmail),
      idempotencyKey: `tutor_student_pay_${reference}_${rec.tutorId}_${rec.programTitle}`,
      title: "Student payment earnings credited",
      message: `${rec.studentName || "A student"} completed payment for ${rec.programTitle}. Your ${modelLabel} of ₦${rec.earningAmount.toLocaleString()} has been credited to your staff wallet.`,
      type: "STUDENT_PAYMENT",
      data: { paymentId: reference, amount: rec.earningAmount, allocationModel: rec.allocationModel || null },
    }).catch(() => undefined);
  }
  return { created: true, payment: paymentData };
}

/**
 * Records a non-successful or pending Paystack verification outcome on `paystackPaymentAttempts/{reference}`
 * WITHOUT writing to `payments/{reference}` or activating any entitlement.
 */
export async function recordPaymentAttemptVerificationState(params: {
  reference: string;
  txData: Record<string, any>;
  source: "portal_return" | "paystack_webhook";
  userId?: string;
}) {
  const reference = asString(params.reference || params.txData?.reference);
  if (!reference) return null;

  const mapped = mapPaystackTransactionStatus(params.txData?.status);
  const nowIso = new Date().toISOString();
  const attemptRef = adminDb.collection("paystackPaymentAttempts").doc(reference);
  const existingSnap = await attemptRef.get().catch(() => null);
  const existingData = existingSnap?.exists ? existingSnap.data() || {} : {};

  // Never downgrade an already reconciled SUCCESSFUL attempt to PENDING/ABANDONED/FAILED
  if (String(existingData.status || "").toUpperCase() === "SUCCESSFUL" && mapped.applicationStatus !== "REVERSED") {
    return mapped;
  }

  await attemptRef
    .set(
      {
        reference,
        ...(params.userId ? { userId: params.userId } : {}),
        status: mapped.applicationStatus,
        paystackRawStatus: mapped.rawStatus,
        paystackTransactionId: params.txData?.id || existingData.paystackTransactionId || null,
        lastVerifiedAt: nowIso,
        gatewayResponse:
          asString(params.txData?.gateway_response) || existingData.gatewayResponse || null,
        failureReason: mapped.isPaid
          ? null
          : asString(params.txData?.gateway_response) || mapped.userMessage,
        verificationSource: params.source,
        updatedAt: nowIso,
      },
      { merge: true }
    )
    .catch(() => undefined);

  return mapped;
}

/**
 * Handles a reversed or refunded Paystack transaction (`data.status === "reversed"` or `charge.reversed` / `refund.processed`).
 * - Marks `paystackPaymentAttempts/{reference}` as `REVERSED`.
 * - Marks `payments/{reference}` (if previously recorded) as `REVERSED` and excludes it from collected revenue.
 * - Re-locks any subscription/enrolment that was activated by that payment reference.
 * - Logs a financial review alert in `treasuryLogs` and `adminAuditLogs`.
 */
export async function reconcileReversedCharge(
  txData: Record<string, any>,
  source: "portal_return" | "paystack_webhook" = "paystack_webhook"
) {
  const reference = asString(txData?.reference);
  if (!reference) {
    throw new Error("PAYMENT_METADATA_INVALID");
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const attemptRef = adminDb.collection("paystackPaymentAttempts").doc(reference);
  const paymentRef = adminDb.collection("payments").doc(reference);

  await attemptRef
    .set(
      {
        reference,
        status: "REVERSED",
        paystackRawStatus: asString(txData?.status || "reversed").toLowerCase(),
        paystackTransactionId: txData?.id || null,
        reversedAt: nowIso,
        lastVerifiedAt: nowIso,
        gatewayResponse: asString(txData?.gateway_response) || "Transaction reversed by Paystack",
        failureReason: "Transaction was reversed or refunded.",
        verificationSource: source,
        requiresFinancialReview: true,
        updatedAt: nowIso,
      },
      { merge: true }
    )
    .catch(() => undefined);

  const paymentSnap = await paymentRef.get().catch(() => null);
  let paymentReversed = false;

  if (paymentSnap?.exists) {
    const payData = paymentSnap.data() || {};
    const priorStatus = asString(payData.status).toUpperCase();

    if (priorStatus !== "REVERSED") {
      paymentReversed = true;
      await paymentRef.set(
        {
          status: "REVERSED",
          reversedAt: nowIso,
          reversalSource: source,
          reversalReason:
            asString(txData?.gateway_response) ||
            "Charge reversed or refunded by payment processor",
          requiresFinancialReview: true,
          updatedAt: now,
        },
        { merge: true }
      );

      const subId = asString(payData.subscriptionId);
      const contractAmount = Number(payData.fullContractAmount || payData.baseAmount || 0);
      const schoolId = asString(payData.schoolId);
      const schoolAllocations = Array.isArray(payData.schoolProgrammeAllocations)
        ? (payData.schoolProgrammeAllocations as SchoolProgrammeAllocationItem[])
        : [];

      if (schoolId && schoolAllocations.length > 0) {
        // Selective per-programme reversal: reverse ONLY the programmes funded by this payment
        const schoolRef = adminDb.collection("schools").doc(schoolId);
        const schoolSnap = await schoolRef.get().catch(() => null);
        const schoolData = schoolSnap?.exists ? schoolSnap.data() || {} : {};
        const allocById = new Map(schoolAllocations.map((a) => [a.programId, a]));

        for (const alloc of schoolAllocations) {
          const pSubRef = adminDb.collection("billingSubscriptions").doc(alloc.subscriptionId);
          const pSubSnap = await pSubRef.get().catch(() => null);
          const pSub = pSubSnap?.exists ? pSubSnap.data() || {} : {};
          const currentPaid = Number(pSub.amountPaid ?? 0);
          const nextPaid = Number(Math.max(0, currentPaid - Number(alloc.amountAllocated || 0)).toFixed(2));
          const stdFee = Number(pSub.amount ?? alloc.standardFee ?? 0);
          const nextRem = Number(Math.max(0, stdFee - nextPaid).toFixed(2));
          await pSubRef
            .set(
              {
                status: nextPaid > 0 && nextRem > 0 ? "PARTIALLY_PAID" : "LOCKED",
                amountPaid: nextPaid,
                remainingBalance: nextRem,
                reversalFlaggedAt: nowIso,
                lastReversalReference: reference,
                requiresFinancialReview: true,
                updatedAt: nowIso,
              },
              { merge: true }
            )
            .catch(() => undefined);
        }

        const rawPrograms = Array.isArray(schoolData.programs) ? schoolData.programs : [];
        const updatedPrograms = rawPrograms.map((rawProg: any, idx: number) => {
          if (!rawProg || typeof rawProg !== "object") return rawProg;
          const pid = asString(rawProg.id || rawProg.programId || `prog-${idx + 1}`);
          const alloc = allocById.get(pid);
          if (!alloc) return rawProg;
          const prevPaid = Number(rawProg.amountPaid ?? 0);
          const nextPaid = Number(Math.max(0, prevPaid - Number(alloc.amountAllocated || 0)).toFixed(2));
          const stdFee = Number(rawProg.standardFee ?? alloc.standardFee ?? 0);
          const nextRem = Number(Math.max(0, stdFee - nextPaid).toFixed(2));
          const nextPayStatus = nextPaid > 0 && nextRem > 0 ? "PARTIALLY_PAID" : "PAYMENT_DUE";
          return {
            ...rawProg,
            amountPaid: nextPaid,
            remainingBalance: nextRem,
            paymentStatus: nextPayStatus,
            lastReversalReference: reference,
            updatedAt: nowIso,
          };
        });

        const normAfter = updatedPrograms
          .filter((p: any) => p && typeof p === "object")
          .map((p: any, idx: number) => normalizeSchoolProgrammeRecord(p, idx, { schoolId }));
        const aggPaid = Number(normAfter.reduce((s: number, p: any) => s + Number(p.amountPaid || 0), 0).toFixed(2));
        const aggRem = Number(normAfter.reduce((s: number, p: any) => s + Number(p.remainingBalance || 0), 0).toFixed(2));
        const hasAnyPaid = normAfter.some((p: any) => p.paymentStatus === "PAID" || p.paymentStatus === "PARTIALLY_PAID");

        await schoolRef
          .set(
            {
              paymentStatus: aggRem <= 0 ? "PAID" : hasAnyPaid ? "PARTIALLY_PAID" : "UNPAID",
              programs: updatedPrograms,
              "billing.status": aggRem <= 0 ? "PAID" : hasAnyPaid ? "PARTIALLY_PAID" : "LOCKED",
              "billing.amountPaid": aggPaid,
              "billing.remainingBalance": aggRem,
              "billing.lastReversalReference": reference,
              "billing.updatedAt": nowIso,
            },
            { merge: true }
          )
          .catch(() => undefined);
      } else {
        if (subId) {
          await adminDb
            .collection("billingSubscriptions")
            .doc(subId)
            .set(
              {
                status: "LOCKED",
                amountPaid: 0,
                remainingBalance: contractAmount,
                reversalFlaggedAt: nowIso,
                lastReversalReference: reference,
                requiresFinancialReview: true,
                updatedAt: nowIso,
              },
              { merge: true }
            )
            .catch(() => undefined);
        }

        if (schoolId) {
          await adminDb
            .collection("schools")
            .doc(schoolId)
            .set(
              {
                paymentStatus: "UNPAID",
                onboardingStatus: "PAYMENT_LOCKED",
                "billing.status": "LOCKED",
                "billing.amountPaid": 0,
                "billing.remainingBalance": contractAmount,
                "billing.lastReversalReference": reference,
                "billing.updatedAt": nowIso,
              },
              { merge: true }
            )
            .catch(() => undefined);
        }
      }

      const programmeEnrollmentId = asString(payData.programmeEnrollmentId);
      if (programmeEnrollmentId) {
        await adminDb
          .collection("programme_enrollments")
          .doc(programmeEnrollmentId)
          .set(
            {
              paymentStatus: "UNPAID",
              enrollmentStatus: "APPROVED_AWAITING_PAYMENT",
              amountPaid: 0,
              remainingBalance: contractAmount,
              lastReversalReference: reference,
              updatedAt: now,
            },
            { merge: true }
          )
          .catch(() => undefined);
      }
      await reverseProgrammeTutorEarningsForPayment(adminDb, {
        paymentReference: reference,
        reason: asString(txData?.gateway_response) || `Paystack charge reversed (${source})`,
        actorUid: source,
        actorName: source,
        source: "PAYSTACK_REVERSAL",
      }).catch((err) => {
        console.error("[payment-reconciliation] Programme tutor earnings reversal failed:", err);
      });
    }
  }

  await adminDb
    .collection("treasuryLogs")
    .add({
      type: "PAYSTACK_CHARGE_REVERSED",
      reference,
      source,
      paymentReversed,
      amountMinor: Number(txData?.amount || 0),
      gatewayResponse: asString(txData?.gateway_response) || null,
      requiresFinancialReview: true,
      createdAt: now,
    })
    .catch(() => undefined);

  return {
    reference,
    status: "REVERSED" as const,
    paymentReversed,
  };
}


