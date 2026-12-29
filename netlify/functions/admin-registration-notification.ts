import type { Handler } from "@netlify/functions";
import { adminAuth, adminDb, applyRequestDatabaseHeader } from "../../api/_lib/firebase-admin.ts";
import { FieldValue } from "firebase-admin/firestore";
import {
  resolveDeliverableEmail,
  sendActionableNotificationEmail,
  sendWelcomeSignupEmail,
} from "../../api/_lib/email.ts";

const json = (statusCode: number, body: Record<string, unknown>) => ({
  statusCode,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  body: JSON.stringify(body),
});
const normalise = (value: unknown) => String(value || "").trim().toLowerCase();

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader(event.headers as Record<string, string | undefined>);
  if (event.httpMethod !== "POST") return json(405, { error: "Method not allowed." });
  try {
    const header = event.headers?.authorization || event.headers?.Authorization || "";
    if (!header.startsWith("Bearer ")) return json(401, { error: "Authentication required." });
    const decoded = await adminAuth.verifyIdToken(header.slice(7));
    const userSnap = await adminDb.collection("users").doc(decoded.uid).get();
    if (!userSnap.exists) return json(403, { error: "Portal profile not found." });
    const user = userSnap.data() || {};
    const role = normalise(user.role);
    if (!["parent", "student", "tutor", "staff"].includes(role)) {
      return json(403, { error: "This registration type is not eligible for this notification." });
    }

    const adminSnap = await adminDb
      .collection("users")
      .where("role", "in", ["super_admin", "SUPER_ADMIN", "superadmin", "SUPERADMIN", "admin", "ADMIN"])
      .limit(30)
      .get();
    const recipients = adminSnap.docs;
    const registrantName = String(user.name || user.fullName || user.email || "A new user");
    const registrantEmail =
      resolveDeliverableEmail([user.verifiedProfileEmail, user.contactEmail, user.email, decoded.email]).email || "";
    const username = String(user.username || "").trim();
    const programInterest = String(
      user.programOfInterest || user.preselectedProgram || user.primarySpecialization || ""
    ).trim();

    const isTutor = role === "tutor" || role === "staff";
    const title =
      role === "parent"
        ? "New parent registration"
        : isTutor
        ? "New tutor application"
        : "New student registration";
    const message = isTutor
      ? `${registrantName} submitted a faculty/tutor application and requires verification.`
      : `${registrantName} registered for a ${role} portal account and may require approval.`;
    const actionPath =
      role === "student"
        ? "/admin/approvals?tab=students"
        : isTutor
        ? "/admin/approvals?tab=tutors"
        : "/admin/parents";
    const actionText =
      role === "student"
        ? "Review Student Request"
        : isTutor
        ? "Review Tutor Application"
        : "Open Parents Directory";

    if (recipients.length) {
      const batch = adminDb.batch();
      const now = FieldValue.serverTimestamp();
      for (const admin of recipients) {
        const ref = adminDb.collection("notifications").doc(`registration-${decoded.uid}-${admin.id}`);
        batch.set(
          ref,
          {
            recipientId: admin.id,
            recipientType: "specific_user",
            type: "registration",
            priority: isTutor ? "high" : "normal",
            title,
            message,
            link: actionPath,
            actionUrl: actionPath,
            linkText: actionText,
            actionText,
            registeredUserId: decoded.uid,
            targetRole: role,
            targetName: registrantName,
            registeredEmail: registrantEmail,
            readBy: [],
            read: false,
            timestamp: now,
            createdAt: now,
            senderName: "Jaystarbliss Central",
            senderRole: "System",
          },
          { merge: true }
        );
      }
      await batch.commit();
    }

    // 1. Send branded Welcome Sign-Up Email to the newly registered user (only if real deliverable email; idempotent per UID)
    const welcomeResult = registrantEmail
      ? await sendWelcomeSignupEmail({
          to: registrantEmail,
          uid: decoded.uid,
          recipientName: registrantName,
          role,
          username: username || undefined,
          programInterest: programInterest || undefined,
          idempotencyKey: `welcome_signup_${decoded.uid}`,
        }).catch((err) => {
          console.warn("Welcome sign-up email warning:", err);
          return null;
        })
      : null;

    // 2. Email platform administrators ONLY for actionable applications requiring verification (e.g. tutor/staff).
    // Routine parent/student sign-ups remain in-app portal notifications to protect monthly Resend quota.
    let adminEmailSent = false;
    if (isTutor) {
      const adminAlertRes = await sendActionableNotificationEmail({
        title,
        message,
        category: "operational",
        priority: "high",
        details: [
          { label: "Name", value: registrantName },
          { label: "Email", value: registrantEmail || "—" },
          { label: "Role", value: role.toUpperCase() },
          ...(programInterest ? [{ label: "Focus / Programme", value: programInterest }] : []),
        ],
        actionPath,
        actionText,
        notifyPlatformAdmins: true,
        replyTo: registrantEmail || undefined,
        idempotencyKeyPrefix: `admin_reg_${decoded.uid}`,
      }).catch((err) => {
        console.warn("Registration admin email alert warning:", err);
        return null;
      });
      adminEmailSent = Boolean(adminAlertRes?.success);
    }

    return json(200, {
      ok: true,
      notified: recipients.length,
      adminEmailSent,
      welcomeEmailAccepted: Boolean(welcomeResult?.accepted),
      welcomeEmailStatus: welcomeResult?.status || null,
    });
  } catch (error) {
    console.error("Admin registration notification failed:", error);
    return json(500, { error: "Unable to notify administration." });
  }
};

