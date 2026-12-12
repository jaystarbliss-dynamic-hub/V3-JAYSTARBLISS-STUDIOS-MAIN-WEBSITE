# Super Admin Coding Lab Access Control, Programme Payment Management & Ecosystem Operations

This document describes the architecture, data models, security boundaries, Firestore read optimizations, Build Buds webhook header contract, and CI verification for the Jaystarbliss Studios Super Admin controls.

---

## 1. Coding Lab Access Control — School-Wide & Student-Level Data Model

Coding Lab overrides are stored independently of financial and billing ledgers so granting or revoking Coding Lab access **never** mutates `paymentRequirement`, `paymentStatus`, `amountPaid`, or `remainingBalance`.

### School-Wide Override (`schools/{schoolId}.codingLabAccessOverride`)
```json
{
  "mode": "OPEN | DEFAULT",
  "status": "ACTIVE | REVOKED",
  "reason": "Administrative explanation",
  "grantedAt": "ISO timestamp | null",
  "grantedByUid": "uid | null",
  "grantedByName": "display name | null",
  "expiresAt": "YYYY-MM-DD | ISO timestamp | null",
  "updatedAt": "ISO timestamp",
  "updatedByUid": "uid",
  "revokedAt": "ISO timestamp | null",
  "revokedByUid": "uid | null"
}
```

### Individual Student Override (`students/{docId}.codingLabAccessOverride` and/or `individualStudents/{docId}.codingLabAccessOverride`)
```json
{
  "mode": "GRANT | REVOKE | DEFAULT",
  "status": "ACTIVE | REVOKED",
  "reason": "Administrative explanation",
  "grantedAt": "ISO timestamp | null",
  "grantedByUid": "uid | null",
  "grantedByName": "display name | null",
  "expiresAt": "YYYY-MM-DD | ISO timestamp | null",
  "updatedAt": "ISO timestamp",
  "updatedByUid": "uid",
  "revokedAt": "ISO timestamp | null",
  "revokedByUid": "uid | null"
}
```

---

## 2. Deterministic 6-Step Precedence Rules

Implemented in `src/lib/codingLabAccessOverride.ts` (`resolveEffectiveCodingLabAccess`) and enforced across:
- `src/lib/schoolProgrammeEntitlement.ts` & `api/_lib/school-programme-entitlement.ts`
- `api/_lib/subscription-service.ts` & `src/lib/subscriptionEntitlementFallback.ts`
- `netlify/functions/coding-lab-game.ts` & `netlify/functions/coding-lab-assessment.ts`
- `src/pages/CodingLabPlaygroundPage.tsx` & `src/pages/CodingLabAssessmentPage.tsx`

Precedence order (highest to lowest):
1. **Account Block (`ACCOUNT_BLOCKED`)**: Suspended, disabled, banned, or blocked student accounts are always **denied**, even if an active school-wide `OPEN` or student-level `GRANT` exists.
2. **Explicit Student Revoke (`STUDENT_REVOKE_OVERRIDE`)**: An active, unexpired student-level `REVOKE` **denies** access, even when the student's school has an active `OPEN` override or the student holds a Coding Lab programme entitlement.
3. **Explicit Student Grant (`STUDENT_GRANT_OVERRIDE`)**: An active, unexpired student-level `GRANT` **allows** Coding Lab access regardless of school or programme entitlement, without altering financial records.
4. **School-Wide Open (`SCHOOL_OPEN_OVERRIDE`)**: An active, unexpired school-wide `OPEN` override **allows** Coding Lab access for active students belonging specifically to that school (`student.schoolId === school.id`). Other schools are unaffected.
5. **Default Programme Entitlement (`PROGRAMME_ENTITLEMENT`)**: Existing paid or active complimentary programme-based Coding Lab entitlement continues to **allow** access.
6. **Automatic Expiration (`OVERRIDE_EXPIRED_NO_ENTITLEMENT` / `NO_ENTITLEMENT`)**: Date-only expiries (`YYYY-MM-DD`) expire after end-of-day in `Africa/Lagos`; ISO timestamp expiries expire at the exact UTC instant. Once expired, access stops automatically unless an underlying programme entitlement exists.

---

## 3. Super Admin Restrictions & Audit Trail

- **UI Gating**: `SchoolCodingLabAccessPanel` (inside `AdminSchools.tsx` Profile tab) and `StudentCodingLabAccessPanel` (inside `AdminStudents.tsx` Student Settings modal) render only for Super Admins.
- **Server-Side Enforcement**: All mutations execute through `/.netlify/functions/admin-coding-lab-access`, which verifies the caller's Firebase ID token via Firebase Admin SDK and validates Super Admin authorization against Firestore (`users/{uid}`, `admins/{uid}`, `adminUsers/{uid}`) via `isTrustedSuperAdminCaller`.
- **Firestore Security Rules**: `firestore.rules` restricts writes that alter `codingLabAccessOverride` on `schools`, `students`, `individualStudents`, and `users` strictly to `isSuperAdmin()`.
- **Immutable Audit Logs**: Every grant, revoke, or reset writes an immutable `adminAuditLogs` entry recording `action`, `targetType`, `targetId`, `schoolId`, `previousState`, `newState`, `reason`, `actorUid`, `actorName`, `actorEmail`, and `createdAt`.

---

## 4. Per-Student Programme Payment Management & Billing Responsibilities

Mounted in `AdminStudents.tsx` (Super Admin only) via `StudentProgrammePaymentsPanel.tsx`, reusing the existing canonical collections (`programme_enrollments`, `billingSubscriptions`, `payments`, `paymentHistory`) without introducing a competing ledger.

### Billing Responsibility Rules
- **Student Self-Funded (`STUDENT_SELF_FUNDED`)**: Super Admin can record full or partial verified manual payments and reverse erroneous manual payments.
- **Parent Funded (`PARENT` / `PARENT_FUNDED`)**: Super Admin can record verified manual payments while preserving `PARENT` billing responsibility on the resulting `payments` record and `billingSubscriptions` document.
- **School Covered (`SCHOOL` / `SCHOOL_FUNDED`)**: Blocked from personal student manual payment recording (`SCHOOL_FUNDED_PROGRAMME_USE_SCHOOL_BILLING`); must be recorded at the partner school level.
- **Complimentary / Free (`paymentRequired === false`, `approvedFee <= 0`, `EXEMPT`, `COMPLIMENTARY`)**: Clearly labeled as complimentary/free and blocked from manual payment recording (`COMPLIMENTARY_OR_FREE_PROGRAMME_NO_PAYMENT`).

### Multi-Programme Isolation & Overpayment Protection
- Each `programme_enrollments/{enrollmentId}` document tracks its own `approvedFee`, `amountPaid`, `remainingBalance`, `paymentStatus`, `enrollmentStatus`, and `paymentHistory`. Paying or reversing Programme A never alters Programme B on the same student.
- `billing-admin` (`record_manual_payment` with `targetType: "PROGRAMME_ENROLLMENT"`) enforces `rejectOverpayment: true` (`MANUAL_PAYMENT_EXCEEDS_BALANCE`) and duplicate-reference/fingerprint checks (`DUPLICATE_MANUAL_PAYMENT_REFERENCE`).

---

## 5. Auditable Manual Payment Reversal (`reverse_manual_payment`)

- **No Direct Status Toggle**: Super Admins cannot blindly toggle `PAID` <-> `UNPAID` directly in Firestore.
- **Transactional Reversal**: `/.netlify/functions/billing-admin` (`action: "reverse_manual_payment"`) verifies Super Admin identity server-side, requires a non-empty explanation (`REVERSAL_REASON_REQUIRED`), rejects Paystack/online gateway payments (`CANNOT_REVERSE_PAYSTACK_PAYMENT`), rejects already-reversed entries (`PAYMENT_ALREADY_REVERSED`), and atomically:
  1. Preserves the original `payments/{paymentId}` document and stamps `reversed: true`, `reversalStatus: "REVERSED"`, `status: "REVERSED"`, `reversedAt`, `reversedByUid`, `reversedByName`, `reversalReason`, and `reversalAuditId`.
  2. Preserves the original `paymentHistory` entry on `programme_enrollments/{enrollmentId}` with reversal metadata and recalculates `amountPaid`, `remainingBalance`, `paymentStatus` (`UNPAID` / `PARTIALLY_PAID` / `PAID`), and `enrollmentStatus`.
  3. Recalculates the linked `billingSubscriptions/{subscriptionId}` status and balance.
  4. Writes an immutable `adminAuditLogs` entry (`action: "REVERSE_MANUAL_PAYMENT"`).

---

## 6. Firestore Read Optimization & Index Analysis

- **Lazy On-Demand Loading**: `StudentProgrammePaymentsPanel` executes zero Firestore queries while the student list is displayed. Queries fire only when a Super Admin opens a specific student's settings modal.
- **Bounded Queries + Caching**: Uses single-field equality queries with `limit(50)` (`where('studentDocId', '==', ...)` and `where('studentUid', '==', ...)`), deduplicates by document ID, sorts in memory, and caches per-student results in memory while the session stays open (with an explicit Refresh button and automatic refresh after recording/reversing a payment).
- **Zero Per-Row Listeners / Zero N+1 Queries**: `AdminSchools.tsx` and `AdminStudents.tsx` reuse already-loaded school documents in memory (`schools` state) for override status resolution without extra document reads.
- **Composite Indexes**: No new composite index is required in `firestore.indexes.json`, because `programme_enrollments` queries use single-field equality (`studentDocId` / `studentUid`) with client-side sorting.

---

## 7. Build Buds Webhook Contract & Directional Credential Isolation

- **Outbound Webhook Headers (`api/_lib/ecosystem/schools-sync.ts`)**: All 9 headers are dispatched on every event:
  - `Content-Type: application/json`
  - `X-JBS-Service-Id: jaystarbliss-studios`
  - `X-JBS-Key-Id: <BUILD_BUDS_WEBHOOK_KEY_ID>` (default `jbs-wh-k1`)
  - `X-JBS-Event: <envelope.event>`
  - `X-JBS-Delivery-Id: <envelope.eventId>`
  - `X-JBS-Event-Id: <envelope.eventId>`
  - `X-JBS-Timestamp: <unix_epoch_seconds>`
  - `X-JBS-Nonce: <32_hex_chars>`
  - `X-JBS-Signature: v1=<hmac_sha256_hex>`
- **Strict Directional Credential Isolation**:
  - Inbound Build Buds -> Jaystarbliss requests (`ecosystem-build-buds.ts`) verify strictly against `BUILD_BUDS_API_KEY` (`BUILD_BUDS_KEY_ID`, default `jbs-bb-k1`, plus previous rotation slot).
  - Outbound Jaystarbliss -> Build Buds webhooks (`schools-sync.ts`) sign strictly with `BUILD_BUDS_WEBHOOK_SECRET` (`BUILD_BUDS_WEBHOOK_KEY_ID`, default `jbs-wh-k1`).
  - Verified by dispatcher-to-receiver contract tests in `tests/ecosystem-build-buds.test.mjs`.

---

## 8. CI & Lockfile Alignment

- `package-lock.json` is synchronized with `package.json` (including `blockly@13.5.1` while preserving optional platform dependencies).
- `.github/workflows/quality.yml` and `.github/workflows/firestore-rules.yml` use `npm ci --no-audit --no-fund` on Node 22, matching `assessment-quality.yml` and `student-login-compat.yml`.
- `quality.yml` runs `test:coding-lab-access`, `test:programme-payments`, `test:ecosystem`, `test:schedules`, `test:rules-static`, `test:assessment`, `test:portal-login`, `test:admin`, `test:friendly-errors`, `lint`, `typecheck:functions`, and `build`.
