import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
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
} from "../api/_lib/student-login-compat.mjs";

const sha256 = (value) => createHash("sha256").update(value).digest("hex");

test("normalizes usernames consistently with old and new login paths", () => {
  assert.equal(normalizeStudentUsername("  @Jane Doe  "), "janedoe");
  assert.equal(normalizeStudentUsername("JANE"), "jane");
  assert.equal(sanitizeLoginInput("\u200BJBS\u20131234\u20145678\u00A0"), "JBS-1234-5678");
});

test("accepts the uppercase-normalized hash used by new school onboarding", () => {
  const profile = { username: "newstudent", accessCodeHash: hashStudentAccessCode("abc-123-XYZ") };
  assert.equal(matchesStudentCredentials([profile], "abc-123-XYZ", "newstudent"), true);
  assert.equal(matchesStudentCredentials([profile], "ABC-123-XYZ", "newstudent"), true);
});

test("accepts a legacy hash made from the exact submitted code", () => {
  const profile = { username: "legacy", accessCodeHash: sha256("MiXeD-Code") };
  assert.equal(matchesStudentCredentials([profile], "MiXeD-Code", "legacy"), true);
});

test("accepts historical passwordHash and customPasswordHash formats", () => {
  assert.equal(matchesStudentCredentials([{ username: "one", passwordHash: sha256("Secret") }], "Secret", "one"), true);
  assert.equal(matchesStudentCredentials([{ username: "two", customPasswordHash: sha256("SECRET") }], "secret", "two"), true);
});

test("accepts old plaintext accessCode, passcode, and code fields case-insensitively", () => {
  assert.equal(matchesStudentCredentials([{ username: "one", accessCode: "Abc-123" }], "abc-123", "one"), true);
  assert.equal(matchesStudentCredentials([{ username: "two", passcode: "Abc-123" }], "ABC-123", "two"), true);
  assert.equal(matchesStudentCredentials([{ username: "three", code: "Abc-123" }], "abc-123", "three"), true);
});

test("accepts old customPassword only when its case-sensitive value matches", () => {
  const profile = { username: "student", customPassword: "CaseSensitive" };
  assert.equal(matchesStudentCredentials([profile], "CaseSensitive", "student"), true);
  assert.equal(matchesStudentCredentials([profile], "casesensitive", "student"), false);
});

test("checks linked user profile credentials as well as the student record", () => {
  const student = { username: "linked-student", fullName: "Linked Student" };
  const user = { role: "student", accessCodeHash: hashStudentAccessCode("JBS-1234") };
  assert.equal(matchesStudentCredentials([student, user], "JBS-1234", "linked-student"), true);
});

test("preserves legacy swapped-input login only when both code and username match", () => {
  const profile = { username: "@Old Student", accessCode: "OLD-CODE" };
  assert.equal(matchesStudentCredentials([profile], "old student", "old-code"), true);
  assert.equal(matchesStudentCredentials([profile], "someone-else", "old-code"), false);
});

test("rejects a wrong code and never authenticates on username alone", () => {
  const profile = { username: "student", accessCodeHash: hashStudentAccessCode("right-code") };
  assert.equal(matchesStudentCredentials([profile], "wrong-code", "student"), false);
  assert.equal(matchesStudentCredentials([{ username: "student" }], "student", "student"), false);
});

test("accepts access codes entered with or without hyphens, spaces, or Unicode dashes across JBS and CADET formats", () => {
  const hashedSingle = { username: "jaystarbliss", accessCodeHash: hashStudentAccessCode("JBS-4829") };
  assert.equal(matchesStudentCredentials([hashedSingle], "JBS4829", "jaystarbliss"), true);
  assert.equal(matchesStudentCredentials([hashedSingle], "jbs 4829", "JAYSTARBLISS"), true);

  // JBS-XXXX-XXXX format issued by src/lib/billing.ts
  const hashedDoubleJbs = { username: "ada01", accessCodeHash: hashStudentAccessCode("JBS-AB12-CD34") };
  assert.equal(matchesStudentCredentials([hashedDoubleJbs], "JBSAB12CD34", "ada01"), true);
  assert.equal(matchesStudentCredentials([hashedDoubleJbs], "jbs ab12 cd34", "ada01"), true);
  assert.equal(matchesStudentCredentials([hashedDoubleJbs], "JBS\u2013AB12\u2013CD34", "ada01"), true);

  // CADET-XXXX-XXX format issued by AdminStudents.tsx
  const hashedCadet = { username: "tunde99", accessCodeHash: hashStudentAccessCode("CADET-X4K9-721") };
  assert.equal(matchesStudentCredentials([hashedCadet], "CADETX4K9721", "tunde99"), true);
  assert.equal(matchesStudentCredentials([hashedCadet], "cadet x4k9 721", "tunde99"), true);
  assert.equal(matchesStudentCredentials([hashedCadet], "CADET\u2014X4K9\u2014721", "tunde99"), true);

  // Legacy non-crypto lowercase fallback hash stored when crypto.subtle was unavailable
  const legacyFallbackHash = { username: "legacy01", accessCodeHash: "cadet-x4k9-721" };
  assert.equal(matchesStudentCredentials([legacyFallbackHash], "CADET-X4K9-721", "legacy01"), true);
  assert.equal(matchesStudentCredentials([legacyFallbackHash], "cadetx4k9721", "legacy01"), true);

  const plainProfile = { username: "JAYSTARBLISS", accessCode: "JBS-4829" };
  assert.equal(matchesStudentCredentials([plainProfile], "jbs4829", "jaystarbliss"), true);

  assert.ok(buildStudentCodeVariants("jbsab12cd34").includes("JBS-AB12-CD34"));
  assert.ok(buildStudentCodeVariants("cadetx4k9721").includes("CADET-X4K9-721"));
  assert.ok(buildStudentCodeHashes("jbsab12cd34").includes(hashStudentAccessCode("JBS-AB12-CD34")));
});

test("matchesStudentIdentifier validates student username, name, email, docId, or code while rejecting unrelated users", () => {
  const profile = {
    username: "chidi_okafor",
    fullName: "Chidi Emmanuel Okafor",
    email: "chidi.okafor@school.edu.ng",
    accessCode: "JBS-AB12-CD34",
  };

  assert.equal(matchesStudentIdentifier([profile], "chidi_okafor", "doc_123"), true);
  assert.equal(matchesStudentIdentifier([profile], "chidiokafor", "doc_123"), true);
  assert.equal(matchesStudentIdentifier([profile], "@Chidi.Okafor", "doc_123"), true);
  assert.equal(matchesStudentIdentifier([profile], "Chidi Okafor", "doc_123"), true);
  assert.equal(matchesStudentIdentifier([profile], "chidi", "doc_123"), true);
  assert.equal(matchesStudentIdentifier([profile], "chidi.okafor@school.edu.ng", "doc_123"), true);
  assert.equal(matchesStudentIdentifier([profile], "doc_123", "doc_123"), true);
  assert.equal(matchesStudentIdentifier([profile], "JBS-AB12-CD34", "doc_123"), true);

  // Unrelated username must be rejected
  assert.equal(matchesStudentIdentifier([profile], "someone_else", "doc_123"), false);
  assert.equal(matchesStudentIdentifier([profile], "ab", "doc_123"), false);
});

test("hasIssuedAccessCode distinguishes access-code students from password-only individual accounts", () => {
  assert.equal(hasIssuedAccessCode([{ authMethod: "email_password", onboardingManaged: true }]), false);
  assert.equal(hasIssuedAccessCode([{ authMethod: "email_password", accessCode: "JBS-1234-5678" }]), true);
  assert.equal(hasIssuedAccessCode([{ accessCodeHash: hashStudentAccessCode("JBS-1234") }]), true);
});

test("portal-access-login and unifiedAuthService preserve indexed code lookup, sibling merge, and accurate error reporting", () => {
  const rootDir = process.cwd();
  const fnSrc = fs.readFileSync(path.join(rootDir, "netlify/functions/portal-access-login.ts"), "utf8");
  const authSvcSrc = fs.readFileSync(path.join(rootDir, "src/lib/unifiedAuthService.ts"), "utf8");

  // Server function queries by access code + hashes, cross-enriches sibling collections, and returns 503 on DB outages
  assert.match(fnSrc, /buildStudentCodeVariants\(code\)/);
  assert.match(fnSrc, /buildStudentCodeHashes\(code\)/);
  assert.match(fnSrc, /matchesStudentIdentifier\(/);
  assert.match(fnSrc, /siblingCollection/);
  assert.match(fnSrc, /successfulDbLookups === 0/);
  assert.match(fnSrc, /DIRECTORY_UNAVAILABLE/);
  assert.match(fnSrc, /!hasIssuedAccessCode\(allRelatedProfiles\)/);
  assert.match(fnSrc, /studentOwnershipGuard/);

  // Client surfaces fatal 403/disabled/email-password-required server errors cleanly and checks zero-PII access index
  assert.match(authSvcSrc, /sanitizeStudentInput/);
  assert.match(authSvcSrc, /lookupStudentAccessIndex/);
  assert.match(authSvcSrc, /ACCESS_INDEX_SYNC_REQUIRED/);
  assert.match(authSvcSrc, /fatalError/);
});

test("buildServerStudentAccessIndexEntry emits zero-PII SHA-256 hash-keyed entries and blocks personal emails", () => {
  const entry = buildServerStudentAccessIndexEntry("sch_ada_123", {
    fullName: "Adaeze Okafor",
    username: "@Ada_Okafor",
    email: "ada.personal@gmail.com",
    authEmail: "ada.personal@gmail.com",
    phone: "+2348012345678",
    accessCode: "JBS-AB12-CD34",
    schoolId: "school_lagos_01",
    accountStatus: "ACTIVE",
    portalAccessEnabled: true,
  });

  assert.ok(entry);
  assert.ok(entry.codeHashes.includes(hashStudentAccessCode("JBS-AB12-CD34")));
  assert.ok(entry.codeHashes.includes(sha256("JBSAB12CD34")));
  assert.equal(entry.payload.studentDocId, "sch_ada_123");
  assert.equal(entry.payload.usernameHash, sha256("ada_okafor"));
  assert.ok(entry.payload.identifierHashes.includes(sha256("ada_okafor")));
  assert.ok(entry.payload.identifierHashes.length <= 6);
  // Personal email must NEVER leak into zero-PII index
  assert.equal(entry.payload.authEmail, "");
  assert.equal(entry.payload.active, true);
  assert.equal(entry.payload.registrationType, "school");

  const serialized = JSON.stringify(entry.payload);
  assert.doesNotMatch(serialized, /Adaeze/i);
  assert.doesNotMatch(serialized, /ada\.personal@gmail\.com/i);
  assert.doesNotMatch(serialized, /JBS-AB12-CD34/i);
  assert.doesNotMatch(serialized, /\+2348012345678/);

  // Synthetic auth email IS allowed; disabled status sets active = false
  const disabledEntry = buildServerStudentAccessIndexEntry("std_456", {
    username: "cadet02",
    accessCode: "CADET-X4K9-721",
    authEmail: "student-xyz@jbs-portal.local",
    accountStatus: "DISABLED",
  });
  assert.ok(disabledEntry);
  assert.equal(disabledEntry.payload.authEmail, "student-xyz@jbs-portal.local");
  assert.equal(disabledEntry.payload.active, false);
});

test("firestore.rules strictly isolates studentAccessIndex with single-doc SHA-256 get and allow list: if false", () => {
  const rootDir = process.cwd();
  const rules = fs.readFileSync(path.join(rootDir, "firestore.rules"), "utf8");
  const idxStart = rules.indexOf("match /studentAccessIndex/{codeHash}");
  assert.ok(idxStart > 0);
  const idxBlock = rules.slice(idxStart, idxStart + 520);
  assert.match(idxBlock, /allow\s+get:\s*if\s+isValidSha256Hash\(codeHash\);/);
  assert.match(idxBlock, /allow\s+list:\s*if\s+false;/);
  assert.match(idxBlock, /isValidStudentAccessIndexEntry\(request\.resource\.data\)/);
  assert.match(idxBlock, /isParentOfStudent\(request\.resource\.data\.get\('studentDocId',\s*''\)\)/);
});

test("maclawrenceomoile_qjmf4 + JBS-L5KG-HEBN style credentials index and match cleanly across client/server helpers", () => {
  const entry = buildServerStudentAccessIndexEntry("stu_mac_01", {
    fullName: "Maclawrence Omoile",
    username: "maclawrenceomoile_qjmf4",
    accessCode: "JBS-L5KG-HEBN",
    schoolId: "school_01",
    accountStatus: "ACTIVE",
    portalAccessEnabled: true,
  });

  assert.ok(entry);
  assert.ok(entry.codeHashes.includes(hashStudentAccessCode("JBS-L5KG-HEBN")));
  assert.ok(entry.codeHashes.includes(sha256("JBSL5KGHEBN")));
  assert.equal(entry.payload.usernameHash, sha256("maclawrenceomoile_qjmf4"));
  assert.ok(entry.payload.identifierHashes.includes(sha256("maclawrenceomoile_qjmf4")));
  assert.equal(
    matchesStudentCredentials([{ username: "maclawrenceomoile_qjmf4", accessCode: "JBS-L5KG-HEBN" }], "JBS-L5KG-HEBN", "maclawrenceomoile_qjmf4"),
    true
  );
  assert.equal(
    matchesStudentIdentifier([{ username: "maclawrenceomoile_qjmf4", fullName: "Maclawrence Omoile" }], "maclawrenceomoile_qjmf4", "stu_mac_01"),
    true
  );
});

test("billing fallback, credential center, admin students, roster, and access index prevent directory-sync deadlocks", () => {
  const rootDir = process.cwd();
  const billingSrc = fs.readFileSync(path.join(rootDir, "src/lib/billing.ts"), "utf8");
  const credCenterSrc = fs.readFileSync(path.join(rootDir, "src/pages/portal/StudentCredentialCenter.tsx"), "utf8");
  const adminStudentsSrc = fs.readFileSync(path.join(rootDir, "src/pages/admin/AdminStudents.tsx"), "utf8");
  const schoolRosterSrc = fs.readFileSync(path.join(rootDir, "src/pages/portal/SchoolRoster.tsx"), "utf8");
  const indexLibSrc = fs.readFileSync(path.join(rootDir, "src/lib/studentAccessIndex.ts"), "utf8");
  const authSvcSrc = fs.readFileSync(path.join(rootDir, "src/lib/unifiedAuthService.ts"), "utf8");
  const portalLoginFn = fs.readFileSync(path.join(rootDir, "netlify/functions/portal-access-login.ts"), "utf8");

  // billing.ts student-credential-issue browser fallback MUST sync studentAccessIndex and mirror to standby
  assert.match(billingSrc, /syncStudentAccessIndexEntryDetailed\(/);
  assert.match(billingSrc, /invalidateStudentAccessIndexHashes\(/);
  assert.match(billingSrc, /getStandbyFirestore\(/);

  // AdminStudents, StudentCredentialCenter, and SchoolRoster MUST wire batch studentAccessIndex sync
  assert.match(credCenterSrc, /syncStudentsBatchToAccessIndexDetailed\(/);
  assert.match(adminStudentsSrc, /syncStudentsBatchToAccessIndexDetailed\(/);
  assert.match(schoolRosterSrc, /syncStudentsBatchToAccessIndexDetailed\(/);

  // studentAccessIndex.ts must NOT write forbidden revokedAt field, must filter placeholders, and must propagate permission/quota errors
  assert.doesNotMatch(indexLibSrc, /revokedAt:/);
  assert.match(indexLibSrc, /PLACEHOLDER_ACCESS_CODES/);
  assert.match(indexLibSrc, /if \(firstQuotaError\) throw firstQuotaError;/);
  assert.match(indexLibSrc, /if \(firstPermissionError\) throw firstPermissionError;/);

  // unifiedAuthService must distinguish undeployed rules vs unindexed codes and bootstrap users/{uid} on standby matches
  assert.match(authSvcSrc, /ACCESS_INDEX_RULES_REQUIRED/);
  assert.match(authSvcSrc, /if \(indexMatchDb !== db\)/);

  // portal-access-login must support O(1) indexOnly standby lookup without full scans
  assert.match(portalLoginFn, /indexOnly:\s*!shouldAttemptStandbyFailover/);
});
