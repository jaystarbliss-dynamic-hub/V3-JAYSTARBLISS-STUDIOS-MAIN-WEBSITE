import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  collectStudentCompletedStageInfo,
  resolveStudentSeriesBillingState,
  evaluateAutomaticSeriesBillingRollover,
} from "../api/_lib/series-billing-progression.ts";

const FULLSTACK_CATALOG = [
  {
    id: "prog_fullstack",
    title: "Fullstack Developer",
    nodeType: "CONTAINER",
    containerRole: "series",
    progressionRule: "sequential",
    isEnrollable: false,
    order: 1,
    price: 0,
  },
  {
    id: "stage_html_css",
    title: "Stage 1: HTML & CSS Foundations",
    parentProgramId: "prog_fullstack",
    nodeType: "LEAF",
    isEnrollable: true,
    isRequired: true,
    order: 1,
    price: 35000,
    publicGroupPricing: { amount: 35000 },
    privateMentorshipPricing: { amount: 55000 },
  },
  {
    id: "stage_js",
    title: "Stage 2: JavaScript Essentials",
    parentProgramId: "prog_fullstack",
    nodeType: "LEAF",
    isEnrollable: true,
    isRequired: true,
    order: 2,
    price: 45000,
    publicGroupPricing: { amount: 45000 },
    privateMentorshipPricing: { amount: 70000 },
  },
  {
    id: "stage_react",
    title: "Stage 3: React & Fullstack Apps",
    parentProgramId: "prog_fullstack",
    nodeType: "LEAF",
    isEnrollable: true,
    isRequired: true,
    order: 3,
    price: 60000,
    publicGroupPricing: { amount: 60000 },
    privateMentorshipPricing: { amount: 95000 },
  },
  {
    id: "prog_scratch",
    title: "Scratch Creative Coding",
    nodeType: "LEAF",
    isEnrollable: true,
    isRequired: true,
    order: 2,
    price: 25000,
    publicGroupPricing: { amount: 25000 },
  },
];

test("collectStudentCompletedStageInfo unifies tutor progress, prior learning, and admin completed IDs", () => {
  const result = collectStudentCompletedStageInfo({
    student: {
      completedProgramIds: ["stage_js"],
    },
    courseProgressRecords: [
      {
        studentId: "stu_1",
        programId: "stage_html_css",
        status: "COMPLETED",
        lastUpdatedByName: "Coach Tunde",
        completedAt: "2026-09-01T10:00:00.000Z",
      },
    ],
    priorLearningRecords: [
      {
        studentId: "stu_1",
        programId: "prog_scratch",
        status: "APPROVED",
        verifiedAt: "2026-08-15T12:00:00.000Z",
      },
    ],
  });

  assert.equal(result.completedIds.has("stage_html_css"), true);
  assert.equal(result.completedIds.has("stage_js"), true);
  assert.equal(result.completedIds.has("prog_scratch"), true);
  assert.equal(result.tutorCompletedIds.has("stage_html_css"), true);
  assert.equal(result.priorApprovedIds.has("prog_scratch"), true);
  assert.equal(result.adminCompletedIds.has("stage_js"), true);
  assert.equal(result.metaByProgramId.get("stage_html_css")?.source, "TUTOR");
  assert.match(result.metaByProgramId.get("stage_html_css")?.label || "", /Coach Tunde/);
});

test("multi-stage series shows full enrolled series while billing ONLY the current uncompleted stage", () => {
  const res = resolveStudentSeriesBillingState({
    student: {
      id: "stu_1",
      selectedProgramIds: ["prog_fullstack"],
      deliveryType: "PUBLIC_GROUP",
    },
    catalogPrograms: FULLSTACK_CATALOG,
    courseProgressRecords: [
      {
        studentId: "stu_1",
        programId: "stage_html_css",
        status: "COMPLETED",
        lastUpdatedByName: "Coach Ada",
      },
    ],
  });

  assert.ok(res.primarySeriesPathway);
  assert.equal(res.primarySeriesPathway?.seriesTitle, "Fullstack Developer");
  assert.equal(res.primarySeriesPathway?.isMultiStageSeries, true);
  assert.equal(res.primarySeriesPathway?.totalStages, 3);
  assert.equal(res.primarySeriesPathway?.completedCount, 1);

  // Current billable stage MUST be Stage 2 (JavaScript), NEVER Stage 1 (completed) or the container!
  assert.equal(res.primaryBillableStage?.programId, "stage_js");
  assert.equal(res.primaryBillableStage?.title, "Stage 2: JavaScript Essentials");
  assert.equal(res.primaryBillableStage?.fee, 45000);
  assert.equal(res.primarySeriesPathway?.currentStageIndex, 2);

  // Next scheduled stage MUST be Stage 3 (React) with its own fee (60,000)
  assert.equal(res.primarySeriesPathway?.nextStage?.programId, "stage_react");
  assert.equal(res.primarySeriesPathway?.nextStage?.fee, 60000);
});

test("evaluateAutomaticSeriesBillingRollover switches immediately when tutor marks current stage completed", () => {
  const res = resolveStudentSeriesBillingState({
    student: {
      id: "stu_2",
      selectedProgramIds: ["prog_fullstack"],
      currentBillableProgramId: "stage_html_css",
    },
    catalogPrograms: FULLSTACK_CATALOG,
    courseProgressRecords: [
      { studentId: "stu_2", programId: "stage_html_css", status: "COMPLETED" },
    ],
  });

  const rollover = evaluateAutomaticSeriesBillingRollover({
    entryProgramId: "stage_html_css",
    entryIsPaid: true,
    entryPaidThroughIso: "2027-01-01T00:00:00.000Z",
    autoAdvanceEnabled: true,
    seriesResolution: res,
    now: new Date("2026-10-15T12:00:00.000Z"),
  });

  assert.equal(rollover.shouldSwitch, true);
  assert.equal(rollover.reason, "STAGE_COMPLETED");
  assert.equal(rollover.targetStage?.programId, "stage_js");
  assert.equal(rollover.targetStage?.fee, 45000);
  assert.equal(rollover.nextAfterTargetStage?.programId, "stage_react");
});

test("evaluateAutomaticSeriesBillingRollover auto-advances when paid billing cycle arrives", () => {
  const res = resolveStudentSeriesBillingState({
    student: {
      id: "stu_3",
      selectedProgramIds: ["prog_fullstack"],
      completedProgramIds: ["stage_html_css"],
    },
    catalogPrograms: FULLSTACK_CATALOG,
  });

  // Before due date: stays on Stage 2
  const beforeCycle = evaluateAutomaticSeriesBillingRollover({
    entryProgramId: "stage_js",
    entryIsPaid: true,
    entryPaidThroughIso: "2026-11-30T23:59:59.000Z",
    autoAdvanceEnabled: true,
    seriesResolution: res,
    now: new Date("2026-11-15T10:00:00.000Z"),
  });
  assert.equal(beforeCycle.shouldSwitch, false);
  assert.equal(beforeCycle.targetStage?.programId, "stage_js");

  // Once billing cycle date arrives: automatically switches to Stage 3 & ₦60,000 fee!
  const afterCycle = evaluateAutomaticSeriesBillingRollover({
    entryProgramId: "stage_js",
    entryIsPaid: true,
    entryPaidThroughIso: "2026-11-30T23:59:59.000Z",
    autoAdvanceEnabled: true,
    seriesResolution: res,
    now: new Date("2026-12-01T08:00:00.000Z"),
  });
  assert.equal(afterCycle.shouldSwitch, true);
  assert.equal(afterCycle.reason, "BILLING_CYCLE_ARRIVED");
  assert.equal(afterCycle.targetStage?.programId, "stage_react");
  assert.equal(afterCycle.targetStage?.fee, 60000);
});

test("evaluateAutomaticSeriesBillingRollover resolves series container rows to the single current billable stage", () => {
  const res = resolveStudentSeriesBillingState({
    student: {
      id: "stu_4",
      selectedProgramIds: ["prog_fullstack"],
      deliveryType: "PRIVATE_MENTORSHIP",
    },
    catalogPrograms: FULLSTACK_CATALOG,
  });

  const rollover = evaluateAutomaticSeriesBillingRollover({
    entryProgramId: "prog_fullstack",
    entryIsPaid: false,
    autoAdvanceEnabled: true,
    seriesResolution: res,
  });

  assert.equal(rollover.shouldSwitch, true);
  assert.equal(rollover.reason, "SERIES_CONTAINER_RESOLVED");
  assert.equal(rollover.targetStage?.programId, "stage_html_css");
  assert.equal(rollover.targetStage?.fee, 55000);
});

test("billing-admin.ts regression contract: no undeclared actor/amount crashes and all required actions exist", () => {
  const billingAdminSrc = fs.readFileSync(
    path.resolve("netlify/functions/billing-admin.ts"),
    "utf8"
  );

  // Top-level actorName defined before any action branches
  assert.match(billingAdminSrc, /const actorName = String\(/);

  // Broken undeclared `actor?.fullName` and `planOrProgrammeName:` must be gone
  assert.equal(billingAdminSrc.includes("actor?.fullName"), false);
  assert.equal(billingAdminSrc.includes("planOrProgrammeName:"), false);
  assert.equal(billingAdminSrc.includes("portalRes.notificationCreated"), false);

  // Required actions & alias support
  assert.match(billingAdminSrc, /action === "set_programme_billing_source"/);
  assert.match(billingAdminSrc, /action === "update_programme_fee_agreement"/);
  assert.match(billingAdminSrc, /action === "advance_student_series_stage"/);
  assert.match(billingAdminSrc, /action === "record_manual_payment_batch" \|\| action === "record_parent_batch_manual_payment"/);

  // Quota-safe bounded queries for courseProgress and priorLearningRecognitions
  assert.match(billingAdminSrc, /collection\("courseProgress"\)\.where\("studentId", "in", chunk\)\.limit\(100\)/);
  assert.match(billingAdminSrc, /collection\("priorLearningRecognitions"\)\.where\("studentId", "in", chunk\)\.limit\(100\)/);

  // Pass 2b multi-programme backfill in get_account_billing_details
  assert.match(billingAdminSrc, /resolveActiveBillableProgrammesFromSeriesState/);
});

test("multi-programme student: standalone 2nd programme does not inherit 1st multi-stage series pathway", async () => {
  const { resolveActiveBillableProgrammesFromSeriesState } = await import(
    "../api/_lib/series-billing-progression.ts"
  );

  const res = resolveStudentSeriesBillingState({
    student: {
      id: "stu_multi_2",
      selectedProgramIds: ["prog_fullstack", "prog_scratch"],
      deliveryType: "PUBLIC_GROUP",
    },
    catalogPrograms: FULLSTACK_CATALOG,
  });

  // Standalone prog_scratch MUST NOT inherit prog_fullstack's primarySeriesPathway
  const scratchRollover = evaluateAutomaticSeriesBillingRollover({
    entryProgramId: "prog_scratch",
    entryIsPaid: false,
    autoAdvanceEnabled: true,
    seriesResolution: res,
  });
  assert.equal(scratchRollover.pathway, null);
  assert.equal(scratchRollover.shouldSwitch, false);

  // Active billable programmes MUST contain BOTH Stage 1 of Fullstack AND Scratch
  const activeBillable = resolveActiveBillableProgrammesFromSeriesState(res);

  const ids = activeBillable.map((item) => item.programId);
  assert.equal(ids.includes("stage_html_css"), true);
  assert.equal(ids.includes("prog_scratch"), true);
  assert.equal(ids.length, 2);
});

test("security & brand contract: parent temp password handler and billing drawer styling", () => {
  const parentFamilyFn = fs.readFileSync(
    path.resolve("netlify/functions/admin-parent-family.ts"),
    "utf8"
  );
  assert.match(parentFamilyFn, /action === "issue_temp_password"/);
  assert.match(parentFamilyFn, /sha256/);
  assert.match(parentFamilyFn, /forcePasswordReset:\s*true/);
  assert.match(parentFamilyFn, /tempPasswordSingleUse:\s*true/);
  assert.match(parentFamilyFn, /PARENT_TEMP_PASSWORD_ISSUED/);
  assert.match(parentFamilyFn, /Cache-Control":\s*"no-store"/);
  // Must refuse issuing temp passwords to non-parent/admin accounts
  assert.match(parentFamilyFn, /ADMIN/);

  const drawerSrc = fs.readFileSync(
    path.resolve("src/components/admin/AdminAccountBillingDrawer.tsx"),
    "utf8"
  );
  assert.equal(drawerSrc.includes("bg-blue-50/50"), false);
  assert.equal(drawerSrc.includes("bg-emerald-100"), false);
  assert.equal(drawerSrc.includes("bg-amber-100"), false);
  assert.match(drawerSrc, /ParentTempAccessModal/);

  const workspaceSrc = fs.readFileSync(
    path.resolve("src/components/admin/billing/ParentAccountWorkspace.tsx"),
    "utf8"
  );
  assert.match(workspaceSrc, /ParentTempAccessModal/);
  assert.match(workspaceSrc, /Issue Temporary Password/);
});

