import test from "node:test";
import assert from "node:assert/strict";
import {
  isDeletedOrUnlinkedChildRecord,
  isGhostEnrollmentRequest,
  extractMeetingLinkAndCleanSchedule,
  detectMeetingProviderLabel,
} from "../src/lib/parentChildHelpers.ts";
import {
  resolveProgramAvailabilityStatus,
  isAvailabilityOpenForEnrollment,
} from "../src/lib/programAvailability.ts";
import {
  evaluateSubscriptionState,
  isHistoricalOrNonBillableProgrammeEntry,
  isRecordCurrentlyPaidThrough,
} from "../api/_lib/subscription-core.ts";
import {
  computeManualPaymentValidityPreview,
  computeManualPaymentRecordAndTransition,
} from "../api/_lib/manual-payment-core.ts";

test("Parent child helpers filter deleted/unlinked records and ghost enrollment requests", () => {
  assert.equal(isDeletedOrUnlinkedChildRecord({ status: "DELETED" }), true);
  assert.equal(isDeletedOrUnlinkedChildRecord({ unlinkedFromParent: true }), true);
  assert.equal(isDeletedOrUnlinkedChildRecord({ accountDeleted: true }), true);
  assert.equal(isDeletedOrUnlinkedChildRecord({ status: "ACTIVE", fullName: "Aniebiet Zoe" }), false);

  const emptyIds = new Set();
  assert.equal(isGhostEnrollmentRequest({ status: "approved", childName: "Student" }, emptyIds), true);
  assert.equal(isGhostEnrollmentRequest({ status: "deleted", childName: "Ada" }, emptyIds), true);
  assert.equal(isGhostEnrollmentRequest({ status: "pending", childName: "Ada" }, emptyIds), false);
});

test("Microsoft Teams / meeting link extraction cleans schedule text and detects provider", () => {
  const raw =
    "Saturday & Friday & Sunday from 18:00 to 19:30 • Online Live (https://teams.live.com/meet/9364637252117?p=eWwhfX14CPLCZRebMI)";
  const parsed = extractMeetingLinkAndCleanSchedule(raw);
  assert.equal(
    parsed.meetingUrl,
    "https://teams.live.com/meet/9364637252117?p=eWwhfX14CPLCZRebMI"
  );
  assert.equal(parsed.providerLabel, "Microsoft Teams Live Class");
  assert.equal(parsed.cleanScheduleText.includes("https://"), false);
  assert.equal(detectMeetingProviderLabel("https://meet.google.com/abc-defg-hij"), "Google Meet Live Class");
  assert.equal(extractMeetingLinkAndCleanSchedule("javascript:alert(1)").meetingUrl, null);
});

test("Programme scheduling transitions automatically to COMPLETED past endDate and respects PAUSED", () => {
  const nowMs = Date.parse("2026-06-15T12:00:00Z");

  assert.equal(
    resolveProgramAvailabilityStatus(
      { isPaused: true, sessionStartAt: "2026-06-01", sessionEndAt: "2026-07-01" },
      nowMs
    ),
    "PAUSED"
  );
  assert.equal(
    isAvailabilityOpenForEnrollment(
      { isPaused: true, sessionStartAt: "2026-06-01", sessionEndAt: "2026-07-01" },
      nowMs
    ),
    false
  );

  assert.equal(
    resolveProgramAvailabilityStatus(
      { sessionStartAt: "2026-07-01", sessionEndAt: "2026-08-30" },
      nowMs
    ),
    "UPCOMING"
  );

  assert.equal(
    resolveProgramAvailabilityStatus(
      { sessionStartAt: "2026-04-01", sessionEndAt: "2026-06-01" },
      nowMs
    ),
    "COMPLETED"
  );
  assert.equal(
    isAvailabilityOpenForEnrollment(
      { sessionStartAt: "2026-04-01", sessionEndAt: "2026-06-01" },
      nowMs
    ),
    false
  );

  assert.equal(
    resolveProgramAvailabilityStatus(
      { sessionStartAt: "2026-06-01", sessionEndAt: "2026-08-01" },
      nowMs
    ),
    "ACTIVE"
  );
  assert.equal(
    isAvailabilityOpenForEnrollment(
      { sessionStartAt: "2026-06-01", sessionEndAt: "2026-08-01" },
      nowMs
    ),
    true
  );
});

test("Current-programme-only billing excludes historical/completed/reassigned entries", () => {
  const now = new Date("2026-06-15T12:00:00Z");
  const activeIds = new Set(["prog_current"]);
  const activeNames = new Set(["developers — early stage"]);

  assert.equal(
    isHistoricalOrNonBillableProgrammeEntry(
      { id: "prog_old", name: "Scratch Basics", status: "COMPLETED" },
      activeIds,
      activeNames,
      now
    ),
    true
  );
  assert.equal(
    isHistoricalOrNonBillableProgrammeEntry(
      { id: "prog_old_2", name: "Intro to AI", reassigned: true },
      activeIds,
      activeNames,
      now
    ),
    true
  );
  assert.equal(
    isHistoricalOrNonBillableProgrammeEntry(
      { id: "prog_old_3", name: "Spring Bootcamp", endDate: "2026-05-01" },
      activeIds,
      activeNames,
      now
    ),
    true
  );
  assert.equal(
    isHistoricalOrNonBillableProgrammeEntry(
      { id: "prog_current", name: "Developers — Early Stage", status: "ACTIVE" },
      activeIds,
      activeNames,
      now
    ),
    false
  );
});

test("Manual payment validity preview and confirmed ACTIVE subscription never show false 7-day grace countdown", () => {
  const preview = computeManualPaymentValidityPreview("2026-06-01T00:00:00.000Z", 12);
  assert.equal(preview.durationWeeks, 12);
  assert.equal(preview.durationDays, 84);
  assert.equal(preview.effectiveStartIso.slice(0, 10), "2026-06-01");
  assert.equal(preview.validThroughIso.slice(0, 10), "2026-08-24");

  const manual = computeManualPaymentRecordAndTransition({
    targetType: "PARENT",
    targetId: "parent_1",
    accountName: "Aniebiet Zoe",
    subscriptionId: "parent_parent_1_child_child_1",
    billingResponsibility: "PARENT",
    accountType: "PARENT_CHILD",
    amount: 35000,
    contractAmount: 35000,
    priorAmountPaid: 0,
    paymentMethod: "bank_transfer",
    paymentDate: "2026-06-01T00:00:00.000Z",
    overrideEffectiveStartAt: "2026-06-01T00:00:00.000Z",
    durationWeeks: 12,
    reference: "MAN-TEST-001",
    verifiedByUid: "admin_1",
    verifiedByName: "Finance Admin",
  });

  assert.equal(manual.accessUnlocked, true);
  assert.equal(manual.subscriptionPatch.status, "ACTIVE");
  assert.equal(manual.subscriptionPatch.currentPeriodEndAt?.slice(0, 10), "2026-08-24");

  // 45 days later (well past 28 days, well before Aug 24): MUST still be PAID & ACTIVE with graceDaysRemaining === 0
  const midPeriodNow = new Date("2026-07-16T12:00:00.000Z");
  assert.equal(
    isRecordCurrentlyPaidThrough(
      {
        paymentStatus: "PAID",
        remainingBalance: 0,
        paidThrough: manual.subscriptionPatch.currentPeriodEndAt,
      },
      midPeriodNow
    ),
    true
  );

  const evalMid = evaluateSubscriptionState({
    subscription: {
      id: "parent_parent_1_child_child_1",
      accountType: "PARENT_CHILD",
      accountId: "child_1",
      billingResponsibility: "PARENT",
      status: "ACTIVE",
      amount: 35000,
      amountPaid: 35000,
      remainingBalance: 0,
      currentPeriodStartAt: manual.subscriptionPatch.currentPeriodStartAt,
      currentPeriodEndAt: manual.subscriptionPatch.currentPeriodEndAt,
      nextDueAt: manual.subscriptionPatch.nextDueAt,
      graceEndsAt: manual.subscriptionPatch.graceEndsAt,
    },
    now: midPeriodNow,
  });

  assert.equal(evalMid.status, "ACTIVE");
  assert.equal(evalMid.isLocked, false);
  assert.equal(evalMid.inGracePeriod, false);
  assert.equal(evalMid.graceDaysRemaining, 0);
  assert.equal(evalMid.amountDue, 0);
});
