import { createHash } from "node:crypto";

export const STUDENT_CODE_FIELDS = [
  "accessCode",
  "passcode",
  "code",
  "studentCode",
  "loginCode",
  "accessPin",
];
export const STUDENT_PLAINTEXT_PASSWORD_FIELDS = ["password", "customPassword"];
export const STUDENT_HASH_FIELDS = [
  "accessCodeHash",
  "passwordHash",
  "customPasswordHash",
  "passcodeHash",
  "codeHash",
  "hashedAccessCode",
];
export const STUDENT_USERNAME_FIELDS = [
  "username",
  "studentUsername",
  "loginUsername",
  "userName",
];
const STUDENT_NAME_FIELDS = ["fullName", "studentName", "name"];
const STUDENT_EMAIL_FIELDS = ["email", "studentEmail"];
const STUDENT_ID_FIELDS = [
  "studentDocId",
  "studentId",
  "individualStudentId",
  "regNumber",
  "registrationNumber",
  "admissionNumber",
];

/**
 * Strips invisible copy/paste characters (zero-width spaces, BOM), normalizes
 * non-breaking spaces and Unicode dashes (en-dash / em-dash from PDFs/WhatsApp),
 * and trims surrounding whitespace.
 */
export function sanitizeLoginInput(value) {
  return String(value ?? "")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\u00A0/g, " ")
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .trim();
}

const clean = (value) => sanitizeLoginInput(value);
const normalizeCode = (value) => clean(value).toUpperCase();
const stripCodeFormatting = (value) => normalizeCode(value).replace(/[\s-]+/g, "");
const alnumOnly = (value) => clean(value).toLowerCase().replace(/[^a-z0-9]/g, "");

export function normalizeStudentUsername(value) {
  return clean(value).toLowerCase().replace(/^@/, "").replace(/\s+/g, "");
}

export function hashStudentAccessCode(value) {
  return createHash("sha256").update(normalizeCode(value)).digest("hex");
}

const sha256 = (value) => createHash("sha256").update(String(value)).digest("hex");

/**
 * Generates canonical plaintext representations for a submitted access code so
 * codes entered with missing hyphens, extra spaces, or copied Unicode dashes
 * still match stored JBS-XXXXXXXXXX, JBS-XXXX-XXXX, and CADET-XXXX-XXX records.
 */
export function buildStudentCodeVariants(value) {
  const raw = clean(value);
  if (!raw) return [];
  const normalized = normalizeCode(raw);
  const stripped = stripCodeFormatting(raw);
  const variants = new Set([raw, normalized]);

  if (stripped) variants.add(stripped);

  if (stripped.startsWith("JBS") && stripped.length > 3) {
    const rest = stripped.slice(3);
    variants.add(`JBS-${rest}`);
    if (rest.length === 8) {
      variants.add(`JBS-${rest.slice(0, 4)}-${rest.slice(4)}`);
    }
  }

  if (stripped.startsWith("CADET") && stripped.length > 5) {
    const rest = stripped.slice(5);
    variants.add(`CADET-${rest}`);
    if (rest.length >= 6) {
      variants.add(`CADET-${rest.slice(0, 4)}-${rest.slice(4)}`);
    }
  }

  return [...variants].filter(Boolean);
}

/**
 * Generates all valid hash digests (and legacy non-crypto lowercase fallbacks)
 * corresponding to a submitted access code.
 */
export function buildStudentCodeHashes(value) {
  const raw = clean(value);
  if (!raw) return [];
  const variants = buildStudentCodeVariants(raw);
  const hashes = new Set();

  for (const variant of variants) {
    hashes.add(sha256(variant).toLowerCase());
    // Legacy client fallback when crypto.subtle was unavailable stored accessCode.toLowerCase()
    hashes.add(variant.toLowerCase());
  }

  return [...hashes];
}

function matchesStoredPlainCode(profile, suppliedCode) {
  const raw = clean(suppliedCode);
  if (!raw) return false;
  const normalized = normalizeCode(raw);
  const stripped = stripCodeFormatting(raw);
  return STUDENT_CODE_FIELDS.some((field) => {
    const stored = clean(profile?.[field]);
    if (!stored) return false;
    const storedStripped = stripCodeFormatting(stored);
    return (
      stored === raw ||
      normalizeCode(stored) === normalized ||
      (!!stripped && storedStripped === stripped)
    );
  });
}

export function hasIssuedAccessCode(profiles) {
  for (const profile of profiles || []) {
    if (!profile || typeof profile !== "object") continue;
    if (STUDENT_CODE_FIELDS.some((field) => clean(profile[field]).length > 0)) {
      return true;
    }
    if (
      ["accessCodeHash", "passcodeHash", "codeHash", "hashedAccessCode"].some(
        (field) => clean(profile[field]).length > 0
      )
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Verifies that the supplied login identifier (username, email, full name, doc ID,
 * or access code) matches at least one profile belonging to the candidate student.
 */
export function matchesStudentIdentifier(profiles, identifier, studentDocId = "") {
  const raw = clean(identifier);
  if (!raw) return false;
  const normUser = normalizeStudentUsername(raw);
  const alnumId = alnumOnly(raw);
  const emailLower = raw.toLowerCase();
  const docIdClean = clean(studentDocId).toLowerCase();

  if (docIdClean && (raw.toLowerCase() === docIdClean || normUser === docIdClean)) {
    return true;
  }

  for (const profile of profiles || []) {
    if (!profile || typeof profile !== "object") continue;

    // 1. Username fields (exact normalized or punctuation-insensitive)
    for (const field of STUDENT_USERNAME_FIELDS) {
      const stored = clean(profile[field]);
      if (!stored) continue;
      const storedNorm = normalizeStudentUsername(stored);
      if (storedNorm === normUser) return true;
      const storedAlnum = alnumOnly(stored);
      if (alnumId.length >= 3 && storedAlnum && storedAlnum === alnumId) return true;
    }

    // 2. Email fields
    for (const field of STUDENT_EMAIL_FIELDS) {
      const storedEmail = clean(profile[field]).toLowerCase();
      if (!storedEmail) continue;
      if (storedEmail === emailLower) return true;
      const localPart = storedEmail.split("@")[0];
      if (localPart && normUser && localPart === normUser) return true;
    }

    // 3. Name fields (exact, whitespace-stripped, alphanumeric, or token subset e.g. First + Last name)
    for (const field of STUDENT_NAME_FIELDS) {
      const storedName = clean(profile[field]);
      if (!storedName) continue;
      if (storedName.toLowerCase() === emailLower) return true;
      if (normalizeStudentUsername(storedName) === normUser) return true;
      const storedAlnum = alnumOnly(storedName);
      if (alnumId.length >= 3 && storedAlnum && storedAlnum === alnumId) return true;
      const storedTokens = storedName
        .toLowerCase()
        .split(/\s+/)
        .map((t) => t.replace(/[^a-z0-9]/g, ""))
        .filter((t) => t.length >= 2);
      const inputTokens = raw
        .toLowerCase()
        .split(/\s+/)
        .map((t) => t.replace(/[^a-z0-9]/g, ""))
        .filter((t) => t.length >= 2);
      if (
        inputTokens.length > 0 &&
        storedTokens.length > 0 &&
        (inputTokens.length >= 2 || inputTokens[0].length >= 3) &&
        inputTokens.every((tok) => storedTokens.includes(tok))
      ) {
        return true;
      }
    }

    // 4. Explicit ID / registration number fields
    for (const field of STUDENT_ID_FIELDS) {
      const storedId = clean(profile[field]).toLowerCase();
      if (!storedId) continue;
      if (storedId === emailLower || normalizeStudentUsername(storedId) === normUser) {
        return true;
      }
    }

    // 5. Identifier itself matches the student's stored access code (swapped or code-in-both-fields)
    if (matchesStoredPlainCode(profile, raw)) return true;
    const idHashes = new Set(buildStudentCodeHashes(raw));
    if (
      STUDENT_HASH_FIELDS.some((field) => {
        const storedHash = clean(profile[field]).toLowerCase();
        return !!storedHash && idHashes.has(storedHash);
      })
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Validate a submitted student credential against the student record and any
 * linked users/{uid} or sibling collection profile. Supports all historical
 * SHA-256 formats (exact, uppercase, stripped, JBS-XXXX, JBS-XXXX-XXXX,
 * CADET-XXXX-XXX), legacy non-crypto lowercase fallbacks, and plaintext fields.
 */
export function matchesStudentCredentials(profiles, suppliedCode, identifier = "") {
  const rawCode = clean(suppliedCode);
  if (!rawCode) return false;
  const codeHashes = new Set(buildStudentCodeHashes(rawCode));
  const idHashes = new Set(buildStudentCodeHashes(identifier));

  for (const profile of profiles || []) {
    if (!profile || typeof profile !== "object") continue;

    if (matchesStoredPlainCode(profile, rawCode)) return true;

    // Older student/tutor imports used these fields instead of accessCode.
    if (
      STUDENT_PLAINTEXT_PASSWORD_FIELDS.some((field) => {
        const stored = clean(profile[field]);
        return !!stored && stored === rawCode;
      })
    ) {
      return true;
    }

    if (
      STUDENT_HASH_FIELDS.some((field) => {
        const storedHash = clean(profile[field]).toLowerCase();
        return !!storedHash && codeHashes.has(storedHash);
      })
    ) {
      return true;
    }

    // Preserve the historical swapped-input behavior without allowing a
    // username alone to authenticate: the identifier must itself match the
    // student's stored plaintext/hash code, and the second field must match
    // that same record's username.
    const identifierMatchesStoredCode =
      matchesStoredPlainCode(profile, identifier) ||
      STUDENT_HASH_FIELDS.some((field) => {
        const storedHash = clean(profile[field]).toLowerCase();
        return !!storedHash && idHashes.has(storedHash);
      });

    const submittedUsername = normalizeStudentUsername(rawCode);
    const submittedAlnum = alnumOnly(rawCode);
    const storedUsernames = STUDENT_USERNAME_FIELDS.map((field) =>
      normalizeStudentUsername(profile[field])
    ).filter(Boolean);
    const storedAlnumUsernames = STUDENT_USERNAME_FIELDS.map((field) =>
      alnumOnly(profile[field])
    ).filter(Boolean);

    if (
      identifierMatchesStoredCode &&
      submittedUsername &&
      (storedUsernames.includes(submittedUsername) ||
        (submittedAlnum.length >= 3 && storedAlnumUsernames.includes(submittedAlnum)))
    ) {
      return true;
    }
  }

  return false;
}

const SHA256_HEX = /^[a-f0-9]{64}$/;

/**
 * Builds a zero-PII studentAccessIndex payload keyed by SHA-256(accessCode)
 * for server-side Admin SDK writes (school/admin onboarding, credential issuance,
 * and portal login sync).
 */
export function buildServerStudentAccessIndexEntry(studentDocId, studentData) {
  const cleanDocId = clean(studentDocId);
  if (!cleanDocId || !studentData || typeof studentData !== "object") return null;

  const codeHashSet = new Set();
  for (const field of STUDENT_CODE_FIELDS) {
    const val = clean(studentData[field]);
    if (!val) continue;
    for (const variant of buildStudentCodeVariants(val).slice(0, 4)) {
      const h = sha256(variant).toLowerCase();
      if (SHA256_HEX.test(h)) codeHashSet.add(h);
    }
  }
  for (const field of ["accessCodeHash", "passcodeHash", "codeHash", "hashedAccessCode"]) {
    const h = clean(studentData[field]).toLowerCase();
    if (SHA256_HEX.test(h)) codeHashSet.add(h);
  }

  const codeHashes = [...codeHashSet];
  if (!codeHashes.length) return null;

  const rawUsername = clean(
    studentData.username || studentData.studentUsername || studentData.loginUsername || ""
  );
  const normUser = normalizeStudentUsername(rawUsername);
  const usernameHash = normUser ? sha256(normUser).toLowerCase() : "";

  const tokens = new Set();
  for (const raw of [
    rawUsername,
    cleanDocId,
    studentData.fullName || studentData.studentName || studentData.name || "",
    studentData.email || studentData.studentEmail || "",
    studentData.regNumber || studentData.registrationNumber || studentData.admissionNumber || "",
  ]) {
    const c = clean(raw);
    if (!c) continue;
    const nu = normalizeStudentUsername(c);
    const al = alnumOnly(c);
    const low = c.toLowerCase();
    if (nu) tokens.add(nu);
    if (al.length >= 3) tokens.add(al);
    if (low.includes("@")) {
      tokens.add(low);
      const lp = low.split("@")[0];
      if (lp) tokens.add(lp);
    }
  }
  const identifierHashes = [...tokens]
    .slice(0, 6)
    .map((t) => sha256(t).toLowerCase())
    .filter((h) => SHA256_HEX.test(h));
  if (usernameHash && !identifierHashes.includes(usernameHash)) {
    identifierHashes.unshift(usernameHash);
  }

  const rawAuthEmail = clean(studentData.authEmail || "").toLowerCase();
  const authEmail =
    rawAuthEmail &&
    (rawAuthEmail.endsWith(".local") ||
      rawAuthEmail.endsWith("@jaystarbliss-studios.firebaseapp.com"))
      ? rawAuthEmail
      : "";

  const schoolId = clean(
    studentData.schoolId || studentData.schoolDocId || studentData.school_id || ""
  ).slice(0, 128);
  const registrationType =
    studentData.isIndependent === true || (!schoolId && !studentData.parentId)
      ? "individual"
      : studentData.parentId
      ? "parent"
      : "school";
  const status = String(studentData.accountStatus || studentData.status || "ACTIVE").toUpperCase();
  const active =
    !["DISABLED", "SUSPENDED", "BANNED"].includes(status) &&
    studentData.portalAccessEnabled !== false;

  return {
    codeHashes,
    payload: {
      studentDocId: cleanDocId.slice(0, 140),
      usernameHash,
      identifierHashes: identifierHashes.slice(0, 6),
      authEmail: authEmail.slice(0, 180),
      schoolId,
      registrationType,
      active,
      updatedAt: new Date(),
    },
  };
}
