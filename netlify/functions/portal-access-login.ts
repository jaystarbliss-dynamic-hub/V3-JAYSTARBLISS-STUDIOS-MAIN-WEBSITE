import type { Handler } from "@netlify/functions";
import {
  adminAuth,
  adminDb,
  applyRequestDatabaseHeader,
  getActiveAdminDatabaseId,
  getAdminDbForId,
  getAdminDbPair,
  getAuthoritativePrimaryDatabaseId,
  getSecondaryReplicaDatabaseId,
} from "../../api/_lib/firebase-admin";
import {
  classifyReplicationError,
  replicateAlreadyCommittedPrimaryItems,
} from "../../api/_lib/database-replication";
import {
  buildServerStudentAccessIndexEntry,
  buildStudentCodeHashes,
  buildStudentCodeVariants,
  hasIssuedAccessCode,
  hashStudentAccessCode,
  matchesStudentCredentials,
  matchesStudentIdentifier,
  normalizeStudentUsername,
  sanitizeLoginInput,
} from "../../api/_lib/student-login-compat.mjs";

const normalizeUsername = (value: string) => normalizeStudentUsername(value);
const normalizeCode = (value: string) => sanitizeLoginInput(value).toUpperCase();
const hashAccessCode = (value: string) => hashStudentAccessCode(value);
const isBlocked = (data: Record<string, any>) => ["SUSPENDED", "BANNED", "DISABLED"].includes(String(data.accountStatus || data.status || "ACTIVE").toUpperCase());
const normaliseRole = (value: unknown) => String(value || "").trim().toLowerCase();
const isStudentRoleValue = (role: string) =>
  !role ||
  ["student", "scholar", "cadet", "individual_student", "individualstudent"].includes(role) ||
  role.includes("student");

type StudentLoginCandidate = {
  snap: any;
  profile: Record<string, any>;
  sourceCollection: string;
  studentDocId: string;
  preferredUid?: string;
  credentialProfiles: Record<string, any>[];
  enriched?: boolean;
};

const hasStudentIndicators = (data: Record<string, any>) =>
  !!(
    data.studentDocId || data.studentId || data.individualStudentId ||
    data.username || data.studentUsername || data.loginUsername || data.userName ||
    data.accessCodeHash || data.accessCode || data.passcode || data.code ||
    data.studentCode || data.loginCode || data.accessPin ||
    data.passwordHash || data.customPasswordHash
  );

const isStudentUserProfile = (data: Record<string, any>) => {
  const role = normaliseRole(data.role);
  return isStudentRoleValue(role) && hasStudentIndicators(data);
};

const toTitleCase = (value: string) =>
  value
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");

async function findStudent(
  identifier: string,
  suppliedCode: string,
  db: FirebaseFirestore.Firestore,
  options?: { indexOnly?: boolean }
): Promise<StudentLoginCandidate | null> {
  const raw = sanitizeLoginInput(identifier);
  const code = sanitizeLoginInput(suppliedCode);
  const username = normalizeUsername(raw);
  const email = raw.toLowerCase();
  const candidates = new Map<string, StudentLoginCandidate>();
  const processedUsers = new Set<string>();

  // Key candidates by canonical studentDocId when from students/individualStudents
  // so both sibling collections merge automatically into one unified credential set.
  const addCandidate = (snap: any, extraProfile?: Record<string, any>, preferredUid?: string) => {
    if (!snap?.exists) return;
    const sourceCollection = String(snap.ref?.parent?.id || "");
    const key = sourceCollection === "users" ? `users/${snap.id}` : `student/${snap.id}`;
    const profile = snap.data() || {};
    let candidate = candidates.get(key);
    if (!candidate) {
      candidate = {
        snap,
        profile: { ...profile },
        sourceCollection,
        studentDocId: snap.id,
        preferredUid:
          preferredUid ||
          (sourceCollection === "users" ? snap.id : undefined) ||
          String(profile.firebaseUid || profile.userId || profile.authUid || "") ||
          undefined,
        credentialProfiles: [profile],
      };
      candidates.set(key, candidate);
    } else {
      if (!candidate.credentialProfiles.includes(profile)) {
        candidate.credentialProfiles.push(profile);
      }
      // Merge missing display/context fields without losing primary data
      candidate.profile = { ...profile, ...candidate.profile };
      if (!candidate.preferredUid) {
        candidate.preferredUid =
          preferredUid ||
          String(profile.firebaseUid || profile.userId || profile.authUid || "") ||
          undefined;
      }
    }
    if (extraProfile && !candidate.credentialProfiles.includes(extraProfile)) {
      candidate.credentialProfiles.push(extraProfile);
    }
    if (preferredUid && !candidate.preferredUid) candidate.preferredUid = preferredUid;
  };

  const addUserProfile = async (userSnap: any) => {
    if (!userSnap?.exists || processedUsers.has(userSnap.id)) return;
    processedUsers.add(userSnap.id);
    const user = userSnap.data() || {};
    if (!isStudentUserProfile(user)) return;

    const linkedIds = [
      ...new Set(
        [user.studentDocId, user.studentId, user.individualStudentId]
          .map((value) => String(value || "").trim())
          .filter(Boolean)
      ),
    ];

    let linkedFound = false;
    for (const linkedId of linkedIds) {
      const linkedSnapshots = await Promise.all(
        ["individualStudents", "students"].map(async (collectionName) => {
          try {
            return await db.collection(collectionName).doc(linkedId).get();
          } catch {
            return null;
          }
        })
      );
      for (const linked of linkedSnapshots) {
        if (linked?.exists) {
          addCandidate(linked, user, userSnap.id);
          linkedFound = true;
        }
      }
      if (linkedFound) return;
    }

    // Legacy installations sometimes stored the complete student credential
    // profile only at users/{uid}; accept it only if it is a student profile.
    addCandidate(userSnap, undefined, userSnap.id);
  };

  const runLimited = async <T,>(tasks: Array<() => Promise<T>>, concurrency = 12): Promise<T[]> => {
    const output = new Array<T>(tasks.length);
    let cursor = 0;
    await Promise.all(
      Array.from({ length: Math.min(concurrency, tasks.length) }, async () => {
        while (true) {
          const index = cursor++;
          if (index >= tasks.length) return;
          try {
            output[index] = await tasks[index]();
          } catch {
            output[index] = undefined as T;
          }
        }
      })
    );
    return output;
  };

  const enrichCandidates = async () => {
    const snapshot = [...candidates.values()].filter((candidate) => !candidate.enriched);
    await Promise.all(
      snapshot.map(async (candidate) => {
        candidate.enriched = true;

        // 1. Cross-enrich sibling collection (students/{id} <-> individualStudents/{id})
        // so credentials issued or updated in either collection are always checked together.
        if (candidate.sourceCollection !== "users") {
          const siblingCollection =
            candidate.sourceCollection === "students" ? "individualStudents" : "students";
          try {
            const siblingSnap = await db.collection(siblingCollection).doc(candidate.studentDocId).get();
            if (siblingSnap.exists) {
              const siblingData = siblingSnap.data() || {};
              candidate.credentialProfiles.push(siblingData);
              candidate.profile = { ...siblingData, ...candidate.profile };
              if (!candidate.preferredUid) {
                candidate.preferredUid =
                  String(siblingData.firebaseUid || siblingData.userId || siblingData.authUid || "") ||
                  undefined;
              }
            }
          } catch {}
        }

        // 2. Enrich linked users/{uid} records
        if (candidate.sourceCollection !== "users") {
          const possibleUids = [
            ...new Set(
              candidate.credentialProfiles
                .flatMap((p) => [p.firebaseUid, p.userId, p.authUid, p.uid])
                .map((value) => String(value || "").trim())
                .filter(Boolean)
            ),
          ];

          for (const linkedUid of possibleUids) {
            try {
              const userSnap = await db.collection("users").doc(linkedUid).get();
              if (!userSnap.exists) continue;
              const user = userSnap.data() || {};
              const role = normaliseRole(user.role);
              if (!isStudentRoleValue(role)) continue;
              if (!candidate.credentialProfiles.includes(user)) candidate.credentialProfiles.push(user);
              candidate.preferredUid ||= linkedUid;
              break;
            } catch {}
          }

          if (possibleUids.length === 0) {
            const tasks = ["studentDocId", "studentId", "individualStudentId"].map((field) => async () => {
              try {
                return await db.collection("users").where(field, "==", candidate.studentDocId).limit(3).get();
              } catch {
                return null;
              }
            });
            const linkResults = await runLimited(tasks, 3);
            for (const result of linkResults) {
              for (const userSnap of result?.docs || []) {
                const user = userSnap.data() || {};
                const role = normaliseRole(user.role);
                if (!isStudentRoleValue(role)) continue;
                if (!candidate.credentialProfiles.includes(user)) candidate.credentialProfiles.push(user);
                candidate.preferredUid ||= userSnap.id;
              }
            }
          }
        }
      })
    );
  };

  const chooseMatch = (): StudentLoginCandidate | null => {
    const matching = [...candidates.values()].filter(
      (candidate) =>
        matchesStudentCredentials(candidate.credentialProfiles, code, raw) &&
        matchesStudentIdentifier(candidate.credentialProfiles, raw, candidate.studentDocId)
    );
    if (!matching.length) return null;
    // When duplicate legacy records exist, prefer an active matching record.
    return (
      matching.find(
        (candidate) =>
          !candidate.credentialProfiles.some(
            (profile) => isBlocked(profile) || profile.portalAccessEnabled === false
          )
      ) || matching[0]
    );
  };

  const search = async (specifications: Array<{ collectionName: string; field: string; value: string }>) => {
    const unique = new Map<string, { collectionName: string; field: string; value: string }>();
    for (const spec of specifications) {
      if (!spec.value) continue;
      unique.set([spec.collectionName, spec.field, spec.value].join("\u0000"), spec);
    }
    const entries = [...unique.values()];
    let successfulQueries = 0;
    const queryFailures: string[] = [];
    const trackedTasks = entries.map((spec) => async () => {
      try {
        const query = await db.collection(spec.collectionName).where(spec.field, "==", spec.value).limit(5).get();
        successfulQueries += 1;
        return { collectionName: spec.collectionName, docs: query.docs };
      } catch (error) {
        const errCode = String((error as any)?.code || "unknown");
        queryFailures.push(errCode);
        console.warn("[portal-access-login] Firestore student lookup query failed", {
          collection: spec.collectionName,
          field: spec.field,
          code: errCode,
        });
        return { collectionName: spec.collectionName, docs: [] as any[] };
      }
    });
    const results = await runLimited(trackedTasks, 12);
    if (successfulQueries === 0 && queryFailures.length > 0) {
      throw new Error(
        `Student lookup failed because every Firestore query failed (${[...new Set(queryFailures)].join(", ")}).`
      );
    }
    for (const result of results) {
      if (!result) continue;
      for (const snap of result.docs || []) {
        if (result.collectionName === "users") await addUserProfile(snap);
        else addCandidate(snap);
      }
    }
    if (queryFailures.length > 0) {
      console.warn("[portal-access-login] Some student lookup queries failed", {
        successfulQueries,
        failedQueries: queryFailures.length,
        errorCodes: [...new Set(queryFailures)],
      });
    }
    await enrichCandidates();
    return chooseMatch();
  };

  const collections = ["individualStudents", "students", "users"];

  // Step 0: O(1) SHA-256 studentAccessIndex lookup (1-2 single-doc reads total!)
  // Checks both standard (identifier + code) and swapped (code + identifier) pairs.
  const indexLookupPairs: Array<{ effCode: string; effId: string }> = [
    { effCode: code, effId: raw },
  ];
  if (raw && raw !== code) {
    indexLookupPairs.push({ effCode: raw, effId: code });
  }
  const checkedHashes = new Set<string>();
  let indexLookupQuotaError: any = null;
  for (const pair of indexLookupPairs) {
    const hashes = buildStudentCodeHashes(pair.effCode);
    for (const codeHash of hashes) {
      if (!codeHash || checkedHashes.has(codeHash)) continue;
      checkedHashes.add(codeHash);
      try {
        const idxSnap = await db.collection("studentAccessIndex").doc(codeHash).get();
        if (!idxSnap.exists) continue;
        const idxData = idxSnap.data() || {};
        const docId = String(idxData.studentDocId || "").trim();
        if (!docId) continue;
        const [stdSnap, indSnap] = await Promise.all([
          db.collection("students").doc(docId).get().catch(() => null),
          db.collection("individualStudents").doc(docId).get().catch(() => null),
        ]);
        if (stdSnap?.exists) addCandidate(stdSnap);
        if (indSnap?.exists) addCandidate(indSnap);
        await enrichCandidates();
        const fastMatched = chooseMatch();
        if (fastMatched) return fastMatched;
      } catch (err: any) {
        const errText = `${err?.code || ""} ${err?.message || ""}`.toLowerCase();
        if (errText.includes("resource-exhausted") || errText.includes("quota")) {
          indexLookupQuotaError = err;
          break;
        }
      }
    }
    if (indexLookupQuotaError) break;
  }
  if (indexLookupQuotaError) {
    throw indexLookupQuotaError;
  }
  if (options?.indexOnly) {
    return null;
  }

  // Step 1: Fast primary indexed lookup by username / email (bounded to canonical fields)
  const primarySpecs: Array<{ collectionName: string; field: string; value: string }> = [];
  for (const collectionName of ["individualStudents", "students"]) {
    primarySpecs.push({ collectionName, field: "username", value: username });
    if (raw && raw !== username) {
      primarySpecs.push({ collectionName, field: "username", value: raw });
    }
  }
  if (email.includes("@")) {
    primarySpecs.push(
      ...["individualStudents", "students", "users"].map((collectionName) => ({
        collectionName,
        field: "email",
        value: email,
      }))
    );
  }

  let matched = await search(primarySpecs);
  if (matched) return matched;

  // Step 2: Lean indexed lookup by canonical accessCode / accessCodeHash on student collections
  const codeVariants = buildStudentCodeVariants(code).slice(0, 3);
  const codeHashes = buildStudentCodeHashes(code).slice(0, 2);
  const codeSpecs: Array<{ collectionName: string; field: string; value: string }> = [];
  for (const collectionName of ["individualStudents", "students"]) {
    for (const value of codeVariants) {
      codeSpecs.push({ collectionName, field: "accessCode", value });
    }
    for (const value of codeHashes) {
      codeSpecs.push({ collectionName, field: "accessCodeHash", value });
    }
  }

  matched = await search(codeSpecs);
  if (matched) return matched;

  // Step 3: Compact legacy compatibility lookup (alternate casing/@ variants, users username, passcode field)
  const titleName = toTitleCase(raw);
  const identifierForms = [
    ...new Set(
      [
        username.toUpperCase(),
        username ? `@${username}` : "",
        titleName !== raw ? titleName : "",
      ].filter(Boolean)
    ),
  ];
  const legacySpecs: Array<{ collectionName: string; field: string; value: string }> = [
    { collectionName: "users", field: "username", value: username },
  ];
  for (const collectionName of ["individualStudents", "students"]) {
    for (const value of identifierForms) {
      legacySpecs.push({ collectionName, field: "username", value });
    }
    if (raw.length >= 3) {
      legacySpecs.push({ collectionName, field: "fullName", value: raw });
      if (titleName !== raw) {
        legacySpecs.push({ collectionName, field: "fullName", value: titleName });
      }
    }
    for (const value of codeVariants.slice(0, 2)) {
      legacySpecs.push({ collectionName, field: "passcode", value });
    }
  }

  matched = await search(legacySpecs);
  if (matched) return matched;

  // Step 4: Direct document-ID lookup (O(1) single-doc reads)
  const directIds = [...new Set([raw, username].filter(Boolean))];
  for (const collectionName of ["individualStudents", "students"]) {
    for (const docId of directIds) {
      try {
        const snap = await db.collection(collectionName).doc(docId).get();
        addCandidate(snap);
      } catch {}
    }
  }
  await enrichCandidates();
  matched = chooseMatch();
  if (matched) return matched;

  console.info("[portal-access-login] student credential lookup failed", {
    outcome: candidates.size ? "record_found_code_mismatch" : "record_not_found",
    candidateCount: candidates.size,
  });
  return null;
}

async function getOrCreateUid(
  email: string | undefined,
  displayName: string,
  fallbackKey: string,
  preferredUid?: string,
  studentOwnershipGuard?: { db: FirebaseFirestore.Firestore; recordId: string }
) {
  if (preferredUid) {
    try {
      await adminAuth.getUser(preferredUid);
      if (studentOwnershipGuard) {
        const uSnap = await studentOwnershipGuard.db.collection("users").doc(preferredUid).get().catch(() => null);
        const uData = uSnap?.exists ? uSnap.data() || {} : null;
        const uRole = normaliseRole(uData?.role);
        const uStudentDocId = String(uData?.studentDocId || "").trim();
        const collidesWithOtherAccount =
          Boolean(uData) &&
          ((uRole && !isStudentRoleValue(uRole)) ||
            (uStudentDocId && uStudentDocId !== studentOwnershipGuard.recordId));
        if (!collidesWithOtherAccount) return preferredUid;
      } else {
        return preferredUid;
      }
    } catch {}
  }

  if (email) {
    try {
      const existingByEmail = await adminAuth.getUserByEmail(email);
      if (studentOwnershipGuard) {
        const uSnap = await studentOwnershipGuard.db.collection("users").doc(existingByEmail.uid).get().catch(() => null);
        const uData = uSnap?.exists ? uSnap.data() || {} : null;
        const uRole = normaliseRole(uData?.role);
        const uStudentDocId = String(uData?.studentDocId || "").trim();
        const collidesWithOtherAccount =
          Boolean(uData) &&
          ((uRole && !isStudentRoleValue(uRole)) ||
            (uStudentDocId && uStudentDocId !== studentOwnershipGuard.recordId));
        if (!collidesWithOtherAccount) return existingByEmail.uid;
      } else {
        return existingByEmail.uid;
      }
    } catch {}
  }

  const safeKey =
    fallbackKey
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40) || "record";
  const syntheticEmail = `portal-${safeKey}@${email ? "jdh-student.local" : "jdh-portal.local"}`;
  try {
    return (await adminAuth.getUserByEmail(syntheticEmail)).uid;
  } catch {}
  if (email && !studentOwnershipGuard) {
    try {
      return (await adminAuth.createUser({ email, displayName })).uid;
    } catch {}
  }
  return (await adminAuth.createUser({ email: syntheticEmail, displayName })).uid;
}

const getExistingUserStatus = async (uid: string, db: FirebaseFirestore.Firestore = adminDb) => {
  const userSnap = await db.collection("users").doc(uid).get();
  const data = userSnap.exists ? userSnap.data() || {} : {};
  return { exists: userSnap.exists, data };
};
const isAuthDisabled = (user: { disabled?: boolean }) => user.disabled === true;

export const handler: Handler = async (event) => {
  applyRequestDatabaseHeader(event.headers as any);
  if (event.httpMethod !== "POST") return { statusCode: 405, body: "Method Not Allowed" };
  try {
    const body = JSON.parse(event.body || "{}");
    const role = String(body.role || "").toLowerCase();
    const identifier = sanitizeLoginInput(body.identifier || "");
    const code = sanitizeLoginInput(body.code || "");
    if (!["student", "school"].includes(role) || !identifier || !code || code.length > 128) {
      return { statusCode: 400, body: JSON.stringify({ error: "Invalid login request." }) };
    }

    let uid = "";
    let profile: Record<string, any> = {};
    let response: Record<string, any> = {};

    if (role === "student") {
      const requestedDbId = getActiveAdminDatabaseId();
      const primaryDbId = getAuthoritativePrimaryDatabaseId();
      const secondaryDbId = getSecondaryReplicaDatabaseId();
      const standbyDbId = requestedDbId === primaryDbId ? secondaryDbId : primaryDbId;

      const requestedDb = getAdminDbForId(requestedDbId);
      const standbyDb = getAdminDbForId(standbyDbId);
      if (!requestedDb && !standbyDb) {
        return {
          statusCode: 200,
          headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
          body: JSON.stringify({ fallback: true, error: "Direct client resolver active." }),
        };
      }

      let candidate: StudentLoginCandidate | null = null;
      let activeDb: FirebaseFirestore.Firestore = (requestedDb || standbyDb)!;
      let activeDbId: string = requestedDb ? requestedDbId : standbyDbId;
      let successfulDbLookups = 0;
      const dbErrors: string[] = [];

      // Query ONLY the active request database in normal operation so typos/invalid codes
      // do not double read volume across both databases. Only fail over to the standby DB
      // if the active DB is unavailable or quota-exhausted.
      let shouldAttemptStandbyFailover = !requestedDb;
      if (requestedDb) {
        try {
          const found = await findStudent(identifier, code, requestedDb);
          successfulDbLookups += 1;
          if (found) {
            candidate = found;
            activeDb = requestedDb;
            activeDbId = requestedDbId;
          }
        } catch (dbErr: any) {
          const classified = classifyReplicationError(dbErr);
          dbErrors.push(`${classified.category}:${classified.sanitizedMessage}`);
          console.warn("[portal-access-login] Active database lookup error:", classified.category);
          if (
            classified.category.startsWith("quota_") ||
            classified.category === "unavailable" ||
            classified.category === "network"
          ) {
            shouldAttemptStandbyFailover = true;
          }
        }
      }

      if (!candidate && standbyDb && standbyDb !== requestedDb) {
        try {
          const found = await findStudent(identifier, code, standbyDb, {
            indexOnly: !shouldAttemptStandbyFailover,
          });
          if (shouldAttemptStandbyFailover || found) {
            successfulDbLookups += 1;
          }
          if (found) {
            candidate = found;
            activeDb = standbyDb;
            activeDbId = standbyDbId;
          }
        } catch (dbErr: any) {
          const classified = classifyReplicationError(dbErr);
          dbErrors.push(`${classified.category}:${classified.sanitizedMessage}`);
          console.warn("[portal-access-login] Standby lookup error:", classified.category);
        }
      }

      if (!candidate && successfulDbLookups === 0) {
        const quotaExhausted = dbErrors.some((e) =>
          /quota_|resource[-_ ]?exhausted|quota/i.test(String(e))
        );
        console.error("[portal-access-login] All Firestore database lookups failed:", dbErrors);
        return {
          statusCode: 503,
          headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
          body: JSON.stringify({
            error: quotaExhausted
              ? "The database daily read quota has been reached. Please switch to the standby database in Admin Settings or retry after the Midnight PT (8:00 AM WAT) quota reset."
              : "Student sign-in service is temporarily unable to reach the directory. Please try again shortly or notify your administrator.",
            code: quotaExhausted ? "QUOTA_EXHAUSTED" : "DIRECTORY_UNAVAILABLE",
          }),
        };
      }

      if (!candidate) {
        return {
          statusCode: 401,
          headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
          body: JSON.stringify({ error: "Invalid student access code or credentials." }),
        };
      }
      const snap = candidate.snap;
      profile = candidate.profile;
      const recordId = candidate.studentDocId || snap.id;
      const matchedProfiles = candidate.credentialProfiles || [profile];

      if (matchedProfiles.some((candidateProfile: Record<string, any>) => isBlocked(candidateProfile))) {
        return { statusCode: 401, body: JSON.stringify({ error: "This student account is currently disabled." }) };
      }
      if (matchedProfiles.some((candidateProfile: Record<string, any>) => candidateProfile.portalAccessEnabled === false)) {
        return { statusCode: 403, body: JSON.stringify({ error: "Student portal access is disabled for this account." }) };
      }

      const tutorId = String(profile.tutorId || profile.staffId || profile.assignedTutorId || profile.assignedStaffId || profile.instructorId || "").trim();
      const schoolId = String(profile.schoolId || profile.schoolDocId || profile.school_id || "").trim();
      const classCandidates = [profile.class, profile.className, profile.grade, profile.classLevel, profile.level]
        .map((v) => String(v || "").trim())
        .filter(Boolean);
      const resolvedClass =
        classCandidates.find((c) => !["general", "none", "n/a", "unassigned"].includes(c.toLowerCase())) ||
        classCandidates[0] ||
        "";

      uid = await getOrCreateUid(
        typeof profile.email === "string" && profile.email.includes("@") ? profile.email.toLowerCase() : undefined,
        String(profile.fullName || profile.studentName || profile.username || profile.name || "Student"),
        `student-${recordId}`,
        candidate.preferredUid || (typeof profile.firebaseUid === "string" ? profile.firebaseUid : undefined),
        { db: activeDb, recordId }
      );

      const existingUser = await getExistingUserStatus(uid, activeDb);
      if (existingUser.exists) {
        const existingRole = normaliseRole(existingUser.data.role);
        const existingStudentDocId = String(existingUser.data.studentDocId || "").trim();
        if (existingRole && !isStudentRoleValue(existingRole) && existingStudentDocId && existingStudentDocId !== recordId) {
          return { statusCode: 409, body: JSON.stringify({ error: "This student identity is already linked to another portal account." }) };
        }
      }
      if (existingUser.exists && isBlocked(existingUser.data)) {
        return { statusCode: 401, body: JSON.stringify({ error: "This student account is currently disabled." }) };
      }

      const allRelatedProfiles = existingUser.exists
        ? [...matchedProfiles, existingUser.data]
        : matchedProfiles;
      const isPasswordOnlySelfRegistered =
        (profile.authMethod === "email_password" ||
          profile.onboardingManaged === true ||
          (existingUser.exists &&
            (existingUser.data.authMethod === "email_password" ||
              existingUser.data.onboardingManaged === true))) &&
        !hasIssuedAccessCode(allRelatedProfiles);

      if (isPasswordOnlySelfRegistered) {
        return {
          statusCode: 401,
          headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
          body: JSON.stringify({
            error: "Please sign in with your registered email address and password.",
            code: "EMAIL_PASSWORD_REQUIRED",
          }),
        };
      }

      const authUser = await adminAuth.getUser(uid);
      if (isAuthDisabled(authUser)) {
        return { statusCode: 401, body: JSON.stringify({ error: "This student account is disabled in authentication." }) };
      }
      if (code.length >= 6) {
        await adminAuth.updateUser(uid, { password: code }).catch(() => null);
      }

      const updates: Record<string, unknown> = {
        firebaseUid: uid,
        userId: uid,
        authEmail: authUser.email || null,
        portalAccessEnabled: true,
        updatedAt: new Date(),
      };
      const storedAccessHash = String(profile.accessCodeHash || "").trim();
      const legacyCode = String(profile.accessCode || profile.passcode || profile.code || "").trim();
      if (!storedAccessHash && legacyCode) updates.accessCodeHash = hashAccessCode(legacyCode);
      await snap.ref.set(updates, { merge: true });

      const replicatedItems: Array<{ collection: string; documentId: string; operation: "update"; reason: string }> = [
        {
          collection: snap.ref.parent.id || "individualStudents",
          documentId: recordId,
          operation: "update",
          reason: "portal_access_login_link_student",
        },
      ];

      // Also sync firebaseUid/userId to the sibling collection doc if it exists so
      // Firestore security rules (isOwnStudent) allow seamless reads on StudentDashboard & Exams.
      if (candidate.sourceCollection !== "users") {
        const siblingCollection =
          candidate.sourceCollection === "students" ? "individualStudents" : "students";
        try {
          const sibSnap = await activeDb.collection(siblingCollection).doc(recordId).get();
          if (sibSnap.exists) {
            await sibSnap.ref.set(updates, { merge: true });
            replicatedItems.push({
              collection: siblingCollection,
              documentId: recordId,
              operation: "update",
              reason: "portal_access_login_link_sibling",
            });
          }
        } catch {}
      }

      const userPayload = {
        uid,
        email: authUser.email || null,
        name: profile.fullName || profile.studentName || profile.username || "Student",
        fullName: profile.fullName || profile.studentName || profile.username || "Student",
        username: String(profile.username || "").toLowerCase().replace(/^@/, "").trim(),
        role: "STUDENT",
        studentDocId: recordId,
        schoolId: schoolId || null,
        schoolName: profile.schoolName || profile.school || "",
        ...(resolvedClass ? { class: resolvedClass, className: resolvedClass } : {}),
        tutorId: tutorId || null,
        portalAccessEnabled: true,
        accountStatus: "ACTIVE",
        status: "ACTIVE",
        updatedAt: new Date(),
      };
      await activeDb.collection("users").doc(uid).set(userPayload, { merge: true });
      replicatedItems.push({
        collection: "users",
        documentId: uid,
        operation: "update",
        reason: "portal_access_login_link_user",
      });

      const mergedStudentRecord = { ...profile, ...updates };
      const accessIndexEntry = buildServerStudentAccessIndexEntry(recordId, {
        ...mergedStudentRecord,
        accessCode: mergedStudentRecord.accessCode || code,
      });
      if (accessIndexEntry) {
        await Promise.all(
          accessIndexEntry.codeHashes.map((h) =>
            activeDb.collection("studentAccessIndex").doc(h).set(accessIndexEntry.payload, { merge: true })
          )
        );
        for (const h of accessIndexEntry.codeHashes) {
          replicatedItems.push({
            collection: "studentAccessIndex",
            documentId: h,
            operation: "update",
            reason: "portal_access_login_refresh_index",
          });
        }
      }

      // Enqueue reliable incremental replication from authoritative primary -> secondary replica
      const { primaryDb, secondaryDb } = getAdminDbPair();
      if (activeDbId === primaryDbId && primaryDb) {
        await replicateAlreadyCommittedPrimaryItems({
          primaryDb,
          secondaryDb,
          primaryDbId,
          secondaryDbId,
          items: replicatedItems,
          actorUid: uid,
        }).catch((repErr) => {
          console.warn("[portal-access-login] Incremental replication enqueue warning:", repErr?.message || String(repErr));
        });
      }

      response = {
        role: "student",
        studentDocId: recordId,
        name: profile.fullName || profile.studentName || profile.username,
        username: profile.username || "",
        class: resolvedClass,
        schoolId,
        tutorId,
        schoolName: profile.schoolName || profile.school || "",
      };
    } else {
      const raw = identifier;
      const inputCode = normalizeCode(code);
      let schoolSnap: FirebaseFirestore.QueryDocumentSnapshot | FirebaseFirestore.DocumentSnapshot | null = null;
      if (raw.includes("@")) {
        const q = await adminDb.collection("schools").where("email", "==", raw.toLowerCase()).limit(1).get();
        if (!q.empty) schoolSnap = q.docs[0];
      }
      if (!schoolSnap) { try { const d = await adminDb.collection("schools").doc(raw).get(); if (d.exists) schoolSnap = d; } catch {} }
      if (!schoolSnap) { const q = await adminDb.collection("schools").where("schoolId", "==", raw).limit(1).get(); if (!q.empty) schoolSnap = q.docs[0]; }
      if (!schoolSnap) return { statusCode: 401, body: JSON.stringify({ error: "Invalid school credentials." }) };
      profile = schoolSnap.data() || {};
      const storedHash = String(profile.accessCodeHash || "").trim().toLowerCase();
      const legacyCode = String(profile.accessCode || "").trim().toUpperCase();
      const codeMatches = storedHash ? storedHash === hashAccessCode(inputCode) : !!legacyCode && legacyCode === inputCode;
      if (!codeMatches || isBlocked(profile)) return { statusCode: 401, body: JSON.stringify({ error: "Invalid school credentials." }) };
      const email = typeof profile.email === "string" && profile.email.includes("@") ? profile.email.toLowerCase() : undefined;
      uid = await getOrCreateUid(email, String(profile.name || "Partner School"), `school-${schoolSnap.id}`, String(profile.adminUid || profile.userId || "") || undefined);
      const existingUser = await getExistingUserStatus(uid);
      if (existingUser.exists) {
        const existingRole = normaliseRole(existingUser.data.role);
        const existingSchoolId = String(existingUser.data.schoolId || "").trim();
        if (existingRole && existingRole !== "school" && !existingRole.includes("school") && (existingSchoolId && existingSchoolId !== schoolSnap.id)) {
          return { statusCode: 409, body: JSON.stringify({ error: "This school identity is already linked to another portal account." }) };
        }
      }
      if (existingUser.exists && isBlocked(existingUser.data)) return { statusCode: 401, body: JSON.stringify({ error: "This school account is currently disabled." }) };
      const authUser = await adminAuth.getUser(uid);
      if (isAuthDisabled(authUser)) return { statusCode: 401, body: JSON.stringify({ error: "This school account is disabled in authentication." }) };
      const schoolUpdates: Record<string, unknown> = { updatedAt: new Date() };
      if (!storedHash && legacyCode) schoolUpdates.accessCodeHash = hashAccessCode(legacyCode);
      if (Object.keys(schoolUpdates).length > 1) await schoolSnap.ref.set(schoolUpdates, { merge: true });
      await adminDb.collection("users").doc(uid).set({
        email: email || authUser.email || null,
        name: profile.name || "Partner School",
        fullName: profile.name || "Partner School",
        role: "SCHOOL",
        schoolId: schoolSnap.id,
        schoolName: profile.name || "",
        accountStatus: "ACTIVE",
        status: "ACTIVE",
        updatedAt: new Date()
      }, { merge: true });
      response = { role: "school", schoolDocId: schoolSnap.id, schoolId: schoolSnap.id, name: profile.name || "Partner School" };
    }

    const customToken = await adminAuth.createCustomToken(uid, { role: response.role, schoolId: response.schoolId || "", tutorId: response.tutorId || "" });
    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
      body: JSON.stringify({ customToken, ...response })
    };
  } catch (error) {
    console.error("Portal access login notice (engaging client fallback):", error);
    return { statusCode: 200, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }, body: JSON.stringify({ fallback: true, error: "Direct client resolver active." }) };
  }
};
