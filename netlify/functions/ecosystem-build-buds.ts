import type { Handler } from "@netlify/functions";
import { adminAuth, adminDb, hasAdminAuth, hasAdminDb, applyRequestDatabaseHeader } from "../../api/_lib/firebase-admin";
import { BUILD_BUDS_APP_ID, ECOSYSTEM_API_VERSION } from "../../api/_lib/ecosystem/types.ts";
import {
  jsonResponse,
  logEcosystemEvent,
  sanitizePlainText,
  SlidingWindowRateLimiter,
} from "../../api/_lib/ecosystem/security.ts";
import type { RawSchoolDoc } from "../../api/_lib/ecosystem/schools-sync.ts";
import { createBuildBudsApiHandler } from "../../api/_lib/ecosystem/build-buds-router.ts";
import {
  FirestoreIdentityLinkStore,
  FirestoreMediaUploadOwnershipStore,
  FirestoreNonceStore,
  FirestorePortalHandoffStore,
  FirestoreProjectShareStore,
  FirestoreShowcaseSubmissionStore,
  FirestoreSsoCodeStore,
  FirestoreStudentAuthorityAdapter,
  FirestoreSyncEventStore,
} from "../../api/_lib/ecosystem/firestore-adapters.ts";

const SUPER_ADMIN_EMAILS = new Set([
  "johnrufai242@gmail.com",
  "admin@jaystarbliss.com",
  "admin@jaystarbliss-studios.name.ng",
]);

const sharedRateLimiter = new SlidingWindowRateLimiter();

const productionHandler = createBuildBudsApiHandler({
  nonceStore: new FirestoreNonceStore(),
  rateLimiter: sharedRateLimiter,
  studentAdapter: new FirestoreStudentAuthorityAdapter(),
  ssoStore: new FirestoreSsoCodeStore(),
  identityLinkStore: new FirestoreIdentityLinkStore(),
  handoffStore: new FirestorePortalHandoffStore(),
  shareStore: new FirestoreProjectShareStore(),
  syncStore: new FirestoreSyncEventStore(),
  showcaseStore: new FirestoreShowcaseSubmissionStore(),
  mediaOwnershipStore: new FirestoreMediaUploadOwnershipStore(),
  listRawSchools: async () => {
    const snap = await adminDb.collection("schools").get();
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }) as RawSchoolDoc);
  },
  verifyFirebaseIdToken: async (token) => {
    const decoded = await adminAuth.verifyIdToken(token);
    return { uid: decoded.uid, email: decoded.email || null };
  },
  verifySuperAdminToken: async (token) => {
    const decoded = await adminAuth.verifyIdToken(token);
    const email = String(decoded.email || "").trim().toLowerCase();
    const userSnap = await adminDb.collection("users").doc(decoded.uid).get().catch(() => null);
    const userData = userSnap?.exists ? (userSnap.data() as Record<string, any>) : {};
    const role = String(userData.role || "").trim().toLowerCase();
    const accountStatus = String(userData.accountStatus || "ACTIVE").trim().toUpperCase();
    if (["DISABLED", "SUSPENDED", "BANNED"].includes(accountStatus)) {
      return null;
    }
    const isSuperAdmin =
      SUPER_ADMIN_EMAILS.has(email) || role === "super_admin" || role === "superadmin";
    return {
      adminUid: decoded.uid,
      adminName: sanitizePlainText(userData.fullName || userData.name || decoded.name || email || "Super Admin", 120),
      adminEmail: email || null,
      role: isSuperAdmin ? "super_admin" : role || "unknown",
      isSuperAdmin,
    };
  },
  createFirebaseCustomToken: async (uid, developerClaims) => {
    return adminAuth.createCustomToken(uid, developerClaims);
  },
  recordEntitlementCheckAt: async (iso) => {
    await adminDb
      .collection("ecosystemIntegrations")
      .doc(BUILD_BUDS_APP_ID)
      .set({ lastEntitlementCheckAt: iso, updatedAt: iso }, { merge: true });
  },
  isBackendReady: () => hasAdminAuth() && hasAdminDb(),
});

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader(event.headers as Record<string, string | undefined>);
  try {
    return await productionHandler(event);
  } catch (err: any) {
    logEcosystemEvent("error", "build_buds_api_unhandled_error", {
      path: event.path,
      error: err?.message || "unexpected error",
    });
    return jsonResponse(event, 500, {
      apiVersion: ECOSYSTEM_API_VERSION,
      errorCode: "INTERNAL_INTEGRATION_ERROR",
      error: "Unable to process integration request right now.",
    });
  }
};
