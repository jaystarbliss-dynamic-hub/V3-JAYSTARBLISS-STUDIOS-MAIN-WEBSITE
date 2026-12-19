import type { Handler } from "@netlify/functions";
import { adminAuth, adminDb, applyRequestDatabaseHeader } from "../../api/_lib/firebase-admin";

const SUPER_ADMIN_EMAILS = new Set([
  "johnrufai242@gmail.com",
]);

const ADMIN_ROLES = new Set([
  "super_admin",
  "admin",
  "content_admin",
  "education_admin",
  "services_admin",
  "marketing_admin",
  "support_admin",
]);

const json = (statusCode: number, body: Record<string, unknown>) => ({
  statusCode,
  headers: {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  },
  body: JSON.stringify(body),
});

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader(event.headers as Record<string, string | undefined>);
  if (event.httpMethod !== "POST") return json(405, { error: "Method Not Allowed" });

  try {
    const body = JSON.parse(event.body || "{}");
    const idToken = String(body.idToken || "").trim();
    if (!idToken) return json(400, { error: "Google authentication token is required." });

    const decoded = await adminAuth.verifyIdToken(idToken, true);
    const provider = String(decoded.firebase?.sign_in_provider || "");
    const email = String(decoded.email || "").trim().toLowerCase();

    if (provider !== "google.com" || !email || decoded.email_verified !== true) {
      return json(403, { error: "A verified Google account is required for administrator access." });
    }

    let targetAuth: any;
    try {
      targetAuth = await adminAuth.getUserByEmail(email);
    } catch {
      targetAuth = { uid: decoded.uid, email, displayName: decoded.name || "Administrator" };
    }

    const targetSnap = await adminDb.collection("users").doc(targetAuth.uid).get();
    let target = targetSnap.exists ? targetSnap.data() || {} : {};
    let role = String(target.role || "").toLowerCase();

    const isKnownSuperAdmin = SUPER_ADMIN_EMAILS.has(email);

    if (isKnownSuperAdmin) {
      role = "super_admin";
      await adminDb.collection("users").doc(targetAuth.uid).set({
        uid: targetAuth.uid,
        email,
        name: target.name || decoded.name || "Super Admin",
        fullName: target.fullName || target.name || decoded.name || "Super Admin",
        role: "SUPER_ADMIN",
        accountStatus: "ACTIVE",
        status: "ACTIVE",
        updatedAt: new Date(),
      }, { merge: true });
    }

    if (!ADMIN_ROLES.has(role)) {
      return json(403, { error: "This Google account is not enabled for administrator access." });
    }

    const accountStatus = String(target.accountStatus || target.status || "ACTIVE").toUpperCase();
    if (["DISABLED", "SUSPENDED", "BANNED"].includes(accountStatus) || targetAuth.disabled) {
      return json(403, { error: "This administrator account is currently disabled." });
    }

    const customToken = await adminAuth.createCustomToken(targetAuth.uid);

    await adminDb.collection("activityLogs").add({
      action: "ADMIN_GOOGLE_LOGIN",
      actorId: targetAuth.uid,
      actorRole: role,
      targetEmail: email,
      googleAuthUid: decoded.uid,
      createdAt: new Date(),
    }).catch(() => undefined);

    return json(200, {
      success: true,
      customToken,
      userId: targetAuth.uid,
      role: role.toUpperCase(),
      name: target.name || targetAuth.displayName || "Admin",
      email: targetAuth.email || email,
    });
  } catch (error: any) {
    console.error("Admin Google login error:", error);
    return json(401, { error: "Google administrator authentication could not be completed." });
  }
};
