import { after, before, test as nodeTest } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { doc, getDoc, setDoc, updateDoc, deleteDoc } from "firebase/firestore";

const projectId = "demo-jaystarbliss-lms-rules";
const rules = readFileSync(new URL("../firestore.rules", import.meta.url), "utf8");
let env = null;
let assertSucceeds;
let assertFails;
let skipReason = "";

const test = (name, fn) =>
  nodeTest(name, async (t) => {
    if (!env) {
      return t.skip(skipReason || "Firestore rules test environment unavailable");
    }
    return fn();
  });

before(async () => {
  try {
    const mod = await import("@firebase/rules-unit-testing");
    assertSucceeds = mod.assertSucceeds;
    assertFails = mod.assertFails;
    env = await mod.initializeTestEnvironment({
      projectId,
      firestore: { rules },
    });
  } catch (err) {
    skipReason = `Skipping firestore.rules emulator tests: ${err?.message || err}`;
    return;
  }

  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    await setDoc(doc(db, "users", "school-admin"), { role: "SCHOOL_ADMIN", schoolId: "school-a" });
    await setDoc(doc(db, "users", "tutor-a"), { role: "TUTOR", schoolId: "school-a" });
    await setDoc(doc(db, "tutors", "tutor-a"), { role: "TUTOR", schoolId: "school-a" });
    await setDoc(doc(db, "users", "disabled-student"), { role: "STUDENT", schoolId: "school-a", accountStatus: "DISABLED" });
    await setDoc(doc(db, "users", "parent-a"), { role: "PARENT", email: "parent-a@example.com" });
    await setDoc(doc(db, "users", "parent-b"), { role: "PARENT", email: "parent-b@example.com" });
    await setDoc(doc(db, "users", "super-admin"), { role: "SUPER_ADMIN" });
    await setDoc(doc(db, "users", "edu-admin"), { role: "EDUCATION_ADMIN" });
    await setDoc(doc(db, "schools", "school-a"), { name: "School A", email: "school@example.com" });
    await setDoc(doc(db, "programme_enrollments", "enroll-a"), {
      studentUid: "student-a",
      studentDocId: "child-a",
      programId: "prog-coding",
      programTitle: "Coding & Robotics",
      billingResponsibility: "STUDENT_SELF_FUNDED",
      approvedFee: 50000,
      amountPaid: 0,
      remainingBalance: 50000,
      paymentStatus: "UNPAID",
      enrollmentStatus: "PENDING_PAYMENT",
    });
    await setDoc(doc(db, "payments", "pay-a"), {
      userId: "student-a",
      amount: 50000,
      status: "PAID",
    });

    await setDoc(doc(db, "students", "child-a"), {
      fullName: "Child A",
      parentId: "parent-a",
      parentEmail: "parent-a@example.com",
      schoolId: "school-a",
      firebaseUid: "student-a",
    });
    await setDoc(doc(db, "students", "child-b"), {
      fullName: "Child B",
      parentId: "parent-b",
      parentEmail: "parent-b@example.com",
      schoolId: "school-b",
      firebaseUid: "student-b",
    });
    await setDoc(doc(db, "individualStudents", "child-a"), {
      fullName: "Child A",
      parentId: "parent-a",
      parentEmail: "parent-a@example.com",
      firebaseUid: "student-a",
    });

    await setDoc(doc(db, "schoolPasscodes", "school-a-passcode"), {
      schoolId: "school-a",
      passcodeHash: "not-for-client-reading",
      passcodeSalt: "server-only",
    });

    await setDoc(doc(db, "jdiExams", "exam-a"), { schoolId: "school-a", title: "Private exam" });
    await setDoc(doc(db, "jdiExamAttempts", "attempt-a"), { studentUid: "student-a", examId: "exam-a" });
    await setDoc(doc(db, "jdiQuestionBank", "question-a"), { schoolId: "school-a", prompt: "Private question" });
    await setDoc(doc(db, "jdiAttemptLimits", "limit-a"), { studentUid: "student-a", attemptCount: 1 });
    await setDoc(doc(db, "jdiPasscodeAttempts", "throttle-a"), { failedCount: 1 });
    await setDoc(doc(db, "assessmentSubmissions", "legacy-assessment-a"), { studentId: "child-a", answer: "private" });
    await setDoc(doc(db, "submissions", "legacy-submission-a"), { studentId: "child-a", submissionText: "private" });

    await setDoc(doc(db, "notifications", "direct-parent-a"), {
      recipientId: "parent-a",
      recipientType: "specific_user",
      title: "Private notice",
      readBy: [],
    });
    await setDoc(doc(db, "notifications", "unscoped-broadcast"), {
      recipientId: "all",
      recipientType: "all",
      title: "Missing audience",
    });
    await setDoc(doc(db, "notifications", "explicit-broadcast"), {
      recipientId: "all",
      recipientType: "all",
      targetRole: "all",
      title: "Public announcement",
    });

    await setDoc(doc(db, "jdiNotifications", "private-parent-a"), {
      recipientUid: "parent-a", isRead: false, title: "Private JDI payment notice",
    });
    await setDoc(doc(db, "jdiNotifications", "private-parent-b"), {
      recipientUid: "parent-b", isRead: false, title: "Another user private notice",
    });

    await setDoc(doc(db, "classSchedules", "sched-school-a"), {
      title: "Robotics A",
      targetType: "SCHOOL",
      schoolId: "school-a",
      tutorId: "tutor-a",
      date: "2026-12-20",
      startTime: "10:00",
      endTime: "11:00",
      status: "SCHEDULED",
      meetingLink: "https://meet.google.com/school-a",
    });
    await setDoc(doc(db, "classSchedules", "sched-school-b"), {
      title: "Robotics B",
      targetType: "SCHOOL",
      schoolId: "school-b",
      tutorId: "tutor-b",
      date: "2026-12-20",
      startTime: "10:00",
      endTime: "11:00",
      status: "SCHEDULED",
      meetingLink: "https://meet.google.com/school-b",
    });
    await setDoc(doc(db, "classSchedules", "sched-completed-a"), {
      title: "Completed Robotics A",
      targetType: "SCHOOL",
      schoolId: "school-a",
      tutorId: "tutor-a",
      date: "2026-12-01",
      startTime: "10:00",
      endTime: "11:00",
      status: "COMPLETED",
      meetingLink: "https://meet.google.com/completed-a",
    });
  });
});

after(async () => {
  if (env) {
    await env.cleanup();
  }
});

test("parent can read their child using parentId", async () => {
  const db = env.authenticatedContext("parent-a", { email: "parent-a@example.com" }).firestore();
  await assertSucceeds(getDoc(doc(db, "students", "child-a")));
});

test("parent can read legacy child records by their own verified email", async () => {
  const db = env.authenticatedContext("parent-a", { email: "parent-a@example.com" }).firestore();
  await assertSucceeds(getDoc(doc(db, "individualStudents", "child-a")));
});

test("a parent cannot read another parent's child record", async () => {
  const db = env.authenticatedContext("parent-a", { email: "parent-a@example.com" }).firestore();
  await assertFails(getDoc(doc(db, "students", "child-b")));
});

test("school administrators can read only students linked to their school", async () => {
  const db = env.authenticatedContext("school-admin", { email: "school@example.com" }).firestore();
  await assertSucceeds(getDoc(doc(db, "students", "child-a")));
  await assertFails(getDoc(doc(db, "students", "child-b")));
});

test("unscoped broadcasts are not readable by ordinary users", async () => {
  const db = env.authenticatedContext("parent-a", { email: "parent-a@example.com" }).firestore();
  await assertFails(getDoc(doc(db, "notifications", "unscoped-broadcast")));
});

test("explicit all-audience announcements and direct notices are readable by intended recipients", async () => {
  const db = env.authenticatedContext("parent-a", { email: "parent-a@example.com" }).firestore();
  await assertSucceeds(getDoc(doc(db, "notifications", "direct-parent-a")));
  await assertSucceeds(getDoc(doc(db, "notifications", "explicit-broadcast")));
});

test("JDI notifications are private even from other administrators", async () => {
  const parentDb = env.authenticatedContext("parent-a", { email: "parent-a@example.com" }).firestore();
  const adminDb = env.authenticatedContext("super-admin", { email: "admin@example.com" }).firestore();
  await assertSucceeds(getDoc(doc(parentDb, "jdiNotifications", "private-parent-a")));
  await assertFails(getDoc(doc(parentDb, "jdiNotifications", "private-parent-b")));
  await assertFails(getDoc(doc(adminDb, "jdiNotifications", "private-parent-a")));
});

test("a recipient cannot change the shared notification document read state", async () => {
  const db = env.authenticatedContext("parent-a", { email: "parent-a@example.com" }).firestore();
  await assertFails(updateDoc(doc(db, "notifications", "direct-parent-a"), { readBy: ["parent-a"] }));
});

test("Super Admin can read student records across schools", async () => {
  const db = env.authenticatedContext("super-admin", { email: "admin@example.com" }).firestore();
  await assertSucceeds(getDoc(doc(db, "students", "child-a")));
  await assertSucceeds(getDoc(doc(db, "students", "child-b")));
});

test("an email merely containing the word admin does not grant administrator access", async () => {
  const db = env.authenticatedContext("not-an-admin", { email: "notadmin@example.com" }).firestore();
  await assertFails(getDoc(doc(db, "students", "child-a")));
});

test("users can create only their own basic parent/student profile", async () => {
  const parentDb = env.authenticatedContext("new-parent", { email: "new-parent@example.com" }).firestore();
  await assertSucceeds(setDoc(doc(parentDb, "users", "new-parent"), { role: "parent", email: "new-parent@example.com" }));
  const attackerDb = env.authenticatedContext("new-admin", { email: "new-admin@example.com" }).firestore();
  await assertFails(setDoc(doc(attackerDb, "users", "new-admin"), { role: "super_admin", email: "new-admin@example.com" }));
});

test("users cannot read other users' private profiles", async () => {
  const db = env.authenticatedContext("parent-a", { email: "parent-a@example.com" }).firestore();
  await assertSucceeds(getDoc(doc(db, "users", "parent-a")));
  await assertFails(getDoc(doc(db, "users", "parent-b")));
});

test("only Super Admin can create administrator records", async () => {
  const parentDb = env.authenticatedContext("parent-a", { email: "parent-a@example.com" }).firestore();
  await assertFails(setDoc(doc(parentDb, "admins", "parent-a"), { role: "SUPER_ADMIN" }));
  const adminDb = env.authenticatedContext("super-admin", { email: "admin@example.com" }).firestore();
  await assertSucceeds(setDoc(doc(adminDb, "admins", "new-admin"), { role: "SUPER_ADMIN" }));
});


test("legacy submission collections are not open to ordinary clients", async () => {
  const studentDb = env.authenticatedContext("student-a", { email: "student@example.com" }).firestore();
  const parentDb = env.authenticatedContext("parent-a", { email: "parent-a@example.com" }).firestore();
  const adminDb = env.authenticatedContext("super-admin", { email: "admin@example.com" }).firestore();
  await assertFails(getDoc(doc(studentDb, "assessmentSubmissions", "legacy-assessment-a")));
  await assertFails(getDoc(doc(parentDb, "submissions", "legacy-submission-a")));
  await assertFails(setDoc(doc(studentDb, "assessmentSubmissions", "client-forged"), { studentId: "child-b", answer: "forged" }));
  await assertFails(setDoc(doc(parentDb, "submissions", "client-forged"), { studentId: "child-b", submissionText: "forged" }));
  await assertSucceeds(getDoc(doc(adminDb, "assessmentSubmissions", "legacy-assessment-a")));
});

test("exam answers, attempts, question banks, limits and passcode throttles are server-only", async () => {
  const studentDb = env.authenticatedContext("student-a", { email: "student@example.com" }).firestore();
  const collections = [
    ["jdiExams", "exam-a"],
    ["jdiExamAttempts", "attempt-a"],
    ["jdiQuestionBank", "question-a"],
    ["jdiAttemptLimits", "limit-a"],
    ["jdiPasscodeAttempts", "throttle-a"],
  ];
  for (const [collectionName, docId] of collections) {
    await assertFails(getDoc(doc(studentDb, collectionName, docId)));
    await assertFails(setDoc(doc(studentDb, collectionName, "client-write"), { unsafe: true }));
  }
});

test("school users cannot read or mutate legacy passcode documents directly", async () => {
  const schoolDb = env.authenticatedContext("school-admin", { email: "school@example.com" }).firestore();
  await assertFails(getDoc(doc(schoolDb, "schoolPasscodes", "school-a-passcode")));
  await assertFails(updateDoc(doc(schoolDb, "schoolPasscodes", "school-a-passcode"), { passcodeHash: "changed" }));

  const studentDb = env.authenticatedContext("student-a", { email: "student@example.com" }).firestore();
  await assertFails(getDoc(doc(studentDb, "schoolPasscodes", "school-a-passcode")));
});

test("classSchedules blocks cross-school reads, disabled users, unencrypted meeting links, school status/link edits, and historical deletes", async () => {
  const tutorDb = env.authenticatedContext("tutor-a", { email: "tutor-a@example.com" }).firestore();
  const schoolDb = env.authenticatedContext("school-admin", { email: "school@example.com" }).firestore();
  const disabledDb = env.authenticatedContext("disabled-student", { email: "disabled@example.com" }).firestore();
  const parentBDb = env.authenticatedContext("parent-b", { email: "parent-b@example.com" }).firestore();

  // Disabled accounts cannot read even same-school schedules
  await assertFails(getDoc(doc(disabledDb, "classSchedules", "sched-school-a")));

  // Cross-tenant isolation: school-admin, tutor-a, and parent-b cannot read school-b or school-a inappropriately
  await assertSucceeds(getDoc(doc(schoolDb, "classSchedules", "sched-school-a")));
  await assertFails(getDoc(doc(schoolDb, "classSchedules", "sched-school-b")));
  await assertFails(getDoc(doc(tutorDb, "classSchedules", "sched-school-b")));
  await assertFails(getDoc(doc(parentBDb, "classSchedules", "sched-school-a")));

  // School cannot modify meetingLink or status directly
  await assertFails(updateDoc(doc(schoolDb, "classSchedules", "sched-school-a"), { meetingLink: "https://evil.example.com" }));
  await assertFails(updateDoc(doc(schoolDb, "classSchedules", "sched-school-a"), { status: "CANCELLED" }));

  // Tutor cannot inject insecure http:// meetingLink or transfer ownership
  await assertFails(updateDoc(doc(tutorDb, "classSchedules", "sched-school-a"), { meetingLink: "http://insecure.example.com" }));
  await assertFails(updateDoc(doc(tutorDb, "classSchedules", "sched-school-a"), { tutorId: "tutor-b" }));

  // Non-admin tutors cannot delete COMPLETED schedules
  await assertFails(deleteDoc(doc(tutorDb, "classSchedules", "sched-completed-a")));
  await assertSucceeds(deleteDoc(doc(tutorDb, "classSchedules", "sched-school-a")));
});

test("ordinary users and non-Super-Admin admins cannot modify codingLabAccessOverride on schools or students", async () => {
  const studentDb = env.authenticatedContext("student-a", { email: "student@example.com" }).firestore();
  const parentDb = env.authenticatedContext("parent-a", { email: "parent-a@example.com" }).firestore();
  const schoolDb = env.authenticatedContext("school-admin", { email: "school@example.com" }).firestore();
  const tutorDb = env.authenticatedContext("tutor-a", { email: "tutor-a@example.com" }).firestore();
  const eduAdminDb = env.authenticatedContext("edu-admin", { email: "edu@example.com" }).firestore();
  const overridePayload = {
    codingLabAccessOverride: {
      mode: "GRANT",
      status: "ACTIVE",
      reason: "Unauthorized client grant",
    },
  };

  await assertFails(updateDoc(doc(studentDb, "students", "child-a"), overridePayload));
  await assertFails(updateDoc(doc(studentDb, "individualStudents", "child-a"), overridePayload));
  await assertFails(updateDoc(doc(parentDb, "students", "child-a"), overridePayload));
  await assertFails(updateDoc(doc(schoolDb, "schools", "school-a"), {
    codingLabAccessOverride: { mode: "OPEN", status: "ACTIVE", reason: "School self-open" },
  }));
  await assertFails(updateDoc(doc(schoolDb, "students", "child-a"), overridePayload));
  await assertFails(updateDoc(doc(tutorDb, "students", "child-a"), overridePayload));
  await assertFails(updateDoc(doc(eduAdminDb, "schools", "school-a"), {
    codingLabAccessOverride: { mode: "OPEN", status: "ACTIVE", reason: "Non-super-admin grant" },
  }));
  await assertFails(updateDoc(doc(eduAdminDb, "students", "child-a"), overridePayload));
});

test("ordinary users cannot directly modify payment or programme_enrollments balance fields", async () => {
  const studentDb = env.authenticatedContext("student-a", { email: "student@example.com" }).firestore();
  const parentDb = env.authenticatedContext("parent-a", { email: "parent-a@example.com" }).firestore();
  const schoolDb = env.authenticatedContext("school-admin", { email: "school@example.com" }).firestore();

  await assertFails(updateDoc(doc(studentDb, "programme_enrollments", "enroll-a"), {
    amountPaid: 50000,
    remainingBalance: 0,
    paymentStatus: "PAID",
  }));
  await assertFails(updateDoc(doc(parentDb, "programme_enrollments", "enroll-a"), {
    paymentStatus: "PAID",
  }));
  await assertFails(updateDoc(doc(schoolDb, "programme_enrollments", "enroll-a"), {
    approvedFee: 0,
  }));
  await assertFails(updateDoc(doc(studentDb, "payments", "pay-a"), { amount: 0, status: "PAID" }));
  await assertFails(setDoc(doc(parentDb, "payments", "forged-pay"), {
    userId: "parent-a",
    amount: 50000,
    status: "PAID",
  }));
});


