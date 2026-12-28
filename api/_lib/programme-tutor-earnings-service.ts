/**
 * Programme-Based Tutor Assignment & Earnings Distribution — Server Service
 *
 * Orchestrates idempotent, atomic Firestore transactions for:
 *  - Resolving a programme's configured tutor assignments & percentages
 *  - Automatically allocating earnings to `programmeTutorEarnings` and crediting `staffWallets`
 *    when a student/parent programme payment is confirmed (online Paystack or manual admin)
 *  - Safely reversing linked programme earnings and adjusting `staffWallets` on refunds/reversals
 *
 * Guarantees:
 *  - School-based payments (`payerRole === "school"`) are never processed through student-enrolment splits
 *  - Deterministic doc IDs prevent duplicate payouts across webhook retries & portal verification
 *  - Immutable snapshots preserve the percentage & amount at confirmation time
 */

import { FieldValue } from "firebase-admin/firestore";
import {
  buildProgrammeTutorEarningRecords,
  computeProgrammeTutorReversalDelta,
  normalizeProgrammeTutorAssignments,
  validateProgrammeTutorAssignments,
  type ProgrammeTutorAssignment,
  type ProgrammeTutorEarningRecord,
} from "./programme-tutor-earnings-core";

export interface ResolvedProgrammeTutorConfig {
  programId: string;
  programTitle: string;
  assignments: ProgrammeTutorAssignment[];
}

export interface AllocateProgrammeTutorEarningsInput {
  paymentReference: string;
  itemKey?: string | null;
  programmeEnrollmentId?: string | null;
  programId?: string | null;
  programTitle?: string | null;
  studentId?: string | null;
  studentName?: string | null;
  payerId?: string | null;
  payerRole?: string | null;
  paidAmount: number;
  currency?: string;
  paymentSource: string;
  paidAt?: string;
  preResolvedConfig?: ResolvedProgrammeTutorConfig | null;
}

export interface AllocateProgrammeTutorEarningsResult {
  allocated: boolean;
  skippedReason?: string;
  programId?: string;
  programTitle?: string;
  createdCount: number;
  alreadyExistedCount: number;
  totalAllocatedAmount: number;
  records: ProgrammeTutorEarningRecord[];
}

export interface ReverseProgrammeTutorEarningsInput {
  paymentReference: string;
  reason?: string;
  actorUid?: string | null;
  actorName?: string | null;
  source?: string;
}

export interface ReverseProgrammeTutorEarningsResult {
  reversedCount: number;
  alreadyReversedCount: number;
  totalReversedAmount: number;
  totalWalletDeducted: number;
  totalClawbackDeficit: number;
  requiresFinancialReview: boolean;
}

function normalizeLookupTitle(value: string): string {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Looks up a programme document by ID (or fallback normalized title/slug match) and returns
 * its validated tutorAssignments if any are configured.
 */
export async function resolveProgramWithTutorAssignments(
  db: FirebaseFirestore.Firestore,
  params: {
    programId?: string | null;
    programTitle?: string | null;
  }
): Promise<ResolvedProgrammeTutorConfig | null> {
  const cleanId = String(params.programId || "").trim();
  const cleanTitle = String(params.programTitle || "").trim();

  let matchedDoc: { id: string; data: Record<string, any> } | null = null;

  if (cleanId) {
    const directSnap = await db.collection("programs").doc(cleanId).get();
    if (directSnap.exists) {
      matchedDoc = { id: directSnap.id, data: directSnap.data() || {} };
    }
  }

  if (!matchedDoc && (cleanId || cleanTitle)) {
    const targetNorm = normalizeLookupTitle(cleanTitle || cleanId);
    const idNorm = normalizeLookupTitle(cleanId);
    if (targetNorm || idNorm) {
      const snap = await db.collection("programs").limit(400).get();
      for (const docSnap of snap.docs) {
        const d = docSnap.data() || {};
        const docTitleNorm = normalizeLookupTitle(String(d.title || d.name || ""));
        const docSlugNorm = normalizeLookupTitle(String(d.slug || ""));
        const docIdNorm = normalizeLookupTitle(docSnap.id);

        if (
          (targetNorm &&
            (docTitleNorm === targetNorm ||
              docSlugNorm === targetNorm ||
              docIdNorm === targetNorm)) ||
          (idNorm && (docSlugNorm === idNorm || docIdNorm === idNorm))
        ) {
          matchedDoc = { id: docSnap.id, data: d };
          break;
        }
      }
    }
  }

  if (!matchedDoc) return null;

  // Prefer the dedicated private staff collection; fall back to legacy field during transition
  const privateStaffSnap = await db
    .collection("programInternalStaff")
    .doc(matchedDoc.id)
    .get()
    .catch(() => null);
  const privateStaffData = privateStaffSnap?.exists ? privateStaffSnap.data() || {} : null;

  const rawAssignments = normalizeProgrammeTutorAssignments(
    privateStaffData?.tutorAssignments ?? matchedDoc.data.tutorAssignments
  );
  if (rawAssignments.length === 0) return null;

  const validation = validateProgrammeTutorAssignments(rawAssignments);
  if (!validation.valid || validation.normalized.length === 0) {
    console.warn(
      `[programme-tutor-earnings] Ignoring invalid tutorAssignments on program ${matchedDoc.id}:`,
      validation.errors.join(" ")
    );
    return null;
  }

  return {
    programId: matchedDoc.id,
    programTitle: String(
      matchedDoc.data.title || matchedDoc.data.name || cleanTitle || "Programme"
    ).trim(),
    assignments: validation.normalized,
  };
}

/**
 * Convenience helper to check whether a programme has configured percentage-split tutors.
 */
export async function programHasConfiguredTutorAssignments(
  db: FirebaseFirestore.Firestore,
  params: { programId?: string | null; programTitle?: string | null }
): Promise<ResolvedProgrammeTutorConfig | null> {
  return resolveProgramWithTutorAssignments(db, params);
}

/**
 * Automatically allocates programme-based tutor earnings for a confirmed student/parent payment.
 * Fully idempotent and atomic: each tutor earning uses a deterministic document ID and is checked
 * inside the Firestore transaction before crediting `staffWallets/{tutorId}`.
 */
export async function allocateProgrammeTutorEarningsForPayment(
  db: FirebaseFirestore.Firestore,
  input: AllocateProgrammeTutorEarningsInput
): Promise<AllocateProgrammeTutorEarningsResult> {
  const payerRoleLower = String(input.payerRole || "student").trim().toLowerCase();

  // Safeguard: School-based institutional payments use separate school compensation logic
  if (payerRoleLower === "school") {
    return {
      allocated: false,
      skippedReason: "SCHOOL_PAYMENT_EXCLUDED",
      createdCount: 0,
      alreadyExistedCount: 0,
      totalAllocatedAmount: 0,
      records: [],
    };
  }

  const paidAmount = Number(input.paidAmount || 0);
  const paymentReference = String(input.paymentReference || "").trim();
  if (!paymentReference || !Number.isFinite(paidAmount) || paidAmount <= 0) {
    return {
      allocated: false,
      skippedReason: "INVALID_PAYMENT_AMOUNT_OR_REFERENCE",
      createdCount: 0,
      alreadyExistedCount: 0,
      totalAllocatedAmount: 0,
      records: [],
    };
  }

  const resolvedConfig =
    input.preResolvedConfig !== undefined
      ? input.preResolvedConfig
      : await resolveProgramWithTutorAssignments(db, {
          programId: input.programId,
          programTitle: input.programTitle,
        });

  if (!resolvedConfig || resolvedConfig.assignments.length === 0) {
    return {
      allocated: false,
      skippedReason: "NO_PROGRAMME_TUTOR_ASSIGNMENTS",
      createdCount: 0,
      alreadyExistedCount: 0,
      totalAllocatedAmount: 0,
      records: [],
    };
  }

  const nowIso = new Date().toISOString();
  const { records } = buildProgrammeTutorEarningRecords({
    paymentReference,
    itemKey: input.itemKey || null,
    programmeEnrollmentId: input.programmeEnrollmentId || null,
    programId: resolvedConfig.programId,
    programTitle: resolvedConfig.programTitle,
    studentId: input.studentId || null,
    studentName: String(input.studentName || "Student").trim(),
    payerId: input.payerId || null,
    payerRole: payerRoleLower,
    paidAmount,
    currency: input.currency || "NGN",
    paymentSource: input.paymentSource,
    assignments: resolvedConfig.assignments,
    paidAt: input.paidAt || nowIso,
    nowIso,
    initialStatus: "APPROVED",
  });

  if (records.length === 0) {
    return {
      allocated: false,
      skippedReason: "ZERO_COMPUTED_EARNINGS",
      programId: resolvedConfig.programId,
      programTitle: resolvedConfig.programTitle,
      createdCount: 0,
      alreadyExistedCount: 0,
      totalAllocatedAmount: 0,
      records: [],
    };
  }

  let createdCount = 0;
  let alreadyExistedCount = 0;
  let totalAllocatedAmount = 0;
  const newlyCreatedRecords: ProgrammeTutorEarningRecord[] = [];

  await db.runTransaction(async (tx) => {
    // 1. ALL READS FIRST: check earning docs, tutor wallets, and payment doc
    const earningRefs = records.map((rec) =>
      db.collection("programmeTutorEarnings").doc(rec.id)
    );
    const walletRefs = records.map((rec) =>
      db.collection("staffWallets").doc(rec.tutorId)
    );
    const paymentRef = db.collection("payments").doc(paymentReference);

    const [earningSnaps, walletSnaps, paymentSnap] = await Promise.all([
      Promise.all(earningRefs.map((ref) => tx.get(ref))),
      Promise.all(walletRefs.map((ref) => tx.get(ref))),
      tx.get(paymentRef),
    ]);

    // 2. WRITES: only create records & credit wallets that do not already exist
    const createdIds: string[] = [];

    for (let i = 0; i < records.length; i++) {
      const rec = records[i];
      const earningSnap = earningSnaps[i];
      if (earningSnap.exists) {
        alreadyExistedCount += 1;
        continue;
      }

      const walletSnap = walletSnaps[i];
      const existingWallet = walletSnap.exists ? walletSnap.data() || {} : {};
      const nextAvailable =
        Math.round(
          (Number(existingWallet.availableBalance || 0) + rec.earningAmount) * 100
        ) / 100;
      const nextLifetime =
        Math.round(
          (Number(existingWallet.lifetimeEarned || 0) + rec.earningAmount) * 100
        ) / 100;
      const nextProgrammeTotal =
        Math.round(
          (Number(existingWallet.programmeEarnedTotal || 0) + rec.earningAmount) * 100
        ) / 100;

      tx.set(earningRefs[i], {
        ...rec,
        createdAtServer: FieldValue.serverTimestamp(),
        updatedAtServer: FieldValue.serverTimestamp(),
      });

      tx.set(
        walletRefs[i],
        {
          staffId: rec.tutorId,
          staffName: existingWallet.staffName || rec.tutorName,
          availableBalance: nextAvailable,
          lifetimeEarned: nextLifetime,
          programmeEarnedTotal: nextProgrammeTotal,
          reservedBalance: Number(existingWallet.reservedBalance || 0),
          currency: rec.currency,
          updatedAt: nowIso,
        },
        { merge: true }
      );

      createdCount += 1;
      totalAllocatedAmount =
        Math.round((totalAllocatedAmount + rec.earningAmount) * 100) / 100;
      createdIds.push(rec.id);
      newlyCreatedRecords.push(rec);
    }

    if (createdIds.length > 0 && paymentSnap.exists) {
      const existingPayment = paymentSnap.data() || {};
      const priorIds = Array.isArray(existingPayment.programmeTutorEarningIds)
        ? existingPayment.programmeTutorEarningIds.map(String)
        : [];
      const mergedIds = Array.from(new Set([...priorIds, ...createdIds]));
      const priorTotal = Number(existingPayment.programmeTutorAllocatedTotal || 0);

      tx.set(
        paymentRef,
        {
          earningSource: "PROGRAMME_ENROLMENT",
          programmeTutorEarningsAllocated: true,
          programmeTutorEarningIds: mergedIds,
          programmeTutorAllocatedTotal:
            Math.round((priorTotal + totalAllocatedAmount) * 100) / 100,
          programmeTutorAssignmentsSnapshot: resolvedConfig.assignments,
          updatedAt: nowIso,
        },
        { merge: true }
      );
    }
  });

  // Best-effort portal notification for each newly credited tutor
  if (newlyCreatedRecords.length > 0) {
    await Promise.all(
      newlyCreatedRecords.map((rec) =>
        db
          .collection("notifications")
          .add({
            recipientId: rec.tutorId,
            recipientRole: "staff",
            type: "WALLET_CREDIT",
            title: "Programme Enrolment Earning Credited",
            message: `You earned ₦${rec.earningAmount.toLocaleString("en-NG")} (${rec.percentage}% share) from ${rec.studentName}'s confirmed enrolment in ${rec.programTitle}.`,
            reference: rec.paymentReference,
            programId: rec.programId,
            earningId: rec.id,
            read: false,
            createdAt: FieldValue.serverTimestamp(),
          })
          .catch((err) => {
            console.warn(
              `[programme-tutor-earnings] Non-blocking notification error for ${rec.tutorId}:`,
              err?.message || err
            );
          })
      )
    );
  }

  return {
    allocated: createdCount > 0 || alreadyExistedCount > 0,
    programId: resolvedConfig.programId,
    programTitle: resolvedConfig.programTitle,
    createdCount,
    alreadyExistedCount,
    totalAllocatedAmount,
    records: newlyCreatedRecords,
  };
}

/**
 * Safely reverses all non-reversed programme tutor earnings associated with a payment reference.
 * Idempotent & atomic: marks earning docs `REVERSED`, deducts un-withdrawn funds from
 * `staffWallets/{tutorId}`, flags any `clawbackDeficit` for financial review, and logs to `treasuryLogs`.
 */
export async function reverseProgrammeTutorEarningsForPayment(
  db: FirebaseFirestore.Firestore,
  input: ReverseProgrammeTutorEarningsInput
): Promise<ReverseProgrammeTutorEarningsResult> {
  const paymentReference = String(input.paymentReference || "").trim();
  if (!paymentReference) {
    return {
      reversedCount: 0,
      alreadyReversedCount: 0,
      totalReversedAmount: 0,
      totalWalletDeducted: 0,
      totalClawbackDeficit: 0,
      requiresFinancialReview: false,
    };
  }

  const earningsSnap = await db
    .collection("programmeTutorEarnings")
    .where("paymentReference", "==", paymentReference)
    .get();

  if (earningsSnap.empty) {
    return {
      reversedCount: 0,
      alreadyReversedCount: 0,
      totalReversedAmount: 0,
      totalWalletDeducted: 0,
      totalClawbackDeficit: 0,
      requiresFinancialReview: false,
    };
  }

  const docIds = earningsSnap.docs.map((d) => d.id);
  const nowIso = new Date().toISOString();
  const reason = String(input.reason || "Payment reversed or refunded").trim();
  const actorUid = String(input.actorUid || input.source || "system").trim();
  const actorName = String(input.actorName || input.source || "System").trim();

  let reversedCount = 0;
  let alreadyReversedCount = 0;
  let totalReversedAmount = 0;
  let totalWalletDeducted = 0;
  let totalClawbackDeficit = 0;
  let requiresFinancialReview = false;

  await db.runTransaction(async (tx) => {
    const earningRefs = docIds.map((id) =>
      db.collection("programmeTutorEarnings").doc(id)
    );
    const freshSnaps = await Promise.all(earningRefs.map((ref) => tx.get(ref)));

    const toReverse: Array<{
      ref: FirebaseFirestore.DocumentReference;
      data: Record<string, any>;
    }> = [];

    for (let i = 0; i < freshSnaps.length; i++) {
      const snap = freshSnaps[i];
      if (!snap.exists) continue;
      const d = snap.data() || {};
      if (String(d.status || "").toUpperCase() === "REVERSED") {
        alreadyReversedCount += 1;
        continue;
      }
      toReverse.push({ ref: earningRefs[i], data: d });
    }

    if (toReverse.length === 0) return;

    // Read unique tutor wallets first
    const uniqueTutorIds = Array.from(
      new Set(
        toReverse
          .map((item) => String(item.data.tutorId || "").trim())
          .filter(Boolean)
      )
    );
    const walletRefs = new Map<string, FirebaseFirestore.DocumentReference>();
    const walletStates = new Map<
      string,
      {
        availableBalance: number;
        lifetimeEarned: number;
        programmeEarnedTotal: number;
        staffName: string;
        reservedBalance: number;
      }
    >();

    await Promise.all(
      uniqueTutorIds.map(async (tid) => {
        const wRef = db.collection("staffWallets").doc(tid);
        walletRefs.set(tid, wRef);
        const wSnap = await tx.get(wRef);
        const wData = wSnap.exists ? wSnap.data() || {} : {};
        walletStates.set(tid, {
          availableBalance: Number(wData.availableBalance || 0),
          lifetimeEarned: Number(wData.lifetimeEarned || 0),
          programmeEarnedTotal: Number(
            wData.programmeEarnedTotal ?? wData.lifetimeEarned ?? 0
          ),
          staffName: String(wData.staffName || "Faculty Tutor"),
          reservedBalance: Number(wData.reservedBalance || 0),
        });
      })
    );

    const paymentRef = db.collection("payments").doc(paymentReference);
    const paymentSnap = await tx.get(paymentRef);

    // Apply reversals
    for (const item of toReverse) {
      const d = item.data;
      const tid = String(d.tutorId || "").trim();
      const earningAmount = Math.max(0, Number(d.earningAmount || 0));
      const walletState = walletStates.get(tid);

      let delta = {
        newAvailableBalance: 0,
        newLifetimeEarned: 0,
        newProgrammeEarnedTotal: 0,
        deductedFromWallet: 0,
        clawbackDeficit: 0,
        requiresFinancialReview: false,
      };

      if (walletState && d.walletCredited !== false) {
        delta = computeProgrammeTutorReversalDelta({
          earningAmount,
          currentAvailableBalance: walletState.availableBalance,
          currentLifetimeEarned: walletState.lifetimeEarned,
          currentProgrammeEarnedTotal: walletState.programmeEarnedTotal,
        });
        walletState.availableBalance = delta.newAvailableBalance;
        walletState.lifetimeEarned = delta.newLifetimeEarned;
        walletState.programmeEarnedTotal = delta.newProgrammeEarnedTotal;
      }

      tx.set(
        item.ref,
        {
          status: "REVERSED",
          reversedAt: nowIso,
          reversalReason: reason,
          reversedByUid: actorUid,
          clawbackDeficit: delta.clawbackDeficit,
          requiresFinancialReview: delta.requiresFinancialReview,
          updatedAt: nowIso,
          updatedAtServer: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      reversedCount += 1;
      totalReversedAmount =
        Math.round((totalReversedAmount + earningAmount) * 100) / 100;
      totalWalletDeducted =
        Math.round((totalWalletDeducted + delta.deductedFromWallet) * 100) / 100;
      totalClawbackDeficit =
        Math.round((totalClawbackDeficit + delta.clawbackDeficit) * 100) / 100;
      if (delta.requiresFinancialReview) {
        requiresFinancialReview = true;
      }
    }

    // Write updated wallets
    for (const [tid, wState] of walletStates.entries()) {
      const wRef = walletRefs.get(tid);
      if (!wRef) continue;
      tx.set(
        wRef,
        {
          staffId: tid,
          staffName: wState.staffName,
          availableBalance: wState.availableBalance,
          lifetimeEarned: wState.lifetimeEarned,
          programmeEarnedTotal: wState.programmeEarnedTotal,
          reservedBalance: wState.reservedBalance,
          updatedAt: nowIso,
        },
        { merge: true }
      );
    }

    if (paymentSnap.exists) {
      tx.set(
        paymentRef,
        {
          programmeTutorEarningsReversed: true,
          programmeTutorEarningsReversedAt: nowIso,
          programmeTutorClawbackDeficit: totalClawbackDeficit,
          updatedAt: nowIso,
        },
        { merge: true }
      );
    }

    const logRef = db.collection("treasuryLogs").doc();
    tx.set(logRef, {
      action: "PROGRAMME_TUTOR_EARNINGS_REVERSED",
      paymentReference,
      reversedCount,
      totalReversedAmount,
      totalWalletDeducted,
      totalClawbackDeficit,
      requiresFinancialReview,
      reason,
      actorUid,
      actorName,
      source: input.source || "SYSTEM",
      createdAt: nowIso,
      createdAtServer: FieldValue.serverTimestamp(),
    });
  });

  return {
    reversedCount,
    alreadyReversedCount,
    totalReversedAmount,
    totalWalletDeducted,
    totalClawbackDeficit,
    requiresFinancialReview,
  };
}
