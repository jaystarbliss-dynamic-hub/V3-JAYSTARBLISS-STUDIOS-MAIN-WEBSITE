import type { Handler } from "@netlify/functions";
import { adminAuth, adminDb, hasAdminAuth, hasAdminDb, applyRequestDatabaseHeader } from "../../api/_lib/firebase-admin";
import {
  getPaymentConfig,
  getUserRecord,
  normaliseRole,
  isPrivilegedRole,
  isStaffRole,
  isActiveRecord,
  isSuccessfulPaymentRecord,
  isPartiallyPaidStatus,
  extractPaymentAmountNaira
} from "../../api/_lib/billing";
import {
  loadSchoolRosterCountAndProgrammeSubs,
  computeSchoolProgrammeCheckoutSelection,
} from "../../api/_lib/school-programme-entitlement";
import {
  isHistoricalOrNonBillableProgrammeEntry,
  isRecordCurrentlyPaidThrough,
} from "../../api/_lib/subscription-core";
import {
  normalizeProgrammeTutorAssignments,
  summarizeProgrammeTutorEarnings,
} from "../../api/_lib/programme-tutor-earnings-core";
import {
  classifyProgrammeBillingSource,
  doesChildSubCoverProgramme,
  extractRecordPeriodEndIso,
  isPaymentVisibleInParentHistory,
  isSchoolStudentRecord,
  isSubscriptionRecordCurrentlyCovered,
  resolveCatalogProgramFee,
  resolveProgrammeContractFee,
  resolveProgrammeRemainingBalance,
  selectPreferredStudentSubscription,
} from "../../api/_lib/billing-responsibility";
import {
  buildProgrammeDedupKeys,
  isNonBillableOrHistoricalProgramme,
  mergeNonEmptyStudentDocs,
  resolveAuthoritativeNextDueDate,
  resolveCanonicalProgrammeFee,
  resolveEarliestPayableDueDate,
  resolveParentDisplayPaymentStatus,
  sanitizeFeeItemForParent,
} from "../../api/_lib/parent-billing-resolver";
import {
  getCanonicalStudentDedupKeys,
  hasParentAccountLink,
  isApprovedIndependentScholarForBilling,
  isDeletedOrArchivedBillingRecord,
  isGhostOrNamelessStudentRecord,
  shouldSynthesizeActiveConfiguredProgramme,
} from "../../api/_lib/billing-account-hygiene";
import {
  evaluateAutomaticSeriesBillingRollover,
  resolveStudentSeriesBillingState,
} from "../../api/_lib/series-billing-progression";

const tokenFromEvent = (event: any) => {
  const header = event.headers?.authorization || event.headers?.Authorization || "";
  return header.startsWith("Bearer ") ? header.slice(7) : "";
};

const plain = (value: any): any => {
  if (value === null || value === undefined) return value;
  if (value instanceof Date) return value.toISOString();
  if (typeof value?.toDate === "function") return value.toDate().toISOString();
  if (typeof value?.seconds === "number") return new Date(value.seconds * 1000).toISOString();
  if (Array.isArray(value)) return value.map(plain);
  if (typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, val]) => [key, plain(val)]));
  return value;
};

const docs = async (collectionName: string, field: string, value: string, limitCount = 100) => {
  const snap = await adminDb.collection(collectionName).where(field, "==", value).limit(limitCount).get();
  return snap.docs.map(doc => ({ id: doc.id, ...plain(doc.data()) }));
};

const safeStudent = (record: any) => {
  const safe = { ...(record || {}) };
  ["accessCode", "passcode", "accessCodeHash", "credentialIssuedAt", "credentialIssuedBy"].forEach(key => delete safe[key]);
  return safe;
};

const safeWallet = (record: any) => {
  const safe = { ...(record || {}) };
  ["bankAccountNumber", "accountNumber", "bankToken", "recipientCode"].forEach(key => delete safe[key]);
  return safe;
};

const staffAssignmentFields = ["tutorId", "staffId", "assignedTutorId", "assignedStaffId", "instructorId"];

const assignedStudentRecords = async (uid: string) => {
  const studentMap = new Map<string, any>();
  for (const field of staffAssignmentFields) {
    for (const collectionName of ["individualStudents", "students"]) {
      try {
        const records = await docs(collectionName, field, uid, 100);
        records.forEach(record => studentMap.set(`${collectionName}:${record.id}`, safeStudent(record)));
      } catch (error) {
        console.warn(`Assigned ${collectionName}/${field} lookup failed:`, error);
      }
    }
  }
  return Array.from(studentMap.values());
};

const staffPayments = async (uid: string) => {
  const paymentMap = new Map<string, any>();
  for (const field of staffAssignmentFields) {
    try {
      const records = await docs("payments", field, uid, 100);
      records.forEach(record => paymentMap.set(record.id, record));
    } catch (error) {
      console.warn(`Payment ${field} lookup failed:`, error);
    }
  }
  return Array.from(paymentMap.values());
};

const numericAmount = (payment: any) => extractPaymentAmountNaira(payment);

const paymentDate = (payment: any) => {
  const value = payment.paidAt || payment.paymentDate || payment.createdAt || payment.updatedAt;
  const parsed = value ? new Date(value) : null;
  return parsed && !Number.isNaN(parsed.getTime()) ? parsed : null;
};

const isSuccessfulPayment = (payment: any) => {
  if (!payment || typeof payment !== "object") return false;
  if (payment.type === "transfer_to" || payment.type === "outflow") return false;
  return isSuccessfulPaymentRecord(payment);
};

const billingSummary = (payments: any[]) => {
  const successful = payments.filter(isSuccessfulPayment).filter(p => numericAmount(p) > 0);
  const totalPaid = successful.reduce((sum, p) => sum + numericAmount(p), 0);
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const monthlyRevenue = successful.reduce((sum, p) => {
    const date = paymentDate(p);
    return date && date >= monthStart ? sum + numericAmount(p) : sum;
  }, 0);
  const latest = successful.map(payment => ({ payment, date: paymentDate(payment) })).filter(item => item.date).sort((a, b) => b.date!.getTime() - a.date!.getTime())[0];
  const lastPaidAt = latest?.date || null;
  const cycleDays = latest?.payment ? Math.max(1, Number(latest.payment.durationWeeks || 4)) * 7 : 28;
  const explicitPaidThrough = latest?.payment?.paidThrough ? new Date(latest.payment.paidThrough) : null;
  const nextPaymentDue = explicitPaidThrough && !Number.isNaN(explicitPaidThrough.getTime()) ? explicitPaidThrough : lastPaidAt ? new Date(lastPaidAt.getTime() + cycleDays * 24 * 60 * 60 * 1000) : null;
  const transactionFees = successful.reduce((sum, p) => {
    const fee = Number(p.transactionFee ?? p.gatewayFee ?? p.paystackFee ?? 0);
    return sum + (Number.isFinite(fee) && fee >= 0 ? fee : 0);
  }, 0);
  return {
    totalPaid,
    monthlyRevenue,
    transactionFees,
    paymentCount: successful.length,
    lastPaidAt: lastPaidAt?.toISOString() || null,
    nextPaymentDue: nextPaymentDue?.toISOString() || null,
    paymentCycleDays: cycleDays,
    paymentCycleWeeks: Math.round(cycleDays / 7),
    overdue: Boolean(nextPaymentDue && nextPaymentDue.getTime() < now.getTime())
  };
};

export const handler: Handler = async event => {
  applyRequestDatabaseHeader(event.headers as any);
  if (event.httpMethod !== "GET") return { statusCode: 405, body: "Method Not Allowed" };
  try {
    if (!hasAdminAuth() || !hasAdminDb()) {
      return {
        statusCode: 200,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
        body: JSON.stringify({ fallback: true })
      };
    }
    const token = tokenFromEvent(event);
    if (!token) return { statusCode: 401, body: JSON.stringify({ error: "Authentication required." }) };
    const decoded = await adminAuth.verifyIdToken(token);
    const user = await getUserRecord(decoded.uid, decoded.email);
    const role = normaliseRole(user.role);
    if (!isActiveRecord(user)) return { statusCode: 403, body: JSON.stringify({ error: "Your account is not active." }) };
    const config = await getPaymentConfig();

    // Privileged Admin Role
    if (isPrivilegedRole(role)) {
      const requestedSchoolId = event.queryStringParameters?.schoolId || "";
      const [
        paymentsSnap,
        enrollmentSnap,
        usersTutorSnap,
        usersStaffSnap,
        withdrawalsSnap,
        schoolsSnap,
        parentsSnap,
        individualSnap,
        studentsSnap,
        usersStudentSnap,
        programmeEarningsSnap,
        programsSnap,
        programStaffSnap,
        staffWalletsSnap,
      ] = await Promise.all([
        adminDb.collection("payments").limit(500).get(),
        adminDb.collection("enrollment_requests").limit(200).get(),
        adminDb.collection("users").where("role", "in", ["TUTOR", "tutor", "INSTRUCTOR", "instructor"]).limit(100).get(),
        adminDb.collection("users").where("role", "in", ["STAFF", "staff"]).limit(100).get(),
        adminDb.collection("walletWithdrawals").limit(200).get(),
        adminDb.collection("schools").limit(100).get(),
        adminDb.collection("users").where("role", "in", ["PARENT", "parent"]).limit(150).get(),
        adminDb.collection("individualStudents").limit(500).get(),
        adminDb.collection("students").limit(500).get(),
        adminDb.collection("users").where("role", "in", ["STUDENT", "student", "SCHOLAR", "scholar", "CADET", "cadet"]).limit(500).get(),
        adminDb.collection("programmeTutorEarnings").limit(500).get().catch(() => ({ docs: [] } as any)),
        adminDb.collection("programs").limit(300).get().catch(() => ({ docs: [] } as any)),
        adminDb.collection("programInternalStaff").limit(300).get().catch(() => ({ docs: [] } as any)),
        adminDb.collection("staffWallets").limit(200).get().catch(() => ({ docs: [] } as any)),
      ]);

      const payments = paymentsSnap.docs.map(doc => ({ id: doc.id, ...plain(doc.data()) }));
      const staffMap = new Map<string, any>();
      [...usersTutorSnap.docs, ...usersStaffSnap.docs].forEach(doc => {
        const data = doc.data();
        staffMap.set(doc.id, {
          id: doc.id,
          name: data.name || data.displayName || data.email || doc.id,
          email: data.email || "",
          role: normaliseRole(data.role),
          accountStatus: data.accountStatus || "ACTIVE"
        });
      });

      const schools = schoolsSnap.docs.map(doc => ({
        id: doc.id,
        ...plain(doc.data())
      }));

      const parents = parentsSnap.docs.map(doc => ({
        id: doc.id,
        name: doc.data().name || doc.data().displayName || doc.data().email || "Parent",
        email: doc.data().email || "",
        phone: doc.data().phone || "",
        role: "parent",
        billing: plain(doc.data().billing) || null,
        accountStatus: doc.data().accountStatus || "ACTIVE",
        createdAt: plain(doc.data().createdAt)
      }));

      const userByStudentKey = new Map<string, any>();
      usersStudentSnap.docs.forEach((d) => {
        const uData = plain(d.data());
        userByStudentKey.set(d.id, uData);
        if (uData.studentDocId) userByStudentKey.set(String(uData.studentDocId), uData);
      });

      const allStudentsMap = new Map<string, any>();
      const seenStudentIdentityKeys = new Set<string>();
      const registerStudentIfClean = (rawRecord: any, docId: string, collectionName: string) => {
        if (!rawRecord || typeof rawRecord !== "object") return;
        if (isDeletedOrArchivedBillingRecord(rawRecord) || isGhostOrNamelessStudentRecord(rawRecord)) {
          return;
        }
        const linkedUser = userByStudentKey.get(docId) || (rawRecord.firebaseUid ? userByStudentKey.get(String(rawRecord.firebaseUid)) : null);
        const isIndependent = !rawRecord.schoolId && !hasParentAccountLink(rawRecord);
        if (isIndependent && !isApprovedIndependentScholarForBilling(rawRecord, linkedUser)) {
          return;
        }
        const candidateKeys = getCanonicalStudentDedupKeys(rawRecord, docId);
        if (candidateKeys.some((k) => seenStudentIdentityKeys.has(k))) return;
        candidateKeys.forEach((k) => seenStudentIdentityKeys.add(k));
        allStudentsMap.set(docId, {
          id: docId,
          collection: collectionName,
          ...(linkedUser && !rawRecord.email && linkedUser.email ? { email: linkedUser.email } : {}),
          ...rawRecord,
        });
      };

      individualSnap.docs.forEach((d) => registerStudentIfClean(plain(d.data()), d.id, "individualStudents"));
      studentsSnap.docs.forEach((d) => registerStudentIfClean(plain(d.data()), d.id, "students"));
      usersStudentSnap.docs.forEach((d) => {
        const data = plain(d.data());
        const key = String(data.studentDocId || d.id);
        registerStudentIfClean(
          { ...data, fullName: data.fullName || data.name || "" },
          key,
          "users"
        );
      });

      let allStudentsList = Array.from(allStudentsMap.values()).map(safeStudent);
      if (requestedSchoolId) {
        allStudentsList = allStudentsList.filter(s => String(s.schoolId || '').toLowerCase() === requestedSchoolId.toLowerCase());
      }

      // Filter direct/self-registered approved independent scholars (no schoolId, no parentId)
      const directStudents = allStudentsList.filter((s) => !s.schoolId && !hasParentAccountLink(s));

      const activeStaff = Array.from(staffMap.values()).filter(item => isActiveRecord(item));
      const programmeTutorEarnings = (programmeEarningsSnap.docs || [])
        .map((d: any) => ({ id: d.id, ...plain(d.data()) }))
        .sort((a: any, b: any) =>
          String(b.paidAt || b.createdAt || "").localeCompare(String(a.paidAt || a.createdAt || ""))
        );
      const adminProgramStaffMap = new Map<string, any>();
      (programStaffSnap?.docs || []).forEach((d: any) => {
        adminProgramStaffMap.set(d.id, plain(d.data()));
      });
      const programsList = (programsSnap.docs || []).map((d: any) => {
        const raw = plain(d.data());
        const staffDoc = adminProgramStaffMap.get(d.id);
        return {
          id: d.id,
          ...raw,
          tutorAssignments: staffDoc?.tutorAssignments ?? raw.tutorAssignments ?? [],
          assignedTutorIds: staffDoc?.assignedTutorIds ?? raw.assignedTutorIds ?? [],
        };
      });
      const staffWallets = (staffWalletsSnap.docs || []).map((d: any) =>
        safeWallet({ id: d.id, staffId: d.id, ...plain(d.data()) })
      );
      const programmeAssignments = programsList
        .map((p: any) => ({
          id: p.id,
          title: p.title || p.name || "Programme",
          fee: Number(p.publicGroupPricing?.amount ?? p.pricingConfig?.amount ?? p.price ?? 0) || 0,
          tutorAssignments: normalizeProgrammeTutorAssignments(p.tutorAssignments),
        }))
        .filter((p: any) => p.tutorAssignments.length > 0);
      const programmeEarningsSummary = summarizeProgrammeTutorEarnings({
        earnings: programmeTutorEarnings,
        programs: programsList,
        staff: activeStaff,
        wallets: staffWallets,
        legacyPayments: payments,
      });

      return {
        statusCode: 200,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
        body: JSON.stringify({
          role,
          config,
          payments,
          billingSummary: billingSummary(payments),
          enrollments: enrollmentSnap.docs.map(doc => ({ id: doc.id, ...plain(doc.data()) })),
          withdrawals: withdrawalsSnap.docs.map(doc => ({ id: doc.id, ...plain(doc.data()) })),
          staff: activeStaff,
          schools,
          parents,
          students: allStudentsList,
          directStudents,
          programmeTutorEarnings,
          programmeAssignments,
          programmeEarningsSummary,
          staffWallets,
        })
      };
    }

    // Staff / Tutor Role
    if (isStaffRole(role)) {
      const [payments, students, walletSnap, withdrawalSnap, progEarningsSnap, programsSnap, staffProgramMapSnap, privateEnrSnap] = await Promise.all([
        staffPayments(decoded.uid),
        assignedStudentRecords(decoded.uid),
        adminDb.collection("staffWallets").doc(decoded.uid).get(),
        adminDb.collection("walletWithdrawals").where("staffId", "==", decoded.uid).limit(25).get(),
        adminDb.collection("programmeTutorEarnings").where("tutorId", "==", decoded.uid).limit(200).get().catch(() => ({ docs: [] } as any)),
        adminDb.collection("programs").limit(300).get().catch(() => ({ docs: [] } as any)),
        adminDb.collection("programInternalStaff").where("assignedTutorIds", "array-contains", decoded.uid).limit(100).get().catch(() => ({ docs: [] } as any)),
        adminDb.collection("programme_enrollments").where("tutorId", "==", decoded.uid).limit(100).get().catch(() => ({ docs: [] } as any)),
      ]);
      const wallet = walletSnap.exists ? safeWallet(plain(walletSnap.data())) : { availableBalance: 0, reservedBalance: 0, lifetimeEarned: 0 };
      const programmeTutorEarnings = (progEarningsSnap.docs || [])
        .map((d: any) => ({ id: d.id, ...plain(d.data()) }))
        .sort((a: any, b: any) =>
          String(b.paidAt || b.createdAt || "").localeCompare(String(a.paidAt || a.createdAt || ""))
        );
      const staffProgramStaffMap = new Map<string, any>();
      (staffProgramMapSnap?.docs || []).forEach((d: any) => {
        staffProgramStaffMap.set(d.id, plain(d.data()));
      });
      const programsList = (programsSnap.docs || []).map((d: any) => {
        const raw = plain(d.data());
        const staffDoc = staffProgramStaffMap.get(d.id);
        return {
          id: d.id,
          ...raw,
          tutorAssignments: staffDoc?.tutorAssignments ?? raw.tutorAssignments ?? [],
          assignedTutorIds: staffDoc?.assignedTutorIds ?? raw.assignedTutorIds ?? [],
        };
      });
      const assignedPrivateMentorships = (privateEnrSnap?.docs || [])
        .map((d: any) => ({ id: d.id, ...plain(d.data()) }))
        .filter((enr: any) => {
          const delivery = String(enr.deliveryType || enr.deliveryOption || "").toUpperCase();
          const st = String(enr.tutorAssignmentStatus || "ACTIVE").toUpperCase();
          return (
            String(enr.tutorId || "") === decoded.uid &&
            delivery === "PRIVATE_MENTORSHIP" &&
            st !== "INACTIVE" &&
            st !== "UNASSIGNED"
          );
        })
        .map((enr: any) => ({
          programmeEnrollmentId: enr.id,
          programId: String(enr.programId || ""),
          programTitle: String(enr.programTitle || enr.programName || "Programme"),
          studentId: String(enr.studentDocId || enr.studentId || ""),
          studentName: String(enr.studentName || "Student"),
          configuredPayoutRate: Number(enr.tutorPayoutRate || enr.privateTutorPayoutRate || 0),
          billingCycle: String(enr.billingCycle || enr.cycle || "monthly"),
          enrollmentStatus: String(enr.enrollmentStatus || "ACTIVE"),
        }));
      const programmeEarningsSummary = summarizeProgrammeTutorEarnings({
        earnings: programmeTutorEarnings,
        programs: programsList,
        staff: [
          {
            id: decoded.uid,
            name: (user as any).name || (user as any).displayName || decoded.email || "Tutor",
            email: (user as any).email || decoded.email || "",
          },
        ],
        wallets: [{ id: decoded.uid, staffId: decoded.uid, ...wallet }],
        legacyPayments: payments,
        filterTutorId: decoded.uid,
      });
      const tutorOverview = programmeEarningsSummary.perTutor[0] || null;

      return {
        statusCode: 200,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
        body: JSON.stringify({
          role,
          config,
          payments,
          billingSummary: billingSummary(payments),
          students,
          wallet,
          withdrawals: withdrawalSnap.docs.map(doc => ({ id: doc.id, ...plain(doc.data()) })),
          programmeTutorEarnings,
          assignedProgrammeSplits: tutorOverview?.assignedProgrammes || [],
          assignedPrivateMentorships,
          programmeEarningsSummary,
        })
      };
    }

    // School Administrator Role
    if (role === "school") {
      // Strictly resolve schoolId from authenticated user profile or verified school ownership (never query params)
      let schoolId = String((user as any).schoolId || "").trim();
      let schoolDoc: any = null;

      if (schoolId) {
        const snap = await adminDb.collection("schools").doc(schoolId).get();
        if (snap.exists) schoolDoc = { id: snap.id, ...plain(snap.data()) };
      }

      if (!schoolDoc) {
        // Try finding by UID
        const byUidSnap = await adminDb.collection("schools").doc(decoded.uid).get();
        if (byUidSnap.exists) {
          schoolDoc = { id: byUidSnap.id, ...plain(byUidSnap.data()) };
          schoolId = schoolDoc.id;
        } else {
          // Try finding by user email or contactEmail or adminEmail or adminUid
          const userEmail = (decoded.email || (user as any).email || "").toLowerCase();
          if (userEmail) {
            const byEmailSnap = await adminDb.collection("schools").where("contactEmail", "==", userEmail).limit(1).get();
            if (!byEmailSnap.empty) {
              schoolDoc = { id: byEmailSnap.docs[0].id, ...plain(byEmailSnap.docs[0].data()) };
              schoolId = schoolDoc.id;
            } else {
              const byEmail2 = await adminDb.collection("schools").where("email", "==", userEmail).limit(1).get();
              if (!byEmail2.empty) {
                schoolDoc = { id: byEmail2.docs[0].id, ...plain(byEmail2.docs[0].data()) };
                schoolId = schoolDoc.id;
              } else {
                const byAdminEmail = await adminDb.collection("schools").where("adminEmail", "==", userEmail).limit(1).get();
                if (!byAdminEmail.empty) {
                  schoolDoc = { id: byAdminEmail.docs[0].id, ...plain(byAdminEmail.docs[0].data()) };
                  schoolId = schoolDoc.id;
                }
              }
            }
          }
          if (!schoolDoc) {
            const byAdminUid = await adminDb.collection("schools").where("adminUid", "==", decoded.uid).limit(1).get();
            if (!byAdminUid.empty) {
              schoolDoc = { id: byAdminUid.docs[0].id, ...plain(byAdminUid.docs[0].data()) };
              schoolId = schoolDoc.id;
            }
          }
        }
      }

      const effectiveSchoolId = schoolId || decoded.uid;
      const schoolName = String(schoolDoc?.name || (user as any).schoolName || (user as any).name || "").trim();

      // Collect all payments matching school (including migrated previousAdminUid / previousAdminEmail)
      const paymentQueries = [
        adminDb.collection("payments").where("schoolId", "==", effectiveSchoolId).limit(100).get(),
        adminDb.collection("payments").where("userId", "==", decoded.uid).limit(100).get(),
      ];
      if (schoolDoc?.id && schoolDoc.id !== effectiveSchoolId) {
        paymentQueries.push(adminDb.collection("payments").where("schoolId", "==", schoolDoc.id).limit(100).get());
      }
      if (schoolDoc?.previousAdminUid) {
        paymentQueries.push(adminDb.collection("payments").where("userId", "==", String(schoolDoc.previousAdminUid)).limit(100).get());
      }
      if (schoolDoc?.previousAdminEmail) {
        paymentQueries.push(adminDb.collection("payments").where("email", "==", String(schoolDoc.previousAdminEmail)).limit(100).get());
        paymentQueries.push(adminDb.collection("payments").where("payerEmail", "==", String(schoolDoc.previousAdminEmail)).limit(100).get());
      }
      if (decoded.email) {
        paymentQueries.push(adminDb.collection("payments").where("email", "==", decoded.email).limit(100).get());
        paymentQueries.push(adminDb.collection("payments").where("payerEmail", "==", decoded.email).limit(100).get());
      }
      if (schoolName) {
        paymentQueries.push(adminDb.collection("payments").where("schoolName", "==", schoolName).limit(100).get());
      }

      // Collect all students matching school
      const studentQueries = [
        adminDb.collection("individualStudents").where("schoolId", "==", effectiveSchoolId).limit(200).get(),
        adminDb.collection("students").where("schoolId", "==", effectiveSchoolId).limit(200).get(),
        adminDb.collection("users").where("schoolId", "==", effectiveSchoolId).limit(200).get(),
      ];
      if (schoolDoc?.id && schoolDoc.id !== effectiveSchoolId) {
        studentQueries.push(adminDb.collection("individualStudents").where("schoolId", "==", schoolDoc.id).limit(200).get());
        studentQueries.push(adminDb.collection("students").where("schoolId", "==", schoolDoc.id).limit(200).get());
        studentQueries.push(adminDb.collection("users").where("schoolId", "==", schoolDoc.id).limit(200).get());
      }
      if (schoolName) {
        studentQueries.push(adminDb.collection("individualStudents").where("schoolName", "==", schoolName).limit(200).get());
        studentQueries.push(adminDb.collection("students").where("schoolName", "==", schoolName).limit(200).get());
      }

      const recipientIds = Array.from(new Set([decoded.uid, effectiveSchoolId, schoolDoc?.previousAdminUid].filter(Boolean)));
      const [paymentSnaps, studentSnaps, enrollmentsSnap, notificationSnap, rosterAndSubs] = await Promise.all([
        Promise.all(paymentQueries.map(q => q.catch(() => ({ docs: [] as any[] })))),
        Promise.all(studentQueries.map(q => q.catch(() => ({ docs: [] as any[] })))),
        adminDb.collection("enrollment_requests").where("schoolId", "==", effectiveSchoolId).limit(100).get().catch(() => ({ docs: [] as any[] })),
        adminDb.collection("notifications").where("recipientId", "in", recipientIds.slice(0, 10)).limit(25).get().catch(() => ({ docs: [] as any[] })),
        loadSchoolRosterCountAndProgrammeSubs(adminDb, effectiveSchoolId).catch(() => ({
          rosterStudentCount: 0,
          subscriptionDocsByProgramId: new Map(),
          programmeSubDocs: [],
        }))
      ]);

      const paymentMap = new Map<string, any>();
      paymentSnaps.forEach(snap => {
        snap.docs.forEach(doc => {
          if (!paymentMap.has(doc.id)) {
            paymentMap.set(doc.id, { id: doc.id, ...plain(doc.data()) });
          }
        });
      });
      const payments = Array.from(paymentMap.values()).sort((a, b) => new Date(b.paidAt || b.createdAt || 0).getTime() - new Date(a.paidAt || a.createdAt || 0).getTime());

      const studentMap = new Map<string, any>();
      studentSnaps.forEach(snap => {
        snap.docs.forEach(doc => {
          const data = doc.data();
          const roleVal = String(data.role || '').toUpperCase();
          if (snap === studentSnaps[2] && !['STUDENT', 'SCHOLAR', 'CADET'].includes(roleVal) && !data.studentDocId) {
            return;
          }
          const key = String(data.studentDocId || doc.id);
          if (!studentMap.has(key)) {
            studentMap.set(key, {
              id: key,
              fullName: data.fullName || data.studentName || data.name || 'Student',
              studentName: data.fullName || data.studentName || data.name || 'Student',
              username: data.username || key,
              class: data.class || data.grade || 'General',
              grade: data.class || data.grade || 'General',
              track: data.track || 'General Tech',
              schoolId: data.schoolId || effectiveSchoolId,
              schoolName: data.schoolName || schoolName,
              portalAccessEnabled: data.portalAccessEnabled !== false,
              accountStatus: data.accountStatus || 'ACTIVE',
              ...plain(data)
            });
          }
        });
      });
      const students = Array.from(studentMap.values()).map(safeStudent);

      const schoolCheckoutSummary = computeSchoolProgrammeCheckoutSelection({
        rawPrograms: Array.isArray(schoolDoc?.programs) ? schoolDoc.programs : [],
        schoolId: effectiveSchoolId,
        rosterStudentCount: Math.max(rosterAndSubs.rosterStudentCount, students.length),
        subscriptionDocsByProgramId: rosterAndSubs.subscriptionDocsByProgramId,
        requireExplicitSelection: false,
      });

      return {
        statusCode: 200,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
        body: JSON.stringify({
          role,
          config,
          schoolInfo: schoolDoc ? { id: schoolDoc.id, name: schoolDoc.name, schoolCode: schoolDoc.schoolCode, contactEmail: schoolDoc.contactEmail } : { id: effectiveSchoolId, name: schoolName || 'Partner School' },
          schoolBilling: schoolDoc?.billing || (user as any).billing || null,
          schoolPrograms: schoolDoc?.programs || [],
          normalizedSchoolPrograms: schoolCheckoutSummary.allNormalizedProgrammes,
          schoolBillingSubscriptions: plain(rosterAndSubs.programmeSubDocs),
          isLegacyGlobalBillingMode: schoolCheckoutSummary.isLegacyGlobalMode,
          payments,
          billingSummary: billingSummary(payments),
          enrollments: enrollmentsSnap.docs.map(doc => ({ id: doc.id, ...plain(doc.data()) })),
          students,
          notifications: notificationSnap.docs.map(doc => ({ id: doc.id, ...plain(doc.data()) }))
        })
      };
    }

    // Parent Role
    if (role === "parent") {
      const parentUid = decoded.uid;
      const parentEmail = (decoded.email || (user as any).email || "").toLowerCase().trim();

      // Read parent profile from both users and parents collections for explicit child IDs
      const explicitChildIds = new Set<string>();
      const [userSnap, parentProfileSnap] = await Promise.all([
        adminDb.collection("users").doc(parentUid).get().catch(() => null),
        adminDb.collection("parents").doc(parentUid).get().catch(() => null)
      ]);

      const harvestChildIds = (data: any) => {
        if (!data) return;
        const arr = [
          ...(Array.isArray(data.children) ? data.children : []),
          ...(Array.isArray(data.linkedStudentIds) ? data.linkedStudentIds : []),
          ...(Array.isArray(data.linkedStudentUids) ? data.linkedStudentUids : []),
          ...(Array.isArray(data.studentIds) ? data.studentIds : [])
        ];
        arr.forEach(item => {
          const cid = String(item && typeof item === "object" ? item.id || item.studentId : item || "").trim();
          if (cid) explicitChildIds.add(cid);
        });
      };
      harvestChildIds(userSnap?.exists ? userSnap.data() : null);
      harvestChildIds(parentProfileSnap?.exists ? parentProfileSnap.data() : null);

      // Query individualStudents and students strictly by parentUid and parentEmail
      const childQueries: Promise<any>[] = [
        adminDb.collection("individualStudents").where("parentId", "==", parentUid).limit(100).get().catch(() => ({ docs: [] })),
        adminDb.collection("individualStudents").where("parentUid", "==", parentUid).limit(100).get().catch(() => ({ docs: [] })),
        adminDb.collection("individualStudents").where("parentUserId", "==", parentUid).limit(100).get().catch(() => ({ docs: [] })),
        adminDb.collection("individualStudents").where("guardianId", "==", parentUid).limit(100).get().catch(() => ({ docs: [] })),
        adminDb.collection("students").where("parentId", "==", parentUid).limit(100).get().catch(() => ({ docs: [] })),
        adminDb.collection("students").where("parentUid", "==", parentUid).limit(100).get().catch(() => ({ docs: [] })),
        adminDb.collection("students").where("parentUserId", "==", parentUid).limit(100).get().catch(() => ({ docs: [] })),
        adminDb.collection("students").where("guardianId", "==", parentUid).limit(100).get().catch(() => ({ docs: [] })),
        adminDb.collection("enrollment_requests").where("parentId", "==", parentUid).limit(100).get().catch(() => ({ docs: [] }))
      ];

      if (parentEmail) {
        childQueries.push(
          adminDb.collection("individualStudents").where("parentEmail", "==", parentEmail).limit(100).get().catch(() => ({ docs: [] })),
          adminDb.collection("individualStudents").where("guardianEmail", "==", parentEmail).limit(100).get().catch(() => ({ docs: [] })),
          adminDb.collection("students").where("parentEmail", "==", parentEmail).limit(100).get().catch(() => ({ docs: [] })),
          adminDb.collection("students").where("guardianEmail", "==", parentEmail).limit(100).get().catch(() => ({ docs: [] })),
          adminDb.collection("enrollment_requests").where("parentEmail", "==", parentEmail).limit(100).get().catch(() => ({ docs: [] }))
        );
      }

      // Explicit child ID lookups
      if (explicitChildIds.size > 0) {
        Array.from(explicitChildIds).forEach(cid => {
          childQueries.push(
            adminDb.collection("individualStudents").doc(cid).get().then(snap => snap.exists ? { docs: [snap] } : { docs: [] }).catch(() => ({ docs: [] })),
            adminDb.collection("students").doc(cid).get().then(snap => snap.exists ? { docs: [snap] } : { docs: [] }).catch(() => ({ docs: [] }))
          );
        });
      }

      const [childSnapsResult, notificationSnap] = await Promise.all([
        Promise.all(childQueries),
        adminDb.collection("notifications").where("recipientId", "==", parentUid).limit(25).get().catch(() => ({ docs: [] }))
      ]);

      const verifiedStudentMap = new Map<string, any>();
      const enrollmentRequestsMap = new Map<string, any>();

      childSnapsResult.forEach((snap: any) => {
        if (!snap?.docs) return;
        snap.docs.forEach((d: any) => {
          const docData = plain(d.data()) || {};
          const colName = d.ref?.parent?.id || "";
          
          if (colName === "enrollment_requests") {
            // Verify enrollment belongs to this parent
            const erParentId = String(docData.parentId || docData.parentUid || "").trim();
            const erParentEmail = String(docData.parentEmail || "").toLowerCase().trim();
            if (erParentId === parentUid || (parentEmail && erParentEmail === parentEmail)) {
              enrollmentRequestsMap.set(d.id, { id: d.id, ...docData });
            }
            return;
          }

          // Skip deleted, archived, or unlinked student records so ghost students never appear
          const normStatus = String(docData.status || "").trim().toLowerCase();
          if (
            docData.deleted === true ||
            docData.isDeleted === true ||
            docData.archived === true ||
            docData.unlinkedFromParent === true ||
            Boolean(docData.deletedAt) ||
            ["deleted", "archived", "unlinked", "removed"].includes(normStatus)
          ) {
            return;
          }

          // Strict security check for student records: MUST explicitly belong to this parent on the student doc!
          // Never trust stale IDs sitting inside parents/{uid} arrays alone.
          const docParentIds = [docData.parentId, docData.parentUid, docData.parentUserId, docData.guardianId]
            .map(v => String(v || "").trim())
            .filter(Boolean);
          const sParentEmail = String(docData.parentEmail || docData.guardianEmail || "").toLowerCase().trim();
          const hasDifferentParentUid = docParentIds.some(id => !id.includes("@") && id !== parentUid);

          const isVerified = docParentIds.includes(parentUid) ||
                             (!hasDifferentParentUid && Boolean(parentEmail) && Boolean(sParentEmail) && sParentEmail === parentEmail);

          if (isVerified) {
            const canonicalId = String(docData.studentDocId || docData.linkedStudentId || d.id);
            const prev = verifiedStudentMap.get(canonicalId);
            if (!prev) {
              verifiedStudentMap.set(canonicalId, safeStudent({ id: canonicalId, ...docData }));
            } else {
              const merged = mergeNonEmptyStudentDocs(prev, safeStudent({ ...docData, id: canonicalId }));
              merged.id = canonicalId;
              verifiedStudentMap.set(canonicalId, merged);
            }
          }
        });
      });

      const verifiedStudents = Array.from(verifiedStudentMap.values());
      const verifiedStudentIds = verifiedStudents.map(s => s.id);
      const verifiedChildLookupIds = Array.from(
        new Set(
          verifiedStudents
            .flatMap(s => [s.id, String(s.firebaseUid || "").trim()])
            .filter(Boolean)
        )
      );
      const verifiedStudentIdSet = new Set<string>(verifiedChildLookupIds);
      const enrollments = Array.from(enrollmentRequestsMap.values());

      // Fetch programme_enrollments for verified children so parent-selected extra programmes
      // (e.g. for a linked school student) appear cleanly as PARENT_FUNDED items.
      const progEnrMap = new Map<string, any>();
      const progEnrQueries: Promise<any>[] = [
        adminDb.collection("programme_enrollments").where("parentId", "==", parentUid).limit(100).get().catch(() => ({ docs: [] })),
      ];
      if (verifiedChildLookupIds.length > 0) {
        for (let i = 0; i < verifiedChildLookupIds.length; i += 10) {
          const chunk = verifiedChildLookupIds.slice(i, i + 10);
          progEnrQueries.push(
            adminDb.collection("programme_enrollments").where("studentDocId", "in", chunk).limit(100).get().catch(() => ({ docs: [] })),
            adminDb.collection("programme_enrollments").where("studentId", "in", chunk).limit(100).get().catch(() => ({ docs: [] })),
            adminDb.collection("programme_enrollments").where("studentUid", "in", chunk).limit(100).get().catch(() => ({ docs: [] }))
          );
        }
      }
      const progEnrSnaps = await Promise.all(progEnrQueries);
      progEnrSnaps.forEach(snap => {
        if (!snap?.docs) return;
        snap.docs.forEach((d: any) => {
          if (!progEnrMap.has(d.id)) {
            progEnrMap.set(d.id, { id: d.id, ...plain(d.data()) });
          }
        });
      });
      const allChildProgrammeEnrollments = Array.from(progEnrMap.values());

      // Fetch billingSubscriptions & published programs catalog for accurate fee & override resolution
      const subQueries: Promise<any>[] = [
        adminDb.collection("billingSubscriptions").where("parentId", "==", parentUid).limit(100).get().catch(() => ({ docs: [] })),
        adminDb.collection("programs").limit(200).get().catch(() => ({ docs: [] })),
      ];
      if (verifiedChildLookupIds.length > 0) {
        for (let i = 0; i < verifiedChildLookupIds.length; i += 10) {
          const chunk = verifiedChildLookupIds.slice(i, i + 10);
          subQueries.push(
            adminDb.collection("billingSubscriptions").where("studentId", "in", chunk).limit(100).get().catch(() => ({ docs: [] })),
            adminDb.collection("billingSubscriptions").where("accountId", "in", chunk).limit(100).get().catch(() => ({ docs: [] }))
          );
        }
      }
      const directSubIds = Array.from(
        new Set([
          ...verifiedStudents.flatMap(s => [
            `parent_${parentUid}_child_${s.id}`,
            `student_${s.id}`,
            ...(s.firebaseUid ? [`parent_${parentUid}_child_${s.firebaseUid}`, `student_${s.firebaseUid}`] : []),
          ]),
          ...allChildProgrammeEnrollments.map(e => `prog_enr_${e.id}`),
        ])
      );
      const childFirebaseUids = Array.from(
        new Set(verifiedStudents.map(s => String(s.firebaseUid || "").trim()).filter(Boolean))
      );

      const [subAndProgSnaps, directSubSnaps, childUserSnaps] = await Promise.all([
        Promise.all(subQueries),
        Promise.all(
          directSubIds.map(sid => adminDb.collection("billingSubscriptions").doc(sid).get().catch(() => null))
        ),
        Promise.all(
          childFirebaseUids.map(uid => adminDb.collection("users").doc(uid).get().catch(() => null))
        ),
      ]);
      const subMap = new Map<string, any>();
      const subByEnrollmentId = new Map<string, any>();
      const subsByChildAlias = new Map<string, any[]>();
      const childUserBillingMap = new Map<string, any>();
      const catalogById = new Map<string, any>();
      const catalogByTitle = new Map<string, any>();

      childUserSnaps.forEach((snap: any) => {
        if (snap?.exists) {
          const uData = plain(snap.data());
          if (uData?.billing && typeof uData.billing === "object") {
            childUserBillingMap.set(snap.id, uData.billing);
          }
        }
      });

      const registerSubDoc = (d: any) => {
        if (!d || subMap.has(d.id)) return;
        const sData = { id: d.id, ...plain(typeof d.data === "function" ? d.data() : d) };
        subMap.set(d.id, sData);
        if (sData.programmeEnrollmentId) {
          subByEnrollmentId.set(String(sData.programmeEnrollmentId), sData);
        }
        const aliases = [sData.studentId, sData.studentUid, sData.accountId]
          .map(v => String(v || "").trim())
          .filter(Boolean);
        for (const alias of aliases) {
          const list = subsByChildAlias.get(alias) || [];
          list.push(sData);
          subsByChildAlias.set(alias, list);
        }
      };

      subAndProgSnaps.forEach((snap: any, idx: number) => {
        if (!snap?.docs) return;
        if (idx === 1) {
          snap.docs.forEach((d: any) => {
            const pData = { id: d.id, ...plain(d.data()) };
            catalogById.set(d.id, pData);
            const t = String(pData.title || pData.name || "").trim().toLowerCase();
            if (t) catalogByTitle.set(t, pData);
          });
          return;
        }
        snap.docs.forEach(registerSubDoc);
      });
      directSubSnaps.forEach((snap: any) => {
        if (snap?.exists) registerSubDoc(snap);
      });

      const lookupCatalogFee = (progId: string, progName: string, mode?: string): number => {
        const hit =
          (progId ? catalogById.get(progId) : null) ||
          (progName ? catalogByTitle.get(progName.trim().toLowerCase()) : null) ||
          null;
        return resolveCatalogProgramFee(hit, mode);
      };

      const readSubOverrideMeta = (subDoc: any, nowMsVal: number) => {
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
          overrideExpiresAt: hasActiveOverride ? plain(ov.expiresAt) : null,
          overrideReason: hasActiveOverride ? String(ov.reason || "") : null,
          isExempt,
          exemptionReason: isExempt ? String(subDoc?.exemption?.reason || "") : null,
        };
      };

      // Fetch payments belonging strictly to this parent or their verified children
      const paymentQueries = [
        adminDb.collection("payments").where("parentId", "==", parentUid).limit(100).get().catch(() => ({ docs: [] })),
        adminDb.collection("payments").where("userId", "==", parentUid).limit(100).get().catch(() => ({ docs: [] }))
      ];

      if (parentEmail) {
        paymentQueries.push(
          adminDb.collection("payments").where("email", "==", parentEmail).limit(100).get().catch(() => ({ docs: [] })),
          adminDb.collection("payments").where("payerEmail", "==", parentEmail).limit(100).get().catch(() => ({ docs: [] }))
        );
      }

      if (verifiedChildLookupIds.length > 0) {
        // Query payments for verified student IDs in chunks of 10
        for (let i = 0; i < verifiedChildLookupIds.length; i += 10) {
          const chunk = verifiedChildLookupIds.slice(i, i + 10);
          paymentQueries.push(
            adminDb.collection("payments").where("studentId", "in", chunk).limit(100).get().catch(() => ({ docs: [] })),
            adminDb.collection("payments").where("userId", "in", chunk).limit(100).get().catch(() => ({ docs: [] }))
          );
        }
      }

      const paymentSnaps = await Promise.all(paymentQueries);
      const paymentMap = new Map<string, any>();
      paymentSnaps.forEach(snap => {
        if (!snap?.docs) return;
        snap.docs.forEach((d: any) => {
          if (!paymentMap.has(d.id)) {
            paymentMap.set(d.id, { id: d.id, ...plain(d.data()) });
          }
        });
      });

      // Strictly exclude school-billed payments from parent payment history
      const payments = Array.from(paymentMap.values())
        .filter((p) => isPaymentVisibleInParentHistory(p, { parentUid, childIds: verifiedStudentIdSet }))
        .sort(
          (a, b) => new Date(b.paidAt || b.createdAt || 0).getTime() - new Date(a.paidAt || a.createdAt || 0).getTime()
        );

      // Build structured hierarchical fee items per verified child:
      //  - feeItems: strictly PARENT_FUNDED payable obligations
      //  - schoolSponsoredItems: informational read-only items billed to the school
      const feeItems: any[] = [];
      const schoolSponsoredItems: any[] = [];
      const nowDate = new Date();
      const nowMs = nowDate.getTime();
      const fourWeeksMs = 28 * 24 * 60 * 60 * 1000;

      // Batch-fetch tutor/portal courseProgress & approved priorLearningRecognitions (quota-safe)
      const progressByChildId = new Map<string, any[]>();
      const priorByChildId = new Map<string, any[]>();
      const progressQueries: Promise<any>[] = [];
      const priorQueries: Promise<any>[] = [];
      for (let i = 0; i < verifiedChildLookupIds.length; i += 10) {
        const chunk = verifiedChildLookupIds.slice(i, i + 10);
        progressQueries.push(
          adminDb.collection("courseProgress").where("studentId", "in", chunk).limit(100).get().catch(() => ({ docs: [] }))
        );
        priorQueries.push(
          adminDb.collection("priorLearningRecognitions").where("studentId", "in", chunk).limit(100).get().catch(() => ({ docs: [] }))
        );
      }
      const [progressSnaps, priorSnaps] = await Promise.all([
        Promise.all(progressQueries),
        Promise.all(priorQueries),
      ]);
      const seenProgRecs = new Set<string>();
      for (const snap of progressSnaps) {
        for (const d of (snap as any)?.docs || []) {
          if (seenProgRecs.has(d.id)) continue;
          seenProgRecs.add(d.id);
          const rec = { id: d.id, ...plain(d.data()) };
          const sid = String(rec.studentId || "").trim();
          if (!sid) continue;
          const list = progressByChildId.get(sid) || [];
          list.push(rec);
          progressByChildId.set(sid, list);
        }
      }
      const seenPriorRecs = new Set<string>();
      for (const snap of priorSnaps) {
        for (const d of (snap as any)?.docs || []) {
          if (seenPriorRecs.has(d.id)) continue;
          seenPriorRecs.add(d.id);
          const rec = { id: d.id, ...plain(d.data()) };
          const sid = String(rec.studentId || "").trim();
          if (!sid) continue;
          const list = priorByChildId.get(sid) || [];
          list.push(rec);
          priorByChildId.set(sid, list);
        }
      }

      const childSeriesMap = new Map<string, ReturnType<typeof resolveStudentSeriesBillingState>>();
      const enrichedStudents = verifiedStudents.map((child) => {
        const childFbUid = String(child.firebaseUid || "").trim();
        const childProgRecs = [
          ...(progressByChildId.get(child.id) || []),
          ...(childFbUid && childFbUid !== child.id ? progressByChildId.get(childFbUid) || [] : []),
        ];
        const childPriorRecs = [
          ...(priorByChildId.get(child.id) || []),
          ...(childFbUid && childFbUid !== child.id ? priorByChildId.get(childFbUid) || [] : []),
        ];
        const seriesRes = resolveStudentSeriesBillingState({
          student: child,
          catalogPrograms: catalogById,
          courseProgressRecords: childProgRecs,
          priorLearningRecords: childPriorRecs,
          teachingMode: String(child.deliveryType || child.teachingMode || ""),
        });
        childSeriesMap.set(child.id, seriesRes);
        return {
          ...child,
          isSchoolStudent: isSchoolStudentRecord(child),
          completedProgramIds: seriesRes.allCompletedStageIds,
          enrolledSeriesTitle: seriesRes.primarySeriesPathway?.seriesTitle || null,
          currentBillableStageTitle: seriesRes.primaryBillableStage?.title || null,
          nextScheduledStageTitle: seriesRes.primarySeriesPathway?.nextStage?.title || null,
        };
      });

      enrichedStudents.forEach(child => {
        const isSchoolChild = isSchoolStudentRecord(child);
        const childName = child.fullName || child.studentName || child.name || "Student";
        const childPlan = child.programTitle || child.programName || child.plan || child.track || "Academy Track";
        const parentAssignedBase = Number((user as any).billing?.baseAmount || 0);
        const childFbUid = String(child.firebaseUid || "").trim();
        const childUserBilling = childFbUid ? childUserBillingMap.get(childFbUid) || null : null;
        const childSubCandidates = [
          subMap.get(`parent_${parentUid}_child_${child.id}`),
          ...(childFbUid ? [subMap.get(`parent_${parentUid}_child_${childFbUid}`), subMap.get(`student_${childFbUid}`)] : []),
          subMap.get(`student_${child.id}`),
          ...(subsByChildAlias.get(child.id) || []),
          ...(childFbUid ? subsByChildAlias.get(childFbUid) || [] : []),
        ].filter(Boolean);
        const childSub = selectPreferredStudentSubscription(childSubCandidates, nowDate);
        const childOverrideMeta = readSubOverrideMeta(childSub, nowMs);
        const childIsPartial = isPartiallyPaidStatus(child.paymentStatus ?? childSub?.status ?? childUserBilling?.status ?? child.status);
        const childContractFee =
          resolveProgrammeContractFee(child, childSub) ||
          (!isSchoolChild ? (resolveProgrammeContractFee(childUserBilling) || parentAssignedBase) : 0);
        const childAmountPaid = Math.max(0, Number(child.amountPaid ?? childSub?.amountPaid ?? childUserBilling?.amountPaid ?? 0));
        const childSubCovered = isSubscriptionRecordCurrentlyCovered(childSub, nowDate);
        const childUserBillingCovered = !isSchoolChild && isSubscriptionRecordCurrentlyCovered(childUserBilling, nowDate);
        const childPaidThroughValid =
          isRecordCurrentlyPaidThrough(child, nowDate) ||
          isSubscriptionRecordCurrentlyCovered(child, nowDate) ||
          childSubCovered ||
          childUserBillingCovered;
        const childRemaining = resolveProgrammeRemainingBalance({
          contractFee: childContractFee,
          amountPaid: childAmountPaid,
          rawRemainingBalance: child.remainingBalance ?? childSub?.remainingBalance ?? childUserBilling?.remainingBalance,
          isPaid: childPaidThroughValid || String(child.paymentStatus || "").toUpperCase() === "PAID",
          billingSource: isSchoolChild ? "SCHOOL_FUNDED" : "PARENT_FUNDED",
        });
        const childFee = isSchoolChild ? 0 : (childIsPartial && childRemaining > 0 ? childRemaining : childContractFee);
        const childTutorId = String(child.tutorId || child.staffId || child.assignedTutorId || child.assignedStaffId || child.instructorId || "").trim();
        const childTutorName = String(child.tutorName || child.assignedTutorName || child.mentorName || "Assigned Academy Tutor").trim();
        const childValidUntil =
          extractRecordPeriodEndIso(childSub) ||
          extractRecordPeriodEndIso(child) ||
          extractRecordPeriodEndIso(childUserBilling) ||
          child.paidThrough ||
          child.nextDueDate ||
          child.currentPeriodEndAt ||
          null;

        // CRITICAL: Academic pathway arrays (selectedProgramIds, assignedProgramIds, etc.)
        // MUST NEVER be placed in activeProgramIds for billing; only genuine current enrolment
        // identifiers belong here.
        const activeProgramIds = new Set<string>(
          [
            child.currentProgramId,
            child.programId,
            child.approvedProgramId,
          ]
            .map((v: any) => String(v || "").trim())
            .filter(Boolean)
        );
        const activeProgramNames = new Set<string>(
          [child.programTitle, child.programName, child.approvedProgramTitle, child.plan, child.track]
            .map((v: any) => String(v || "").trim().toLowerCase())
            .filter(Boolean)
        );

        const matchesVerifiedRecentPayment = (p: any, progId?: string, progName?: string) => {
          if (!isSuccessfulPayment(p)) return false;
          if (p.reversed === true || String(p.reversalStatus || "").toUpperCase() === "REVERSED") return false;
          const matchesStudent =
            p.studentId === child.id ||
            (Boolean(childFbUid) && (p.studentId === childFbUid || p.userId === childFbUid)) ||
            (Array.isArray(p.studentIds) && (p.studentIds.includes(child.id) || (Boolean(childFbUid) && p.studentIds.includes(childFbUid))));
          if (!matchesStudent) return false;

          const paymentValidUntil = p.paidThrough || p.nextDueDate || p.currentPeriodEndAt;
          if (paymentValidUntil) {
            const validMs = new Date(paymentValidUntil).getTime();
            if (!Number.isFinite(validMs) || validMs <= nowMs) return false;
          } else {
            const paidTime = new Date(p.paidAt || p.createdAt || 0).getTime();
            if (!(nowMs - paidTime < fourWeeksMs)) return false;
          }

          if (!progId && !progName) return true;
          if (Array.isArray(p.selectedItems) && p.selectedItems.length > 0) {
            return p.selectedItems.some((item: any) =>
              item &&
              (item.childId === child.id || (Boolean(childFbUid) && item.childId === childFbUid)) &&
              ((progId && item.programId === progId) || (progName && String(item.programName || "").toLowerCase() === progName.toLowerCase()))
            );
          }
          const pPlanName = String(p.planName || p.programTitle || p.plan || "").toLowerCase();
          return !pPlanName || (Boolean(progName) && pPlanName.includes(progName!.toLowerCase())) || (Boolean(progId) && (p.planId === progId || p.programId === progId));
        };

        const seenProgrammeKeys = new Set<string>();
        const claimUniqueKeys = (entry: Record<string, any>): boolean => {
          const keys = buildProgrammeDedupKeys(entry);
          if (keys.some((k) => seenProgrammeKeys.has(k))) return false;
          keys.forEach((k) => seenProgrammeKeys.add(k));
          return true;
        };

        // 1. Include active programme_enrollments linked to this child
        const matchingChildEnrollments = allChildProgrammeEnrollments.filter((enr) => {
          const enrChildIds = [enr.studentDocId, enr.studentId, enr.childId, enr.studentUid]
            .map((v) => String(v || "").trim())
            .filter(Boolean);
          return (
            enrChildIds.includes(child.id) ||
            (Boolean(child.firebaseUid) && enrChildIds.includes(String(child.firebaseUid)))
          );
        });

        let hadAnyExplicitEnrolment = matchingChildEnrollments.length > 0;
        const childProgEnrollments = matchingChildEnrollments.filter((enr) => {
          const isHist =
            isNonBillableOrHistoricalProgramme(enr, child, nowDate) ||
            isHistoricalOrNonBillableProgrammeEntry(enr, activeProgramIds, activeProgramNames, nowDate);
          if (isHist) {
            // Claim dedup keys so a stale embedded enrolledPrograms copy cannot resurrect a completed programme
            buildProgrammeDedupKeys(enr).forEach((k) => seenProgrammeKeys.add(k));
            return false;
          }
          return true;
        });

        childProgEnrollments.forEach((enr) => {
          const progId = String(enr.programId || enr.id || "").trim();
          const progName = String(enr.programTitle || enr.programName || enr.title || childPlan).trim();
          if (!claimUniqueKeys({ ...enr, programmeEnrollmentId: enr.id, programId: progId, programTitle: progName })) return;

          const billingSource = classifyProgrammeBillingSource(enr, child);
          const enrSub = subByEnrollmentId.get(enr.id) || subMap.get(`prog_enr_${enr.id}`) || null;
          const childCoversEnr = !enrSub && doesChildSubCoverProgramme(childSub, enr, nowDate);
          const effectiveEnrSub = enrSub || (childCoversEnr ? childSub : null);
          const ovMeta = readSubOverrideMeta(effectiveEnrSub, nowMs);
          const enrStatusNorm = String(enr.paymentStatus || enr.enrollmentStatus || enr.status || "").toUpperCase();
          const rawEnrPaid = Number(enr.amountPaid ?? effectiveEnrSub?.amountPaid ?? 0);
          const enrPaid = rawEnrPaid > 0 ? rawEnrPaid : childCoversEnr ? childAmountPaid : 0;
          const enrMode = String(enr.deliveryType || enr.teachingMode || child.deliveryType || child.teachingMode || "").trim();
          const catalogFee = lookupCatalogFee(progId, progName, enrMode);
          const feeResolved = resolveCanonicalProgrammeFee({
            record: enr,
            subscription: effectiveEnrSub,
            catalogFee,
            billingSource,
          });
          const contractFee = feeResolved.agreedFee;
          const isPaid =
            (billingSource === "PARENT_FUNDED" && feeResolved.isExplicitZero && contractFee === 0) ||
            enrStatusNorm === "PAID" ||
            enrStatusNorm === "COMPLETED" ||
            isRecordCurrentlyPaidThrough(enr, nowDate) ||
            isSubscriptionRecordCurrentlyCovered(enr, nowDate) ||
            isSubscriptionRecordCurrentlyCovered(enrSub, nowDate) ||
            childCoversEnr ||
            matchesVerifiedRecentPayment(enr, progId, progName) ||
            payments.some((p) => matchesVerifiedRecentPayment(p, progId, progName));
          const amount = resolveProgrammeRemainingBalance({
            contractFee,
            amountPaid: enrPaid,
            rawRemainingBalance:
              feeResolved.isCustomAgreement
                ? Math.max(0, contractFee - enrPaid)
                : (enr.remainingBalance ?? effectiveEnrSub?.remainingBalance),
            isPaid,
            billingSource,
          });
          const enrTutorId = String(enr.tutorId || enr.assignedTutorId || childTutorId);
          const enrTutorName = String(enr.tutorName || enr.assignedTutorName || childTutorName);
          const resolvedEnrNextDueDate =
            resolveAuthoritativeNextDueDate({
              record: enr,
              subscription: effectiveEnrSub || childSub,
              childFallback: child,
            }) ||
            extractRecordPeriodEndIso(enr) ||
            extractRecordPeriodEndIso(effectiveEnrSub || childSub) ||
            childValidUntil;
          const resolvedEnrValidUntil =
            resolveAuthoritativeNextDueDate({
              record: enr,
              subscription: effectiveEnrSub,
              childFallback: childCoversEnr ? child : null,
            }) ||
            extractRecordPeriodEndIso(enr) ||
            extractRecordPeriodEndIso(effectiveEnrSub) ||
            (childCoversEnr ? childValidUntil : null);

          const displayStatus = resolveParentDisplayPaymentStatus({
            billingSource,
            isPaid,
            amountPaid: enrPaid,
            remainingBalance: amount,
            rawStatus: enrStatusNorm,
            nextDueDate: resolvedEnrNextDueDate,
            now: nowDate,
          });

          const baseItem = sanitizeFeeItemForParent({
            id: `${child.id}::${enrTutorId || "unassigned"}::${progId || enr.id}`,
            programmeEnrollmentId: enr.id,
            childId: child.id,
            childName,
            childUsername: child.username,
            childClass: child.class || child.grade || "Standard Track",
            schoolName: isSchoolChild ? String(child.schoolName || enr.schoolName || "Affiliated School") : "",
            tutorId: enrTutorId,
            tutorName: enrTutorName,
            programId: progId || enr.id,
            programName: progName,
            billingSource,
            amount: billingSource === "SCHOOL_FUNDED" || billingSource === "COMPLIMENTARY" ? 0 : amount,
            contractAmount: Math.max(0, contractFee),
            amountPaid: Math.max(0, enrPaid),
            status: isPaid ? "PAID" : isPartiallyPaidStatus(enrStatusNorm) || (enrPaid > 0 && amount > 0) ? "PARTIALLY_PAID" : "DUE",
            displayStatus,
            cycle: enr.cycle || enr.billingCycle || child.cycle || "monthly",
            paidThrough: resolvedEnrValidUntil,
            nextDueDate: resolvedEnrNextDueDate,
            ...ovMeta,
          });

          if (billingSource === "SCHOOL_FUNDED") {
            schoolSponsoredItems.push({ ...baseItem, billedTo: "SCHOOL" });
          } else if (billingSource === "PARENT_FUNDED") {
            feeItems.push({ ...baseItem, billedTo: "PARENT" });
          }
        });

        // 2. Active enrolledPrograms objects on the student record
        const rawEnrolledObjects = Array.isArray(child.enrolledPrograms)
          ? child.enrolledPrograms.filter((ep: any) => ep && typeof ep === "object")
          : [];
        if (rawEnrolledObjects.length > 0) hadAnyExplicitEnrolment = true;
        const activeEnrolledPrograms = rawEnrolledObjects.filter((ep: any) => {
          const isHist =
            isNonBillableOrHistoricalProgramme(ep, child, nowDate) ||
            isHistoricalOrNonBillableProgrammeEntry(ep, activeProgramIds, activeProgramNames, nowDate);
          if (isHist) {
            buildProgrammeDedupKeys(ep).forEach((k) => seenProgrammeKeys.add(k));
            return false;
          }
          return true;
        });

        if (activeEnrolledPrograms.length > 0) {
          activeEnrolledPrograms.forEach((ep: any, index: number) => {
            const progId = String(ep.programId || ep.id || `prog_${index}`);
            const progName = String(ep.name || ep.programName || ep.title || childPlan);
            if (!claimUniqueKeys({ ...ep, programId: progId, programTitle: progName })) return;

            const billingSource = classifyProgrammeBillingSource(ep, child);
            const epTutorId = String(ep.tutorId || ep.assignedTutorId || childTutorId);
            const epTutorName = String(ep.tutorName || ep.assignedTutorName || childTutorName);
            const epMode = String(ep.deliveryType || ep.teachingMode || child.deliveryType || child.teachingMode || "").trim();
            const catalogFee = lookupCatalogFee(progId, progName, epMode);
            const splitChildFee = !isSchoolChild && childContractFee > 0 ? Math.round(childContractFee / activeEnrolledPrograms.length) : 0;
            const feeResolved = resolveCanonicalProgrammeFee({
              record: ep,
              catalogFee,
              legacyFallbackRecord: splitChildFee > 0 ? { agreedFee: splitChildFee } : null,
              billingSource,
            });
            const contractFee = feeResolved.agreedFee;
            const rawEpPaid = Number(ep.amountPaid ?? 0);
            const epCoveredByChildSub = !isSchoolChild && doesChildSubCoverProgramme(childSub, ep, nowDate);
            const epPaid = rawEpPaid > 0 ? rawEpPaid : epCoveredByChildSub ? childAmountPaid : 0;

            const epPaidThroughValid =
              isRecordCurrentlyPaidThrough(ep, nowDate) ||
              isSubscriptionRecordCurrentlyCovered(ep, nowDate) ||
              epCoveredByChildSub ||
              (!isSchoolChild && !childSub && childPaidThroughValid);
            const hasMatchingPaid =
              epPaidThroughValid ||
              matchesVerifiedRecentPayment(ep, progId, progName) ||
              payments.some(p => matchesVerifiedRecentPayment(p, progId, progName));
            const epStatusNorm = String(ep.paymentStatus || ep.status || "").toUpperCase();
            const isPaid =
              (billingSource === "PARENT_FUNDED" && feeResolved.isExplicitZero && contractFee === 0) ||
              epStatusNorm === "PAID" ||
              epStatusNorm === "COMPLETED" ||
              hasMatchingPaid;
            const progAmount = resolveProgrammeRemainingBalance({
              contractFee,
              amountPaid: epPaid,
              rawRemainingBalance:
                feeResolved.isCustomAgreement ? Math.max(0, contractFee - epPaid) : ep.remainingBalance,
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
              childValidUntil;
            const epValidUntil =
              resolveAuthoritativeNextDueDate({
                record: ep,
                subscription: epCoveredByChildSub ? childSub : null,
                childFallback: epCoveredByChildSub || !isSchoolChild ? child : null,
              }) ||
              extractRecordPeriodEndIso(ep) ||
              (epCoveredByChildSub || !isSchoolChild ? childValidUntil : null);

            const displayStatus = resolveParentDisplayPaymentStatus({
              billingSource,
              isPaid,
              amountPaid: epPaid,
              remainingBalance: progAmount,
              rawStatus: epStatusNorm,
              nextDueDate: epNextDueDate,
              now: nowDate,
            });

            const itemObj = sanitizeFeeItemForParent({
              id: `${child.id}::${epTutorId || "unassigned"}::${progId}`,
              childId: child.id,
              childName,
              childUsername: child.username,
              childClass: child.class || child.grade || "Standard Track",
              schoolName: isSchoolChild ? String(child.schoolName || ep.schoolName || "Affiliated School") : "",
              tutorId: epTutorId,
              tutorName: epTutorName,
              programId: progId,
              programName: progName,
              billingSource,
              amount:
                billingSource === "SCHOOL_FUNDED" || billingSource === "COMPLIMENTARY"
                  ? 0
                  : progAmount,
              contractAmount: Math.max(0, contractFee),
              amountPaid: Math.max(0, epPaid),
              status: isPaid
                ? "PAID"
                : isPartiallyPaidStatus(epStatusNorm) || (epPaid > 0 && progAmount > 0)
                  ? "PARTIALLY_PAID"
                  : "DUE",
              displayStatus,
              cycle: ep.cycle || child.cycle || "monthly",
              paidThrough: epValidUntil,
              nextDueDate: epNextDueDate,
              ...childOverrideMeta,
            });

            if (billingSource === "SCHOOL_FUNDED") {
              schoolSponsoredItems.push({ ...itemObj, billedTo: "SCHOOL" });
            } else if (billingSource === "PARENT_FUNDED") {
              feeItems.push({ ...itemObj, billedTo: "PARENT" });
            }
          });
        } else if (isSchoolChild && classifyProgrammeBillingSource(null, child) === "SCHOOL_FUNDED") {
          // School learner's un-switched core programme is strictly SCHOOL_FUNDED — never billed to parent!
          schoolSponsoredItems.push({
            id: `${child.id}::${childTutorId || "unassigned"}::core_program`,
            childId: child.id,
            childName,
            childUsername: child.username,
            childClass: child.class || child.grade || "School Track",
            schoolName: String(child.schoolName || "Affiliated School"),
            tutorId: childTutorId,
            tutorName: childTutorName,
            programId: String(child.currentProgramId || child.programId || "core_program"),
            programName: childPlan,
            billingSource: "SCHOOL_FUNDED",
            billedTo: "SCHOOL",
            amount: 0,
            contractAmount: 0,
            status: "SCHOOL_BILLED",
            displayStatus: "SCHOOL_BILLED",
            cycle: child.cycle || "termly",
            paidThrough: null,
            nextDueDate: null,
          });
        } else if (!hadAnyExplicitEnrolment && !isSchoolChild && Array.isArray(child.subjects) && child.subjects.length > 1) {
          const perSubjectFee = childFee > 0 ? Math.round(childFee / child.subjects.length) : 0;
          child.subjects.forEach((subj: string, index: number) => {
            const progId = `subj_${index}_${subj.toLowerCase().replace(/[^a-z0-9]/g, "_")}`;
            const progName = String(subj).trim();
            const hasMatchingPaid =
              childPaidThroughValid ||
              String(child.paymentStatus || "").toUpperCase() === "PAID" ||
              childSubCovered ||
              childUserBillingCovered ||
              payments.some(p => matchesVerifiedRecentPayment(p, progId, progName));

            const subjAmt = hasMatchingPaid ? 0 : (perSubjectFee > 0 ? perSubjectFee : 0);
            feeItems.push(sanitizeFeeItemForParent({
              id: `${child.id}::${childTutorId || "unassigned"}::${progId}`,
              childId: child.id,
              childName,
              childUsername: child.username,
              childClass: child.class || child.grade || "Standard Track",
              tutorId: childTutorId,
              tutorName: childTutorName,
              programId: progId,
              programName: progName,
              billingSource: "PARENT_FUNDED",
              billedTo: "PARENT",
              amount: subjAmt,
              contractAmount: perSubjectFee > 0 ? perSubjectFee : 0,
              status: hasMatchingPaid ? "PAID" : childIsPartial ? "PARTIALLY_PAID" : "DUE",
              displayStatus: resolveParentDisplayPaymentStatus({
                billingSource: "PARENT_FUNDED",
                isPaid: hasMatchingPaid,
                amountPaid: 0,
                remainingBalance: subjAmt,
                rawStatus: child.paymentStatus,
                nextDueDate: childValidUntil,
                now: nowDate,
              }),
              cycle: child.cycle || "monthly",
              paidThrough: childValidUntil,
              nextDueDate: childValidUntil,
              ...childOverrideMeta,
            }));
          });
        } else if (
          shouldSynthesizeActiveConfiguredProgramme({
            hadAnyStructuredExplicitEnrolment: hadAnyExplicitEnrolment,
            childIsNonBillableOrHistorical: isNonBillableOrHistoricalProgramme(child, child, nowDate),
            activeStageId: child.currentBillableProgramId || child.currentProgramId || child.programId || (Array.isArray(child.selectedProgramIds) ? child.selectedProgramIds[0] : null),
            activeStageName: child.currentBillableProgramTitle || child.programTitle || child.programName || null,
            child,
            completedIds: new Set(
              [
                ...(Array.isArray(child.completedProgramIds) ? child.completedProgramIds : []),
                ...(Array.isArray(child.completedStageIds) ? child.completedStageIds : []),
                ...(Array.isArray(child.priorRecognisedProgramIds) ? child.priorRecognisedProgramIds : []),
              ]
                .map((v: any) => String(v || "").trim())
                .filter(Boolean)
            ),
            historicalDedupKeys: seenProgrammeKeys,
          })
        ) {
          const coreBillingSource = classifyProgrammeBillingSource(null, child);
          const hasMatchingPaid =
            childPaidThroughValid ||
            String(child.paymentStatus || "").toUpperCase() === "PAID" ||
            childSubCovered ||
            childUserBillingCovered ||
            payments.some(p => matchesVerifiedRecentPayment(p));

          if (coreBillingSource === "PARENT_FUNDED") {
            const coreProgId = String(
              child.currentBillableProgramId ||
                child.currentProgramId ||
                child.programId ||
                (Array.isArray(child.selectedProgramIds) ? child.selectedProgramIds[0] : "") ||
                "core_program"
            );
            const coreDeliveryMode = String(child.deliveryType || child.teachingMode || "").trim();
            const catalogFee = lookupCatalogFee(coreProgId, childPlan, coreDeliveryMode);
            const feeResolved = resolveCanonicalProgrammeFee({
              record: child,
              subscription: childSub,
              legacyFallbackRecord: childUserBilling,
              catalogFee,
              billingSource: coreBillingSource,
            });
            const effectiveContractFee = feeResolved.agreedFee;
            const effectiveIsPaid = hasMatchingPaid || (feeResolved.isExplicitZero && effectiveContractFee === 0);
            const corePayable = resolveProgrammeRemainingBalance({
              contractFee: effectiveContractFee,
              amountPaid: childAmountPaid,
              rawRemainingBalance:
                feeResolved.isCustomAgreement
                  ? Math.max(0, effectiveContractFee - childAmountPaid)
                  : (child.remainingBalance ?? childSub?.remainingBalance ?? childUserBilling?.remainingBalance),
              isPaid: effectiveIsPaid,
              billingSource: coreBillingSource,
            });
            const displayStatus = resolveParentDisplayPaymentStatus({
              billingSource: coreBillingSource,
              isPaid: effectiveIsPaid,
              amountPaid: childAmountPaid,
              remainingBalance: corePayable,
              rawStatus: child.paymentStatus,
              nextDueDate: childValidUntil,
              now: nowDate,
            });
            feeItems.push(sanitizeFeeItemForParent({
              id: `${child.id}::${childTutorId || "unassigned"}::core_program`,
              childId: child.id,
              childName,
              childUsername: child.username,
              childClass: child.class || child.grade || "Standard Track",
              tutorId: childTutorId,
              tutorName: childTutorName,
              programId: coreProgId,
              programName: childPlan,
              billingSource: "PARENT_FUNDED",
              billedTo: "PARENT",
              amount: corePayable,
              contractAmount: effectiveContractFee,
              amountPaid: childAmountPaid,
              status: effectiveIsPaid ? "PAID" : childIsPartial || (childAmountPaid > 0 && corePayable > 0) ? "PARTIALLY_PAID" : "DUE",
              displayStatus,
              cycle: child.cycle || "monthly",
              paidThrough: childValidUntil,
              nextDueDate: childValidUntil,
              ...childOverrideMeta,
            }));
          } else if (coreBillingSource === "SCHOOL_FUNDED") {
            schoolSponsoredItems.push({
              id: `${child.id}::${childTutorId || "unassigned"}::core_program`,
              childId: child.id,
              childName,
              childUsername: child.username,
              childClass: child.class || child.grade || "School Track",
              schoolName: String(child.schoolName || "Affiliated School"),
              tutorId: childTutorId,
              tutorName: childTutorName,
              programId: String(child.currentProgramId || child.programId || "core_program"),
              programName: childPlan,
              billingSource: "SCHOOL_FUNDED",
              billedTo: "SCHOOL",
              amount: 0,
              contractAmount: 0,
              status: "SCHOOL_BILLED",
              displayStatus: "SCHOOL_BILLED",
              cycle: child.cycle || "termly",
              paidThrough: null,
              nextDueDate: null,
            });
          }
        }
      });

      // Apply series-aware current-stage resolution & automatic cycle rollover on parent fee items
      const childByIdMap = new Map<string, any>(enrichedStudents.map((s) => [s.id, s]));
      const finalParentFeeItems: any[] = [];
      const claimedSeriesByChild = new Set<string>();
      const claimedProgramByChild = new Set<string>();

      for (const fi of feeItems) {
        const cid = String(fi.childId || "");
        const childObj = childByIdMap.get(cid);
        const seriesRes = childSeriesMap.get(cid);
        if (!seriesRes) {
          finalParentFeeItems.push(fi);
          continue;
        }
        const autoAdvanceEnabled = childObj?.autoAdvanceToNextStage !== false;
        const rollover = evaluateAutomaticSeriesBillingRollover({
          entryProgramId: String(fi.programId || ""),
          entryIsPaid: String(fi.status || "").toUpperCase() === "PAID",
          entryPaidThroughIso: fi.paidThrough || fi.nextDueDate || null,
          autoAdvanceEnabled,
          seriesResolution: seriesRes,
          now: nowDate,
        });
        const pathway = rollover.pathway;
        if (pathway?.isMultiStageSeries) {
          const seriesKey = `${cid}::${pathway.seriesId}`;
          if (claimedSeriesByChild.has(seriesKey)) continue;
          claimedSeriesByChild.add(seriesKey);
        }

        let updatedFi = { ...fi };
        if (rollover.shouldSwitch && rollover.targetStage) {
          const target = rollover.targetStage;
          if (rollover.reason === "BILLING_CYCLE_ARRIVED" || rollover.reason === "STAGE_COMPLETED") {
            const nextFee = Math.max(0, Number(target.fee || 0));
            updatedFi = {
              ...fi,
              programId: target.programId,
              programName: target.title,
              amount: nextFee,
              contractAmount: nextFee,
              amountPaid: 0,
              status: nextFee === 0 ? "PAID" : "DUE",
              displayStatus: nextFee === 0 ? "PAID" : "UNPAID",
            };
          } else {
            const stageFee = Number(fi.contractAmount || 0) > 0 ? Number(fi.contractAmount) : Math.max(0, Number(target.fee || 0));
            const paidSoFar = Math.max(0, Number(fi.amountPaid || 0));
            const isPaidNow = String(fi.status || "").toUpperCase() === "PAID";
            updatedFi = {
              ...fi,
              programId: target.programId,
              programName: target.title,
              contractAmount: stageFee,
              amount: isPaidNow ? 0 : Math.max(0, stageFee - paidSoFar),
            };
          }
        }

        const progDedupKey = `${cid}::${String(updatedFi.programId || "")}`;
        if (claimedProgramByChild.has(progDedupKey)) continue;
        claimedProgramByChild.add(progDedupKey);

        const nextStage = rollover.nextAfterTargetStage || pathway?.nextStage || null;
        finalParentFeeItems.push({
          ...updatedFi,
          enrolledSeriesTitle: pathway?.seriesTitle || null,
          isMultiStageSeries: Boolean(pathway?.isMultiStageSeries),
          currentStageIndex: pathway?.currentStageIndex || 0,
          totalStages: pathway?.totalStages || 0,
          completedStagesCount: pathway?.completedCount || 0,
          nextStageTitle: nextStage?.title || null,
        });
      }

      const earliestNextDueDate = resolveEarliestPayableDueDate(finalParentFeeItems);

      return {
        statusCode: 200,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
        body: JSON.stringify({
          role,
          config,
          parentBilling: (user as any).billing || null,
          payments,
          billingSummary: billingSummary(payments),
          enrollments,
          students: enrichedStudents,
          feeItems: finalParentFeeItems.map((fi) => sanitizeFeeItemForParent(fi)),
          schoolSponsoredItems: schoolSponsoredItems.map((si) => sanitizeFeeItemForParent(si)),
          earliestNextDueDate,
          notifications: notificationSnap.docs.map(doc => ({ id: doc.id, ...plain(doc.data()) }))
        })
      };
    }

    // Student Role
    if (role === "student") {
      // Find if this student is registered by a school or parent
      let studentRecord: any = null;
      const studentDocId = String((user as any).studentDocId || "");
      if (studentDocId) {
        const snap = await adminDb.collection("individualStudents").doc(studentDocId).get();
        if (snap.exists) studentRecord = { id: snap.id, ...plain(snap.data()) };
      }
      if (!studentRecord) {
        const byUidSnap = await adminDb.collection("individualStudents").where("firebaseUid", "==", decoded.uid).limit(1).get();
        if (!byUidSnap.empty) studentRecord = { id: byUidSnap.docs[0].id, ...plain(byUidSnap.docs[0].data()) };
      }
      if (!studentRecord) {
        const byEmailSnap = await adminDb.collection("individualStudents").where("email", "==", decoded.email?.toLowerCase() || "").limit(1).get();
        if (!byEmailSnap.empty) studentRecord = { id: byEmailSnap.docs[0].id, ...plain(byEmailSnap.docs[0].data()) };
      }

      const schoolId = String(studentRecord?.schoolId || (user as any).schoolId || "");
      const parentId = String(studentRecord?.parentId || (user as any).parentId || "");

      // Load student's self-funded programme enrolments
      const progEnrollSnap = await adminDb
        .collection("programme_enrollments")
        .where("studentUid", "==", decoded.uid)
        .limit(50)
        .get()
        .catch(() => ({ docs: [] } as any));
      const programmeEnrollments = progEnrollSnap.docs
        .map((d: any) => ({
          id: d.id,
          ...plain(d.data()),
        }))
        .filter((enr: any) => !isHistoricalOrNonBillableProgrammeEntry(enr));

      const QUALIFYING_SELF_FUNDED_STATUSES = new Set([
        "APPROVED_AWAITING_PAYMENT",
        "PARTIALLY_PAID",
        "ACTIVE",
        "RENEWAL_DUE",
      ]);
      const hasQualifyingSelfFunded = programmeEnrollments.some(
        (enr: any) =>
          String(enr.billingResponsibility || "STUDENT_SELF_FUNDED") === "STUDENT_SELF_FUNDED" &&
          QUALIFYING_SELF_FUNDED_STATUSES.has(String(enr.enrollmentStatus || "").toUpperCase())
      );

      let isExempt = false;
      let managedBy: "school" | "parent" | "direct" = "direct";
      let managerName = "";

      if (parentId) {
        // Parent-enrolled child accounts remain strictly excluded from personal student billing
        isExempt = true;
        managedBy = "parent";
        const parentSnap = await adminDb.collection("users").doc(parentId).get();
        managerName = parentSnap.exists ? parentSnap.data()?.name || "Parent / Guardian" : "Parent / Guardian";
      } else if (schoolId) {
        managedBy = "school";
        // School students unlock personal billing ONLY for their own approved self-funded programmes
        isExempt = !hasQualifyingSelfFunded;
        const schoolSnap = await adminDb.collection("schools").doc(schoolId).get();
        managerName = schoolSnap.exists ? schoolSnap.data()?.name || "Affiliated Partner School" : "Affiliated Partner School";
      }

      const payments = await docs("payments", "userId", decoded.uid, 50);
      const notificationSnap = await adminDb.collection("notifications").where("recipientId", "==", decoded.uid).limit(25).get();

      return {
        statusCode: 200,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
        body: JSON.stringify({
          role,
          config,
          isExempt,
          managedBy,
          managerName,
          hasSelfFundedEnrollments: hasQualifyingSelfFunded,
          programmeEnrollments: parentId ? [] : programmeEnrollments,
          studentBilling: (user as any).billing || studentRecord?.billing || null,
          payments,
          billingSummary: billingSummary(payments),
          notifications: notificationSnap.docs.map(doc => ({ id: doc.id, ...plain(doc.data()) }))
        })
      };
    }

    // Default fallback
    const payments = await docs("payments", "userId", decoded.uid, 50);
    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
      body: JSON.stringify({
        role,
        config,
        payments,
        billingSummary: billingSummary(payments)
      })
    };
  } catch (error) {
    console.warn("Billing data lookup fallback engaged:", error);
    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
      body: JSON.stringify({ fallback: true })
    };
  }
};
