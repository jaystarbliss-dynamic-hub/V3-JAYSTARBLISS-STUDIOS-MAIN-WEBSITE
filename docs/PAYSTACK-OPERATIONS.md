# Paystack Payment Operations & Production Cutover Guide

## 1. Required Server Configuration

Configure the following environment variables in your server / Netlify production environment (never expose secret keys in `VITE_*` variables or client-side code):

- `PAYSTACK_PUBLIC_KEY` — Paystack public key (`pk_live_...` in production, `pk_test_...` in staging/test). Used strictly for public Paystack client checkout/configuration where applicable.
- `PAYSTACK_SECRET_KEY` — Authoritative server-side Paystack API secret key (`sk_live_...` in production, `sk_test_...` in staging/test). Used by `paystack-initialize`, `paystack-verify`, `paystack-subscription`, `paystack-banks`, `wallet-withdraw`, and legacy `X-Paystack-Signature` webhook verification. **Never confuse with `PAYSTACK_WEBHOOK_SECRET`.**
- `PAYSTACK_WEBHOOK_SECRET` — Dedicated Paystack webhook signing secret starting with `whsec_...` (configured in Paystack Dashboard → Settings → API Keys & Webhooks). Used exclusively to verify the new `Paystack-Signature` header (`t=TIMESTAMP,v1=KEY_ID:SIGNATURE`). Always store and pass the **entire** value including its `whsec_` prefix. **Do not put `sk_live_...` here.**
- `PUBLIC_APP_URL` — Canonical HTTPS origin used to construct payment return URLs.

### Controlled Financial Data Reset Cutover Variables (Keep Disabled After Cutover)
- `EXPECTED_FIREBASE_PROJECT_ID` — Independently configured Firebase project ID that must match the active server Admin SDK project ID before a reset can run.
- `ALLOW_PRODUCTION_FINANCIAL_RESET=false` — Must remain `false` during normal operations. Only set to `true` temporarily during the one-time production cutover reset, then immediately revert to `false`.
- `FINANCIAL_RESET_BACKUP_DIR=/tmp/jdh-financial-reset-backups` — Server filesystem directory outside live Firestore where verified JSON backups are written before any reset deletion executes.

---

## 2. Unique Reference Lifecycle (`JDH-YYYYMMDD-<TOKEN>`)

1. Every Paystack checkout session initialized via `/.netlify/functions/paystack-initialize` generates a fresh, cryptographically random, application-owned reference in the format:
   `JDH-YYYYMMDD-<16-CHAR-ALPHANUMERIC>`
2. Before calling Paystack `POST https://api.paystack.co/transaction/initialize`, the server atomically reserves `paystackPaymentAttempts/{reference}` in Firestore via `adminDb.runTransaction` with:
   - `reference`, `idempotencyKey`, `userId`, `accountId`, `billingRole`, `billingContext`
   - `expectedBaseAmountNaira`, `expectedAmountKobo`, `currency: "NGN"`
   - `paymentEnvironment: "live" | "test"` (derived from `PAYSTACK_SECRET_KEY`)
   - `status: "INITIATED"` (transitioned to `"PENDING"` once Paystack returns `authorization_url`)
3. **Duplicate Checkout Prevention**: Rapid double-clicks or page refreshes with the same checkout intent (`idempotencyKey`) within a 15-minute window reuse the active `PENDING` attempt instead of creating duplicate payment attempts.
4. **Separation of Attempts vs Settled Payments**: Pre-reserved attempts live in `paystackPaymentAttempts/{reference}`. Only verified successful payments (`data.data.status === "success"`) are written to `payments/{reference}`, preventing pending/failed/abandoned attempts from polluting revenue analytics or blocking legitimate reconciliation.

---

## 3. Authoritative Server-Side Verification (`paystack-verify`)

`POST /.netlify/functions/paystack-verify` calls `GET https://api.paystack.co/transaction/verify/{reference}` on the server using `PAYSTACK_SECRET_KEY`.

### Authoritative Status Mapping (`data.data.status`)

Note: Top-level `data.status === true` only means the HTTP API call succeeded. The customer's payment status is determined strictly from `data.data.status`:

| Paystack `data.data.status` | Application Status | Portal Banner State | Grants Entitlement? | Retryable? |
| :--- | :--- | :--- | :--- | :--- |
| `success` | `SUCCESSFUL` | `verified` | **Yes** (after integrity checks) | No |
| `pending`, `processing`, `ongoing`, `queued` | `PENDING` | `pending` | **No** | **Yes** |
| `failed` | `FAILED` | `failed` | **No** | No |
| `abandoned` | `ABANDONED` | `abandoned` | **No** | No |
| `reversed` | `REVERSED` | `reversed` | **No** (revokes & flags for review) | No |
| Any other status | `UNKNOWN` | `unknown` | **No** | **Yes** |
| Network timeout / HTTP 5xx / 429 / missing key | `VERIFICATION_UNAVAILABLE` | `verification_unavailable` | **No** (does NOT mark attempt `FAILED`) | **Yes** |

### Pre-Reconciliation Integrity Checks

Before activating any school partnership, parent tuition, student subscription, or programme enrolment, the server verifies:
1. Valid JSON response from Paystack with `data.status === true` and `data.data.status === "success"`.
2. `data.data.reference` exactly matches the requested reference.
3. `data.data.currency === "NGN"`.
4. `data.data.amount` (in kobo) matches the expected server-calculated amount and the pre-reserved `paystackPaymentAttempts/{reference}` amount.
5. `data.data.domain` (`live` vs `test`) matches the server's configured `PAYSTACK_SECRET_KEY` environment (`sk_live_` vs `sk_test_`).
6. Authenticated user / account ownership and billing role/plan match the database record.

---

## 4. Webhook Hardening (`paystack-webhook`)

Register this HTTPS endpoint in the Paystack Dashboard:

`https://<your-public-domain>/.netlify/functions/paystack-webhook`

### 4.1 Credential Separation

`PAYSTACK_SECRET_KEY` and `PAYSTACK_WEBHOOK_SECRET` are separate credentials with distinct purposes and prefixes:

| Environment Variable | Prefix | Purpose |
| :--- | :--- | :--- |
| `PAYSTACK_PUBLIC_KEY` | `pk_live_` / `pk_test_` | Public Paystack key for client-facing checkout metadata |
| `PAYSTACK_SECRET_KEY` | `sk_live_` / `sk_test_` | Server-side Paystack REST API authentication (`initialize`, `verify`, `banks`, `transfers`) and **legacy** `X-Paystack-Signature` webhook verification |
| `PAYSTACK_WEBHOOK_SECRET` | `whsec_` | Dedicated webhook signing secret for the **new** `Paystack-Signature` header |

Neither secret is ever logged or returned in HTTP responses.

### 4.2 New `Paystack-Signature` Verification Format

Paystack's current webhook signature header uses the format:

`Paystack-Signature: t=TIMESTAMP,v1=KEY_ID:SIGNATURE`

During signing-secret rotation, Paystack may include multiple `v1` entries in the same header:

`Paystack-Signature: t=TIMESTAMP,v1=KEY_ID_1:SIGNATURE_1,v1=KEY_ID_2:SIGNATURE_2`

Verification rules enforced in `api/_lib/paystack-policy.ts` and `netlify/functions/paystack-webhook.ts`:
1. **Exact Raw Body First**: The handler reads the exact raw request body bytes (decoding base64 when `event.isBase64Encoded` is true) **before** calling `JSON.parse`.
2. **Header Parsing**: Parses Unix timestamp `t` and every `v1=KEY_ID:SIGNATURE` entry along with its associated signing key ID.
3. **300-Second Replay Tolerance**: Rejects timestamps more than `300` seconds in the past or more than `300` seconds in the future.
4. **HMAC-SHA512 Over `TIMESTAMP + "." + RAW_REQUEST_BODY`**: Computes `HMAC-SHA512` using the **entire** `PAYSTACK_WEBHOOK_SECRET` (including its `whsec_` prefix) as the key over `${TIMESTAMP}.${RAW_REQUEST_BODY}`.
5. **Multiple `v1` Entries & Constant-Time Comparison**: Evaluates every `v1` signature entry using `crypto.timingSafeEqual` over 64-byte decoded SHA-512 digests and accepts the request if any `v1` entry matches.

### 4.3 Legacy `X-Paystack-Signature` Compatibility & Strict No-Fallback Rule

To prevent replay-protection bypasses while preserving backward compatibility for legacy deliveries:
1. **When `Paystack-Signature` is present (even if empty or malformed)**:
   - Verification uses **exclusively** `PAYSTACK_WEBHOOK_SECRET` (`whsec_...`) with the 300-second timestamp tolerance and constant-time HMAC-SHA512 check over `${TIMESTAMP}.${RAW_REQUEST_BODY}`.
   - **Never falls back to `X-Paystack-Signature`**: If `Paystack-Signature` is invalid, malformed, empty, signed with the wrong key, expired/future outside `±300` seconds, or `PAYSTACK_WEBHOOK_SECRET` is not configured, the handler **immediately rejects the request with `HTTP 401`** — even if a valid legacy `X-Paystack-Signature` header is also present.
2. **When `Paystack-Signature` is completely absent**:
   - Legacy `X-Paystack-Signature` is verified strictly with `PAYSTACK_SECRET_KEY` (`sk_live_...` / `sk_test_...`) by computing `HMAC-SHA512` over the exact raw request body bytes and comparing via `crypto.timingSafeEqual`.
3. **Fail-Closed Authentication**: Requests with missing or invalid signatures are rejected immediately with `HTTP 401` (`Invalid signature`) without revealing verification internals and before any JSON parsing, Firestore lookup, or payment reconciliation runs.

### 4.4 Configuring & Rotating `PAYSTACK_WEBHOOK_SECRET`

> **Production Prerequisite:** You **must** configure the Live `PAYSTACK_WEBHOOK_SECRET` (`whsec_...`) in **Netlify Production Environment Variables** and redeploy **before** relying on the new `Paystack-Signature` header in production. Because the handler never falls back to `X-Paystack-Signature` when `Paystack-Signature` is present, any delivery carrying `Paystack-Signature` while `PAYSTACK_WEBHOOK_SECRET` is unset will be rejected with `HTTP 401`.

**Initial Setup (Production / Live):**
1. Open **Paystack Dashboard → Settings → API Keys & Webhooks** (Live mode).
2. Ensure the Live Webhook URL is set to `https://jaystarblissstudios.com/.netlify/functions/paystack-webhook`.
3. Copy the dedicated **Webhook Signing Secret** (`whsec_...`) — keep the `whsec_` prefix intact.
4. In **Netlify → Site configuration → Environment variables**, set:
   - `PAYSTACK_PUBLIC_KEY=pk_live_...`
   - `PAYSTACK_SECRET_KEY=sk_live_...`
   - `PAYSTACK_WEBHOOK_SECRET=whsec_...`
5. Trigger a redeploy so the live Netlify Functions pick up the new environment variable, then confirm in Firestore `paystackWebhookEvents` that incoming deliveries record `signatureHeaderUsed: "paystack-signature"` and `signatureMethod: "v1"`.

**Zero-Downtime Secret Rotation:**
1. In Paystack Dashboard, initiate webhook signing secret rotation (Paystack signs deliveries with multiple `v1=KEY_ID:SIGNATURE` entries during the overlap window).
2. Copy the newly generated `whsec_...` secret (including the `whsec_` prefix).
3. Update `PAYSTACK_WEBHOOK_SECRET` in Netlify Environment Variables and redeploy.
4. Confirm in `paystackWebhookEvents` that new deliveries verify under `signatureMethod: "v1"` with the new `signatureKeyId`.
5. Once verified, revoke or expire the previous signing secret in the Paystack Dashboard.

### 4.5 Idempotent Event Ledger & Handled Events

1. **Idempotent Event Ledger (`paystackWebhookEvents/{eventKey}`)**:
   - Every authenticated webhook delivery is tracked with `status: 'PROCESSING' | 'PROCESSED' | 'FAILED_RETRYABLE' | 'FAILED_TERMINAL'`, `signatureHeaderUsed`, `signatureMethod`, `signatureKeyId`, `signatureTimestamp`, `attemptCount`, `lastAttemptAt`, and `lastError`.
   - Duplicate deliveries of an already `PROCESSED` event increment `duplicateDeliveryCount` and return `HTTP 200` without re-crediting wallets, re-activating enrolments, or duplicating receipts.
   - Transient infrastructure failures return `HTTP 500` (`FAILED_RETRYABLE`) so Paystack retries automatically.
   - Permanent validation mismatches (amount/currency/environment/owner mismatch) are logged to `treasuryLogs`, marked `FAILED_TERMINAL`, and acknowledged with `HTTP 200`.
2. **Events Handled**:
   - `charge.success` — Reconciles payment after all existing amount, currency, reference, ownership, and environment integrity checks, activates subscription/enrolment, updates `paystackPaymentAttempts/{reference}`, and records `payments/{reference}`.
   - `charge.reversed` / `refund.processed` — Marks `payments/{reference}` and `paystackPaymentAttempts/{reference}` as `REVERSED`, re-locks the linked subscription/enrolment, and logs a financial review alert in `treasuryLogs`.
   - `charge.failed` / `charge.abandoned` — Updates `paystackPaymentAttempts/{reference}` without creating a `payments` record.
   - `subscription.create` / `invoice.create` / `invoice.update` / `invoice.payment_failed` / `subscription.not_renew` / `subscription.disable` — Updates isolated per-programme recurring billing state and notifications.
   - `transfer.success` / `transfer.failed` / `transfer.reversed` — Reconciles staff wallet payouts in `walletWithdrawals` and `staffWallets`.

---

## 5. Controlled Test Financial Data Reset (Production Cutover Procedure)

Before switching from Paystack test keys (`sk_test_`) to live keys (`sk_live_`), run the two-stage Controlled Test Financial Data Reset in **Admin Billing → Guardrails & Access Control → Test Financial Reset**:

1. Set `EXPECTED_FIREBASE_PROJECT_ID=<your-firebase-project-id>` and temporarily set `ALLOW_PRODUCTION_FINANCIAL_RESET=true` in the server environment.
2. **Stage A (Read-Only Dry Run)**: Click **Run Stage A Dry Run** to inspect the active Firebase project ID, active Paystack key environment, collection counts, Naira totals, and deterministic `previewSignature` without modifying Firestore.
3. **Stage B (Execution)**:
   - Enter the active Firebase project ID and the exact phrase `CLEAR TEST FINANCIAL DATA IN PRODUCTION`.
   - The server re-verifies the fresh inventory signature, exports and verifies a complete JSON backup file on the server filesystem (`/tmp/jdh-financial-reset-backups/finreset_<timestamp>_<uid>.json` with SHA-256 verification), and aborts if backup verification fails.
   - Deletes all test documents in `payments`, `walletWithdrawals`, `withdrawals`, `tutorSettlements`, `treasuryLogs`, `subscriptionReminders`, `paystackPaymentAttempts`, `paystackWebhookEvents`, `financialResetBackups`, and payment-only test notifications.
   - Resets `staffWallets` balances (`availableBalance`, `reservedBalance`, `lifetimeEarned`) to `0` while preserving tutor identity and payout bank details.
   - Resets embedded payment settlement fields on `schools`, `users`, `parents`, `individualStudents`, `students`, `programme_enrollments`, `enrollment_requests`, and `billingSubscriptions`. Non-exempt accounts and subscriptions are set to `LOCKED` / `APPROVED_AWAITING_PAYMENT` / `UNPAID` with `amountPaid: 0` (never left `ACTIVE` without a real payment).
   - Writes a permanent audit log in `financialResetAuditLogs/{operationId}` and sets the single-execution cutover lock in `systemSettings/financialCutoverReset`.
4. Immediately after cutover reset completes:
   - Set `ALLOW_PRODUCTION_FINANCIAL_RESET=false`.
   - Replace `PAYSTACK_PUBLIC_KEY` (`pk_live_...`), `PAYSTACK_SECRET_KEY` (`sk_live_...`), and `PAYSTACK_WEBHOOK_SECRET` (`whsec_...`) with live Paystack credentials.
