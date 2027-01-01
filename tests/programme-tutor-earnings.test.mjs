import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  validateProgrammeTutorAssignments,
  calculateProgrammeTutorEarningsSplit,
  calculatePrivateMentorshipTutorPayout,
  resolveAuthoritativeDeliveryMode,
  resolvePrivateEnrolmentTutorAssignment,
  resolvePrivateEnrolmentTutorAssignments,
  normalizeEnrolmentTutorEntries,
  normalizeTutorPayoutBasis,
  resolveEffectiveTutorPayoutRate,
  formatAssignedTutorsDisplay,
  resolveAuthoritativeTutorAllocation,
  buildBillingCycleKey,
  computeWalletReversalAdjustment,
  summarizeProgrammeTutorEarnings,
} from "../api/_lib/programme-tutor-earnings-core.ts";

import {
  resolveActiveBillableProgrammesFromSeriesState,
} from "../api/_lib/series-billing-progression.ts";

import {
  allocateProgrammeTutorEarningsForPayment,
  reverseProgrammeTutorEarningsForPayment,
  reallocatePaymentTutorEarnings,
  updateProgrammeEnrollmentTutorAssignment,
} from "../api/_lib/programme-tutor-earnings-service.ts";

/**
 * Lightweight, faithful in-memory Firestore mock supporting:
 *  - collection().doc().get / set({ merge }) / create / update
 *  - collection().add()
 *  - collection().where(field, '==' | 'in', value).limit(n).get()
 *  - runTransaction(async (tx) => ...)
 *  - firebase-admin FieldValue.arrayUnion sentinels
 */
function createMockFirestore(initialData = {}) {
  const store = new Map();
  let autoIdSeq = 1;

  const deepClone = (val) => {
    if (val === null || val === undefined || typeof val !== "object") return val;
    if (val instanceof Date) return new Date(val.getTime());
    if (Array.isArray(val)) return val.map(deepClone);
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = deepClone(v);
    }
    return out;
  };

  const applyFieldValues = (existingObj, incomingObj) => {
    const base = existingObj ? deepClone(existingObj) : {};
    for (const [key, value] of Object.entries(incomingObj || {})) {
      if (value && typeof value === "object" && Array.isArray(value.elements)) {
        // FieldValue.arrayUnion sentinel in firebase-admin
        const current = Array.isArray(base[key]) ? [...base[key]] : [];
        for (const el of value.elements) {
          current.push(deepClone(el));
        }
        base[key] = current;
      } else {
        base[key] = deepClone(value);
      }
    }
    return base;
  };

  const ensureCollection = (name) => {
    if (!store.has(name)) store.set(name, new Map());
    return store.get(name);
  };

  for (const [colName, docs] of Object.entries(initialData)) {
    const colMap = ensureCollection(colName);
    for (const [docId, docData] of Object.entries(docs || {})) {
      colMap.set(docId, deepClone(docData));
    }
  }

  const makeDocRef = (colName, docId) => ({
    id: docId,
    path: `${colName}/${docId}`,
    async get() {
      const colMap = ensureCollection(colName);
      const exists = colMap.has(docId);
      return {
        id: docId,
        exists,
        ref: makeDocRef(colName, docId),
        data: () => (exists ? deepClone(colMap.get(docId)) : undefined),
      };
    },
    async set(data, options = {}) {
      const colMap = ensureCollection(colName);
      if (options?.merge && colMap.has(docId)) {
        colMap.set(docId, applyFieldValues(colMap.get(docId), data));
      } else {
        colMap.set(docId, applyFieldValues({}, data));
      }
    },
    async create(data) {
      const colMap = ensureCollection(colName);
      if (colMap.has(docId)) {
        throw new Error(`ALREADY_EXISTS: ${colName}/${docId}`);
      }
      colMap.set(docId, applyFieldValues({}, data));
    },
    async update(data) {
      const colMap = ensureCollection(colName);
      if (!colMap.has(docId)) {
        throw new Error(`NOT_FOUND: ${colName}/${docId}`);
      }
      colMap.set(docId, applyFieldValues(colMap.get(docId), data));
    },
  });

  const makeQuery = (colName, filters = [], limitCount = null) => ({
    where(field, op, value) {
      return makeQuery(colName, [...filters, { field, op, value }], limitCount);
    },
    limit(n) {
      return makeQuery(colName, filters, n);
    },
    async get() {
      const colMap = ensureCollection(colName);
      const docs = [];
      for (const [id, raw] of colMap.entries()) {
        let match = true;
        for (const f of filters) {
          const actual = raw?.[f.field];
          if (f.op === "==") {
            if (actual !== f.value) {
              match = false;
              break;
            }
          } else if (f.op === "in") {
            if (!Array.isArray(f.value) || !f.value.includes(actual)) {
              match = false;
              break;
            }
          }
        }
        if (match) {
          docs.push({
            id,
            exists: true,
            ref: makeDocRef(colName, id),
            data: () => deepClone(raw),
          });
        }
      }
      const sliced = typeof limitCount === "number" ? docs.slice(0, limitCount) : docs;
      return {
        empty: sliced.length === 0,
        size: sliced.length,
        docs: sliced,
      };
    },
  });

  const db = {
    collection(colName) {
      const q = makeQuery(colName);
      return {
        ...q,
        doc(docId) {
          const id = docId || `auto_${autoIdSeq++}`;
          return makeDocRef(colName, id);
        },
        async add(data) {
          const id = `auto_${autoIdSeq++}`;
          const ref = makeDocRef(colName, id);
          await ref.set(data);
          return ref;
        },
      };
    },
    async runTransaction(fn) {
      const pendingOps = [];
      const tx = {
        async get(ref) {
          return ref.get();
        },
        set(ref, data, options) {
          pendingOps.push(() => ref.set(data, options));
        },
        create(ref, data) {
          pendingOps.push(() => ref.create(data));
        },
        update(ref, data) {
          pendingOps.push(() => ref.update(data));
        },
      };
      const result = await fn(tx);
      for (const op of pendingOps) {
        await op();
      }
      return result;
    },
    // Test helpers to inspect store state
    _getDoc(colName, docId) {
      return store.get(colName)?.get(docId) || null;
    },
    _getAll(colName) {
      const col = store.get(colName);
      if (!col) return [];
      return Array.from(col.entries()).map(([id, data]) => ({ id, ...deepClone(data) }));
    },
  };

  return db;
}

// ---------------------------------------------------------------------------
// TEST 1: Public Group Programme Allocation (50% / 30% / 20% + Platform Retention + Rounding)
// ---------------------------------------------------------------------------
test("Test 1: Public group allocation distributes exact percentages and retains remainder", async () => {
  const splitExact = calculateProgrammeTutorEarningsSplit(100_000, [
    { tutorId: "tutor_a", tutorName: "Tutor A", percentage: 50 },
    { tutorId: "tutor_b", tutorName: "Tutor B", percentage: 30 },
    { tutorId: "tutor_c", tutorName: "Tutor C", percentage: 20 },
  ]);

  assert.equal(splitExact.totalTutorPercentage, 100);
  assert.equal(splitExact.platformRetainedPercentage, 0);
  assert.equal(splitExact.totalTutorAmount, 100_000);
  assert.equal(splitExact.platformRetainedAmount, 0);
  assert.deepEqual(
    splitExact.allocations.map((a) => [a.tutorId, a.earningAmount]),
    [
      ["tutor_a", 50_000],
      ["tutor_b", 30_000],
      ["tutor_c", 20_000],
    ]
  );

  // Sum < 100%: platform retains remainder (40% + 30% + 20% = 90%, platform = 10%)
  const splitPartial = calculateProgrammeTutorEarningsSplit(100_000, [
    { tutorId: "tutor_a", tutorName: "Tutor A", percentage: 40 },
    { tutorId: "tutor_b", tutorName: "Tutor B", percentage: 30 },
    { tutorId: "tutor_c", tutorName: "Tutor C", percentage: 20 },
  ]);
  assert.equal(splitPartial.totalTutorAmount, 90_000);
  assert.equal(splitPartial.platformRetainedAmount, 10_000);

  // Validation rejects >100%, duplicate tutors, and <=0%
  assert.equal(
    validateProgrammeTutorAssignments([
      { tutorId: "tutor_a", tutorName: "A", percentage: 60 },
      { tutorId: "tutor_b", tutorName: "B", percentage: 45 },
    ]).valid,
    false
  );
  assert.equal(
    validateProgrammeTutorAssignments([
      { tutorId: "tutor_a", tutorName: "A", percentage: 30 },
      { tutorId: "tutor_a", tutorName: "A", percentage: 20 },
    ]).valid,
    false
  );

  // Repeating decimals never exceed gross paid amount
  const splitThirds = calculateProgrammeTutorEarningsSplit(100, [
    { tutorId: "t1", tutorName: "T1", percentage: 33.34 },
    { tutorId: "t2", tutorName: "T2", percentage: 33.33 },
    { tutorId: "t3", tutorName: "T3", percentage: 33.33 },
  ]);
  assert.ok(splitThirds.totalTutorAmount <= 100);
  assert.equal(
    Math.round((splitThirds.totalTutorAmount + splitThirds.platformRetainedAmount) * 100),
    10_000
  );

  // Full service execution reads private programInternalStaff splits
  const db = createMockFirestore({
    programs: {
      prog_web: { title: "Web Development Group", publicGroupPricing: { enabled: true, amount: 100_000 } },
    },
    programInternalStaff: {
      prog_web: {
        tutorAssignments: [
          { tutorId: "tutor_a", tutorName: "Tutor A", percentage: 50 },
          { tutorId: "tutor_b", tutorName: "Tutor B", percentage: 30 },
          { tutorId: "tutor_c", tutorName: "Tutor C", percentage: 20 },
        ],
      },
    },
    programme_enrollments: {
      enr_pub_1: {
        studentDocId: "stu_pub_1",
        studentName: "Amara Obi",
        programId: "prog_web",
        programTitle: "Web Development Group",
        deliveryType: "PUBLIC_GROUP",
        billingSource: "PARENT_FUNDED",
      },
    },
    payments: {
      PAY_PUB_001: { amount: 100_000, baseAmount: 100_000, status: "PAID" },
    },
  });

  const res = await allocateProgrammeTutorEarningsForPayment(db, {
    paymentReference: "PAY_PUB_001",
    programmeEnrollmentId: "enr_pub_1",
    programId: "prog_web",
    studentId: "stu_pub_1",
    studentName: "Amara Obi",
    paidAmount: 100_000,
    paymentSource: "PAYSTACK_VERIFY",
  });

  assert.equal(res.allocated, true);
  assert.equal(res.decision, "PUBLIC_GROUP");
  assert.equal(res.allocationModel, "PUBLIC_GROUP_PERCENTAGE");
  assert.equal(res.totalAllocatedAmount, 100_000);
  assert.equal(db._getDoc("staffWallets", "tutor_a")?.availableBalance, 50_000);
  assert.equal(db._getDoc("staffWallets", "tutor_b")?.availableBalance, 30_000);
  assert.equal(db._getDoc("staffWallets", "tutor_c")?.availableBalance, 20_000);
  assert.equal(db._getDoc("staffWallets", "tutor_a")?.publicGroupEarnedTotal, 50_000);
  assert.equal(db._getDoc("staffWallets", "tutor_a")?.privateMentorshipEarnedTotal, 0);
});

// ---------------------------------------------------------------------------
// TEST 2: Private Mentorship Student Overrides Programme-Level Public Team
// ---------------------------------------------------------------------------
test("Test 2: Private student payment credits ONLY assigned private tutor and NEVER public group team", async () => {
  const db = createMockFirestore({
    programs: {
      prog_web: {
        title: "Web Development",
        publicGroupPricing: { enabled: true, amount: 50_000 },
        privateMentorshipPricing: { enabled: true, amount: 100_000 },
      },
    },
    programInternalStaff: {
      prog_web: {
        tutorAssignments: [
          { tutorId: "tutor_a", tutorName: "Tutor A (Public)", percentage: 50 },
          { tutorId: "tutor_b", tutorName: "Tutor B (Public)", percentage: 30 },
        ],
      },
    },
    programme_enrollments: {
      enr_priv_1: {
        studentDocId: "stu_priv_1",
        studentName: "Chidi Nwosu",
        programId: "prog_web",
        programTitle: "Web Development",
        deliveryType: "PRIVATE_MENTORSHIP",
        tutorId: "tutor_c",
        tutorName: "Tutor C (Private Mentor)",
        tutorPayoutRate: 25_000,
        billingCycle: "monthly",
        agreedFee: 100_000,
        billingSource: "PARENT_FUNDED",
      },
    },
    payments: {
      PAY_PRIV_001: { amount: 100_000, baseAmount: 100_000, status: "PAID" },
    },
  });

  const res = await allocateProgrammeTutorEarningsForPayment(db, {
    paymentReference: "PAY_PRIV_001",
    programmeEnrollmentId: "enr_priv_1",
    programId: "prog_web",
    studentId: "stu_priv_1",
    studentName: "Chidi Nwosu",
    paidAmount: 100_000,
    contractAmount: 100_000,
    paymentSource: "PAYSTACK_VERIFY",
    paidAt: "2026-05-01T10:00:00.000Z",
  });

  assert.equal(res.allocated, true);
  assert.equal(res.decision, "PRIVATE_MENTORSHIP");
  assert.equal(res.allocationModel, "PRIVATE_FIXED_CYCLE");
  assert.equal(res.payoutMethod, "FIXED_PER_CYCLE");
  assert.equal(res.totalAllocatedAmount, 25_000);
  assert.equal(res.platformRetainedAmount, 75_000);

  // Tutor C receives ₦25,000; public group Tutors A and B receive ₦0
  assert.equal(db._getDoc("staffWallets", "tutor_c")?.availableBalance, 25_000);
  assert.equal(db._getDoc("staffWallets", "tutor_c")?.privateMentorshipEarnedTotal, 25_000);
  assert.equal(db._getDoc("staffWallets", "tutor_c")?.publicGroupEarnedTotal, 0);
  assert.equal(db._getDoc("staffWallets", "tutor_a"), null);
  assert.equal(db._getDoc("staffWallets", "tutor_b"), null);
});

// ---------------------------------------------------------------------------
// TEST 3: Different Tutors for Different Programmes (Zero Cross-Programme Leakage)
// ---------------------------------------------------------------------------
test("Test 3: Student with different private tutors across two programmes credits each tutor strictly for their own programme", async () => {
  const db = createMockFirestore({
    programs: {
      prog_python: { title: "Python Engineering" },
      prog_design: { title: "UI/UX Design" },
    },
    individualStudents: {
      stu_multi: {
        fullName: "Zoe Udofia",
        tutorId: "tutor_a", // Legacy top-level tutor must NEVER leak into prog_design!
        enrolledPrograms: [
          {
            programId: "prog_python",
            programTitle: "Python Engineering",
            deliveryType: "PRIVATE_MENTORSHIP",
            tutorId: "tutor_a",
            tutorName: "Tutor A",
            tutorPayoutRate: 20_000,
            billingCycle: "monthly",
          },
          {
            programId: "prog_design",
            programTitle: "UI/UX Design",
            deliveryType: "PRIVATE_MENTORSHIP",
            tutorId: "tutor_b",
            tutorName: "Tutor B",
            tutorPayoutRate: 30_000,
            billingCycle: "monthly",
          },
        ],
      },
    },
    programme_enrollments: {
      enr_multi_py: {
        studentDocId: "stu_multi",
        programId: "prog_python",
        programTitle: "Python Engineering",
        deliveryType: "PRIVATE_MENTORSHIP",
        tutorId: "tutor_a",
        tutorName: "Tutor A",
        tutorPayoutRate: 20_000,
        billingCycle: "monthly",
        agreedFee: 80_000,
      },
      enr_multi_des: {
        studentDocId: "stu_multi",
        programId: "prog_design",
        programTitle: "UI/UX Design",
        deliveryType: "PRIVATE_MENTORSHIP",
        tutorId: "tutor_b",
        tutorName: "Tutor B",
        tutorPayoutRate: 30_000,
        billingCycle: "monthly",
        agreedFee: 90_000,
      },
    },
    payments: {
      PAY_PY_1: { amount: 80_000, baseAmount: 80_000, status: "PAID" },
      PAY_DES_1: { amount: 90_000, baseAmount: 90_000, status: "PAID" },
    },
  });

  // Payment for Programme 1 credits ONLY Tutor A (₦20,000)
  const r1 = await allocateProgrammeTutorEarningsForPayment(db, {
    paymentReference: "PAY_PY_1",
    programmeEnrollmentId: "enr_multi_py",
    programId: "prog_python",
    studentId: "stu_multi",
    studentName: "Zoe Udofia",
    paidAmount: 80_000,
    contractAmount: 80_000,
    paymentSource: "PAYSTACK_VERIFY",
    paidAt: "2026-05-02T10:00:00.000Z",
  });
  assert.equal(r1.totalAllocatedAmount, 20_000);
  assert.equal(db._getDoc("staffWallets", "tutor_a")?.availableBalance, 20_000);
  assert.equal(db._getDoc("staffWallets", "tutor_b"), null);

  // Payment for Programme 2 credits ONLY Tutor B (₦30,000)
  const r2 = await allocateProgrammeTutorEarningsForPayment(db, {
    paymentReference: "PAY_DES_1",
    programmeEnrollmentId: "enr_multi_des",
    programId: "prog_design",
    studentId: "stu_multi",
    studentName: "Zoe Udofia",
    paidAmount: 90_000,
    contractAmount: 90_000,
    paymentSource: "PAYSTACK_VERIFY",
    paidAt: "2026-05-02T10:05:00.000Z",
  });
  assert.equal(r2.totalAllocatedAmount, 30_000);
  assert.equal(db._getDoc("staffWallets", "tutor_a")?.availableBalance, 20_000);
  assert.equal(db._getDoc("staffWallets", "tutor_b")?.availableBalance, 30_000);
});

// ---------------------------------------------------------------------------
// TEST 4: No Private Tutor Assignment / Unconfigured Rate / Ambiguous Delivery Mode
// ---------------------------------------------------------------------------
test("Test 4: Missing private tutor, zero payout rate, or ambiguous delivery mode credits ₦0 and flags for admin review", async () => {
  const db = createMockFirestore({
    programs: {
      prog_ai: {
        title: "AI Engineering",
        publicGroupPricing: { enabled: true, amount: 50_000 },
        privateMentorshipPricing: { enabled: true, amount: 120_000 },
      },
    },
    programInternalStaff: {
      prog_ai: {
        tutorAssignments: [{ tutorId: "tutor_public", tutorName: "Public Tutor", percentage: 50 }],
      },
    },
    programme_enrollments: {
      enr_no_tutor: {
        studentDocId: "stu_no_tutor",
        programId: "prog_ai",
        programTitle: "AI Engineering",
        deliveryType: "PRIVATE_MENTORSHIP",
        tutorId: null,
        tutorPayoutRate: 0,
      },
      enr_zero_rate: {
        studentDocId: "stu_zero_rate",
        programId: "prog_ai",
        programTitle: "AI Engineering",
        deliveryType: "PRIVATE_MENTORSHIP",
        tutorId: "tutor_priv_x",
        tutorName: "Tutor X",
        tutorPayoutRate: 0,
      },
      enr_ambiguous: {
        studentDocId: "stu_ambig",
        programId: "prog_ai",
        programTitle: "AI Engineering",
        teachingMode: "Online", // Bare session format — must NOT guess PUBLIC_GROUP!
      },
    },
    payments: {
      PAY_NO_TUTOR: { amount: 120_000, baseAmount: 120_000, status: "PAID" },
      PAY_ZERO_RATE: { amount: 120_000, baseAmount: 120_000, status: "PAID" },
      PAY_AMBIG: { amount: 80_000, baseAmount: 80_000, status: "PAID" },
    },
  });

  // 4A. Private student with no tutor assigned
  const resNoTutor = await allocateProgrammeTutorEarningsForPayment(db, {
    paymentReference: "PAY_NO_TUTOR",
    programmeEnrollmentId: "enr_no_tutor",
    programId: "prog_ai",
    studentId: "stu_no_tutor",
    paidAmount: 120_000,
    paymentSource: "PAYSTACK_VERIFY",
  });
  assert.equal(resNoTutor.allocated, false);
  assert.equal(resNoTutor.decision, "NO_VALID_PRIVATE_TUTOR");
  assert.equal(resNoTutor.requiresAdminReview, true);
  assert.equal(resNoTutor.totalAllocatedAmount, 0);
  assert.equal(resNoTutor.platformRetainedAmount, 120_000);
  assert.equal(db._getDoc("staffWallets", "tutor_public"), null);
  assert.equal(db._getDoc("payments", "PAY_NO_TUTOR")?.tutorAllocationStatus, "REQUIRES_ADMIN_REVIEW");
  assert.equal(db._getDoc("payments", "PAY_NO_TUTOR")?.unallocatedTutorFundsHeld, true);
  assert.equal(db._getDoc("programme_enrollments", "enr_no_tutor")?.requiresTutorAssignment, true);

  // 4B. Private tutor assigned but payout rate is ₦0
  const resZeroRate = await allocateProgrammeTutorEarningsForPayment(db, {
    paymentReference: "PAY_ZERO_RATE",
    programmeEnrollmentId: "enr_zero_rate",
    programId: "prog_ai",
    studentId: "stu_zero_rate",
    paidAmount: 120_000,
    paymentSource: "PAYSTACK_VERIFY",
  });
  assert.equal(resZeroRate.allocated, false);
  assert.equal(resZeroRate.decision, "UNCONFIGURED_PRIVATE_PAYOUT");
  assert.equal(resZeroRate.requiresAdminReview, true);
  assert.equal(db._getDoc("staffWallets", "tutor_priv_x"), null);
  assert.equal(db._getDoc("payments", "PAY_ZERO_RATE")?.unallocatedTutorFundsHeld, true);

  // 4C. Ambiguous bare "Online" delivery mode flags for review without guessing
  const resAmbig = await allocateProgrammeTutorEarningsForPayment(db, {
    paymentReference: "PAY_AMBIG",
    programmeEnrollmentId: "enr_ambiguous",
    programId: "prog_ai",
    studentId: "stu_ambig",
    paidAmount: 80_000,
    paymentSource: "PAYSTACK_VERIFY",
  });
  assert.equal(resAmbig.allocated, false);
  assert.equal(resAmbig.decision, "AMBIGUOUS_DELIVERY_MODE");
  assert.equal(resAmbig.requiresAdminReview, true);
  assert.equal(db._getDoc("staffWallets", "tutor_public"), null);
  assert.equal(db._getDoc("payments", "PAY_AMBIG")?.tutorAllocationStatus, "REQUIRES_ADMIN_REVIEW");
});

// ---------------------------------------------------------------------------
// TEST 5: Multiple Programmes in One Checkout (Mixed Public Group + Private Mentorship)
// ---------------------------------------------------------------------------
test("Test 5: Single multi-programme checkout resolves Public Group and Private Mentorship items independently", async () => {
  const db = createMockFirestore({
    programs: {
      prog_group: { title: "Scratch Coding Group" },
      prog_priv: { title: "Fullstack Private Mentorship" },
    },
    programInternalStaff: {
      prog_group: {
        tutorAssignments: [
          { tutorId: "tutor_g1", tutorName: "Group Tutor 1", percentage: 40 },
          { tutorId: "tutor_g2", tutorName: "Group Tutor 2", percentage: 20 },
        ],
      },
      prog_priv: {
        tutorAssignments: [
          { tutorId: "tutor_g1", tutorName: "Group Tutor 1", percentage: 50 },
        ],
      },
    },
    programme_enrollments: {
      enr_mix_1: {
        studentDocId: "child_1",
        programId: "prog_group",
        programTitle: "Scratch Coding Group",
        deliveryType: "PUBLIC_GROUP",
      },
      enr_mix_2: {
        studentDocId: "child_2",
        programId: "prog_priv",
        programTitle: "Fullstack Private Mentorship",
        deliveryType: "PRIVATE_MENTORSHIP",
        tutorId: "tutor_p1",
        tutorName: "Private Mentor 1",
        tutorPayoutRate: 35_000,
        billingCycle: "monthly",
        agreedFee: 100_000,
      },
    },
    payments: {
      PAY_BATCH_001: { amount: 150_000, baseAmount: 150_000, status: "PAID" },
    },
  });

  // Item 1: Public Group (₦50,000 → 40% = ₦20k to tutor_g1, 20% = ₦10k to tutor_g2)
  const item1 = await allocateProgrammeTutorEarningsForPayment(db, {
    paymentReference: "PAY_BATCH_001",
    itemKey: "enr_mix_1",
    programmeEnrollmentId: "enr_mix_1",
    programId: "prog_group",
    studentId: "child_1",
    studentName: "Child One",
    paidAmount: 50_000,
    paymentSource: "PAYSTACK_PARENT_MULTI_ITEM",
  });

  // Item 2: Private Mentorship (₦100,000 → fixed ₦35,000 ONLY to tutor_p1, NOT tutor_g1!)
  const item2 = await allocateProgrammeTutorEarningsForPayment(db, {
    paymentReference: "PAY_BATCH_001",
    itemKey: "enr_mix_2",
    programmeEnrollmentId: "enr_mix_2",
    programId: "prog_priv",
    studentId: "child_2",
    studentName: "Child Two",
    paidAmount: 100_000,
    contractAmount: 100_000,
    paymentSource: "PAYSTACK_PARENT_MULTI_ITEM",
    paidAt: "2026-05-03T10:00:00.000Z",
  });

  assert.equal(item1.decision, "PUBLIC_GROUP");
  assert.equal(item2.decision, "PRIVATE_MENTORSHIP");
  assert.equal(db._getDoc("staffWallets", "tutor_g1")?.availableBalance, 20_000);
  assert.equal(db._getDoc("staffWallets", "tutor_g2")?.availableBalance, 10_000);
  assert.equal(db._getDoc("staffWallets", "tutor_p1")?.availableBalance, 35_000);
  // Total allocated across both items = ₦65,000; platform retains ₦85,000
  assert.equal(db._getDoc("payments", "PAY_BATCH_001")?.programmeTutorAllocatedTotal, 65_000);
  assert.equal(db._getDoc("payments", "PAY_BATCH_001")?.platformRetainedAmount, 85_000);
});

// ---------------------------------------------------------------------------
// TEST 6: Partial Private Payments Capped Per Cycle + Renewals Earn Anew
// ---------------------------------------------------------------------------
test("Test 6: Partial private instalments are proportional, strictly capped per billing cycle, and renewals earn fresh payout", async () => {
  const db = createMockFirestore({
    programs: { prog_ml: { title: "Machine Learning 1-on-1" } },
    programme_enrollments: {
      enr_ml: {
        studentDocId: "stu_ml",
        programId: "prog_ml",
        programTitle: "Machine Learning 1-on-1",
        deliveryType: "PRIVATE_MENTORSHIP",
        tutorId: "tutor_ml",
        tutorName: "Dr. Ada",
        tutorPayoutRate: 25_000,
        billingCycle: "monthly",
        agreedFee: 100_000,
      },
    },
    payments: {
      PAY_INST_1: { amount: 50_000, baseAmount: 50_000, status: "PAID" },
      PAY_INST_2: { amount: 50_000, baseAmount: 50_000, status: "PAID" },
      PAY_INST_3_OVER: { amount: 20_000, baseAmount: 20_000, status: "PAID" },
      PAY_RENEWAL_JUNE: { amount: 100_000, baseAmount: 100_000, status: "PAID" },
    },
  });

  // Instalment 1 (₦50,000 of ₦100,000 in May 2026) → ₦12,500
  const p1 = await allocateProgrammeTutorEarningsForPayment(db, {
    paymentReference: "PAY_INST_1",
    programmeEnrollmentId: "enr_ml",
    programId: "prog_ml",
    studentId: "stu_ml",
    paidAmount: 50_000,
    contractAmount: 100_000,
    paidAt: "2026-05-05T09:00:00.000Z",
    paymentSource: "ADMIN_MANUAL",
  });
  assert.equal(p1.totalAllocatedAmount, 12_500);

  // Instalment 2 (remaining ₦50,000 in May 2026) → ₦12,500 (cumulative = ₦25,000 exact cap)
  const p2 = await allocateProgrammeTutorEarningsForPayment(db, {
    paymentReference: "PAY_INST_2",
    programmeEnrollmentId: "enr_ml",
    programId: "prog_ml",
    studentId: "stu_ml",
    paidAmount: 50_000,
    contractAmount: 100_000,
    paidAt: "2026-05-15T09:00:00.000Z",
    paymentSource: "ADMIN_MANUAL",
  });
  assert.equal(p2.totalAllocatedAmount, 12_500);
  assert.equal(db._getDoc("staffWallets", "tutor_ml")?.availableBalance, 25_000);

  // Extra 3rd payment in the SAME cycle (May 2026) → strictly ₦0 extra (cycle cap reached)
  const p3 = await allocateProgrammeTutorEarningsForPayment(db, {
    paymentReference: "PAY_INST_3_OVER",
    programmeEnrollmentId: "enr_ml",
    programId: "prog_ml",
    studentId: "stu_ml",
    paidAmount: 20_000,
    contractAmount: 100_000,
    paidAt: "2026-05-20T09:00:00.000Z",
    paymentSource: "ADMIN_MANUAL",
  });
  assert.equal(p3.allocated, false);
  assert.equal(p3.totalAllocatedAmount, 0);
  assert.equal(db._getDoc("payments", "PAY_INST_3_OVER")?.tutorAllocationStatus, "CYCLE_CAP_REACHED");
  assert.equal(db._getDoc("staffWallets", "tutor_ml")?.availableBalance, 25_000);

  // Next billing cycle renewal (June 2026) → fresh ₦25,000 payout (wallet reaches ₦50,000)
  const pRenewal = await allocateProgrammeTutorEarningsForPayment(db, {
    paymentReference: "PAY_RENEWAL_JUNE",
    programmeEnrollmentId: "enr_ml",
    programId: "prog_ml",
    studentId: "stu_ml",
    paidAmount: 100_000,
    contractAmount: 100_000,
    paidAt: "2026-06-05T09:00:00.000Z",
    isRenewal: true,
    paymentSource: "PAYSTACK_WEBHOOK_RENEWAL",
  });
  assert.equal(pRenewal.allocated, true);
  assert.equal(pRenewal.totalAllocatedAmount, 25_000);
  assert.equal(db._getDoc("staffWallets", "tutor_ml")?.availableBalance, 50_000);

  // Also verify pure helper directly on odd-splitting instalments (3 x ₦33,333.33 / ₦33,333.34)
  const c1 = calculatePrivateMentorshipTutorPayout({
    paidAmount: 33_333.33,
    configuredPayoutRate: 25_000,
    contractAmount: 100_000,
    priorCycleCreditedAmount: 0,
    priorCyclePaidAmount: 0,
  });
  const c2 = calculatePrivateMentorshipTutorPayout({
    paidAmount: 33_333.33,
    configuredPayoutRate: 25_000,
    contractAmount: 100_000,
    priorCycleCreditedAmount: c1.earningAmount,
    priorCyclePaidAmount: 33_333.33,
  });
  const c3 = calculatePrivateMentorshipTutorPayout({
    paidAmount: 33_333.34,
    configuredPayoutRate: 25_000,
    contractAmount: 100_000,
    priorCycleCreditedAmount: c1.earningAmount + c2.earningAmount,
    priorCyclePaidAmount: 66_666.66,
  });
  assert.equal(Math.round((c1.earningAmount + c2.earningAmount + c3.earningAmount) * 100), 2_500_000);
});

// ---------------------------------------------------------------------------
// TEST 7: Duplicate Payment Verification / Webhook Retry Idempotency
// ---------------------------------------------------------------------------
test("Test 7: Duplicate verification and webhook retries never double-credit wallets", async () => {
  const db = createMockFirestore({
    programs: { prog_ro: { title: "Robotics" } },
    programme_enrollments: {
      enr_ro: {
        studentDocId: "stu_ro",
        programId: "prog_ro",
        deliveryType: "PRIVATE_MENTORSHIP",
        tutorId: "tutor_ro",
        tutorName: "Tutor Robo",
        tutorPayoutRate: 40_000,
        agreedFee: 120_000,
      },
    },
    payments: {
      PAY_DUP_001: { amount: 120_000, baseAmount: 120_000, status: "PAID" },
    },
  });

  const first = await allocateProgrammeTutorEarningsForPayment(db, {
    paymentReference: "PAY_DUP_001",
    programmeEnrollmentId: "enr_ro",
    programId: "prog_ro",
    studentId: "stu_ro",
    paidAmount: 120_000,
    contractAmount: 120_000,
    paymentSource: "PAYSTACK_VERIFY",
  });

  const second = await allocateProgrammeTutorEarningsForPayment(db, {
    paymentReference: "PAY_DUP_001",
    programmeEnrollmentId: "enr_ro",
    programId: "prog_ro",
    studentId: "stu_ro",
    paidAmount: 120_000,
    contractAmount: 120_000,
    paymentSource: "PAYSTACK_WEBHOOK",
  });

  assert.equal(first.allocated, true);
  assert.equal(first.alreadyAllocated, false);
  assert.equal(second.allocated, false);
  assert.equal(second.alreadyAllocated, true);
  assert.equal(db._getDoc("staffWallets", "tutor_ro")?.availableBalance, 40_000);
  assert.equal(db._getAll("programmeTutorEarnings").length, 1);
});

// ---------------------------------------------------------------------------
// TEST 8: Refunds and Reversals (Both Public Group & Private Mentorship + Clawback Deficit)
// ---------------------------------------------------------------------------
test("Test 8: Reversals deduct public group and private mentorship wallet balances and flag clawback deficits", async () => {
  const db = createMockFirestore({
    programs: {
      prog_pub: { title: "Public Coding" },
      prog_priv: { title: "Private Coding" },
    },
    programInternalStaff: {
      prog_pub: {
        tutorAssignments: [
          { tutorId: "tutor_a", tutorName: "Tutor A", percentage: 60 },
          { tutorId: "tutor_b", tutorName: "Tutor B", percentage: 20 },
        ],
      },
    },
    programme_enrollments: {
      enr_pub: { studentDocId: "s1", programId: "prog_pub", deliveryType: "PUBLIC_GROUP" },
      enr_priv: {
        studentDocId: "s2",
        programId: "prog_priv",
        deliveryType: "PRIVATE_MENTORSHIP",
        tutorId: "tutor_c",
        tutorName: "Tutor C",
        tutorPayoutRate: 30_000,
        agreedFee: 100_000,
      },
    },
    payments: {
      PAY_REV_PUB: { amount: 50_000, baseAmount: 50_000, status: "PAID" },
      PAY_REV_PRIV: { amount: 100_000, baseAmount: 100_000, status: "PAID" },
    },
  });

  await allocateProgrammeTutorEarningsForPayment(db, {
    paymentReference: "PAY_REV_PUB",
    programmeEnrollmentId: "enr_pub",
    programId: "prog_pub",
    studentId: "s1",
    paidAmount: 50_000,
    paymentSource: "PAYSTACK_VERIFY",
  });
  await allocateProgrammeTutorEarningsForPayment(db, {
    paymentReference: "PAY_REV_PRIV",
    programmeEnrollmentId: "enr_priv",
    programId: "prog_priv",
    studentId: "s2",
    paidAmount: 100_000,
    contractAmount: 100_000,
    paymentSource: "PAYSTACK_VERIFY",
  });

  // Simulate Tutor C already withdrew ₦20,000 of their ₦30,000 (leaving ₦10,000 available)
  await db.collection("staffWallets").doc("tutor_c").set({ availableBalance: 10_000 }, { merge: true });

  // Reverse Public Group payment
  const revPub = await reverseProgrammeTutorEarningsForPayment(db, {
    paymentReference: "PAY_REV_PUB",
    reason: "Paystack chargeback",
    actorUid: "admin_1",
  });
  assert.equal(revPub.reversedCount, 2);
  assert.equal(revPub.totalReversedAmount, 40_000);
  assert.equal(revPub.totalClawbackDeficit, 0);
  assert.equal(db._getDoc("staffWallets", "tutor_a")?.availableBalance, 0);
  assert.equal(db._getDoc("staffWallets", "tutor_a")?.publicGroupEarnedTotal, 0);
  assert.equal(db._getDoc("staffWallets", "tutor_b")?.availableBalance, 0);

  // Reverse Private Mentorship payment → ₦20,000 clawback deficit flagged
  const revPriv = await reverseProgrammeTutorEarningsForPayment(db, {
    paymentReference: "PAY_REV_PRIV",
    reason: "Parent refund",
    actorUid: "admin_1",
  });
  assert.equal(revPriv.reversedCount, 1);
  assert.equal(revPriv.totalReversedAmount, 30_000);
  assert.equal(revPriv.totalClawbackDeficit, 20_000);
  assert.equal(revPriv.flaggedTutors.length, 1);
  assert.equal(revPriv.flaggedTutors[0].tutorId, "tutor_c");
  assert.equal(db._getDoc("staffWallets", "tutor_c")?.availableBalance, 0);
  assert.equal(db._getDoc("staffWallets", "tutor_c")?.privateMentorshipEarnedTotal, 0);
  assert.equal(db._getDoc("staffWallets", "tutor_c")?.clawbackDeficit, 20_000);
  assert.equal(db._getDoc("staffWallets", "tutor_c")?.requiresFinancialReview, true);

  // Pure wallet reversal adjustment sanity check
  const adj = computeWalletReversalAdjustment({
    currentAvailableBalance: 5_000,
    currentLifetimeEarned: 30_000,
    currentProgrammeEarnedTotal: 30_000,
    currentPublicGroupEarnedTotal: 0,
    currentPrivateMentorshipEarnedTotal: 30_000,
    allocationModel: "PRIVATE_FIXED_CYCLE",
    reversalAmount: 20_000,
  });
  assert.equal(adj.nextAvailableBalance, 0);
  assert.equal(adj.clawbackDeficit, 15_000);
  assert.equal(adj.requiresFinancialReview, true);
});

// ---------------------------------------------------------------------------
// TEST 9: Programme-Isolated Tutor Reassignment + Audited Reallocation
// ---------------------------------------------------------------------------
test("Test 9: Reassigning tutor on Programme 1 preserves Programme 2 and audited reallocation preserves immutable ledger history", async () => {
  const db = createMockFirestore({
    users: {
      tutor_old: { name: "Tutor Old", email: "old@jaystarbliss.com" },
      tutor_new: { name: "Tutor New", email: "new@jaystarbliss.com" },
      tutor_other: { name: "Tutor Other", email: "other@jaystarbliss.com" },
    },
    programs: {
      prog_1: { title: "Web Development" },
      prog_2: { title: "Data Science" },
    },
    individualStudents: {
      stu_re: {
        fullName: "Tolu Ade",
        currentBillableProgramId: "prog_1",
        enrolledPrograms: [
          {
            programId: "prog_1",
            programTitle: "Web Development",
            programmeEnrollmentId: "enr_re_1",
            deliveryType: "PRIVATE_MENTORSHIP",
            tutorId: "tutor_old",
            tutorName: "Tutor Old",
            tutorPayoutRate: 25_000,
          },
          {
            programId: "prog_2",
            programTitle: "Data Science",
            programmeEnrollmentId: "enr_re_2",
            deliveryType: "PRIVATE_MENTORSHIP",
            tutorId: "tutor_other",
            tutorName: "Tutor Other",
            tutorPayoutRate: 30_000,
          },
        ],
      },
    },
    programme_enrollments: {
      enr_re_1: {
        studentDocId: "stu_re",
        programId: "prog_1",
        programTitle: "Web Development",
        deliveryType: "PRIVATE_MENTORSHIP",
        tutorId: "tutor_old",
        tutorName: "Tutor Old",
        tutorPayoutRate: 25_000,
        agreedFee: 100_000,
      },
      enr_re_2: {
        studentDocId: "stu_re",
        programId: "prog_2",
        programTitle: "Data Science",
        deliveryType: "PRIVATE_MENTORSHIP",
        tutorId: "tutor_other",
        tutorName: "Tutor Other",
        tutorPayoutRate: 30_000,
        agreedFee: 110_000,
      },
    },
    payments: {
      PAY_REALLOC_1: {
        amount: 100_000,
        baseAmount: 100_000,
        programmeEnrollmentId: "enr_re_1",
        programId: "prog_1",
        studentId: "stu_re",
        studentName: "Tolu Ade",
        status: "PAID",
      },
    },
  });

  // Initial allocation credits Tutor Old (₦25,000)
  await allocateProgrammeTutorEarningsForPayment(db, {
    paymentReference: "PAY_REALLOC_1",
    programmeEnrollmentId: "enr_re_1",
    programId: "prog_1",
    studentId: "stu_re",
    studentName: "Tolu Ade",
    paidAmount: 100_000,
    contractAmount: 100_000,
    paymentSource: "PAYSTACK_VERIFY",
  });
  assert.equal(db._getDoc("staffWallets", "tutor_old")?.availableBalance, 25_000);

  // Reassign Programme 1 to Tutor New @ ₦28,000/cycle
  const upd = await updateProgrammeEnrollmentTutorAssignment(db, {
    studentId: "stu_re",
    programmeEnrollmentId: "enr_re_1",
    programId: "prog_1",
    deliveryType: "PRIVATE_MENTORSHIP",
    tutorId: "tutor_new",
    tutorPayoutRate: 28_000,
    notes: "Switched primary web mentor",
    actorUid: "admin_1",
    actorName: "Super Admin",
  });
  assert.equal(upd.updated, true);
  assert.equal(upd.otherProgrammesPreserved, true);

  // Programme 2 MUST remain completely untouched!
  assert.equal(db._getDoc("programme_enrollments", "enr_re_2")?.tutorId, "tutor_other");
  assert.equal(db._getDoc("programme_enrollments", "enr_re_2")?.tutorPayoutRate, 30_000);
  const stuAfter = db._getDoc("individualStudents", "stu_re");
  const prog2Entry = stuAfter.enrolledPrograms.find((p) => p.programId === "prog_2");
  assert.equal(prog2Entry.tutorId, "tutor_other");
  assert.equal(prog2Entry.tutorPayoutRate, 30_000);

  // Audited reallocation reverses old row (keeping it as REVERSED) and creates a fresh row for Tutor New
  const realloc = await reallocatePaymentTutorEarnings(db, {
    paymentReference: "PAY_REALLOC_1",
    reason: "Correct tutor assignment on May invoice",
    actorUid: "admin_1",
    actorName: "Super Admin",
  });

  assert.equal(realloc.reversal.reversedCount, 1);
  assert.equal(realloc.allocation.allocated, true);
  assert.equal(realloc.allocation.totalAllocatedAmount, 28_000);
  assert.equal(db._getDoc("staffWallets", "tutor_old")?.availableBalance, 0);
  assert.equal(db._getDoc("staffWallets", "tutor_new")?.availableBalance, 28_000);

  // Ledger history retains BOTH the REVERSED original record and the new APPROVED record
  const ledgerRows = db._getAll("programmeTutorEarnings");
  assert.equal(ledgerRows.length, 2);
  assert.equal(ledgerRows.filter((r) => r.status === "REVERSED" && r.tutorId === "tutor_old").length, 1);
  assert.equal(
    ledgerRows.filter(
      (r) =>
        r.status === "APPROVED" &&
        r.tutorId === "tutor_new" &&
        r.reallocationGroupId === realloc.reallocationGroupId
    ).length,
    1
  );

  // Admin audit log recorded
  const auditLogs = db._getAll("adminAuditLogs");
  assert.ok(auditLogs.some((l) => l.action === "UPDATE_PROGRAMME_TUTOR_ASSIGNMENT"));
  assert.ok(auditLogs.some((l) => l.action === "REALLOCATE_PAYMENT_TUTOR_EARNINGS"));
});

// ---------------------------------------------------------------------------
// TEST 10: Legacy Single-Programme Fallback vs Multi-Programme Blocking + School Isolation
// ---------------------------------------------------------------------------
test("Test 10: Legacy single-programme records resolve cleanly, multi-programme legacy tutorId is blocked from leaking, and school payments stay isolated", () => {
  // 10A. Single-programme unambiguous legacy student resolves cleanly
  const legacySingleStudent = {
    fullName: "Legacy Single Scholar",
    programId: "prog_legacy_1",
    programTitle: "Frontend Mastery",
    deliveryType: "PRIVATE_MENTORSHIP",
    tutorId: "tutor_legacy",
    tutorName: "Legacy Mentor",
    tutorPayoutRate: 18_000,
    billingCycle: "monthly",
  };
  const singleDecision = resolveAuthoritativeTutorAllocation({
    programId: "prog_legacy_1",
    programTitle: "Frontend Mastery",
    paidAmount: 60_000,
    contractAmount: 60_000,
    studentDoc: legacySingleStudent,
    knownEnrolmentCount: 1,
  });
  assert.equal(singleDecision.decision, "PRIVATE_MENTORSHIP");
  assert.equal(singleDecision.totalAllocatedAmount, 18_000);
  assert.equal(singleDecision.allocations[0].tutorId, "tutor_legacy");
  assert.equal(singleDecision.privateAssignment?.source, "LEGACY_SINGLE_PROGRAMME_STUDENT");

  // 10B. Multi-programme student with ONLY top-level generic tutorId must NOT leak across programmes!
  const legacyMultiStudent = {
    fullName: "Multi Programme Scholar",
    tutorId: "tutor_from_prog_1",
    tutorName: "Tutor From Programme 1",
    tutorPayoutRate: 20_000,
    selectedProgramIds: ["prog_1", "prog_2"],
    enrolledPrograms: [
      { programId: "prog_1", deliveryType: "PRIVATE_MENTORSHIP", tutorId: "tutor_from_prog_1", tutorPayoutRate: 20_000 },
      { programId: "prog_2", deliveryType: "PRIVATE_MENTORSHIP" }, // No programme-specific tutor!
    ],
  };
  const multiDecision = resolveAuthoritativeTutorAllocation({
    programId: "prog_2",
    paidAmount: 80_000,
    studentDoc: legacyMultiStudent,
    knownEnrolmentCount: 2,
  });
  assert.equal(multiDecision.decision, "NO_VALID_PRIVATE_TUTOR");
  assert.equal(multiDecision.requiresAdminReview, true);
  assert.equal(multiDecision.totalAllocatedAmount, 0);
  assert.equal(multiDecision.allocations.length, 0);

  // 10C. School-funded payments are completely excluded from programme/private splits
  const schoolDecision = resolveAuthoritativeTutorAllocation({
    isSchoolPayment: true,
    billingSource: "SCHOOL_FUNDED",
    programId: "prog_legacy_1",
    paidAmount: 250_000,
    studentDoc: legacySingleStudent,
    publicGroupTutorAssignments: [{ tutorId: "tutor_a", tutorName: "Tutor A", percentage: 50 }],
  });
  assert.equal(schoolDecision.decision, "SCHOOL_EXCLUDED");
  assert.equal(schoolDecision.requiresAdminReview, false);
  assert.equal(schoolDecision.totalAllocatedAmount, 0);
  assert.equal(schoolDecision.allocations.length, 0);

  // 10D. Summary report cleanly separates public group, private mentorship, and school/direct totals
  const report = summarizeProgrammeTutorEarnings({
    programs: [
      {
        id: "prog_1",
        title: "Web Dev",
        fee: 100_000,
        tutorAssignments: [{ tutorId: "t1", tutorName: "T1", percentage: 40 }],
      },
    ],
    earnings: [
      {
        id: "e1",
        paymentReference: "REF1",
        programId: "prog_1",
        programTitle: "Web Dev",
        tutorId: "t1",
        tutorName: "T1",
        grossPaymentAmount: 100_000,
        percentage: 40,
        earningAmount: 40_000,
        allocationModel: "PUBLIC_GROUP_PERCENTAGE",
        payoutMethod: "PERCENTAGE",
        deliveryMode: "PUBLIC_GROUP",
        status: "APPROVED",
      },
      {
        id: "e2",
        paymentReference: "REF2",
        programId: "prog_1",
        programTitle: "Web Dev",
        studentId: "s9",
        studentName: "Private Student",
        tutorId: "t2",
        tutorName: "T2",
        grossPaymentAmount: 100_000,
        percentage: 0,
        configuredPayoutRate: 25_000,
        earningAmount: 25_000,
        allocationModel: "PRIVATE_FIXED_CYCLE",
        payoutMethod: "FIXED_PER_CYCLE",
        deliveryMode: "PRIVATE_MENTORSHIP",
        billingCycle: "monthly",
        status: "APPROVED",
      },
    ],
    legacyPayments: [
      { id: "REF1", reference: "REF1", status: "PAID", amount: 100_000, programmeTutorEarningsAllocated: true },
      { id: "REF2", reference: "REF2", status: "PAID", amount: 100_000, programmeTutorEarningsAllocated: true },
      { id: "SCH1", reference: "SCH1", status: "PAID", amount: 150_000, tutorId: "t3", tutorName: "School Tutor" },
      { id: "HOLD1", reference: "HOLD1", status: "PAID", amount: 90_000, tutorAllocationStatus: "REQUIRES_ADMIN_REVIEW", unallocatedTutorFundsHeld: true },
    ],
  });

  assert.equal(report.publicGroupProgrammeTotal, 40_000);
  assert.equal(report.privateMentorshipTotal, 25_000);
  assert.equal(report.programmeBasedTotal, 65_000);
  assert.equal(report.schoolBasedAndDirectTotal, 150_000);
  assert.equal(report.pendingReviewPaymentsCount, 1);

  // Verify billing cycle key helper & explicit delivery mode helper behave deterministically
  assert.equal(
    buildBillingCycleKey({ billingCycle: "monthly", paidAt: "2026-05-12T00:00:00Z" }),
    "monthly_2026-05"
  );
  assert.equal(
    resolveAuthoritativeDeliveryMode({ explicitDeliveryMode: "Online" }),
    "AMBIGUOUS"
  );
  assert.equal(
    resolvePrivateEnrolmentTutorAssignment({
      programmeEnrollment: { tutorId: "t1", tutorExplicitlyUnassigned: false, tutorAssignmentStatus: "INACTIVE" },
    }),
    null
  );
});

// ---------------------------------------------------------------------------
// TEST 11: Multi-Tutor Assignment Under the Same Child & Programme
// ---------------------------------------------------------------------------
test("Test 11: Multi-tutor assignment on one child credits all co-tutors accurately across full & partial payments", async () => {
  // 11A. Pure normalization & formatting helpers deduplicate & ignore placeholders
  const normalized = normalizeEnrolmentTutorEntries([
    { tutorId: "tutor_lead", tutorName: "Lead Tutor", payoutRate: 15_000, roleLabel: "Lead" },
    { tutorId: "tutor_co", tutorName: "Co-Tutor", payoutRate: 10_000, roleLabel: "Practical" },
    { tutorId: "tutor_lead", tutorName: "Duplicate Lead", payoutRate: 99_000 },
    { tutorId: "unassigned", tutorName: "Placeholder", payoutRate: 5_000 },
  ]);
  assert.equal(normalized.length, 2);
  assert.equal(normalized[0].tutorId, "tutor_lead");
  assert.equal(normalized[1].tutorId, "tutor_co");
  assert.equal(formatAssignedTutorsDisplay(normalized), "Lead Tutor, Co-Tutor");

  // 11B. Persisting 2 tutors via updateProgrammeEnrollmentTutorAssignment preserves Programme 2
  const db = createMockFirestore({
    users: {
      tutor_a: { name: "CM John", email: "john@jaystarbliss.com" },
      tutor_b: { name: "Jane Doe", email: "jane@jaystarbliss.com" },
      tutor_other: { name: "Other Tutor", email: "other@jaystarbliss.com" },
    },
    programs: {
      prog_dev: { title: "Developers — Early Stage" },
      prog_design: { title: "Design Track" },
    },
    individualStudents: {
      stu_multi_tutor: {
        fullName: "Ada Learner",
        currentBillableProgramId: "prog_dev",
        enrolledPrograms: [
          { programId: "prog_dev", programTitle: "Developers — Early Stage", deliveryType: "PRIVATE_MENTORSHIP" },
          {
            programId: "prog_design",
            programTitle: "Design Track",
            deliveryType: "PRIVATE_MENTORSHIP",
            tutorId: "tutor_other",
            tutorName: "Other Tutor",
            tutorPayoutRate: 12_000,
          },
        ],
      },
    },
    programme_enrollments: {
      enr_dev: {
        studentDocId: "stu_multi_tutor",
        programId: "prog_dev",
        programTitle: "Developers — Early Stage",
        deliveryType: "PRIVATE_MENTORSHIP",
        agreedFee: 35_000,
      },
    },
    payments: {
      PAY_MULTI_FULL: { amount: 35_000, baseAmount: 35_000, status: "PAID" },
      PAY_MULTI_PART_1: { amount: 17_500, baseAmount: 17_500, status: "PARTIALLY_PAID" },
      PAY_MULTI_PART_2: { amount: 17_500, baseAmount: 17_500, status: "PAID" },
      PAY_MULTI_OVER: { amount: 10_000, baseAmount: 10_000, status: "PAID" },
    },
  });

  const updated = await updateProgrammeEnrollmentTutorAssignment(db, {
    studentId: "stu_multi_tutor",
    programmeEnrollmentId: "enr_dev",
    programId: "prog_dev",
    programTitle: "Developers — Early Stage",
    deliveryType: "PRIVATE_MENTORSHIP",
    tutorId: "tutor_a",
    tutorAssignments: [
      { tutorId: "tutor_a", payoutRate: 15_000, roleLabel: "Lead" },
      { tutorId: "tutor_b", payoutRate: 10_000, roleLabel: "Practical" },
    ],
    billingCycle: "monthly",
    actorUid: "admin_1",
  });

  assert.equal(updated.updated, true);
  assert.equal(updated.tutorId, "tutor_a");
  assert.equal(updated.tutorName, "CM John, Jane Doe");
  assert.equal(updated.tutorPayoutRate, 25_000);
  assert.deepEqual(updated.assignedTutorIds, ["tutor_a", "tutor_b"]);
  assert.equal(updated.privateTutorAssignments.length, 2);

  // Student doc unioned assignedTutorIds includes BOTH co-tutors PLUS Programme 2's tutor for Firestore rules access
  const stuAfter = db._getDoc("individualStudents", "stu_multi_tutor");
  assert.deepEqual(
    [...(stuAfter?.assignedTutorIds || [])].sort(),
    ["tutor_a", "tutor_b", "tutor_other"]
  );
  // Programme 2 remains untouched
  const prog2Entry = (stuAfter?.enrolledPrograms || []).find((e) => e.programId === "prog_design");
  assert.equal(prog2Entry?.tutorId, "tutor_other");
  assert.equal(prog2Entry?.tutorPayoutRate, 12_000);

  // resolvePrivateEnrolmentTutorAssignments returns both tutors for prog_dev
  const resolvedList = resolvePrivateEnrolmentTutorAssignments({
    programmeEnrollment: db._getDoc("programme_enrollments", "enr_dev"),
    studentDoc: stuAfter,
    programId: "prog_dev",
  });
  assert.equal(resolvedList.length, 2);
  assert.equal(resolvedList[0].tutorId, "tutor_a");
  assert.equal(resolvedList[0].payoutRate, 15_000);
  assert.equal(resolvedList[1].tutorId, "tutor_b");
  assert.equal(resolvedList[1].payoutRate, 10_000);

  // 11C. Full ₦35,000 payment credits Tutor A ₦15,000 + Tutor B ₦10,000; platform retains ₦10,000
  const fullAlloc = await allocateProgrammeTutorEarningsForPayment(db, {
    paymentReference: "PAY_MULTI_FULL",
    programmeEnrollmentId: "enr_dev",
    programId: "prog_dev",
    studentId: "stu_multi_tutor",
    paidAmount: 35_000,
    contractAmount: 35_000,
    paidAt: "2026-07-05T10:00:00.000Z",
    paymentSource: "PAYSTACK_VERIFY",
  });
  assert.equal(fullAlloc.allocated, true);
  assert.equal(fullAlloc.createdCount, 2);
  assert.equal(fullAlloc.totalAllocatedAmount, 25_000);
  assert.equal(fullAlloc.platformRetainedAmount, 10_000);
  assert.equal(db._getDoc("staffWallets", "tutor_a")?.availableBalance, 15_000);
  assert.equal(db._getDoc("staffWallets", "tutor_b")?.availableBalance, 10_000);

  // 11D. Two 50% instalments in a fresh cycle (August 2026) proportionally split and cap cleanly
  const part1 = await allocateProgrammeTutorEarningsForPayment(db, {
    paymentReference: "PAY_MULTI_PART_1",
    programmeEnrollmentId: "enr_dev",
    programId: "prog_dev",
    studentId: "stu_multi_tutor",
    paidAmount: 17_500,
    contractAmount: 35_000,
    paidAt: "2026-08-05T10:00:00.000Z",
    paymentSource: "ADMIN_MANUAL",
  });
  assert.equal(part1.allocated, true);
  assert.equal(part1.createdCount, 2);
  assert.equal(part1.totalAllocatedAmount, 12_500);
  assert.equal(part1.platformRetainedAmount, 5_000);
  assert.equal(db._getDoc("staffWallets", "tutor_a")?.availableBalance, 22_500);
  assert.equal(db._getDoc("staffWallets", "tutor_b")?.availableBalance, 15_000);

  const part2 = await allocateProgrammeTutorEarningsForPayment(db, {
    paymentReference: "PAY_MULTI_PART_2",
    programmeEnrollmentId: "enr_dev",
    programId: "prog_dev",
    studentId: "stu_multi_tutor",
    paidAmount: 17_500,
    contractAmount: 35_000,
    paidAt: "2026-08-15T10:00:00.000Z",
    paymentSource: "ADMIN_MANUAL",
  });
  assert.equal(part2.allocated, true);
  assert.equal(part2.totalAllocatedAmount, 12_500);
  assert.equal(db._getDoc("staffWallets", "tutor_a")?.availableBalance, 30_000);
  assert.equal(db._getDoc("staffWallets", "tutor_b")?.availableBalance, 20_000);

  // 3rd payment in the same August cycle hits both tutors' cycle caps (₦0 allocated)
  const over = await allocateProgrammeTutorEarningsForPayment(db, {
    paymentReference: "PAY_MULTI_OVER",
    programmeEnrollmentId: "enr_dev",
    programId: "prog_dev",
    studentId: "stu_multi_tutor",
    paidAmount: 10_000,
    contractAmount: 35_000,
    paidAt: "2026-08-25T10:00:00.000Z",
    paymentSource: "ADMIN_MANUAL",
  });
  assert.equal(over.allocated, false);
  assert.equal(over.totalAllocatedAmount, 0);
  assert.equal(db._getDoc("staffWallets", "tutor_a")?.availableBalance, 30_000);
  assert.equal(db._getDoc("staffWallets", "tutor_b")?.availableBalance, 20_000);

  // 11E. Cash-safety cap: if combined configured rates exceed payment cash, payouts scale down so platformRetainedAmount >= 0
  const cashCapDecision = resolveAuthoritativeTutorAllocation({
    programId: "prog_dev",
    paidAmount: 10_000,
    contractAmount: 10_000,
    programmeEnrollment: {
      deliveryType: "PRIVATE_MENTORSHIP",
      privateTutorAssignments: [
        { tutorId: "tutor_a", tutorName: "CM John", payoutRate: 15_000 },
        { tutorId: "tutor_b", tutorName: "Jane Doe", payoutRate: 10_000 },
      ],
    },
  });
  assert.equal(cashCapDecision.decision, "PRIVATE_MENTORSHIP");
  assert.equal(cashCapDecision.totalAllocatedAmount, 10_000);
  assert.equal(cashCapDecision.platformRetainedAmount, 0);
  assert.equal(cashCapDecision.allocations.length, 2);
  assert.equal(cashCapDecision.allocations[0].earningAmount, 6_000);
  assert.equal(cashCapDecision.allocations[1].earningAmount, 4_000);
});

// ---------------------------------------------------------------------------
// TEST 12: Multi-Tutor UI & Backend Integration Guards
// ---------------------------------------------------------------------------
test("Test 12: Multi-tutor configuration is integrated across Parent Billing UI and backend handlers", () => {
  const root = process.cwd();
  const tuitionModal = fs.readFileSync(
    path.join(root, "src/components/portal/ParentTuitionModal.tsx"),
    "utf8"
  );
  const studentSetup = fs.readFileSync(
    path.join(root, "src/components/admin/billing/StudentProgrammeSetup.tsx"),
    "utf8"
  );
  const parentWorkspace = fs.readFileSync(
    path.join(root, "src/components/admin/billing/ParentAccountWorkspace.tsx"),
    "utf8"
  );
  const billingAdmin = fs.readFileSync(
    path.join(root, "netlify/functions/billing-admin.ts"),
    "utf8"
  );
  const billingFallback = fs.readFileSync(
    path.join(root, "src/lib/billingFirestoreFallback.ts"),
    "utf8"
  );

  for (const [label, src] of [
    ["ParentTuitionModal", tuitionModal],
    ["StudentProgrammeSetup", studentSetup],
    ["ParentAccountWorkspace", parentWorkspace],
  ]) {
    assert.ok(src.includes("Add Another Tutor"), `${label} must provide Add Another Tutor control`);
    assert.ok(src.includes("tutorAssignments"), `${label} must send tutorAssignments to backend`);
  }
  assert.ok(billingAdmin.includes("body.tutorAssignments"), "billing-admin must accept tutorAssignments");
  assert.ok(billingFallback.includes("body.tutorAssignments"), "billingFirestoreFallback must accept tutorAssignments");
});

// ---------------------------------------------------------------------------
// TEST 13: Splitting ONE Programme Between 2 Tutors via % of Parent's Programme Fee
// ---------------------------------------------------------------------------
test("Test 13: Splitting one programme across co-tutors using % of Parent's Programme Fee dynamically tracks fee changes and partial payments", async () => {
  // Pure helper checks
  assert.equal(normalizeTutorPayoutBasis("PERCENTAGE_OF_PROGRAMME_FEE"), "PERCENTAGE_OF_PROGRAMME_FEE");
  assert.equal(normalizeTutorPayoutBasis("FIXED_AMOUNT"), "FIXED_AMOUNT");
  assert.equal(normalizeTutorPayoutBasis("unexpected"), "FIXED_AMOUNT");

  assert.equal(
    resolveEffectiveTutorPayoutRate(
      { payoutBasis: "PERCENTAGE_OF_PROGRAMME_FEE", payoutPercentage: 40, payoutRate: 0 },
      60_000
    ),
    24_000
  );
  assert.equal(
    resolveEffectiveTutorPayoutRate(
      { payoutBasis: "FIXED_AMOUNT", payoutRate: 18_500 },
      60_000
    ),
    18_500
  );

  const db = createMockFirestore({
    users: {
      tutor_lead: { name: "CM John", email: "john@jaystarbliss.com" },
      tutor_co: { name: "Hanna Leigh", email: "hanna@jaystarbliss.com" },
    },
    programs: {
      prog_coding: { title: "Developers — Early Stage" },
    },
    individualStudents: {
      stu_split_pct: {
        fullName: "Shawn Learner",
        currentBillableProgramId: "prog_coding",
        enrolledPrograms: [
          {
            programId: "prog_coding",
            programTitle: "Developers — Early Stage",
            deliveryType: "PRIVATE_MENTORSHIP",
            agreedFee: 60_000,
          },
        ],
      },
    },
    programme_enrollments: {
      enr_split_pct: {
        studentDocId: "stu_split_pct",
        programId: "prog_coding",
        programTitle: "Developers — Early Stage",
        deliveryType: "PRIVATE_MENTORSHIP",
        agreedFee: 60_000,
      },
    },
    payments: {
      PAY_PCT_FULL: { amount: 60_000, baseAmount: 60_000, status: "PAID" },
      PAY_PCT_PART_1: { amount: 30_000, baseAmount: 30_000, status: "PARTIALLY_PAID" },
      PAY_PCT_PART_2: { amount: 30_000, baseAmount: 30_000, status: "PAID" },
      PAY_PCT_RAISED: { amount: 80_000, baseAmount: 80_000, status: "PAID" },
    },
  });

  // Save 40% + 25% split anchored to parent's ₦60,000 fee
  const saved = await updateProgrammeEnrollmentTutorAssignment(db, {
    studentId: "stu_split_pct",
    programmeEnrollmentId: "enr_split_pct",
    programId: "prog_coding",
    programTitle: "Developers — Early Stage",
    deliveryType: "PRIVATE_MENTORSHIP",
    programmeAgreedFee: 60_000,
    tutorAssignments: [
      {
        tutorId: "tutor_lead",
        payoutBasis: "PERCENTAGE_OF_PROGRAMME_FEE",
        payoutPercentage: 40,
        payoutRate: 0,
        roleLabel: "Lead",
      },
      {
        tutorId: "tutor_co",
        payoutBasis: "PERCENTAGE_OF_PROGRAMME_FEE",
        payoutPercentage: 25,
        payoutRate: 0,
        roleLabel: "Practical",
      },
    ],
    billingCycle: "monthly",
    actorUid: "admin_1",
  });

  assert.equal(saved.updated, true);
  assert.equal(saved.tutorPayoutRate, 39_000); // 40% (24k) + 25% (15k)
  assert.equal(saved.privateTutorAssignments[0].payoutBasis, "PERCENTAGE_OF_PROGRAMME_FEE");
  assert.equal(saved.privateTutorAssignments[0].payoutPercentage, 40);
  assert.equal(saved.privateTutorAssignments[0].payoutRate, 24_000);
  assert.equal(saved.privateTutorAssignments[1].payoutPercentage, 25);
  assert.equal(saved.privateTutorAssignments[1].payoutRate, 15_000);

  // Full ₦60,000 payment → Tutor Lead ₦24,000 (40%), Tutor Co ₦15,000 (25%), Platform retains ₦21,000
  const fullRes = await allocateProgrammeTutorEarningsForPayment(db, {
    paymentReference: "PAY_PCT_FULL",
    programmeEnrollmentId: "enr_split_pct",
    programId: "prog_coding",
    studentId: "stu_split_pct",
    paidAmount: 60_000,
    contractAmount: 60_000,
    paidAt: "2026-09-05T10:00:00.000Z",
    paymentSource: "PAYSTACK_VERIFY",
  });
  assert.equal(fullRes.allocated, true);
  assert.equal(fullRes.totalAllocatedAmount, 39_000);
  assert.equal(fullRes.platformRetainedAmount, 21_000);
  assert.equal(db._getDoc("staffWallets", "tutor_lead")?.availableBalance, 24_000);
  assert.equal(db._getDoc("staffWallets", "tutor_co")?.availableBalance, 15_000);

  const ledgerFull = db._getAll("programmeTutorEarnings").filter((r) => r.paymentReference === "PAY_PCT_FULL");
  assert.equal(ledgerFull.length, 2);
  const leadLedger = ledgerFull.find((r) => r.tutorId === "tutor_lead");
  const coLedger = ledgerFull.find((r) => r.tutorId === "tutor_co");
  assert.equal(leadLedger?.payoutMethod, "PERCENTAGE");
  assert.equal(leadLedger?.percentage, 40);
  assert.equal(coLedger?.payoutMethod, "PERCENTAGE");
  assert.equal(coLedger?.percentage, 25);

  // Two 50% partial instalments in October 2026 → ₦12,000 + ₦7,500 each instalment, capping at ₦24,000 + ₦15,000
  const p1 = await allocateProgrammeTutorEarningsForPayment(db, {
    paymentReference: "PAY_PCT_PART_1",
    programmeEnrollmentId: "enr_split_pct",
    programId: "prog_coding",
    studentId: "stu_split_pct",
    paidAmount: 30_000,
    contractAmount: 60_000,
    paidAt: "2026-10-05T10:00:00.000Z",
    paymentSource: "ADMIN_MANUAL",
  });
  assert.equal(p1.totalAllocatedAmount, 19_500);
  assert.equal(db._getDoc("staffWallets", "tutor_lead")?.availableBalance, 36_000);
  assert.equal(db._getDoc("staffWallets", "tutor_co")?.availableBalance, 22_500);

  const p2 = await allocateProgrammeTutorEarningsForPayment(db, {
    paymentReference: "PAY_PCT_PART_2",
    programmeEnrollmentId: "enr_split_pct",
    programId: "prog_coding",
    studentId: "stu_split_pct",
    paidAmount: 30_000,
    contractAmount: 60_000,
    paidAt: "2026-10-15T10:00:00.000Z",
    paymentSource: "ADMIN_MANUAL",
  });
  assert.equal(p2.totalAllocatedAmount, 19_500);
  assert.equal(db._getDoc("staffWallets", "tutor_lead")?.availableBalance, 48_000);
  assert.equal(db._getDoc("staffWallets", "tutor_co")?.availableBalance, 30_000);

  // Dynamic fee sync: parent's agreed fee rises to ₦80,000 in November → percentage entries resolve to ₦32,000 + ₦20,000 automatically!
  await db.collection("programme_enrollments").doc("enr_split_pct").set({ agreedFee: 80_000 }, { merge: true });
  const raisedRes = await allocateProgrammeTutorEarningsForPayment(db, {
    paymentReference: "PAY_PCT_RAISED",
    programmeEnrollmentId: "enr_split_pct",
    programId: "prog_coding",
    studentId: "stu_split_pct",
    paidAmount: 80_000,
    contractAmount: 80_000,
    paidAt: "2026-11-05T10:00:00.000Z",
    paymentSource: "PAYSTACK_VERIFY",
  });
  assert.equal(raisedRes.allocated, true);
  assert.equal(raisedRes.totalAllocatedAmount, 52_000); // 40% (32k) + 25% (20k)
  assert.equal(raisedRes.platformRetainedAmount, 28_000);
  assert.equal(db._getDoc("staffWallets", "tutor_lead")?.availableBalance, 80_000);
  assert.equal(db._getDoc("staffWallets", "tutor_co")?.availableBalance, 50_000);
});

// ---------------------------------------------------------------------------
// TEST 14: Same Child on TWO Different Programmes with Separate Tutors & Parent Fees
// ---------------------------------------------------------------------------
test("Test 14: Same child enrolled in two different programmes keeps each programme's parent fee and tutor payout strictly isolated", async () => {
  const db = createMockFirestore({
    users: {
      tutor_john: { name: "CM John", email: "john@jaystarbliss.com" },
      tutor_co_a: { name: "Co Mentor A", email: "coa@jaystarbliss.com" },
      tutor_hanna: { name: "Hanna Leigh", email: "hanna@jaystarbliss.com" },
    },
    programs: {
      prog_a: { title: "Developers — Early Stage" },
      prog_b: { title: "UI/UX Design Track" },
    },
    individualStudents: {
      stu_two_progs: {
        fullName: "Shawn Torru",
        selectedProgramIds: ["prog_a", "prog_b"],
        enrolledPrograms: [
          {
            programId: "prog_a",
            programTitle: "Developers — Early Stage",
            programmeEnrollmentId: "enr_prog_a",
            deliveryType: "PRIVATE_MENTORSHIP",
            agreedFee: 35_000,
          },
          {
            programId: "prog_b",
            programTitle: "UI/UX Design Track",
            programmeEnrollmentId: "enr_prog_b",
            deliveryType: "PRIVATE_MENTORSHIP",
            agreedFee: 50_000,
          },
        ],
      },
    },
    programme_enrollments: {
      enr_prog_a: {
        studentDocId: "stu_two_progs",
        programId: "prog_a",
        programTitle: "Developers — Early Stage",
        deliveryType: "PRIVATE_MENTORSHIP",
        agreedFee: 35_000,
      },
      enr_prog_b: {
        studentDocId: "stu_two_progs",
        programId: "prog_b",
        programTitle: "UI/UX Design Track",
        deliveryType: "PRIVATE_MENTORSHIP",
        agreedFee: 50_000,
      },
    },
    payments: {
      PAY_PROG_A: { amount: 35_000, baseAmount: 35_000, status: "PAID" },
      PAY_PROG_B: { amount: 50_000, baseAmount: 50_000, status: "PAID" },
      PAY_PROG_A_SPLIT: { amount: 35_000, baseAmount: 35_000, status: "PAID" },
    },
  });

  // Assign Programme A (₦35,000) to CM John @ fixed ₦20,000
  await updateProgrammeEnrollmentTutorAssignment(db, {
    studentId: "stu_two_progs",
    programmeEnrollmentId: "enr_prog_a",
    programId: "prog_a",
    programTitle: "Developers — Early Stage",
    deliveryType: "PRIVATE_MENTORSHIP",
    programmeAgreedFee: 35_000,
    tutorAssignments: [
      { tutorId: "tutor_john", payoutBasis: "FIXED_AMOUNT", payoutRate: 20_000 },
    ],
    actorUid: "admin_1",
  });

  // Assign Programme B (₦50,000) to Hanna Leigh @ 60% of parent's ₦50,000 fee (= ₦30,000)
  await updateProgrammeEnrollmentTutorAssignment(db, {
    studentId: "stu_two_progs",
    programmeEnrollmentId: "enr_prog_b",
    programId: "prog_b",
    programTitle: "UI/UX Design Track",
    deliveryType: "PRIVATE_MENTORSHIP",
    programmeAgreedFee: 50_000,
    tutorAssignments: [
      {
        tutorId: "tutor_hanna",
        payoutBasis: "PERCENTAGE_OF_PROGRAMME_FEE",
        payoutPercentage: 60,
        payoutRate: 0,
      },
    ],
    actorUid: "admin_1",
  });

  // Verify Programme A still has CM John @ ₦20,000 and Programme B has Hanna @ ₦30,000 (60%)
  assert.equal(db._getDoc("programme_enrollments", "enr_prog_a")?.tutorId, "tutor_john");
  assert.equal(db._getDoc("programme_enrollments", "enr_prog_a")?.tutorPayoutRate, 20_000);
  assert.equal(db._getDoc("programme_enrollments", "enr_prog_b")?.tutorId, "tutor_hanna");
  assert.equal(db._getDoc("programme_enrollments", "enr_prog_b")?.tutorPayoutRate, 30_000);

  // Payment for Programme A credits ONLY CM John ₦20,000 (₦0 to Hanna)
  const allocA = await allocateProgrammeTutorEarningsForPayment(db, {
    paymentReference: "PAY_PROG_A",
    programmeEnrollmentId: "enr_prog_a",
    programId: "prog_a",
    studentId: "stu_two_progs",
    paidAmount: 35_000,
    contractAmount: 35_000,
    paidAt: "2026-09-05T10:00:00.000Z",
    paymentSource: "PAYSTACK_VERIFY",
  });
  assert.equal(allocA.totalAllocatedAmount, 20_000);
  assert.equal(allocA.platformRetainedAmount, 15_000);
  assert.equal(db._getDoc("staffWallets", "tutor_john")?.availableBalance, 20_000);
  assert.equal(db._getDoc("staffWallets", "tutor_hanna")?.availableBalance ?? 0, 0);

  // Payment for Programme B credits ONLY Hanna Leigh ₦30,000 (CM John stays at ₦20,000)
  const allocB = await allocateProgrammeTutorEarningsForPayment(db, {
    paymentReference: "PAY_PROG_B",
    programmeEnrollmentId: "enr_prog_b",
    programId: "prog_b",
    studentId: "stu_two_progs",
    paidAmount: 50_000,
    contractAmount: 50_000,
    paidAt: "2026-09-05T10:05:00.000Z",
    paymentSource: "PAYSTACK_VERIFY",
  });
  assert.equal(allocB.totalAllocatedAmount, 30_000);
  assert.equal(allocB.platformRetainedAmount, 20_000);
  assert.equal(db._getDoc("staffWallets", "tutor_john")?.availableBalance, 20_000);
  assert.equal(db._getDoc("staffWallets", "tutor_hanna")?.availableBalance, 30_000);

  // Combined case: split Programme A between 2 tutors (₦12k + ₦8k) without touching Programme B (Hanna ₦30k)
  await updateProgrammeEnrollmentTutorAssignment(db, {
    studentId: "stu_two_progs",
    programmeEnrollmentId: "enr_prog_a",
    programId: "prog_a",
    programTitle: "Developers — Early Stage",
    deliveryType: "PRIVATE_MENTORSHIP",
    programmeAgreedFee: 35_000,
    tutorAssignments: [
      { tutorId: "tutor_john", payoutBasis: "FIXED_AMOUNT", payoutRate: 12_000, roleLabel: "Lead" },
      { tutorId: "tutor_co_a", payoutBasis: "FIXED_AMOUNT", payoutRate: 8_000, roleLabel: "Lab" },
    ],
    actorUid: "admin_1",
  });

  // Programme B untouched
  assert.equal(db._getDoc("programme_enrollments", "enr_prog_b")?.tutorId, "tutor_hanna");
  assert.equal(db._getDoc("programme_enrollments", "enr_prog_b")?.tutorPayoutRate, 30_000);

  // October renewal on Programme A splits ₦12k + ₦8k cleanly; Hanna untouched at ₦30k
  const allocASplit = await allocateProgrammeTutorEarningsForPayment(db, {
    paymentReference: "PAY_PROG_A_SPLIT",
    programmeEnrollmentId: "enr_prog_a",
    programId: "prog_a",
    studentId: "stu_two_progs",
    paidAmount: 35_000,
    contractAmount: 35_000,
    paidAt: "2026-10-05T10:00:00.000Z",
    paymentSource: "PAYSTACK_VERIFY",
  });
  assert.equal(allocASplit.totalAllocatedAmount, 20_000);
  assert.equal(db._getDoc("staffWallets", "tutor_john")?.availableBalance, 32_000);
  assert.equal(db._getDoc("staffWallets", "tutor_co_a")?.availableBalance, 8_000);
  assert.equal(db._getDoc("staffWallets", "tutor_hanna")?.availableBalance, 30_000);
});

// ---------------------------------------------------------------------------
// TEST 15: Multi-Programme Helper & Per-Programme Fee-Anchored UI/Backend Guards
// ---------------------------------------------------------------------------
test("Test 15: resolveActiveBillableProgrammesFromSeriesState returns all active programmes and UI/backend wire per-programme fee-anchored payouts", () => {
  const active = resolveActiveBillableProgrammesFromSeriesState({
    seriesPathways: [
      {
        seriesId: "ser_dev",
        seriesTitle: "Developers Series",
        isMultiStageSeries: true,
        totalStages: 2,
        currentStage: {
          programId: "prog_dev_1",
          title: "Developers — Early Stage",
          order: 1,
          fee: 35_000,
          status: "CURRENT",
        },
        orderedStages: [
          { programId: "prog_dev_1", title: "Developers — Early Stage", order: 1, fee: 35_000, status: "CURRENT" },
          { programId: "prog_dev_2", title: "Developers — Mid Stage", order: 2, fee: 45_000, status: "UPCOMING" },
        ],
      },
    ],
    standaloneStages: [
      { programId: "prog_design", title: "UI/UX Design Track", order: 1, fee: 50_000, status: "CURRENT" },
      { programId: "prog_done", title: "Completed Scratch", order: 1, fee: 20_000, status: "COMPLETED" },
    ],
  });

  assert.equal(active.length, 2);
  assert.deepEqual(
    active.map((p) => p.programId),
    ["prog_dev_1", "prog_design"]
  );
  assert.equal(active[0].catalogFee, 35_000);
  assert.equal(active[1].catalogFee, 50_000);
  assert.equal(active[0].isMultiStageSeries, true);
  assert.equal(active[1].isMultiStageSeries, false);

  const root = process.cwd();
  const files = [
    ["StudentProgrammeSetup", "src/components/admin/billing/StudentProgrammeSetup.tsx"],
    ["ParentAccountWorkspace", "src/components/admin/billing/ParentAccountWorkspace.tsx"],
    ["ParentTuitionModal", "src/components/portal/ParentTuitionModal.tsx"],
    ["billing-admin", "netlify/functions/billing-admin.ts"],
    ["billingFirestoreFallback", "src/lib/billingFirestoreFallback.ts"],
  ];

  for (const [label, relPath] of files) {
    const src = fs.readFileSync(path.join(root, relPath), "utf8");
    assert.ok(src.includes("payoutBasis"), `${label} must support payoutBasis (fixed vs % of programme fee)`);
    assert.ok(src.includes("payoutPercentage"), `${label} must support payoutPercentage`);
    assert.ok(src.includes("programmeAgreedFee"), `${label} must anchor tutor payouts to programmeAgreedFee`);
  }
});

// ---------------------------------------------------------------------------
// TEST 16: New Programme Enrollment Inherits Active Paid Cycle Coverage & UI Save Ordering Guards
// ---------------------------------------------------------------------------
test("Test 16: Creating a new programme_enrollments doc for an already-PAID student preserves PAID coverage and UI save flows run tutor assignment first", async () => {
  const db = createMockFirestore({
    users: {
      tutor_john: { name: "CM JOHN", email: "john@jaystarbliss.com" },
      tutor_hanna: { name: "Hanna Leigh", email: "hanna@jaystarbliss.com" },
    },
    programs: {
      prog_dev: { title: "Developers — Early Stage", price: 35_000 },
      prog_design: { title: "UI/UX Design Track", price: 50_000 },
    },
    individualStudents: {
      stu_paid_multi: {
        fullName: "Shawn Torru",
        parentId: "parent_torru",
        programId: "prog_dev",
        currentBillableProgramId: "prog_dev",
        paymentStatus: "PAID",
        remainingBalance: 0,
        paidThrough: "2027-02-02T23:59:59.000Z",
        nextDueDate: "2027-02-02T00:00:00.000Z",
        enrolledPrograms: [
          {
            programId: "prog_dev",
            programTitle: "Developers — Early Stage",
            agreedFee: 35_000,
            deliveryType: "PRIVATE_MENTORSHIP",
            tutorId: "tutor_john",
            tutorName: "CM JOHN",
            tutorPayoutRate: 20_000,
            paymentStatus: "PAID",
            remainingBalance: 0,
            paidThrough: "2027-02-02T23:59:59.000Z",
          },
          {
            programId: "prog_design",
            programTitle: "UI/UX Design Track",
            agreedFee: 50_000,
            deliveryType: "PRIVATE_MENTORSHIP",
          },
        ],
      },
    },
  });

  // Programme 2 has no programme_enrollments doc yet; assigning tutor creates it cleanly without flipping PAID status
  const res = await updateProgrammeEnrollmentTutorAssignment(db, {
    studentId: "stu_paid_multi",
    programId: "prog_design",
    programTitle: "UI/UX Design Track",
    deliveryType: "PRIVATE_MENTORSHIP",
    programmeAgreedFee: 50_000,
    tutorAssignments: [
      { tutorId: "tutor_hanna", payoutBasis: "PERCENTAGE_OF_PROGRAMME_FEE", payoutPercentage: 60, roleLabel: "Lead" },
    ],
    billingCycle: "monthly",
    actorUid: "admin_1",
  });

  assert.ok(res.programmeEnrollmentId, "Should return the created programmeEnrollmentId");
  const createdEnr = db._getDoc("programme_enrollments", res.programmeEnrollmentId);
  assert.ok(createdEnr, "New programme_enrollments doc should be created");
  assert.equal(createdEnr.parentId, "parent_torru");
  assert.equal(createdEnr.status, "ACTIVE");
  assert.equal(createdEnr.agreedFee, 50_000);
  assert.equal(createdEnr.tutorId, "tutor_hanna");
  assert.equal(createdEnr.tutorPayoutRate, 30_000);
  assert.equal(createdEnr.paymentStatus, "PAID", "Must inherit PAID status from student active coverage");
  assert.equal(createdEnr.remainingBalance, 0, "Must preserve ₦0 balance when student is paid through future date");
  assert.equal(createdEnr.paidThrough, "2027-02-02T23:59:59.000Z");

  // Programme 1 on individualStudents.enrolledPrograms must remain completely untouched
  const stu = db._getDoc("individualStudents", "stu_paid_multi");
  const prog1 = stu.enrolledPrograms.find((p) => p.programId === "prog_dev");
  const prog2 = stu.enrolledPrograms.find((p) => p.programId === "prog_design");
  assert.equal(prog1.tutorId, "tutor_john");
  assert.equal(prog1.tutorPayoutRate, 20_000);
  assert.equal(prog2.tutorId, "tutor_hanna");
  assert.equal(prog2.tutorPayoutRate, 30_000);
  assert.equal(prog2.programmeEnrollmentId, res.programmeEnrollmentId);

  // Guard save ordering in StudentProgrammeSetup & ParentTuitionModal + multi-tutor support in AdminProgrammeTutorEarningsPanel
  const root = process.cwd();
  const setupSrc = fs.readFileSync(path.join(root, "src/components/admin/billing/StudentProgrammeSetup.tsx"), "utf8");
  const setupTutorIdx = setupSrc.indexOf("action: 'update_programme_tutor_assignment'");
  const setupFeeIdx = setupSrc.indexOf("action: 'update_programme_fee_agreement'");
  assert.ok(setupTutorIdx > 0 && setupFeeIdx > setupTutorIdx, "StudentProgrammeSetup must call update_programme_tutor_assignment BEFORE update_programme_fee_agreement");
  assert.ok(setupSrc.includes("const resolvedEnrId"), "StudentProgrammeSetup must pass resolvedEnrId to subsequent billing actions");

  const modalSrc = fs.readFileSync(path.join(root, "src/components/portal/ParentTuitionModal.tsx"), "utf8");
  const modalTutorIdx = modalSrc.indexOf("action: 'update_programme_tutor_assignment'");
  const modalFeeIdx = modalSrc.indexOf("action: 'update_programme_fee_agreement'");
  assert.ok(modalTutorIdx > 0 && modalFeeIdx > modalTutorIdx, "ParentTuitionModal must call update_programme_tutor_assignment BEFORE update_programme_fee_agreement");
  assert.ok(modalSrc.includes("isMultiProgrammeStudent"), "ParentTuitionModal must guard root student doc writes for multi-programme students");

  const earningsPanelSrc = fs.readFileSync(path.join(root, "src/components/admin/AdminProgrammeTutorEarningsPanel.tsx"), "utf8");
  assert.ok(earningsPanelSrc.includes("Add Another Tutor"), "AdminProgrammeTutorEarningsPanel review modal must support multi-tutor splitting");
  assert.ok(earningsPanelSrc.includes("PERCENTAGE_OF_PROGRAMME_FEE"), "AdminProgrammeTutorEarningsPanel must support % of Parent Fee payout basis");
  assert.ok(earningsPanelSrc.includes("tutorAssignments"), "AdminProgrammeTutorEarningsPanel must forward tutorAssignments during reallocation");

  const rulesSrc = fs.readFileSync(path.join(root, "firestore.rules"), "utf8");
  const enrRulesStart = rulesSrc.indexOf("match /programme_enrollments/{enrollmentId}");
  const enrRulesSnippet = rulesSrc.slice(enrRulesStart, enrRulesStart + 900);
  assert.ok(
    enrRulesSnippet.includes("allow create: if isAnyAdmin() ||"),
    "firestore.rules must allow admins (isAnyAdmin()) to create programme_enrollments documents"
  );
});


