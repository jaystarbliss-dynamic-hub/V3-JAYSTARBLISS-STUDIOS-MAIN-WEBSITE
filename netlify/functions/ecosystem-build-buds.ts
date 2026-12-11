import type { Handler } from "@netlify/functions";
import { adminAuth, adminDb, hasAdminAuth, hasAdminDb } from "../../api/_lib/firebase-admin";
import { ECOSYSTEM_API_VERSION } from "../../api/_lib/ecosystem/types.ts";
import {
  jsonResponse,
  logEcosystemEvent,
  SlidingWindowRateLimiter,
} from "../../api/_lib/ecosystem/security.ts";
import type { RawSchoolDoc } from "../../api/_lib/ecosystem/schools-sync.ts";
import { createBuildBudsApiHandler } from "../../api/_lib/ecosystem/build-buds-router.ts";
import {
  FirestoreMediaUploadOwnershipStore,
  FirestoreNonceStore,
  FirestoreShowcaseSubmissionStore,
  FirestoreSsoCodeStore,
  FirestoreStudentAuthorityAdapter,
  FirestoreSyncEventStore,
} from "../../api/_lib/ecosystem/firestore-adapters.ts";

const sharedRateLimiter = new SlidingWindowRateLimiter();

const productionHandler = createBuildBudsApiHandler({
  nonceStore: new FirestoreNonceStore(),
  rateLimiter: sharedRateLimiter,
  studentAdapter: new FirestoreStudentAuthorityAdapter(),
  ssoStore: new FirestoreSsoCodeStore(),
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
  isBackendReady: () => hasAdminAuth() && hasAdminDb(),
});

export const handler: Handler = async (event) => {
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
