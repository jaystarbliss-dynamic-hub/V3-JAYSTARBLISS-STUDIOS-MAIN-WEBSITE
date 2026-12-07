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
// 7. BOTH HEADERS PRESENT WITH A VALID NEW SIGNATURE
// ============================================================================

test("7. Uses Paystack-Signature (v1) when both headers are present and new signature is valid", () => {
  const v1Header = signV1(SAMPLE_RAW_BODY, NOW_SECONDS, WEBHOOK_SECRET, "key_live_dual");
  const legacySig = signLegacy(SAMPLE_RAW_BODY, SECRET_KEY);

  const result = verifyPaystackWebhookSignature({
    rawBody: SAMPLE_RAW_BODY,
    headers: {
      "Paystack-Signature": v1Header,
      "X-Paystack-Signature": legacySig,
    },
    webhookSecret: WEBHOOK_SECRET,
    secretKey: SECRET_KEY,
    now: NOW_DATE,
  });

  assert.equal(result.valid, true);
  assert.equal(result.headerUsed, "paystack-signature");
  assert.equal(result.method, "v1");
  assert.equal(result.keyId, "key_live_dual");
});

// ============================================================================
// 8. NEW SIGNATURE INVALID BUT VALID LEGACY SIGNATURE PRESENT
// ============================================================================

test("8. Falls back to valid legacy X-Paystack-Signature when both headers are present and Paystack-Signature fails", () => {
  const legacySig = signLegacy(SAMPLE_RAW_BODY, SECRET_KEY);

  // Case 8a: New signature signed with wrong secret (e.g. during secret rotation/migration)
  const wrongSecretV1 = signV1(SAMPLE_RAW_BODY, NOW_SECONDS, ALT_WEBHOOK_SECRET, "key_unrotated");
  const fallbackWrongSecret = verifyPaystackWebhookSignature({
    rawBody: SAMPLE_RAW_BODY,
    headers: {
      "Paystack-Signature": wrongSecretV1,
      "X-Paystack-Signature": legacySig,
    },
    webhookSecret: WEBHOOK_SECRET,
    secretKey: SECRET_KEY,
    now: NOW_DATE,
  });
  assert.equal(fallbackWrongSecret.valid, true);
  assert.equal(fallbackWrongSecret.headerUsed, "x-paystack-signature");
  assert.equal(fallbackWrongSecret.method, "legacy");
  assert.equal(fallbackWrongSecret.fallbackFromPrimary, true);

  // Case 8b: PAYSTACK_WEBHOOK_SECRET not yet configured, but PAYSTACK_SECRET_KEY is configured
  const fallbackUnconfiguredWebhookSecret = verifyPaystackWebhookSignature({
    rawBody: SAMPLE_RAW_BODY,
    headers: {
      "Paystack-Signature": signV1(SAMPLE_RAW_BODY, NOW_SECONDS, WEBHOOK_SECRET),
      "X-Paystack-Signature": legacySig,
    },
    webhookSecret: "",
    secretKey: SECRET_KEY,
    now: NOW_DATE,
  });
  assert.equal(fallbackUnconfiguredWebhookSecret.valid, true);
  assert.equal(fallbackUnconfiguredWebhookSecret.headerUsed, "x-paystack-signature");
  assert.equal(fallbackUnconfiguredWebhookSecret.method, "legacy");
  assert.equal(fallbackUnconfiguredWebhookSecret.fallbackFromPrimary, true);

  // Case 8c: Expired Paystack-Signature timestamp, valid legacy header present
  const expiredV1 = signV1(SAMPLE_RAW_BODY, NOW_SECONDS - 600, WEBHOOK_SECRET);
  const fallbackExpired = verifyPaystackWebhookSignature({
    rawBody: SAMPLE_RAW_BODY,
    headers: {
      "Paystack-Signature": expiredV1,
      "X-Paystack-Signature": legacySig,
    },
    webhookSecret: WEBHOOK_SECRET,
    secretKey: SECRET_KEY,
    now: NOW_DATE,
  });
  assert.equal(fallbackExpired.valid, true);
  assert.equal(fallbackExpired.headerUsed, "x-paystack-signature");
  assert.equal(fallbackExpired.method, "legacy");
  assert.equal(fallbackExpired.fallbackFromPrimary, true);

  // Case 8d: BOTH headers invalid -> MUST reject!
  const bothInvalid = verifyPaystackWebhookSignature({
    rawBody: SAMPLE_RAW_BODY,
    headers: {
      "Paystack-Signature": wrongSecretV1,
      "X-Paystack-Signature": "0".repeat(128),
    },
    webhookSecret: WEBHOOK_SECRET,
    secretKey: SECRET_KEY,
    now: NOW_DATE,
  });
  assert.equal(bothInvalid.valid, false);
});

// ============================================================================
// 9. MISSING SIGNATURE HEADERS
// ============================================================================

test("9. Rejects requests with missing signature headers", () => {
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
// 12. DUPLICATE EVENT DELIVERY & END-TO-END HANDLER PROTECTION
// ============================================================================

test("12. End-to-end handler: verifies raw body (including base64), rejects unauthenticated events without leaking internals, and blocks duplicate event delivery", async () => {
  const mockDb = createInMemoryWebhookDb();
  let reconcileCalls = 0;

  const webhookHandler = createPaystackWebhookHandler({
    db: mockDb,
    reconcileSuccessfulCharge: async (data) => {
      reconcileCalls += 1;
      assert.equal(data.reference, "JDH-20261207-WEBHOOKTEST0001");
      return { created: true, paymentId: data.reference };
    },
    getEnv: (key) => (key === "PAYSTACK_WEBHOOK_SECRET" ? WEBHOOK_SECRET : SECRET_KEY),
    now: () => NOW_DATE,
  });

  // 12a. Unauthenticated request returns 401 with generic message (zero secrets or internals) and never reconciles
  const unauthRes = await webhookHandler(
    {
      httpMethod: "POST",
      headers: { "Paystack-Signature": `t=${NOW_SECONDS},v1=k1:${"0".repeat(128)}` },
      body: SAMPLE_RAW_BODY,
      isBase64Encoded: false,
    },
    {}
  );
  assert.equal(unauthRes.statusCode, 401);
  assert.equal(unauthRes.body, "Invalid signature");
  assert.equal(unauthRes.body.includes(WEBHOOK_SECRET), false);
  assert.equal(unauthRes.body.includes(SECRET_KEY), false);
  assert.equal(reconcileCalls, 0);

  // 12b. First valid delivery (base64-encoded raw body with exact whitespace) succeeds and reconciles once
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
});
