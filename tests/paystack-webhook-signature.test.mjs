import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  PAYSTACK_WEBHOOK_TOLERANCE_SECONDS,
  parsePaystackSignatureHeader,
  verifyPaystackWebhookSignature,
} from "../api/_lib/paystack-policy.ts";
import { createPaystackWebhookHandler } from "../netlify/functions/paystack-webhook.ts";

const WEBHOOK_SECRET = "whsec_live_jaystarbliss_dedicated_signing_secret_2026";
const ALT_WEBHOOK_SECRET = "whsec_live_incorrect_other_secret_9999";
const SECRET_KEY = "sk_live_jaystarbliss_api_secret_key_2026";
const NOW_SECONDS = 1770000000;
const NOW_DATE = new Date(NOW_SECONDS * 1000);

const SAMPLE_RAW_BODY =
  '{\n  "event": "charge.success",\n  "data": {\n    "id": 99001122,\n    "status": "success",\n    "reference": "JDH-20261207-WEBHOOKTEST0001",\n    "amount": 5000000,\n    "currency": "NGN",\n    "domain": "live"\n  }\n}';

function signV1(rawBody, timestamp, webhookSecret = WEBHOOK_SECRET, keyId = "key_live_primary") {
  const sig = createHmac("sha512", webhookSecret)
    .update(`${timestamp}.`, "utf8")
    .update(rawBody, "utf8")
    .digest("hex");
  return `t=${timestamp},v1=${keyId}:${sig}`;
}

function computeV1Digest(rawBody, timestamp, webhookSecret = WEBHOOK_SECRET) {
  return createHmac("sha512", webhookSecret)
    .update(`${timestamp}.`, "utf8")
    .update(rawBody, "utf8")
    .digest("hex");
}

function signLegacy(rawBody, secretKey = SECRET_KEY) {
  return createHmac("sha512", secretKey).update(rawBody, "utf8").digest("hex");
}

function createInMemoryWebhookDb() {
  const collections = new Map();

  function getColMap(name) {
    if (!collections.has(name)) collections.set(name, new Map());
    return collections.get(name);
  }

  return {
    collections,
    collection(name) {
      const col = getColMap(name);
      return {
        doc(id) {
          return {
            async get() {
              const data = col.get(id);
              return {
                exists: data !== undefined,
                data: () => (data ? { ...data } : undefined),
              };
            },
            async set(payload, options = {}) {
              const prev = options.merge ? col.get(id) || {} : {};
              const next = { ...prev };
              for (const [k, v] of Object.entries(payload)) {
                if (v && typeof v === "object" && v.constructor?.name === "NumericIncrementTransform") {
                  next[k] = Number(prev[k] || 0) + Number(v.operand ?? 1);
                } else if (v && typeof v === "object" && typeof v._operand === "number") {
                  next[k] = Number(prev[k] || 0) + v._operand;
                } else {
                  next[k] = v;
                }
              }
              col.set(id, next);
            },
          };
        },
        async add(payload) {
          const id = `auto_${col.size + 1}`;
          col.set(id, { ...payload });
          return { id };
        },
      };
    },
  };
}

// ============================================================================
// PARSER TESTS
// ============================================================================

test("Parser extracts timestamp (t), every v1 entry, and signing key IDs", () => {
  const sigA = "a".repeat(128);
  const sigB = "b".repeat(128);
  const parsed = parsePaystackSignatureHeader(
    `t=${NOW_SECONDS},v1=key_old:${sigA},v1=key_new:${sigB}`
  );
  assert.equal(parsed.validFormat, true);
  assert.equal(parsed.timestamp, NOW_SECONDS);
  assert.equal(parsed.timestampRaw, String(NOW_SECONDS));
  assert.equal(parsed.v1Signatures.length, 2);
  assert.deepEqual(parsed.v1Signatures[0], { keyId: "key_old", signature: sigA });
  assert.deepEqual(parsed.v1Signatures[1], { keyId: "key_new", signature: sigB });

  // Reject malformed headers
  assert.equal(parsePaystackSignatureHeader("").validFormat, false);
  assert.equal(parsePaystackSignatureHeader("v1=k1:" + sigA).validFormat, false);
  assert.equal(parsePaystackSignatureHeader(`t=${NOW_SECONDS}`).validFormat, false);
  assert.equal(parsePaystackSignatureHeader(`t=abc,v1=k1:${sigA}`).validFormat, false);
  assert.equal(parsePaystackSignatureHeader(`t=${NOW_SECONDS},v1=missingcolon`).validFormat, false);
  assert.equal(parsePaystackSignatureHeader(`t=${NOW_SECONDS},v1=:${sigA}`).validFormat, false);
});

// ============================================================================
// 1. VALID NEW PAYSTACK-SIGNATURE HEADER
// ============================================================================

test("1. Accepts a valid new Paystack-Signature header using full whsec_ secret and TIMESTAMP.RAW_BODY", () => {
  const header = signV1(SAMPLE_RAW_BODY, NOW_SECONDS, WEBHOOK_SECRET, "key_live_2026_a");
  const result = verifyPaystackWebhookSignature({
    rawBody: SAMPLE_RAW_BODY,
    headers: { "Paystack-Signature": header },
    webhookSecret: WEBHOOK_SECRET,
    secretKey: SECRET_KEY,
    now: NOW_DATE,
  });

  assert.equal(result.valid, true);
  assert.equal(result.headerUsed, "paystack-signature");
  assert.equal(result.method, "v1");
  assert.equal(result.keyId, "key_live_2026_a");
  assert.equal(result.timestamp, NOW_SECONDS);

  // Confirm that stripping whsec_ would NOT match (entire secret including whsec_ must be used)
  const strippedSecret = WEBHOOK_SECRET.replace(/^whsec_/, "");
  const headerSignedWithStripped = signV1(SAMPLE_RAW_BODY, NOW_SECONDS, strippedSecret, "key_stripped");
  const strippedCheck = verifyPaystackWebhookSignature({
    rawBody: SAMPLE_RAW_BODY,
    headers: { "Paystack-Signature": headerSignedWithStripped },
    webhookSecret: WEBHOOK_SECRET,
    secretKey: SECRET_KEY,
    now: NOW_DATE,
  });
  assert.equal(strippedCheck.valid, false);
});

// ============================================================================
// 2. INVALID SIGNATURE
// ============================================================================

test("2. Rejects an invalid Paystack-Signature digest or malformed header", () => {
  const forgedDigest = "f".repeat(128);
  const forged = verifyPaystackWebhookSignature({
    rawBody: SAMPLE_RAW_BODY,
    headers: { "Paystack-Signature": `t=${NOW_SECONDS},v1=key_live_1:${forgedDigest}` },
    webhookSecret: WEBHOOK_SECRET,
    secretKey: SECRET_KEY,
    now: NOW_DATE,
  });
  assert.equal(forged.valid, false);

  const nonHex = verifyPaystackWebhookSignature({
    rawBody: SAMPLE_RAW_BODY,
    headers: { "Paystack-Signature": `t=${NOW_SECONDS},v1=key_live_1:not-valid-hex` },
    webhookSecret: WEBHOOK_SECRET,
    secretKey: SECRET_KEY,
    now: NOW_DATE,
  });
  assert.equal(nonHex.valid, false);
});

// ============================================================================
// 3. EXPIRED TIMESTAMP
// ============================================================================

test("3. Rejects expired timestamps outside the 300-second tolerance and accepts boundary at 300s", () => {
  assert.equal(PAYSTACK_WEBHOOK_TOLERANCE_SECONDS, 300);

  // Boundary: exactly 300 seconds old is accepted
  const boundaryTs = NOW_SECONDS - 300;
  const boundaryCheck = verifyPaystackWebhookSignature({
    rawBody: SAMPLE_RAW_BODY,
    headers: { "Paystack-Signature": signV1(SAMPLE_RAW_BODY, boundaryTs) },
    webhookSecret: WEBHOOK_SECRET,
    secretKey: SECRET_KEY,
    now: NOW_DATE,
  });
  assert.equal(boundaryCheck.valid, true);

  // Expired: 301 seconds old is rejected
  const expiredTs = NOW_SECONDS - 301;
  const expiredCheck = verifyPaystackWebhookSignature({
    rawBody: SAMPLE_RAW_BODY,
    headers: { "Paystack-Signature": signV1(SAMPLE_RAW_BODY, expiredTs) },
    webhookSecret: WEBHOOK_SECRET,
    secretKey: SECRET_KEY,
    now: NOW_DATE,
  });
  assert.equal(expiredCheck.valid, false);
  assert.match(expiredCheck.reason || "", /expired|tolerance/i);
});

// ============================================================================
// 4. FUTURE TIMESTAMP OUTSIDE PERMITTED TOLERANCE
// ============================================================================

test("4. Rejects future timestamps beyond +300 seconds and accepts boundary at +300s", () => {
  const futureBoundaryTs = NOW_SECONDS + 300;
  const boundaryCheck = verifyPaystackWebhookSignature({
    rawBody: SAMPLE_RAW_BODY,
    headers: { "Paystack-Signature": signV1(SAMPLE_RAW_BODY, futureBoundaryTs) },
    webhookSecret: WEBHOOK_SECRET,
    secretKey: SECRET_KEY,
    now: NOW_DATE,
  });
  assert.equal(boundaryCheck.valid, true);

  const futureExpiredTs = NOW_SECONDS + 301;
  const futureCheck = verifyPaystackWebhookSignature({
    rawBody: SAMPLE_RAW_BODY,
    headers: { "Paystack-Signature": signV1(SAMPLE_RAW_BODY, futureExpiredTs) },
    webhookSecret: WEBHOOK_SECRET,
    secretKey: SECRET_KEY,
    now: NOW_DATE,
  });
  assert.equal(futureCheck.valid, false);
  assert.match(futureCheck.reason || "", /future|tolerance/i);
});

// ============================================================================
// 5. MULTIPLE v1 SIGNATURES
// ============================================================================

test("5. Supports multiple v1 signature entries (key rotation) and accepts matching signature", () => {
  const oldSig = computeV1Digest(SAMPLE_RAW_BODY, NOW_SECONDS, ALT_WEBHOOK_SECRET);
  const currentSig = computeV1Digest(SAMPLE_RAW_BODY, NOW_SECONDS, WEBHOOK_SECRET);

  // Valid signature is the second v1 entry
  const headerSecondValid = `t=${NOW_SECONDS},v1=key_rotated_old:${oldSig},v1=key_active_new:${currentSig}`;
  const resSecond = verifyPaystackWebhookSignature({
    rawBody: SAMPLE_RAW_BODY,
    headers: { "Paystack-Signature": headerSecondValid },
    webhookSecret: WEBHOOK_SECRET,
    secretKey: SECRET_KEY,
    now: NOW_DATE,
  });
  assert.equal(resSecond.valid, true);
  assert.equal(resSecond.headerUsed, "paystack-signature");
  assert.equal(resSecond.method, "v1");
  assert.equal(resSecond.keyId, "key_active_new");

  // Valid signature is the first v1 entry followed by an invalid/old one
  const headerFirstValid = `t=${NOW_SECONDS},v1=key_active_first:${currentSig},v1=key_other:${oldSig}`;
  const resFirst = verifyPaystackWebhookSignature({
    rawBody: SAMPLE_RAW_BODY,
    headers: { "Paystack-Signature": headerFirstValid },
    webhookSecret: WEBHOOK_SECRET,
    secretKey: SECRET_KEY,
    now: NOW_DATE,
  });
  assert.equal(resFirst.valid, true);
  assert.equal(resFirst.keyId, "key_active_first");

  // Multiple invalid v1 entries -> rejected
  const headerAllInvalid = `t=${NOW_SECONDS},v1=key_a:${oldSig},v1=key_b:${"0".repeat(128)}`;
  const resNone = verifyPaystackWebhookSignature({
    rawBody: SAMPLE_RAW_BODY,
    headers: { "Paystack-Signature": headerAllInvalid },
    webhookSecret: WEBHOOK_SECRET,
    secretKey: SECRET_KEY,
    now: NOW_DATE,
  });
  assert.equal(resNone.valid, false);
});

// ============================================================================
// 6. VALID LEGACY X-PAYSTACK-SIGNATURE
// ============================================================================

test("6. Accepts valid legacy X-Paystack-Signature verified strictly with PAYSTACK_SECRET_KEY", () => {
  const legacySig = signLegacy(SAMPLE_RAW_BODY, SECRET_KEY);
  const result = verifyPaystackWebhookSignature({
    rawBody: SAMPLE_RAW_BODY,
    headers: { "X-Paystack-Signature": legacySig },
    webhookSecret: WEBHOOK_SECRET,
    secretKey: SECRET_KEY,
    now: NOW_DATE,
  });

  assert.equal(result.valid, true);
  assert.equal(result.headerUsed, "x-paystack-signature");
  assert.equal(result.method, "legacy");
  assert.equal(result.fallbackFromPrimary, undefined);
});

// ============================================================================
// 7. BOTH HEADERS PRESENT WITH A VALID NEW SIGNATURE (VALID OR INVALID LEGACY)
// ============================================================================

test("7. Accepts valid Paystack-Signature (v1) whether legacy X-Paystack-Signature is valid or invalid", () => {
  const v1Header = signV1(SAMPLE_RAW_BODY, NOW_SECONDS, WEBHOOK_SECRET, "key_live_dual");
  const validLegacySig = signLegacy(SAMPLE_RAW_BODY, SECRET_KEY);

  // 7a. Valid new signature + valid legacy signature -> Accept via v1
  const bothValid = verifyPaystackWebhookSignature({
    rawBody: SAMPLE_RAW_BODY,
    headers: {
      "Paystack-Signature": v1Header,
      "X-Paystack-Signature": validLegacySig,
    },
    webhookSecret: WEBHOOK_SECRET,
    secretKey: SECRET_KEY,
    now: NOW_DATE,
  });

  assert.equal(bothValid.valid, true);
  assert.equal(bothValid.headerUsed, "paystack-signature");
  assert.equal(bothValid.method, "v1");
  assert.equal(bothValid.keyId, "key_live_dual");

  // 7b. Valid new signature + invalid legacy signature -> Accept via v1
  const validNewInvalidLegacy = verifyPaystackWebhookSignature({
    rawBody: SAMPLE_RAW_BODY,
    headers: {
      "Paystack-Signature": v1Header,
      "X-Paystack-Signature": "0".repeat(128),
    },
    webhookSecret: WEBHOOK_SECRET,
    secretKey: SECRET_KEY,
    now: NOW_DATE,
  });

  assert.equal(validNewInvalidLegacy.valid, true);
  assert.equal(validNewInvalidLegacy.headerUsed, "paystack-signature");
  assert.equal(validNewInvalidLegacy.method, "v1");
  assert.equal(validNewInvalidLegacy.keyId, "key_live_dual");
});

// ============================================================================
// 8. STRICT NO-FALLBACK RULE: INVALID NEW SIGNATURE + VALID LEGACY MUST REJECT (HTTP 401)
// ============================================================================

test("8. NEVER falls back to valid legacy X-Paystack-Signature when Paystack-Signature is present but fails (HTTP 401)", async () => {
  const validLegacySig = signLegacy(SAMPLE_RAW_BODY, SECRET_KEY);
  const wrongSecretV1 = signV1(SAMPLE_RAW_BODY, NOW_SECONDS, ALT_WEBHOOK_SECRET, "key_wrong");
  const expiredV1 = signV1(SAMPLE_RAW_BODY, NOW_SECONDS - 301, WEBHOOK_SECRET, "key_expired");
  const futureV1 = signV1(SAMPLE_RAW_BODY, NOW_SECONDS + 301, WEBHOOK_SECRET, "key_future");
  const multipleUnmatchedV1 = `t=${NOW_SECONDS},v1=key_a:${computeV1Digest(SAMPLE_RAW_BODY, NOW_SECONDS, ALT_WEBHOOK_SECRET)},v1=key_b:${"0".repeat(128)}`;

  const rejectionCases = [
    {
      label: "Invalid new signature + valid legacy signature",
      headers: {
        "Paystack-Signature": wrongSecretV1,
        "X-Paystack-Signature": validLegacySig,
      },
      webhookSecret: WEBHOOK_SECRET,
    },
    {
      label: "Expired new timestamp (>300s old) + valid legacy signature",
      headers: {
        "Paystack-Signature": expiredV1,
        "X-Paystack-Signature": validLegacySig,
      },
      webhookSecret: WEBHOOK_SECRET,
    },
    {
      label: "Future new timestamp (>300s ahead) + valid legacy signature",
      headers: {
        "Paystack-Signature": futureV1,
        "X-Paystack-Signature": validLegacySig,
      },
      webhookSecret: WEBHOOK_SECRET,
    },
    {
      label: "Malformed new signature + valid legacy signature",
      headers: {
        "Paystack-Signature": "malformed-header-without-timestamp",
        "X-Paystack-Signature": validLegacySig,
      },
      webhookSecret: WEBHOOK_SECRET,
    },
    {
      label: "Empty new signature header + valid legacy signature",
      headers: {
        "Paystack-Signature": "",
        "X-Paystack-Signature": validLegacySig,
      },
      webhookSecret: WEBHOOK_SECRET,
    },
    {
      label: "Multiple v1 signatures without match + valid legacy signature",
      headers: {
        "Paystack-Signature": multipleUnmatchedV1,
        "X-Paystack-Signature": validLegacySig,
      },
      webhookSecret: WEBHOOK_SECRET,
    },
    {
      label: "Valid new signature header present but PAYSTACK_WEBHOOK_SECRET missing + valid legacy signature",
      headers: {
        "Paystack-Signature": signV1(SAMPLE_RAW_BODY, NOW_SECONDS, WEBHOOK_SECRET, "key_missing_env"),
        "X-Paystack-Signature": validLegacySig,
      },
      webhookSecret: "",
    },
  ];

  for (const tc of rejectionCases) {
    // Direct policy verification check
    const policyRes = verifyPaystackWebhookSignature({
      rawBody: SAMPLE_RAW_BODY,
      headers: tc.headers,
      webhookSecret: tc.webhookSecret,
      secretKey: SECRET_KEY,
      now: NOW_DATE,
    });
    assert.equal(policyRes.valid, false, `Expected policy rejection for: ${tc.label}`);
    assert.equal(policyRes.headerUsed, "paystack-signature", `Expected paystack-signature decision for: ${tc.label}`);
    assert.equal(policyRes.method, "none", `Expected method=none for: ${tc.label}`);

    // End-to-end Netlify handler check: must reject with HTTP 401 before JSON parse, Firestore access, or reconciliation
    const mockDb = createInMemoryWebhookDb();
    let reconcileCalls = 0;
    const handler = createPaystackWebhookHandler({
      db: mockDb,
      reconcileSuccessfulCharge: async () => {
        reconcileCalls += 1;
        return { created: true, paymentId: "unexpected" };
      },
      getEnv: (key) => (key === "PAYSTACK_WEBHOOK_SECRET" ? tc.webhookSecret : SECRET_KEY),
      now: () => NOW_DATE,
    });

    const httpRes = await handler(
      {
        httpMethod: "POST",
        headers: tc.headers,
        body: SAMPLE_RAW_BODY,
        isBase64Encoded: false,
      },
      {}
    );

    assert.equal(httpRes.statusCode, 401, `Expected HTTP 401 for: ${tc.label}`);
    assert.equal(httpRes.body, "Invalid signature", `Expected generic 401 body for: ${tc.label}`);
    assert.equal(reconcileCalls, 0, `Reconciliation must never run for: ${tc.label}`);
    assert.equal(mockDb.collections.size, 0, `No Firestore reads/writes may run on 401 for: ${tc.label}`);
  }
});

// ============================================================================
// 9. MISSING SIGNATURE HEADERS
// ============================================================================

test("9. Rejects requests with both signature headers absent (HTTP 401)", async () => {
  const result = verifyPaystackWebhookSignature({
    rawBody: SAMPLE_RAW_BODY,
    headers: { "content-type": "application/json" },
    webhookSecret: WEBHOOK_SECRET,
    secretKey: SECRET_KEY,
    now: NOW_DATE,
  });

  assert.equal(result.valid, false);
  assert.equal(result.headerUsed, "none");
  assert.equal(result.method, "none");

  const mockDb = createInMemoryWebhookDb();
  let reconcileCalls = 0;
  const handler = createPaystackWebhookHandler({
    db: mockDb,
    reconcileSuccessfulCharge: async () => {
      reconcileCalls += 1;
      return { created: true, paymentId: "unexpected" };
    },
    getEnv: (key) => (key === "PAYSTACK_WEBHOOK_SECRET" ? WEBHOOK_SECRET : SECRET_KEY),
    now: () => NOW_DATE,
  });

  const httpRes = await handler(
    {
      httpMethod: "POST",
      headers: { "content-type": "application/json" },
      body: SAMPLE_RAW_BODY,
      isBase64Encoded: false,
    },
    {}
  );
  assert.equal(httpRes.statusCode, 401);
  assert.equal(httpRes.body, "Invalid signature");
  assert.equal(reconcileCalls, 0);
  assert.equal(mockDb.collections.size, 0);
});

// ============================================================================
// 10. INCORRECT WEBHOOK SIGNING SECRET & CREDENTIAL SEPARATION
// ============================================================================

test("10. Rejects incorrect webhook signing secret and enforces strict separation between PAYSTACK_WEBHOOK_SECRET (whsec_) and PAYSTACK_SECRET_KEY (sk_live_)", () => {
  const validV1Header = signV1(SAMPLE_RAW_BODY, NOW_SECONDS, WEBHOOK_SECRET);

  // Incorrect whsec_ secret
  const wrongSecret = verifyPaystackWebhookSignature({
    rawBody: SAMPLE_RAW_BODY,
    headers: { "Paystack-Signature": validV1Header },
    webhookSecret: ALT_WEBHOOK_SECRET,
    secretKey: SECRET_KEY,
    now: NOW_DATE,
  });
  assert.equal(wrongSecret.valid, false);

  // Confusing PAYSTACK_SECRET_KEY as PAYSTACK_WEBHOOK_SECRET must NOT verify Paystack-Signature
  const v1SignedWithApiKey = signV1(SAMPLE_RAW_BODY, NOW_SECONDS, SECRET_KEY);
  const confusedV1 = verifyPaystackWebhookSignature({
    rawBody: SAMPLE_RAW_BODY,
    headers: { "Paystack-Signature": v1SignedWithApiKey },
    webhookSecret: SECRET_KEY,
    secretKey: SECRET_KEY,
    now: NOW_DATE,
  });
  assert.equal(confusedV1.valid, false);

  // Confusing PAYSTACK_WEBHOOK_SECRET as PAYSTACK_SECRET_KEY must NOT verify legacy X-Paystack-Signature
  const legacySignedWithWhsec = signLegacy(SAMPLE_RAW_BODY, WEBHOOK_SECRET);
  const confusedLegacy = verifyPaystackWebhookSignature({
    rawBody: SAMPLE_RAW_BODY,
    headers: { "X-Paystack-Signature": legacySignedWithWhsec },
    webhookSecret: WEBHOOK_SECRET,
    secretKey: WEBHOOK_SECRET,
    now: NOW_DATE,
  });
  assert.equal(confusedLegacy.valid, false);
});

// ============================================================================
// 11. ALTERED REQUEST BODY
// ============================================================================

test("11. Rejects altered request body (even minor amount or whitespace change) for both new and legacy signatures", () => {
  const v1Header = signV1(SAMPLE_RAW_BODY, NOW_SECONDS, WEBHOOK_SECRET);
  const legacySig = signLegacy(SAMPLE_RAW_BODY, SECRET_KEY);

  // Amount altered
  const alteredAmountBody = SAMPLE_RAW_BODY.replace("5000000", "5000001");
  assert.equal(
    verifyPaystackWebhookSignature({
      rawBody: alteredAmountBody,
      headers: { "Paystack-Signature": v1Header },
      webhookSecret: WEBHOOK_SECRET,
      secretKey: SECRET_KEY,
      now: NOW_DATE,
    }).valid,
    false
  );
  assert.equal(
    verifyPaystackWebhookSignature({
      rawBody: alteredAmountBody,
      headers: { "X-Paystack-Signature": legacySig },
      webhookSecret: WEBHOOK_SECRET,
      secretKey: SECRET_KEY,
      now: NOW_DATE,
    }).valid,
    false
  );

  // Reparsed / minified JSON alters raw bytes and MUST be rejected
  const minifiedBody = JSON.stringify(JSON.parse(SAMPLE_RAW_BODY));
  assert.notEqual(minifiedBody, SAMPLE_RAW_BODY);
  assert.equal(
    verifyPaystackWebhookSignature({
      rawBody: minifiedBody,
      headers: { "Paystack-Signature": v1Header },
      webhookSecret: WEBHOOK_SECRET,
      secretKey: SECRET_KEY,
      now: NOW_DATE,
    }).valid,
    false
  );
});

// ============================================================================
// 12. DUPLICATE EVENT DELIVERY, LEGACY CHARGE RECONCILIATION & E2E PROTECTION
// ============================================================================

test("12. End-to-end handler: verifies raw body (including base64), supports legacy charge.success when Paystack-Signature is absent, rejects unauthenticated events without side effects, and blocks duplicate delivery", async () => {
  const mockDb = createInMemoryWebhookDb();
  let reconcileCalls = 0;

  const webhookHandler = createPaystackWebhookHandler({
    db: mockDb,
    reconcileSuccessfulCharge: async (data) => {
      reconcileCalls += 1;
      return { created: true, paymentId: data.reference };
    },
    getEnv: (key) => (key === "PAYSTACK_WEBHOOK_SECRET" ? WEBHOOK_SECRET : SECRET_KEY),
    now: () => NOW_DATE,
  });

  // 12a. Unauthenticated request (even with malformed JSON) returns 401 before JSON parse and never reconciles
  const unauthRes = await webhookHandler(
    {
      httpMethod: "POST",
      headers: { "Paystack-Signature": `t=${NOW_SECONDS},v1=k1:${"0".repeat(128)}` },
      body: "{not-valid-json",
      isBase64Encoded: false,
    },
    {}
  );
  assert.equal(unauthRes.statusCode, 401);
  assert.equal(unauthRes.body, "Invalid signature");
  assert.equal(unauthRes.body.includes(WEBHOOK_SECRET), false);
  assert.equal(unauthRes.body.includes(SECRET_KEY), false);
  assert.equal(reconcileCalls, 0);
  assert.equal(mockDb.collections.size, 0);

  // 12b. First valid delivery via new Paystack-Signature (base64-encoded raw body) reconciles once
  const validHeader = signV1(SAMPLE_RAW_BODY, NOW_SECONDS, WEBHOOK_SECRET, "key_live_e2e");
  const base64Body = Buffer.from(SAMPLE_RAW_BODY, "utf8").toString("base64");

  const firstRes = await webhookHandler(
    {
      httpMethod: "POST",
      headers: { "Paystack-Signature": validHeader },
      body: base64Body,
      isBase64Encoded: true,
    },
    {}
  );
  assert.equal(firstRes.statusCode, 200);
  assert.equal(firstRes.body, "Charge reconciled");
  assert.equal(reconcileCalls, 1);

  const ledgerMap = mockDb.collections.get("paystackWebhookEvents");
  const eventRecord = ledgerMap.get("charge.success__JDH-20261207-WEBHOOKTEST0001");
  assert.ok(eventRecord);
  assert.equal(eventRecord.status, "PROCESSED");
  assert.equal(eventRecord.signatureHeaderUsed, "paystack-signature");
  assert.equal(eventRecord.signatureMethod, "v1");
  assert.equal(eventRecord.signatureKeyId, "key_live_e2e");
  assert.equal(eventRecord.signatureTimestamp, NOW_SECONDS);

  // 12c. Duplicate delivery of the exact same signed event returns 200 without re-running reconciliation
  const duplicateRes = await webhookHandler(
    {
      httpMethod: "POST",
      headers: { "Paystack-Signature": validHeader },
      body: SAMPLE_RAW_BODY,
      isBase64Encoded: false,
    },
    {}
  );
  assert.equal(duplicateRes.statusCode, 200);
  assert.equal(duplicateRes.body, "Event already processed");
  assert.equal(reconcileCalls, 1);

  const updatedEventRecord = ledgerMap.get("charge.success__JDH-20261207-WEBHOOKTEST0001");
  assert.equal(updatedEventRecord.duplicateDeliveryCount, 1);

  // 12d. Valid legacy X-Paystack-Signature charge.success still reconciles when Paystack-Signature is genuinely absent
  const legacyRawBody = SAMPLE_RAW_BODY.replace(
    "JDH-20261207-WEBHOOKTEST0001",
    "JDH-20261207-LEGACYTEST0002"
  );
  const legacySig = signLegacy(legacyRawBody, SECRET_KEY);

  const legacyRes = await webhookHandler(
    {
      httpMethod: "POST",
      headers: { "X-Paystack-Signature": legacySig },
      body: legacyRawBody,
      isBase64Encoded: false,
    },
    {}
  );
  assert.equal(legacyRes.statusCode, 200);
  assert.equal(legacyRes.body, "Charge reconciled");
  assert.equal(reconcileCalls, 2);

  const legacyEventRecord = ledgerMap.get("charge.success__JDH-20261207-LEGACYTEST0002");
  assert.ok(legacyEventRecord);
  assert.equal(legacyEventRecord.status, "PROCESSED");
  assert.equal(legacyEventRecord.signatureHeaderUsed, "x-paystack-signature");
  assert.equal(legacyEventRecord.signatureMethod, "legacy");
});
