/**
 * Central Authentication & Workspace Resolution Service for Jaystarbliss Dynamic Hub.
 *
 * All login entry points — unified email/password, student access codes, school activation codes,
 * Google One Tap, standard Continue with Google, and session restoration — pass through this
 * single authority layer.
 */

import {
  createUserWithEmailAndPassword,
  signInWithCustomToken,
  signInWithEmailAndPassword,
  signOut,
  type User,
} from "firebase/auth";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
} from "firebase/firestore";
import { auth, db, getDatabaseHeaders, getStandbyFirestore } from "./firebase";
import { lookupStudentAccessIndex } from "./studentAccessIndex";
import { clearAllPortalCaches } from "./portalDataCache";
import { clearAcademicSyncMemoryCache } from "./academicSyncEngine";
import { clearOneTapSuppressionOnLogin, suppressGoogleOneTapAutoSelect } from "./googleOneTap";
import { notifyBuildBudsStudentLogout } from "../services/ecosystemService";
import { getActiveImpersonation } from "../utils/impersonation";
import { reconcileParentAndChildrenAccount } from "./usernameRegistry";
import {
  UNIFIED_AUTH_MESSAGES,
  classifyLoginIdentifier,
  evaluateUnifiedGoogleSignIn,
  resolveAuthorizedWorkspaces,
  type AuthorizedWorkspace,
  type WorkspaceType,
} from "../../api/_lib/unified-auth-core";
import { SUPER_ADMIN_EMAILS } from "../utils/adminRbac";

export interface ResolvedAccount {
  uid: string;
  displayName: string;
  email: string;
  primaryRole: string;
  workspaces: AuthorizedWorkspace[];
  forcePasswordReset: boolean;
  tempPasswordExpiresAt: string | null;
}

export const LOGOUT_BROADCAST_KEY = "jaystar_auth_logout_broadcast_v1";
const PREFERRED_WORKSPACE_PREFIX = "jaystar_preferred_workspace_v1_";

async function computeSha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function savePreferredWorkspace(uid: string, workspaceType: WorkspaceType): void {
  if (!uid || !workspaceType) return;
  try {
    localStorage.setItem(`${PREFERRED_WORKSPACE_PREFIX}${uid}`, workspaceType);
  } catch {
    // ignore storage errors
  }
}

export function readPreferredWorkspace(uid: string): WorkspaceType | null {
  if (!uid) return null;
  try {
    const val = String(localStorage.getItem(`${PREFERRED_WORKSPACE_PREFIX}${uid}`) || "")
      .trim()
      .toLowerCase();
    if (["admin", "school", "staff", "parent", "student"].includes(val)) {
      return val as WorkspaceType;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

export function clearWorkspaceSessionStorage(): void {
  try {
    sessionStorage.removeItem("admin_masquerade");
    [
      "userRole",
      "userId",
      "userName",
      "userEmail",
      "studentDocId",
      "studentUsername",
      "studentClass",
      "studentName",
      "studentEmail",
      "studentPlan",
      "studentAccessCode",
      "studentSchoolId",
      "studentSchoolName",
      "schoolId",
      "schoolName",
      "schoolDocId",
      "studentRegistrationType",
      "studentEdClubEnabled",
      "studentDeliveryMode",
      "studentRegistrationSource",
      "parentId",
      "studentParentId",
    ].forEach((key) => sessionStorage.removeItem(key));

    // Clear ProtectedRoute cached session guards
    const keysToRemove: string[] = [];
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      if (k && k.startsWith("jaystar_auth_guard_")) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => sessionStorage.removeItem(k));

    localStorage.removeItem("jaystar_cached_user_role");
    localStorage.removeItem("jaystar_cached_user_id");
    localStorage.removeItem("jaystar_cached_user_name");
    localStorage.removeItem("jaystar_cached_student_doc_id");
    localStorage.removeItem("jaystar_cached_student_username");
    localStorage.removeItem("jaystar_cached_school_id");
  } catch {
    // ignore storage restrictions
  }
}

/**
 * Applies session scope keys for a freshly verified authorized workspace.
 * Never persists sensitive tokens to localStorage.
 */
export function applyWorkspaceSessionStorage(
  workspace: AuthorizedWorkspace,
  account: ResolvedAccount
): void {
  clearWorkspaceSessionStorage();

  const sessionRole =
    workspace.type === "admin"
      ? workspace.role.toLowerCase()
      : workspace.type;

  try {
    sessionStorage.setItem("userRole", sessionRole);
    sessionStorage.setItem("userId", account.uid);
    sessionStorage.setItem("userName", account.displayName || "Member");
    sessionStorage.setItem("userEmail", account.email || "");

    if (workspace.type === "school") {
      if (workspace.schoolId) {
        sessionStorage.setItem("schoolId", workspace.schoolId);
        sessionStorage.setItem("schoolDocId", workspace.schoolId);
      }
      if (workspace.schoolName) {
        sessionStorage.setItem("schoolName", workspace.schoolName);
      }
    } else if (workspace.type === "student") {
      if (workspace.studentDocId) {
        sessionStorage.setItem("studentDocId", workspace.studentDocId);
        localStorage.setItem("jaystar_cached_student_doc_id", workspace.studentDocId);
      }
      if (workspace.studentUsername) {
        sessionStorage.setItem("studentUsername", workspace.studentUsername);
        localStorage.setItem("jaystar_cached_student_username", workspace.studentUsername);
      }
      if (workspace.studentClass) {
        sessionStorage.setItem("studentClass", workspace.studentClass);
      }
      if (workspace.schoolId) {
        sessionStorage.setItem("schoolId", workspace.schoolId);
      }
      if (workspace.schoolName) {
        sessionStorage.setItem("schoolName", workspace.schoolName);
      }
      if (workspace.studentRegistrationType) {
        sessionStorage.setItem("studentRegistrationType", workspace.studentRegistrationType);
      }
    } else if (workspace.type === "staff" && workspace.schoolId) {
      sessionStorage.setItem("schoolId", workspace.schoolId);
    }

    localStorage.setItem("jaystar_cached_user_role", sessionRole);
    localStorage.setItem("jaystar_cached_user_id", account.uid);
    localStorage.setItem("jaystar_cached_user_name", account.displayName || "Member");
    savePreferredWorkspace(account.uid, workspace.type);

    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("jaystar:session-scope-changed"));
    }
  } catch {
    // ignore storage restrictions
  }
}

export function broadcastMultiTabLogout(): void {
  try {
    localStorage.setItem(LOGOUT_BROADCAST_KEY, String(Date.now()));
  } catch {
    // ignore storage errors
  }
}

/**
 * Resolves all genuinely authorized workspaces for a signed-in Firebase User.
 * Server-first via `/.netlify/functions/unified-google-auth` (`resolve_workspaces`),
 * with a strict canonical-UID-only client Firestore fallback for local preview mode.
 */
export async function resolveAccountWorkspaces(user: User): Promise<ResolvedAccount> {
  // 1. Authoritative server-side resolution (verifies ID token + canonical Firestore records via Admin SDK)
  try {
    const idToken = await user.getIdToken();
    const res = await fetch("/.netlify/functions/unified-google-auth", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`,
        ...getDatabaseHeaders(),
      },
      body: JSON.stringify({ action: "resolve_workspaces" }),
    });
    const contentType = res.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      const payload = await res.json().catch(() => ({}));
      if (res.ok && payload?.ok && payload?.account) {
        return payload.account as ResolvedAccount;
      }
      // Authoritative business denial from server (disabled, suspended, expired, no account)
      if (res.status === 403 || res.status === 404 || res.status === 401) {
        const err: any = new Error(payload?.error || UNIFIED_AUTH_MESSAGES.UNABLE_TO_VERIFY);
        err.code = payload?.code || `HTTP_${res.status}`;
        err.authoritative = true;
        throw err;
      }
    }
  } catch (err: any) {
    if (err?.authoritative) {
      throw err;
    }
    // Function unreachable in local Vite dev preview — continue to strict UID-only client fallback
  }

  // 2. Client Firestore fallback (strictly keyed by authenticated UID)
  const uid = user.uid;
  const emailLower = String(user.email || "").trim().toLowerCase();

  const [userSnap, parentSnap, tutorSnap, staffSnap] = await Promise.all([
    getDoc(doc(db, "users", uid)).catch(() => null),
    getDoc(doc(db, "parents", uid)).catch(() => null),
    getDoc(doc(db, "tutors", uid)).catch(() => null),
    getDoc(doc(db, "staff", uid)).catch(() => null),
  ]);

  let userDoc: Record<string, any> | null = userSnap?.exists()
    ? { id: userSnap.id, ...(userSnap.data() || {}) }
    : null;
  let parentDoc: Record<string, any> | null = parentSnap?.exists()
    ? { id: parentSnap.id, ...(parentSnap.data() || {}) }
    : null;
  const tutorDoc: Record<string, any> | null = tutorSnap?.exists()
    ? { id: tutorSnap.id, ...(tutorSnap.data() || {}) }
    : null;
  const staffDoc: Record<string, any> | null = staffSnap?.exists()
    ? { id: staffSnap.id, ...(staffSnap.data() || {}) }
    : null;

  // Preserve existing super-admin bootstrap compatibility if canonical doc hasn't been created yet
  if (!userDoc && emailLower && SUPER_ADMIN_EMAILS.has(emailLower)) {
    const adminBootstrap = {
      uid,
      name: user.displayName || "Super Admin",
      fullName: user.displayName || "Super Admin",
      email: emailLower,
      role: "SUPER_ADMIN",
      accountStatus: "ACTIVE",
      status: "ACTIVE",
    };
    await setDoc(
      doc(db, "users", uid),
      { ...adminBootstrap, updatedAt: serverTimestamp() },
      { merge: true }
    ).catch(() => undefined);
    userDoc = adminBootstrap;
  }

  // Reconcile existing parent-child link if parent logged in before `parents/{uid}` was created
  if (!parentDoc && emailLower && !emailLower.endsWith(".local")) {
    const roleUpper = String(userDoc?.role || "").toUpperCase();
    if (!roleUpper || roleUpper === "PARENT") {
      const reconciled = await reconcileParentAndChildrenAccount(
        uid,
        emailLower,
        userDoc?.fullName || userDoc?.name || user.displayName
      ).catch(() => ({ isParent: false, parentName: "" }));
      if (reconciled.isParent) {
        parentDoc = {
          id: uid,
          uid,
          email: emailLower,
          name: reconciled.parentName || user.displayName || "Parent",
          role: "parent",
          status: "ACTIVE",
        };
      }
    }
  }

  // Resolve School Admin record strictly by UID / declared schoolId
  let schoolDoc: (Record<string, any> & { id: string }) | null = null;
  const declaredRoleUpper = String(userDoc?.role || "").toUpperCase();
  const isDeclaredSchool = ["SCHOOL", "SCHOOL_ADMIN", "SCHOOLADMIN", "PARTNER_SCHOOL", "INSTITUTION"].includes(
    declaredRoleUpper
  );
  if (isDeclaredSchool && userDoc?.schoolId) {
    const sSnap = await getDoc(doc(db, "schools", String(userDoc.schoolId))).catch(() => null);
    if (sSnap?.exists()) {
      schoolDoc = { id: sSnap.id, ...(sSnap.data() || {}) };
    }
  }
  if (!schoolDoc) {
    for (const field of ["adminUid", "userId"] as const) {
      const qSnap = await getDocs(
        query(collection(db, "schools"), where(field, "==", uid), limit(1))
      ).catch(() => null);
      if (qSnap && !qSnap.empty) {
        schoolDoc = { id: qSnap.docs[0].id, ...(qSnap.docs[0].data() || {}) };
        break;
      }
    }
  }

  // Resolve Student record strictly by users/{uid}.studentDocId OR doc(uid) OR firebaseUid/userId == uid
  let studentDoc: (Record<string, any> & { id: string }) | null = null;
  const candidateStudentIds = Array.from(
    new Set(
      [userDoc?.studentDocId, userDoc?.studentId, userDoc?.individualStudentId, uid]
        .map((v) => String(v || "").trim())
        .filter(Boolean)
    )
  );
  for (const cid of candidateStudentIds) {
    const [indSnap, stdSnap] = await Promise.all([
      getDoc(doc(db, "individualStudents", cid)).catch(() => null),
      getDoc(doc(db, "students", cid)).catch(() => null),
    ]);
    if (indSnap?.exists()) {
      const d = indSnap.data() || {};
      const owner = String(d.firebaseUid || d.userId || "").trim();
      if (!owner || owner === uid || cid === uid || cid === userDoc?.studentDocId) {
        studentDoc = { id: indSnap.id, ...d };
        break;
      }
    }
    if (stdSnap?.exists()) {
      const d = stdSnap.data() || {};
      const owner = String(d.firebaseUid || d.userId || "").trim();
      if (!owner || owner === uid || cid === uid || cid === userDoc?.studentDocId) {
        studentDoc = { id: stdSnap.id, ...d };
        break;
      }
    }
  }
  if (!studentDoc) {
    for (const col of ["individualStudents", "students"] as const) {
      for (const uidField of ["firebaseUid", "userId"] as const) {
        const qSnap = await getDocs(
          query(collection(db, col), where(uidField, "==", uid), limit(1))
        ).catch(() => null);
        if (qSnap && !qSnap.empty) {
          studentDoc = { id: qSnap.docs[0].id, ...(qSnap.docs[0].data() || {}) };
          break;
        }
      }
      if (studentDoc) break;
    }
  }

  const resolution = resolveAuthorizedWorkspaces({
    uid,
    authEmail: user.email,
    authDisplayName: user.displayName,
    providerData: user.providerData || [],
    userDoc,
    studentDoc,
    parentDoc,
    tutorDoc,
    staffDoc,
    schoolDoc,
  });

  if (!resolution.ok) {
    const err: any = new Error(resolution.error || UNIFIED_AUTH_MESSAGES.UNABLE_TO_VERIFY);
    err.code = resolution.code || "NO_AUTHORIZED_WORKSPACE";
    throw err;
  }

  return {
    uid: resolution.uid,
    displayName: resolution.displayName,
    email: resolution.email,
    primaryRole: resolution.primaryRole,
    workspaces: resolution.workspaces,
    forcePasswordReset: resolution.forcePasswordReset,
    tempPasswordExpiresAt: resolution.tempPasswordExpiresAt,
  };
}

/**
 * Existing Student Access-Code Verification Pipeline (Server-first + Zero-PII SHA-256 Access Index Fallback).
 * Preserves existing student access-code validation, expiry/block rules, and `EMAIL_PASSWORD_REQUIRED`
 * without converting access codes into unnecessary passwords or weakening validation.
 */
async function authenticateStudentAccessCode(
  rawIdentifier: string,
  rawCode: string
): Promise<
  | { matched: true; user: User; account: ResolvedAccount }
  | { matched: false; fatalError?: Error; notFound?: boolean }
> {
  // 1. Authoritative server access-code endpoint
  let serverStatus: number | undefined;
  let serverCode: string | undefined;
  let serverError: string | undefined;

  try {
    const response = await fetch("/.netlify/functions/portal-access-login", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...getDatabaseHeaders() },
      body: JSON.stringify({
        role: "student",
        identifier: rawIdentifier,
        code: rawCode,
      }),
    });
    const contentType = response.headers.get("content-type") || "";
    const data = contentType.includes("application/json")
      ? await response.json().catch(() => ({}))
      : {};

    if (response.ok && data?.customToken) {
      const cred = await signInWithCustomToken(auth, data.customToken);
      const account = await resolveAccountWorkspaces(cred.user);
      clearOneTapSuppressionOnLogin();
      return { matched: true, user: cred.user, account };
    }

    serverStatus = response.status;
    serverCode = String(data?.code || "").trim() || undefined;
    serverError = String(data?.error || "").trim() || undefined;

    if (
      response.status === 403 ||
      response.status === 409 ||
      serverCode === "EMAIL_PASSWORD_REQUIRED" ||
      serverCode === "QUOTA_EXHAUSTED" ||
      (response.status === 401 && /disabled|suspended|banned|email address and password/i.test(serverError || ""))
    ) {
      const err: any = new Error(serverError || UNIFIED_AUTH_MESSAGES.INVALID_CREDENTIALS);
      err.code = serverCode;
      return { matched: false, fatalError: err };
    }
  } catch {
    // Netlify function unavailable in local preview; proceed to zero-PII SHA-256 index fallback
  }

  // 2. Zero-PII SHA-256 Student Access Index lookup (works under hardened firestore.rules)
  const sanitizeStudentInput = (val: string) =>
    String(val || "")
      .replace(/[\u200B-\u200D\uFEFF]/g, "")
      .replace(/\u00A0/g, " ")
      .replace(/[\u2010-\u2015\u2212]/g, "-")
      .trim();
  const cleanIdentifier = sanitizeStudentInput(rawIdentifier);
  const cleanCode = sanitizeStudentInput(rawCode);
  let indexMatchDb = db;
  let indexPermissionDenied = false;
  let indexMatch = await lookupStudentAccessIndex(db, cleanIdentifier, cleanCode).catch((err: any) => {
    const codeStr = String(err?.code || "").toLowerCase();
    if (codeStr.includes("permission-denied")) indexPermissionDenied = true;
    return null;
  });
  if (!indexMatch) {
    const standby = getStandbyFirestore();
    if (standby && standby !== db) {
      const standbyMatch = await lookupStudentAccessIndex(standby, cleanIdentifier, cleanCode).catch((err: any) => {
        const codeStr = String(err?.code || "").toLowerCase();
        if (codeStr.includes("permission-denied")) indexPermissionDenied = true;
        return null;
      });
      if (standbyMatch) {
        indexMatch = standbyMatch;
        indexMatchDb = standby;
      }
    }
  }

  if (indexMatch) {
    if (indexMatch.entry.active === false) {
      return {
        matched: false,
        fatalError: new Error(UNIFIED_AUTH_MESSAGES.ACCOUNT_UNAVAILABLE),
      };
    }

    const matchedDocId = indexMatch.entry.studentDocId;
    const effectiveCode = indexMatch.effectiveCode;
    const effectiveUserSlug =
      indexMatch.effectiveIdentifier.toLowerCase().replace(/^@+/, "").replace(/[^a-z0-9._-]/g, "") ||
      "student";
    const cleanDocSuffix = matchedDocId.toLowerCase().replace(/[^a-z0-9]/g, "").slice(-8) || "std";
    const preferredSyntheticEmail =
      indexMatch.entry.authEmail &&
      (indexMatch.entry.authEmail.endsWith(".local") ||
        indexMatch.entry.authEmail.endsWith("@jaystarbliss-studios.firebaseapp.com"))
        ? indexMatch.entry.authEmail
        : `student_${effectiveUserSlug}_${cleanDocSuffix}@jaystarbliss-studios.firebaseapp.com`;
    const effectivePwd = effectiveCode.length >= 6 ? effectiveCode : `${effectiveCode}123456`;
    const codeTag = indexMatch.codeHash.slice(0, 6);
    const rotatedSyntheticEmail = `std_${effectiveUserSlug}_${cleanDocSuffix}_${codeTag}@jaystarbliss-studios.firebaseapp.com`;

    const createFreshSyntheticUser = async () => {
      try {
        return (await signInWithEmailAndPassword(auth, rotatedSyntheticEmail, effectivePwd)).user;
      } catch {
        try {
          return (await createUserWithEmailAndPassword(auth, rotatedSyntheticEmail, effectivePwd)).user;
        } catch {
          const uniqueEmail = `std_${effectiveUserSlug}_${cleanDocSuffix}_${Date.now().toString(36)}@jaystarbliss-studios.firebaseapp.com`;
          return (await createUserWithEmailAndPassword(auth, uniqueEmail, effectivePwd)).user;
        }
      }
    };

    let indexedAuthUser: User;
    try {
      indexedAuthUser = (await signInWithEmailAndPassword(auth, preferredSyntheticEmail, effectivePwd)).user;
    } catch {
      try {
        indexedAuthUser = (await createUserWithEmailAndPassword(auth, preferredSyntheticEmail, effectivePwd)).user;
      } catch {
        indexedAuthUser = await createFreshSyntheticUser();
      }
    }

    let existingUserSnap = await getDoc(doc(db, "users", indexedAuthUser.uid)).catch(() => null);
    if (existingUserSnap?.exists()) {
      const uData = existingUserSnap.data() || {};
      const uRole = String(uData.role || "").toUpperCase();
      const uLinkedId = String(uData.studentDocId || "").trim();
      if (
        (uRole && !["STUDENT", "SCHOLAR", "CADET", "INDIVIDUAL_STUDENT"].includes(uRole)) ||
        uLinkedId !== matchedDocId
      ) {
        indexedAuthUser = await createFreshSyntheticUser();
        existingUserSnap = await getDoc(doc(db, "users", indexedAuthUser.uid)).catch(() => null);
      }
    }

    const userBootstrapPayload = {
      uid: indexedAuthUser.uid,
      email: indexedAuthUser.email || preferredSyntheticEmail,
      role: "STUDENT",
      studentDocId: matchedDocId,
      username: effectiveUserSlug,
      schoolId: indexMatch.entry.schoolId || null,
      portalAccessEnabled: true,
      accountStatus: "ACTIVE",
      status: "ACTIVE",
      updatedAt: serverTimestamp(),
    };

    if (!existingUserSnap?.exists()) {
      await setDoc(doc(db, "users", indexedAuthUser.uid), userBootstrapPayload).catch(() => undefined);
    }
    if (indexMatchDb !== db) {
      await setDoc(doc(indexMatchDb, "users", indexedAuthUser.uid), userBootstrapPayload, {
        merge: true,
      }).catch(() => undefined);
    }

    // Link firebaseUid back onto student document if not already linked
    const [stdSnap, indSnap] = await Promise.all([
      getDoc(doc(indexMatchDb, "students", matchedDocId)).catch(() => null),
      getDoc(doc(indexMatchDb, "individualStudents", matchedDocId)).catch(() => null),
    ]);
    const linkPayload = {
      firebaseUid: indexedAuthUser.uid,
      userId: indexedAuthUser.uid,
      portalAccessEnabled: true,
      lastLoginAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await Promise.all([
      ...(stdSnap?.exists()
        ? [setDoc(doc(db, "students", matchedDocId), linkPayload, { merge: true }).catch(() => undefined)]
        : []),
      ...(indSnap?.exists()
        ? [setDoc(doc(db, "individualStudents", matchedDocId), linkPayload, { merge: true }).catch(() => undefined)]
        : []),
    ]);

    const account = await resolveAccountWorkspaces(indexedAuthUser);
    clearOneTapSuppressionOnLogin();
    return { matched: true, user: indexedAuthUser, account };
  }

  if (serverStatus === 401 && serverError) {
    return { matched: false, fatalError: new Error(serverError) };
  }
  if (serverStatus && serverStatus >= 500) {
    const diagnosticCode = indexPermissionDenied
      ? "ACCESS_INDEX_RULES_REQUIRED"
      : "ACCESS_INDEX_SYNC_REQUIRED";
    const err: any = new Error(
      indexPermissionDenied
        ? "Student access-code lookup is temporarily unavailable while portal security rules finish deploying. Please try again shortly."
        : "Your student access code could not be verified right now. Please contact your school or Jaystarbliss support if this persists."
    );
    err.code = diagnosticCode;
    return { matched: false, fatalError: err };
  }
  return { matched: false, notFound: true };
}

/**
 * Checks legacy school administrator access-code endpoint (`portal-access-login`, role: 'school')
 * when a school admin enters a school code/ID + access code.
 */
async function authenticateSchoolAccessCode(
  rawIdentifier: string,
  rawCode: string
): Promise<{ matched: true; user: User; account: ResolvedAccount } | { matched: false }> {
  try {
    const response = await fetch("/.netlify/functions/portal-access-login", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...getDatabaseHeaders() },
      body: JSON.stringify({
        role: "school",
        identifier: rawIdentifier,
        code: rawCode,
      }),
    });
    const contentType = response.headers.get("content-type") || "";
    const data = contentType.includes("application/json")
      ? await response.json().catch(() => ({}))
      : {};
    if (response.ok && data?.customToken) {
      const cred = await signInWithCustomToken(auth, data.customToken);
      const account = await resolveAccountWorkspaces(cred.user);
      clearOneTapSuppressionOnLogin();
      return { matched: true, user: cred.user, account };
    }
  } catch {
    // ignore if unavailable
  }
  return { matched: false };
}

/**
 * Checks School Administrator temporary activation password (`invites/{email}` / `schools` doc)
 * while strictly preserving temporary password expiry and `forcePasswordReset`.
 */
async function trySchoolTemporaryActivation(
  cleanEmail: string,
  rawCredential: string
): Promise<{ matched: true; user: User; account: ResolvedAccount } | { matched: false; expiredError?: Error }> {
  if (typeof window === "undefined" || !window.crypto?.subtle) {
    return { matched: false };
  }
  try {
    const enteredHash = await computeSha256Hex(rawCredential.trim());
    const [inviteSnap, schoolByContactSnap, schoolByEmailSnap] = await Promise.all([
      getDoc(doc(db, "invites", cleanEmail)).catch(() => null),
      getDocs(query(collection(db, "schools"), where("contactEmail", "==", cleanEmail), limit(1))).catch(() => null),
      getDocs(query(collection(db, "schools"), where("email", "==", cleanEmail), limit(1))).catch(() => null),
    ]);

    const candidateDocs: Array<Record<string, any>> = [];
    if (inviteSnap?.exists()) candidateDocs.push(inviteSnap.data() as Record<string, any>);
    if (schoolByContactSnap && !schoolByContactSnap.empty) {
      const d = schoolByContactSnap.docs[0];
      candidateDocs.push({ ...d.data(), schoolId: d.id, schoolName: d.data()?.name });
    }
    if (schoolByEmailSnap && !schoolByEmailSnap.empty) {
      const d = schoolByEmailSnap.docs[0];
      candidateDocs.push({ ...d.data(), schoolId: d.id, schoolName: d.data()?.name });
    }

    const hashMatch = candidateDocs.find((rec) => rec?.tempPasswordHash === enteredHash);
    if (!hashMatch) return { matched: false };

    if (hashMatch.tempPasswordExpiresAt) {
      const expMs = new Date(hashMatch.tempPasswordExpiresAt).getTime();
      if (Number.isFinite(expMs) && expMs < Date.now()) {
        return {
          matched: false,
          expiredError: new Error(UNIFIED_AUTH_MESSAGES.TEMP_PASSWORD_EXPIRED),
        };
      }
    }

    const created = await createUserWithEmailAndPassword(auth, cleanEmail, rawCredential.trim());
    const matchedRole = String(hashMatch.role || "SCHOOL").trim().toUpperCase();
    const isParentActivation = matchedRole === "PARENT" || matchedRole === "GUARDIAN";
    if (isParentActivation) {
      const resolvedParentName = String(hashMatch.name || hashMatch.fullName || "Parent / Guardian").trim();
      await setDoc(
        doc(db, "users", created.user.uid),
        {
          uid: created.user.uid,
          email: cleanEmail,
          name: resolvedParentName,
          fullName: resolvedParentName,
          role: "PARENT",
          accountStatus: "ACTIVE",
          status: "ACTIVE",
          forcePasswordReset: true,
          tempPasswordExpiresAt: hashMatch.tempPasswordExpiresAt || null,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    } else {
      const resolvedSchoolId = String(hashMatch.schoolId || hashMatch.id || "").trim();
      const resolvedSchoolName = String(hashMatch.schoolName || hashMatch.name || "Partner School").trim();
      await setDoc(
        doc(db, "users", created.user.uid),
        {
          uid: created.user.uid,
          email: cleanEmail,
          name: hashMatch.contactName || `${resolvedSchoolName} Administrator`,
          fullName: hashMatch.contactName || `${resolvedSchoolName} Administrator`,
          role: "SCHOOL",
          schoolId: resolvedSchoolId || created.user.uid,
          schoolName: resolvedSchoolName,
          accountStatus: "ACTIVE",
          status: "ACTIVE",
          forcePasswordReset: true,
          tempPasswordExpiresAt: hashMatch.tempPasswordExpiresAt || null,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    }

    const account = await resolveAccountWorkspaces(created.user);
    clearOneTapSuppressionOnLogin();
    return { matched: true, user: created.user, account };
  } catch {
    return { matched: false };
  }
}

/**
 * Unified Credential Sign-In (Password OR Student Access Code).
 * No pre-login role selection required. Automatically routes the credential to the
 * account's applicable authentication mechanism while preserving all existing checks.
 */
export async function authenticateUnifiedCredentials(
  rawIdentifier: string,
  rawCredential: string
): Promise<{ user: User; account: ResolvedAccount }> {
  const { cleaned, isRealEmail } = classifyLoginIdentifier(rawIdentifier);
  const trimmedCredential = String(rawCredential || "").trim();

  if (!cleaned || !trimmedCredential) {
    throw new Error("Enter your Email, Username or Student ID and your Password or Access Code.");
  }

  // PATH A: Non-email identifier (Username, Student ID, @handle, School ID)
  if (!isRealEmail) {
    const studentAttempt = await authenticateStudentAccessCode(cleaned, trimmedCredential);
    if (studentAttempt.matched) {
      return { user: studentAttempt.user, account: studentAttempt.account };
    }
    if (studentAttempt.fatalError) {
      throw studentAttempt.fatalError;
    }

    const schoolAttempt = await authenticateSchoolAccessCode(cleaned, trimmedCredential);
    if (schoolAttempt.matched) {
      return { user: schoolAttempt.user, account: schoolAttempt.account };
    }

    throw new Error(UNIFIED_AUTH_MESSAGES.INVALID_CREDENTIALS);
  }

  // PATH B: Real email address (Parents, Tutors, Staff, Admins, School Admins, Individual Students)
  const cleanEmail = cleaned.toLowerCase();
  try {
    const cred = await signInWithEmailAndPassword(auth, cleanEmail, rawCredential);
    const account = await resolveAccountWorkspaces(cred.user);
    clearOneTapSuppressionOnLogin();
    return { user: cred.user, account };
  } catch (emailErr: any) {
    const errCode = String(emailErr?.code || "");
    if (errCode === "auth/too-many-requests") {
      throw new Error(
        "Too many failed sign-in attempts. Please wait a moment or use Forgot password."
      );
    }
    if (errCode === "auth/user-disabled") {
      throw new Error(UNIFIED_AUTH_MESSAGES.ACCOUNT_UNAVAILABLE);
    }
    // If resolveAccountWorkspaces threw an authoritative account-state error, sign out & surface it
    if (!errCode.startsWith("auth/")) {
      await signOut(auth).catch(() => undefined);
      throw emailErr;
    }

    // Password sign-in failed with invalid credentials — check:
    // 1. Existing student access-code mechanism for students who have an email + access code
    //    (server respects `EMAIL_PASSWORD_REQUIRED` for self-registered password-only students!)
    const studentEmailCodeAttempt = await authenticateStudentAccessCode(cleanEmail, trimmedCredential);
    if (studentEmailCodeAttempt.matched) {
      return { user: studentEmailCodeAttempt.user, account: studentEmailCodeAttempt.account };
    }
    if (studentEmailCodeAttempt.fatalError) {
      const fatalCode = String((studentEmailCodeAttempt.fatalError as any)?.code || "");
      if (fatalCode === "EMAIL_PASSWORD_REQUIRED") {
        throw new Error(UNIFIED_AUTH_MESSAGES.INVALID_CREDENTIALS);
      }
      throw studentEmailCodeAttempt.fatalError;
    }

    // 2. School Administrator temporary activation password (if newly onboarded)
    const schoolTempAttempt = await trySchoolTemporaryActivation(cleanEmail, trimmedCredential);
    if (schoolTempAttempt.matched) {
      return { user: schoolTempAttempt.user, account: schoolTempAttempt.account };
    }
    if (schoolTempAttempt.expiredError) {
      throw schoolTempAttempt.expiredError;
    }

    throw new Error(UNIFIED_AUTH_MESSAGES.INVALID_CREDENTIALS);
  }
}

/**
 * Verifies a Google One Tap ID token via backend JWKS verification + already-linked provider lookup.
 * NEVER creates a new user or auto-links by email.
 */
export async function authenticateWithGoogleOneTap(
  credential: string,
  nonce?: string
): Promise<{ user: User; account: ResolvedAccount }> {
  const res = await fetch("/.netlify/functions/unified-google-auth", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...getDatabaseHeaders(),
    },
    body: JSON.stringify({
      action: "verify_one_tap_credential",
      credential,
      nonce,
    }),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok || !payload?.ok || !payload?.customToken || !payload?.account) {
    const err: any = new Error(payload?.error || UNIFIED_AUTH_MESSAGES.GOOGLE_NOT_LINKED);
    err.code = payload?.code || "GOOGLE_NOT_CONNECTED";
    throw err;
  }

  const cred = await signInWithCustomToken(auth, payload.customToken);
  clearOneTapSuppressionOnLogin();
  return { user: cred.user, account: payload.account as ResolvedAccount };
}

/**
 * Verifies a standard Continue with Google Firebase Auth session across ALL platform roles.
 * Rejects unlinked / unknown accounts cleanly without leaving orphan sessions.
 */
export async function authenticateWithStandardGoogle(
  user: User
): Promise<{ user: User; account: ResolvedAccount }> {
  try {
    const idToken = await user.getIdToken(true);
    const res = await fetch("/.netlify/functions/unified-google-auth", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`,
        ...getDatabaseHeaders(),
      },
      body: JSON.stringify({ action: "verify_google_session" }),
    });
    const contentType = res.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      const payload = await res.json().catch(() => ({}));
      if (res.ok && payload?.ok && payload?.account) {
        clearOneTapSuppressionOnLogin();
        return { user, account: payload.account as ResolvedAccount };
      }
      await signOut(auth).catch(() => undefined);
      clearWorkspaceSessionStorage();
      const err: any = new Error(payload?.error || UNIFIED_AUTH_MESSAGES.GOOGLE_NOT_LINKED);
      err.code = payload?.code || "GOOGLE_NOT_CONNECTED";
      err.authoritative = true;
      throw err;
    }
  } catch (err: any) {
    if (err?.authoritative) throw err;
    // Local dev fallback when Netlify functions aren't serving
  }

  // Strict UID-only client fallback (never creates accounts; signs out on unlinked)
  try {
    const [userSnap, parentSnap, tutorSnap, staffSnap] = await Promise.all([
      getDoc(doc(db, "users", user.uid)).catch(() => null),
      getDoc(doc(db, "parents", user.uid)).catch(() => null),
      getDoc(doc(db, "tutors", user.uid)).catch(() => null),
      getDoc(doc(db, "staff", user.uid)).catch(() => null),
    ]);
    let userDoc: Record<string, any> | null = userSnap?.exists()
      ? { id: userSnap.id, ...(userSnap.data() || {}) }
      : null;
    const emailLower = String(user.email || "").trim().toLowerCase();
    if (!userDoc && emailLower && user.emailVerified && SUPER_ADMIN_EMAILS.has(emailLower)) {
      userDoc = {
        id: user.uid,
        uid: user.uid,
        email: emailLower,
        name: user.displayName || "Super Admin",
        role: "SUPER_ADMIN",
        accountStatus: "ACTIVE",
        status: "ACTIVE",
      };
    }

    let schoolDoc: (Record<string, any> & { id: string }) | null = null;
    const declaredRoleUpper = String(userDoc?.role || "").toUpperCase();
    const isDeclaredSchool = ["SCHOOL", "SCHOOL_ADMIN", "SCHOOLADMIN", "PARTNER_SCHOOL", "INSTITUTION"].includes(
      declaredRoleUpper
    );
    if (isDeclaredSchool && userDoc?.schoolId) {
      const sSnap = await getDoc(doc(db, "schools", String(userDoc.schoolId))).catch(() => null);
      if (sSnap?.exists()) {
        schoolDoc = { id: sSnap.id, ...(sSnap.data() || {}) };
      }
    }
    if (!schoolDoc) {
      for (const field of ["adminUid", "userId"] as const) {
        const qSnap = await getDocs(
          query(collection(db, "schools"), where(field, "==", user.uid), limit(1))
        ).catch(() => null);
        if (qSnap && !qSnap.empty) {
          schoolDoc = { id: qSnap.docs[0].id, ...(qSnap.docs[0].data() || {}) };
          break;
        }
      }
    }

    const studentId = String(userDoc?.studentDocId || user.uid).trim();
    const [indSnap, stdSnap] = await Promise.all([
      getDoc(doc(db, "individualStudents", studentId)).catch(() => null),
      getDoc(doc(db, "students", studentId)).catch(() => null),
    ]);
    const studentDoc = indSnap?.exists()
      ? { id: indSnap.id, ...(indSnap.data() || {}) }
      : stdSnap?.exists()
      ? { id: stdSnap.id, ...(stdSnap.data() || {}) }
      : null;

    const evaluation = evaluateUnifiedGoogleSignIn({
      uid: user.uid,
      tokenEmail: user.email,
      tokenEmailVerified: user.emailVerified,
      authCreationTime: user.metadata?.creationTime || null,
      authLastSignInTime: user.metadata?.lastSignInTime || null,
      providerData: user.providerData || [],
      userDoc,
      studentDoc,
      parentDoc: parentSnap?.exists() ? parentSnap.data() : null,
      tutorDoc: tutorSnap?.exists() ? tutorSnap.data() : null,
      staffDoc: staffSnap?.exists() ? staffSnap.data() : null,
      schoolDoc,
      viaOneTap: false,
    });

    if (!evaluation.allowed) {
      await signOut(auth).catch(() => undefined);
      clearWorkspaceSessionStorage();
      throw new Error(evaluation.error);
    }

    clearOneTapSuppressionOnLogin();
    return {
      user,
      account: {
        uid: evaluation.resolution.uid,
        displayName: evaluation.resolution.displayName,
        email: evaluation.resolution.email,
        primaryRole: evaluation.resolution.primaryRole,
        workspaces: evaluation.resolution.workspaces,
        forcePasswordReset: evaluation.resolution.forcePasswordReset,
        tempPasswordExpiresAt: evaluation.resolution.tempPasswordExpiresAt,
      },
    };
  } catch (fallbackErr: any) {
    await signOut(auth).catch(() => undefined);
    clearWorkspaceSessionStorage();
    throw new Error(fallbackErr?.message || UNIFIED_AUTH_MESSAGES.GOOGLE_NOT_LINKED);
  }
}

/**
 * Clean unified logout:
 * 1. Suppresses Google One Tap auto-select (prevents auto-login loops without signing out of Google/Gmail).
 * 2. Notifies Build Buds SSO logout when a real student signs out.
 * 3. Signs out of Firebase Auth cleanly.
 * 4. Clears all session/portal/academic caches.
 * 5. Broadcasts logout across all open browser tabs.
 */
export async function performUnifiedLogout(options?: {
  role?: string;
  skipBuildBudsNotify?: boolean;
}): Promise<void> {
  suppressGoogleOneTapAutoSelect();

  const currentRole = String(options?.role || sessionStorage.getItem("userRole") || "").toLowerCase();
  if (
    !options?.skipBuildBudsNotify &&
    currentRole === "student" &&
    !getActiveImpersonation()?.isMasquerading
  ) {
    await notifyBuildBudsStudentLogout().catch(() => undefined);
  }

  await signOut(auth).catch(() => undefined);
  clearAllPortalCaches();
  clearAcademicSyncMemoryCache();
  clearWorkspaceSessionStorage();
  try {
    sessionStorage.clear();
  } catch {
    // ignore
  }
  broadcastMultiTabLogout();

  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("jaystar:session-scope-changed"));
  }
}
