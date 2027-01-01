import type { Handler } from "@netlify/functions";
import { adminAuth, adminDb, hasAdminAuth, hasAdminDb, applyRequestDatabaseHeader } from "../../api/_lib/firebase-admin";
import {
  getPaymentConfig,
  getUserRecord,
  normaliseRole,
  isPrivilegedRole,
  isActiveRecord,
  isSuccessfulPaymentRecord,
  isPartiallyPaidStatus,
  extractPaymentBaseAmountNaira
} from "../../api/_lib/billing";
import { FieldValue } from "firebase-admin/firestore";
import {
  buildStudentRenewalAlignmentPatch,
  dedupeAndFilterParentChildren,
  hasStructuredEmbeddedEnrollments,
  normalizeRenewalAlignmentDate,
  shouldAlignBillingSubscriptionRecord,
  shouldAlignProgrammeEnrollmentRecord,
  shouldSynthesizeActiveConfiguredProgramme,
} from "../../api/_lib/billing-account-hygiene";
import {
  buildBrandedEmailHtml,
  buildPlainTextEmail,
  createPortalNotification,
  RESEND_CONFIG,
  sendPaymentConfirmationEmail,
  sendResendEmail,
  validateRecipientEmail,
} from "../../api/_lib/email";
import {
  type BillingSubscriptionRecord,
  evaluateSubscriptionState,
  formatLagosDate,
  parseDateSafe,
  resolvePlanDurationWeeks,
} from "../../api/_lib/subscription-core";
import {
  buildCanonicalSubscriptionWritePayload,
  normalizeSubscriptionFromSource,
  resolvePaymentRestrictionsOnPaymentSuccess,
} from "../../api/_lib/subscription-service";
import {
  applyManualRestrictionToTarget,
  buildBulkLockPreview,
  liftManualRestrictions,
} from "../../api/_lib/restriction-service";
import {
  type AccountRestrictionRecord,
  type BulkLockTargetInput,
  type RestrictionTargetAccountType,
  isPaymentRestrictionRecord,
  isRestrictionActiveAt,
} from "../../api/_lib/restriction-core";
import {
  computeManualPaymentRecordAndTransition,
  computeManualPaymentReversalAndTransition,
  validateProgrammeEnrollmentManualPaymentEligibility,
  type ManualPaymentTargetType,
} from "../../api/_lib/manual-payment-core";
import {
  buildSchoolProgrammeSubscriptionId,
  computeComplimentaryOfferEndDate,
  evaluateComplimentaryOfferStatus,
  getLagosCalendarDateKey,
  normalizeSchoolProgrammeRecord,
} from "../../api/_lib/school-programme-entitlement";
import {
  allocateProgrammeTutorEarningsForPayment,
  reallocatePaymentTutorEarnings,
  reverseProgrammeTutorEarningsForPayment,
  updateProgrammeEnrollmentTutorAssignment,
} from "../../api/_lib/programme-tutor-earnings-service";
import {
  formatAssignedTutorsDisplay,
  normalizeEnrolmentTutorEntries,
  normalizeTutorPayoutBasis,
  resolveEffectiveTutorPayoutRate,
} from "../../api/_lib/programme-tutor-earnings-core";
import {
  classifyProgrammeBillingSource,
  computeParentPayableSummary,
  doesChildSubCoverProgramme,
  doesStudentDocBelongToParentStrict,
  extractRecordPeriodEndIso,
  isPaymentVisibleInParentHistory,
  isPaymentVisibleInSchoolHistory,
  isSchoolStudentRecord,
  isSubscriptionRecordCurrentlyCovered,
  isValidHttpUrl,
  resolveCatalogProgramFee,
  resolveProgrammeContractFee,
  resolveProgrammeRemainingBalance,
  selectPreferredStudentSubscription,
} from "../../api/_lib/billing-responsibility";
import {
  buildProgrammeDedupKeys,
  computeFeeAgreementChange,
  isNonBillableOrHistoricalProgramme,
  mergeNonEmptyStudentDocs,
  resolveAuthoritativeNextDueDate,
  resolveCanonicalProgrammeFee,
  resolveEarliestPayableDueDate,
  resolveParentDisplayPaymentStatus,
} from "../../api/_lib/parent-billing-resolver";
import {
  evaluateAutomaticSeriesBillingRollover,
  resolveActiveBillableProgrammesFromSeriesState,
  resolveStudentSeriesBillingState,
} from "../../api/_lib/series-billing-progression";
import { randomUUID } from "node:crypto";

const tokenFromEvent = (event: any) => {
  const header = event.headers?.authorization || event.headers?.Authorization || "";
  return header.startsWith("Bearer ") ? header.slice(7) : "";
};

const response = (statusCode: number, body: Record<string, unknown>) => ({
  statusCode,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  body: JSON.stringify(body)
});

export const handler: Handler = async event => {
  applyRequestDatabaseHeader(event.headers as any);
  if (event.httpMethod !== "POST") return response(405, { error: "Method Not Allowed" });
  if (!hasAdminAuth() || !hasAdminDb()) {
    return response(200, { fallback: true, reason: "ADMIN_SDK_UNAVAILABLE" });
  }
  try {
    const token = tokenFromEvent(event);
    if (!token) return response(401, { error: "Authentication required." });
    const decoded = await adminAuth.verifyIdToken(token);
    const email = String(decoded.email || "").toLowerCase();
    const adminUser = await getUserRecord(decoded.uid, email);
    const adminRole = normaliseRole(adminUser.role);
    const isSuperAdmin = email === "johnrufai242@gmail.com" || adminRole === "superadmin";
    if (!isSuperAdmin && (!isPrivilegedRole(adminRole) || !isActiveRecord(adminUser))) {
      return response(403, { error: "Administrator privileges are required." });
    }

    const actorName = String(
      (adminUser as any)?.fullName ||
        (adminUser as any)?.name ||
        email ||
        decoded.email ||
        "Administrator"
    );

    const body = JSON.parse(event.body || "{}");
    const action = String(body.action || "").toLowerCase();
    const configRef = adminDb.collection("payment_config").doc("settings");

    if (action === "update_plan") {
      if (!isSuperAdmin) return response(403, { error: "Only the super admin can change payment fees or plans." });
      const planId = String(body.planId || "").trim();
      const baseAmount = Number(String(body.baseAmount ?? 0).replace(/[^0-9.]/g, ""));
      const durationWeeks = Number(body.durationWeeks);
      const name = String(body.name || "").trim();
      if (!planId || !Number.isFinite(baseAmount) || baseAmount < 0 || !Number.isFinite(durationWeeks) || durationWeeks < 1 || !name) {
        return response(400, { error: "Plan name, base amount and duration are required." });
      }
      const config = await getPaymentConfig();
      if (!config.plans[planId]) return response(404, { error: "Payment plan was not found." });
      await configRef.set({
        version: Number(config.version || 3),
        plans: {
          ...config.plans,
          [planId]: {
            ...config.plans[planId],
            name,
            baseAmount,
            durationWeeks,
            teachingModes: Array.isArray(body.teachingModes) ? body.teachingModes : config.plans[planId].teachingModes,
            active: body.active !== false
          }
        },
        updatedBy: decoded.uid,
        updatedAt: new Date()
      }, { merge: true });
      return response(200, { updated: true });
    }

    if (action === "update_fee_policy") {
      if (!isSuperAdmin) return response(403, { error: "Only the super admin can change transaction fee settings." });
      const role = String(body.role || "parent").toLowerCase();
      if (role !== "parent" && role !== "school") return response(400, { error: "Fee policy role must be parent or school." });
      const percentage = Number(body.percentage), flat = Number(body.flat), cap = Number(body.cap), waiveFlatBelow = Number(body.waiveFlatBelow);
      if (![percentage, flat, cap, waiveFlatBelow].every(Number.isFinite) || percentage < 0 || flat < 0 || cap < 0 || waiveFlatBelow < 0) {
        return response(400, { error: "Fee policy values must be valid non-negative numbers." });
      }
      const key = role === "school" ? "schoolFeePolicy" : "parentFeePolicy";
      await configRef.set({
        [key]: { percentage, flat, cap, waiveFlatBelow, enabled: body.enabled !== false },
        updatedBy: decoded.uid,
        updatedAt: new Date()
      }, { merge: true });
      return response(200, { updated: true });
    }

    if (action === "set_withdrawal_fee_policy") {
      if (!isSuperAdmin) return response(403, { error: "Only the super admin can change withdrawal fee settings." });
      const percentage = Number(body.percentage), flat = Number(body.flat), cap = Number(body.cap);
      if (![percentage, flat, cap].every(Number.isFinite) || percentage < 0 || flat < 0 || cap < 0) {
        return response(400, { error: "Withdrawal fee values must be valid non-negative numbers." });
      }
      await configRef.set({
        withdrawalFeePolicy: { percentage, flat, cap, enabled: body.enabled !== false },
        updatedBy: decoded.uid,
        updatedAt: new Date()
      }, { merge: true });
      return response(200, { updated: true });
    }

    if (action === "set_minimum_withdrawal") {
      if (!isSuperAdmin) return response(403, { error: "Only the super admin can change wallet withdrawal rules." });
      const amount = Number(body.amount);
      if (!Number.isFinite(amount) || amount < 0) return response(400, { error: "Invalid minimum withdrawal amount." });
      await configRef.set({ minimumWithdrawalAmount: amount, updatedBy: decoded.uid, updatedAt: new Date() }, { merge: true });
      return response(200, { updated: true });
    }

    // Set custom institutional billing for a partner school
    if (action === "set_school_billing") {
      const schoolId = String(body.schoolId || "").trim();
      if (!schoolId) return response(400, { error: "School ID is required." });
      const rawAmount = body.baseAmount ?? body.amount ?? 0;
      const baseAmount = Number(String(rawAmount).replace(/[^0-9.]/g, "")) || 0;
      const cycle = String(body.cycle || "termly").toLowerCase();
      const allowedModes = Array.isArray(body.allowedModes) && body.allowedModes.length > 0
        ? body.allowedModes
        : ["advance_monthly", "advance_termly", "post_monthly", "post_termly"];
      const mode = String(body.mode || allowedModes[0] || (cycle === "monthly" ? "advance_monthly" : "advance_termly"));
      const nextDueDate = body.nextDueDate ? String(body.nextDueDate) : "";
      const status = String(body.status || "ACTIVE").toUpperCase();
      const notes = String(body.notes || "").trim();

      const billingPayload = {
        baseAmount,
        cycle,
        allowedModes,
        mode,
        nextDueDate,
        status,
        notes,
        updatedAt: new Date().toISOString(),
        updatedBy: decoded.uid
      };

      await adminDb.collection("schools").doc(schoolId).set({
        billing: billingPayload,
        updatedAt: new Date().toISOString()
      }, { merge: true });

      try {
        const schoolAdminUsersSnap = await adminDb.collection("users").where("schoolId", "==", schoolId).get();
        if (!schoolAdminUsersSnap.empty) {
          for (const userDoc of schoolAdminUsersSnap.docs) {
            const uRole = normaliseRole(userDoc.data()?.role);
            if (uRole !== "school") continue;
            await userDoc.ref.set({
              billing: billingPayload,
              updatedAt: new Date().toISOString()
            }, { merge: true });
          }
        }
      } catch (syncErr) {
        console.warn("School admin billing user sync notice:", syncErr);
      }

      return response(200, { updated: true, billing: billingPayload });
    }

    // Update programs undergoing for a school (preserving independent per-programme financial records)
    if (action === "update_school_programs") {
      const schoolId = String(body.schoolId || "").trim();
      if (!schoolId) return response(400, { error: "School ID is required." });
      const incomingPrograms = Array.isArray(body.programs) ? body.programs : [];
      const schoolRef = adminDb.collection("schools").doc(schoolId);
      const schoolSnap = await schoolRef.get();
      const existingData = schoolSnap.exists ? schoolSnap.data() || {} : {};
      const existingPrograms = Array.isArray(existingData.programs) ? existingData.programs : [];
      const existingById = new Map<string, any>(
        existingPrograms
          .filter((p: any) => p && typeof p === "object" && p.id)
          .map((p: any) => [String(p.id).trim(), p])
      );
      const actorName = String((adminUser as any)?.fullName || (adminUser as any)?.name || email);
      const nowIso = new Date().toISOString();

      const stripUndefinedDeep = (val: any): any => {
        if (val === undefined) return undefined;
        if (val === null || typeof val !== "object") return val;
        if (val instanceof Date) return val;
        if (Array.isArray(val)) return val.map(stripUndefinedDeep).filter((item) => item !== undefined);
        const proto = Object.getPrototypeOf(val);
        if (proto !== Object.prototype && proto !== null) return val;
        const out: Record<string, any> = {};
        for (const [k, v] of Object.entries(val)) {
          if (v !== undefined) {
            const next = stripUndefinedDeep(v);
            if (next !== undefined) out[k] = next;
          }
        }
        return out;
      };

      const mergedPrograms = stripUndefinedDeep(incomingPrograms.map((rawProg: any, idx: number) => {
        const progId = String(rawProg?.id || rawProg?.programId || `prog-${Date.now()}-${idx}`).trim();
        const prev = existingById.get(progId);
        const preservedFinancial = prev
          ? {
              ...(prev.amountPaid !== undefined ? { amountPaid: prev.amountPaid } : {}),
              ...(prev.remainingBalance !== undefined ? { remainingBalance: prev.remainingBalance } : {}),
              ...(prev.paymentStatus !== undefined ? { paymentStatus: prev.paymentStatus } : {}),
              ...(prev.paidThrough !== undefined ? { paidThrough: prev.paidThrough } : {}),
              ...(prev.lastPaidAt !== undefined ? { lastPaidAt: prev.lastPaidAt } : {}),
              ...(prev.lastPaymentReference !== undefined ? { lastPaymentReference: prev.lastPaymentReference } : {}),
              ...(prev.subscriptionId !== undefined ? { subscriptionId: prev.subscriptionId } : {}),
            }
          : {};

        const nextStatus = String(rawProg?.status || "ACTIVE").trim().toUpperCase();
        const isCompletedOrHistorical = nextStatus === "COMPLETED" || nextStatus === "HISTORICAL";
        const mergedItem: Record<string, any> = {
          ...preservedFinancial,
          ...rawProg,
          id: progId,
          status: nextStatus,
          isHistorical: isCompletedOrHistorical ? Boolean(rawProg?.isHistorical || nextStatus === "HISTORICAL") : false,
          lifecyclePolicy: rawProg?.lifecyclePolicy === "ONE_OFF" ? "ONE_OFF" : "RENEWABLE",
          renewalMethod:
            rawProg?.lifecyclePolicy === "ONE_OFF"
              ? "MANUAL"
              : rawProg?.renewalMethod === "AUTOMATIC"
              ? "AUTOMATIC"
              : "MANUAL",
          paymentRequirement: String(rawProg?.paymentRequirement || "").toUpperCase() === "FREE" ? "FREE" : "PAID",
          subscriptionId: buildSchoolProgrammeSubscriptionId(schoolId, progId),
        };
        if (!isCompletedOrHistorical) {
          delete mergedItem.completedAt;
        }
        return mergedItem;
      }));

      await schoolRef.set(
        {
          programs: mergedPrograms,
          updatedAt: nowIso,
        },
        { merge: true }
      );

      // Sync complimentary / free / fee metadata to canonical per-programme subscription docs without overwriting paid balances
      for (let i = 0; i < mergedPrograms.length; i++) {
        const prog = mergedPrograms[i];
        const norm = normalizeSchoolProgrammeRecord(prog, i, { schoolId });
        const subRef = adminDb.collection("billingSubscriptions").doc(norm.subscriptionId);
        const subSnap = await subRef.get().catch(() => null);
        const existingSub = subSnap && subSnap.exists ? subSnap.data() || {} : null;
        const progIsReopened = norm.status !== "COMPLETED" && norm.status !== "HISTORICAL";
        const shouldResetCompletedSubStatus =
          progIsReopened && String(existingSub?.status || "").toUpperCase() === "COMPLETED";
        const defaultSubStatus =
          norm.paymentRequirement === "FREE" || norm.complimentaryEvaluation.isActiveComplimentary
            ? "EXEMPT"
            : "ACTIVE";

        await subRef.set(
          stripUndefinedDeep({
            id: norm.subscriptionId,
            accountType: "SCHOOL",
            accountId: schoolId,
            accountName: String(existingData.schoolName || existingData.name || "Partner School"),
            recipientEmail: String(existingData.contactEmail || existingData.email || "") || null,
            schoolId,
            programmeId: norm.id,
            programmeName: norm.name,
            planId: `school_prog_${norm.id}`,
            planName: norm.name,
            billingResponsibility: norm.paymentRequirement === "FREE" || norm.complimentaryEvaluation.isActiveComplimentary ? "COMPLIMENTARY" : "SCHOOL",
            amount: norm.standardFee,
            amountPaid: existingSub ? Number(existingSub.amountPaid ?? norm.amountPaid) : norm.amountPaid,
            remainingBalance: existingSub
              ? norm.paymentRequirement === "FREE" || norm.complimentaryEvaluation.isActiveComplimentary
                ? 0
                : Math.max(0, norm.standardFee - Number(existingSub.amountPaid ?? 0))
              : norm.remainingBalance,
            lifecyclePolicy: norm.lifecyclePolicy,
            renewalMethod: norm.renewalMethod,
            paymentRequirement: norm.paymentRequirement,
            complimentaryOffer: norm.complimentaryOffer,
            billingCycle: norm.billingFrequency,
            currency: "NGN",
            ...(progIsReopened ? { completedAt: null } : {}),
            ...(!existingSub?.status || shouldResetCompletedSubStatus ? { status: defaultSubStatus } : {}),
            updatedAt: nowIso,
            updatedBy: decoded.uid,
            updatedByName: actorName,
          }),
          { merge: true }
        );
      }

      return response(200, { updated: true, programs: mergedPrograms });
    }

    if (action === "configure_school_programme_complimentary_offer") {
      const schoolId = String(body.schoolId || "").trim();
      const programId = String(body.programId || "").trim();
      if (!schoolId || !programId) {
        return response(400, { error: "schoolId and programId are required." });
      }
      const schoolRef = adminDb.collection("schools").doc(schoolId);
      const schoolSnap = await schoolRef.get();
      if (!schoolSnap.exists) return response(404, { error: "School was not found." });
      const schoolData = schoolSnap.data() || {};
      const programs = Array.isArray(schoolData.programs) ? [...schoolData.programs] : [];
      const targetIndex = programs.findIndex(
        (p: any) => p && typeof p === "object" && String(p.id || p.programId || "").trim() === programId
      );
      if (targetIndex === -1) {
        return response(404, { error: "Assigned school programme was not found." });
      }

      const targetProg = programs[targetIndex];
      const startDate = String(body.startDate || getLagosCalendarDateKey(new Date())).trim();
      const durationMonths = body.durationMonths !== undefined && body.durationMonths !== null
        ? Math.max(1, Number(body.durationMonths))
        : 3;
      const durationUnit = String(body.durationUnit || "MONTHS").toUpperCase() === "DAYS" ? "DAYS" : "MONTHS";
      const endDate = String(
        body.endDate || computeComplimentaryOfferEndDate(startDate, durationMonths, durationUnit)
      ).trim();

      if (!endDate || endDate < startDate) {
        return response(400, { error: "Complimentary offer endDate must be on or after startDate." });
      }

      const preservedStandardFee = Math.max(
        0,
        Number(
          body.standardFee ??
            targetProg.standardFee ??
            targetProg.baseFee ??
            targetProg.amountPerHead ??
            0
        )
      );
      const actorName = String((adminUser as any)?.fullName || (adminUser as any)?.name || email);
      const nowIso = new Date().toISOString();
      const reason = String(body.reason || "Administrative complimentary grant").trim();

      const offerPayload = {
        enabled: true,
        offerType: ["TEMPORARY_COMPLIMENTARY", "PROMOTIONAL_TRIAL", "SCHOLARSHIP_GRANT"].includes(
          String(body.offerType || "").toUpperCase()
        )
          ? String(body.offerType).toUpperCase()
          : "TEMPORARY_COMPLIMENTARY",
        startDate,
        endDate,
        durationMonths,
        durationUnit,
        standardFee: preservedStandardFee,
        complimentaryFee: 0,
        reason,
        schoolId,
        programId,
        grantedByUid: decoded.uid,
        grantedByName: actorName,
        createdAt: targetProg.complimentaryOffer?.createdAt || nowIso,
        updatedAt: nowIso,
        revokedAt: null,
        revokedByUid: null,
        revokeReason: null,
      };

      const subId = buildSchoolProgrammeSubscriptionId(schoolId, programId);
      programs[targetIndex] = {
        ...targetProg,
        standardFee: preservedStandardFee,
        complimentaryOffer: offerPayload,
        subscriptionId: subId,
      };

      await schoolRef.set({ programs, updatedAt: nowIso }, { merge: true });
      await adminDb.collection("billingSubscriptions").doc(subId).set(
        {
          id: subId,
          accountType: "SCHOOL",
          accountId: schoolId,
          schoolId,
          programmeId: programId,
          programmeName: String(targetProg.name || programId),
          amount: preservedStandardFee,
          remainingBalance: 0,
          complimentaryOffer: offerPayload,
          updatedAt: nowIso,
        },
        { merge: true }
      );

      await adminDb.collection("adminAuditLogs").add({
        action: "SCHOOL_PROGRAMME_COMPLIMENTARY_GRANTED",
        actorUid: decoded.uid,
        actorEmail: email,
        actorName,
        schoolId,
        programId,
        programName: String(targetProg.name || programId),
        offer: offerPayload,
        createdAt: nowIso,
      });

      const evaluation = evaluateComplimentaryOfferStatus(offerPayload as any, preservedStandardFee);
      return response(200, { updated: true, schoolId, programId, offer: offerPayload, evaluation });
    }

    if (action === "revoke_school_programme_complimentary_offer") {
      const schoolId = String(body.schoolId || "").trim();
      const programId = String(body.programId || "").trim();
      const reason = String(body.reason || "Administrative revocation of complimentary offer").trim();
      if (!schoolId || !programId) {
        return response(400, { error: "schoolId and programId are required." });
      }
      const schoolRef = adminDb.collection("schools").doc(schoolId);
      const schoolSnap = await schoolRef.get();
      if (!schoolSnap.exists) return response(404, { error: "School was not found." });
      const schoolData = schoolSnap.data() || {};
      const programs = Array.isArray(schoolData.programs) ? [...schoolData.programs] : [];
      const targetIndex = programs.findIndex(
        (p: any) => p && typeof p === "object" && String(p.id || p.programId || "").trim() === programId
      );
      if (targetIndex === -1) {
        return response(404, { error: "Assigned school programme was not found." });
      }

      const targetProg = programs[targetIndex];
      const actorName = String((adminUser as any)?.fullName || (adminUser as any)?.name || email);
      const nowIso = new Date().toISOString();
      const subId = buildSchoolProgrammeSubscriptionId(schoolId, programId);

      const updatedOffer = targetProg.complimentaryOffer
        ? {
            ...targetProg.complimentaryOffer,
            enabled: false,
            revokedAt: nowIso,
            revokedByUid: decoded.uid,
            revokeReason: reason,
            updatedAt: nowIso,
          }
        : null;

      programs[targetIndex] = {
        ...targetProg,
        complimentaryOffer: updatedOffer,
        subscriptionId: subId,
      };
      const norm = normalizeSchoolProgrammeRecord(programs[targetIndex], targetIndex, { schoolId });

      await schoolRef.set({ programs, updatedAt: nowIso }, { merge: true });
      await adminDb.collection("billingSubscriptions").doc(subId).set(
        {
          id: subId,
          accountType: "SCHOOL",
          accountId: schoolId,
          schoolId,
          programmeId: programId,
          complimentaryOffer: updatedOffer,
          amount: norm.standardFee,
          remainingBalance: norm.remainingBalance,
          status: norm.paymentStatus === "PAID" ? "ACTIVE" : norm.paymentStatus === "PARTIALLY_PAID" ? "PARTIALLY_PAID" : "PENDING",
          updatedAt: nowIso,
        },
        { merge: true }
      );

      await adminDb.collection("adminAuditLogs").add({
        action: "SCHOOL_PROGRAMME_COMPLIMENTARY_REVOKED",
        actorUid: decoded.uid,
        actorEmail: email,
        actorName,
        schoolId,
        programId,
        programName: String(targetProg.name || programId),
        reason,
        resumedStandardFee: norm.standardFee,
        createdAt: nowIso,
      });

      return response(200, {
        updated: true,
        schoolId,
        programId,
        resumedStandardFee: norm.standardFee,
        remainingBalance: norm.remainingBalance,
      });
    }

    // Set custom billing for a Parent or direct Student
    if (action === "set_user_billing") {
      const userId = String(body.userId || "").trim();
      const targetRole = String(body.role || "").toLowerCase();
      if (!userId) return response(400, { error: "User ID is required." });

      const baseAmount = Number(body.baseAmount ?? 0);
      const cycle = String(body.cycle || (targetRole === "parent" ? "monthly" : "monthly")).toLowerCase();
      const mode = String(body.mode || (targetRole === "parent" ? "advance_monthly" : "advance_monthly"));
      const nextDueDate = body.nextDueDate ? String(body.nextDueDate) : "";
      const status = String(body.status || "ACTIVE").toUpperCase();
      const notes = String(body.notes || "").trim();

      const billingPayload = {
        baseAmount,
        cycle,
        mode,
        nextDueDate,
        status,
        notes,
        updatedAt: new Date().toISOString(),
        updatedBy: decoded.uid
      };

      await adminDb.collection("users").doc(userId).set({
        billing: billingPayload,
        updatedAt: new Date().toISOString()
      }, { merge: true });

      return response(200, { updated: true, billing: billingPayload });
    }

    // Send a payment reminder notification (authoritative server-side recipient resolution)
    if (action === "send_payment_reminder") {
      const requestedRecipientId = String(body.recipientId || "").trim();
      const title = String(body.title || "Tuition & Billing Reminder").trim();
      const targetType = String(body.targetType || "SCHOOL").toUpperCase();
      const targetId = String(body.targetId || requestedRecipientId).trim();

      if (!requestedRecipientId && !targetId) {
        return response(400, { error: "Recipient / target ID is required." });
      }

      const nowIso = new Date().toISOString();
      const todayKey = nowIso.slice(0, 10);

      // Authoritatively resolve recipient UID, email, name, and billing path from Firestore
      // (NEVER trust client-supplied body.email)
      let resolvedRecipientUid = requestedRecipientId || targetId;
      let resolvedEmail: string | null = null;
      let resolvedName = "Valued Partner";
      let resolvedRole = targetType === "SCHOOL" ? "school" : "parent";
      let billingPath = targetType === "SCHOOL" ? "/portal/school/payments" : "/portal/parent/payments";

      if (targetType === "SCHOOL") {
        const schoolSnap = await adminDb.collection("schools").doc(targetId).get().catch(() => null);
        if (!schoolSnap?.exists) {
          return response(404, { error: "Partner school record was not found." });
        }
        const s = schoolSnap.data() || {};
        resolvedName = String(s.contactName || s.coordinator || s.schoolName || s.name || "School Administrator").trim();
        resolvedRecipientUid = String(s.adminUid || s.userId || requestedRecipientId || targetId).trim();
        const candidateEmails = [s.contactEmail, s.email];
        if (resolvedRecipientUid && resolvedRecipientUid !== targetId) {
          const adminSnap = await adminDb.collection("users").doc(resolvedRecipientUid).get().catch(() => null);
          if (adminSnap?.exists && adminSnap.data()?.email) {
            candidateEmails.push(adminSnap.data()?.email);
          }
        }
        for (const cand of candidateEmails) {
          const check = validateRecipientEmail(cand);
          if (check.valid && check.normalized) {
            resolvedEmail = check.normalized;
            break;
          }
        }
      } else {
        const userSnap = await adminDb.collection("users").doc(targetId).get().catch(() => null);
        const u = userSnap?.exists ? userSnap.data() || {} : {};
        const roleNorm = normaliseRole(u.role || targetType);
        resolvedRole = roleNorm || "parent";
        resolvedName = String(u.fullName || u.name || u.displayName || "Valued Member").trim();
        resolvedRecipientUid = userSnap?.exists ? userSnap.id : (requestedRecipientId || targetId);

        if (roleNorm === "student") {
          // Guard against sending billing reminders to dependent minor/school/parent-funded students
          const parentId = String(u.parentId || "").trim();
          const schoolId = String(u.schoolId || "").trim();
          if (parentId) {
            const parentSnap = await adminDb.collection("users").doc(parentId).get().catch(() => null);
            if (parentSnap?.exists) {
              const p = parentSnap.data() || {};
              resolvedRecipientUid = parentSnap.id;
              resolvedRole = "parent";
              resolvedName = String(p.fullName || p.name || "Parent / Guardian").trim();
              const check = validateRecipientEmail(p.email);
              resolvedEmail = check.valid ? check.normalized : null;
              billingPath = "/portal/parent/payments";
            }
          } else if (schoolId) {
            const schSnap = await adminDb.collection("schools").doc(schoolId).get().catch(() => null);
            if (schSnap?.exists) {
              const s = schSnap.data() || {};
              resolvedRecipientUid = String(s.adminUid || schoolId).trim();
              resolvedRole = "school";
              resolvedName = String(s.schoolName || s.name || "School Administrator").trim();
              const check = validateRecipientEmail(s.contactEmail || s.email);
              resolvedEmail = check.valid ? check.normalized : null;
              billingPath = "/portal/school/payments";
            }
          } else {
            const check = validateRecipientEmail(u.email);
            resolvedEmail = check.valid ? check.normalized : null;
            billingPath = "/portal/student/payments";
          }
        } else {
          const check = validateRecipientEmail(u.email);
          resolvedEmail = check.valid ? check.normalized : null;
          billingPath = "/portal/parent/payments";
        }
      }

      const dueLabel = body.nextDueDate
        ? `due on ${new Date(body.nextDueDate).toLocaleDateString("en-NG", { dateStyle: "long" })}`
        : "due for renewal";
      const numericAmount = Number(body.amount || 0);
      const amountLabel = numericAmount > 0 ? `₦${numericAmount.toLocaleString("en-NG")}` : "your scheduled amount";
      const message = String(
        body.message ||
          `This is a reminder that your tuition payment of ${amountLabel} is ${dueLabel}. Please log into your portal billing center to review and complete payment.`
      ).trim();

      // 1. Always post portal notification (without triggering a hidden duplicate email)
      let portalNotificationSent = false;
      let portalNotificationId: string | null = null;
      try {
        const portalRes = await createPortalNotification({
          recipientId: resolvedRecipientUid,
          title,
          message,
          type: "PAYMENT_REMINDER",
          sendEmail: false,
          actionUrl: billingPath,
          actionText: "Open Billing Center",
          data: {
            targetType,
            targetId,
            nextDueDate: body.nextDueDate || null,
            amount: numericAmount || null,
            sentAt: nowIso,
          },
        });
        portalNotificationSent = Boolean(portalRes.notificationId);
        portalNotificationId = portalRes.notificationId || null;
      } catch (portalErr) {
        console.error("[billing-admin] Portal payment reminder error:", portalErr);
      }

      // 2. Dispatch branded billing email through central Resend service with delivery tracking
      const idempotencyKey = String(
        body.idempotencyKey || `manual_pay_rem_${targetType}_${targetId}_${todayKey}`
      ).slice(0, 120);

      const templateParams = {
        title,
        previewText: `Payment reminder: ${amountLabel} is ${dueLabel}.`,
        greeting: `Dear ${resolvedName},`,
        messageLines: [
          message,
          "If you have already completed this payment, please disregard this reminder or upload your receipt in the portal.",
        ],
        highlightBox: {
          title: "Billing Summary",
          items: [
            { label: "Amount Due", value: amountLabel },
            { label: "Due Schedule", value: dueLabel },
            { label: "Portal Billing Path", value: `${RESEND_CONFIG.publicAppUrl}${billingPath}` },
          ],
        },
        cta: {
          text: "Open Billing Center",
          url: `${RESEND_CONFIG.publicAppUrl}${billingPath}`,
        },
        footerNote: "Mandatory tuition & billing communication from Jaystarbliss Studios Finance Office.",
      };

      const emailResult = await sendResendEmail({
        to: resolvedEmail || "",
        subject: `${title} — Jaystarbliss Studios`,
        html: buildBrandedEmailHtml(templateParams),
        text: buildPlainTextEmail(templateParams),
        category: "billing",
        recipientUid: resolvedRecipientUid,
        recipientRole: resolvedRole,
        notificationId: portalNotificationId || undefined,
        idempotencyKey,
        templateKey: "manual_payment_reminder",
        retryTemplateData: {
          template: "branded_notice",
          ...templateParams,
        },
      });

      // 3. Only update lastReminderSentAt when email was actually accepted by Resend!
      const billingPatch: Record<string, unknown> = {
        ...(portalNotificationSent ? { lastPortalReminderSentAt: nowIso } : {}),
        ...(emailResult.accepted ? { lastReminderSentAt: nowIso } : {}),
        lastReminderEmailStatus: emailResult.status,
        lastReminderDeliveryId: emailResult.deliveryId || null,
        ...(body.nextDueDate ? { nextDueDate: String(body.nextDueDate) } : {}),
      };

      if (targetType === "SCHOOL") {
        await adminDb.collection("schools").doc(targetId).set({ billing: billingPatch }, { merge: true });
      } else {
        await adminDb.collection("users").doc(targetId).set({ billing: billingPatch }, { merge: true });
      }

      return response(200, {
        sent: portalNotificationSent || emailResult.accepted,
        portalNotificationSent,
        emailAccepted: emailResult.accepted,
        emailStatus: emailResult.status,
        deliveryId: emailResult.deliveryId || null,
        resendMessageId: emailResult.resendMessageId || null,
        recipientEmail: emailResult.recipient || resolvedEmail || null,
        emailError: emailResult.accepted ? null : (emailResult.error || "Email could not be accepted by Resend."),
        sentAt: nowIso,
      });
    }

    // Assign or reassign a tutor to a payment & student with atomic wallet adjustment and duplicate protection
    if (action === "assign_tutor") {
      const tutorId = String(body.tutorId || "").trim(),
        enrollmentRequestId = String(body.enrollmentRequestId || "").trim(),
        paymentId = String(body.paymentId || "").trim();
      if (!tutorId || (!enrollmentRequestId && !paymentId)) {
        return response(400, { error: "Tutor and payment/enrollment context are required." });
      }
      const tutorSnap = await adminDb.collection("users").doc(tutorId).get();
      if (!tutorSnap.exists) return response(404, { error: "Selected tutor account was not found." });
      const tutor = tutorSnap.data() || {}, tutorRole = normaliseRole(tutor.role);
      if (!isActiveRecord(tutor) || !["tutor", "staff"].includes(tutorRole)) {
        return response(400, { error: "Only active tutor/staff accounts can be assigned." });
      }
      let resolvedPaymentId = paymentId, resolvedEnrollmentId = enrollmentRequestId, studentId = String(body.studentId || "").trim();
      if (!resolvedPaymentId && resolvedEnrollmentId) {
        const enrollment = await adminDb.collection("enrollment_requests").doc(resolvedEnrollmentId).get();
        if (!enrollment.exists) return response(404, { error: "Enrollment request was not found." });
        resolvedPaymentId = String(enrollment.data()?.paymentReference || "").trim();
        studentId = studentId || String(enrollment.data()?.studentId || "").trim();
      }
      if (!resolvedPaymentId) return response(400, { error: "The selected enrollment does not have a recorded payment yet." });

      const paymentRef = adminDb.collection("payments").doc(resolvedPaymentId);
      const enrollmentRef = resolvedEnrollmentId ? adminDb.collection("enrollment_requests").doc(resolvedEnrollmentId) : null;

      const prePaySnap = await paymentRef.get();
      if (!prePaySnap.exists) return response(404, { error: "Payment record was not found." });
      const prePay = prePaySnap.data() || {};
      const isSchoolPayment =
        String(prePay.role || "").toLowerCase() === "school" ||
        (Boolean(prePay.schoolId) && !prePay.parentId && String(prePay.billingResponsibility || "").toUpperCase() !== "STUDENT_SELF_FUNDED");

      // Non-school programme payments MUST use the authoritative programme-isolated assignment & audited reallocation flow
      if (
        !isSchoolPayment &&
        (prePay.programmeTutorEarningsAllocated === true ||
          Boolean(prePay.tutorAllocationModel) ||
          String(prePay.tutorAllocationStatus || "").toUpperCase() === "REQUIRES_ADMIN_REVIEW" ||
          Boolean(prePay.programmeEnrollmentId))
      ) {
        const targetStudentId = studentId || String(prePay.studentId || "").trim();
        const targetProgramId = String(body.programId || prePay.programId || "").trim() || null;
        const targetEnrollmentId = String(body.programmeEnrollmentId || prePay.programmeEnrollmentId || "").trim() || null;
        const requestedPayoutRate =
          body.tutorPayoutRate !== undefined && body.tutorPayoutRate !== null && String(body.tutorPayoutRate).trim() !== ""
            ? Number(body.tutorPayoutRate)
            : undefined;
        if (targetStudentId && (targetProgramId || targetEnrollmentId)) {
          await updateProgrammeEnrollmentTutorAssignment(adminDb, {
            studentId: targetStudentId,
            programmeEnrollmentId: targetEnrollmentId,
            programId: targetProgramId,
            programTitle: String(prePay.programTitle || prePay.plan || "").trim() || null,
            tutorId,
            tutorName: String(tutor.name || tutor.displayName || tutor.email || tutorId),
            tutorEmail: String(tutor.email || ""),
            tutorPayoutRate: requestedPayoutRate,
            actorUid: decoded.uid,
            actorName: String((adminUser as any)?.fullName || (adminUser as any)?.name || email || "Administrator"),
            actorEmail: email,
            notes: String(body.reason || "Updated via payment tutor assignment").trim(),
          });
        }
        const reallocated = await reallocatePaymentTutorEarnings(adminDb, {
          paymentReference: resolvedPaymentId,
          programmeEnrollmentId: targetEnrollmentId,
          programId: targetProgramId,
          programTitle: String(prePay.programTitle || prePay.plan || "").trim() || null,
          studentId: targetStudentId || null,
          studentName: String(prePay.studentName || prePay.enrollmentStudentName || "Student"),
          reason: String(body.reason || "Admin tutor assignment / reallocation").trim(),
          actorUid: decoded.uid,
          actorName: String((adminUser as any)?.fullName || (adminUser as any)?.name || email || "Administrator"),
        });
        return response(200, {
          assigned: true,
          reallocated: true,
          tutorId,
          studentId: targetStudentId || null,
          allocation: reallocated.allocation,
        });
      }

      let alreadyAssigned = false;
      let reassignedFrom: string | null = null;
      let studentNameForNotification = "A student";

      await adminDb.runTransaction(async transaction => {
        const paymentSnap = await transaction.get(paymentRef);
        if (!paymentSnap.exists) throw new Error("PAYMENT_NOT_FOUND");
        const payment = paymentSnap.data() || {};
        studentId = studentId || String(payment.studentId || "").trim();
        studentNameForNotification = String(payment.enrollmentStudentName || payment.studentName || "A student");

        const existingTutorId = String(payment.tutorId || "").trim();
        const wasWalletCredited = Boolean(payment.walletCredited);
        const allocatedAmount = Number(payment.tutorPayoutRate || payment.walletCreditedAmount || extractPaymentBaseAmountNaira(payment));
        const isPaid = isSuccessfulPaymentRecord(payment);

        if (existingTutorId === tutorId && wasWalletCredited) {
          alreadyAssigned = true;
          return;
        }

        const studentTargets = studentId
          ? ["individualStudents", "students"].map(col => adminDb.collection(col).doc(studentId))
          : [];
        const targetSnaps = await Promise.all(studentTargets.map(ref => transaction.get(ref)));

        let previousWalletSnap: FirebaseFirestore.DocumentSnapshot | null = null;
        if (existingTutorId && existingTutorId !== tutorId && wasWalletCredited && allocatedAmount > 0) {
          previousWalletSnap = await transaction.get(adminDb.collection("staffWallets").doc(existingTutorId));
        }

        // If reassigning from a previous tutor whose wallet was already credited, reverse their credit safely
        if (existingTutorId && existingTutorId !== tutorId && wasWalletCredited && allocatedAmount > 0 && previousWalletSnap) {
          const prevData = previousWalletSnap.exists ? previousWalletSnap.data() || {} : {};
          const prevAvail = Number(prevData.availableBalance || 0);
          if (prevAvail < allocatedAmount) {
            throw new Error("PREVIOUS_TUTOR_INSUFFICIENT_BALANCE_FOR_REASSIGNMENT");
          }
          reassignedFrom = existingTutorId;
          transaction.set(adminDb.collection("staffWallets").doc(existingTutorId), {
            availableBalance: Number((prevAvail - allocatedAmount).toFixed(2)),
            lifetimeEarned: Number(Math.max(0, Number(prevData.lifetimeEarned || 0) - allocatedAmount).toFixed(2)),
            updatedAt: new Date()
          }, { merge: true });
        }

        const willCreditNewTutor = isPaid && allocatedAmount > 0 && (!wasWalletCredited || existingTutorId !== tutorId);

        transaction.update(paymentRef, {
          tutorId,
          tutorName: tutor.name || tutor.displayName || tutor.email || tutorId,
          tutorEmail: tutor.email || "",
          previousTutorId: existingTutorId && existingTutorId !== tutorId ? existingTutorId : (payment.previousTutorId || null),
          tutorAssignedAt: new Date(),
          tutorAssignedBy: decoded.uid,
          walletCredited: willCreditNewTutor ? true : wasWalletCredited,
          walletCreditedAmount: willCreditNewTutor ? allocatedAmount : (payment.walletCreditedAmount || 0)
        });

        if (enrollmentRef) {
          transaction.set(enrollmentRef, {
            tutorId,
            tutorName: tutor.name || tutor.displayName || tutor.email || tutorId,
            tutorEmail: tutor.email || "",
            assignedAt: new Date(),
            assignedBy: decoded.uid
          }, { merge: true });
        }

        targetSnaps.forEach(snap => {
          if (snap.exists) {
            transaction.set(snap.ref, {
              tutorId,
              assignedTutorId: tutorId,
              assignedTutorName: tutor.name || tutor.displayName || tutor.email || tutorId,
              portalAccessEnabled: true,
              updatedAt: new Date()
            }, { merge: true });
          }
        });

        if (willCreditNewTutor) {
          transaction.set(adminDb.collection("staffWallets").doc(tutorId), {
            availableBalance: FieldValue.increment(allocatedAmount),
            lifetimeEarned: FieldValue.increment(allocatedAmount),
            updatedAt: new Date()
          }, { merge: true });
        }
      });

      if (alreadyAssigned) {
        return response(200, { assigned: true, alreadyAssigned: true, tutorId, studentId: studentId || null });
      }

      await createPortalNotification({
        recipientId: tutorId,
        email: tutor.email,
        title: reassignedFrom ? "Student reassigned to you" : "New student assignment",
        message: `${studentNameForNotification} has been assigned to you. Their paid plan and teaching details are available in your staff dashboard.`,
        type: "STUDENT_ASSIGNMENT",
        data: { studentId, paymentId: resolvedPaymentId, enrollmentRequestId: resolvedEnrollmentId || null, reassignedFrom }
      });
      return response(200, { assigned: true, tutorId, reassignedFrom, studentId: studentId || null });
    }

    // Idempotent server-side internal wallet transfer to a tutor
    if (action === "transfer_to_tutor") {
      const tutorId = String(body.tutorId || "").trim();
      const amount = Number(String(body.amount ?? 0).replace(/[^0-9.]/g, ""));
      const description = String(body.description || "Tutor Teaching Settlement & Allocation").trim();
      const studentId = body.studentId ? String(body.studentId).trim() : null;
      const studentName = body.studentName ? String(body.studentName).trim() : null;
      const reference = String(body.reference || `TRF-${Date.now()}`).trim();

      if (!tutorId || !Number.isFinite(amount) || amount <= 0) {
        return response(400, { error: "Valid tutor and positive transfer amount are required." });
      }

      const tutorSnap = await adminDb.collection("users").doc(tutorId).get();
      if (!tutorSnap.exists) return response(404, { error: "Selected tutor account was not found." });
      const tutor = tutorSnap.data() || {};
      const tutorRole = normaliseRole(tutor.role);
      if (!isActiveRecord(tutor) || !["tutor", "staff"].includes(tutorRole)) {
        return response(400, { error: "Transfers can only be made to active tutor or staff accounts." });
      }

      const paymentRef = adminDb.collection("payments").doc(reference);
      const walletRef = adminDb.collection("staffWallets").doc(tutorId);
      const nowIso = new Date().toISOString();
      const tutorDisplayName = String(tutor.name || tutor.fullName || tutor.displayName || tutor.email || tutorId);

      await adminDb.runTransaction(async transaction => {
        const existingSnap = await transaction.get(paymentRef);
        if (existingSnap.exists) {
          throw new Error("DUPLICATE_PAYMENT_REFERENCE");
        }
        transaction.create(paymentRef, {
          reference,
          type: "transfer_to",
          tutorId,
          staffId: tutorId,
          tutorName: tutorDisplayName,
          tutorEmail: tutor.email || "",
          studentId,
          studentName,
          plan: description,
          description,
          baseAmount: amount,
          customerTotal: amount,
          amount,
          amountInNaira: true,
          transactionFee: 0,
          status: "PAID",
          paymentMethod: "internal_wallet_transfer",
          paidAt: nowIso,
          createdAt: nowIso,
          recordedBy: decoded.uid,
          walletCredited: true,
          walletCreditedAmount: amount
        });
        transaction.set(walletRef, {
          staffId: tutorId,
          staffName: tutorDisplayName,
          availableBalance: FieldValue.increment(amount),
          lifetimeEarned: FieldValue.increment(amount),
          updatedAt: nowIso
        }, { merge: true });
      });

      return response(200, { transferred: true, reference, tutorId, amount });
    }

    // Non-overwriting offline payment recording with partial payment support
    if (action === "record_offline_payment") {
      const targetType = String(body.targetType || "SCHOOL").toUpperCase();
      const payAmount = Number(String(body.amount ?? 0).replace(/[^0-9.]/g, ""));
      const rawReference = String(body.reference || "").trim();
      const txRef = rawReference || `OFFLINE-${Date.now()}`;
      const paymentMethod = String(body.paymentMethod || "bank_transfer").trim();
      const paymentDateIso = body.paymentDate ? new Date(String(body.paymentDate)).toISOString() : new Date().toISOString();
      const notes = String(body.notes || "").trim();

      if (!Number.isFinite(payAmount) || payAmount <= 0) {
        return response(400, { error: "Enter a valid offline payment amount greater than 0." });
      }
      if (!txRef) {
        return response(400, { error: "A unique payment reference is required." });
      }

      const paymentRef = adminDb.collection("payments").doc(txRef);
      let resultingStatus = "PAID";
      let resultingRemainingBalance = 0;

      if (targetType === "SCHOOL") {
        const schoolId = String(body.schoolId || "").trim();
        if (!schoolId) return response(400, { error: "School ID is required for school offline payments." });
        const schoolRef = adminDb.collection("schools").doc(schoolId);

        await adminDb.runTransaction(async transaction => {
          const [existingPaymentSnap, schoolSnap] = await Promise.all([
            transaction.get(paymentRef),
            transaction.get(schoolRef)
          ]);
          if (existingPaymentSnap.exists) {
            throw new Error("DUPLICATE_PAYMENT_REFERENCE");
          }
          if (!schoolSnap.exists) {
            throw new Error("SCHOOL_NOT_FOUND");
          }
          const schoolData = schoolSnap.data() || {};
          const existingBilling = schoolData.billing || {};
          const cycle = String(body.cycle || existingBilling.cycle || "termly").toLowerCase();
          const durationWeeks = cycle === "termly" ? 12 : 4;
          const paidDateObj = new Date(paymentDateIso);
          const nextDueObj = new Date(paidDateObj.getTime() + durationWeeks * 7 * 24 * 60 * 60 * 1000);
          const nextDueDateIso = body.nextDueDate ? new Date(String(body.nextDueDate)).toISOString() : nextDueObj.toISOString();

          const contractBase = Number(existingBilling.baseAmount || body.contractAmount || payAmount);
          const wasPartial = isPartiallyPaidStatus(existingBilling.status);
          const prevPaid = wasPartial
            ? Math.max(0, Number(existingBilling.amountPaid || (contractBase - Number(existingBilling.remainingBalance || contractBase))))
            : 0;
          const cumulativePaid = Number((prevPaid + payAmount).toFixed(2));
          const remaining = contractBase > 0 ? Number(Math.max(0, contractBase - cumulativePaid).toFixed(2)) : 0;
          resultingRemainingBalance = remaining;
          resultingStatus = remaining > 0 ? "PARTIALLY_PAID" : "PAID";

          const schoolName = String(schoolData.name || schoolData.schoolName || body.schoolName || "Partner School");
          const paymentRecord = {
            id: txRef,
            reference: txRef,
            schoolId,
            schoolName,
            studentName: schoolName,
            email: schoolData.email || body.email || "",
            role: "school",
            planId: existingBilling.planId || "school_offline_settlement",
            plan: `Institutional Settlement (${cycle === "termly" ? "Termly" : "Monthly"})${remaining > 0 ? " - Partial" : ""}`,
            description: notes || `Offline ${paymentMethod.replace("_", " ")} settlement for ${schoolName}`,
            baseAmount: payAmount,
            fullContractAmount: contractBase,
            remainingBalance: remaining,
            transactionFee: 0,
            customerTotal: payAmount,
            amount: payAmount,
            amountInNaira: true,
            currency: "NGN",
            status: resultingStatus,
            paymentStatus: resultingStatus,
            paymentMethod,
            cycle,
            durationWeeks,
            paidAt: paymentDateIso,
            createdAt: new Date().toISOString(),
            paidThrough: nextDueDateIso,
            nextDueDate: nextDueDateIso,
            recordedBy: decoded.uid,
            recordedOffline: true,
            notes
          };

          transaction.create(paymentRef, paymentRecord);

          const updatedBilling = {
            ...existingBilling,
            baseAmount: contractBase > 0 ? contractBase : payAmount,
            amountPaid: cumulativePaid,
            remainingBalance: remaining,
            cycle,
            status: resultingStatus,
            lastPaidAt: paymentDateIso,
            paidThrough: nextDueDateIso,
            nextDueDate: nextDueDateIso,
            updatedAt: new Date().toISOString(),
            updatedBy: decoded.uid
          };

          transaction.set(schoolRef, {
            billing: updatedBilling,
            paymentStatus: resultingStatus,
            updatedAt: new Date().toISOString()
          }, { merge: true });
        });

        return response(200, { recorded: true, reference: txRef, status: resultingStatus, remainingBalance: resultingRemainingBalance });
      } else {
        const studentId = String(body.studentId || "").trim();
        if (!studentId) return response(400, { error: "Student ID is required for student offline payments." });

        const [preIndSnap, preStdSnap] = await Promise.all([
          adminDb.collection("individualStudents").doc(studentId).get(),
          adminDb.collection("students").doc(studentId).get(),
        ]);
        const preStudentDoc = preIndSnap.exists
          ? preIndSnap.data() || {}
          : preStdSnap.exists
          ? preStdSnap.data() || {}
          : {};
        const offlineProgramId = String(
          body.programId || body.programmeId || preStudentDoc.currentBillableProgramId || preStudentDoc.programId || ""
        ).trim();
        const offlineProgramTitle = String(
          body.planName || preStudentDoc.currentBillableProgramTitle || preStudentDoc.programName || preStudentDoc.plan || preStudentDoc.course || ""
        ).trim();
        const offlineProgrammeEnrollmentId = String(body.programmeEnrollmentId || "").trim() || null;
        const offlineExplicitDeliveryMode = String(body.deliveryType || body.teachingMode || "").trim() || null;
        let offlineStudentName = String(
          preStudentDoc.fullName || preStudentDoc.studentName || preStudentDoc.name || body.studentName || "Student"
        );
        let offlineParentId = String(
          body.parentId || preStudentDoc.parentId || preStudentDoc.parentUid || ""
        ).trim();
        let offlineContractFee = Number(body.contractAmount || 0);

        await adminDb.runTransaction(async transaction => {
          const indRef = adminDb.collection("individualStudents").doc(studentId);
          const stdRef = adminDb.collection("students").doc(studentId);
          const [existingPaymentSnap, indSnap, stdSnap] = await Promise.all([
            transaction.get(paymentRef),
            transaction.get(indRef),
            transaction.get(stdRef)
          ]);

          if (existingPaymentSnap.exists) {
            throw new Error("DUPLICATE_PAYMENT_REFERENCE");
          }
          const studentDoc = indSnap.exists ? indSnap.data() || {} : stdSnap.exists ? stdSnap.data() || {} : null;
          if (!studentDoc) {
            throw new Error("STUDENT_NOT_FOUND");
          }

          const contractFee = Number(body.contractAmount ?? studentDoc.agreedFee ?? studentDoc.tuitionFee ?? studentDoc.fee ?? studentDoc.amount ?? payAmount);
          offlineContractFee = contractFee > 0 ? contractFee : payAmount;
          const wasPartial = isPartiallyPaidStatus(studentDoc.paymentStatus ?? studentDoc.status);
          const prevPaid = wasPartial
            ? Math.max(0, Number(studentDoc.amountPaid || (contractFee - Number(studentDoc.remainingBalance || contractFee))))
            : 0;
          const cumulativePaid = Number((prevPaid + payAmount).toFixed(2));
          const remaining = contractFee > 0 ? Number(Math.max(0, contractFee - cumulativePaid).toFixed(2)) : 0;
          resultingRemainingBalance = remaining;
          resultingStatus = remaining > 0 ? "PARTIALLY_PAID" : "PAID";

          const cycle = String(body.cycle || studentDoc.cycle || "monthly").toLowerCase();
          const durationWeeks = cycle === "termly" ? 12 : cycle === "weekly" ? 1 : 4;
          const paidDateObj = new Date(paymentDateIso);
          const nextDueObj = new Date(paidDateObj.getTime() + durationWeeks * 7 * 24 * 60 * 60 * 1000);
          const nextDueDateIso = body.nextDueDate ? new Date(String(body.nextDueDate)).toISOString() : nextDueObj.toISOString();

          const resolvedParentId = String(body.parentId || studentDoc.parentId || studentDoc.parentUid || "").trim();
          const studentName = String(studentDoc.fullName || studentDoc.studentName || studentDoc.name || body.studentName || "Student");
          const planName = String(body.planName || studentDoc.currentBillableProgramTitle || studentDoc.programName || studentDoc.plan || studentDoc.course || "Private Tuition");
          offlineStudentName = studentName;
          offlineParentId = resolvedParentId;

          const paymentRecord = {
            id: txRef,
            reference: txRef,
            studentId,
            studentName,
            parentId: resolvedParentId || null,
            parentName: body.parentName || studentDoc.parentName || "",
            email: studentDoc.parentEmail || studentDoc.email || body.email || "",
            role: resolvedParentId ? "parent" : "student",
            programmeEnrollmentId: offlineProgrammeEnrollmentId,
            programId: offlineProgramId || null,
            programTitle: offlineProgramTitle || planName,
            deliveryType: offlineExplicitDeliveryMode || studentDoc.deliveryType || null,
            planId: offlineProgramId || studentDoc.programId || "private_tuition",
            plan: `${planName}${remaining > 0 ? " (Partial Payment)" : ""}`,
            description: notes || `Direct Bank Transfer (${cycle}) for ${studentName}`,
            baseAmount: payAmount,
            fullContractAmount: contractFee,
            remainingBalance: remaining,
            transactionFee: 0,
            customerTotal: payAmount,
            amount: payAmount,
            amountInNaira: true,
            currency: "NGN",
            status: resultingStatus,
            paymentStatus: resultingStatus,
            paymentMethod,
            cycle,
            durationWeeks,
            tutorId: null,
            tutorName: null,
            paidAt: paymentDateIso,
            createdAt: new Date().toISOString(),
            paidThrough: nextDueDateIso,
            nextDueDate: nextDueDateIso,
            recordedBy: decoded.uid,
            recordedOffline: true,
            walletCredited: false,
            walletCreditedAmount: 0,
          };

          transaction.create(paymentRef, paymentRecord);

          const studentUpdate: Record<string, any> = {
            tuitionFee: contractFee > 0 ? contractFee : payAmount,
            amount: contractFee > 0 ? contractFee : payAmount,
            amountPaid: cumulativePaid,
            remainingBalance: remaining,
            cycle,
            paymentStatus: resultingStatus,
            status: resultingStatus === "PAID" ? "ACTIVE" : "PARTIALLY_PAID",
            lastPaidAt: paymentDateIso,
            nextDueDate: nextDueDateIso,
            paidThrough: nextDueDateIso,
            lastPaymentReference: txRef,
            updatedAt: new Date().toISOString()
          };

          if (indSnap.exists) transaction.set(indRef, studentUpdate, { merge: true });
          if (stdSnap.exists) transaction.set(stdRef, studentUpdate, { merge: true });
        });

        let allocationResult: any = null;
        if (payAmount > 0) {
          allocationResult = await allocateProgrammeTutorEarningsForPayment(adminDb, {
            paymentReference: txRef,
            programmeEnrollmentId: offlineProgrammeEnrollmentId,
            programId: offlineProgramId || null,
            programTitle: offlineProgramTitle || null,
            studentId,
            studentName: offlineStudentName,
            payerId: offlineParentId || studentId,
            payerRole: offlineParentId ? "parent" : "student",
            paidAmount: payAmount,
            contractAmount: offlineContractFee > 0 ? offlineContractFee : payAmount,
            explicitDeliveryMode: offlineExplicitDeliveryMode,
            currency: "NGN",
            paymentSource: "ADMIN_OFFLINE_PAYMENT",
            paidAt: paymentDateIso,
          }).catch((err) => {
            console.error("[billing-admin] Programme tutor earnings allocation failed on offline payment:", err);
            return null;
          });
        }

        return response(200, {
          recorded: true,
          reference: txRef,
          status: resultingStatus,
          remainingBalance: resultingRemainingBalance,
          tutorAllocation: allocationResult
            ? {
                allocated: allocationResult.allocated,
                allocationModel: allocationResult.allocationModel || null,
                totalAllocatedAmount: allocationResult.totalAllocatedAmount,
                requiresAdminReview: allocationResult.requiresAdminReview,
                reviewReason: allocationResult.reviewReason || null,
              }
            : null,
        });
      }
    }

    // =========================================================================
    // PART 6: RECORD MANUAL PAYMENT (Authoritative, Audited, Full/Partial)
    // =========================================================================
    if (action === "record_manual_payment") {
      const targetTypeRaw = String(body.targetType || "SCHOOL").trim().toUpperCase();
      const targetType = (
        ["SCHOOL", "PARENT", "INDIVIDUAL_STUDENT", "PROGRAMME_ENROLLMENT"].includes(targetTypeRaw)
          ? targetTypeRaw
          : "SCHOOL"
      ) as ManualPaymentTargetType;
      const targetId = String(
        body.targetId || body.schoolId || body.parentId || body.studentId || body.programmeEnrollmentId || ""
      ).trim();
      const payAmount = Number(String(body.amount ?? 0).replace(/[^0-9.]/g, ""));
      const rawRef = String(body.reference || "").trim();
      const reference = rawRef || `MAN-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      const paymentMethod = String(body.paymentMethod || "bank_transfer").trim();
      const paymentDateIso = body.paymentDate ? new Date(String(body.paymentDate)).toISOString() : new Date().toISOString();
      const notes = String(body.notes || "").trim();
      const proofUrl = body.proofUrl ? String(body.proofUrl).trim() : null;
      const childId = String(body.childId || body.studentId || "").trim();
      const feeItemId = body.feeItemId ? String(body.feeItemId).trim() : null;
      const billingCycleId = body.billingCycleId ? String(body.billingCycleId).trim() : null;
      const overrideEffectiveStartAt = body.overrideEffectiveStartAt ? String(body.overrideEffectiveStartAt) : null;

      if (!targetId) return response(400, { error: "Target account ID is required." });
      if (!Number.isFinite(payAmount) || payAmount <= 0) {
        return response(400, { error: "Enter a valid manual payment amount greater than 0." });
      }
      if (proofUrl && !/^https?:\/\//i.test(proofUrl)) {
        return response(400, { error: "Optional payment proof URL must start with http:// or https://." });
      }

      const actorName = String((adminUser as any)?.fullName || (adminUser as any)?.name || email || "Finance Administrator");
      const paymentRef = adminDb.collection("payments").doc(reference);

      let resultSummary: Record<string, any> = {};
      let manualProgrammeMeta: {
        programId?: string | null;
        programTitle?: string | null;
        programmeEnrollmentId?: string | null;
        studentId?: string | null;
        studentName?: string | null;
        payerId?: string | null;
        payerRole?: string;
        contractAmount?: number;
        explicitDeliveryMode?: string | null;
      } | null = null;
      let notifyUid = "";
      let notifyEmail = "";
      let notifyTitle = "Manual Payment Confirmed";
      let notifyBody = "";
      const unlockTargetIds = new Set<string>([targetId, childId].filter(Boolean));

      await adminDb.runTransaction(async (transaction) => {
        const existingPaySnap = await transaction.get(paymentRef);
        if (existingPaySnap.exists) {
          throw new Error("DUPLICATE_PAYMENT_REFERENCE");
        }

        if (targetType === "SCHOOL") {
          const requestedProgramId = String(body.programId || body.programmeId || "").trim();
          const schoolRef = adminDb.collection("schools").doc(targetId);

          if (requestedProgramId) {
            const subId = buildSchoolProgrammeSubscriptionId(targetId, requestedProgramId);
            const subRef = adminDb.collection("billingSubscriptions").doc(subId);
            const [schoolSnap, subSnap, studSnap, indSnap] = await Promise.all([
              transaction.get(schoolRef),
              transaction.get(subRef),
              transaction.get(adminDb.collection("students").where("schoolId", "==", targetId)),
              transaction.get(adminDb.collection("individualStudents").where("schoolId", "==", targetId)),
            ]);
            if (!schoolSnap.exists) throw new Error("SCHOOL_NOT_FOUND");
            const sData = schoolSnap.data() || {};
            const programs = Array.isArray(sData.programs) ? [...sData.programs] : [];
            const progIndex = programs.findIndex(
              (p: any) => p && typeof p === "object" && String(p.id || p.programId || "").trim() === requestedProgramId
            );
            if (progIndex === -1) throw new Error("SCHOOL_PROGRAMME_NOT_FOUND");

            const rawProg = programs[progIndex];
            const cadetIds = new Set<string>();
            studSnap.docs.forEach((d) => cadetIds.add(d.id));
            indSnap.docs.forEach((d) => cadetIds.add(d.id));
            const billableCount =
              rawProg.billingModel === "per_head"
                ? Math.max(0, cadetIds.size + Number(rawProg.studentAdjustment || 0))
                : 0;
            const existingSub = subSnap.exists ? subSnap.data() || {} : null;
            const normalizedProg = normalizeSchoolProgrammeRecord(rawProg, progIndex, {
              schoolId: targetId,
              billableStudentCount: billableCount,
              canonicalSubDoc: existingSub,
            });

            if (normalizedProg.paymentRequirement === "FREE") {
              throw new Error("CANNOT_RECORD_PAYMENT_FOR_FREE_PROGRAMME");
            }
            if (normalizedProg.complimentaryEvaluation.isActiveComplimentary) {
              throw new Error("CANNOT_RECORD_PAYMENT_FOR_COMPLIMENTARY_PROGRAMME");
            }

            const contractAmount = Number(
              body.contractAmount || normalizedProg.standardFee || payAmount
            );
            const priorPaid = Number(normalizedProg.amountPaid || 0);
            const durationWeeks = resolvePlanDurationWeeks({
              durationWeeks: body.durationWeeks || existingSub?.durationWeeks,
              cycle: body.cycle || normalizedProg.billingFrequency || "termly",
              fallbackWeeks: 12,
            });
            const schoolName = String(sData.schoolName || sData.name || "Partner School");
            const schoolEmail = String(sData.contactEmail || sData.email || body.email || "");

            const computed = computeManualPaymentRecordAndTransition({
              targetType: "SCHOOL",
              targetId,
              accountName: schoolName,
              recipientEmail: schoolEmail,
              schoolId: targetId,
              programmeId: requestedProgramId,
              programmeName: normalizedProg.name,
              subscriptionId: subId,
              feeItemId,
              billingCycleId,
              billingResponsibility: "SCHOOL",
              accountType: "SCHOOL",
              planId: `school_prog_${requestedProgramId}`,
              planName: `${schoolName} — ${normalizedProg.name}`,
              amount: payAmount,
              contractAmount,
              priorAmountPaid: priorPaid,
              paymentMethod,
              paymentDate: paymentDateIso,
              reference,
              notes,
              proofUrl,
              cycle: body.cycle || normalizedProg.billingFrequency || (durationWeeks >= 12 ? "termly" : "monthly"),
              durationWeeks,
              existingPeriodEndAt: existingSub?.currentPeriodEndAt || normalizedProg.paidThrough || normalizedProg.nextDueDate,
              existingGraceEndsAt: existingSub?.graceEndsAt || null,
              overrideEffectiveStartAt,
              verifiedByUid: decoded.uid,
              verifiedByName: actorName,
              verifiedByEmail: email,
            });

            transaction.create(paymentRef, {
              ...computed.paymentRecord,
              schoolProgrammeAllocations: [
                {
                  programId: requestedProgramId,
                  programName: normalizedProg.name,
                  subscriptionId: subId,
                  amountAllocated: payAmount,
                  contractAmount,
                  cumulativePaid: computed.cumulativePaid,
                  remainingBalance: computed.remainingBalance,
                  paymentStatus: computed.isPartial ? "PARTIALLY_PAID" : "PAID",
                },
              ],
            });

            transaction.set(
              subRef,
              {
                ...buildCanonicalSubscriptionWritePayload({
                  id: subId,
                  accountType: "SCHOOL",
                  accountId: targetId,
                  accountName: schoolName,
                  recipientEmail: schoolEmail || null,
                  schoolId: targetId,
                  programmeId: requestedProgramId,
                  programmeName: normalizedProg.name,
                  billingResponsibility: "SCHOOL",
                  status: computed.subscriptionPatch.status,
                  planId: `school_prog_${requestedProgramId}`,
                  planName: normalizedProg.name,
                  amount: computed.subscriptionPatch.amount,
                  amountPaid: computed.subscriptionPatch.amountPaid,
                  remainingBalance: computed.subscriptionPatch.remainingBalance,
                  currency: "NGN",
                  billingCycle: durationWeeks >= 12 ? "termly" : "monthly",
                  durationWeeks,
                  currentPeriodStartAt: computed.subscriptionPatch.currentPeriodStartAt,
                  currentPeriodEndAt: computed.subscriptionPatch.currentPeriodEndAt,
                  nextDueAt: computed.subscriptionPatch.nextDueAt,
                  graceEndsAt: computed.subscriptionPatch.graceEndsAt,
                  lastSuccessfulPaymentAt: computed.subscriptionPatch.lastSuccessfulPaymentAt,
                  lastPaymentReference: reference,
                }),
                onboardingStatus: computed.accessUnlocked ? "ACTIVE" : "APPROVED_AWAITING_PAYMENT",
                initialPaymentRequired: !computed.accessUnlocked,
              },
              { merge: true }
            );

            // Mutate ONLY the target programme entry; leave all other school programmes untouched
            programs[progIndex] = {
              ...rawProg,
              subscriptionId: subId,
              amountPaid: computed.cumulativePaid,
              remainingBalance: computed.remainingBalance,
              paymentStatus: computed.isPartial ? "PARTIALLY_PAID" : "PAID",
              paidThrough: computed.subscriptionPatch.currentPeriodEndAt,
              nextDueDate: computed.subscriptionPatch.nextDueAt,
              nextBillingDueDate: computed.subscriptionPatch.nextDueAt,
              lastPaidAt: paymentDateIso,
              lastPaymentReference: reference,
            };

            transaction.set(
              schoolRef,
              {
                programs,
                ...(computed.accessUnlocked
                  ? {
                      status: "ACTIVE",
                      onboardingStatus: "ACTIVE",
                      partnershipStatus: "ACTIVE",
                    }
                  : {}),
                updatedAt: new Date().toISOString(),
              },
              { merge: true }
            );

            notifyUid = String(sData.adminUid || sData.userId || targetId);
            notifyEmail = schoolEmail;
            notifyBody = `A manual payment of ₦${payAmount.toLocaleString()} (ref: ${reference}) for ${schoolName} — ${normalizedProg.name} has been verified.${computed.isPartial ? ` Remaining balance: ₦${computed.remainingBalance.toLocaleString()}.` : ` Paid through ${formatLagosDate(computed.subscriptionPatch.nextDueAt) || "next cycle"}.`}`;
            resultSummary = {
              reference,
              programId: requestedProgramId,
              programName: normalizedProg.name,
              subscriptionId: subId,
              status: computed.subscriptionPatch.status,
              accessUnlocked: computed.accessUnlocked,
              remainingBalance: computed.remainingBalance,
              nextDueAt: computed.subscriptionPatch.nextDueAt,
            };
          } else {
          const subId = `school_${targetId}`;
          const subRef = adminDb.collection("billingSubscriptions").doc(subId);
          const [schoolSnap, subSnap] = await Promise.all([
            transaction.get(schoolRef),
            transaction.get(subRef),
          ]);
          if (!schoolSnap.exists) throw new Error("SCHOOL_NOT_FOUND");
          const sData = schoolSnap.data() || {};
          const existingBilling = sData.billing || {};
          const existingSub = subSnap.exists ? subSnap.data() || {} : null;

          const contractAmount = Number(
            body.contractAmount || existingSub?.amount || existingBilling.baseAmount || payAmount
          );
          const wasPartial =
            isPartiallyPaidStatus(existingSub?.status) || isPartiallyPaidStatus(existingBilling.status);
          const priorPaid = wasPartial
            ? Number(existingSub?.amountPaid ?? existingBilling.amountPaid ?? 0)
            : 0;
          const durationWeeks = resolvePlanDurationWeeks({
            durationWeeks: body.durationWeeks || existingSub?.durationWeeks || existingBilling.durationWeeks,
            cycle: body.cycle || existingSub?.billingCycle || existingBilling.cycle || "termly",
            fallbackWeeks: 12,
          });
          const schoolName = String(sData.schoolName || sData.name || "Partner School");
          const schoolEmail = String(sData.contactEmail || sData.email || body.email || "");

          const computed = computeManualPaymentRecordAndTransition({
            targetType: "SCHOOL",
            targetId,
            accountName: schoolName,
            recipientEmail: schoolEmail,
            schoolId: targetId,
            subscriptionId: subId,
            feeItemId,
            billingCycleId,
            billingResponsibility: "SCHOOL",
            accountType: "SCHOOL",
            planId: String(existingSub?.planId || existingBilling.planId || "school_subscription"),
            planName: String(body.planName || existingSub?.planName || existingBilling.planName || "School Institutional Subscription"),
            amount: payAmount,
            contractAmount,
            priorAmountPaid: priorPaid,
            paymentMethod,
            paymentDate: paymentDateIso,
            reference,
            notes,
            proofUrl,
            cycle: body.cycle || existingBilling.cycle || (durationWeeks >= 12 ? "termly" : "monthly"),
            durationWeeks,
            existingPeriodEndAt: existingSub?.currentPeriodEndAt || existingSub?.nextDueAt || existingBilling.nextDueDate || existingBilling.paidThrough,
            existingGraceEndsAt: existingSub?.graceEndsAt || null,
            overrideEffectiveStartAt,
            verifiedByUid: decoded.uid,
            verifiedByName: actorName,
            verifiedByEmail: email,
          });

          transaction.create(paymentRef, computed.paymentRecord);
          transaction.set(
            subRef,
            {
              ...buildCanonicalSubscriptionWritePayload({
                id: subId,
                accountType: "SCHOOL",
                accountId: targetId,
                accountName: schoolName,
                recipientEmail: schoolEmail || null,
                schoolId: targetId,
                billingResponsibility: "SCHOOL",
                status: computed.subscriptionPatch.status,
                planId: String(existingSub?.planId || existingBilling.planId || "school_subscription"),
                planName: String(body.planName || existingSub?.planName || existingBilling.planName || "School Institutional Subscription"),
                amount: computed.subscriptionPatch.amount,
                amountPaid: computed.subscriptionPatch.amountPaid,
                remainingBalance: computed.subscriptionPatch.remainingBalance,
                currency: "NGN",
                billingCycle: durationWeeks >= 12 ? "termly" : "monthly",
                durationWeeks,
                currentPeriodStartAt: computed.subscriptionPatch.currentPeriodStartAt,
                currentPeriodEndAt: computed.subscriptionPatch.currentPeriodEndAt,
                nextDueAt: computed.subscriptionPatch.nextDueAt,
                graceEndsAt: computed.subscriptionPatch.graceEndsAt,
                lastSuccessfulPaymentAt: computed.subscriptionPatch.lastSuccessfulPaymentAt,
                lastPaymentReference: reference,
              }),
              onboardingStatus: computed.accessUnlocked ? "ACTIVE" : "APPROVED_AWAITING_PAYMENT",
              initialPaymentRequired: !computed.accessUnlocked,
            },
            { merge: true }
          );
          transaction.set(
            schoolRef,
            {
              status: computed.accessUnlocked ? "ACTIVE" : (sData.status || "APPROVED_AWAITING_PAYMENT"),
              onboardingStatus: computed.accessUnlocked ? "ACTIVE" : "APPROVED_AWAITING_PAYMENT",
              partnershipStatus: computed.accessUnlocked ? "ACTIVE" : "APPROVED_AWAITING_PAYMENT",
              billing: {
                ...existingBilling,
                initialPaymentRequired: !computed.accessUnlocked,
                baseAmount: computed.subscriptionPatch.amount,
                amountPaid: computed.subscriptionPatch.amountPaid,
                remainingBalance: computed.subscriptionPatch.remainingBalance,
                status: computed.isPartial ? "PARTIALLY_PAID" : "PAID",
                cycle: durationWeeks >= 12 ? "termly" : "monthly",
                durationWeeks,
                lastPaidAt: paymentDateIso,
                lastPaymentReference: reference,
                paidThrough: computed.subscriptionPatch.currentPeriodEndAt,
                nextDueDate: computed.subscriptionPatch.nextDueAt,
                updatedAt: new Date().toISOString(),
                updatedBy: decoded.uid,
              },
              paymentStatus: computed.isPartial ? "PARTIALLY_PAID" : "PAID",
              updatedAt: new Date().toISOString(),
            },
            { merge: true }
          );
          if (computed.accessUnlocked && sData.adminUid) {
            const adminUidStr = String(sData.adminUid).trim();
            if (adminUidStr) {
              transaction.set(
                adminDb.collection("users").doc(adminUidStr),
                {
                  onboardingStatus: "ACTIVE",
                  applicationStatus: "ACTIVE",
                  accountStatus: "ACTIVE",
                  updatedAt: new Date().toISOString(),
                },
                { merge: true }
              );
              transaction.set(
                adminDb.collection("schoolPartnershipApplications").doc(adminUidStr),
                {
                  onboardingStatus: "ACTIVE",
                  applicationStatus: "ACTIVE",
                  activatedAt: paymentDateIso,
                  lastPaymentReference: reference,
                  updatedAt: new Date().toISOString(),
                },
                { merge: true }
              );
            }
          }

          notifyUid = String(sData.adminUid || sData.userId || targetId);
          notifyEmail = schoolEmail;
          notifyBody = `A manual payment of ₦${payAmount.toLocaleString()} (ref: ${reference}) for ${schoolName} has been verified.${computed.isPartial ? ` Remaining balance: ₦${computed.remainingBalance.toLocaleString()}.` : ` Paid through ${formatLagosDate(computed.subscriptionPatch.nextDueAt) || "next cycle"}.`}`;
          resultSummary = {
            reference,
            subscriptionId: subId,
            status: computed.subscriptionPatch.status,
            accessUnlocked: computed.accessUnlocked,
            remainingBalance: computed.remainingBalance,
            nextDueAt: computed.subscriptionPatch.nextDueAt,
          };
          }
        } else if (targetType === "PROGRAMME_ENROLLMENT") {
          const enrollRef = adminDb.collection("programme_enrollments").doc(targetId);
          const subId = `prog_enr_${targetId}`;
          const subRef = adminDb.collection("billingSubscriptions").doc(subId);
          const [enrollSnap, subSnap] = await Promise.all([
            transaction.get(enrollRef),
            transaction.get(subRef),
          ]);
          if (!enrollSnap.exists) throw new Error("PROGRAMME_ENROLLMENT_NOT_FOUND");
          const eData = enrollSnap.data() || {};
          const existingSub = subSnap.exists ? subSnap.data() || {} : null;
          const studentUid = String(eData.studentUid || "");
          const studentDocId = String(eData.studentDocId || studentUid);
          const studentName = String(eData.studentName || "Student");
          const programId = String(eData.programId || "");
          const programTitle = String(eData.programTitle || "Programme");

          const indRef = studentDocId ? adminDb.collection("individualStudents").doc(studentDocId) : null;
          const stdRef = studentDocId ? adminDb.collection("students").doc(studentDocId) : null;
          const [indSnap, stdSnap] = await Promise.all([
            indRef ? transaction.get(indRef) : Promise.resolve(null),
            stdRef ? transaction.get(stdRef) : Promise.resolve(null),
          ]);

          const indData = indSnap?.exists ? indSnap.data() || {} : null;
          const stdData = stdSnap?.exists ? stdSnap.data() || {} : null;
          const resolvedParentId =
            String(eData.parentId || indData?.parentId || stdData?.parentId || "").trim() || null;

          const eligibility = validateProgrammeEnrollmentManualPaymentEligibility(eData);
          if (!eligibility.eligible) {
            throw new Error(eligibility.code || "COMPLIMENTARY_OR_FREE_PROGRAMME_NO_PAYMENT");
          }

          const contractAmount = Number(body.contractAmount || eData.approvedFee || existingSub?.amount || payAmount);
          const priorPaid = Number(eData.amountPaid || existingSub?.amountPaid || 0);
          const durationWeeks = resolvePlanDurationWeeks({
            durationWeeks: body.durationWeeks || eData.durationWeeks || existingSub?.durationWeeks,
            cycle: eData.billingCycle,
            fallbackWeeks: 8,
          });
          const resolvedBillingResponsibility =
            eligibility.billingResponsibility === "PARENT"
              ? "PARENT"
              : "STUDENT_SELF_FUNDED";

          const computed = computeManualPaymentRecordAndTransition({
            targetType: "PROGRAMME_ENROLLMENT",
            targetId: studentUid || targetId,
            accountName: studentName,
            recipientEmail: String(eData.studentEmail || body.email || ""),
            parentId: resolvedParentId,
            studentId: studentDocId,
            studentName,
            programmeEnrollmentId: targetId,
            programmeId: programId || null,
            programmeName: programTitle,
            subscriptionId: subId,
            feeItemId,
            billingCycleId,
            billingResponsibility: resolvedBillingResponsibility,
            accountType: "STUDENT_SELF_FUNDED_PROGRAMME",
            planId: `prog_enr_${programId || targetId}`,
            planName: programTitle,
            amount: payAmount,
            contractAmount,
            priorAmountPaid: priorPaid,
            allowDepositAccess: Boolean(eData.allowDepositAccess),
            depositAmount: Number(eData.depositAmount || 0),
            paymentMethod,
            paymentDate: paymentDateIso,
            reference,
            notes,
            proofUrl,
            cycle: eData.billingCycle || (durationWeeks >= 12 ? "termly" : "monthly"),
            durationWeeks,
            existingPeriodEndAt: existingSub?.currentPeriodEndAt || eData.paidThrough || eData.nextDueDate,
            existingGraceEndsAt: existingSub?.graceEndsAt || null,
            overrideEffectiveStartAt,
            verifiedByUid: decoded.uid,
            verifiedByName: actorName,
            verifiedByEmail: email,
            rejectOverpayment: true,
          });

          const nextEnrollStatus = computed.accessUnlocked
            ? "ACTIVE"
            : computed.isPartial
            ? "PARTIALLY_PAID"
            : "APPROVED_AWAITING_PAYMENT";

          transaction.create(paymentRef, computed.paymentRecord);
          transaction.set(
            enrollRef,
            {
              ...(resolvedParentId ? { parentId: resolvedParentId } : {}),
              amountPaid: computed.cumulativePaid,
              remainingBalance: computed.remainingBalance,
              paymentStatus: computed.isPartial ? "PARTIALLY_PAID" : "PAID",
              enrollmentStatus: nextEnrollStatus,
              durationWeeks,
              paidThrough: computed.subscriptionPatch.currentPeriodEndAt,
              nextDueDate: computed.subscriptionPatch.nextDueAt,
              lastPaymentReference: reference,
              lastPaymentSource: "MANUAL_ADMIN",
              lastPaidAt: paymentDateIso,
              paymentHistory: FieldValue.arrayUnion({
                reference,
                amount: payAmount,
                baseAmount: payAmount,
                transactionFee: 0,
                paymentSource: "MANUAL_ADMIN",
                verificationStatus: "ADMIN_VERIFIED",
                verifiedBy: decoded.uid,
                verifiedByName: actorName,
                paidAt: paymentDateIso,
                paidThrough: computed.subscriptionPatch.currentPeriodEndAt,
                durationWeeks,
                channel: paymentMethod,
                method: paymentMethod,
                notes,
                reversed: false,
                status: computed.isPartial ? "PARTIALLY_PAID" : "PAID",
              }),
              updatedAt: new Date().toISOString(),
            },
            { merge: true }
          );
          transaction.set(
            subRef,
            buildCanonicalSubscriptionWritePayload({
              id: subId,
              accountType: "STUDENT_SELF_FUNDED_PROGRAMME",
              accountId: studentUid || studentDocId || targetId,
              accountName: studentName,
              recipientEmail: String(eData.studentEmail || "") || null,
              parentId: resolvedParentId,
              studentId: studentDocId,
              studentName,
              programmeEnrollmentId: targetId,
              billingResponsibility: resolvedBillingResponsibility,
              status: computed.subscriptionPatch.status,
              planId: `prog_enr_${programId || targetId}`,
              planName: programTitle,
              programmeId: programId || null,
              programmeName: programTitle,
              amount: computed.subscriptionPatch.amount,
              amountPaid: computed.subscriptionPatch.amountPaid,
              remainingBalance: computed.subscriptionPatch.remainingBalance,
              allowDepositAccess: Boolean(eData.allowDepositAccess),
              depositAmount: Number(eData.depositAmount || 0),
              currency: "NGN",
              billingCycle: String(eData.billingCycle || (durationWeeks >= 12 ? "termly" : "monthly")),
              durationWeeks,
              currentPeriodStartAt: computed.subscriptionPatch.currentPeriodStartAt,
              currentPeriodEndAt: computed.subscriptionPatch.currentPeriodEndAt,
              nextDueAt: computed.subscriptionPatch.nextDueAt,
              graceEndsAt: computed.subscriptionPatch.graceEndsAt,
              lastSuccessfulPaymentAt: computed.subscriptionPatch.lastSuccessfulPaymentAt,
              lastPaymentReference: reference,
            }),
            { merge: true }
          );

          if (studentUid) unlockTargetIds.add(studentUid);
          if (studentDocId) unlockTargetIds.add(studentDocId);

          if (computed.accessUnlocked && programId) {
            const activationFields: Record<string, any> = {
              selectedProgramIds: FieldValue.arrayUnion(programId),
              assignedProgramIds: FieldValue.arrayUnion(programId),
              selfFundedProgramIds: FieldValue.arrayUnion(programId),
              enrolledPrograms: FieldValue.arrayUnion(programTitle),
              updatedAt: new Date().toISOString(),
            };
            const matchesCurrentStudentProg = (docData: Record<string, any> | null) => {
              if (!docData) return false;
              const pId = String(docData.currentProgramId || docData.programId || docData.approvedProgramId || "").trim();
              const pTitle = String(docData.programTitle || docData.programName || docData.plan || "").trim().toLowerCase();
              return (!pId && !pTitle) || pId === programId || (Boolean(programTitle) && pTitle === programTitle.toLowerCase());
            };
            const paidSyncFields = {
              paymentStatus: computed.isPartial ? "PARTIALLY_PAID" : "PAID",
              status: "ACTIVE",
              portalAccessEnabled: true,
              portalAccessStatus: "active",
              durationWeeks,
              paidThrough: computed.subscriptionPatch.currentPeriodEndAt,
              nextDueDate: computed.subscriptionPatch.nextDueAt,
              lastPaidAt: paymentDateIso,
              lastPaymentReference: reference,
            };
            if (studentUid) {
              transaction.set(adminDb.collection("users").doc(studentUid), activationFields, { merge: true });
            }
            if (indRef && indSnap?.exists) {
              transaction.set(
                indRef,
                matchesCurrentStudentProg(indData)
                  ? {
                      ...activationFields,
                      ...paidSyncFields,
                      ...(indData?.programId ? {} : { programId, programTitle }),
                    }
                  : activationFields,
                { merge: true }
              );
            }
            if (stdRef && stdSnap?.exists) {
              transaction.set(
                stdRef,
                matchesCurrentStudentProg(stdData)
                  ? {
                      ...activationFields,
                      ...paidSyncFields,
                      ...(stdData?.programId ? {} : { programId, programTitle }),
                    }
                  : activationFields,
                { merge: true }
              );
            }
          }

          notifyUid = studentUid;
          notifyEmail = String(eData.studentEmail || "");
          notifyBody = `Your manual payment of ₦${payAmount.toLocaleString()} for ${programTitle} (ref: ${reference}) has been verified.`;
          manualProgrammeMeta = {
            programId: programId || null,
            programTitle: programTitle || null,
            programmeEnrollmentId: targetId,
            studentId: studentDocId || studentUid || null,
            studentName: String(eData.studentName || "Student"),
            payerId: studentUid || null,
            payerRole: "student",
            contractAmount: computed.subscriptionPatch.amount || contractAmount,
            explicitDeliveryMode: String(body.deliveryType || body.teachingMode || eData.deliveryType || eData.teachingMode || "").trim() || null,
          };
          resultSummary = {
            reference,
            programmeEnrollmentId: targetId,
            programId,
            programTitle,
            subscriptionId: subId,
            status: computed.subscriptionPatch.status,
            enrollmentStatus: nextEnrollStatus,
            paymentStatus: computed.isPartial ? "PARTIALLY_PAID" : "PAID",
            amountPaid: computed.cumulativePaid,
            accessUnlocked: computed.accessUnlocked,
            remainingBalance: computed.remainingBalance,
            nextDueAt: computed.subscriptionPatch.nextDueAt,
          };
        } else if (targetType === "PARENT") {
          const reqEnrId = String(body.programmeEnrollmentId || "").trim();
          const parentRef = adminDb.collection("users").doc(targetId);
          const effectiveSubId = reqEnrId
            ? `prog_enr_${reqEnrId}`
            : childId
              ? `parent_${targetId}_child_${childId}`
              : `parent_${targetId}`;
          const subRef = adminDb.collection("billingSubscriptions").doc(effectiveSubId);
          const indRef = childId ? adminDb.collection("individualStudents").doc(childId) : null;
          const stdRef = childId ? adminDb.collection("students").doc(childId) : null;
          const enrRef = reqEnrId ? adminDb.collection("programme_enrollments").doc(reqEnrId) : null;

          const [parentSnap, subSnap, indSnap, stdSnap, enrSnap] = await Promise.all([
            transaction.get(parentRef),
            transaction.get(subRef),
            indRef ? transaction.get(indRef) : Promise.resolve(null),
            stdRef ? transaction.get(stdRef) : Promise.resolve(null),
            enrRef ? transaction.get(enrRef) : Promise.resolve(null),
          ]);
          const parentData = parentSnap.exists ? parentSnap.data() || {} : {};
          const existingSub = subSnap.exists ? subSnap.data() || {} : null;
          const childData = indSnap?.exists ? indSnap.data() || {} : stdSnap?.exists ? stdSnap.data() || {} : null;
          const reqEnrData = enrSnap?.exists ? enrSnap.data() || {} : null;
          const reqProgId = String(body.programId || body.programmeId || reqEnrData?.programId || childData?.programId || childData?.assignedProgramId || "").trim();

          if (childId && childData) {
            if (!doesStudentDocBelongToParentStrict(childData, targetId)) {
              throw new Error("CHILD_NOT_LINKED_TO_PARENT");
            }
            const matchedEmbedded = Array.isArray(childData.enrolledPrograms)
              ? childData.enrolledPrograms.find(
                  (ep: any) =>
                    ep &&
                    typeof ep === "object" &&
                    ((reqProgId && String(ep.programId || ep.id || "").trim() === reqProgId) ||
                      (body.planName &&
                        String(ep.title || ep.programName || ep.name || "").trim().toLowerCase() ===
                          String(body.planName || "").trim().toLowerCase()))
                )
              : null;
            const singleSource = classifyProgrammeBillingSource(
              reqEnrData || matchedEmbedded || (reqProgId ? { programId: reqProgId, programName: body.planName } : null),
              childData
            );
            if (singleSource === "SCHOOL_FUNDED") {
              throw new Error("SCHOOL_FUNDED_PROGRAMME_USE_SCHOOL_BILLING");
            }
          }

          const childName = String(
            body.childName || childData?.fullName || childData?.name || existingSub?.studentName || ""
          ).trim();
          const parentName = String(parentData.fullName || parentData.name || body.accountName || "Parent");
          const parentEmail = String(parentData.email || body.email || "");
          const planName = String(
            body.planName ||
              reqEnrData?.programTitle ||
              reqEnrData?.programName ||
              childData?.programName ||
              childData?.programTitle ||
              childData?.plan ||
              existingSub?.planName ||
              "Family Programme Tuition"
          );
          const resolvedProgId =
            reqProgId && reqProgId !== "core_program" && reqProgId !== "school_core"
              ? reqProgId
              : String(childData?.programId || childData?.assignedProgramId || "").trim();
          const contractAmount = Number(
            body.contractAmount ||
              reqEnrData?.agreedFee ||
              reqEnrData?.tuitionFee ||
              existingSub?.amount ||
              childData?.tuitionFee ||
              childData?.fee ||
              parentData.billing?.baseAmount ||
              payAmount
          );
          const wasPartial =
            isPartiallyPaidStatus(existingSub?.status) ||
            isPartiallyPaidStatus(reqEnrData?.paymentStatus || childData?.paymentStatus || parentData.billing?.status);
          const priorPaid = wasPartial
            ? Number(existingSub?.amountPaid ?? reqEnrData?.amountPaid ?? childData?.amountPaid ?? parentData.billing?.amountPaid ?? 0)
            : 0;
          const durationWeeks = resolvePlanDurationWeeks({
            durationWeeks: body.durationWeeks || reqEnrData?.durationWeeks || existingSub?.durationWeeks || childData?.durationWeeks || parentData.billing?.durationWeeks,
            cycle: body.cycle || reqEnrData?.billingCycle || existingSub?.billingCycle || parentData.billing?.cycle || "monthly",
            fallbackWeeks: 4,
          });

          const computed = computeManualPaymentRecordAndTransition({
            targetType: "PARENT",
            targetId,
            accountName: childName || parentName,
            recipientEmail: parentEmail,
            parentId: targetId,
            studentId: childId || null,
            studentName: childName || null,
            programmeEnrollmentId: reqEnrId || null,
            programmeId: resolvedProgId || null,
            programmeName: planName,
            planName,
            subscriptionId: effectiveSubId,
            feeItemId,
            billingCycleId,
            billingResponsibility: "PARENT",
            accountType: childId ? "PARENT_CHILD" : "PARENT",
            amount: payAmount,
            contractAmount,
            priorAmountPaid: priorPaid,
            paymentMethod,
            paymentDate: paymentDateIso,
            reference,
            notes,
            proofUrl,
            cycle: body.cycle || (durationWeeks >= 12 ? "termly" : "monthly"),
            durationWeeks,
            existingPeriodEndAt:
              reqEnrData?.paidThrough ||
              reqEnrData?.nextDueDate ||
              existingSub?.currentPeriodEndAt ||
              existingSub?.nextDueAt ||
              childData?.nextDueDate ||
              childData?.paidThrough ||
              parentData.billing?.nextDueDate,
            existingGraceEndsAt: existingSub?.graceEndsAt || null,
            overrideEffectiveStartAt,
            verifiedByUid: decoded.uid,
            verifiedByName: actorName,
            verifiedByEmail: email,
          });

          const nowWriteIso = new Date().toISOString();
          transaction.create(paymentRef, {
            ...computed.paymentRecord,
            schoolId: null,
            ...(childId
              ? {
                  studentIds: [childId],
                  selectedItems: [
                    {
                      childId,
                      childName: childName || "Student",
                      programId: resolvedProgId || "core_program",
                      programName: planName,
                      programmeEnrollmentId: reqEnrId || null,
                      amount: payAmount,
                      paidThrough: computed.subscriptionPatch.currentPeriodEndAt,
                      nextDueDate: computed.subscriptionPatch.nextDueAt,
                    },
                  ],
                }
              : {}),
          });
          transaction.set(
            subRef,
            buildCanonicalSubscriptionWritePayload({
              id: effectiveSubId,
              accountType: childId ? "PARENT_CHILD" : "PARENT",
              accountId: childId || targetId,
              accountName: childName || parentName,
              recipientEmail: parentEmail || null,
              parentId: targetId,
              studentId: childId || null,
              studentName: childName || null,
              programmeEnrollmentId: reqEnrId || null,
              programmeId: resolvedProgId || null,
              planId: resolvedProgId || null,
              billingResponsibility: "PARENT",
              status: computed.subscriptionPatch.status,
              planName,
              programmeName: planName,
              amount: computed.subscriptionPatch.amount,
              amountPaid: computed.subscriptionPatch.amountPaid,
              remainingBalance: computed.subscriptionPatch.remainingBalance,
              currency: "NGN",
              billingCycle: durationWeeks >= 12 ? "termly" : "monthly",
              durationWeeks,
              currentPeriodStartAt: computed.subscriptionPatch.currentPeriodStartAt,
              currentPeriodEndAt: computed.subscriptionPatch.currentPeriodEndAt,
              nextDueAt: computed.subscriptionPatch.nextDueAt,
              graceEndsAt: computed.subscriptionPatch.graceEndsAt,
              lastSuccessfulPaymentAt: computed.subscriptionPatch.lastSuccessfulPaymentAt,
              lastPaymentReference: reference,
            }),
            { merge: true }
          );

          if (enrRef && enrSnap?.exists) {
            const existingHistory = Array.isArray(reqEnrData?.paymentHistory) ? reqEnrData!.paymentHistory : [];
            transaction.set(
              enrRef,
              {
                amountPaid: computed.subscriptionPatch.amountPaid,
                remainingBalance: computed.subscriptionPatch.remainingBalance,
                paymentStatus: computed.isPartial ? "PARTIALLY_PAID" : "PAID",
                enrollmentStatus: computed.accessUnlocked ? "ACTIVE" : "PARTIALLY_PAID",
                paidThrough: computed.subscriptionPatch.currentPeriodEndAt,
                nextDueDate: computed.subscriptionPatch.nextDueAt,
                lastPaymentReference: reference,
                lastPaidAt: paymentDateIso,
                paymentHistory: [
                  ...existingHistory,
                  {
                    reference,
                    amount: payAmount,
                    paymentMethod,
                    paymentSource: "MANUAL_ADMIN",
                    recordedByUid: decoded.uid,
                    paidAt: paymentDateIso,
                  },
                ],
                updatedAt: nowWriteIso,
              },
              { merge: true }
            );
          }

          if (childId && childData) {
            const isSchoolChild = isSchoolStudentRecord(childData);
            const isCoreSchoolFunded = isSchoolChild && classifyProgrammeBillingSource(null, childData) === "SCHOOL_FUNDED";
            const updatedEmbedded = Array.isArray(childData.enrolledPrograms)
              ? childData.enrolledPrograms.map((ep: any) => {
                  if (!ep || typeof ep !== "object") return ep;
                  const matchId = resolvedProgId && String(ep.programId || ep.id || "").trim() === resolvedProgId;
                  const matchName =
                    planName &&
                    String(ep.title || ep.programName || ep.name || "").trim().toLowerCase() === planName.toLowerCase();
                  if (!matchId && !matchName && childData.enrolledPrograms.length > 1) return ep;
                  if (classifyProgrammeBillingSource(ep, childData) !== "PARENT_FUNDED") return ep;
                  return {
                    ...ep,
                    amountPaid: computed.subscriptionPatch.amountPaid,
                    remainingBalance: computed.subscriptionPatch.remainingBalance,
                    paymentStatus: computed.isPartial ? "PARTIALLY_PAID" : "PAID",
                    paidThrough: computed.subscriptionPatch.currentPeriodEndAt,
                    nextDueDate: computed.subscriptionPatch.nextDueAt,
                  };
                })
              : undefined;

            if (!isCoreSchoolFunded) {
              const childPatch: Record<string, any> = {
                amountPaid: computed.subscriptionPatch.amountPaid,
                remainingBalance: computed.subscriptionPatch.remainingBalance,
                paymentStatus: computed.isPartial ? "PARTIALLY_PAID" : "PAID",
                status: computed.accessUnlocked ? "ACTIVE" : "PARTIALLY_PAID",
                durationWeeks,
                lastPaidAt: paymentDateIso,
                lastPaymentReference: reference,
                paidThrough: computed.subscriptionPatch.currentPeriodEndAt,
                nextDueDate: computed.subscriptionPatch.nextDueAt,
                updatedAt: nowWriteIso,
              };
              if (isSchoolChild) {
                childPatch.parentFunded = true;
              }
              if (computed.accessUnlocked) {
                childPatch.portalAccessEnabled = true;
                childPatch.portalAccessStatus = "active";
                if (resolvedProgId) {
                  if (!childData.programId) {
                    childPatch.programId = resolvedProgId;
                    childPatch.programTitle = planName;
                  }
                  childPatch.selectedProgramIds = FieldValue.arrayUnion(resolvedProgId);
                  childPatch.assignedProgramIds = FieldValue.arrayUnion(resolvedProgId);
                }
              }
              if (updatedEmbedded) childPatch.enrolledPrograms = updatedEmbedded;
              if (indRef && indSnap?.exists) transaction.set(indRef, childPatch, { merge: true });
              if (stdRef && stdSnap?.exists) transaction.set(stdRef, childPatch, { merge: true });
            } else {
              const safeSchoolChildNote: Record<string, any> = {
                lastParentManualPaymentAt: paymentDateIso,
                lastParentManualPaymentReference: reference,
                updatedAt: nowWriteIso,
              };
              if (updatedEmbedded) safeSchoolChildNote.enrolledPrograms = updatedEmbedded;
              if (computed.accessUnlocked && resolvedProgId) {
                safeSchoolChildNote.selectedProgramIds = FieldValue.arrayUnion(resolvedProgId);
                safeSchoolChildNote.assignedProgramIds = FieldValue.arrayUnion(resolvedProgId);
              }
              if (indRef && indSnap?.exists) transaction.set(indRef, safeSchoolChildNote, { merge: true });
              if (stdRef && stdSnap?.exists) transaction.set(stdRef, safeSchoolChildNote, { merge: true });
            }
            if (computed.accessUnlocked) {
              unlockTargetIds.add(childId);
              if (childData?.firebaseUid) {
                unlockTargetIds.add(String(childData.firebaseUid));
                const childUserPatch: Record<string, any> = {
                  portalAccessEnabled: true,
                  portalAccessStatus: "active",
                  status: "ACTIVE",
                  accountStatus: "ACTIVE",
                  updatedAt: nowWriteIso,
                };
                if (resolvedProgId) {
                  childUserPatch.selectedProgramIds = FieldValue.arrayUnion(resolvedProgId);
                  childUserPatch.assignedProgramIds = FieldValue.arrayUnion(resolvedProgId);
                }
                transaction.set(
                  adminDb.collection("users").doc(String(childData.firebaseUid)),
                  childUserPatch,
                  { merge: true }
                );
              }
            }
          } else {
            transaction.set(
              parentRef,
              {
                billing: {
                  ...(parentData.billing || {}),
                  baseAmount: computed.subscriptionPatch.amount,
                  amountPaid: computed.subscriptionPatch.amountPaid,
                  remainingBalance: computed.subscriptionPatch.remainingBalance,
                  status: computed.isPartial ? "PARTIALLY_PAID" : "PAID",
                  durationWeeks,
                  lastPaidAt: paymentDateIso,
                  lastPaymentReference: reference,
                  paidThrough: computed.subscriptionPatch.currentPeriodEndAt,
                  nextDueDate: computed.subscriptionPatch.nextDueAt,
                  updatedAt: nowWriteIso,
                },
              },
              { merge: true }
            );
            if (computed.accessUnlocked) unlockTargetIds.add(targetId);
          }

          notifyUid = targetId;
          notifyEmail = parentEmail;
          notifyBody = `Manual payment of ₦${payAmount.toLocaleString()} for ${childName || "your family account"} (ref: ${reference}) has been verified.`;
          manualProgrammeMeta = {
            programId: resolvedProgId || null,
            programTitle: planName || null,
            programmeEnrollmentId: reqEnrId || null,
            studentId: childId || null,
            studentName: childName || String(parentData.fullName || parentData.name || "Family Learner"),
            payerId: targetId,
            payerRole: "parent",
            contractAmount: computed.subscriptionPatch.amount || contractAmount,
            explicitDeliveryMode: String(body.deliveryType || body.teachingMode || reqEnrData?.deliveryType || reqEnrData?.teachingMode || "").trim() || null,
          };
          resultSummary = {
            reference,
            subscriptionId: effectiveSubId,
            programmeEnrollmentId: reqEnrId || null,
            status: computed.subscriptionPatch.status,
            accessUnlocked: computed.accessUnlocked,
            remainingBalance: computed.remainingBalance,
            nextDueAt: computed.subscriptionPatch.nextDueAt,
          };
        } else {
          // INDIVIDUAL_STUDENT
          const userRef = adminDb.collection("users").doc(targetId);
          const indRef = adminDb.collection("individualStudents").doc(childId || targetId);
          const stdRef = adminDb.collection("students").doc(childId || targetId);
          const subId = `student_${targetId}`;
          const subRef = adminDb.collection("billingSubscriptions").doc(subId);

          const [uSnap, indSnap, stdSnap, subSnap] = await Promise.all([
            transaction.get(userRef),
            transaction.get(indRef),
            transaction.get(stdRef),
            transaction.get(subRef),
          ]);
          const uData = uSnap.exists ? uSnap.data() || {} : {};
          const sData = indSnap.exists ? indSnap.data() || {} : stdSnap.exists ? stdSnap.data() || {} : {};
          const existingSub = subSnap.exists ? subSnap.data() || {} : null;

          const studentName = String(uData.fullName || uData.name || sData.fullName || sData.name || body.accountName || "Student");
          const studentEmail = String(uData.email || sData.email || body.email || "");
          const planName = String(body.planName || sData.programName || sData.programTitle || sData.plan || existingSub?.planName || "Individual Student Subscription");
          const resolvedProgId = String(body.programId || body.programmeId || sData.programId || sData.assignedProgramId || uData.approvedProgramId || existingSub?.programmeId || "").trim();
          const contractAmount = Number(
            body.contractAmount || existingSub?.amount || uData.billing?.baseAmount || sData.tuitionFee || sData.fee || payAmount
          );
          const wasPartial =
            isPartiallyPaidStatus(existingSub?.status) || isPartiallyPaidStatus(uData.billing?.status || sData.paymentStatus);
          const priorPaid = wasPartial
            ? Number(existingSub?.amountPaid ?? uData.billing?.amountPaid ?? sData.amountPaid ?? 0)
            : 0;
          const durationWeeks = resolvePlanDurationWeeks({
            durationWeeks: body.durationWeeks || existingSub?.durationWeeks || uData.billing?.durationWeeks || sData.durationWeeks,
            cycle: body.cycle || existingSub?.billingCycle || uData.billing?.cycle || "monthly",
            fallbackWeeks: 4,
          });

          const computed = computeManualPaymentRecordAndTransition({
            targetType: "INDIVIDUAL_STUDENT",
            targetId,
            accountName: studentName,
            recipientEmail: studentEmail,
            studentId: childId || String(uData.studentDocId || targetId),
            studentName,
            programmeId: resolvedProgId || null,
            planName,
            programmeName: planName,
            subscriptionId: subId,
            feeItemId,
            billingCycleId,
            billingResponsibility: "STUDENT",
            accountType: "INDIVIDUAL_STUDENT",
            amount: payAmount,
            contractAmount,
            priorAmountPaid: priorPaid,
            paymentMethod,
            paymentDate: paymentDateIso,
            reference,
            notes,
            proofUrl,
            cycle: body.cycle || (durationWeeks >= 12 ? "termly" : "monthly"),
            durationWeeks,
            existingPeriodEndAt:
              existingSub?.currentPeriodEndAt ||
              existingSub?.nextDueAt ||
              uData.billing?.nextDueDate ||
              sData.nextDueDate ||
              sData.paidThrough,
            existingGraceEndsAt: existingSub?.graceEndsAt || null,
            overrideEffectiveStartAt,
            verifiedByUid: decoded.uid,
            verifiedByName: actorName,
            verifiedByEmail: email,
          });

          const nowWriteIso = new Date().toISOString();
          transaction.create(paymentRef, computed.paymentRecord);
          transaction.set(
            subRef,
            buildCanonicalSubscriptionWritePayload({
              id: subId,
              accountType: "INDIVIDUAL_STUDENT",
              accountId: targetId,
              accountName: studentName,
              recipientEmail: studentEmail || null,
              studentId: childId || String(uData.studentDocId || targetId),
              studentName,
              programmeId: resolvedProgId || null,
              planId: resolvedProgId || null,
              billingResponsibility: "STUDENT",
              status: computed.subscriptionPatch.status,
              planName,
              programmeName: planName,
              amount: computed.subscriptionPatch.amount,
              amountPaid: computed.subscriptionPatch.amountPaid,
              remainingBalance: computed.subscriptionPatch.remainingBalance,
              currency: "NGN",
              billingCycle: durationWeeks >= 12 ? "termly" : "monthly",
              durationWeeks,
              currentPeriodStartAt: computed.subscriptionPatch.currentPeriodStartAt,
              currentPeriodEndAt: computed.subscriptionPatch.currentPeriodEndAt,
              nextDueAt: computed.subscriptionPatch.nextDueAt,
              graceEndsAt: computed.subscriptionPatch.graceEndsAt,
              lastSuccessfulPaymentAt: computed.subscriptionPatch.lastSuccessfulPaymentAt,
              lastPaymentReference: reference,
            }),
            { merge: true }
          );

          const billingPatch = {
            ...(uData.billing || {}),
            baseAmount: computed.subscriptionPatch.amount,
            amountPaid: computed.subscriptionPatch.amountPaid,
            remainingBalance: computed.subscriptionPatch.remainingBalance,
            status: computed.isPartial ? "PARTIALLY_PAID" : "PAID",
            durationWeeks,
            lastPaidAt: paymentDateIso,
            lastPaymentReference: reference,
            paidThrough: computed.subscriptionPatch.currentPeriodEndAt,
            nextDueDate: computed.subscriptionPatch.nextDueAt,
            updatedAt: nowWriteIso,
          };
          if (uSnap.exists) {
            const uPatch: Record<string, any> = {
              billing: billingPatch,
              updatedAt: nowWriteIso,
            };
            if (computed.accessUnlocked) {
              uPatch.portalAccessEnabled = true;
              uPatch.portalAccessStatus = "active";
              uPatch.status = "ACTIVE";
              uPatch.accountStatus = "ACTIVE";
              if (resolvedProgId) {
                uPatch.selectedProgramIds = FieldValue.arrayUnion(resolvedProgId);
                uPatch.assignedProgramIds = FieldValue.arrayUnion(resolvedProgId);
              }
            }
            transaction.set(userRef, uPatch, { merge: true });
          }
          const studentDocPatch: Record<string, any> = {
            amountPaid: computed.subscriptionPatch.amountPaid,
            remainingBalance: computed.subscriptionPatch.remainingBalance,
            paymentStatus: computed.isPartial ? "PARTIALLY_PAID" : "PAID",
            status: computed.accessUnlocked ? "ACTIVE" : "PARTIALLY_PAID",
            durationWeeks,
            lastPaidAt: paymentDateIso,
            lastPaymentReference: reference,
            paidThrough: computed.subscriptionPatch.currentPeriodEndAt,
            nextDueDate: computed.subscriptionPatch.nextDueAt,
            updatedAt: nowWriteIso,
          };
          if (computed.accessUnlocked) {
            studentDocPatch.portalAccessEnabled = true;
            studentDocPatch.portalAccessStatus = "active";
            if (resolvedProgId) {
              studentDocPatch.selectedProgramIds = FieldValue.arrayUnion(resolvedProgId);
              studentDocPatch.assignedProgramIds = FieldValue.arrayUnion(resolvedProgId);
            }
          }
          if (uData.studentDocId) unlockTargetIds.add(String(uData.studentDocId));
          if (indSnap.exists) transaction.set(indRef, studentDocPatch, { merge: true });
          if (stdSnap.exists) transaction.set(stdRef, studentDocPatch, { merge: true });

          notifyUid = targetId;
          notifyEmail = studentEmail;
          notifyBody = `Your manual payment of ₦${payAmount.toLocaleString()} for ${planName} (ref: ${reference}) has been verified.`;
          manualProgrammeMeta = {
            programId: resolvedProgId || null,
            programTitle: planName || null,
            programmeEnrollmentId: null,
            studentId: childId || targetId,
            studentName,
            payerId: targetId,
            payerRole: "student",
            contractAmount: computed.subscriptionPatch.amount || contractAmount,
            explicitDeliveryMode: String(body.deliveryType || body.teachingMode || sData?.deliveryType || sData?.teachingMode || "").trim() || null,
          };
          resultSummary = {
            reference,
            subscriptionId: subId,
            status: computed.subscriptionPatch.status,
            accessUnlocked: computed.accessUnlocked,
            remainingBalance: computed.remainingBalance,
            nextDueAt: computed.subscriptionPatch.nextDueAt,
          };
        }
      });

      // Automatically allocate programme-based tutor earnings for non-school confirmed payments
      const resolvedManualMeta = manualProgrammeMeta as any;
      if (targetType !== "SCHOOL" && resolvedManualMeta && payAmount > 0) {
        const allocation = await allocateProgrammeTutorEarningsForPayment(adminDb, {
          paymentReference: reference,
          programmeEnrollmentId: resolvedManualMeta.programmeEnrollmentId || null,
          programId: resolvedManualMeta.programId || null,
          programTitle: resolvedManualMeta.programTitle || null,
          studentId: resolvedManualMeta.studentId || null,
          studentName: resolvedManualMeta.studentName || "Student",
          payerId: resolvedManualMeta.payerId || null,
          payerRole: resolvedManualMeta.payerRole || "student",
          paidAmount: payAmount,
          contractAmount: resolvedManualMeta.contractAmount || payAmount,
          explicitDeliveryMode: resolvedManualMeta.explicitDeliveryMode || null,
          currency: "NGN",
          paymentSource: "ADMIN_MANUAL_PAYMENT",
          paidAt: paymentDateIso,
        }).catch((err) => {
          console.error("[billing-admin] Programme tutor earnings allocation failed:", err);
          return null;
        });
        if (allocation) {
          resultSummary.programmeTutorEarningsAllocated = allocation.allocated;
          resultSummary.programmeTutorAllocationModel = allocation.allocationModel || null;
          resultSummary.programmeTutorAllocatedTotal = allocation.totalAllocatedAmount;
          resultSummary.programmeTutorCount = allocation.createdCount;
          resultSummary.requiresAdminReview = allocation.requiresAdminReview;
          if (allocation.reviewReason) {
            resultSummary.tutorReviewReason = allocation.reviewReason;
          }
        }
      }

      // Immutable admin audit trail
      await adminDb.collection("adminAuditLogs").add({
        action: "RECORD_MANUAL_PAYMENT",
        actorUid: decoded.uid,
        actorEmail: email,
        actorName,
        targetType,
        targetId,
        reference,
        amount: payAmount,
        paymentMethod,
        notes,
        proofUrl,
        resultSummary,
        createdAt: new Date().toISOString(),
      });

      if (resultSummary?.accessUnlocked) {
        if (targetType === "PARENT" && childId) {
          const [remInd, remStd] = await Promise.all([
            adminDb.collection("individualStudents").where("parentId", "==", targetId).limit(50).get().catch(() => ({ docs: [] as any[] })),
            adminDb.collection("students").where("parentId", "==", targetId).limit(50).get().catch(() => ({ docs: [] as any[] })),
          ]);
          let otherUnpaidParentChildExists = false;
          for (const snap of [remInd, remStd]) {
            for (const d of snap.docs || []) {
              const c = d.data() || {};
              if (!doesStudentDocBelongToParentStrict(c, targetId)) continue;
              if (classifyProgrammeBillingSource(null, c) === "SCHOOL_FUNDED") continue;
              if (d.id === childId) continue;
              const st = String(c.paymentStatus || "").toUpperCase();
              if (st !== "PAID" && st !== "COMPLETED" && Number(c.remainingBalance ?? c.tuitionFee ?? 0) > 0) {
                otherUnpaidParentChildExists = true;
              }
            }
          }
          if (!otherUnpaidParentChildExists) {
            unlockTargetIds.add(targetId);
          }
        }
        await resolvePaymentRestrictionsOnPaymentSuccess({
          targetAccountIds: Array.from(unlockTargetIds),
          subscriptionIds: resultSummary?.subscriptionId ? [String(resultSummary.subscriptionId)] : [],
          programmeEnrollmentId:
            targetType === "PROGRAMME_ENROLLMENT"
              ? targetId
              : (resultSummary?.programmeEnrollmentId ? String(resultSummary.programmeEnrollmentId) : null),
          paymentReference: reference,
          resolvedByUid: decoded.uid,
        }).catch(() => undefined);
      }

      if (notifyUid) {
        const portalRes = await createPortalNotification({
          recipientId: notifyUid,
          title: notifyTitle,
          message: notifyBody,
          type: "MANUAL_PAYMENT_VERIFIED",
          sendEmail: false,
          data: resultSummary,
        }).catch(() => null);

        if (notifyEmail) {
          await sendPaymentConfirmationEmail({
            to: notifyEmail,
            recipientName: String(resultSummary?.accountName || resultSummary?.studentName || "Valued Member"),
            recipientUid: notifyUid,
            recipientRole: targetType === "SCHOOL" ? "school" : targetType === "PARENT" ? "parent" : "student",
            studentOrAccountName: String(resultSummary?.studentName || resultSummary?.accountName || "Account"),
            programOrPlanName: String(resultSummary?.planName || resultSummary?.programTitle || notifyTitle),
            amountPaid: Number(resultSummary?.amountPaid || resultSummary?.amount || payAmount || 0),
            remainingBalance:
              typeof resultSummary?.remainingBalance === "number" ? resultSummary.remainingBalance : undefined,
            currency: "NGN",
            reference,
            paidAtIso: paymentDateIso,
            paidThroughLabel: resultSummary?.paidThrough
              ? formatLagosDate(resultSummary.paidThrough) || String(resultSummary.paidThrough)
              : undefined,
            paymentMethod: paymentMethod || "Manual Bank Transfer / Verified Receipt",
            billingPath:
              targetType === "SCHOOL"
                ? "/portal/school/payments"
                : targetType === "PARENT"
                ? "/portal/parent/payments"
                : "/portal/student/payments",
            relatedSubscriptionId: resultSummary?.subscriptionId ? String(resultSummary.subscriptionId) : null,
            idempotencyKey: `payment_receipt_${reference}`,
          }).catch(() => undefined);
        }
      }

      return response(200, { recorded: true, ...resultSummary });
    }

    // =========================================================================
    // PART 6A-EXT: ACCOUNT BILLING INSPECTOR (Parent children, school vs parent)
    // =========================================================================
    if (action === "get_account_billing_details") {
      const accountType = String(body.accountType || "PARENT").trim().toUpperCase();
      const accountId = String(body.accountId || body.targetId || "").trim();
      if (!accountId) {
        return response(400, { error: "Account ID is required." });
      }

      const plainIso = (v: any): string | null => {
        if (!v) return null;
        if (typeof v === "string") return v;
        if (typeof v?.toDate === "function") return v.toDate().toISOString();
        if (v instanceof Date) return v.toISOString();
        return null;
      };

      const sanitizePayment = (id: string, p: Record<string, any>) => ({
        id,
        reference: String(p.reference || id),
        amount: Number(p.amount ?? p.baseAmount ?? p.totalAmount ?? 0),
        status: String(p.status || p.paymentStatus || "PAID").toUpperCase(),
        paymentMethod: String(p.paymentMethod || p.channel || p.provider || "Paystack"),
        paymentSource: String(p.paymentSource || p.channel || "ONLINE"),
        billingResponsibility: String(p.billingResponsibility || ""),
        targetType: String(p.targetType || ""),
        planName: String(p.planName || p.programmeName || p.description || "Tuition Payment"),
        studentId: p.studentId ? String(p.studentId) : null,
        studentName: p.studentName ? String(p.studentName) : null,
        selectedItems: Array.isArray(p.selectedItems) ? p.selectedItems : [],
        paidAt: plainIso(p.paidAt || p.paymentDate || p.createdAt),
        paidThrough: plainIso(p.paidThrough || p.nextDueDate || p.currentPeriodEndAt),
        reversed: Boolean(p.reversed || String(p.reversalStatus || "").toUpperCase() === "REVERSED"),
        notes: p.notes ? String(p.notes) : "",
        proofUrl: p.proofUrl ? String(p.proofUrl) : "",
      });

      const sanitizeRestriction = (id: string, r: Record<string, any>) => ({
        id,
        targetAccountType: String(r.targetAccountType || ""),
        targetAccountId: String(r.targetAccountId || ""),
        targetAccountName: String(r.targetAccountName || ""),
        restrictionType: String(r.restrictionType || "PAYMENT_OVERDUE"),
        restrictionReason: String(r.restrictionReason || ""),
        status: String(r.status || "ACTIVE"),
        severity: String(r.severity || "FULL_LOCK"),
        effectiveAt: plainIso(r.effectiveAt),
        expiresAt: plainIso(r.expiresAt),
        createdAt: plainIso(r.createdAt),
        resolvedAt: plainIso(r.resolvedAt),
      });

      const now = new Date();

      if (accountType === "PARENT" || accountType === "PARENT_CHILD") {
        const parentUid = String(body.parentId || accountId).trim();
        const [parentSnap, parentDocSnap, subByParentSnap, subDirectSnap, catalogProgsSnap] = await Promise.all([
          adminDb.collection("users").doc(parentUid).get().catch(() => null),
          adminDb.collection("parents").doc(parentUid).get().catch(() => null),
          adminDb.collection("billingSubscriptions").where("parentId", "==", parentUid).limit(100).get().catch(() => ({ docs: [] as any[] })),
          adminDb.collection("billingSubscriptions").where("accountId", "==", parentUid).limit(50).get().catch(() => ({ docs: [] as any[] })),
          adminDb.collection("programs").limit(200).get().catch(() => ({ docs: [] as any[] })),
        ]);
        const catalogById = new Map<string, any>();
        const catalogByTitle = new Map<string, any>();
        for (const d of catalogProgsSnap.docs || []) {
          const pData = { id: d.id, ...(d.data() || {}) };
          catalogById.set(d.id, pData);
          const t = String(pData.title || pData.name || "").trim().toLowerCase();
          if (t) catalogByTitle.set(t, pData);
        }
        const lookupCatalogFee = (progId: string, progName: string, mode?: string): number => {
          const hit =
            (progId ? catalogById.get(progId) : null) ||
            (progName ? catalogByTitle.get(progName.trim().toLowerCase()) : null) ||
            null;
          return resolveCatalogProgramFee(hit, mode);
        };
        const readOverrideMeta = (subDoc: any, nowMsVal: number) => {
          const ov = subDoc?.override;
          const ovExpMs = ov?.expiresAt ? new Date(ov.expiresAt).getTime() : NaN;
          const hasActiveOverride = Boolean(ov?.active && Number.isFinite(ovExpMs) && ovExpMs > nowMsVal);
          const isExempt = Boolean(
            subDoc?.isComplimentary === true ||
              subDoc?.exemption?.exempt === true ||
              String(subDoc?.status || "").toUpperCase() === "EXEMPT"
          );
          return {
            hasActiveOverride,
            overrideExpiresAt: hasActiveOverride ? plainIso(ov.expiresAt) : null,
            overrideReason: hasActiveOverride ? String(ov.reason || "") : null,
            isExempt,
            exemptionReason: isExempt ? String(subDoc?.exemption?.reason || "") : null,
          };
        };
        const parentUser = parentSnap?.exists ? parentSnap.data() || {} : {};
        const parentProfile = parentDocSnap?.exists ? parentDocSnap.data() || {} : {};
        const parentName = String(
          parentUser.fullName || parentUser.name || parentProfile.fullName || parentProfile.name || body.accountName || "Parent Account"
        );
        const parentEmail = String(parentUser.email || parentProfile.email || "").trim().toLowerCase();

        // Load all students belonging to this parent across canonical linkage fields (matching billing-data parity)
        const childQueries: Promise<any>[] = [
          adminDb.collection("students").where("parentId", "==", parentUid).limit(100).get().catch(() => ({ docs: [] as any[] })),
          adminDb.collection("students").where("parentUid", "==", parentUid).limit(100).get().catch(() => ({ docs: [] as any[] })),
          adminDb.collection("students").where("parentUserId", "==", parentUid).limit(100).get().catch(() => ({ docs: [] as any[] })),
          adminDb.collection("students").where("guardianId", "==", parentUid).limit(100).get().catch(() => ({ docs: [] as any[] })),
          adminDb.collection("individualStudents").where("parentId", "==", parentUid).limit(100).get().catch(() => ({ docs: [] as any[] })),
          adminDb.collection("individualStudents").where("parentUid", "==", parentUid).limit(100).get().catch(() => ({ docs: [] as any[] })),
          adminDb.collection("individualStudents").where("parentUserId", "==", parentUid).limit(100).get().catch(() => ({ docs: [] as any[] })),
          adminDb.collection("individualStudents").where("guardianId", "==", parentUid).limit(100).get().catch(() => ({ docs: [] as any[] })),
        ];
        if (parentEmail) {
          childQueries.push(
            adminDb.collection("students").where("parentEmail", "==", parentEmail).limit(100).get().catch(() => ({ docs: [] as any[] })),
            adminDb.collection("students").where("guardianEmail", "==", parentEmail).limit(100).get().catch(() => ({ docs: [] as any[] })),
            adminDb.collection("individualStudents").where("parentEmail", "==", parentEmail).limit(100).get().catch(() => ({ docs: [] as any[] })),
            adminDb.collection("individualStudents").where("guardianEmail", "==", parentEmail).limit(100).get().catch(() => ({ docs: [] as any[] }))
          );
        }
        const explicitLinkedChildIds = Array.from(
          new Set(
            [
              ...(Array.isArray(parentUser.children) ? parentUser.children : []),
              ...(Array.isArray(parentUser.linkedStudentIds) ? parentUser.linkedStudentIds : []),
              ...(Array.isArray(parentUser.linkedStudentUids) ? parentUser.linkedStudentUids : []),
              ...(Array.isArray(parentUser.studentIds) ? parentUser.studentIds : []),
              ...(Array.isArray(parentProfile.children) ? parentProfile.children : []),
              ...(Array.isArray(parentProfile.linkedStudentIds) ? parentProfile.linkedStudentIds : []),
              ...(Array.isArray(parentProfile.linkedStudentUids) ? parentProfile.linkedStudentUids : []),
              ...(Array.isArray(parentProfile.studentIds) ? parentProfile.studentIds : []),
            ]
              .map((entry: any) =>
                typeof entry === "string"
                  ? entry.trim()
                  : String(entry?.studentDocId || entry?.studentId || entry?.id || entry?.uid || "").trim()
              )
              .filter(Boolean)
          )
        );
        const [querySnaps, explicitIndSnaps, explicitStdSnaps] = await Promise.all([
          Promise.all(childQueries),
          Promise.all(explicitLinkedChildIds.map((cid) => adminDb.collection("individualStudents").doc(cid).get().catch(() => null))),
          Promise.all(explicitLinkedChildIds.map((cid) => adminDb.collection("students").doc(cid).get().catch(() => null))),
        ]);

        // Collect candidate student docs across both collections and filter/dedupe through the
        // canonical hygiene resolver so nameless ghost stubs ("Student / Standard") are strictly
        // excluded and cross-collection mirrors collapse into one child record.
        const childCandidates: Array<{
          docId: string;
          data: Record<string, any>;
          sourceCollection?: string;
          allowExplicitLinkFallback?: boolean;
        }> = [];
        for (const colSnap of querySnaps) {
          for (const d of colSnap.docs || []) {
            childCandidates.push({
              docId: d.id,
              data: d.data() || {},
              sourceCollection: d.ref?.parent?.id || "",
              allowExplicitLinkFallback: false,
            });
          }
        }
        for (const snap of explicitStdSnaps) {
          if (snap && snap.exists) {
            childCandidates.push({
              docId: snap.id,
              data: snap.data() || {},
              sourceCollection: "students",
              allowExplicitLinkFallback: true,
            });
          }
        }
        for (const snap of explicitIndSnaps) {
          if (snap && snap.exists) {
            childCandidates.push({
              docId: snap.id,
              data: snap.data() || {},
              sourceCollection: "individualStudents",
              allowExplicitLinkFallback: true,
            });
          }
        }

        const verifiedChildren = dedupeAndFilterParentChildren(childCandidates, {
          parentUid,
          parentEmail,
          mergeDocs: mergeNonEmptyStudentDocs,
        });
        const verifiedChildIds = verifiedChildren.map((c) => c.id);
        const verifiedChildLookupIds = Array.from(
          new Set(
            verifiedChildren
              .flatMap((c) => [
                c.id,
                String(c.firebaseUid || "").trim(),
                String(c.studentDocId || "").trim(),
                String(c.linkedStudentId || "").trim(),
                ...(Array.isArray(c._docAliases) ? c._docAliases : []),
              ])
              .filter(Boolean)
          )
        );
        const verifiedChildIdSet = new Set(verifiedChildLookupIds);
        const allTargetIds = Array.from(
          new Set([
            parentUid,
            ...verifiedChildLookupIds,
          ])
        );

        // Load programme_enrollments for verified children
        const enrMap = new Map<string, any>();
        const enrQueries: Promise<any>[] = [
          adminDb.collection("programme_enrollments").where("parentId", "==", parentUid).limit(100).get().catch(() => ({ docs: [] as any[] })),
        ];
        for (let i = 0; i < verifiedChildLookupIds.length; i += 10) {
          const chunk = verifiedChildLookupIds.slice(i, i + 10);
          enrQueries.push(
            adminDb.collection("programme_enrollments").where("studentDocId", "in", chunk).limit(100).get().catch(() => ({ docs: [] as any[] })),
            adminDb.collection("programme_enrollments").where("studentId", "in", chunk).limit(100).get().catch(() => ({ docs: [] as any[] })),
            adminDb.collection("programme_enrollments").where("studentUid", "in", chunk).limit(100).get().catch(() => ({ docs: [] as any[] }))
          );
        }
        const enrSnaps = await Promise.all(enrQueries);
        for (const snap of enrSnaps) {
          for (const d of snap?.docs || []) {
            if (!enrMap.has(d.id)) enrMap.set(d.id, { id: d.id, ...(d.data() || {}) });
          }
        }
        const allEnrollments = Array.from(enrMap.values());

        // Batch-hydrate assigned tutor names from tutors/users collections when only tutorId was stored
        const tutorLookupIds = Array.from(
          new Set(
            [
              ...verifiedChildren.flatMap((c) => [c.tutorId, c.assignedTutorId, c.staffId, c.instructorId]),
              ...allEnrollments.flatMap((e) => [e.tutorId, e.assignedTutorId, e.staffId, e.instructorId]),
            ]
              .map((v) => String(v || "").trim())
              .filter(Boolean)
          )
        );
        const tutorNameById = new Map<string, string>();
        if (tutorLookupIds.length > 0) {
          const [tutorDocSnaps, tutorUserSnaps] = await Promise.all([
            Promise.all(tutorLookupIds.map((tid) => adminDb.collection("tutors").doc(tid).get().catch(() => null))),
            Promise.all(tutorLookupIds.map((tid) => adminDb.collection("users").doc(tid).get().catch(() => null))),
          ]);
          for (const snap of [...tutorUserSnaps, ...tutorDocSnaps]) {
            if (!snap?.exists) continue;
            const tData = snap.data() || {};
            const resolved = String(
              tData.fullName || tData.name || tData.displayName || tData.staffName || ""
            ).trim();
            if (resolved && resolved.toLowerCase() !== "unassigned") {
              tutorNameById.set(snap.id, resolved);
            }
          }
        }
        const resolveCleanTutorName = (rawName: unknown, rawId: unknown): string => {
          const n = String(rawName || "").trim();
          if (n && n.toLowerCase() !== "unassigned") return n;
          const id = String(rawId || "").trim();
          return id ? tutorNameById.get(id) || "" : "";
        };

        // Load subscriptions map including carried-over student_* / prog_enr_* docs & child users/{uid}.billing
        const childSubQueries: Promise<any>[] = [];
        for (let i = 0; i < verifiedChildLookupIds.length; i += 10) {
          const chunk = verifiedChildLookupIds.slice(i, i + 10);
          childSubQueries.push(
            adminDb.collection("billingSubscriptions").where("studentId", "in", chunk).limit(100).get().catch(() => ({ docs: [] as any[] })),
            adminDb.collection("billingSubscriptions").where("accountId", "in", chunk).limit(100).get().catch(() => ({ docs: [] as any[] }))
          );
        }
        const directSubIds = Array.from(
          new Set([
            ...verifiedChildren.flatMap((c) => [
              `parent_${parentUid}_child_${c.id}`,
              `student_${c.id}`,
              ...(c.firebaseUid ? [`parent_${parentUid}_child_${c.firebaseUid}`, `student_${c.firebaseUid}`] : []),
            ]),
            ...allEnrollments.map((e) => `prog_enr_${e.id}`),
          ])
        );
        const childFirebaseUids = Array.from(
          new Set(verifiedChildren.map((c) => String(c.firebaseUid || "").trim()).filter(Boolean))
        );
        const [childSubSnaps, directSubSnaps, childUserSnaps] = await Promise.all([
          Promise.all(childSubQueries),
          Promise.all(directSubIds.map((sid) => adminDb.collection("billingSubscriptions").doc(sid).get().catch(() => null))),
          Promise.all(childFirebaseUids.map((uid) => adminDb.collection("users").doc(uid).get().catch(() => null))),
        ]);

        const subMap = new Map<string, any>();
        const subsByChildAlias = new Map<string, any[]>();
        const childUserBillingMap = new Map<string, any>();

        for (const snap of childUserSnaps) {
          if (snap?.exists) {
            const uData = snap.data() || {};
            if (uData?.billing && typeof uData.billing === "object") {
              childUserBillingMap.set(snap.id, uData.billing);
            }
          }
        }

        const registerSub = (d: any) => {
          if (!d || subMap.has(d.id)) return;
          const sData = { id: d.id, ...(typeof d.data === "function" ? d.data() || {} : d) };
          subMap.set(d.id, sData);
          const aliases = [sData.studentId, sData.studentUid, sData.accountId]
            .map((v) => String(v || "").trim())
            .filter(Boolean);
          for (const alias of aliases) {
            const list = subsByChildAlias.get(alias) || [];
            list.push(sData);
            subsByChildAlias.set(alias, list);
          }
        };

        for (const snap of [subByParentSnap, subDirectSnap, ...childSubSnaps]) {
          for (const d of snap?.docs || []) {
            registerSub(d);
          }
        }
        for (const snap of directSubSnaps) {
          if (snap?.exists) registerSub(snap);
        }

        // Load restrictions for parent and verified children
        const restrictionMap = new Map<string, any>();
        for (let i = 0; i < allTargetIds.length; i += 10) {
          const chunk = allTargetIds.slice(i, i + 10);
          const rSnap = await adminDb
            .collection("accountRestrictions")
            .where("targetAccountId", "in", chunk)
            .limit(100)
            .get()
            .catch(() => ({ docs: [] as any[] }));
          for (const d of rSnap.docs || []) {
            if (!restrictionMap.has(d.id)) restrictionMap.set(d.id, sanitizeRestriction(d.id, d.data() || {}));
          }
        }
        const restrictions = Array.from(restrictionMap.values());
        const activeRestrictions = restrictions.filter((r) => isRestrictionActiveAt(r as any, now));

        // Load payment history (strictly excluding school-billed payments)
        const payQueries: Promise<any>[] = [
          adminDb.collection("payments").where("parentId", "==", parentUid).limit(100).get().catch(() => ({ docs: [] as any[] })),
          adminDb.collection("payments").where("userId", "==", parentUid).limit(100).get().catch(() => ({ docs: [] as any[] })),
        ];
        for (let i = 0; i < verifiedChildIds.length; i += 10) {
          const chunk = verifiedChildIds.slice(i, i + 10);
          payQueries.push(
            adminDb.collection("payments").where("studentId", "in", chunk).limit(100).get().catch(() => ({ docs: [] as any[] }))
          );
        }
        const paySnaps = await Promise.all(payQueries);
        const payMap = new Map<string, any>();
        for (const snap of paySnaps) {
          for (const d of snap?.docs || []) {
            if (!payMap.has(d.id)) payMap.set(d.id, { id: d.id, ...(d.data() || {}) });
          }
        }
        const paymentHistory = Array.from(payMap.values())
          .filter((p) => isPaymentVisibleInParentHistory(p, { parentUid, childIds: verifiedChildIdSet }))
          .map((p) => sanitizePayment(p.id, p))
          .sort((a, b) => new Date(b.paidAt || 0).getTime() - new Date(a.paidAt || 0).getTime());

        // Batch-load tutor/portal courseProgress & approved priorLearningRecognitions for verified children (quota-safe)
        const progressByChildId = new Map<string, any[]>();
        const priorByChildId = new Map<string, any[]>();
        const progressQueries: Promise<any>[] = [];
        const priorQueries: Promise<any>[] = [];
        for (let i = 0; i < verifiedChildLookupIds.length; i += 10) {
          const chunk = verifiedChildLookupIds.slice(i, i + 10);
          progressQueries.push(
            adminDb.collection("courseProgress").where("studentId", "in", chunk).limit(100).get().catch(() => ({ docs: [] as any[] }))
          );
          priorQueries.push(
            adminDb.collection("priorLearningRecognitions").where("studentId", "in", chunk).limit(100).get().catch(() => ({ docs: [] as any[] }))
          );
        }
        const [progressSnaps, priorSnaps] = await Promise.all([
          Promise.all(progressQueries),
          Promise.all(priorQueries),
        ]);
        const seenProgressIds = new Set<string>();
        for (const snap of progressSnaps) {
          for (const d of snap?.docs || []) {
            if (seenProgressIds.has(d.id)) continue;
            seenProgressIds.add(d.id);
            const rec = { id: d.id, ...(d.data() || {}) };
            const sid = String(rec.studentId || "").trim();
            if (!sid) continue;
            const list = progressByChildId.get(sid) || [];
            list.push(rec);
            progressByChildId.set(sid, list);
          }
        }
        const seenPriorIds = new Set<string>();
        for (const snap of priorSnaps) {
          for (const d of snap?.docs || []) {
            if (seenPriorIds.has(d.id)) continue;
            seenPriorIds.add(d.id);
            const rec = { id: d.id, ...(d.data() || {}) };
            const sid = String(rec.studentId || "").trim();
            if (!sid) continue;
            const list = priorByChildId.get(sid) || [];
            list.push(rec);
            priorByChildId.set(sid, list);
          }
        }

        const nowMs = now.getTime();
        const childrenDetails = verifiedChildren.map((child) => {
          const isSchoolChild = isSchoolStudentRecord(child);
          const childName = String(child.fullName || child.studentName || child.name || "Student");
          const childFbUid = String(child.firebaseUid || "").trim();
          const childCourseProgress = [
            ...(progressByChildId.get(child.id) || []),
            ...(childFbUid && childFbUid !== child.id ? progressByChildId.get(childFbUid) || [] : []),
          ];
          const childPriorLearning = [
            ...(priorByChildId.get(child.id) || []),
            ...(childFbUid && childFbUid !== child.id ? priorByChildId.get(childFbUid) || [] : []),
          ];
          const seriesResolution = resolveStudentSeriesBillingState({
            student: child,
            catalogPrograms: catalogById,
            courseProgressRecords: childCourseProgress,
            priorLearningRecords: childPriorLearning,
            teachingMode: String(child.deliveryType || child.teachingMode || ""),
          });
          const autoAdvanceEnabled = child.autoAdvanceToNextStage !== false;
          const childUserBilling = childFbUid ? childUserBillingMap.get(childFbUid) || null : null;
          const childSubCandidates = [
            subMap.get(`parent_${parentUid}_child_${child.id}`),
            ...(childFbUid ? [subMap.get(`parent_${parentUid}_child_${childFbUid}`), subMap.get(`student_${childFbUid}`)] : []),
            subMap.get(`student_${child.id}`),
            ...(subsByChildAlias.get(child.id) || []),
            ...(childFbUid ? subsByChildAlias.get(childFbUid) || [] : []),
          ].filter(Boolean);
          const childSub = selectPreferredStudentSubscription(childSubCandidates, now);
          const childSubCovered = isSubscriptionRecordCurrentlyCovered(childSub, now);
          const childUserBillingCovered = !isSchoolChild && isSubscriptionRecordCurrentlyCovered(childUserBilling, now);
          const childCovered =
            isSubscriptionRecordCurrentlyCovered(child, now) ||
            childSubCovered ||
            childUserBillingCovered;
          const childValidUntilIso =
            extractRecordPeriodEndIso(childSub) ||
            extractRecordPeriodEndIso(child) ||
            extractRecordPeriodEndIso(childUserBilling);
          const childAmountPaid = Math.max(0, Number(child.amountPaid ?? childSub?.amountPaid ?? childUserBilling?.amountPaid ?? 0));
          const childRestrictions = activeRestrictions.filter(
            (r) => r.targetAccountId === child.id || (child.firebaseUid && r.targetAccountId === String(child.firebaseUid))
          );
          const programmes: any[] = [];
          const seenKeys = new Set<string>();
          const claimUniqueKeys = (entry: Record<string, any>): boolean => {
            const keys = buildProgrammeDedupKeys(entry);
            if (keys.some((k) => seenKeys.has(k))) return false;
            keys.forEach((k) => seenKeys.add(k));
            return true;
          };

          // 1. programme_enrollments linked to this child
          const childEnrollments = allEnrollments.filter((enr) => {
            const ids = [enr.studentDocId, enr.studentId, enr.childId, enr.studentUid]
              .map((v) => String(v || "").trim())
              .filter(Boolean);
            return ids.includes(child.id) || (child.firebaseUid && ids.includes(String(child.firebaseUid)));
          });

          let hadAnyExplicitEnrolment = childEnrollments.length > 0;
          let excludedHistoricalCount = 0;

          for (const enr of childEnrollments) {
            if (isNonBillableOrHistoricalProgramme(enr, child, now)) {
              excludedHistoricalCount += 1;
              buildProgrammeDedupKeys({ ...enr, programmeEnrollmentId: enr.id }).forEach((k) => seenKeys.add(k));
              continue;
            }
            const progId = String(enr.programId || enr.id);
            const progName = String(enr.programTitle || enr.programName || enr.title || "Enrolled Programme");
            if (!claimUniqueKeys({ ...enr, programmeEnrollmentId: enr.id, programId: progId, programTitle: progName })) {
              continue;
            }

            const billingSource = classifyProgrammeBillingSource(enr, child);
            const enrSub = subMap.get(`prog_enr_${enr.id}`) || null;
            const childCoversEnr = !enrSub && doesChildSubCoverProgramme(childSub, enr, now);
            const effectiveEnrSub = enrSub || (childCoversEnr ? childSub : null);
            const ovMeta = readOverrideMeta(effectiveEnrSub, nowMs);
            const enrDeliveryMode = String(enr.deliveryType || enr.teachingMode || child.deliveryType || child.teachingMode || "").trim();
            const catalogFee = lookupCatalogFee(progId, progName, enrDeliveryMode);
            const feeResolved = resolveCanonicalProgrammeFee({
              record: enr,
              subscription: effectiveEnrSub,
              catalogFee,
              billingSource,
            });
            const contractFee = feeResolved.agreedFee;
            const rawEnrPaid = Number(enr.amountPaid ?? effectiveEnrSub?.amountPaid ?? 0);
            const amountPaid = rawEnrPaid > 0 ? rawEnrPaid : childCoversEnr ? childAmountPaid : 0;
            const paySt = String(enr.paymentStatus || "").toUpperCase();
            const isPaidFlag = paySt === "PAID" || paySt === "COMPLETED";
            const resolvedNextDueDate =
              resolveAuthoritativeNextDueDate({
                record: enr,
                subscription: effectiveEnrSub || childSub,
                childFallback: child,
              }) ||
              extractRecordPeriodEndIso(enr) ||
              extractRecordPeriodEndIso(effectiveEnrSub || childSub) ||
              childValidUntilIso;
            const resolvedPaidThrough =
              resolveAuthoritativeNextDueDate({
                record: enr,
                subscription: effectiveEnrSub,
                childFallback: childCoversEnr ? child : null,
              }) ||
              extractRecordPeriodEndIso(enr) ||
              extractRecordPeriodEndIso(effectiveEnrSub) ||
              (childCoversEnr ? childValidUntilIso : null);
            const validMs = resolvedPaidThrough ? new Date(resolvedPaidThrough).getTime() : NaN;
            const isCurrentlyCovered =
              (billingSource === "PARENT_FUNDED" && feeResolved.isExplicitZero && contractFee === 0) ||
              (isPaidFlag && (!Number.isFinite(validMs) || validMs > nowMs)) ||
              isSubscriptionRecordCurrentlyCovered(enr, now) ||
              isSubscriptionRecordCurrentlyCovered(enrSub, now) ||
              childCoversEnr;
            const rem = resolveProgrammeRemainingBalance({
              contractFee,
              amountPaid,
              rawRemainingBalance:
                feeResolved.isCustomAgreement
                  ? Math.max(0, contractFee - amountPaid)
                  : (enr.remainingBalance ?? effectiveEnrSub?.remainingBalance),
              isPaid: isCurrentlyCovered,
              billingSource,
            });
            const displayStatus = resolveParentDisplayPaymentStatus({
              billingSource,
              isPaid: isCurrentlyCovered,
              amountPaid,
              remainingBalance: rem,
              rawStatus: paySt,
              nextDueDate: resolvedNextDueDate,
              now,
            });
            const allowLegacyChildTutorFallback =
              enr.tutorExplicitlyUnassigned !== true &&
              childEnrollments.length <= 1 &&
              (!Array.isArray(child.enrolledPrograms) || child.enrolledPrograms.length <= 1);
            const enrTutorId =
              enr.tutorExplicitlyUnassigned === true
                ? ""
                : String(
                    enr.tutorId ||
                      enr.assignedTutorId ||
                      (allowLegacyChildTutorFallback ? child.tutorId || child.assignedTutorId : "") ||
                      ""
                  ).trim();
            const enrTutorName = enrTutorId
              ? resolveCleanTutorName(
                  enr.tutorName ||
                    enr.assignedTutorName ||
                    (allowLegacyChildTutorFallback ? child.tutorName || child.assignedTutorName : ""),
                  enrTutorId
                )
              : "";
            const enrDeliveryType = enrDeliveryMode.toUpperCase().includes("PRIVATE") || enrDeliveryMode.toLowerCase().includes("1-on-1") || enrDeliveryMode.toLowerCase().includes("mentorship")
              ? "PRIVATE_MENTORSHIP"
              : "PUBLIC_GROUP";
            const enrRawAssignments =
              enr.tutorExplicitlyUnassigned === true
                ? []
                : normalizeEnrolmentTutorEntries(
                    Array.isArray(enr.privateTutorAssignments) && enr.privateTutorAssignments.length > 0
                      ? enr.privateTutorAssignments
                      : Array.isArray(enr.tutorAssignments) && enr.tutorAssignments.length > 0
                        ? enr.tutorAssignments
                        : null,
                    enrTutorId
                      ? {
                          tutorId: enrTutorId,
                          tutorName: enrTutorName,
                          payoutRate:
                            enr.tutorPayoutRate ??
                            enr.privateTutorPayoutRate ??
                            (allowLegacyChildTutorFallback ? child.tutorPayoutRate : 0) ??
                            0,
                        }
                      : null,
                    contractFee
                  ).map((entry) => ({
                    ...entry,
                    tutorName: resolveCleanTutorName(entry.tutorName, entry.tutorId) || entry.tutorName || entry.tutorId,
                    payoutRate: resolveEffectiveTutorPayoutRate(entry, contractFee),
                  }));
            const enrDisplayTutorName =
              enrRawAssignments.length > 0
                ? formatAssignedTutorsDisplay(enrRawAssignments, enrTutorName)
                : enrTutorName;
            const enrTutorPayoutRate =
              enrRawAssignments.length > 0
                ? Math.round(enrRawAssignments.reduce((sum, e) => sum + (Number(e.payoutRate) || 0), 0) * 100) / 100
                : Number(
                    enr.tutorPayoutRate ??
                      enr.privateTutorPayoutRate ??
                      (allowLegacyChildTutorFallback ? child.tutorPayoutRate : 0) ??
                      0
                  );

            programmes.push({
              id: `${child.id}::enr_${enr.id}`,
              programmeEnrollmentId: enr.id,
              programId: progId,
              programName: progName,
              billingSource,
              billedTo: billingSource === "SCHOOL_FUNDED" ? "SCHOOL" : billingSource === "PARENT_FUNDED" ? "PARENT" : billingSource,
              feeAmount: Math.max(0, contractFee),
              agreedFee: Math.max(0, contractFee),
              catalogFee,
              standardCatalogFee: feeResolved.standardCatalogFee,
              feeSource: feeResolved.feeSource,
              isCustomAgreement: feeResolved.isCustomAgreement,
              effectiveScope: feeResolved.effectiveScope,
              nextPeriodAgreedFee: feeResolved.nextPeriodAgreedFee,
              agreedFeeHistory: Array.isArray(enr.agreedFeeHistory) ? enr.agreedFeeHistory : [],
              negotiatedNotes: enr.negotiatedNotes || enr.feeAgreementNotes || null,
              amountPaid: Math.max(0, amountPaid),
              remainingBalance: billingSource === "PARENT_FUNDED" ? Math.max(0, rem) : 0,
              status:
                billingSource === "SCHOOL_FUNDED"
                  ? "SCHOOL_BILLED"
                  : billingSource === "COMPLIMENTARY"
                    ? "EXEMPT"
                    : isCurrentlyCovered
                      ? "PAID"
                      : isPartiallyPaidStatus(paySt) || (amountPaid > 0 && rem > 0)
                        ? "PARTIALLY_PAID"
                        : "UNPAID",
              displayStatus,
              isPaid: billingSource === "PARENT_FUNDED" ? isCurrentlyCovered : billingSource === "COMPLIMENTARY",
              isEligibleForManualPayment: billingSource === "PARENT_FUNDED" && (!isCurrentlyCovered || rem > 0),
              paidThrough: resolvedPaidThrough,
              nextDueDate: resolvedNextDueDate,
              durationWeeks: Number(enr.durationWeeks || effectiveEnrSub?.durationWeeks || child.durationWeeks || 4),
              cycle: String(enr.cycle || enr.billingCycle || effectiveEnrSub?.billingCycle || child.cycle || "monthly"),
              deliveryType: enrDeliveryType,
              teachingMode: enrDeliveryMode,
              tutorId: enrRawAssignments[0]?.tutorId || enrTutorId,
              tutorName: enrDisplayTutorName,
              privateTutorAssignments: enrRawAssignments,
              assignedTutorIds: enrRawAssignments.map((e) => e.tutorId),
              tutorPayoutRate: Number.isFinite(enrTutorPayoutRate) ? enrTutorPayoutRate : 0,
              requiresTutorAssignment:
                Boolean(enr.requiresTutorAssignment) ||
                (enrDeliveryType === "PRIVATE_MENTORSHIP" && (!(enrRawAssignments[0]?.tutorId || enrTutorId) || enrTutorPayoutRate <= 0)),
              ...ovMeta,
            });
          }

          // 2. structured enrolledPrograms entries (plain string arrays must NOT suppress active stage fallback)
          const structuredEnrolledPrograms = hasStructuredEmbeddedEnrollments(child.enrolledPrograms)
            ? (child.enrolledPrograms as any[]).filter((ep: any) => ep && typeof ep === "object")
            : [];
          if (structuredEnrolledPrograms.length > 0) {
            hadAnyExplicitEnrolment = true;
            structuredEnrolledPrograms.forEach((ep: any, idx: number) => {
              if (isNonBillableOrHistoricalProgramme(ep, child, now)) {
                excludedHistoricalCount += 1;
                buildProgrammeDedupKeys(ep).forEach((k) => seenKeys.add(k));
                return;
              }
              const progId = String(ep.programId || ep.id || `prog_${idx}`);
              const progName = String(ep.title || ep.programName || ep.name || "Programme");
              if (!claimUniqueKeys({ ...ep, programId: progId, programTitle: progName })) return;

              const billingSource = classifyProgrammeBillingSource(ep, child);
              const ovMeta = readOverrideMeta(childSub, nowMs);
              const epDeliveryMode = String(ep.deliveryType || ep.teachingMode || child.deliveryType || child.teachingMode || "").trim();
              const catalogFee = lookupCatalogFee(progId, progName, epDeliveryMode);
              const feeResolved = resolveCanonicalProgrammeFee({
                record: ep,
                subscription: !isSchoolChild ? childSub : null,
                legacyFallbackRecord: !isSchoolChild ? child : null,
                catalogFee,
                billingSource,
              });
              const contractFee = feeResolved.agreedFee;
              const epCoveredByChildSub = !isSchoolChild && doesChildSubCoverProgramme(childSub, ep, now);
              const rawEpPaid = Number(ep.amountPaid ?? 0);
              const amountPaid = rawEpPaid > 0 ? rawEpPaid : epCoveredByChildSub ? childAmountPaid : 0;
              const paySt = String(ep.paymentStatus || ep.status || "").toUpperCase();
              const isPaid =
                (billingSource === "PARENT_FUNDED" && feeResolved.isExplicitZero && contractFee === 0) ||
                paySt === "PAID" ||
                paySt === "COMPLETED" ||
                isSubscriptionRecordCurrentlyCovered(ep, now) ||
                epCoveredByChildSub ||
                (!isSchoolChild && !childSub && childCovered);
              const rem = resolveProgrammeRemainingBalance({
                contractFee,
                amountPaid,
                rawRemainingBalance:
                  feeResolved.isCustomAgreement ? Math.max(0, contractFee - amountPaid) : ep.remainingBalance,
                isPaid,
                billingSource,
              });
              const epNextDueDate =
                resolveAuthoritativeNextDueDate({
                  record: ep,
                  subscription: childSub,
                  childFallback: child,
                }) ||
                extractRecordPeriodEndIso(ep) ||
                childValidUntilIso;
              const epPaidThrough =
                resolveAuthoritativeNextDueDate({
                  record: ep,
                  subscription: epCoveredByChildSub ? childSub : null,
                  childFallback: epCoveredByChildSub || !isSchoolChild ? child : null,
                }) ||
                extractRecordPeriodEndIso(ep) ||
                (epCoveredByChildSub || !isSchoolChild ? childValidUntilIso : null);
              const displayStatus = resolveParentDisplayPaymentStatus({
                billingSource,
                isPaid,
                amountPaid,
                remainingBalance: rem,
                rawStatus: paySt,
                nextDueDate: epNextDueDate,
                now,
              });
              const allowEpLegacyTutorFallback =
                ep.tutorExplicitlyUnassigned !== true &&
                structuredEnrolledPrograms.length <= 1 &&
                childEnrollments.length === 0;
              const epTutorId =
                ep.tutorExplicitlyUnassigned === true
                  ? ""
                  : String(
                      ep.tutorId ||
                        ep.assignedTutorId ||
                        (allowEpLegacyTutorFallback ? child.tutorId || child.assignedTutorId : "") ||
                        ""
                    ).trim();
              const epTutorName = epTutorId
                ? resolveCleanTutorName(
                    ep.tutorName ||
                      ep.assignedTutorName ||
                      (allowEpLegacyTutorFallback ? child.tutorName || child.assignedTutorName : ""),
                    epTutorId
                  )
                : "";
              const epDeliveryType =
                epDeliveryMode.toUpperCase().includes("PRIVATE") ||
                epDeliveryMode.toLowerCase().includes("1-on-1") ||
                epDeliveryMode.toLowerCase().includes("mentorship")
                  ? "PRIVATE_MENTORSHIP"
                  : "PUBLIC_GROUP";
              const epRawAssignments =
                ep.tutorExplicitlyUnassigned === true
                  ? []
                  : normalizeEnrolmentTutorEntries(
                      Array.isArray(ep.privateTutorAssignments) && ep.privateTutorAssignments.length > 0
                        ? ep.privateTutorAssignments
                        : Array.isArray(ep.tutorAssignments) && ep.tutorAssignments.length > 0
                          ? ep.tutorAssignments
                          : null,
                      epTutorId
                        ? {
                            tutorId: epTutorId,
                            tutorName: epTutorName,
                            payoutRate:
                              ep.tutorPayoutRate ??
                              ep.privateTutorPayoutRate ??
                              (allowEpLegacyTutorFallback ? child.tutorPayoutRate : 0) ??
                              0,
                          }
                        : null,
                      contractFee
                    ).map((entry) => ({
                      ...entry,
                      tutorName: resolveCleanTutorName(entry.tutorName, entry.tutorId) || entry.tutorName || entry.tutorId,
                      payoutRate: resolveEffectiveTutorPayoutRate(entry, contractFee),
                    }));
              const epDisplayTutorName =
                epRawAssignments.length > 0
                  ? formatAssignedTutorsDisplay(epRawAssignments, epTutorName)
                  : epTutorName;
              const epTutorPayoutRate =
                epRawAssignments.length > 0
                  ? Math.round(epRawAssignments.reduce((sum, e) => sum + (Number(e.payoutRate) || 0), 0) * 100) / 100
                  : Number(
                      ep.tutorPayoutRate ??
                        ep.privateTutorPayoutRate ??
                        (allowEpLegacyTutorFallback ? child.tutorPayoutRate : 0) ??
                        0
                    );

              programmes.push({
                id: `${child.id}::${progId}`,
                programmeEnrollmentId: ep.programmeEnrollmentId || null,
                programId: progId,
                programName: progName,
                billingSource,
                billedTo: billingSource === "SCHOOL_FUNDED" ? "SCHOOL" : billingSource === "PARENT_FUNDED" ? "PARENT" : billingSource,
                feeAmount: Math.max(0, contractFee),
                agreedFee: Math.max(0, contractFee),
                catalogFee,
                standardCatalogFee: feeResolved.standardCatalogFee,
                feeSource: feeResolved.feeSource,
                isCustomAgreement: feeResolved.isCustomAgreement,
                effectiveScope: feeResolved.effectiveScope,
                nextPeriodAgreedFee: feeResolved.nextPeriodAgreedFee,
                agreedFeeHistory: Array.isArray(ep.agreedFeeHistory) ? ep.agreedFeeHistory : [],
                negotiatedNotes: ep.negotiatedNotes || ep.feeAgreementNotes || null,
                amountPaid: Math.max(0, amountPaid),
                remainingBalance: billingSource === "PARENT_FUNDED" ? Math.max(0, rem) : 0,
                status:
                  billingSource === "SCHOOL_FUNDED"
                    ? "SCHOOL_BILLED"
                    : billingSource === "COMPLIMENTARY"
                      ? "EXEMPT"
                      : isPaid
                        ? "PAID"
                        : isPartiallyPaidStatus(paySt) || (amountPaid > 0 && rem > 0)
                          ? "PARTIALLY_PAID"
                          : "UNPAID",
                displayStatus,
                isPaid: billingSource === "PARENT_FUNDED" ? isPaid : billingSource === "COMPLIMENTARY",
                isEligibleForManualPayment: billingSource === "PARENT_FUNDED" && (!isPaid || rem > 0),
                paidThrough: epPaidThrough,
                nextDueDate: epNextDueDate,
                durationWeeks: Number(ep.durationWeeks || child.durationWeeks || 4),
                cycle: String(ep.cycle || ep.billingCycle || child.cycle || "monthly"),
                deliveryType: epDeliveryType,
                teachingMode: epDeliveryMode,
                tutorId: epRawAssignments[0]?.tutorId || epTutorId,
                tutorName: epDisplayTutorName,
                privateTutorAssignments: epRawAssignments,
                assignedTutorIds: epRawAssignments.map((e) => e.tutorId),
                tutorPayoutRate: Number.isFinite(epTutorPayoutRate) ? epTutorPayoutRate : 0,
                requiresTutorAssignment:
                  epDeliveryType === "PRIVATE_MENTORSHIP" && (!(epRawAssignments[0]?.tutorId || epTutorId) || epTutorPayoutRate <= 0),
                ...ovMeta,
              });
            });
          }

          // 2b. Surface any additional active configured programmes from seriesResolution
          //     (e.g. a child enrolled in 2 distinct programmes where one only lives in selectedProgramIds)
          const childIsExplicitlyArchivedOrHistorical =
            child.archived === true ||
            child.isArchived === true ||
            child.isHistorical === true ||
            child.historical === true ||
            child.isActive === false ||
            child.billingActivated === false ||
            child.completed === true ||
            child.isCompleted === true;
          if (!childIsExplicitlyArchivedOrHistorical) {
            const completedStageIdSet = new Set(seriesResolution.allCompletedStageIds || []);
            const coveredMultiStageSeriesIds = new Set<string>();
            for (const existingProg of programmes) {
              const pPathway = seriesResolution.pathwayByProgramId.get(String(existingProg.programId || "").trim());
              if (pPathway?.isMultiStageSeries) {
                coveredMultiStageSeriesIds.add(pPathway.seriesId);
              }
            }
            const activeTargets = resolveActiveBillableProgrammesFromSeriesState(seriesResolution);
            const allowSingleTargetChildFallback = programmes.length === 0 && activeTargets.length <= 1;
            for (const target of activeTargets) {
              if (!target.programId) continue;
              if (completedStageIdSet.has(target.programId)) continue;
              if (target.isMultiStageSeries && target.seriesId && coveredMultiStageSeriesIds.has(target.seriesId)) {
                continue;
              }
              if (!claimUniqueKeys({ programId: target.programId, programTitle: target.title })) {
                continue;
              }
              if (target.isMultiStageSeries && target.seriesId) {
                coveredMultiStageSeriesIds.add(target.seriesId);
              }
              const billingSource = classifyProgrammeBillingSource(null, child);
              const isTargetSchool = billingSource === "SCHOOL_FUNDED";
              const ovMeta = readOverrideMeta(childSub, nowMs);
              const targetDeliveryMode = String(child.deliveryType || child.teachingMode || "").trim();
              const targetCatalogFee =
                lookupCatalogFee(target.programId, target.title, targetDeliveryMode) ||
                Math.max(0, Number(target.catalogFee || 0));
              const feeResolved = allowSingleTargetChildFallback
                ? resolveCanonicalProgrammeFee({
                    record: child,
                    subscription: childSub,
                    legacyFallbackRecord: !isTargetSchool ? childUserBilling : null,
                    catalogFee: targetCatalogFee,
                    billingSource,
                  })
                : {
                    agreedFee: targetCatalogFee,
                    standardCatalogFee: targetCatalogFee,
                    feeSource: "CATALOG" as const,
                    isCustomAgreement: false,
                    isExplicitZero: false,
                    effectiveScope: "CURRENT_PERIOD" as const,
                    nextPeriodAgreedFee: null,
                  };
              const contractFee = feeResolved.agreedFee;
              const targetCoveredByChildSub =
                !isTargetSchool &&
                doesChildSubCoverProgramme(childSub, { programId: target.programId, programTitle: target.title }, now);
              const amountPaid = isTargetSchool ? 0 : allowSingleTargetChildFallback || targetCoveredByChildSub ? childAmountPaid : 0;
              const paySt = String(childSub?.status || child.paymentStatus || childUserBilling?.status || "").toUpperCase();
              const isPaid =
                !isTargetSchool &&
                ((feeResolved.isExplicitZero && contractFee === 0) ||
                  paySt === "PAID" ||
                  targetCoveredByChildSub ||
                  isSubscriptionRecordCurrentlyCovered(child, now) ||
                  (allowSingleTargetChildFallback && (isSubscriptionRecordCurrentlyCovered(childSub, now) || childUserBillingCovered)));
              const rem = resolveProgrammeRemainingBalance({
                contractFee,
                amountPaid,
                rawRemainingBalance:
                  allowSingleTargetChildFallback
                    ? feeResolved.isCustomAgreement
                      ? Math.max(0, contractFee - amountPaid)
                      : (childSub?.remainingBalance ?? child.remainingBalance ?? childUserBilling?.remainingBalance)
                    : undefined,
                isPaid,
                billingSource,
              });
              const targetNextDueDate =
                resolveAuthoritativeNextDueDate({
                  record: child,
                  subscription: targetCoveredByChildSub || allowSingleTargetChildFallback ? childSub : null,
                  childFallback: child,
                }) || childValidUntilIso;
              const displayStatus = resolveParentDisplayPaymentStatus({
                billingSource,
                isPaid,
                amountPaid,
                remainingBalance: rem,
                rawStatus: paySt,
                nextDueDate: targetNextDueDate,
                now,
              });
              const targetDeliveryType =
                targetDeliveryMode.toUpperCase().includes("PRIVATE") ||
                targetDeliveryMode.toLowerCase().includes("1-on-1") ||
                targetDeliveryMode.toLowerCase().includes("mentorship")
                  ? "PRIVATE_MENTORSHIP"
                  : "PUBLIC_GROUP";

              programmes.push({
                id: `${child.id}::${target.programId}`,
                programmeEnrollmentId: null,
                programId: target.programId,
                programName: target.title,
                billingSource,
                billedTo: billingSource === "SCHOOL_FUNDED" ? "SCHOOL" : billingSource === "COMPLIMENTARY" ? "COMPLIMENTARY" : "PARENT",
                feeAmount: Math.max(0, contractFee),
                agreedFee: Math.max(0, contractFee),
                catalogFee: targetCatalogFee,
                standardCatalogFee: feeResolved.standardCatalogFee,
                feeSource: feeResolved.feeSource,
                isCustomAgreement: feeResolved.isCustomAgreement,
                effectiveScope: feeResolved.effectiveScope,
                nextPeriodAgreedFee: feeResolved.nextPeriodAgreedFee,
                agreedFeeHistory: allowSingleTargetChildFallback && Array.isArray(child.agreedFeeHistory) ? child.agreedFeeHistory : [],
                negotiatedNotes: allowSingleTargetChildFallback ? child.negotiatedNotes || child.feeAgreementNotes || null : null,
                amountPaid: Math.max(0, amountPaid),
                remainingBalance: billingSource === "PARENT_FUNDED" ? Math.max(0, rem) : 0,
                status:
                  billingSource === "SCHOOL_FUNDED"
                    ? "SCHOOL_BILLED"
                    : billingSource === "COMPLIMENTARY"
                      ? "EXEMPT"
                      : isPaid
                        ? "PAID"
                        : isPartiallyPaidStatus(paySt) || (amountPaid > 0 && rem > 0)
                          ? "PARTIALLY_PAID"
                          : "UNPAID",
                displayStatus,
                isPaid: billingSource === "PARENT_FUNDED" ? isPaid : billingSource === "COMPLIMENTARY",
                isEligibleForManualPayment: billingSource === "PARENT_FUNDED" && (!isPaid || rem > 0),
                paidThrough: isPaid ? childValidUntilIso : null,
                nextDueDate: targetNextDueDate,
                durationWeeks: Number(childSub?.durationWeeks || child.durationWeeks || childUserBilling?.durationWeeks || 4),
                cycle: String(childSub?.billingCycle || child.cycle || childUserBilling?.cycle || "monthly"),
                deliveryType: targetDeliveryType,
                teachingMode: targetDeliveryMode,
                tutorId: allowSingleTargetChildFallback ? String(child.tutorId || child.assignedTutorId || "").trim() : "",
                tutorName: allowSingleTargetChildFallback
                  ? resolveCleanTutorName(child.tutorName || child.assignedTutorName, child.tutorId || child.assignedTutorId)
                  : "",
                privateTutorAssignments: [],
                assignedTutorIds: [],
                tutorPayoutRate: allowSingleTargetChildFallback ? Number(child.tutorPayoutRate || 0) : 0,
                requiresTutorAssignment: targetDeliveryType === "PRIVATE_MENTORSHIP" && !allowSingleTargetChildFallback,
                ...ovMeta,
              });
            }
          }

          // 3. Fallback core / active series stage programme when explicit records produced 0 active items
          //    (handles string enrolledPrograms and newly configured stages after older completions without resurrecting completed programmes)
          if (
            programmes.length === 0 &&
            shouldSynthesizeActiveConfiguredProgramme({
              hadAnyStructuredExplicitEnrolment: hadAnyExplicitEnrolment,
              childIsNonBillableOrHistorical: isNonBillableOrHistoricalProgramme(child, child, now),
              activeStageId: seriesResolution.primaryBillableStage?.programId || null,
              activeStageName: seriesResolution.primaryBillableStage?.title || null,
              child,
              completedIds: new Set(seriesResolution.allCompletedStageIds || []),
              historicalDedupKeys: seenKeys,
            })
          ) {
            const coreProgId = String(
              seriesResolution.primaryBillableStage?.programId ||
                child.currentBillableProgramId ||
                child.currentProgramId ||
                child.programId ||
                (Array.isArray(child.selectedProgramIds) ? child.selectedProgramIds[0] : "") ||
                "core_program"
            );
            const coreName = String(
              seriesResolution.primaryBillableStage?.title ||
                child.currentBillableProgramTitle ||
                child.programTitle ||
                child.programName ||
                child.plan ||
                child.track ||
                "Academy Track"
            );
            const billingSource = classifyProgrammeBillingSource(null, child);
            const isCoreSchool = billingSource === "SCHOOL_FUNDED";
            const ovMeta = readOverrideMeta(childSub, nowMs);
            const coreDeliveryMode = String(child.deliveryType || child.teachingMode || "").trim();
            const catalogFee =
              lookupCatalogFee(coreProgId, coreName, coreDeliveryMode) ||
              Math.max(0, Number(seriesResolution.primaryBillableStage?.fee || 0));
            const feeResolved = resolveCanonicalProgrammeFee({
              record: child,
              subscription: childSub,
              legacyFallbackRecord: !isCoreSchool ? childUserBilling : null,
              catalogFee,
              billingSource,
            });
            const contractFee = feeResolved.agreedFee;
            const amountPaid = isCoreSchool ? 0 : childAmountPaid;
            const paySt = String(childSub?.status || child.paymentStatus || childUserBilling?.status || "").toUpperCase();
            const isPaid =
              !isCoreSchool &&
              ((feeResolved.isExplicitZero && contractFee === 0) ||
                paySt === "PAID" ||
                isSubscriptionRecordCurrentlyCovered(childSub, now) ||
                isSubscriptionRecordCurrentlyCovered(child, now) ||
                childUserBillingCovered);
            const rem = resolveProgrammeRemainingBalance({
              contractFee,
              amountPaid,
              rawRemainingBalance:
                feeResolved.isCustomAgreement
                  ? Math.max(0, contractFee - amountPaid)
                  : (childSub?.remainingBalance ?? child.remainingBalance ?? childUserBilling?.remainingBalance),
              isPaid,
              billingSource,
            });
            const displayStatus = resolveParentDisplayPaymentStatus({
              billingSource,
              isPaid,
              amountPaid,
              remainingBalance: rem,
              rawStatus: paySt,
              nextDueDate: childValidUntilIso,
              now,
            });

            programmes.push({
              id: `${child.id}::core_program`,
              programmeEnrollmentId: null,
              programId: coreProgId,
              programName: coreName,
              billingSource,
              billedTo: billingSource === "SCHOOL_FUNDED" ? "SCHOOL" : billingSource === "COMPLIMENTARY" ? "COMPLIMENTARY" : "PARENT",
              feeAmount: Math.max(0, contractFee),
              agreedFee: Math.max(0, contractFee),
              catalogFee,
              standardCatalogFee: feeResolved.standardCatalogFee,
              feeSource: feeResolved.feeSource,
              isCustomAgreement: feeResolved.isCustomAgreement,
              effectiveScope: feeResolved.effectiveScope,
              nextPeriodAgreedFee: feeResolved.nextPeriodAgreedFee,
              agreedFeeHistory: Array.isArray(child.agreedFeeHistory) ? child.agreedFeeHistory : [],
              negotiatedNotes: child.negotiatedNotes || child.feeAgreementNotes || null,
              amountPaid: Math.max(0, amountPaid),
              remainingBalance: billingSource === "PARENT_FUNDED" ? Math.max(0, rem) : 0,
              status:
                billingSource === "SCHOOL_FUNDED"
                  ? "SCHOOL_BILLED"
                  : billingSource === "COMPLIMENTARY"
                    ? "EXEMPT"
                    : isPaid
                      ? "PAID"
                      : isPartiallyPaidStatus(paySt) || (amountPaid > 0 && rem > 0)
                        ? "PARTIALLY_PAID"
                        : "UNPAID",
              displayStatus,
              isPaid: billingSource === "PARENT_FUNDED" ? isPaid : billingSource === "COMPLIMENTARY",
              isEligibleForManualPayment: billingSource === "PARENT_FUNDED" && (!isPaid || rem > 0),
              paidThrough: childValidUntilIso,
              nextDueDate:
                resolveAuthoritativeNextDueDate({
                  record: child,
                  subscription: childSub,
                  childFallback: child,
                }) || childValidUntilIso,
              durationWeeks: Number(childSub?.durationWeeks || child.durationWeeks || childUserBilling?.durationWeeks || 4),
              cycle: String(childSub?.billingCycle || child.cycle || childUserBilling?.cycle || "monthly"),
              deliveryType:
                coreDeliveryMode.toUpperCase().includes("PRIVATE") ||
                coreDeliveryMode.toLowerCase().includes("1-on-1") ||
                coreDeliveryMode.toLowerCase().includes("mentorship")
                  ? "PRIVATE_MENTORSHIP"
                  : "PUBLIC_GROUP",
              teachingMode: coreDeliveryMode,
              tutorId: String(child.tutorId || child.assignedTutorId || "").trim(),
              tutorName: resolveCleanTutorName(child.tutorName || child.assignedTutorName, child.tutorId || child.assignedTutorId),
              tutorPayoutRate: Number(child.tutorPayoutRate || 0),
              ...ovMeta,
            });
          } else if (
            isSchoolChild &&
            !programmes.some((p) => p.billingSource === "SCHOOL_FUNDED") &&
            classifyProgrammeBillingSource(null, child) === "SCHOOL_FUNDED" &&
            !child.billingSourceSetByAdmin &&
            !programmes.some((p) => !p.programmeEnrollmentId)
          ) {
            // Always surface un-switched school learner's core school-sponsored track clearly as read-only
            const coreName = String(child.programTitle || child.programName || child.plan || child.track || "School Programme");
            const coreProgId = String(child.programId || "school_core");
            programmes.unshift({
              id: `${child.id}::school_core`,
              programmeEnrollmentId: null,
              programId: coreProgId,
              programName: coreName,
              billingSource: "SCHOOL_FUNDED",
              billedTo: "SCHOOL",
              feeAmount: resolveProgrammeContractFee(child),
              agreedFee: resolveProgrammeContractFee(child),
              catalogFee: lookupCatalogFee(coreProgId, coreName, child.teachingMode),
              standardCatalogFee: lookupCatalogFee(coreProgId, coreName, child.teachingMode),
              feeSource: "SCHOOL_FUNDED",
              isCustomAgreement: false,
              amountPaid: 0,
              remainingBalance: 0,
              status: "SCHOOL_BILLED",
              displayStatus: "SCHOOL_BILLED",
              isPaid: false,
              isEligibleForManualPayment: false,
              paidThrough: null,
              nextDueDate: null,
              durationWeeks: 12,
              cycle: "termly",
              tutorName: String(child.tutorName || child.assignedTutorName || ""),
            });
          }

          // Apply series-aware current-stage billing & automatic cycle/completion rollover
          const resolvedProgrammes: any[] = [];
          const claimedResolvedSeries = new Set<string>();
          const claimedResolvedProgramIds = new Set<string>();
          for (const rawProg of programmes) {
            const rollover = evaluateAutomaticSeriesBillingRollover({
              entryProgramId: String(rawProg.programId || ""),
              entryIsPaid: Boolean(rawProg.isPaid),
              entryPaidThroughIso: rawProg.paidThrough || rawProg.nextDueDate || null,
              autoAdvanceEnabled,
              seriesResolution,
              now,
            });
            const pathway = rollover.pathway;
            if (pathway?.isMultiStageSeries && claimedResolvedSeries.has(pathway.seriesId)) {
              // Ensure only ONE current billable stage per multi-stage series is billed at a time
              continue;
            }
            let finalProg = { ...rawProg };
            if (rollover.shouldSwitch && rollover.targetStage) {
              const target = rollover.targetStage;
              if (rollover.reason === "BILLING_CYCLE_ARRIVED" || rollover.reason === "STAGE_COMPLETED") {
                const nextFee =
                  typeof rawProg.nextPeriodAgreedFee === "number" && rawProg.nextPeriodAgreedFee >= 0
                    ? rawProg.nextPeriodAgreedFee
                    : Math.max(0, Number(target.fee || 0));
                finalProg = {
                  ...rawProg,
                  programId: target.programId,
                  programName: target.title,
                  feeAmount: nextFee,
                  agreedFee: nextFee,
                  catalogFee: target.fee,
                  standardCatalogFee: target.fee,
                  amountPaid: 0,
                  remainingBalance: rawProg.billingSource === "PARENT_FUNDED" ? nextFee : 0,
                  status:
                    rawProg.billingSource === "SCHOOL_FUNDED"
                      ? "SCHOOL_BILLED"
                      : rawProg.billingSource === "COMPLIMENTARY"
                        ? "EXEMPT"
                        : nextFee === 0
                          ? "PAID"
                          : "UNPAID",
                  displayStatus:
                    rawProg.billingSource === "SCHOOL_FUNDED"
                      ? "SCHOOL_BILLED"
                      : rawProg.billingSource === "COMPLIMENTARY"
                        ? "EXEMPT"
                        : nextFee === 0
                          ? "PAID"
                          : "UNPAID",
                  isPaid: rawProg.billingSource === "COMPLIMENTARY" || (rawProg.billingSource === "PARENT_FUNDED" && nextFee === 0),
                  isEligibleForManualPayment: rawProg.billingSource === "PARENT_FUNDED" && nextFee > 0,
                  autoTransitionedFromStage: {
                    programId: rawProg.programId,
                    programName: rawProg.programName,
                    reason: rollover.reason,
                  },
                };
              } else {
                // SERIES_CONTAINER_RESOLVED: keep custom agreement if explicitly set, otherwise use current stage fee
                const stageFee =
                  rawProg.isCustomAgreement && Number(rawProg.agreedFee || 0) >= 0
                    ? Number(rawProg.agreedFee || 0)
                    : Math.max(0, Number(target.fee || rawProg.feeAmount || 0));
                const paidAmt = Math.max(0, Number(rawProg.amountPaid || 0));
                const nextRem = rawProg.billingSource === "PARENT_FUNDED" && !rawProg.isPaid ? Math.max(0, stageFee - paidAmt) : 0;
                finalProg = {
                  ...rawProg,
                  programId: target.programId,
                  programName: target.title,
                  feeAmount: stageFee,
                  agreedFee: stageFee,
                  catalogFee: target.fee,
                  standardCatalogFee: target.fee,
                  remainingBalance: nextRem,
                  autoTransitionedFromStage: {
                    programId: rawProg.programId,
                    programName: rawProg.programName,
                    reason: rollover.reason,
                  },
                };
              }
            }

            // Skip standalone stage that is already marked completed on portal/admin if there is another active stage
            if (
              !pathway?.isMultiStageSeries &&
              seriesResolution.completedInfo.completedIds.has(String(finalProg.programId || "")) &&
              programmes.length > 1
            ) {
              excludedHistoricalCount += 1;
              continue;
            }

            if (claimedResolvedProgramIds.has(String(finalProg.programId || ""))) {
              continue;
            }
            claimedResolvedProgramIds.add(String(finalProg.programId || ""));
            if (pathway?.isMultiStageSeries) {
              claimedResolvedSeries.add(pathway.seriesId);
            }

            const effectiveNext = rollover.nextAfterTargetStage || pathway?.nextStage || null;
            resolvedProgrammes.push({
              ...finalProg,
              enrolledSeriesId: pathway?.seriesId || null,
              enrolledSeriesTitle: pathway?.seriesTitle || null,
              isMultiStageSeries: Boolean(pathway?.isMultiStageSeries),
              currentStageIndex: pathway?.currentStageIndex || 0,
              totalStages: pathway?.totalStages || 0,
              completedStagesCount: pathway?.completedCount || 0,
              completedStages: pathway
                ? pathway.completedStages.map((s) => ({
                    programId: s.programId,
                    title: s.title,
                    source: s.completionSource,
                    label: s.completionLabel,
                    completedAt: s.completedAt,
                  }))
                : [],
              nextStageProgramId: effectiveNext?.programId || null,
              nextStageTitle: effectiveNext?.title || null,
              nextStageFee: effectiveNext ? effectiveNext.fee : null,
              autoAdvanceToNextStage: autoAdvanceEnabled,
            });
          }

          const finalProgrammes = resolvedProgrammes.length > 0 ? resolvedProgrammes : programmes;
          const childCompletedStagesSummary = seriesResolution.allCompletedStageIds.map((pid) => {
            const cat = catalogById.get(pid);
            const meta = seriesResolution.completedInfo.metaByProgramId.get(pid);
            return {
              programId: pid,
              title: String(cat?.title || cat?.name || pid),
              source: meta?.source || "ADMIN",
              label: meta?.label || "Completed",
              completedAt: meta?.completedAt || null,
            };
          });

          const childParentBalance = finalProgrammes
            .filter((p) => p.billingSource === "PARENT_FUNDED" && !p.isPaid)
            .reduce((acc, p) => acc + Number(p.remainingBalance || 0), 0);
          const childOvMeta = readOverrideMeta(childSub, nowMs);
          const selectedCatalogTitles = Array.isArray(child.selectedProgramIds)
            ? child.selectedProgramIds
                .map((pid: any) => {
                  const cat = catalogById.get(String(pid || "").trim());
                  return String(cat?.title || cat?.name || "").trim();
                })
                .filter(Boolean)
            : [];
          const resolvedChildProgramTitle =
            (finalProgrammes[0]?.programName && finalProgrammes[0]?.programName !== "Academy Track"
              ? finalProgrammes[0].programName
              : "") ||
            seriesResolution.primaryBillableStage?.title ||
            String(
              child.currentBillableProgramTitle ||
                child.programTitle ||
                child.programName ||
                child.track ||
                ""
            ).trim() ||
            (selectedCatalogTitles.length > 0 ? selectedCatalogTitles.join(", ") : "") ||
            finalProgrammes[0]?.programName ||
            "Not configured";
          const resolvedChildTutorId = String(
            child.tutorId || child.assignedTutorId || child.staffId || child.instructorId || finalProgrammes[0]?.tutorId || ""
          ).trim();
          const resolvedChildTutorName = resolveCleanTutorName(
            child.tutorName || child.assignedTutorName || finalProgrammes[0]?.tutorName,
            resolvedChildTutorId
          );
          const resolvedChildDeliveryType = String(
            child.deliveryType ||
              (String(child.teachingMode || "").toUpperCase().includes("PRIVATE")
                ? "PRIVATE_MENTORSHIP"
                : String(child.teachingMode || "").toUpperCase().includes("SCHOOL")
                  ? "SCHOOL_COHORT"
                  : "PUBLIC_GROUP")
          ).trim();
          const resolvedChildTeachingMode = String(
            child.teachingMode ||
              (resolvedChildDeliveryType === "PRIVATE_MENTORSHIP"
                ? "Private 1-on-1 Mentorship"
                : resolvedChildDeliveryType === "SCHOOL_COHORT"
                  ? "School Cohort"
                  : "Public Group Class")
          ).trim();
          const childEarliestDueDate =
            resolveEarliestPayableDueDate(
              finalProgrammes.map((p) => ({
                billingSource: p.billingSource,
                nextDueDate: p.nextDueDate,
                status: p.status,
                amount: p.remainingBalance,
              }))
            ) ||
            (!isSchoolChild
              ? extractRecordPeriodEndIso(child) ||
                plainIso(child.nextDueDate) ||
                extractRecordPeriodEndIso(childSub) ||
                plainIso(childSub?.nextDueDate)
              : null);

          return {
            childId: child.id,
            firebaseUid: child.firebaseUid ? String(child.firebaseUid) : null,
            childName,
            username: String(child.username || ""),
            className: String(child.class || child.grade || ""),
            isSchoolStudent: isSchoolChild,
            schoolId: isSchoolChild ? String(child.schoolId || "") : "",
            schoolName: isSchoolChild ? String(child.schoolName || "Affiliated School") : "",
            currentProgramTitle: resolvedChildProgramTitle,
            enrolledSeriesId: seriesResolution.primarySeriesPathway?.seriesId || null,
            enrolledSeriesTitle: seriesResolution.primarySeriesPathway?.seriesTitle || null,
            currentBillableStageId: seriesResolution.primaryBillableStage?.programId || finalProgrammes[0]?.programId || null,
            currentBillableStageTitle: seriesResolution.primaryBillableStage?.title || finalProgrammes[0]?.programName || null,
            currentBillableStageFee: seriesResolution.primaryBillableStage?.fee ?? finalProgrammes[0]?.feeAmount ?? null,
            nextScheduledStageId: seriesResolution.primarySeriesPathway?.nextStage?.programId || null,
            nextScheduledStageTitle: seriesResolution.primarySeriesPathway?.nextStage?.title || null,
            nextScheduledStageFee: seriesResolution.primarySeriesPathway?.nextStage?.fee ?? null,
            autoAdvanceToNextStage: autoAdvanceEnabled,
            completedProgramIds: seriesResolution.allCompletedStageIds,
            completedStages: childCompletedStagesSummary,
            seriesPathways: seriesResolution.seriesPathways,
            tutorId: resolvedChildTutorId,
            tutorName: resolvedChildTutorName,
            deliveryType: resolvedChildDeliveryType,
            teachingMode: resolvedChildTeachingMode,
            selectedProgramIds: Array.isArray(child.selectedProgramIds) ? child.selectedProgramIds : [],
            optionalProgramIds: Array.isArray(child.optionalProgramIds) ? child.optionalProgramIds : [],
            pathwayConfigured: Boolean(
              (Array.isArray(child.selectedProgramIds) && child.selectedProgramIds.length > 0) ||
                finalProgrammes.length > 0 ||
                resolvedChildProgramTitle !== "Not configured"
            ),
            excludedHistoricalCount,
            earliestNextDueDate: childEarliestDueDate,
            accessStatus: String(child.portalAccessStatus || child.status || "ACTIVE"),
            subscriptionStatus: String(
              isSchoolChild
                ? "SCHOOL_BILLED"
                : childCovered
                  ? "ACTIVE"
                  : childSub?.status || child.paymentStatus || "UNPAID"
            ),
            activeRestrictionsCount: childRestrictions.length,
            activeRestrictions: childRestrictions,
            ...childOvMeta,
            programmes: finalProgrammes,
            parentPayableBalance: Number(childParentBalance.toFixed(2)),
          };
        });

        const payableSummary = computeParentPayableSummary(childrenDetails);
        const allParentProgrammes = childrenDetails.flatMap((c: any) =>
          (c.programmes || []).map((p: any) => ({
            billingSource: p.billingSource,
            nextDueDate: p.nextDueDate,
            status: p.status,
            amount: p.remainingBalance,
          }))
        );
        const earliestNextDueDate =
          resolveEarliestPayableDueDate(allParentProgrammes) ||
          resolveEarliestPayableDueDate(
            childrenDetails
              .filter((c: any) => !c.isSchoolStudent && c.earliestNextDueDate)
              .map((c: any) => ({
                billingSource: "PARENT_FUNDED",
                nextDueDate: c.earliestNextDueDate,
                status: c.subscriptionStatus,
                amount: c.parentPayableBalance,
              }))
          );

        // Load parent payment queries, override history & chronological audit log
        const relatedIds = new Set<string>([
          parentUid,
          ...childrenDetails.map((c: any) => c.childId).filter(Boolean),
          ...childrenDetails.map((c: any) => c.firebaseUid).filter(Boolean),
          ...Array.from(subMap.keys()),
        ]);

        const [queriesSnap, auditSnap] = await Promise.all([
          adminDb
            .collection("billingPaymentQueries")
            .where("parentUid", "==", parentUid)
            .limit(50)
            .get()
            .catch(() => ({ docs: [] as any[] })),
          adminDb
            .collection("adminAuditLogs")
            .orderBy("createdAt", "desc")
            .limit(180)
            .get()
            .catch(() => ({ docs: [] as any[] })),
        ]);

        const paymentQueries = (queriesSnap.docs || [])
          .map((d: any) => {
            const q = d.data() || {};
            return {
              id: d.id,
              queryRef: q.queryRef || d.id.slice(0, 8).toUpperCase(),
              parentUid: q.parentUid || parentUid,
              childId: q.childId || "",
              studentName: q.studentName || "",
              programId: q.programId || "",
              programmeEnrollmentId: q.programmeEnrollmentId || null,
              programName: q.programName || "",
              currentAgreedAmount: Number(q.currentAgreedAmount || 0),
              expectedAmount: q.expectedAmount ?? null,
              reason: q.reason || "",
              reasonLabel: q.reasonLabel || q.reason || "",
              description: q.description || "",
              evidenceUrl: q.evidenceUrl || null,
              status: q.status || "OPEN",
              assignedAdminName: q.assignedAdminName || null,
              adminResponse: q.adminResponse || null,
              resolutionOutcome: q.resolutionOutcome || null,
              createdAt: plainIso(q.createdAt),
              updatedAt: plainIso(q.updatedAt),
              resolvedAt: plainIso(q.resolvedAt),
            };
          })
          .sort((a: any, b: any) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());

        const unresolvedQueryCount = paymentQueries.filter(
          (q: any) => !["RESOLVED", "REJECTED"].includes(String(q.status || "").toUpperCase())
        ).length;

        // Build complete active + historical override history from billingSubscriptions & audit logs
        const overrideHistory: any[] = [];
        for (const sub of subMap.values()) {
          const ov = sub?.override;
          if (ov && typeof ov === "object" && (ov.expiresAt || ov.grantedAt || ov.reason || ov.revokedAt)) {
            const expIso = plainIso(ov.expiresAt);
            const revIso = plainIso(ov.revokedAt);
            const expMs = expIso ? new Date(expIso).getTime() : NaN;
            const isRevoked = Boolean(revIso) || ov.active === false && Boolean(ov.revokedBy);
            const isNaturallyExpired = !isRevoked && Number.isFinite(expMs) && expMs <= nowMs;
            const isActive = !isRevoked && !isNaturallyExpired && ov.active === true && Number.isFinite(expMs) && expMs > nowMs;
            overrideHistory.push({
              subscriptionId: sub.id,
              accountName: sub.accountName || parentName,
              active: isActive,
              status: isActive ? "ACTIVE" : isRevoked ? "REVOKED" : isNaturallyExpired ? "EXPIRED" : "INACTIVE",
              grantedAt: plainIso(ov.grantedAt || sub.updatedAt),
              expiresAt: expIso,
              grantedBy: ov.grantedByName || ov.grantedBy || "Administrator",
              reason: ov.reason || "",
              revokedAt: revIso,
              revokedBy: ov.revokedByName || ov.revokedBy || null,
              isExempt: sub.isExempt === true,
              exemptionReason: sub.exemptionReason || null,
            });
          }
        }

        const activityHistory = (auditSnap.docs || [])
          .map((d: any) => {
            const a = d.data() || {};
            return {
              id: d.id,
              action: a.action || a.type || "BILLING_EVENT",
              targetId: a.targetId || "",
              targetAccountId: a.targetAccountId || "",
              parentId: a.parentId || a.details?.parentId || "",
              childId: a.childId || a.details?.childId || "",
              actorName: a.actorName || a.adminName || a.performedByName || a.actorEmail || "Administrator",
              summary:
                a.summary ||
                a.reason ||
                a.notes ||
                a.details?.summary ||
                String(a.action || "Billing change").replace(/_/g, " "),
              details: a.details || {},
              createdAt: plainIso(a.createdAt || a.timestamp),
            };
          })
          .filter((entry: any) => {
            const matchDirect =
              relatedIds.has(String(entry.targetId || "")) ||
              relatedIds.has(String(entry.targetAccountId || "")) ||
              relatedIds.has(String(entry.parentId || "")) ||
              relatedIds.has(String(entry.childId || ""));
            if (matchDirect) return true;
            const detailStr = JSON.stringify(entry.details || {});
            return detailStr.includes(parentUid);
          })
          .slice(0, 60);

        return response(200, {
          accountType: "PARENT",
          account: {
            id: parentUid,
            name: parentName,
            email: parentEmail,
            phone: String(parentUser.phone || parentProfile.phone || ""),
            status: String(parentUser.accountStatus || parentUser.status || "ACTIVE"),
            billingStatus: String(parentUser.billing?.status || (payableSummary.totalParentPayable > 0 ? "DUE" : "CLEAR")),
            earliestNextDueDate,
            unresolvedQueryCount,
          },
          summary: {
            ...payableSummary,
            earliestNextDueDate,
            unresolvedQueryCount,
          },
          children: childrenDetails,
          subscriptions: Array.from(subMap.values()).map((s) => ({
            id: s.id,
            accountName: s.accountName || "",
            status: s.status || "ACTIVE",
            amount: Number(s.amount || 0),
            amountPaid: Number(s.amountPaid || 0),
            remainingBalance: Number(s.remainingBalance || 0),
            isExempt: s.isExempt === true,
            exemptionReason: s.exemptionReason || null,
            override: s.override || null,
            nextDueAt: plainIso(s.nextDueAt || s.currentPeriodEndAt),
          })),
          activeRestrictions,
          restrictionsHistory: restrictions,
          overrideHistory,
          paymentHistory,
          paymentQueries,
          activityHistory,
        });
      }

      if (accountType === "SCHOOL") {
        const [schoolSnap, subSnap, resSnap, paySnap] = await Promise.all([
          adminDb.collection("schools").doc(accountId).get().catch(() => null),
          adminDb.collection("billingSubscriptions").where("schoolId", "==", accountId).limit(50).get().catch(() => ({ docs: [] as any[] })),
          adminDb.collection("accountRestrictions").where("targetAccountId", "==", accountId).limit(50).get().catch(() => ({ docs: [] as any[] })),
          adminDb.collection("payments").where("schoolId", "==", accountId).limit(100).get().catch(() => ({ docs: [] as any[] })),
        ]);
        const sData = schoolSnap?.exists ? schoolSnap.data() || {} : {};
        const restrictions = (resSnap.docs || []).map((d: any) => sanitizeRestriction(d.id, d.data() || {}));
        const paymentHistory = (paySnap.docs || [])
          .filter((d: any) => isPaymentVisibleInSchoolHistory(d.data() || {}, accountId))
          .map((d: any) => sanitizePayment(d.id, d.data() || {}))
          .sort((a: any, b: any) => new Date(b.paidAt || 0).getTime() - new Date(a.paidAt || 0).getTime());

        return response(200, {
          accountType: "SCHOOL",
          account: {
            id: accountId,
            name: String(sData.name || sData.schoolName || body.accountName || "School Account"),
            email: String(sData.email || sData.adminEmail || ""),
            status: String(sData.status || sData.accountStatus || "ACTIVE"),
          },
          children: [],
          subscriptions: (subSnap.docs || []).map((d: any) => {
            const s = d.data() || {};
            return {
              id: d.id,
              accountName: s.accountName || "",
              status: s.status || "ACTIVE",
              amount: Number(s.amount || 0),
              amountPaid: Number(s.amountPaid || 0),
              remainingBalance: Number(s.remainingBalance || 0),
              nextDueAt: plainIso(s.nextDueAt || s.currentPeriodEndAt),
            };
          }),
          activeRestrictions: restrictions.filter((r: any) => isRestrictionActiveAt(r, now)),
          restrictionsHistory: restrictions,
          paymentHistory,
        });
      }

      // INDIVIDUAL_STUDENT
      const [uSnap, indSnap, stdSnap, subSnap, enrByUid, resSnap, payByUser, payByStd] = await Promise.all([
        adminDb.collection("users").doc(accountId).get().catch(() => null),
        adminDb.collection("individualStudents").doc(accountId).get().catch(() => null),
        adminDb.collection("students").doc(accountId).get().catch(() => null),
        adminDb.collection("billingSubscriptions").doc(`student_${accountId}`).get().catch(() => null),
        adminDb.collection("programme_enrollments").where("studentUid", "==", accountId).limit(50).get().catch(() => ({ docs: [] as any[] })),
        adminDb.collection("accountRestrictions").where("targetAccountId", "==", accountId).limit(50).get().catch(() => ({ docs: [] as any[] })),
        adminDb.collection("payments").where("userId", "==", accountId).limit(50).get().catch(() => ({ docs: [] as any[] })),
        adminDb.collection("payments").where("studentId", "==", accountId).limit(50).get().catch(() => ({ docs: [] as any[] })),
      ]);
      const uData = uSnap?.exists ? uSnap.data() || {} : {};
      const sData = indSnap?.exists ? indSnap.data() || {} : stdSnap?.exists ? stdSnap.data() || {} : {};
      const subData = subSnap?.exists ? subSnap.data() || {} : null;
      const restrictions = (resSnap.docs || []).map((d: any) => sanitizeRestriction(d.id, d.data() || {}));
      const payMap = new Map<string, any>();
      for (const snap of [payByUser, payByStd]) {
        for (const d of snap.docs || []) {
          if (!payMap.has(d.id)) payMap.set(d.id, { id: d.id, ...(d.data() || {}) });
        }
      }
      const paymentHistory = Array.from(payMap.values())
        .filter((p) => String(p.targetType || "").toUpperCase() !== "SCHOOL")
        .map((p) => sanitizePayment(p.id, p))
        .sort((a, b) => new Date(b.paidAt || 0).getTime() - new Date(a.paidAt || 0).getTime());

      const programmes = (enrByUid.docs || []).map((d: any) => {
        const e = d.data() || {};
        const fee = Number(e.agreedFee ?? e.tuitionFee ?? e.fee ?? 0);
        const paid = Number(e.amountPaid ?? 0);
        const paySt = String(e.paymentStatus || "").toUpperCase();
        return {
          id: d.id,
          programmeEnrollmentId: d.id,
          programId: String(e.programId || d.id),
          programName: String(e.programTitle || e.programName || "Enrolled Programme"),
          billingSource: classifyProgrammeBillingSource(e, sData),
          billedTo: "STUDENT",
          feeAmount: Math.max(0, fee),
          amountPaid: Math.max(0, paid),
          remainingBalance: paySt === "PAID" ? 0 : Math.max(0, Number(e.remainingBalance ?? fee - paid)),
          status: paySt || "UNPAID",
          isPaid: paySt === "PAID",
          paidThrough: plainIso(e.paidThrough || e.nextDueDate),
          nextDueDate: plainIso(e.nextDueDate || e.paidThrough),
          durationWeeks: Number(e.durationWeeks || 4),
          cycle: String(e.cycle || "monthly"),
        };
      });

      return response(200, {
        accountType: "INDIVIDUAL_STUDENT",
        account: {
          id: accountId,
          name: String(uData.fullName || uData.name || sData.fullName || sData.name || body.accountName || "Student Account"),
          email: String(uData.email || sData.email || ""),
          status: String(uData.accountStatus || sData.status || "ACTIVE"),
          billingStatus: String(subData?.status || uData.billing?.status || sData.paymentStatus || "UNPAID"),
        },
        children: [],
        programmes,
        subscriptions: subData
          ? [{
              id: `student_${accountId}`,
              accountName: subData.accountName || "",
              status: subData.status || "ACTIVE",
              amount: Number(subData.amount || 0),
              amountPaid: Number(subData.amountPaid || 0),
              remainingBalance: Number(subData.remainingBalance || 0),
              nextDueAt: plainIso(subData.nextDueAt || subData.currentPeriodEndAt),
            }]
          : [],
        activeRestrictions: restrictions.filter((r: any) => isRestrictionActiveAt(r, now)),
        restrictionsHistory: restrictions,
        paymentHistory,
      });
    }

    // =========================================================================
    // PART 6A-BATCH: MULTI-CHILD MANUAL PAYMENT FOR PARENT ACCOUNTS (Atomic)
    // =========================================================================
    if (action === "record_manual_payment_batch" || action === "record_parent_batch_manual_payment") {
      const parentId = String(body.parentId || body.targetId || "").trim();
      if (!parentId) {
        return response(400, { error: "Parent account ID is required." });
      }
      const rawAllocations = Array.isArray(body.allocations)
        ? body.allocations
        : Array.isArray(body.items)
          ? body.items
          : [];
      if (rawAllocations.length === 0) {
        return response(400, { error: "Select at least one eligible child or programme to record a payment." });
      }

      const proofUrl = String(body.proofUrl || "").trim() || null;
      if (proofUrl && !isValidHttpUrl(proofUrl)) {
        return response(400, { error: "Proof URL must be a valid http:// or https:// link." });
      }

      const paymentMethod = String(body.paymentMethod || "BANK_TRANSFER").trim().toUpperCase();
      const paymentDateIso = parseDateSafe(body.paymentDate)?.toISOString() || new Date().toISOString();
      const reference = String(body.reference || "").trim() || `MANUAL_FAM_${Date.now()}_${randomUUID().slice(0, 6).toUpperCase()}`;
      const notes = String(body.notes || "").trim();
      const overrideEffectiveStartAt = String(body.overrideEffectiveStartAt || "").trim() || null;
      const defaultDurationWeeks = Number(body.durationWeeks || 0) > 0 ? Number(body.durationWeeks) : 4;
      const advanceToNextStageOnComplete = body.advanceToNextStage === true;

      const parsedAllocations: Array<{
        childId: string;
        childName: string;
        programId: string;
        programName: string;
        programmeEnrollmentId: string | null;
        amount: number;
        contractAmount: number;
        durationWeeks: number;
        cycle: string;
        advanceToNextStage: boolean;
      }> = rawAllocations.map((raw: any) => ({
        childId: String(raw?.childId || "").trim(),
        childName: String(raw?.childName || "").trim(),
        programId: String(raw?.programId || "").trim() || "core_program",
        programName: String(raw?.programName || "").trim() || "Family Programme Tuition",
        programmeEnrollmentId: String(raw?.programmeEnrollmentId || "").trim() || null,
        amount: Number(raw?.amount ?? raw?.amountReceived ?? 0),
        contractAmount: Number(raw?.contractAmount ?? raw?.agreedFee ?? 0),
        durationWeeks: Number(raw?.durationWeeks || defaultDurationWeeks) || defaultDurationWeeks,
        cycle: String(raw?.cycle || body.cycle || "").trim() || "monthly",
        advanceToNextStage: raw?.advanceToNextStage === true || advanceToNextStageOnComplete,
      }));

      for (const alloc of parsedAllocations) {
        if (!alloc.childId) {
          return response(400, { error: "Every allocation must include a valid child ID." });
        }
        if (!Number.isFinite(alloc.amount) || alloc.amount <= 0) {
          return response(400, { error: `Enter a valid payment amount greater than zero for ${alloc.childName || alloc.childId}.` });
        }
      }

      const totalReceived = Number(
        parsedAllocations.reduce((acc: number, a) => acc + a.amount, 0).toFixed(2)
      );
      const paymentRef = adminDb.collection("payments").doc(reference);
      const unlockTargetIds = new Set<string>();
      const unlockedSubscriptionIds: string[] = [];
      const unlockedEnrollmentIds: string[] = [];
      const appliedItems: any[] = [];
      let parentEmail = "";
      let parentName = "Parent";
      let anyPartial = false;

      await adminDb.runTransaction(async (transaction) => {
        const existingPaySnap = await transaction.get(paymentRef);
        if (existingPaySnap.exists) {
          throw new Error("DUPLICATE_PAYMENT_REFERENCE");
        }

        const parentRef = adminDb.collection("users").doc(parentId);
        const parentSnap = await transaction.get(parentRef);
        const parentData = parentSnap.exists ? parentSnap.data() || {} : {};
        parentName = String(parentData.fullName || parentData.name || body.accountName || "Parent");
        parentEmail = String(parentData.email || body.email || "");

        // Pre-read all referenced child, enrollment, and subscription docs before any writes
        const readStates = await Promise.all(
          parsedAllocations.map(async (alloc) => {
            const indRef = adminDb.collection("individualStudents").doc(alloc.childId);
            const stdRef = adminDb.collection("students").doc(alloc.childId);
            const enrRef = alloc.programmeEnrollmentId
              ? adminDb.collection("programme_enrollments").doc(alloc.programmeEnrollmentId)
              : null;
            const subId = alloc.programmeEnrollmentId
              ? `prog_enr_${alloc.programmeEnrollmentId}`
              : `parent_${parentId}_child_${alloc.childId}`;
            const subRef = adminDb.collection("billingSubscriptions").doc(subId);

            const [indSnap, stdSnap, enrSnap, subSnap] = await Promise.all([
              transaction.get(indRef),
              transaction.get(stdRef),
              enrRef ? transaction.get(enrRef) : Promise.resolve(null),
              transaction.get(subRef),
            ]);
            return { alloc, indRef, stdRef, enrRef, subRef, subId, indSnap, stdSnap, enrSnap, subSnap };
          })
        );

        // Validate every single allocation strictly before writing
        for (const state of readStates) {
          const { alloc, indSnap, stdSnap, enrSnap } = state;
          const childData = indSnap.exists ? indSnap.data() || {} : stdSnap.exists ? stdSnap.data() || {} : null;
          if (!childData) {
            throw new Error("STUDENT_NOT_FOUND");
          }
          if (!doesStudentDocBelongToParentStrict(childData, parentId)) {
            throw new Error("CHILD_NOT_LINKED_TO_PARENT");
          }
          const enrData = enrSnap?.exists ? enrSnap.data() || {} : null;
          const matchedProg = Array.isArray(childData.enrolledPrograms)
            ? childData.enrolledPrograms.find(
                (ep: any) =>
                  ep &&
                  typeof ep === "object" &&
                  (String(ep.programId || ep.id || "").trim() === alloc.programId ||
                    String(ep.title || ep.programName || ep.name || "").trim().toLowerCase() ===
                      alloc.programName.toLowerCase())
              )
            : null;
          const billingSource = classifyProgrammeBillingSource(
            enrData || matchedProg || { programId: alloc.programId, programName: alloc.programName },
            childData
          );
          if (billingSource === "SCHOOL_FUNDED") {
            throw new Error("SCHOOL_FUNDED_PROGRAMME_USE_SCHOOL_BILLING");
          }
          if (billingSource === "COMPLIMENTARY") {
            throw new Error("COMPLIMENTARY_OR_FREE_PROGRAMME_NO_PAYMENT");
          }
        }

        // Apply transitions atomically per selected child/programme ONLY
        const nowIso = new Date().toISOString();
        for (const state of readStates) {
          const { alloc, indRef, stdRef, enrRef, subRef, subId, indSnap, stdSnap, enrSnap, subSnap } = state;
          const childData = indSnap.exists ? indSnap.data() || {} : stdSnap.data() || {};
          const enrData = enrSnap?.exists ? enrSnap.data() || {} : null;
          const existingSub = subSnap.exists ? subSnap.data() || {} : null;
          const isSchoolChild = isSchoolStudentRecord(childData);
          const isCoreSchoolFunded = isSchoolChild && classifyProgrammeBillingSource(null, childData) === "SCHOOL_FUNDED";
          const childName = String(alloc.childName || childData.fullName || childData.name || "Student");
          const resolvedAllocProgId =
            alloc.programId && alloc.programId !== "core_program" && alloc.programId !== "school_core"
              ? alloc.programId
              : String(enrData?.programId || childData.programId || childData.assignedProgramId || "").trim();

          const contractAmount = Number(
            alloc.contractAmount ||
              enrData?.agreedFee ||
              enrData?.tuitionFee ||
              existingSub?.amount ||
              (!isCoreSchoolFunded ? (childData.tuitionFee || childData.fee) : 0) ||
              alloc.amount
          );
          const wasPartial =
            isPartiallyPaidStatus(existingSub?.status) ||
            isPartiallyPaidStatus(enrData?.paymentStatus || (!isCoreSchoolFunded ? childData.paymentStatus : ""));
          const priorPaid = wasPartial
            ? Number(existingSub?.amountPaid ?? enrData?.amountPaid ?? (!isCoreSchoolFunded ? childData.amountPaid : 0) ?? 0)
            : 0;
          const durationWeeks = resolvePlanDurationWeeks({
            durationWeeks: alloc.durationWeeks || enrData?.durationWeeks || existingSub?.durationWeeks,
            cycle: alloc.cycle || enrData?.cycle || existingSub?.billingCycle || "monthly",
            fallbackWeeks: 4,
          });

          const computed = computeManualPaymentRecordAndTransition({
            targetType: "PARENT",
            targetId: parentId,
            accountName: childName,
            recipientEmail: parentEmail,
            parentId,
            studentId: alloc.childId,
            studentName: childName,
            programmeEnrollmentId: alloc.programmeEnrollmentId,
            programmeId: resolvedAllocProgId || null,
            programmeName: alloc.programName,
            planName: alloc.programName,
            subscriptionId: subId,
            billingResponsibility: "PARENT",
            accountType: "PARENT_CHILD",
            amount: alloc.amount,
            contractAmount,
            priorAmountPaid: priorPaid,
            paymentMethod,
            paymentDate: paymentDateIso,
            reference,
            notes,
            proofUrl,
            cycle: durationWeeks >= 12 ? "termly" : "monthly",
            durationWeeks,
            existingPeriodEndAt:
              enrData?.paidThrough ||
              enrData?.nextDueDate ||
              existingSub?.currentPeriodEndAt ||
              existingSub?.nextDueAt ||
              (!isCoreSchoolFunded ? childData.paidThrough || childData.nextDueDate : null),
            existingGraceEndsAt: existingSub?.graceEndsAt || null,
            overrideEffectiveStartAt,
            verifiedByUid: decoded.uid,
            verifiedByName: actorName,
            verifiedByEmail: email,
          });

          if (computed.isPartial) anyPartial = true;

          transaction.set(
            subRef,
            buildCanonicalSubscriptionWritePayload({
              id: subId,
              accountType: "PARENT_CHILD",
              accountId: alloc.childId,
              accountName: childName,
              recipientEmail: parentEmail || null,
              parentId,
              studentId: alloc.childId,
              studentName: childName,
              programmeEnrollmentId: alloc.programmeEnrollmentId || null,
              programmeId: resolvedAllocProgId || null,
              planId: resolvedAllocProgId || null,
              billingResponsibility: "PARENT",
              status: computed.subscriptionPatch.status,
              planName: alloc.programName,
              programmeName: alloc.programName,
              amount: computed.subscriptionPatch.amount,
              amountPaid: computed.subscriptionPatch.amountPaid,
              remainingBalance: computed.subscriptionPatch.remainingBalance,
              currency: "NGN",
              billingCycle: durationWeeks >= 12 ? "termly" : "monthly",
              durationWeeks,
              currentPeriodStartAt: computed.subscriptionPatch.currentPeriodStartAt,
              currentPeriodEndAt: computed.subscriptionPatch.currentPeriodEndAt,
              nextDueAt: computed.subscriptionPatch.nextDueAt,
              graceEndsAt: computed.subscriptionPatch.graceEndsAt,
              lastSuccessfulPaymentAt: computed.subscriptionPatch.lastSuccessfulPaymentAt,
              lastPaymentReference: reference,
            }),
            { merge: true }
          );

          if (enrRef && enrSnap?.exists) {
            const existingHistory = Array.isArray(enrData?.paymentHistory) ? enrData!.paymentHistory : [];
            transaction.set(
              enrRef,
              {
                amountPaid: computed.subscriptionPatch.amountPaid,
                remainingBalance: computed.subscriptionPatch.remainingBalance,
                paymentStatus: computed.isPartial ? "PARTIALLY_PAID" : "PAID",
                enrollmentStatus: computed.accessUnlocked ? "ACTIVE" : "PARTIALLY_PAID",
                paidThrough: computed.subscriptionPatch.currentPeriodEndAt,
                nextDueDate: computed.subscriptionPatch.nextDueAt,
                lastPaymentReference: reference,
                lastPaidAt: paymentDateIso,
                paymentHistory: [
                  ...existingHistory,
                  {
                    reference,
                    amount: alloc.amount,
                    paymentMethod,
                    paymentSource: "MANUAL_ADMIN",
                    recordedByUid: decoded.uid,
                    paidAt: paymentDateIso,
                  },
                ],
                updatedAt: nowIso,
              },
              { merge: true }
            );
            if (computed.accessUnlocked) unlockedEnrollmentIds.push(alloc.programmeEnrollmentId!);
          }

          const updatedBatchEmbedded = Array.isArray(childData.enrolledPrograms)
            ? childData.enrolledPrograms.map((ep: any) => {
                if (!ep || typeof ep !== "object") return ep;
                const matchId =
                  String(ep.programId || ep.id || "").trim() === alloc.programId ||
                  (resolvedAllocProgId && String(ep.programId || ep.id || "").trim() === resolvedAllocProgId);
                const matchName =
                  String(ep.title || ep.programName || ep.name || "").trim().toLowerCase() ===
                  alloc.programName.toLowerCase();
                if (!matchId && !matchName) return ep;
                if (classifyProgrammeBillingSource(ep, childData) !== "PARENT_FUNDED") return ep;
                return {
                  ...ep,
                  amountPaid: computed.subscriptionPatch.amountPaid,
                  remainingBalance: computed.subscriptionPatch.remainingBalance,
                  paymentStatus: computed.isPartial ? "PARTIALLY_PAID" : "PAID",
                  paidThrough: computed.subscriptionPatch.currentPeriodEndAt,
                  nextDueDate: computed.subscriptionPatch.nextDueAt,
                };
              })
            : undefined;

          if (!isCoreSchoolFunded) {
            const childPatch: Record<string, any> = {
              amountPaid: computed.subscriptionPatch.amountPaid,
              remainingBalance: computed.subscriptionPatch.remainingBalance,
              paymentStatus: computed.isPartial ? "PARTIALLY_PAID" : "PAID",
              status: computed.accessUnlocked ? "ACTIVE" : "PARTIALLY_PAID",
              durationWeeks,
              lastPaidAt: paymentDateIso,
              lastPaymentReference: reference,
              paidThrough: computed.subscriptionPatch.currentPeriodEndAt,
              nextDueDate: computed.subscriptionPatch.nextDueAt,
              updatedAt: nowIso,
            };
            if (isSchoolChild) {
              childPatch.parentFunded = true;
            }
            if (updatedBatchEmbedded) childPatch.enrolledPrograms = updatedBatchEmbedded;
            if (computed.accessUnlocked) {
              childPatch.portalAccessEnabled = true;
              childPatch.portalAccessStatus = "active";
              if (resolvedAllocProgId) {
                if (!childData.programId) {
                  childPatch.programId = resolvedAllocProgId;
                  childPatch.programTitle = alloc.programName;
                }
                childPatch.selectedProgramIds = FieldValue.arrayUnion(resolvedAllocProgId);
                childPatch.assignedProgramIds = FieldValue.arrayUnion(resolvedAllocProgId);
              }
            }
            if (indSnap.exists) transaction.set(indRef, childPatch, { merge: true });
            if (stdSnap.exists) transaction.set(stdRef, childPatch, { merge: true });
          } else {
            // Preserve school affiliation & core school programme billing untouched!
            const safeSchoolChildUpdate: Record<string, any> = {
              lastParentManualPaymentAt: paymentDateIso,
              lastParentManualPaymentReference: reference,
              updatedAt: nowIso,
            };
            if (updatedBatchEmbedded) safeSchoolChildUpdate.enrolledPrograms = updatedBatchEmbedded;
            if (computed.accessUnlocked && resolvedAllocProgId) {
              safeSchoolChildUpdate.selectedProgramIds = FieldValue.arrayUnion(resolvedAllocProgId);
              safeSchoolChildUpdate.assignedProgramIds = FieldValue.arrayUnion(resolvedAllocProgId);
            }
            if (indSnap.exists) transaction.set(indRef, safeSchoolChildUpdate, { merge: true });
            if (stdSnap.exists) transaction.set(stdRef, safeSchoolChildUpdate, { merge: true });
          }

          if (computed.accessUnlocked) {
            unlockTargetIds.add(alloc.childId);
            unlockedSubscriptionIds.push(subId);
            if (childData.firebaseUid) {
              unlockTargetIds.add(String(childData.firebaseUid));
              const childUserPatch: Record<string, any> = {
                portalAccessEnabled: true,
                portalAccessStatus: "active",
                status: "ACTIVE",
                accountStatus: "ACTIVE",
                updatedAt: nowIso,
              };
              if (resolvedAllocProgId) {
                childUserPatch.selectedProgramIds = FieldValue.arrayUnion(resolvedAllocProgId);
                childUserPatch.assignedProgramIds = FieldValue.arrayUnion(resolvedAllocProgId);
              }
              transaction.set(
                adminDb.collection("users").doc(String(childData.firebaseUid)),
                childUserPatch,
                { merge: true }
              );
            }
          }

          appliedItems.push({
            childId: alloc.childId,
            childName,
            programId: alloc.programId,
            programName: alloc.programName,
            programmeEnrollmentId: alloc.programmeEnrollmentId,
            subscriptionId: subId,
            amount: alloc.amount,
            contractAmount,
            remainingBalance: computed.remainingBalance,
            status: computed.isPartial ? "PARTIALLY_PAID" : "PAID",
            accessUnlocked: computed.accessUnlocked,
            paidThrough: computed.subscriptionPatch.currentPeriodEndAt,
            nextDueDate: computed.subscriptionPatch.nextDueAt,
          });
        }

        // Write ONE canonical parent manual payment record covering all selected items
        const coveredChildIds = Array.from(new Set(appliedItems.map((i) => i.childId)));
        const coveredChildNames = Array.from(new Set(appliedItems.map((i) => i.childName)));
        transaction.create(paymentRef, {
          reference,
          targetType: "PARENT",
          targetId: parentId,
          accountType: appliedItems.length > 1 ? "PARENT_BATCH" : "PARENT_CHILD",
          parentId,
          userId: parentId,
          schoolId: null,
          billingResponsibility: "PARENT",
          role: "parent",
          accountName: parentName,
          email: parentEmail,
          payerEmail: parentEmail,
          studentId: coveredChildIds[0] || null,
          studentIds: coveredChildIds,
          studentName: coveredChildNames.join(", "),
          planName:
            appliedItems.length === 1
              ? `${appliedItems[0].childName} — ${appliedItems[0].programName}`
              : `Family Payment (${coveredChildNames.length} ${coveredChildNames.length === 1 ? "Child" : "Children"} · ${appliedItems.length} Programmes)`,
          amount: totalReceived,
          baseAmount: totalReceived,
          totalAmount: totalReceived,
          amountPaid: totalReceived,
          amountInNaira: true,
          currency: "NGN",
          status: anyPartial ? "PARTIALLY_PAID" : "PAID",
          paymentStatus: anyPartial ? "PARTIALLY_PAID" : "PAID",
          paymentMethod,
          paymentSource: "MANUAL_ADMIN",
          verificationStatus: "ADMIN_VERIFIED",
          verifiedByUid: decoded.uid,
          verifiedByName: actorName,
          verifiedByEmail: email,
          paidAt: paymentDateIso,
          paymentDate: paymentDateIso,
          notes,
          proofUrl,
          selectedItems: appliedItems,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      });

      // Allocate tutor earnings per covered allocation item using canonical paymentReference + unique itemKey
      let tutorAllocatedTotal = 0;
      let tutorAllocatedCount = 0;
      let tutorReviewRequiredCount = 0;
      for (let idx = 0; idx < appliedItems.length; idx++) {
        const item = appliedItems[idx];
        const batchItemKey =
          appliedItems.length > 1
            ? String(item.programmeEnrollmentId || `${item.childId}_${item.programId || idx + 1}`)
            : null;
        const allocRes = await allocateProgrammeTutorEarningsForPayment(adminDb, {
          paymentReference: reference,
          itemKey: batchItemKey,
          programmeEnrollmentId: item.programmeEnrollmentId || null,
          programId: item.programId || null,
          programTitle: item.programName || null,
          studentId: item.childId,
          studentName: item.childName,
          payerId: parentId,
          payerRole: "parent",
          paidAmount: item.amount,
          contractAmount: item.contractAmount || item.amount,
          currency: "NGN",
          paymentSource: "ADMIN_MANUAL_PAYMENT",
          paidAt: paymentDateIso,
        }).catch(() => null);
        if (allocRes?.allocated) {
          tutorAllocatedTotal += Number(allocRes.totalAllocatedAmount || 0);
          tutorAllocatedCount += Number(allocRes.createdCount || 0);
        }
        if (allocRes?.requiresAdminReview) {
          tutorReviewRequiredCount += 1;
        }
      }

      // Resolve restrictions strictly for paid children/programmes;
      // lift parent-level payment restriction only if no other parent-funded child remains unpaid
      if (unlockTargetIds.size > 0) {
        const [remInd, remStd] = await Promise.all([
          adminDb.collection("individualStudents").where("parentId", "==", parentId).limit(50).get().catch(() => ({ docs: [] as any[] })),
          adminDb.collection("students").where("parentId", "==", parentId).limit(50).get().catch(() => ({ docs: [] as any[] })),
        ]);
        const coveredSet = new Set(appliedItems.map((i) => i.childId));
        let otherUnpaidParentChildExists = false;
        for (const snap of [remInd, remStd]) {
          for (const d of snap.docs || []) {
            const c = d.data() || {};
            if (!doesStudentDocBelongToParentStrict(c, parentId)) continue;
            if (classifyProgrammeBillingSource(null, c) === "SCHOOL_FUNDED") continue;
            if (coveredSet.has(d.id)) continue;
            const st = String(c.paymentStatus || "").toUpperCase();
            if (st !== "PAID" && st !== "COMPLETED" && Number(c.remainingBalance ?? c.tuitionFee ?? 0) > 0) {
              otherUnpaidParentChildExists = true;
            }
          }
        }
        if (!otherUnpaidParentChildExists) {
          unlockTargetIds.add(parentId);
        }

        await resolvePaymentRestrictionsOnPaymentSuccess({
          targetAccountIds: Array.from(unlockTargetIds),
          subscriptionIds: unlockedSubscriptionIds,
          programmeEnrollmentId: unlockedEnrollmentIds.length === 1 ? unlockedEnrollmentIds[0] : null,
          paymentReference: reference,
          resolvedByUid: decoded.uid,
        }).catch(() => undefined);
      }

      await adminDb.collection("adminAuditLogs").add({
        action: "RECORD_MANUAL_PAYMENT_BATCH",
        actorUid: decoded.uid,
        actorEmail: email,
        actorName,
        targetType: "PARENT",
        targetId: parentId,
        reference,
        amount: totalReceived,
        paymentMethod,
        notes,
        proofUrl,
        coveredItems: appliedItems,
        tutorAllocatedTotal,
        tutorAllocatedCount,
        createdAt: new Date().toISOString(),
      });

      const batchPortalRes = await createPortalNotification({
        recipientId: parentId,
        title: "Manual Payment Verified",
        message: `Your manual payment of ₦${totalReceived.toLocaleString()} covering ${appliedItems.length} programme${appliedItems.length === 1 ? "" : "s"} (ref: ${reference}) has been verified and access has been updated.`,
        type: "MANUAL_PAYMENT_VERIFIED",
        sendEmail: false,
        data: { reference, totalReceived, coveredItems: appliedItems },
      }).catch(() => null);

      // Optional automatic stage progression when a full payment completes on a multi-stage series
      const advancedStages: Array<Record<string, any>> = [];
      const itemsToAdvance = appliedItems.filter((item, idx) => {
        const alloc = parsedAllocations[idx];
        return Boolean(alloc?.advanceToNextStage && item.status === "PAID" && item.childId);
      });
      if (itemsToAdvance.length > 0) {
        const catSnap = await adminDb.collection("programs").limit(200).get().catch(() => ({ docs: [] as any[] }));
        const catMap = new Map<string, any>();
        for (const d of catSnap.docs || []) catMap.set(d.id, { id: d.id, ...(d.data() || {}) });
        const nowAdvIso = new Date().toISOString();
        for (const item of itemsToAdvance) {
          try {
            const [indS, stdS] = await Promise.all([
              adminDb.collection("individualStudents").doc(item.childId).get().catch(() => null),
              adminDb.collection("students").doc(item.childId).get().catch(() => null),
            ]);
            const stuData = indS?.exists ? indS.data() || {} : stdS?.exists ? stdS.data() || {} : null;
            if (!stuData) continue;
            const res = resolveStudentSeriesBillingState({
              student: stuData,
              catalogPrograms: catMap,
              extraCompletedIds: item.programId ? [String(item.programId)] : [],
              teachingMode: String(stuData.deliveryType || stuData.teachingMode || ""),
            });
            const pathway =
              (item.programId ? res.pathwayByProgramId.get(String(item.programId)) : null) ||
              res.primarySeriesPathway;
            const nextStage = pathway?.currentStage || null;
            if (!pathway?.isMultiStageSeries || !nextStage || nextStage.programId === item.programId) continue;

            const updatedCompleted = Array.from(
              new Set([
                ...(Array.isArray(stuData.completedProgramIds) ? stuData.completedProgramIds : []),
                ...(item.programId ? [String(item.programId)] : []),
              ])
            );
            const nextSeriesProg = {
              ...(stuData.seriesProgression && typeof stuData.seriesProgression === "object"
                ? stuData.seriesProgression
                : {}),
              [pathway.seriesId]: {
                seriesProgramId: pathway.seriesId,
                currentStageProgramId: nextStage.programId,
                completedStageProgramIds: pathway.completedStages.map((s) => s.programId),
                updatedAt: nowAdvIso,
              },
            };
            const stuPatch: Record<string, any> = {
              completedProgramIds: updatedCompleted,
              completedStageProgramIds: updatedCompleted,
              currentStageProgramId: nextStage.programId,
              currentBillableProgramId: nextStage.programId,
              currentBillableProgramTitle: nextStage.title,
              programId: nextStage.programId,
              programTitle: nextStage.title,
              seriesProgression: nextSeriesProg,
              agreedFee: nextStage.fee,
              tuitionFee: nextStage.fee,
              amountPaid: 0,
              remainingBalance: nextStage.fee,
              paymentStatus: nextStage.fee > 0 ? "UNPAID" : "PAID",
              nextDueDate: item.nextDueDate || item.paidThrough || null,
              updatedAt: nowAdvIso,
            };
            if (indS?.exists) await adminDb.collection("individualStudents").doc(item.childId).set(stuPatch, { merge: true });
            if (stdS?.exists) await adminDb.collection("students").doc(item.childId).set(stuPatch, { merge: true });
            if (item.programmeEnrollmentId) {
              await adminDb
                .collection("programme_enrollments")
                .doc(item.programmeEnrollmentId)
                .set(
                  {
                    programId: nextStage.programId,
                    programTitle: nextStage.title,
                    programName: nextStage.title,
                    agreedFee: nextStage.fee,
                    tuitionFee: nextStage.fee,
                    fee: nextStage.fee,
                    amountPaid: 0,
                    remainingBalance: nextStage.fee,
                    paymentStatus: nextStage.fee > 0 ? "UNPAID" : "PAID",
                    nextDueDate: item.nextDueDate || item.paidThrough || null,
                    updatedAt: nowAdvIso,
                  },
                  { merge: true }
                )
                .catch(() => undefined);
            }
            advancedStages.push({
              childId: item.childId,
              childName: item.childName,
              fromProgramId: item.programId,
              fromProgramName: item.programName,
              toProgramId: nextStage.programId,
              toProgramName: nextStage.title,
              nextFee: nextStage.fee,
              seriesTitle: pathway.seriesTitle,
            });
          } catch (advErr) {
            console.error("[billing-admin] Post-payment stage advancement warning:", advErr);
          }
        }
      }

      if (parentEmail) {
        await sendPaymentConfirmationEmail({
          to: parentEmail,
          recipientName: parentName || "Parent / Guardian",
          recipientUid: parentId,
          recipientRole: "parent",
          studentOrAccountName: parentName || "Family Account",
          programOrPlanName: `${appliedItems.length} Enrolled Programme${appliedItems.length === 1 ? "" : "s"}`,
          amountPaid: totalReceived,
          currency: "NGN",
          reference,
          paidAtIso: paymentDateIso,
          paymentMethod: paymentMethod || "Manual Bank Transfer / Verified Receipt",
          billingPath: "/portal/parent/payments",
          idempotencyKey: `payment_receipt_${reference}`,
        }).catch(() => undefined);
      }

      return response(200, {
        recorded: true,
        reference,
        totalAmount: totalReceived,
        coveredItems: appliedItems,
        advancedStages,
        status: anyPartial ? "PARTIALLY_PAID" : "PAID",
        tutorAllocatedTotal,
        tutorAllocatedCount,
        tutorReviewRequiredCount,
      });
    }

    // =========================================================================
    // PART 6A-PAYER: EXPLICITLY ASSIGN PROGRAMME TO SCHOOL VS PARENT VS FREE
    // =========================================================================
    if (action === "set_programme_billing_source") {
      const parentId = String(body.parentId || "").trim();
      const childId = String(body.childId || body.studentId || "").trim();
      const programmeEnrollmentId = String(body.programmeEnrollmentId || "").trim() || null;
      const programId = String(body.programId || "").trim() || "core_program";
      const programName = String(body.programName || "").trim() || "Programme";
      const rawSource = String(body.billingSource || "").trim().toUpperCase();

      const ALLOWED_SOURCES = new Set(["SCHOOL_FUNDED", "PARENT_FUNDED", "COMPLIMENTARY"]);
      if (!ALLOWED_SOURCES.has(rawSource)) {
        return response(400, { error: "Select School-Sponsored, Parent-Paid, or Complimentary." });
      }
      if (!childId) {
        return response(400, { error: "Student ID is required." });
      }

      const rawFee = body.feeAmount;
      const hasExplicitFee =
        rawFee !== undefined && rawFee !== null && String(rawFee).trim() !== "";
      const parsedFee = hasExplicitFee ? Number(rawFee) : null;
      if (parsedFee !== null && (!Number.isFinite(parsedFee) || parsedFee < 0)) {
        return response(400, { error: "Enter a valid non-negative fee amount." });
      }

      const billingResponsibility =
        rawSource === "SCHOOL_FUNDED"
          ? "SCHOOL"
          : rawSource === "COMPLIMENTARY"
            ? "COMPLIMENTARY"
            : "PARENT";
      const isSchoolSponsored = rawSource === "SCHOOL_FUNDED";
      const isComplimentary = rawSource === "COMPLIMENTARY";
      const isParentFunded = rawSource === "PARENT_FUNDED";
      const nowIso = new Date().toISOString();

      const teachingModeInput = String(body.teachingMode || "").trim();
      const deliveryTypeInput = String(body.deliveryType || "").trim();
      const sessionFormatInput = String(body.sessionFormat || "").trim();
      const tutorIdInput = String(body.tutorId || "").trim();
      const tutorNameInput = String(body.tutorName || "").trim();
      const cycleInput = body.cycle ? String(body.cycle).trim().toLowerCase() : "";
      const nextDueDateInput = body.nextDueDate ? String(body.nextDueDate).trim() : "";
      const clearNextDueDate = body.clearNextDueDate === true;
      const durationWeeksInput = body.durationWeeks !== undefined ? Number(body.durationWeeks) : undefined;
      const hasTutorPayoutRate = body.tutorPayoutRate !== undefined;
      const parsedTutorPayoutRate =
        hasTutorPayoutRate && body.tutorPayoutRate !== null && String(body.tutorPayoutRate).trim() !== ""
          ? Number(body.tutorPayoutRate)
          : null;
      if (parsedTutorPayoutRate !== null && (!Number.isFinite(parsedTutorPayoutRate) || parsedTutorPayoutRate < 0)) {
        return response(400, { error: "Enter a valid non-negative private tutor payout amount." });
      }
      const setupPatch: Record<string, any> = {};
      if (deliveryTypeInput) setupPatch.deliveryType = deliveryTypeInput;
      if (teachingModeInput) setupPatch.teachingMode = teachingModeInput;
      if (sessionFormatInput) setupPatch.sessionFormat = sessionFormatInput;
      if (tutorIdInput) {
        setupPatch.tutorId = tutorIdInput;
        setupPatch.assignedTutorId = tutorIdInput;
        setupPatch.requiresTutorAssignment = false;
      }
      if (tutorNameInput && tutorNameInput.toLowerCase() !== "unassigned") {
        setupPatch.tutorName = tutorNameInput;
        setupPatch.assignedTutorName = tutorNameInput;
      }
      if (hasTutorPayoutRate) {
        setupPatch.tutorPayoutRate = parsedTutorPayoutRate !== null ? Math.round(parsedTutorPayoutRate) : null;
      }
      if (cycleInput) {
        setupPatch.cycle = cycleInput;
        setupPatch.billingCycle = cycleInput;
      }
      if (clearNextDueDate) {
        setupPatch.nextDueDate = FieldValue.delete();
        setupPatch.dueDate = FieldValue.delete();
      } else if (nextDueDateInput) {
        setupPatch.nextDueDate = nextDueDateInput;
      }
      if (durationWeeksInput && Number.isFinite(durationWeeksInput) && durationWeeksInput > 0) {
        setupPatch.durationWeeks = Math.round(durationWeeksInput);
      }

      const indRef = adminDb.collection("individualStudents").doc(childId);
      const stdRef = adminDb.collection("students").doc(childId);
      let resolvedEnrId = programmeEnrollmentId;
      let enrRef = resolvedEnrId
        ? adminDb.collection("programme_enrollments").doc(resolvedEnrId)
        : null;
      const subId = resolvedEnrId
        ? `prog_enr_${resolvedEnrId}`
        : parentId
          ? `parent_${parentId}_child_${childId}`
          : `student_${childId}`;
      const subRef = adminDb.collection("billingSubscriptions").doc(subId);

      const [indSnap, stdSnap, initialEnrSnap, subSnap] = await Promise.all([
        indRef.get(),
        stdRef.get(),
        enrRef ? enrRef.get() : Promise.resolve(null),
        subRef.get(),
      ]);

      let enrSnap = initialEnrSnap;
      if (!enrSnap?.exists) {
        const candidateEnrSnaps = await Promise.all([
          adminDb.collection("programme_enrollments").where("studentId", "==", childId).limit(50).get().catch(() => ({ docs: [] as any[] })),
          adminDb.collection("programme_enrollments").where("studentDocId", "==", childId).limit(50).get().catch(() => ({ docs: [] as any[] })),
        ]);
        for (const snap of candidateEnrSnaps) {
          for (const d of snap.docs || []) {
            const dData = d.data() || {};
            const dPid = String(dData.programId || "").trim();
            const dName = String(dData.programTitle || dData.programName || "").trim().toLowerCase();
            if (
              (programId && programId !== "core_program" && dPid === programId) ||
              (programName && dName === programName.toLowerCase())
            ) {
              resolvedEnrId = d.id;
              enrRef = adminDb.collection("programme_enrollments").doc(d.id);
              enrSnap = d;
              break;
            }
          }
          if (enrSnap?.exists) break;
        }
      }

      const childData = indSnap.exists
        ? indSnap.data() || {}
        : stdSnap.exists
          ? stdSnap.data() || {}
          : null;
      if (!childData) {
        return response(404, { error: "Student record was not found." });
      }
      if (parentId && !doesStudentDocBelongToParentStrict(childData, parentId)) {
        return response(403, { error: "This student is not strictly linked to the selected parent account." });
      }

      const enrData = enrSnap?.exists ? enrSnap.data() || {} : null;
      const previousBillingSource = classifyProgrammeBillingSource(
        enrData || { programId, programName },
        childData
      );

      const payerFlags = {
        billingSource: rawSource,
        billingResponsibility,
        schoolSponsored: isSchoolSponsored,
        isSchoolSponsored,
        isComplimentary,
        parentSelected: isParentFunded,
        parentFunded: isParentFunded,
        billingSourceSetByAdmin: true,
        billingSourceUpdatedAt: nowIso,
        billingSourceUpdatedByUid: decoded.uid,
        billingSourceUpdatedByName: actorName,
      };

      let updatedEnrollment = false;
      let updatedEmbeddedProgram = false;

      if (enrRef && enrSnap?.exists) {
        const patch: Record<string, any> = { ...payerFlags, ...setupPatch, updatedAt: nowIso };
        if (isParentFunded && parsedFee !== null) {
          const paidSoFar = Number(enrData?.amountPaid || 0);
          const alreadyCovered = isSubscriptionRecordCurrentlyCovered(enrData, new Date());
          patch.agreedFee = parsedFee;
          patch.tuitionFee = parsedFee;
          patch.fee = parsedFee;
          patch.remainingBalance = alreadyCovered ? 0 : Math.max(0, parsedFee - paidSoFar);
          if (alreadyCovered || (parsedFee > 0 && paidSoFar >= parsedFee)) {
            patch.paymentStatus = "PAID";
          } else if (paidSoFar > 0) {
            patch.paymentStatus = "PARTIALLY_PAID";
          }
        }
        await enrRef.set(patch, { merge: true });
        updatedEnrollment = true;
      }

      const updateStudentDoc = async (ref: any, snap: any) => {
        if (!snap.exists) return;
        const data = snap.data() || {};
        const hasMultipleEmbedded =
          Array.isArray(data.enrolledPrograms) &&
          data.enrolledPrograms.filter((ep: any) => ep && typeof ep === "object").length > 1;
        const matchesPrimaryStudentProg =
          Boolean(programId) &&
          [data.currentBillableProgramId, data.currentProgramId, data.programId]
            .map((v: any) => String(v || "").trim())
            .includes(programId);
        // Never overwrite another programme's tutor/payout on multi-programme student root doc
        const rootSafeSetupPatch: Record<string, any> = { ...setupPatch };
        if (hasMultipleEmbedded && !matchesPrimaryStudentProg) {
          delete rootSafeSetupPatch.tutorId;
          delete rootSafeSetupPatch.assignedTutorId;
          delete rootSafeSetupPatch.tutorName;
          delete rootSafeSetupPatch.assignedTutorName;
          delete rootSafeSetupPatch.tutorPayoutRate;
          delete rootSafeSetupPatch.deliveryType;
          delete rootSafeSetupPatch.teachingMode;
        }
        const patch: Record<string, any> = { ...rootSafeSetupPatch, updatedAt: nowIso };
        if (tutorIdInput) {
          patch.assignedTutorIds = FieldValue.arrayUnion(tutorIdInput);
        }
        let touchedEmbedded = false;

        if (Array.isArray(data.enrolledPrograms) && data.enrolledPrograms.length > 0) {
          const nextPrograms = data.enrolledPrograms.map((ep: any) => {
            if (!ep || typeof ep !== "object") return ep;
            const epId = String(ep.programId || ep.id || "").trim();
            const matchId = epId && (epId === programId || programId === "school_core" || programId === "core_program");
            const matchName =
              String(ep.title || ep.programName || ep.name || "").trim().toLowerCase() ===
              programName.toLowerCase();
            if (!matchId && !matchName) return ep;
            touchedEmbedded = true;
            const nextEntry: Record<string, any> = { ...ep, ...payerFlags };
            if (deliveryTypeInput) nextEntry.deliveryType = deliveryTypeInput;
            if (teachingModeInput) nextEntry.teachingMode = teachingModeInput;
            if (tutorIdInput) {
              nextEntry.tutorId = tutorIdInput;
              nextEntry.assignedTutorId = tutorIdInput;
              nextEntry.requiresTutorAssignment = false;
            }
            if (tutorNameInput && tutorNameInput.toLowerCase() !== "unassigned") {
              nextEntry.tutorName = tutorNameInput;
              nextEntry.assignedTutorName = tutorNameInput;
            }
            if (hasTutorPayoutRate) {
              nextEntry.tutorPayoutRate = parsedTutorPayoutRate !== null ? Math.round(parsedTutorPayoutRate) : null;
            }
            if (cycleInput) nextEntry.cycle = cycleInput;
            if (clearNextDueDate) {
              delete nextEntry.nextDueDate;
            } else if (nextDueDateInput) {
              nextEntry.nextDueDate = nextDueDateInput;
            }
            if (durationWeeksInput && Number.isFinite(durationWeeksInput) && durationWeeksInput > 0) {
              nextEntry.durationWeeks = Math.round(durationWeeksInput);
            }
            if (isParentFunded) {
              const paidSoFar = Number(ep.amountPaid || 0);
              const targetFee = parsedFee !== null ? parsedFee : resolveProgrammeContractFee(ep);
              const epAlreadyCovered = isSubscriptionRecordCurrentlyCovered(ep, new Date());
              if (targetFee > 0 || parsedFee !== null) {
                nextEntry.agreedFee = targetFee;
                nextEntry.tuitionFee = targetFee;
                nextEntry.fee = targetFee;
                nextEntry.amount = targetFee;
                nextEntry.remainingBalance = epAlreadyCovered ? 0 : Math.max(0, targetFee - paidSoFar);
              }
            }
            return nextEntry;
          });
          if (touchedEmbedded) {
            patch.enrolledPrograms = nextPrograms;
            updatedEmbeddedProgram = true;
            if (data.enrolledPrograms.length === 1 && !updatedEnrollment) {
              Object.assign(patch, payerFlags);
            }
          }
        }

        // Always sync student-level core billing tags when this is the core fallback track
        if (!updatedEnrollment && !touchedEmbedded) {
          Object.assign(patch, payerFlags);
          if (isParentFunded) {
            const paidSoFar = Number(data.amountPaid || 0);
            const targetFee = parsedFee !== null ? parsedFee : resolveProgrammeContractFee(data);
            if (targetFee > 0 || parsedFee !== null) {
              patch.agreedFee = targetFee;
              patch.tuitionFee = targetFee;
              patch.fee = targetFee;
              patch.amount = targetFee;
              patch.remainingBalance = Math.max(0, targetFee - paidSoFar);
            }
          }
        }

        // Sync optional series progression / completed stages metadata when provided by setup wizard
        if (Array.isArray(body.completedProgramIds)) {
          const cleanCompleted = Array.from(
            new Set(body.completedProgramIds.map((id: any) => String(id || "").trim()).filter(Boolean))
          );
          patch.completedProgramIds = cleanCompleted;
          patch.completedStageProgramIds = cleanCompleted;
        }
        if (typeof body.autoAdvanceToNextStage === "boolean") {
          patch.autoAdvanceToNextStage = body.autoAdvanceToNextStage;
        }
        if (body.currentBillableProgramId) {
          patch.currentBillableProgramId = String(body.currentBillableProgramId).trim();
          patch.currentStageProgramId = String(body.currentBillableProgramId).trim();
        }
        if (body.currentBillableProgramTitle) {
          patch.currentBillableProgramTitle = String(body.currentBillableProgramTitle).trim();
        }
        if (body.enrolledSeriesId) {
          patch.enrolledSeriesId = String(body.enrolledSeriesId).trim();
        }
        if (body.enrolledSeriesTitle) {
          patch.enrolledSeriesTitle = String(body.enrolledSeriesTitle).trim();
        }

        await ref.set(patch, { merge: true });
      };

      await Promise.all([
        updateStudentDoc(indRef, indSnap),
        updateStudentDoc(stdRef, stdSnap),
      ]);

      // Only update an existing subscription document — NEVER create a bare skeleton billingSubscriptions doc
      // on a payer switch, which would show raw doc IDs in Subscription Guardrails before any payment or schedule.
      if (subSnap.exists) {
        const existingSub = subSnap.data() || {};
        const parentSnapForMeta = parentId
          ? await adminDb.collection("users").doc(parentId).get().catch(() => null)
          : null;
        const parentMeta = parentSnapForMeta?.exists ? parentSnapForMeta.data() || {} : {};
        const resolvedChildName = String(
          childData.fullName || childData.studentName || childData.name || existingSub.studentName || existingSub.accountName || "Student"
        ).trim();
        const subPatch: Record<string, any> = {
          id: subId,
          accountType: existingSub.accountType || (resolvedEnrId ? "STUDENT_SELF_FUNDED_PROGRAMME" : parentId ? "PARENT_CHILD" : "INDIVIDUAL_STUDENT"),
          accountId: existingSub.accountId || (resolvedEnrId ? String(enrData?.studentUid || childId) : childId),
          accountName: existingSub.accountName || resolvedChildName,
          studentId: existingSub.studentId || childId,
          studentName: existingSub.studentName || resolvedChildName,
          parentId: existingSub.parentId || parentId || null,
          recipientEmail: existingSub.recipientEmail || String(parentMeta.email || childData.email || "") || null,
          programmeId: existingSub.programmeId || (programId !== "core_program" && programId !== "school_core" ? programId : null),
          programmeName: existingSub.programmeName || programName,
          planName: existingSub.planName || programName,
          billingResponsibility,
          billingSource: rawSource,
          billingSourceSetByAdmin: true,
          ...(cycleInput ? { billingCycle: cycleInput } : {}),
          ...(clearNextDueDate
            ? { nextDueDate: FieldValue.delete(), nextDueAt: FieldValue.delete(), currentPeriodEndAt: FieldValue.delete() }
            : nextDueDateInput
              ? { nextDueDate: nextDueDateInput, nextDueAt: nextDueDateInput, currentPeriodEndAt: nextDueDateInput }
              : {}),
          updatedAt: nowIso,
        };
        if (isComplimentary) {
          subPatch.status = "EXEMPT";
          subPatch.isComplimentary = true;
          if (Number(existingSub.remainingBalance || 0) > 0) {
            subPatch.previousRemainingBalance = Number(existingSub.remainingBalance);
          }
          subPatch.remainingBalance = 0;
        } else if (isSchoolSponsored) {
          subPatch.isComplimentary = false;
          if (Number(existingSub.remainingBalance || 0) > 0) {
            subPatch.previousRemainingBalance = Number(existingSub.remainingBalance);
          }
          subPatch.remainingBalance = 0;
        } else if (isParentFunded) {
          const paidSoFar = Number(existingSub.amountPaid || enrData?.amountPaid || 0);
          const restoredFee =
            parsedFee !== null
              ? parsedFee
              : resolveProgrammeContractFee(enrData, existingSub) || Number(existingSub.previousRemainingBalance || 0);
          subPatch.isComplimentary = false;
          subPatch.exemption = null;
          if (restoredFee > 0 || parsedFee !== null) {
            subPatch.amount = restoredFee;
            subPatch.remainingBalance = Math.max(0, restoredFee - paidSoFar);
          }
          if (existingSub.status === "EXEMPT") {
            subPatch.status = restoredFee > 0 && paidSoFar >= restoredFee ? "PAID" : paidSoFar > 0 ? "PARTIALLY_PAID" : "UNPAID";
          }
        }
        await subRef.set(subPatch, { merge: true });
      }

      await adminDb.collection("adminAuditLogs").add({
        action: "SET_PROGRAMME_BILLING_SOURCE",
        actorUid: decoded.uid,
        actorEmail: email,
        actorName,
        targetType: parentId ? "PARENT" : "STUDENT",
        targetId: parentId || childId,
        childId,
        programmeEnrollmentId,
        programId,
        programName,
        previousBillingSource,
        nextBillingSource: rawSource,
        feeAmount: parsedFee,
        updatedEnrollment,
        updatedEmbeddedProgram,
        createdAt: nowIso,
      });

      return response(200, {
        updated: true,
        childId,
        programmeEnrollmentId,
        programId,
        programName,
        previousBillingSource,
        billingSource: rawSource,
        billingResponsibility,
        feeAmount: parsedFee,
      });
    }

    // =========================================================================
    // PART 6B: AUDITABLE MANUAL PAYMENT REVERSAL (Super Admin Only, Atomic)
    // =========================================================================
    if (action === "reverse_manual_payment") {
      if (!isSuperAdmin) {
        return response(403, {
          error: "Only a Super Admin can reverse a recorded manual payment.",
        });
      }

      const reference = String(body.reference || body.paymentReference || "").trim();
      const reason = String(body.reason || body.notes || "").trim();
      const requestedEnrollmentId = String(body.programmeEnrollmentId || "").trim();
      if (!reference) {
        return response(400, { error: "Payment reference is required to reverse a manual payment." });
      }
      if (!reason) {
        return response(400, { error: "An explanation/reason is required to reverse a manual payment." });
      }

      const actorName = String((adminUser as any)?.fullName || (adminUser as any)?.name || email || "Super Admin");
      const paymentRef = adminDb.collection("payments").doc(reference);
      const auditRef = adminDb.collection("adminAuditLogs").doc();

      let reversalSummary: Record<string, any> = {};

      await adminDb.runTransaction(async (transaction) => {
        const paySnap = await transaction.get(paymentRef);
        if (!paySnap.exists) {
          throw new Error("PAYMENT_NOT_FOUND");
        }
        const payData = { id: paySnap.id, ...(paySnap.data() || {}) } as Record<string, any>;
        const enrollmentId = requestedEnrollmentId || String(payData.programmeEnrollmentId || "").trim();
        const subId = String(
          payData.subscriptionId || (enrollmentId ? `prog_enr_${enrollmentId}` : "")
        ).trim();

        const enrollRef = enrollmentId
          ? adminDb.collection("programme_enrollments").doc(enrollmentId)
          : null;
        const subRef = subId
          ? adminDb.collection("billingSubscriptions").doc(subId)
          : null;

        const [enrollSnap, subSnap] = await Promise.all([
          enrollRef ? transaction.get(enrollRef) : Promise.resolve(null),
          subRef ? transaction.get(subRef) : Promise.resolve(null),
        ]);

        const enrollData = enrollSnap?.exists ? enrollSnap.data() || {} : null;
        const subData = subSnap?.exists ? subSnap.data() || {} : null;

        const contractAmount = Number(
          enrollData?.approvedFee ??
            subData?.amount ??
            payData.fullContractAmount ??
            payData.baseAmount ??
            payData.amount ??
            0
        );
        const priorAmountPaid = Number(
          enrollData?.amountPaid ?? subData?.amountPaid ?? payData.cumulativeAmountPaid ?? payData.amount ?? 0
        );
        const existingHistory = Array.isArray(enrollData?.paymentHistory)
          ? enrollData.paymentHistory
          : [];

        const reversal = computeManualPaymentReversalAndTransition({
          paymentRecord: payData,
          contractAmount,
          priorAmountPaid,
          paymentHistory: existingHistory,
          allowDepositAccess: Boolean(enrollData?.allowDepositAccess ?? subData?.allowDepositAccess),
          depositAmount: Number(enrollData?.depositAmount ?? subData?.depositAmount ?? 0),
          reason,
          reversedByUid: decoded.uid,
          reversedByName: actorName,
          reversedByEmail: email,
          reversalAuditId: auditRef.id,
        });

        const previousState = {
          paymentStatus: enrollData?.paymentStatus ?? subData?.status ?? payData.status ?? null,
          enrollmentStatus: enrollData?.enrollmentStatus ?? null,
          amountPaid: priorAmountPaid,
          remainingBalance: Number(
            enrollData?.remainingBalance ?? subData?.remainingBalance ?? Math.max(0, contractAmount - priorAmountPaid)
          ),
        };

        // Preserve original payment record and append reversal metadata (never delete)
        transaction.set(paymentRef, reversal.paymentPatch, { merge: true });

        if (enrollRef && enrollSnap?.exists) {
          transaction.set(
            enrollRef,
            {
              amountPaid: reversal.nextAmountPaid,
              remainingBalance: reversal.nextRemainingBalance,
              paymentStatus: reversal.nextPaymentStatus,
              enrollmentStatus: reversal.nextEnrollmentStatus,
              lastPaymentReference: reversal.lastActivePaymentReference,
              lastPaidAt: reversal.lastActivePaidAt,
              paymentHistory: reversal.updatedPaymentHistory,
              updatedAt: reversal.paymentPatch.reversedAt,
            },
            { merge: true }
          );
        }

        if (subRef && subSnap?.exists) {
          transaction.set(
            subRef,
            {
              status: reversal.nextSubscriptionStatus,
              amountPaid: reversal.nextAmountPaid,
              remainingBalance: reversal.nextRemainingBalance,
              lastPaymentReference: reversal.lastActivePaymentReference,
              lastSuccessfulPaymentAt: reversal.lastActivePaidAt,
              updatedAt: reversal.paymentPatch.reversedAt,
            },
            { merge: true }
          );
        }

        const newState = {
          paymentStatus: reversal.nextPaymentStatus,
          enrollmentStatus: reversal.nextEnrollmentStatus,
          subscriptionStatus: reversal.nextSubscriptionStatus,
          amountPaid: reversal.nextAmountPaid,
          remainingBalance: reversal.nextRemainingBalance,
        };

        transaction.set(auditRef, {
          action: "REVERSE_MANUAL_PAYMENT",
          actorUid: decoded.uid,
          actorEmail: email,
          actorName,
          targetType: payData.targetType || (enrollmentId ? "PROGRAMME_ENROLLMENT" : "PAYMENT"),
          targetId: enrollmentId || String(payData.studentId || payData.userId || reference),
          programmeEnrollmentId: enrollmentId || null,
          programId: String(enrollData?.programId || payData.programId || "") || null,
          programTitle: String(enrollData?.programTitle || payData.programTitle || "") || null,
          paymentReference: reference,
          reversedAmount: reversal.reversedAmount,
          previousState,
          newState,
          reason,
          createdAt: reversal.paymentPatch.reversedAt,
        });

        reversalSummary = {
          reversed: true,
          auditId: auditRef.id,
          paymentReference: reference,
          programmeEnrollmentId: enrollmentId || null,
          reversedAmount: reversal.reversedAmount,
          amountPaid: reversal.nextAmountPaid,
          remainingBalance: reversal.nextRemainingBalance,
          paymentStatus: reversal.nextPaymentStatus,
          enrollmentStatus: reversal.nextEnrollmentStatus,
          subscriptionStatus: reversal.nextSubscriptionStatus,
        };
      });

      const tutorReversal = await reverseProgrammeTutorEarningsForPayment(adminDb, {
        paymentReference: reference,
        reason,
        actorUid: decoded.uid,
        actorName,
        source: "ADMIN_MANUAL_PAYMENT_REVERSAL",
      }).catch((err) => {
        console.error("[billing-admin] Failed to reverse programme tutor earnings:", err);
        return null;
      });

      return response(200, {
        ...reversalSummary,
        programmeTutorEarningsReversed: tutorReversal?.reversedCount || 0,
        programmeTutorReversedAmount: tutorReversal?.totalReversedAmount || 0,
        programmeTutorClawbackDeficit: tutorReversal?.totalClawbackDeficit || 0,
      });
    }

    // =========================================================================
    // PART 9: SUBSCRIPTION GUARDRAILS & OVERRIDES MANAGEMENT
    // =========================================================================
    if (action === "list_subscriptions") {
      const now = new Date();
      const [
        canonicalSnap,
        schoolsSnap,
        usersSnap,
        studentsSnap,
        indivStudentsSnap,
        enrollSnap,
        remindersSnap,
        auditSnap,
        restrictionsSnap,
        restrictionAuditSnap,
      ] = await Promise.all([
        adminDb.collection("billingSubscriptions").limit(1000).get().catch(() => ({ docs: [] } as any)),
        adminDb.collection("schools").limit(500).get().catch(() => ({ docs: [] } as any)),
        adminDb.collection("users").limit(1000).get().catch(() => ({ docs: [] } as any)),
        adminDb.collection("students").limit(1000).get().catch(() => ({ docs: [] } as any)),
        adminDb.collection("individualStudents").limit(1000).get().catch(() => ({ docs: [] } as any)),
        adminDb.collection("programme_enrollments").where("billingResponsibility", "==", "STUDENT_SELF_FUNDED").limit(500).get().catch(() => ({ docs: [] } as any)),
        adminDb.collection("subscriptionReminders").limit(150).get().catch(() => ({ docs: [] } as any)),
        adminDb.collection("adminAuditLogs").limit(150).get().catch(() => ({ docs: [] } as any)),
        adminDb.collection("accountRestrictions").limit(500).get().catch(() => ({ docs: [] } as any)),
        adminDb.collection("restrictionAuditLogs").limit(200).get().catch(() => ({ docs: [] } as any)),
      ]);

      const userById = new Map<string, Record<string, any>>();
      for (const uDoc of usersSnap.docs || []) {
        userById.set(uDoc.id, uDoc.data() || {});
      }
      const schoolById = new Map<string, Record<string, any>>();
      for (const sDoc of schoolsSnap.docs || []) {
        schoolById.set(sDoc.id, sDoc.data() || {});
      }
      const studentById = new Map<string, Record<string, any>>();
      for (const sDoc of [...(studentsSnap.docs || []), ...(indivStudentsSnap.docs || [])]) {
        const prev = studentById.get(sDoc.id) || {};
        studentById.set(sDoc.id, { ...prev, ...(sDoc.data() || {}) });
      }

      const allRestrictions: AccountRestrictionRecord[] = (restrictionsSnap.docs || [])
        .map((d: any) => ({ restrictionId: d.id, ...(d.data() || {}) }) as AccountRestrictionRecord)
        .sort((a: AccountRestrictionRecord, b: AccountRestrictionRecord) =>
          String(b.appliedAt || "").localeCompare(String(a.appliedAt || ""))
        );

      const activeRestrictionsBySubOrAccount = (sub: BillingSubscriptionRecord): AccountRestrictionRecord[] => {
        return allRestrictions.filter((r) => {
          if (!isRestrictionActiveAt(r, now)) return false;
          if (r.relatedSubscriptionId && r.relatedSubscriptionId === sub.id) return true;
          if (r.targetAccountId && r.targetAccountId === sub.accountId && r.targetAccountType === sub.accountType) {
            return true;
          }
          if (sub.programmeEnrollmentId && r.programmeEnrollmentId === sub.programmeEnrollmentId) return true;
          return false;
        });
      };

      const byId = new Map<string, any>();

      const pushEntry = (sub: BillingSubscriptionRecord, source: "canonical" | "synthesized") => {
        const matchingActive = activeRestrictionsBySubOrAccount(sub);
        const evaluated = evaluateSubscriptionState({
          subscription: sub,
          activeRestrictions: matchingActive,
          now,
        });
        byId.set(sub.id, {
          ...sub,
          source,
          liveStatus: evaluated.status,
          isLocked: evaluated.isLocked,
          isManuallyLocked: evaluated.isManuallyLocked,
          manualLockReason: evaluated.manualLockReason,
          isManuallyUnlocked: evaluated.isManuallyUnlocked,
          restrictionType: evaluated.restrictionType,
          lockReasonCode: evaluated.lockReasonCode,
          lockReasonLabel: evaluated.lockReasonLabel,
          effectiveAtFormatted: evaluated.effectiveAtFormatted,
          expiresAtFormatted: evaluated.expiresAtFormatted,
          hasPaymentRestriction: evaluated.hasPaymentRestriction,
          hasNonPaymentRestriction: evaluated.hasNonPaymentRestriction,
          activeRestrictions: matchingActive,
          inGracePeriod: evaluated.inGracePeriod,
          isDueSoon: evaluated.isDueSoon,
          isExempt: evaluated.isExempt,
          hasActiveOverride: evaluated.hasActiveOverride,
          overrideExpiresAt: evaluated.overrideExpiresAt,
          billingConfigIncomplete: evaluated.billingConfigIncomplete,
          liveAmountDue: evaluated.amountDue,
          dueDateFormatted: evaluated.dueDateFormatted,
          graceEndsAtFormatted: evaluated.graceEndsAtFormatted,
          daysUntilDue: evaluated.daysUntilDue,
          graceDaysRemaining: evaluated.graceDaysRemaining,
        });
      };

      for (const docSnap of canonicalSnap.docs) {
        const d = { id: docSnap.id, ...(docSnap.data() || {}) } as Record<string, any>;
        // Suppress accidental skeleton docs created solely by payer toggles before any payment, due date, override, or lock
        const hasAnyPayment =
          Number(d.amountPaid || 0) > 0 || Boolean(d.lastPaymentReference || d.lastSuccessfulPaymentAt);
        const hasAnyScheduleOrGuardrail = Boolean(
          d.currentPeriodEndAt ||
            d.nextDueAt ||
            d.override ||
            d.exemption ||
            d.isComplimentary ||
            d.manuallyLocked ||
            d.manuallyUnlocked
        );
        const isPhantomPayerSkeleton =
          !d.accountName &&
          !d.accountType &&
          d.billingSourceSetByAdmin === true &&
          !hasAnyPayment &&
          !hasAnyScheduleOrGuardrail;
        if (isPhantomPayerSkeleton) continue;

        const parentChildMatch = docSnap.id.match(/^parent_([^_]+)_child_(.+)$/);
        const parentOnlyMatch = !parentChildMatch ? docSnap.id.match(/^parent_(.+)$/) : null;
        const studentOnlyMatch = docSnap.id.match(/^student_(.+)$/);
        const schoolMatch = docSnap.id.match(/^school_(.+)$/);

        const inferredParentId = String(d.parentId || parentChildMatch?.[1] || parentOnlyMatch?.[1] || "").trim() || null;
        const inferredStudentId = String(d.studentId || parentChildMatch?.[2] || studentOnlyMatch?.[1] || "").trim() || null;
        const inferredSchoolId = String(d.schoolId || schoolMatch?.[1] || "").trim() || null;

        const inferredAccountType = String(
          d.accountType ||
            (parentChildMatch
              ? "PARENT_CHILD"
              : parentOnlyMatch
                ? "PARENT"
                : schoolMatch
                  ? "SCHOOL"
                  : "INDIVIDUAL_STUDENT")
        ).toUpperCase() as BillingSubscriptionRecord["accountType"];

        const parentUser = inferredParentId ? userById.get(inferredParentId) : undefined;
        const stuMeta = inferredStudentId ? studentById.get(inferredStudentId) || userById.get(inferredStudentId) : undefined;
        const schMeta = inferredSchoolId ? schoolById.get(inferredSchoolId) : undefined;

        const hydratedStudentName = String(
          d.studentName || stuMeta?.fullName || stuMeta?.studentName || stuMeta?.name || ""
        ).trim();
        const hydratedAccountName = String(
          d.accountName ||
            (inferredAccountType === "PARENT_CHILD"
              ? hydratedStudentName || parentUser?.fullName || parentUser?.name || "Student"
              : inferredAccountType === "PARENT"
                ? parentUser?.fullName || parentUser?.name || "Parent Account"
                : inferredAccountType === "SCHOOL"
                  ? schMeta?.schoolName || schMeta?.name || "Partner School"
                  : hydratedStudentName || stuMeta?.email || "Student")
        ).trim();
        const hydratedEmail = String(
          d.recipientEmail || parentUser?.email || stuMeta?.email || schMeta?.contactEmail || schMeta?.email || ""
        ).trim();
        const hydratedPlanName = String(
          d.programmeName ||
            d.planName ||
            stuMeta?.programTitle ||
            stuMeta?.programName ||
            stuMeta?.plan ||
            (inferredAccountType === "SCHOOL" ? schMeta?.plan || "School Subscription" : "Learning Programme")
        ).trim();

        const sub = normalizeSubscriptionFromSource({
          id: docSnap.id,
          accountType: inferredAccountType,
          accountId: String(
            d.accountId ||
              (inferredAccountType === "PARENT"
                ? inferredParentId || docSnap.id
                : inferredStudentId || inferredSchoolId || docSnap.id)
          ),
          accountName: hydratedAccountName,
          recipientEmail: hydratedEmail,
          schoolId: inferredSchoolId,
          parentId: inferredParentId,
          studentId: inferredStudentId,
          studentName: hydratedStudentName || null,
          programmeEnrollmentId: d.programmeEnrollmentId || null,
          billingResponsibility:
            d.billingResponsibility ||
            (inferredAccountType === "PARENT_CHILD" || inferredAccountType === "PARENT"
              ? "PARENT"
              : inferredAccountType === "SCHOOL"
                ? "SCHOOL"
                : "STUDENT"),
          canonicalDoc: {
            ...d,
            planName: d.planName || hydratedPlanName,
            programmeName: d.programmeName || hydratedPlanName,
          },
        });
        pushEntry(sub, "canonical");
      }

      for (const sDoc of schoolsSnap.docs) {
        const subId = `school_${sDoc.id}`;
        if (byId.has(subId)) continue;
        const s = sDoc.data() || {};
        const sub = normalizeSubscriptionFromSource({
          id: subId,
          accountType: "SCHOOL",
          accountId: sDoc.id,
          accountName: String(s.schoolName || s.name || "Partner School"),
          recipientEmail: String(s.contactEmail || s.email || ""),
          schoolId: sDoc.id,
          billingResponsibility: "SCHOOL",
          legacyBilling: s.billing || null,
          fallbackPlanName: String(s.plan || "School Institutional Partnership"),
        });
        pushEntry(sub, "synthesized");
      }

      for (const uDoc of usersSnap.docs) {
        const u = uDoc.data() || {};
        const r = normaliseRole(u.role);
        if (r === "school") {
          const adminSubId = `school_admin_${uDoc.id}`;
          if (!byId.has(adminSubId)) {
            const sub = normalizeSubscriptionFromSource({
              id: adminSubId,
              accountType: "SCHOOL_ADMIN",
              accountId: uDoc.id,
              accountName: String(u.fullName || u.name || u.email || "School Administrator"),
              recipientEmail: String(u.email || ""),
              schoolId: u.schoolId || null,
              billingResponsibility: "SCHOOL",
              legacyBilling: null,
              fallbackPlanName: String(u.schoolName || "School Administrator Account"),
            });
            pushEntry(sub, "synthesized");
          }
          continue;
        }
        if (!["parent", "student"].includes(r)) continue;
        if (r === "student" && (u.schoolId || u.parentId)) continue;
        const subId = r === "parent" ? `parent_${uDoc.id}` : `student_${uDoc.id}`;
        if (byId.has(subId)) continue;
        const sub = normalizeSubscriptionFromSource({
          id: subId,
          accountType: r === "parent" ? "PARENT" : "INDIVIDUAL_STUDENT",
          accountId: uDoc.id,
          accountName: String(u.fullName || u.name || u.email || "Account"),
          recipientEmail: String(u.email || ""),
          parentId: r === "parent" ? uDoc.id : null,
          studentId: r === "student" ? String(u.studentDocId || uDoc.id) : null,
          studentName: r === "student" ? String(u.fullName || u.name || "") : null,
          billingResponsibility: r === "parent" ? "PARENT" : "STUDENT",
          legacyBilling: u.billing || null,
          fallbackPlanName: r === "parent" ? "Family Plan" : "Student Plan",
        });
        pushEntry(sub, "synthesized");
      }

      for (const eDoc of enrollSnap.docs) {
        const subId = `prog_enr_${eDoc.id}`;
        if (byId.has(subId)) continue;
        const e = eDoc.data() || {};
        if (["REJECTED", "CANCELLED"].includes(String(e.enrollmentStatus || "").toUpperCase())) continue;
        const sub = normalizeSubscriptionFromSource({
          id: subId,
          accountType: "STUDENT_SELF_FUNDED_PROGRAMME",
          accountId: String(e.studentUid || eDoc.id),
          accountName: String(e.studentName || "Student"),
          recipientEmail: String(e.studentEmail || ""),
          studentId: String(e.studentDocId || e.studentUid || ""),
          studentName: String(e.studentName || ""),
          programmeEnrollmentId: eDoc.id,
          billingResponsibility: "STUDENT_SELF_FUNDED",
          legacyBilling: {
            baseAmount: Number(e.approvedFee || 0),
            amountPaid: Number(e.amountPaid || 0),
            remainingBalance: Number(e.remainingBalance ?? e.approvedFee ?? 0),
            status: e.paymentStatus || e.enrollmentStatus,
            nextDueDate: e.nextDueDate || e.paidThrough,
            paidThrough: e.paidThrough,
            durationWeeks: Number(e.durationWeeks || 8),
            planName: String(e.programTitle || "Programme"),
            allowDepositAccess: Boolean(e.allowDepositAccess),
            depositAmount: Number(e.depositAmount || 0),
          },
          fallbackPlanName: String(e.programTitle || "Programme"),
        });
        pushEntry(sub, "synthesized");
      }

      const subscriptions = Array.from(byId.values()).sort((a, b) => {
        const weight = (s: any) =>
          s.isLocked ? 0 : s.inGracePeriod ? 1 : s.isDueSoon ? 2 : s.liveStatus === "PARTIALLY_PAID" ? 3 : 4;
        return weight(a) - weight(b);
      });

      const summary = {
        total: subscriptions.length,
        active: subscriptions.filter((s) => s.liveStatus === "ACTIVE").length,
        dueSoon: subscriptions.filter((s) => s.isDueSoon).length,
        inGracePeriod: subscriptions.filter((s) => s.inGracePeriod).length,
        locked: subscriptions.filter((s) => s.isLocked).length,
        manuallyRestricted: subscriptions.filter((s) => s.isManuallyLocked).length,
        exempt: subscriptions.filter((s) => s.isExempt).length,
        partiallyPaid: subscriptions.filter((s) => s.liveStatus === "PARTIALLY_PAID").length,
        totalOverdueBalance: Number(
          subscriptions
            .filter((s) => s.isLocked || s.inGracePeriod || s.liveStatus === "PARTIALLY_PAID")
            .reduce((sum, s) => sum + Number(s.liveAmountDue || 0), 0)
            .toFixed(2)
        ),
      };

      const reminders = remindersSnap.docs
        .map((d: any) => ({ id: d.id, ...(d.data() || {}) }))
        .sort((a: any, b: any) => String(b.lastAttemptAt || b.sentAt || "").localeCompare(String(a.lastAttemptAt || a.sentAt || "")))
        .slice(0, 60);

      const auditLogs = auditSnap.docs
        .map((d: any) => ({ id: d.id, ...(d.data() || {}) }))
        .sort((a: any, b: any) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")))
        .slice(0, 80);

      const restrictionAuditLogs = (restrictionAuditSnap.docs || [])
        .map((d: any) => ({ id: d.id, ...(d.data() || {}) }))
        .sort((a: any, b: any) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")))
        .slice(0, 100);

      return response(200, {
        summary,
        subscriptions,
        reminders,
        auditLogs,
        restrictions: allRestrictions.slice(0, 200),
        restrictionAuditLogs,
        isSuperAdmin,
      });
    }

    if (action === "apply_subscription_override") {
      const subscriptionId = String(body.subscriptionId || "").trim();
      const reason = String(body.reason || "").trim();
      const active = body.active !== false;
      const startsAt = parseDateSafe(body.startsAt) || new Date();
      const expiresAt = parseDateSafe(body.expiresAt);

      if (!subscriptionId) return response(400, { error: "subscriptionId is required." });
      if (active && (!reason || !expiresAt || expiresAt.getTime() <= startsAt.getTime())) {
        return response(400, { error: "Temporary override requires a reason and a future expiry date." });
      }

      const actorName = String((adminUser as any)?.fullName || (adminUser as any)?.name || email);
      const nowIso = new Date().toISOString();
      const overridePayload = active
        ? {
            active: true,
            reason,
            grantedByUid: decoded.uid,
            grantedByName: actorName,
            grantedAt: nowIso,
            startsAt: startsAt.toISOString(),
            expiresAt: expiresAt!.toISOString(),
          }
        : null;

      await adminDb.collection("billingSubscriptions").doc(subscriptionId).set(
        {
          id: subscriptionId,
          ...(body.accountType ? { accountType: body.accountType } : {}),
          ...(body.accountId ? { accountId: body.accountId } : {}),
          ...(body.accountName ? { accountName: body.accountName } : {}),
          ...(body.billingResponsibility ? { billingResponsibility: body.billingResponsibility } : {}),
          override: overridePayload,
          updatedAt: nowIso,
        },
        { merge: true }
      );

      await adminDb.collection("adminAuditLogs").add({
        action: active ? "SUBSCRIPTION_OVERRIDE_GRANTED" : "SUBSCRIPTION_OVERRIDE_REVOKED",
        actorUid: decoded.uid,
        actorEmail: email,
        actorName,
        targetType: "SUBSCRIPTION",
        targetId: subscriptionId,
        reason: reason || "Revoked override",
        startsAt: active ? startsAt.toISOString() : null,
        expiresAt: active && expiresAt ? expiresAt.toISOString() : null,
        createdAt: nowIso,
      });

      return response(200, { updated: true, subscriptionId, override: overridePayload });
    }

    if (action === "set_subscription_exemption") {
      const subscriptionId = String(body.subscriptionId || "").trim();
      const exempt = Boolean(body.exempt);
      const reason = String(body.reason || "").trim();
      if (!subscriptionId) return response(400, { error: "subscriptionId is required." });
      if (exempt && !reason) return response(400, { error: "An exemption reason is required." });

      const actorName = String((adminUser as any)?.fullName || (adminUser as any)?.name || email);
      const nowIso = new Date().toISOString();
      const exemptionPayload = exempt
        ? {
            exempt: true,
            reason,
            grantedByUid: decoded.uid,
            grantedByName: actorName,
            grantedAt: nowIso,
          }
        : null;

      await adminDb.collection("billingSubscriptions").doc(subscriptionId).set(
        {
          id: subscriptionId,
          ...(body.accountType ? { accountType: body.accountType } : {}),
          ...(body.accountId ? { accountId: body.accountId } : {}),
          ...(body.accountName ? { accountName: body.accountName } : {}),
          ...(body.billingResponsibility ? { billingResponsibility: body.billingResponsibility } : {}),
          exemption: exemptionPayload,
          status: exempt ? "EXEMPT" : "ACTIVE",
          updatedAt: nowIso,
        },
        { merge: true }
      );

      await adminDb.collection("adminAuditLogs").add({
        action: exempt ? "SUBSCRIPTION_EXEMPTION_GRANTED" : "SUBSCRIPTION_EXEMPTION_REMOVED",
        actorUid: decoded.uid,
        actorEmail: email,
        actorName,
        targetType: "SUBSCRIPTION",
        targetId: subscriptionId,
        reason: reason || "Exemption removed",
        createdAt: nowIso,
      });

      return response(200, { updated: true, subscriptionId, exemption: exemptionPayload });
    }

    if (action === "update_subscription_status") {
      const subscriptionId = String(body.subscriptionId || "").trim();
      const nextStatus = String(body.status || "").trim().toUpperCase();
      const reason = String(body.reason || "").trim();
      if (!subscriptionId || !["ACTIVE", "SUSPENDED", "CANCELLED"].includes(nextStatus)) {
        return response(400, { error: "Valid subscriptionId and status (ACTIVE, SUSPENDED, CANCELLED) are required." });
      }
      const actorName = String((adminUser as any)?.fullName || (adminUser as any)?.name || email);
      const nowIso = new Date().toISOString();

      await adminDb.collection("billingSubscriptions").doc(subscriptionId).set(
        {
          id: subscriptionId,
          status: nextStatus,
          ...(body.nextDueAt ? { nextDueAt: new Date(String(body.nextDueAt)).toISOString() } : {}),
          updatedAt: nowIso,
        },
        { merge: true }
      );

      await adminDb.collection("adminAuditLogs").add({
        action: `SUBSCRIPTION_STATUS_${nextStatus}`,
        actorUid: decoded.uid,
        actorEmail: email,
        actorName,
        targetType: "SUBSCRIPTION",
        targetId: subscriptionId,
        reason: reason || `Status updated to ${nextStatus}`,
        createdAt: nowIso,
      });

      return response(200, { updated: true, subscriptionId, status: nextStatus });
    }

    // =========================================================================
    // MANUAL & BULK ADMINISTRATIVE ACCOUNT LOCKING, PREVIEW, LIFTING & AUDIT HISTORY
    // =========================================================================
    if (action === "preview_bulk_lock") {
      const targets = (Array.isArray(body.targets) ? body.targets : []) as BulkLockTargetInput[];
      const preview = await buildBulkLockPreview({
        targets,
        reasonCode: body.reasonCode,
        customReason: body.customReason,
        userFacingMessage: body.userFacingMessage,
        internalAdminNote: body.internalAdminNote,
        restrictionType: body.restrictionType,
        effectiveAt: body.effectiveAt,
        expiresAt: body.expiresAt,
        cascadesToLinkedLearners: body.cascadesToLinkedLearners !== false,
      });

      return response(200, { preview });
    }

    if (action === "apply_bulk_lock") {
      const targets = (Array.isArray(body.targets) ? body.targets : []) as BulkLockTargetInput[];
      if (targets.length === 0) {
        return response(400, { error: "Select at least one account or programme entitlement to restrict." });
      }
      if (body.confirmed !== true) {
        return response(400, { error: "Explicit confirmation is required before applying bulk restrictions." });
      }

      const actorName = String((adminUser as any)?.fullName || (adminUser as any)?.name || email);
      const bulkBatchId = `bulk_${Date.now()}_${randomUUID().slice(0, 8)}`;

      const succeeded: Array<{
        restrictionId: string;
        targetAccountId: string;
        targetAccountType: RestrictionTargetAccountType;
        accountName: string;
        linkedStudentCount: number;
      }> = [];
      const failed: Array<{
        targetKey: string;
        accountName: string;
        error: string;
      }> = [];

      // Deduplicate explicitly selected targets so unselected accounts are never touched
      const seenKeys = new Set<string>();
      for (const rawTarget of targets) {
        const key = `${String(rawTarget.accountType || "").toUpperCase()}:${String(rawTarget.accountId || rawTarget.subscriptionId || "")}:${String(rawTarget.programmeEnrollmentId || "")}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);

        const res = await applyManualRestrictionToTarget({
          target: rawTarget,
          reasonCode: body.reasonCode,
          customReason: body.customReason,
          userFacingMessage: body.userFacingMessage,
          internalAdminNote: body.internalAdminNote,
          restrictionType: body.restrictionType,
          effectiveAt: body.effectiveAt,
          expiresAt: body.expiresAt,
          cascadesToLinkedLearners: body.cascadesToLinkedLearners !== false,
          actorUid: decoded.uid,
          actorEmail: email,
          actorName,
          bulkBatchId,
        });

        if (res.ok) {
          succeeded.push({
            restrictionId: res.record.restrictionId,
            targetAccountId: res.record.targetAccountId,
            targetAccountType: res.record.targetAccountType,
            accountName: res.record.accountName || res.record.targetAccountId,
            linkedStudentCount: res.linkedStudentCount,
          });
        } else {
          const errRes = res as { ok: false; error: string; targetKey: string };
          failed.push({
            targetKey: errRes.targetKey,
            accountName: String(rawTarget.accountName || rawTarget.accountId || rawTarget.subscriptionId || "Account"),
            error: errRes.error,
          });
        }
      }

      // If every single item failed, return 400 with explicit failure list (never silently report success)
      if (succeeded.length === 0 && failed.length > 0) {
        return response(400, {
          error: failed[0].error || "Bulk restriction validation failed.",
          bulkBatchId,
          succeeded,
          failed,
          partialFailure: false,
        });
      }

      return response(200, {
        ok: failed.length === 0,
        partialFailure: failed.length > 0,
        bulkBatchId,
        appliedCount: succeeded.length,
        failedCount: failed.length,
        succeeded,
        failed,
      });
    }

    if (action === "manual_lock_account") {
      const rawAccountType = String(body.accountType || "SCHOOL").trim().toUpperCase();
      const validAccountTypes: RestrictionTargetAccountType[] = [
        "SCHOOL",
        "SCHOOL_ADMIN",
        "PARENT",
        "PARENT_CHILD",
        "INDIVIDUAL_STUDENT",
        "STUDENT_SELF_FUNDED_PROGRAMME",
      ];
      const accountType = (
        validAccountTypes.includes(rawAccountType as RestrictionTargetAccountType)
          ? rawAccountType
          : "SCHOOL"
      ) as RestrictionTargetAccountType;
      const accountId = String(
        body.accountId || body.schoolId || body.parentId || body.studentId || body.programmeEnrollmentId || ""
      ).trim();

      const actorName = String((adminUser as any)?.fullName || (adminUser as any)?.name || email);

      const res = await applyManualRestrictionToTarget({
        target: {
          subscriptionId: String(body.subscriptionId || "").trim() || null,
          accountType,
          accountId,
          accountName: String(body.accountName || "").trim() || null,
          schoolId: String(body.schoolId || "").trim() || null,
          parentId: String(body.parentId || "").trim() || null,
          studentId: String(body.studentId || "").trim() || null,
          programmeEnrollmentId: String(body.programmeEnrollmentId || "").trim() || null,
        },
        reasonCode: body.reasonCode,
        customReason: body.customReason,
        userFacingMessage: body.userFacingMessage,
        internalAdminNote: body.internalAdminNote,
        restrictionType: body.restrictionType,
        effectiveAt: body.effectiveAt,
        expiresAt: body.expiresAt,
        cascadesToLinkedLearners: body.cascadesToLinkedLearners !== false,
        actorUid: decoded.uid,
        actorEmail: email,
        actorName,
      });

      if (!res.ok) {
        return response(400, { error: (res as { ok: false; error: string }).error });
      }

      return response(200, {
        updated: true,
        restrictionId: res.record.restrictionId,
        subscriptionId: res.record.relatedSubscriptionId,
        accountType: res.record.targetAccountType,
        manuallyLocked: true,
        linkedStudentCount: res.linkedStudentCount,
        record: res.record,
      });
    }

    if (action === "manual_unlock_account" || action === "lift_restriction") {
      const rawAccountType = String(body.accountType || "SCHOOL").trim().toUpperCase();
      const validAccountTypes: RestrictionTargetAccountType[] = [
        "SCHOOL",
        "SCHOOL_ADMIN",
        "PARENT",
        "PARENT_CHILD",
        "INDIVIDUAL_STUDENT",
        "STUDENT_SELF_FUNDED_PROGRAMME",
      ];
      const accountType = (
        validAccountTypes.includes(rawAccountType as RestrictionTargetAccountType)
          ? rawAccountType
          : "SCHOOL"
      ) as RestrictionTargetAccountType;
      const accountId = String(
        body.accountId || body.schoolId || body.parentId || body.studentId || body.programmeEnrollmentId || ""
      ).trim();

      const rawMode = String(body.mode || (action === "lift_restriction" ? "LIFT_ONLY" : "AUTO")).trim().toUpperCase();
      const mode = rawMode === "OPEN" ? "OPEN" : rawMode === "AUTO" ? "AUTO" : "LIFT_ONLY";
      const actorName = String((adminUser as any)?.fullName || (adminUser as any)?.name || email);

      const res = await liftManualRestrictions({
        restrictionId: String(body.restrictionId || "").trim() || null,
        subscriptionId: String(body.subscriptionId || "").trim() || null,
        accountType,
        accountId: accountId || null,
        schoolId: String(body.schoolId || "").trim() || null,
        parentId: String(body.parentId || "").trim() || null,
        studentId: String(body.studentId || "").trim() || null,
        programmeEnrollmentId: String(body.programmeEnrollmentId || "").trim() || null,
        unlockReason: body.unlockReason ?? body.reason,
        mode,
        actorUid: decoded.uid,
        actorEmail: email,
        actorName,
      });

      if (!res.ok) {
        return response(400, { error: (res as { ok: false; error: string }).error });
      }

      return response(200, {
        updated: true,
        liftedIds: res.liftedIds,
        remainingActiveRestrictions: res.remainingActiveRestrictions,
        hasRemainingPaymentLock: res.hasRemainingPaymentLock,
        mode,
      });
    }

    if (action === "list_restriction_history") {
      const targetAccountId = String(body.targetAccountId || "").trim();
      const subscriptionId = String(body.subscriptionId || "").trim();

      let restrictionsQuery: any = adminDb.collection("accountRestrictions");
      if (targetAccountId) {
        restrictionsQuery = restrictionsQuery.where("targetAccountId", "==", targetAccountId);
      } else if (subscriptionId) {
        restrictionsQuery = restrictionsQuery.where("relatedSubscriptionId", "==", subscriptionId);
      }

      const [resSnap, logSnap] = await Promise.all([
        restrictionsQuery.limit(200).get().catch(() => ({ docs: [] } as any)),
        adminDb.collection("restrictionAuditLogs").limit(200).get().catch(() => ({ docs: [] } as any)),
      ]);

      const restrictions = (resSnap.docs || [])
        .map((d: any) => ({ restrictionId: d.id, ...(d.data() || {}) }))
        .sort((a: any, b: any) => String(b.appliedAt || "").localeCompare(String(a.appliedAt || "")));

      let auditLogs = (logSnap.docs || [])
        .map((d: any) => ({ id: d.id, ...(d.data() || {}) }))
        .sort((a: any, b: any) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));

      if (targetAccountId) {
        auditLogs = auditLogs.filter((l: any) => l.targetAccountId === targetAccountId || l.targetId === subscriptionId);
      } else if (subscriptionId) {
        auditLogs = auditLogs.filter((l: any) => l.targetId === subscriptionId || l.relatedSubscriptionId === subscriptionId);
      }

      return response(200, {
        restrictions,
        auditLogs: auditLogs.slice(0, 120),
      });
    }

    if (action === "update_programme_fee_agreement") {
      const parentId = String(body.parentId || "").trim();
      const childId = String(body.childId || "").trim();
      const programmeEnrollmentId = String(body.programmeEnrollmentId || "").trim();
      const programId = String(body.programId || "").trim();
      const programName = String(body.programName || "").trim();
      const effectiveScope = String(body.effectiveScope || "CURRENT_PERIOD").toUpperCase() === "NEXT_PERIOD"
        ? "NEXT_PERIOD"
        : "CURRENT_PERIOD";
      const useCatalogDefault = body.useCatalogDefault === true;
      const negotiatedNotes = String(body.notes || body.negotiatedNotes || "").trim().slice(0, 600);
      const billingCycle = body.cycle ? String(body.cycle).trim().toLowerCase() : undefined;
      const nextDueDateInput = body.nextDueDate ? String(body.nextDueDate).trim() : undefined;
      const clearNextDueDate = body.clearNextDueDate === true;
      const durationWeeksInput = body.durationWeeks !== undefined ? Number(body.durationWeeks) : undefined;
      const deliveryTypeInput = String(body.deliveryType || "").trim();
      const teachingModeInput = String(body.teachingMode || "").trim();
      const sessionFormatInput = String(body.sessionFormat || "").trim();
      const tutorIdInput = String(body.tutorId || "").trim();
      const tutorNameInput = String(body.tutorName || "").trim();

      if (!childId) {
        return response(400, { error: "childId is required to update a programme fee agreement." });
      }

      const rawNewFee = Number(body.newAgreedFee);
      if (!useCatalogDefault && (!Number.isFinite(rawNewFee) || rawNewFee < 0)) {
        return response(400, { error: "Enter a valid non-negative agreed tuition amount." });
      }

      const indRef = adminDb.collection("individualStudents").doc(childId);
      const stdRef = adminDb.collection("students").doc(childId);
      let resolvedEnrId = programmeEnrollmentId;
      const [indSnap, stdSnap, directEnrSnap, progSnap] = await Promise.all([
        indRef.get().catch(() => null),
        stdRef.get().catch(() => null),
        resolvedEnrId ? adminDb.collection("programme_enrollments").doc(resolvedEnrId).get().catch(() => null) : Promise.resolve(null),
        programId && programId !== "core_program" ? adminDb.collection("programs").doc(programId).get().catch(() => null) : Promise.resolve(null),
      ]);

      let matchedEnrSnap = directEnrSnap;
      if (!matchedEnrSnap?.exists) {
        const candidateSnaps = await Promise.all([
          adminDb.collection("programme_enrollments").where("studentId", "==", childId).limit(50).get().catch(() => ({ docs: [] as any[] })),
          adminDb.collection("programme_enrollments").where("studentDocId", "==", childId).limit(50).get().catch(() => ({ docs: [] as any[] })),
        ]);
        for (const snap of candidateSnaps) {
          for (const d of snap.docs || []) {
            const dData = d.data() || {};
            const dPid = String(dData.programId || "").trim();
            const dName = String(dData.programTitle || dData.programName || "").trim().toLowerCase();
            if (
              (programId && programId !== "core_program" && dPid === programId) ||
              (programName && dName === programName.toLowerCase())
            ) {
              resolvedEnrId = d.id;
              matchedEnrSnap = d;
              break;
            }
          }
          if (matchedEnrSnap?.exists) break;
        }
      }

      const mergedStuData = mergeNonEmptyStudentDocs(stdSnap?.exists ? stdSnap.data() : null, indSnap?.exists ? indSnap.data() : null);
      const enrExistingData = matchedEnrSnap?.exists ? matchedEnrSnap.data() || {} : null;
      const effectiveMode = String(
        deliveryTypeInput ||
          teachingModeInput ||
          enrExistingData?.deliveryType ||
          enrExistingData?.teachingMode ||
          mergedStuData?.deliveryType ||
          mergedStuData?.teachingMode ||
          ""
      ).trim();

      // Resolve standard catalog fee safely using the active delivery mode (never mutates catalog!)
      let standardCatalogFee = Math.max(0, Number(body.standardCatalogFee || 0));
      if (progSnap?.exists) {
        const resolvedCatFee = resolveCatalogProgramFee(progSnap.data(), effectiveMode);
        if (resolvedCatFee > 0 || standardCatalogFee === 0) {
          standardCatalogFee = resolvedCatFee;
        }
      }

      const nowIso = new Date().toISOString();
      const targetNewFee = useCatalogDefault ? Math.round(standardCatalogFee) : Math.round(rawNewFee);

      const historyEntry = {
        changedAt: nowIso,
        changedByUid: decoded.uid,
        changedByName: actorName,
        previousAgreedFee: 0,
        newAgreedFee: targetNewFee,
        standardCatalogFee,
        effectiveScope,
        useCatalogDefault,
        notes: negotiatedNotes || null,
      };

      const hasTutorPayoutRate = body.tutorPayoutRate !== undefined;
      const parsedTutorPayoutRate =
        hasTutorPayoutRate && body.tutorPayoutRate !== null && String(body.tutorPayoutRate).trim() !== ""
          ? Number(body.tutorPayoutRate)
          : null;
      if (parsedTutorPayoutRate !== null && (!Number.isFinite(parsedTutorPayoutRate) || parsedTutorPayoutRate < 0)) {
        return response(400, { error: "Enter a valid non-negative private tutor payout amount." });
      }

      const commonMetaPatch: Record<string, any> = {};
      if (deliveryTypeInput) commonMetaPatch.deliveryType = deliveryTypeInput;
      if (teachingModeInput) commonMetaPatch.teachingMode = teachingModeInput;
      if (sessionFormatInput) commonMetaPatch.sessionFormat = sessionFormatInput;
      if (tutorIdInput) {
        commonMetaPatch.tutorId = tutorIdInput;
        commonMetaPatch.assignedTutorId = tutorIdInput;
        commonMetaPatch.requiresTutorAssignment = false;
      }
      if (tutorNameInput && tutorNameInput.toLowerCase() !== "unassigned") {
        commonMetaPatch.tutorName = tutorNameInput;
        commonMetaPatch.assignedTutorName = tutorNameInput;
      }
      if (hasTutorPayoutRate) {
        commonMetaPatch.tutorPayoutRate = parsedTutorPayoutRate !== null ? Math.round(parsedTutorPayoutRate) : null;
      }
      if (billingCycle) {
        commonMetaPatch.cycle = billingCycle;
        commonMetaPatch.billingCycle = billingCycle;
      }
      if (clearNextDueDate) {
        commonMetaPatch.nextDueDate = FieldValue.delete();
        commonMetaPatch.dueDate = FieldValue.delete();
      } else if (nextDueDateInput) {
        commonMetaPatch.nextDueDate = nextDueDateInput;
      }
      if (durationWeeksInput && Number.isFinite(durationWeeksInput) && durationWeeksInput > 0) {
        commonMetaPatch.durationWeeks = Math.round(durationWeeksInput);
      }

      let computedResult: ReturnType<typeof computeFeeAgreementChange> | null = null;
      let targetDescription = programName || programId || "Programme";

      // 1. Exact programme_enrollments document targeting (primary canonical path)
      if (resolvedEnrId && matchedEnrSnap?.exists) {
        const enrRef = adminDb.collection("programme_enrollments").doc(resolvedEnrId);
        const enr = enrExistingData || {};
        targetDescription = String(enr.programTitle || enr.programName || targetDescription);
        const existingFee = resolveProgrammeContractFee(enr) || standardCatalogFee;
        const amountPaid = Math.max(0, Number(enr.amountPaid || 0));
        historyEntry.previousAgreedFee = existingFee;

        computedResult = computeFeeAgreementChange({
          existingAgreedFee: existingFee,
          newAgreedFee: targetNewFee,
          amountPaid,
          effectiveScope,
          standardCatalogFee,
        });

        const existingHistory = Array.isArray(enr.agreedFeeHistory) ? enr.agreedFeeHistory.slice(-24) : [];
        const updatePayload: Record<string, any> = {
          ...commonMetaPatch,
          agreedFeeEffectiveScope: effectiveScope,
          agreedFeeUpdatedAt: nowIso,
          agreedFeeUpdatedBy: decoded.uid,
          agreedFeeUpdatedByName: actorName,
          agreedFeeHistory: [...existingHistory, historyEntry],
          negotiatedNotes: negotiatedNotes || enr.negotiatedNotes || null,
          updatedAt: nowIso,
        };

        if (effectiveScope === "CURRENT_PERIOD") {
          const enrAlreadyCovered = isSubscriptionRecordCurrentlyCovered(enr, new Date());
          updatePayload.parentAgreedFee = useCatalogDefault ? FieldValue.delete() : targetNewFee;
          updatePayload.agreedFee = targetNewFee;
          updatePayload.approvedFee = targetNewFee;
          updatePayload.tuitionFee = targetNewFee;
          updatePayload.fee = targetNewFee;
          updatePayload.agreedFeeSetByAdmin = !useCatalogDefault;
          updatePayload.agreedFeeConfigured = !useCatalogDefault;
          updatePayload.agreedFeeZeroApproved = !useCatalogDefault && targetNewFee === 0;
          updatePayload.feeAgreementSource = useCatalogDefault ? "CATALOG_DEFAULT" : "ADMIN_CUSTOM";
          updatePayload.remainingBalance = enrAlreadyCovered ? 0 : computedResult.newRemainingBalance;
          if (enrAlreadyCovered) {
            updatePayload.paymentStatus = "PAID";
          } else if (amountPaid > 0 || targetNewFee === 0) {
            updatePayload.paymentStatus = computedResult.newPaymentStatus;
          }
          // Automatically recalculate cached Naira payoutRate for percentage-of-programme-fee tutor entries
          if (Array.isArray(enr.privateTutorAssignments) && enr.privateTutorAssignments.length > 0 && !hasTutorPayoutRate) {
            const hasPctEntry = enr.privateTutorAssignments.some(
              (item: any) => normalizeTutorPayoutBasis(item?.payoutBasis) === "PERCENTAGE_OF_PROGRAMME_FEE"
            );
            if (hasPctEntry) {
              const recalculated = normalizeEnrolmentTutorEntries(enr.privateTutorAssignments, null, targetNewFee);
              const combined = Math.round(recalculated.reduce((s, e) => s + (e.payoutRate || 0), 0) * 100) / 100;
              updatePayload.privateTutorAssignments = recalculated;
              updatePayload.tutorPayoutRate = combined;
              updatePayload.privateTutorPayoutRate = combined;
            }
          }
        } else {
          updatePayload.nextPeriodAgreedFee = targetNewFee;
          updatePayload.nextPeriodUseCatalogDefault = useCatalogDefault;
        }

        await enrRef.set(updatePayload, { merge: true });

        // Keep matching billingSubscriptions record synchronized for CURRENT_PERIOD without altering historical transactions
        const enrSubRef = adminDb.collection("billingSubscriptions").doc(`prog_enr_${resolvedEnrId}`);
        const enrSubSnap = await enrSubRef.get().catch(() => null);
        if (enrSubSnap?.exists && effectiveScope === "CURRENT_PERIOD") {
          await enrSubRef.set(
            {
              amount: targetNewFee,
              agreedFee: targetNewFee,
              parentAgreedFee: useCatalogDefault ? FieldValue.delete() : targetNewFee,
              agreedFeeSetByAdmin: !useCatalogDefault,
              agreedFeeZeroApproved: !useCatalogDefault && targetNewFee === 0,
              remainingBalance: computedResult.newRemainingBalance,
              ...(billingCycle ? { billingCycle } : {}),
              ...(clearNextDueDate
                ? { nextDueDate: FieldValue.delete(), nextDueAt: FieldValue.delete(), currentPeriodEndAt: FieldValue.delete() }
                : nextDueDateInput
                  ? { nextDueDate: nextDueDateInput, nextDueAt: nextDueDateInput, currentPeriodEndAt: nextDueDateInput }
                  : {}),
              updatedAt: nowIso,
            },
            { merge: true }
          );
        }
      }

      // 2. Also sync matching embedded enrolledPrograms / core student doc & child billingSubscriptions
      if (indSnap?.exists || stdSnap?.exists) {
        const stuData = mergedStuData;
        const enrolledList: any[] = Array.isArray(stuData.enrolledPrograms) ? [...stuData.enrolledPrograms] : [];
        const matchIdx = enrolledList.findIndex((ep: any) => {
          if (!ep || typeof ep !== "object") return false;
          if (programId && String(ep.programId || ep.id || "") === programId) return true;
          if (programName && String(ep.title || ep.programName || ep.name || "").trim().toLowerCase() === programName.toLowerCase()) {
            return true;
          }
          return false;
        });

        const hasMultipleEmbedded =
          enrolledList.filter((ep: any) => ep && typeof ep === "object").length > 1;
        const matchesPrimaryForRoot =
          Boolean(programId) &&
          [stuData.currentBillableProgramId, stuData.currentProgramId, stuData.programId]
            .map((v: any) => String(v || "").trim())
            .includes(programId);
        const rootSafeCommonPatch: Record<string, any> = { ...commonMetaPatch };
        if (hasMultipleEmbedded && !matchesPrimaryForRoot) {
          delete rootSafeCommonPatch.tutorId;
          delete rootSafeCommonPatch.assignedTutorId;
          delete rootSafeCommonPatch.tutorName;
          delete rootSafeCommonPatch.assignedTutorName;
          delete rootSafeCommonPatch.tutorPayoutRate;
          delete rootSafeCommonPatch.deliveryType;
          delete rootSafeCommonPatch.teachingMode;
        }
        const studentPatch: Record<string, any> = {
          ...rootSafeCommonPatch,
          updatedAt: nowIso,
        };
        if (tutorIdInput) {
          studentPatch.assignedTutorIds = FieldValue.arrayUnion(tutorIdInput);
        }

        if (matchIdx >= 0) {
          const ep = { ...enrolledList[matchIdx] };
          const existingFee = resolveProgrammeContractFee(ep) || standardCatalogFee;
          const amountPaid = Math.max(0, Number(ep.amountPaid || 0));
          if (!computedResult) {
            historyEntry.previousAgreedFee = existingFee;
            computedResult = computeFeeAgreementChange({
              existingAgreedFee: existingFee,
              newAgreedFee: targetNewFee,
              amountPaid,
              effectiveScope,
              standardCatalogFee,
            });
          }
          const epResult = computeFeeAgreementChange({
            existingAgreedFee: existingFee,
            newAgreedFee: targetNewFee,
            amountPaid,
            effectiveScope,
            standardCatalogFee,
          });
          const existingHistory = Array.isArray(ep.agreedFeeHistory) ? ep.agreedFeeHistory.slice(-24) : [];
          ep.agreedFeeEffectiveScope = effectiveScope;
          ep.agreedFeeUpdatedAt = nowIso;
          ep.agreedFeeUpdatedBy = decoded.uid;
          ep.agreedFeeUpdatedByName = actorName;
          ep.agreedFeeHistory = [...existingHistory, historyEntry];
          ep.negotiatedNotes = negotiatedNotes || ep.negotiatedNotes || null;
          if (deliveryTypeInput) ep.deliveryType = deliveryTypeInput;
          if (teachingModeInput) ep.teachingMode = teachingModeInput;
          if (tutorIdInput) {
            ep.tutorId = tutorIdInput;
            ep.assignedTutorId = tutorIdInput;
            ep.requiresTutorAssignment = false;
          }
          if (tutorNameInput && tutorNameInput.toLowerCase() !== "unassigned") {
            ep.tutorName = tutorNameInput;
            ep.assignedTutorName = tutorNameInput;
          }
          if (hasTutorPayoutRate) {
            ep.tutorPayoutRate = parsedTutorPayoutRate !== null ? Math.round(parsedTutorPayoutRate) : null;
          }
          if (billingCycle) ep.cycle = billingCycle;
          if (clearNextDueDate) {
            delete ep.nextDueDate;
          } else if (nextDueDateInput) {
            ep.nextDueDate = nextDueDateInput;
          }
          if (durationWeeksInput && Number.isFinite(durationWeeksInput) && durationWeeksInput > 0) {
            ep.durationWeeks = Math.round(durationWeeksInput);
          }
          if (effectiveScope === "CURRENT_PERIOD") {
            const epAlreadyCovered = isSubscriptionRecordCurrentlyCovered(ep, new Date());
            if (useCatalogDefault) {
              delete ep.parentAgreedFee;
            } else {
              ep.parentAgreedFee = targetNewFee;
            }
            ep.agreedFee = targetNewFee;
            ep.tuitionFee = targetNewFee;
            ep.fee = targetNewFee;
            ep.agreedFeeSetByAdmin = !useCatalogDefault;
            ep.agreedFeeConfigured = !useCatalogDefault;
            ep.agreedFeeZeroApproved = !useCatalogDefault && targetNewFee === 0;
            ep.feeAgreementSource = useCatalogDefault ? "CATALOG_DEFAULT" : "ADMIN_CUSTOM";
            ep.remainingBalance = epAlreadyCovered ? 0 : epResult.newRemainingBalance;
            if (epAlreadyCovered) {
              ep.paymentStatus = "PAID";
            } else if (amountPaid > 0 || targetNewFee === 0) {
              ep.paymentStatus = epResult.newPaymentStatus;
            }
            if (Array.isArray(ep.privateTutorAssignments) && ep.privateTutorAssignments.length > 0 && !hasTutorPayoutRate) {
              const hasPctEntry = ep.privateTutorAssignments.some(
                (item: any) => normalizeTutorPayoutBasis(item?.payoutBasis) === "PERCENTAGE_OF_PROGRAMME_FEE"
              );
              if (hasPctEntry) {
                const recalculated = normalizeEnrolmentTutorEntries(ep.privateTutorAssignments, null, targetNewFee);
                ep.privateTutorAssignments = recalculated;
                ep.tutorPayoutRate = Math.round(recalculated.reduce((s, e) => s + (e.payoutRate || 0), 0) * 100) / 100;
              }
            }
          } else {
            ep.nextPeriodAgreedFee = targetNewFee;
          }
          enrolledList[matchIdx] = ep;
          studentPatch.enrolledPrograms = enrolledList;
        }

        const matchesPrimaryStudentProg =
          Boolean(programId) &&
          [stuData.currentBillableProgramId, stuData.currentProgramId, stuData.programId]
            .map((v: any) => String(v || "").trim())
            .includes(programId);

        if (!resolvedEnrId || matchIdx < 0 || enrolledList.length <= 1 || matchesPrimaryStudentProg) {
          const existingFee = resolveProgrammeContractFee(stuData) || standardCatalogFee;
          const amountPaid = Math.max(0, Number(stuData.amountPaid || 0));
          if (!computedResult) {
            historyEntry.previousAgreedFee = existingFee;
            computedResult = computeFeeAgreementChange({
              existingAgreedFee: existingFee,
              newAgreedFee: targetNewFee,
              amountPaid,
              effectiveScope,
              standardCatalogFee,
            });
          }
          const coreResult = computeFeeAgreementChange({
            existingAgreedFee: existingFee,
            newAgreedFee: targetNewFee,
            amountPaid,
            effectiveScope,
            standardCatalogFee,
          });
          const existingHistory = Array.isArray(stuData.agreedFeeHistory) ? stuData.agreedFeeHistory.slice(-24) : [];
          studentPatch.agreedFeeEffectiveScope = effectiveScope;
          studentPatch.agreedFeeUpdatedAt = nowIso;
          studentPatch.agreedFeeUpdatedBy = decoded.uid;
          studentPatch.agreedFeeUpdatedByName = actorName;
          studentPatch.agreedFeeHistory = [...existingHistory, historyEntry];
          studentPatch.negotiatedNotes = negotiatedNotes || stuData.negotiatedNotes || null;
          if (effectiveScope === "CURRENT_PERIOD") {
            studentPatch.parentAgreedFee = useCatalogDefault ? FieldValue.delete() : targetNewFee;
            studentPatch.agreedFee = targetNewFee;
            studentPatch.approvedFee = targetNewFee;
            studentPatch.tuitionFee = targetNewFee;
            studentPatch.fee = targetNewFee;
            studentPatch.amount = targetNewFee;
            studentPatch.agreedFeeSetByAdmin = !useCatalogDefault;
            studentPatch.agreedFeeConfigured = !useCatalogDefault;
            studentPatch.agreedFeeZeroApproved = !useCatalogDefault && targetNewFee === 0;
            studentPatch.feeAgreementSource = useCatalogDefault ? "CATALOG_DEFAULT" : "ADMIN_CUSTOM";
            studentPatch.remainingBalance = coreResult.newRemainingBalance;
            if (amountPaid > 0 || targetNewFee === 0) {
              studentPatch.paymentStatus = coreResult.newPaymentStatus;
            }
          } else {
            studentPatch.nextPeriodAgreedFee = targetNewFee;
          }
        }

        if (indSnap?.exists) await indRef.set(studentPatch, { merge: true });
        if (stdSnap?.exists) await stdRef.set(studentPatch, { merge: true });

        // Also sync existing child-level billingSubscriptions doc if one already exists
        if (effectiveScope === "CURRENT_PERIOD") {
          const childSubIds = Array.from(
            new Set([
              ...(parentId ? [`parent_${parentId}_child_${childId}`] : []),
              `student_${childId}`,
            ])
          );
          const childSubSnaps = await Promise.all(
            childSubIds.map((sid) => adminDb.collection("billingSubscriptions").doc(sid).get().catch(() => null))
          );
          for (const cSubSnap of childSubSnaps) {
            if (!cSubSnap?.exists) continue;
            await cSubSnap.ref.set(
              {
                amount: targetNewFee,
                agreedFee: targetNewFee,
                parentAgreedFee: useCatalogDefault ? FieldValue.delete() : targetNewFee,
                agreedFeeSetByAdmin: !useCatalogDefault,
                agreedFeeZeroApproved: !useCatalogDefault && targetNewFee === 0,
                remainingBalance: computedResult ? computedResult.newRemainingBalance : targetNewFee,
                ...(billingCycle ? { billingCycle } : {}),
                ...(clearNextDueDate
                  ? { nextDueDate: FieldValue.delete(), nextDueAt: FieldValue.delete(), currentPeriodEndAt: FieldValue.delete() }
                  : nextDueDateInput
                    ? { nextDueDate: nextDueDateInput, nextDueAt: nextDueDateInput, currentPeriodEndAt: nextDueDateInput }
                    : {}),
                updatedAt: nowIso,
              },
              { merge: true }
            );
          }
        }
      } else if (!resolvedEnrId) {
        return response(404, { error: "Student record was not found." });
      }

      // Immutable audit log entry
      await adminDb.collection("adminAuditLogs").add({
        action: "PROGRAMME_FEE_AGREEMENT_UPDATED",
        targetAccountId: parentId || childId,
        targetId: resolvedEnrId || programId || childId,
        parentId: parentId || null,
        childId,
        actorUid: decoded.uid,
        actorName,
        actorEmail: decoded.email || null,
        summary: `Updated agreed fee for ${targetDescription} (${effectiveScope === "NEXT_PERIOD" ? "next billing period" : "current period"}) from ₦${historyEntry.previousAgreedFee.toLocaleString("en-NG")} to ₦${targetNewFee.toLocaleString("en-NG")}`,
        details: {
          parentId: parentId || null,
          childId,
          programmeEnrollmentId: resolvedEnrId || null,
          programId: programId || null,
          programName: targetDescription,
          previousAgreedFee: historyEntry.previousAgreedFee,
          newAgreedFee: targetNewFee,
          standardCatalogFee,
          effectiveScope,
          useCatalogDefault,
          newRemainingBalance: computedResult?.newRemainingBalance ?? 0,
          notes: negotiatedNotes || null,
        },
        createdAt: nowIso,
      });

      // Sync optional series progression & auto-advance flags onto student record when provided
      if (
        typeof body.autoAdvanceToNextStage === "boolean" ||
        Array.isArray(body.completedProgramIds) ||
        body.enrolledSeriesId ||
        body.currentBillableProgramId
      ) {
        const seriesPatch: Record<string, any> = { updatedAt: nowIso };
        if (typeof body.autoAdvanceToNextStage === "boolean") {
          seriesPatch.autoAdvanceToNextStage = body.autoAdvanceToNextStage;
        }
        if (Array.isArray(body.completedProgramIds)) {
          const cleanCompleted = Array.from(
            new Set(body.completedProgramIds.map((id: any) => String(id || "").trim()).filter(Boolean))
          );
          seriesPatch.completedProgramIds = cleanCompleted;
          seriesPatch.completedStageProgramIds = cleanCompleted;
        }
        if (body.enrolledSeriesId) {
          seriesPatch.enrolledSeriesId = String(body.enrolledSeriesId).trim();
        }
        if (body.enrolledSeriesTitle) {
          seriesPatch.enrolledSeriesTitle = String(body.enrolledSeriesTitle).trim();
        }
        if (body.currentBillableProgramId) {
          seriesPatch.currentBillableProgramId = String(body.currentBillableProgramId).trim();
          seriesPatch.currentStageProgramId = String(body.currentBillableProgramId).trim();
        }
        if (body.currentBillableProgramTitle) {
          seriesPatch.currentBillableProgramTitle = String(body.currentBillableProgramTitle).trim();
        }
        if (indSnap?.exists) await indRef.set(seriesPatch, { merge: true });
        if (stdSnap?.exists) await stdRef.set(seriesPatch, { merge: true });
      }

      return response(200, {
        ok: true,
        agreement: computedResult,
        historyEntry,
      });
    }

    // =========================================================================
    // PART 7: ADVANCE STUDENT TO NEXT SERIES STAGE (Marks Current Completed & Switches Billing)
    // =========================================================================
    if (action === "advance_student_series_stage") {
      const parentId = String(body.parentId || "").trim();
      const childId = String(body.childId || body.studentId || "").trim();
      const completedStageId = String(body.completedStageProgramId || body.currentProgramId || "").trim();
      const programmeEnrollmentId = String(body.programmeEnrollmentId || "").trim() || null;
      const customNextFee =
        body.nextFeeAmount !== undefined && body.nextFeeAmount !== null && String(body.nextFeeAmount).trim() !== ""
          ? Number(body.nextFeeAmount)
          : null;
      const nextDueDateInput = body.nextDueDate ? String(body.nextDueDate).trim() : null;

      if (!childId) {
        return response(400, { error: "Student ID is required to advance a series stage." });
      }
      if (customNextFee !== null && (!Number.isFinite(customNextFee) || customNextFee < 0)) {
        return response(400, { error: "Enter a valid non-negative next stage fee amount." });
      }

      const [indSnap, stdSnap, catalogSnap, progSnap, priorSnap] = await Promise.all([
        adminDb.collection("individualStudents").doc(childId).get().catch(() => null),
        adminDb.collection("students").doc(childId).get().catch(() => null),
        adminDb.collection("programs").limit(200).get().catch(() => ({ docs: [] as any[] })),
        adminDb.collection("courseProgress").where("studentId", "==", childId).limit(100).get().catch(() => ({ docs: [] as any[] })),
        adminDb.collection("priorLearningRecognitions").where("studentId", "==", childId).limit(100).get().catch(() => ({ docs: [] as any[] })),
      ]);

      const childData = indSnap?.exists
        ? indSnap.data() || {}
        : stdSnap?.exists
          ? stdSnap.data() || {}
          : null;
      if (!childData) {
        return response(404, { error: "Student record was not found." });
      }
      if (parentId && !doesStudentDocBelongToParentStrict(childData, parentId)) {
        return response(403, { error: "This student is not strictly linked to the selected parent account." });
      }

      const catalogMap = new Map<string, any>();
      for (const d of catalogSnap.docs || []) {
        catalogMap.set(d.id, { id: d.id, ...(d.data() || {}) });
      }

      const preRes = resolveStudentSeriesBillingState({
        student: childData,
        catalogPrograms: catalogMap,
        courseProgressRecords: (progSnap.docs || []).map((d: any) => ({ id: d.id, ...(d.data() || {}) })),
        priorLearningRecords: (priorSnap.docs || []).map((d: any) => ({ id: d.id, ...(d.data() || {}) })),
        teachingMode: String(childData.deliveryType || childData.teachingMode || ""),
      });

      const stageToCompleteId =
        completedStageId ||
        preRes.primaryBillableStage?.programId ||
        String(childData.currentBillableProgramId || childData.programId || "").trim();

      if (!stageToCompleteId) {
        return response(400, { error: "No active stage could be resolved for this student." });
      }

      const postRes = resolveStudentSeriesBillingState({
        student: childData,
        catalogPrograms: catalogMap,
        courseProgressRecords: (progSnap.docs || []).map((d: any) => ({ id: d.id, ...(d.data() || {}) })),
        priorLearningRecords: (priorSnap.docs || []).map((d: any) => ({ id: d.id, ...(d.data() || {}) })),
        extraCompletedIds: [stageToCompleteId],
        teachingMode: String(childData.deliveryType || childData.teachingMode || ""),
      });

      const pathway =
        postRes.pathwayByProgramId.get(stageToCompleteId) ||
        postRes.primarySeriesPathway;
      const nextStage = pathway?.currentStage || postRes.primaryBillableStage || null;
      const nowIso = new Date().toISOString();
      const updatedCompletedIds = Array.from(
        new Set([...postRes.allCompletedStageIds, stageToCompleteId])
      );

      const nextSeriesProgression = {
        ...(childData.seriesProgression && typeof childData.seriesProgression === "object"
          ? childData.seriesProgression
          : {}),
        ...(pathway
          ? {
              [pathway.seriesId]: {
                seriesProgramId: pathway.seriesId,
                currentStageProgramId: nextStage ? nextStage.programId : null,
                completedStageProgramIds: pathway.completedStages.map((s) => s.programId),
                updatedAt: nowIso,
              },
            }
          : {}),
      };

      const nextFee = nextStage
        ? customNextFee !== null
          ? Math.round(customNextFee)
          : Math.max(0, Number(nextStage.fee || 0))
        : 0;

      const studentPatch: Record<string, any> = {
        completedProgramIds: updatedCompletedIds,
        completedStageProgramIds: updatedCompletedIds,
        seriesProgression: nextSeriesProgression,
        autoAdvanceToNextStage: true,
        updatedAt: nowIso,
      };

      if (nextStage) {
        studentPatch.currentStageProgramId = nextStage.programId;
        studentPatch.currentBillableProgramId = nextStage.programId;
        studentPatch.currentBillableProgramTitle = nextStage.title;
        studentPatch.programId = nextStage.programId;
        studentPatch.programTitle = nextStage.title;
        studentPatch.agreedFee = nextFee;
        studentPatch.tuitionFee = nextFee;
        studentPatch.fee = nextFee;
        studentPatch.amountPaid = 0;
        studentPatch.remainingBalance = nextFee;
        studentPatch.paymentStatus = nextFee > 0 ? "UNPAID" : "PAID";
        if (nextDueDateInput) {
          studentPatch.nextDueDate = nextDueDateInput;
        }
        if (Array.isArray(childData.enrolledPrograms)) {
          let replaced = false;
          studentPatch.enrolledPrograms = childData.enrolledPrograms.map((ep: any) => {
            if (!ep || typeof ep !== "object") return ep;
            const eid = String(ep.programId || ep.id || "").trim();
            if (eid === stageToCompleteId || (pathway && eid === pathway.seriesId)) {
              replaced = true;
              return {
                ...ep,
                programId: nextStage.programId,
                id: nextStage.programId,
                title: nextStage.title,
                programName: nextStage.title,
                agreedFee: nextFee,
                tuitionFee: nextFee,
                fee: nextFee,
                amountPaid: 0,
                remainingBalance: nextFee,
                paymentStatus: nextFee > 0 ? "UNPAID" : "PAID",
                ...(nextDueDateInput ? { nextDueDate: nextDueDateInput } : {}),
              };
            }
            return ep;
          });
          if (!replaced && childData.enrolledPrograms.length > 0) {
            // Keep existing array intact if no matching stage entry was embedded
          }
        }
      } else {
        studentPatch.currentStageProgramId = null;
        studentPatch.currentBillableProgramId = null;
        studentPatch.remainingBalance = 0;
        studentPatch.paymentStatus = "PAID";
      }

      if (indSnap?.exists) await adminDb.collection("individualStudents").doc(childId).set(studentPatch, { merge: true });
      if (stdSnap?.exists) await adminDb.collection("students").doc(childId).set(studentPatch, { merge: true });

      if (programmeEnrollmentId) {
        const enrRef = adminDb.collection("programme_enrollments").doc(programmeEnrollmentId);
        const enrSnap = await enrRef.get().catch(() => null);
        if (enrSnap?.exists) {
          if (nextStage) {
            await enrRef.set(
              {
                programId: nextStage.programId,
                programTitle: nextStage.title,
                programName: nextStage.title,
                agreedFee: nextFee,
                tuitionFee: nextFee,
                fee: nextFee,
                amountPaid: 0,
                remainingBalance: nextFee,
                paymentStatus: nextFee > 0 ? "UNPAID" : "PAID",
                ...(nextDueDateInput ? { nextDueDate: nextDueDateInput } : {}),
                updatedAt: nowIso,
              },
              { merge: true }
            );
          } else {
            await enrRef.set(
              {
                enrollmentStatus: "COMPLETED",
                status: "COMPLETED",
                remainingBalance: 0,
                updatedAt: nowIso,
              },
              { merge: true }
            );
          }
        }
      }

      const completedStageTitle =
        catalogMap.get(stageToCompleteId)?.title ||
        catalogMap.get(stageToCompleteId)?.name ||
        stageToCompleteId;

      await adminDb.collection("adminAuditLogs").add({
        action: "ADVANCE_STUDENT_SERIES_STAGE",
        targetAccountId: parentId || childId,
        targetId: childId,
        parentId: parentId || null,
        childId,
        actorUid: decoded.uid,
        actorName,
        actorEmail: email,
        summary: nextStage
          ? `Marked "${completedStageTitle}" completed and switched billing to "${nextStage.title}" (₦${nextFee.toLocaleString("en-NG")})`
          : `Marked "${completedStageTitle}" completed — all stages in series are now finished`,
        details: {
          seriesId: pathway?.seriesId || null,
          seriesTitle: pathway?.seriesTitle || null,
          completedStageId: stageToCompleteId,
          completedStageTitle,
          nextStageId: nextStage?.programId || null,
          nextStageTitle: nextStage?.title || null,
          nextFee,
        },
        createdAt: nowIso,
      });

      return response(200, {
        ok: true,
        childId,
        completedStageId: stageToCompleteId,
        completedStageTitle,
        nextStage: nextStage
          ? {
              programId: nextStage.programId,
              title: nextStage.title,
              fee: nextFee,
            }
          : null,
        seriesCompleted: !nextStage,
      });
    }

    // =========================================================================
    // PROGRAMME-SPECIFIC TUTOR ASSIGNMENT & AUDITED REALLOCATION
    // =========================================================================
    if (action === "update_programme_tutor_assignment") {
      const studentId = String(body.studentId || body.childId || "").trim();
      const programmeEnrollmentId = String(body.programmeEnrollmentId || "").trim() || null;
      const programId = String(body.programId || "").trim() || null;
      const programTitle = String(body.programTitle || body.programName || "").trim() || null;
      const tutorId = body.tutorId !== undefined && body.tutorId !== null ? String(body.tutorId).trim() || null : null;
      const tutorName = body.tutorName !== undefined && body.tutorName !== null ? String(body.tutorName).trim() || null : null;
      const tutorEmail = body.tutorEmail !== undefined && body.tutorEmail !== null ? String(body.tutorEmail).trim() || null : null;
      const deliveryTypeRaw = String(body.deliveryType || body.teachingMode || "").trim().toUpperCase();
      const deliveryType: "PUBLIC_GROUP" | "PRIVATE_MENTORSHIP" | null | undefined =
        deliveryTypeRaw === "PRIVATE_MENTORSHIP" || deliveryTypeRaw.includes("PRIVATE") || deliveryTypeRaw.includes("1-ON-1")
          ? "PRIVATE_MENTORSHIP"
          : deliveryTypeRaw === "PUBLIC_GROUP" || deliveryTypeRaw.includes("GROUP") || deliveryTypeRaw.includes("PUBLIC")
            ? "PUBLIC_GROUP"
            : deliveryTypeRaw
              ? null
              : undefined;
      const hasRate = body.tutorPayoutRate !== undefined;
      const tutorPayoutRate =
        hasRate && body.tutorPayoutRate !== null && String(body.tutorPayoutRate).trim() !== ""
          ? Number(body.tutorPayoutRate)
          : hasRate
            ? null
            : undefined;
      const billingCycle = body.billingCycle !== undefined ? String(body.billingCycle || "").trim() || null : undefined;
      const assignmentStatusRaw = String(body.assignmentStatus || "").trim().toUpperCase();
      const assignmentStatus: "ACTIVE" | "INACTIVE" | "UNASSIGNED" | undefined =
        assignmentStatusRaw === "ACTIVE" || assignmentStatusRaw === "INACTIVE" || assignmentStatusRaw === "UNASSIGNED"
          ? (assignmentStatusRaw as "ACTIVE" | "INACTIVE" | "UNASSIGNED")
          : undefined;
      const notes = String(body.notes || body.reason || "").trim() || null;
      const actorName = String((adminUser as any)?.fullName || (adminUser as any)?.name || email || "Finance Administrator");

      const hasMultiAssignments = Array.isArray(body.tutorAssignments);
      const rawProgAgreedFee = body.programmeAgreedFee ?? body.agreedFee;
      const programmeAgreedFee =
        rawProgAgreedFee !== undefined && rawProgAgreedFee !== null && String(rawProgAgreedFee).trim() !== ""
          ? Number(rawProgAgreedFee)
          : undefined;
      let tutorAssignments:
        | Array<{
            tutorId: string;
            tutorName?: string | null;
            tutorEmail?: string | null;
            payoutRate?: number | null;
            payoutBasis?: "FIXED_AMOUNT" | "PERCENTAGE_OF_PROGRAMME_FEE";
            payoutPercentage?: number | null;
            roleLabel?: string | null;
          }>
        | undefined;

      if (hasMultiAssignments) {
        tutorAssignments = [];
        for (const rawItem of body.tutorAssignments) {
          if (!rawItem || typeof rawItem !== "object") continue;
          const itemTutorId = String((rawItem as any).tutorId || "").trim();
          if (!itemTutorId) continue;
          const itemBasis = normalizeTutorPayoutBasis((rawItem as any).payoutBasis ?? (rawItem as any).payoutType);
          const rawItemPct = (rawItem as any).payoutPercentage ?? (rawItem as any).percentage;
          const parsedItemPct =
            itemBasis === "PERCENTAGE_OF_PROGRAMME_FEE" &&
            rawItemPct !== undefined &&
            rawItemPct !== null &&
            String(rawItemPct).trim() !== ""
              ? Number(rawItemPct)
              : null;
          if (parsedItemPct !== null && (!Number.isFinite(parsedItemPct) || parsedItemPct < 0 || parsedItemPct > 100)) {
            return response(400, {
              error: "Each assigned tutor's percentage payout must be between 0% and 100%.",
            });
          }
          const rawItemRate = (rawItem as any).payoutRate ?? (rawItem as any).tutorPayoutRate;
          const parsedItemRate =
            rawItemRate !== undefined && rawItemRate !== null && String(rawItemRate).trim() !== ""
              ? Number(rawItemRate)
              : 0;
          if (!Number.isFinite(parsedItemRate) || parsedItemRate < 0) {
            return response(400, {
              error: "Each assigned tutor's payout rate must be a valid non-negative Naira amount.",
            });
          }
          tutorAssignments.push({
            tutorId: itemTutorId,
            tutorName: (rawItem as any).tutorName ? String((rawItem as any).tutorName).trim() : null,
            tutorEmail: (rawItem as any).tutorEmail ? String((rawItem as any).tutorEmail).trim() : null,
            payoutRate: parsedItemRate,
            payoutBasis: itemBasis,
            ...(parsedItemPct !== null ? { payoutPercentage: parsedItemPct } : {}),
            roleLabel: (rawItem as any).roleLabel ? String((rawItem as any).roleLabel).trim() : null,
          });
        }
      }

      if (!studentId && !programmeEnrollmentId) {
        return response(400, { error: "studentId or programmeEnrollmentId is required." });
      }
      if (tutorPayoutRate !== undefined && tutorPayoutRate !== null && (!Number.isFinite(tutorPayoutRate) || tutorPayoutRate < 0)) {
        return response(400, { error: "Private tutor payout rate must be a valid non-negative Naira amount." });
      }

      const result = await updateProgrammeEnrollmentTutorAssignment(adminDb, {
        studentId,
        programmeEnrollmentId,
        programId,
        programTitle,
        tutorId,
        tutorName,
        tutorEmail,
        tutorPayoutRate,
        ...(programmeAgreedFee !== undefined && Number.isFinite(programmeAgreedFee) && programmeAgreedFee >= 0
          ? { programmeAgreedFee }
          : {}),
        ...(hasMultiAssignments ? { tutorAssignments } : {}),
        billingCycle,
        assignmentStatus,
        deliveryType,
        actorUid: decoded.uid,
        actorName,
        actorEmail: email,
        notes,
      });

      return response(200, {
        updated: true,
        ...result,
      });
    }

    if (action === "reallocate_payment_tutor_earnings") {
      const paymentReference = String(body.paymentReference || body.reference || "").trim();
      const reason = String(body.reason || "").trim();
      const itemKey = body.itemKey ? String(body.itemKey).trim() : null;
      const programmeEnrollmentId = body.programmeEnrollmentId ? String(body.programmeEnrollmentId).trim() : null;
      const programId = body.programId ? String(body.programId).trim() : null;
      const programTitle = body.programTitle ? String(body.programTitle).trim() : null;
      const explicitDeliveryMode = body.explicitDeliveryMode || body.deliveryType || null;
      const actorName = String((adminUser as any)?.fullName || (adminUser as any)?.name || email || "Finance Administrator");

      if (!paymentReference) {
        return response(400, { error: "paymentReference is required." });
      }
      if (!reason) {
        return response(400, { error: "An administrative reason is required to reallocate payment tutor earnings." });
      }

      const result = await reallocatePaymentTutorEarnings(adminDb, {
        paymentReference,
        itemKey,
        programmeEnrollmentId,
        programId,
        programTitle,
        explicitDeliveryMode: explicitDeliveryMode ? String(explicitDeliveryMode) : null,
        actorUid: decoded.uid,
        actorName,
        reason,
      });

      return response(200, {
        reallocated: true,
        ...result,
      });
    }

    if (action === "align_active_billing_cycle") {
      if (!isSuperAdmin) {
        return response(403, { error: "Only a super administrator can align active billing cycles." });
      }
      const targetIso = normalizeRenewalAlignmentDate(body.nextDueDate || body.paidThrough);
      if (!targetIso) {
        return response(400, { error: "A valid renewal due date (YYYY-MM-DD) is required." });
      }
      const targetParentId = String(body.parentId || "").trim();
      const reason = String(
        body.reason || `Administrative billing cycle alignment — all active learners marked paid through ${targetIso.slice(0, 10)}`
      ).trim();
      const nowIso = new Date().toISOString();

      const [indSnap, stdSnap, enrSnap, subSnap, restSnap] = await Promise.all([
        adminDb.collection("individualStudents").limit(1000).get().catch(() => ({ docs: [] as any[] })),
        adminDb.collection("students").limit(1000).get().catch(() => ({ docs: [] as any[] })),
        adminDb.collection("programme_enrollments").limit(1000).get().catch(() => ({ docs: [] as any[] })),
        adminDb.collection("billingSubscriptions").limit(1000).get().catch(() => ({ docs: [] as any[] })),
        adminDb.collection("accountRestrictions").where("status", "==", "ACTIVE").limit(500).get().catch(() => ({ docs: [] as any[] })),
      ]);

      const matchesParentScope = (raw: any): boolean => {
        if (!targetParentId) return true;
        const refs = [raw?.parentId, raw?.parentUid, raw?.parentUserId, raw?.guardianId, raw?.linkedParentUid]
          .map((v) => String(v || "").trim())
          .filter(Boolean);
        return refs.includes(targetParentId);
      };

      const commitOps: Array<() => Promise<unknown>> = [];
      const touchedStudentIds = new Set<string>();
      const touchedParentIds = new Set<string>(targetParentId ? [targetParentId] : []);
      let updatedStudents = 0;
      let updatedEnrollments = 0;
      let updatedSubscriptions = 0;
      let liftedRestrictions = 0;
      let skippedGhostStubs = 0;

      const processStudentCollection = (colName: "individualStudents" | "students", docs: any[]) => {
        for (const d of docs) {
          const raw = d.data() || {};
          if (!matchesParentScope(raw)) continue;
          const result = buildStudentRenewalAlignmentPatch(raw, targetIso, decoded.uid, nowIso);
          if (result.skip || !("patch" in result)) {
            if (result.skip && result.reason === "ghost_or_nameless") skippedGhostStubs += 1;
            continue;
          }
          updatedStudents += 1;
          touchedStudentIds.add(d.id);
          if (raw.firebaseUid) touchedStudentIds.add(String(raw.firebaseUid).trim());
          if (raw.studentDocId) touchedStudentIds.add(String(raw.studentDocId).trim());
          const pId = String(raw.parentId || raw.parentUid || raw.parentUserId || raw.guardianId || "").trim();
          if (pId) touchedParentIds.add(pId);
          const patch = result.patch;
          commitOps.push(() => adminDb.collection(colName).doc(d.id).set(patch, { merge: true }));
        }
      };

      processStudentCollection("individualStudents", indSnap.docs || []);
      processStudentCollection("students", stdSnap.docs || []);

      for (const d of enrSnap.docs || []) {
        const raw = d.data() || {};
        if (!shouldAlignProgrammeEnrollmentRecord(raw)) continue;
        if (targetParentId) {
          const sid = String(raw.studentDocId || raw.studentId || raw.studentUid || "").trim();
          if (!matchesParentScope(raw) && !touchedStudentIds.has(sid)) continue;
        }
        updatedEnrollments += 1;
        const pId = String(raw.parentId || raw.parentUid || "").trim();
        if (pId) touchedParentIds.add(pId);
        commitOps.push(() =>
          adminDb.collection("programme_enrollments").doc(d.id).set(
            {
              paymentStatus: "PAID",
              status: "ACTIVE",
              remainingBalance: 0,
              paidThrough: targetIso,
              nextDueDate: targetIso,
              billingCycleAlignedAt: nowIso,
              billingCycleAlignedBy: decoded.uid,
              updatedAt: nowIso,
            },
            { merge: true }
          )
        );
      }

      for (const d of subSnap.docs || []) {
        const raw = d.data() || {};
        if (!shouldAlignBillingSubscriptionRecord(raw)) continue;
        if (targetParentId) {
          const sid = String(raw.studentId || raw.accountId || "").trim();
          if (!matchesParentScope(raw) && !touchedStudentIds.has(sid) && String(raw.accountId || "").trim() !== targetParentId) {
            continue;
          }
        }
        updatedSubscriptions += 1;
        commitOps.push(() =>
          adminDb.collection("billingSubscriptions").doc(d.id).set(
            {
              status: "ACTIVE",
              remainingBalance: 0,
              currentPeriodEndAt: targetIso,
              nextDueAt: targetIso,
              nextDueDate: targetIso,
              billingCycleAlignedAt: nowIso,
              billingCycleAlignedBy: decoded.uid,
              updatedAt: nowIso,
            },
            { merge: true }
          )
        );
      }

      for (const d of restSnap.docs || []) {
        const raw = d.data() as AccountRestrictionRecord;
        if (!isPaymentRestrictionRecord(raw)) continue;
        if (targetParentId) {
          const tId = String(raw.targetAccountId || "").trim();
          if (tId !== targetParentId && !touchedStudentIds.has(tId)) continue;
        }
        liftedRestrictions += 1;
        commitOps.push(() =>
          adminDb.collection("accountRestrictions").doc(d.id).set(
            {
              status: "LIFTED",
              liftedAt: nowIso,
              liftedByUid: decoded.uid,
              liftedByName: actorName,
              unlockReason: reason,
              updatedAt: nowIso,
            },
            { merge: true }
          )
        );
      }

      for (const pUid of touchedParentIds) {
        commitOps.push(async () => {
          const uRef = adminDb.collection("users").doc(pUid);
          const uSnap = await uRef.get().catch(() => null);
          if (!uSnap || !uSnap.exists) return;
          await uRef.set(
            {
              billing: {
                status: "CLEAR",
                remainingBalance: 0,
                paidThrough: targetIso,
                nextDueDate: targetIso,
                updatedAt: nowIso,
              },
            },
            { merge: true }
          );
        });
      }

      // Execute updates in bounded concurrent batches
      for (let i = 0; i < commitOps.length; i += 25) {
        await Promise.all(commitOps.slice(i, i + 25).map((fn) => fn()));
      }

      await adminDb.collection("adminAuditLogs").add({
        action: "ALIGN_ACTIVE_BILLING_CYCLE",
        actorUid: decoded.uid,
        actorEmail: email,
        actorName,
        targetParentId: targetParentId || null,
        nextDueDate: targetIso,
        reason,
        updatedStudents,
        updatedEnrollments,
        updatedSubscriptions,
        liftedRestrictions,
        skippedGhostStubs,
        createdAt: nowIso,
      }).catch(() => undefined);

      return response(200, {
        aligned: true,
        nextDueDate: targetIso,
        updatedStudents,
        updatedEnrollments,
        updatedSubscriptions,
        liftedRestrictions,
        skippedGhostStubs,
      });
    }

    return response(400, { error: "Unsupported billing administrator action." });
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    if (code === "DUPLICATE_PAYMENT_REFERENCE") {
      return response(409, { error: "A transaction with this reference already exists. Existing transactions cannot be overwritten." });
    }
    if (code === "PAYMENT_NOT_FOUND") {
      return response(404, { error: "Payment record was not found." });
    }
    if (code === "SCHOOL_NOT_FOUND") {
      return response(404, { error: "Partner school record was not found." });
    }
    if (code === "STUDENT_NOT_FOUND") {
      return response(404, { error: "Student record was not found." });
    }
    if (code === "PROGRAMME_ENROLLMENT_NOT_FOUND") {
      return response(404, { error: "Programme enrolment record was not found." });
    }
    if (code === "SCHOOL_PROGRAMME_NOT_FOUND") {
      return response(404, { error: "Selected school programme was not found." });
    }
    if (code === "CANNOT_RECORD_PAYMENT_FOR_FREE_PROGRAMME" || code === "CANNOT_RECORD_PAYMENT_FOR_COMPLIMENTARY_PROGRAMME" || code === "COMPLIMENTARY_OR_FREE_PROGRAMME_NO_PAYMENT") {
      return response(400, { error: "Payments cannot be recorded against permanently free or actively complimentary programmes." });
    }
    if (code === "SCHOOL_FUNDED_PROGRAMME_USE_SCHOOL_BILLING") {
      return response(400, { error: "School-sponsored programmes are billed to the affiliated school and cannot be recorded under a parent or personal student payment." });
    }
    if (code === "CHILD_NOT_LINKED_TO_PARENT") {
      return response(403, { error: "One or more selected children are not verified as linked to this parent account." });
    }
    if (code === "MANUAL_PAYMENT_EXCEEDS_BALANCE") {
      return response(400, { error: "Manual payment amount exceeds the remaining balance due for this programme." });
    }
    if (code === "REVERSAL_REASON_REQUIRED") {
      return response(400, { error: "An administrative explanation is required to reverse a manual payment." });
    }
    if (code === "CANNOT_REVERSE_PAYSTACK_PAYMENT") {
      return response(400, { error: "Paystack payments cannot be reversed with the manual-payment reversal tool. Use the Paystack refund process." });
    }
    if (code === "PAYMENT_ALREADY_REVERSED") {
      return response(409, { error: "This manual payment has already been reversed." });
    }
    if (code === "PREVIOUS_TUTOR_INSUFFICIENT_BALANCE_FOR_REASSIGNMENT") {
      return response(409, { error: "Cannot reassign tutor wallet allocation because the previous tutor has already withdrawn those funds." });
    }
    console.error("Billing administrator action failed:", error);
    const errText = `${code} ${String((error as any)?.code || "")}`.toLowerCase();
    const isAdminInfrastructureFailure =
      errText.includes("firebase admin sdk is not initialized") ||
      errText.includes("could not load the default credentials") ||
      errText.includes("invalid_grant") ||
      errText.includes("decoder routines") ||
      errText.includes("app/no-app") ||
      errText.includes("auth/invalid-credential") ||
      errText.includes("unavailable") ||
      errText.includes("deadline_exceeded");
    if (isAdminInfrastructureFailure) {
      return response(200, { fallback: true, reason: "ADMIN_BACKEND_UNAVAILABLE" });
    }
    return response(500, { error: "Unable to complete this billing administration request." });
  }
};


