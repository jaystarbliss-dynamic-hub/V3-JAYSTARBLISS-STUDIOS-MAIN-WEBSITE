import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  isAdminOnlyNotificationType,
  isNotificationRelevantForUser,
  resolveBroadcastAudienceLabel,
} from "../src/lib/notificationAudience.ts";

test("Admin-only operational notifications NEVER leak to tutors, students, parents, or schools", () => {
  const tutorViewer = {
    uid: "tutor_uid_1",
    role: "TUTOR",
    isAdmin: false,
    isSuperAdmin: false,
  };
  const studentViewer = {
    uid: "student_uid_1",
    role: "STUDENT",
    isAdmin: false,
    isSuperAdmin: false,
  };
  const adminViewer = {
    uid: "admin_uid_1",
    role: "ADMIN",
    isAdmin: true,
    isSuperAdmin: false,
  };
  const superAdminViewer = {
    uid: "super_admin_uid_1",
    role: "SUPER_ADMIN",
    isAdmin: true,
    isSuperAdmin: true,
  };

  // Legacy leaked doc: recipientId='all' with tutor_application or registration type
  const leakedTutorReg = {
    id: "n1",
    title: "New Tutor Application",
    message: "Another tutor just registered",
    type: "tutor_application",
    recipientId: "all",
    recipientType: "all",
  };
  assert.equal(isAdminOnlyNotificationType("tutor_application"), true);
  assert.equal(isNotificationRelevantForUser(leakedTutorReg, tutorViewer), false);
  assert.equal(isNotificationRelevantForUser(leakedTutorReg, studentViewer), false);
  assert.equal(isNotificationRelevantForUser(leakedTutorReg, adminViewer), true);
  assert.equal(isNotificationRelevantForUser(leakedTutorReg, superAdminViewer), true);

  // Properly scoped admin-only notification
  const scopedAdminAlert = {
    id: "n2",
    title: "New School Onboarded",
    type: "school_onboarded",
    recipientId: "all_admins",
    recipientType: "all_admins",
    targetRole: "admin",
  };
  assert.equal(isNotificationRelevantForUser(scopedAdminAlert, tutorViewer), false);
  assert.equal(isNotificationRelevantForUser(scopedAdminAlert, studentViewer), false);
  assert.equal(isNotificationRelevantForUser(scopedAdminAlert, adminViewer), true);

  // Super Admin-only Build Buds identity-link notification must NOT leak to ordinary admin or tutor
  const superAdminAlert = {
    id: "n3",
    title: "New Build Buds Identity-Link Request",
    type: "build_buds_identity_link_request",
    recipientId: "super_admins",
    recipientType: "super_admins",
    targetRole: "super_admin",
  };
  assert.equal(isNotificationRelevantForUser(superAdminAlert, tutorViewer), false);
  assert.equal(isNotificationRelevantForUser(superAdminAlert, adminViewer), false);
  assert.equal(isNotificationRelevantForUser(superAdminAlert, superAdminViewer), true);

  // Direct notification to a tutor still works
  const directTutorNote = {
    id: "n4",
    title: "Class Schedule Updated",
    type: "schedule_update",
    recipientId: "tutor_uid_1",
    recipientType: "specific",
  };
  assert.equal(isNotificationRelevantForUser(directTutorNote, tutorViewer), true);
  assert.equal(isNotificationRelevantForUser(directTutorNote, studentViewer), false);

  // Explicit staff broadcast works for tutors, not students
  const staffBroadcast = {
    id: "n5",
    title: "Staff Meeting Friday",
    type: "announcement",
    recipientId: "all",
    recipientType: "all",
    targetRole: "staff",
  };
  assert.equal(isNotificationRelevantForUser(staffBroadcast, tutorViewer), true);
  assert.equal(isNotificationRelevantForUser(staffBroadcast, studentViewer), false);

  // Explicit universal announcement works for all roles
  const publicAnnouncement = {
    id: "n6",
    title: "Holiday Notice",
    type: "announcement",
    recipientId: "all",
    recipientType: "all",
    targetRole: "all",
  };
  assert.equal(isNotificationRelevantForUser(publicAnnouncement, tutorViewer), true);
  assert.equal(isNotificationRelevantForUser(publicAnnouncement, studentViewer), true);
});

test("Notification audience labels never mislabel admin-only alerts as Universal Broadcast", () => {
  assert.equal(
    resolveBroadcastAudienceLabel({
      recipientId: "all_admins",
      recipientType: "all_admins",
      targetRole: "admin",
      type: "tutor_application",
    }),
    "Admin Only"
  );
  assert.equal(
    resolveBroadcastAudienceLabel({
      recipientId: "super_admins",
      recipientType: "super_admins",
      targetRole: "super_admin",
      type: "build_buds_identity_link_request",
    }),
    "Super Admin Only"
  );
  assert.equal(
    resolveBroadcastAudienceLabel({
      recipientId: "all",
      recipientType: "all",
      targetRole: "all",
      type: "announcement",
    }),
    "All Portal Users"
  );
});

test("firestore.rules restricts admin-only and super-admin-only notifications at the database layer", () => {
  const rules = fs.readFileSync(path.resolve(process.cwd(), "firestore.rules"), "utf8");
  assert.ok(rules.includes("function isStrictSuperAdmin()"));
  assert.ok(rules.includes("function isSuperAdminOnlyNotification(data)"));
  assert.ok(rules.includes("function isAdminOnlyNotification(data)"));
  assert.ok(rules.includes("!isAdminOnlyNotification(resource.data)"));
});
