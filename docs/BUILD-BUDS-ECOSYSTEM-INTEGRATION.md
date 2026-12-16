# Jaystarbliss Studios — Build Buds Ecosystem Integration Contract (V1.1)

**Status:** Canonical Contract V1.1  
**Primary Authority (Identity, Schools, Private Hub, Official Showcase):** `https://jaystarblissstudios.com` (`jaystarbliss-studios`)  
**Connected Ecosystem Application:** `https://buildbuds.jaystarblissstudios.com` (`build-buds`)  
**API Base Path:** `https://jaystarblissstudios.com/api/v1/integrations/build-buds`  
**Contract Version Header:** `X-Ecosystem-Contract-Version: 1.1`

---

## 1. Architecture & Trust Boundaries

- **Separate Firebase Projects:** Jaystarbliss Studios and Build Buds operate strictly separate Firebase projects and Firestore databases. Neither application accesses the other's Firestore database directly.
- **Authoritative System of Record:** Jaystarbliss Studios is the single source of truth for:
  1. Official student identity and SSO authentication handoff.
  2. Explicit Private Hub access eligibility (fail-closed, real-time checked).
  3. Approved affiliated schools directory (read-only mirror in Build Buds).
  4. Official public Showcase editorial review and publication (`portfolio` collection).
  5. Shared Cloudinary server-side upload signing and media ownership records (`ecosystemMediaUploads`).
- **Transport Security:** All production integration traffic MUST use HTTPS (`403 HTTPS_REQUIRED` otherwise). CORS is strictly allowlisted (`ECOSYSTEM_ALLOWED_ORIGINS`); wildcard `*` is never emitted.

---

## 2. Canonical Server-to-Server Authentication (HMAC-SHA256)

Every server-to-server call between Build Buds and Jaystarbliss Studios MUST use canonical V1.1 HMAC-SHA256 signing. Legacy Bearer-only authentication is NOT accepted on Build Buds service endpoints.

### Required Request Headers

| Header | Value / Format |
| --- | --- |
| `X-JBS-Service-Id` | Caller service ID (`build-buds` when Build Buds calls Jaystarbliss; `jaystarbliss-studios` when Jaystarbliss calls Build Buds) |
| `X-JBS-Key-Id` | Active key slot identifier (e.g., `jbs-bb-k1` for current, `jbs-bb-k0` for previous during rotation) |
| `X-JBS-Timestamp` | Unix epoch seconds as an integer string (accepted skew: `±300` seconds) |
| `X-JBS-Nonce` | Cryptographically random single-use token (12–128 characters; persisted atomically in Firestore `ecosystemNonces` for replay protection) |
| `X-JBS-Signature` | `v1=<lowercase_hex_hmac_sha256>` |

### Canonical Signing Payload

```text
<HTTP_METHOD_UPPERCASE>\n
<CANONICAL_PATH_WITHOUT_QUERY>\n
<X-JBS-Timestamp>\n
<X-JBS-Nonce>\n
<SHA256_HEX_OF_EXACT_RAW_BODY>\n
<X-JBS-Service-Id_LOWERCASE>\n
<X-JBS-Key-Id>
```

- For empty bodies (`GET` requests), `<SHA256_HEX_OF_EXACT_RAW_BODY>` is the SHA-256 hex of `""` (`e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`).
- Verification uses constant-time comparison (`crypto.timingSafeEqual`) against the secret matching `X-JBS-Key-Id` (`BUILD_BUDS_KEY_ID`/`BUILD_BUDS_API_KEY` or `BUILD_BUDS_KEY_ID_PREVIOUS`/`BUILD_BUDS_API_KEY_PREVIOUS`).

### Deterministic Service Request Test Vector

- **Secret:** `jbs_test_vector_service_secret_v11_0001`
- **Method:** `POST`
- **Canonical Path:** `/api/v1/integrations/build-buds/students/verify`
- **Timestamp:** `1735689600`
- **Nonce:** `nonce_vector_service_0001`
- **Service ID:** `build-buds`
- **Key ID:** `jbs-bb-k1`
- **Raw Body:** `{"jaystarblissStudentId":"stu_vector_001"}`
- **SHA-256(Raw Body):** `f7f33bddd3bd8d435af03a2332c9205f9df033f2cd116fb0bf77de2969f31a9a`
- **Expected `X-JBS-Signature`:** `v1=d61a1525a6c9bbab5dd9c652138e0fa2d0ed59b351d5776dad2e1f559ce1ca84`

---

## 3. Canonical Outbound Webhooks (Jaystarbliss → Build Buds)

### Webhook Envelope

```json
{
  "apiVersion": "v1",
  "eventId": "evt_0123456789abcdef0123",
  "idempotencyKey": "sync_...",
  "sourceSystem": "jaystarbliss-studios",
  "targetApp": "build-buds",
  "eventType": "school.approved",
  "entityType": "school",
  "entityId": "sch_approved_01",
  "occurredAt": "2026-12-11T12:00:00.000Z",
  "payload": {}
}
```

### Required Webhook Headers

| Header | Value / Format |
| --- | --- |
| `Content-Type` | `application/json; charset=utf-8` |
| `X-JBS-Service-Id` | `jaystarbliss-studios` |
| `X-JBS-Key-Id` | Active webhook key ID (`BUILD_BUDS_WEBHOOK_KEY_ID`, default `jbs-wh-k1`) |
| `X-JBS-Event` | Exact canonical event name (see list below) |
| `X-JBS-Delivery-Id` | Unique `eventId` |
| `X-JBS-Event-Id` | Unique `eventId` (paired with `X-JBS-Delivery-Id` for receiver compatibility) |
| `X-JBS-Timestamp` | Unix epoch seconds (`±300` seconds window) |
| `X-JBS-Nonce` | Random 32-char hex nonce for receiver replay protection |
| `X-JBS-Signature` | `v1=<lowercase_hex_hmac_sha256>` |
| `X-Idempotency-Key` | Stable idempotency key for safe retries and deduplication |

### Canonical Webhook Signing Payload

```text
<X-JBS-Timestamp>\n
<X-JBS-Nonce>\n
<X-JBS-Delivery-Id>\n
<X-JBS-Service-Id_LOWERCASE>\n
<X-JBS-Key-Id>\n
<SHA256_HEX_OF_EXACT_RAW_BODY>
```

### Deterministic Webhook Test Vector

- **Secret:** `jbs_test_vector_webhook_secret_v11_0001`
- **Timestamp:** `1735689600`
- **Nonce:** `nonce_vector_webhook_0001`
- **Delivery ID (`eventId`):** `evt_vector_0001`
- **Service ID:** `jaystarbliss-studios`
- **Key ID:** `jbs-wh-k1`
- **Raw Body:** `{"apiVersion":"v1","eventId":"evt_vector_0001","idempotencyKey":"idem_vector_0001","sourceSystem":"jaystarbliss-studios","targetApp":"build-buds","eventType":"showcase.status_updated","entityType":"showcase","entityId":"sub_bb_vector_001","occurredAt":"2025-01-01T00:00:00.000Z","payload":{"status":"published"}}`
- **SHA-256(Raw Body):** `0efb4f903b428d08672926b531be9c2a7bfd20bc30b3d575d5353ea515231101`
- **Expected `X-JBS-Signature`:** `v1=3de1a43105e24aa14a435eaa60d7cacb5c7b3ce33205fe167a6dee2e5ccb1cd7`

### Canonical Webhook Event Names

- **School lifecycle (`entityType: "school"`):**
  - `school.approved`
  - `school.updated`
  - `school.suspended`
  - `school.deaffiliated`
  - `school.reactivated`
- **Student lifecycle (`entityType: "student"`):**
  - `student.entitlement_updated`
  - `student.suspended`
  - `student.revoked`
  - `student.entitlement_restored`
  - `student.session.logout`
- **Showcase lifecycle (`entityType: "showcase"`):**
  - `showcase.status_updated`

### Retry & Idempotency Policy

- All outbound webhooks are persisted in `ecosystemSyncEvents` before dispatch.
- Duplicate dispatches with an already-`DELIVERED` `idempotencyKey` are deduplicated without re-sending.
- Failed deliveries increment `attempts` (up to `maxAttempts: 5`) and can be retried via the Jaystarbliss Admin Center (`retry_sync_events`) updating the same ledger record.

---

## 4. Student Single Sign-On (SSO) Contract

### Supported Entry Points

1. **Build Buds-initiated OAuth-style entry (Backend):**  
   `GET /api/v1/integrations/build-buds/sso/start?redirect_uri=<url>&state=<state>&nonce=<nonce>`  
   Validates `redirect_uri` against the strict allowlist (`BUILD_BUDS_ALLOWED_REDIRECT_HOSTS`) and validates `state` (max `2048` chars, never truncated) and `nonce` (max `512` chars, never truncated), then redirects (`302`) to `https://jaystarblissstudios.com/sso/build-buds?...`.
2. **Browser SSO Entry Route:**  
   `https://jaystarblissstudios.com/sso/build-buds` (alias `/auth/build-buds/start`)  
   Preserves full `redirect_uri`, `state`, and `nonce` across `/portal?returnTo=/sso/build-buds` when the student is not yet signed in.
3. **Code Issuance (Authenticated Jaystarbliss Student):**  
   `POST /api/v1/integrations/build-buds/sso/authorize` (`Authorization: Bearer <Firebase ID Token>`)  
   Body: `{ "redirectUri" | "redirect_uri", "state"?, "nonce"? }`  
   Issues a 32-byte single-use authorization code (`TTL = 60s`, stored hashed as SHA-256 in `ecosystemSsoCodes`) and returns `redirectUrl` containing ONLY `?code=<opaque_code>&state=<exact_state>`. Firebase ID tokens, custom tokens, and secrets are NEVER placed in URLs.
4. **Code Exchange (Build Buds Backend, Canonical HMAC Auth Required):**  
   `POST /api/v1/integrations/build-buds/sso/exchange`  
   Body: `{ "code", "redirectUri", "state", "nonce", "buildBudsUid"? }`  
   Atomically consumes the authorization code, verifies exact `clientId`, `redirectUri`, original `state` (constant-time), original `nonce` (constant-time), and persists single-use nonce consumption in `ecosystemNonces` (`409 SSO_NONCE_REPLAYED` on reuse). Re-evaluates live student verification and Private Hub eligibility before returning verified identity claims.
5. **Logout Hook:**  
   `POST /api/v1/integrations/build-buds/sso/logout` (`Authorization: Bearer <Firebase ID Token>`)  
   Emits signed `student.session.logout` webhook.

---

## 5. Student Verification & Fail-Closed Private Hub Entitlement

- **Verify Student:** `POST /api/v1/integrations/build-buds/students/verify` (HMAC auth)
- **Authorize Private Hub Action:** `POST /api/v1/integrations/build-buds/students/authorize-post` (HMAC auth; `action`: `CREATE_POST | PUBLISH_PROJECT | UPLOAD_MEDIA | GENERAL_PUBLISH`)

### Fail-Closed Evaluation Rules

1. Full-name-only lookups are ALWAYS rejected (`400 IDENTIFIER_REQUIRED_NAME_ONLY_DENIED`) and never reveal account existence.
2. Unverified or non-student accounts -> `UNVERIFIED` / `STUDENT_ROLE_INVALID`.
3. Suspended/disabled/banned/revoked accounts -> `SUSPENDED` or `REVOKED` / `ACCOUNT_DISABLED_OR_SUSPENDED`.
4. Restricted/revoked/suspended portal access -> `REVOKED` / `PORTAL_ACCESS_RESTRICTED`.
5. Explicit revocation (`privateHubAccess === false` or `privateHubStatus` in `REVOKED|SUSPENDED|DENIED|DISABLED`) ALWAYS overrides any prior approval -> `REVOKED` / `PRIVATE_HUB_EXPLICITLY_REVOKED`.
6. Expired entitlement (`privateHubStatus === "EXPIRED"` or `privateHubExpiresAt <= now` or unparseable) -> `EXPIRED` / `PRIVATE_HUB_ENTITLEMENT_EXPIRED`.
7. Billing lock or active administrative restriction -> `LOCKED_BILLING` / `ACCOUNT_LOCKED_OR_RESTRICTED`.
8. Failed or inconsistent entitlement lookup -> `UNVERIFIED` / `ENTITLEMENT_DATA_INCONSISTENT` (fail closed).
9. Historical-only mode denies (`INACTIVE_NOT_ENROLLED` / `HISTORICAL_ONLY_NO_ACTIVE_ENTITLEMENT`) unless an explicit admin policy override (`privateHubAccess === true && privateHubOverrideHistorical === true`) is set.
10. Missing entitlement record without an explicit admin grant -> `UNVERIFIED` / `MISSING_ENTITLEMENT_RECORD`.
11. **Active school affiliation alone and generic enrolment alone NEVER grant Private Hub eligibility.** An explicit authoritative Private Hub grant (admin grant or active non-expired entitlement source explicitly authorizing Private Hub) is required (`INACTIVE_NOT_ENROLLED` / `PRIVATE_HUB_NOT_ENTITLED` otherwise).

---

## 6. Approved Schools Directory & Synchronization

- **Endpoint:** `GET /api/v1/integrations/build-buds/schools` (HMAC auth)
- **Query Params:** `limit` (1–100, default 50), `cursor` (stable `schoolId`), `updatedSince` (ISO-8601), `includeInactive=true|false` (for reconciliation of `SUSPENDED` and `DE_AFFILIATED` schools).
- **Data Minimization:** Pending, draft, and rejected schools are excluded. Contact emails, phone numbers, billing terms, admin UIDs, and internal notes are stripped.
- **Read-Only Mirror:** Build Buds treats synced schools as read-only reference records keyed by Jaystarbliss `schoolId`.

---

## 7. Showcase Submissions, Status Retrieval & Editorial Publication

1. **Submit Project (Build Buds Backend, HMAC Auth):**  
   `POST /api/v1/integrations/build-buds/showcase-submissions`  
   - Requires verified `publicityConsent.verified === true`, valid Build Buds HTTPS `sourceProjectUrl`, and 1–10 Cloudinary assets verified against server-side `ecosystemMediaUploads` ownership records.
   - Atomically prevents duplicate active submissions (`ecosystemShowcaseIdemLocks` & `ecosystemShowcaseProjectLocks` transaction).
   - ALWAYS creates records in `pending_review` status (NEVER auto-publishes).
2. **Retrieve Submission Status (Build Buds Backend, HMAC Auth):**  
   `GET /api/v1/integrations/build-buds/showcase-submissions/:submissionId`  
   Returns ONLY minimal status fields:
   ```json
   {
     "apiVersion": "v1",
     "submissionId": "sub_bb_...",
     "sourceProjectId": "bb_proj_...",
     "status": "published",
     "reviewerResponse": null,
     "updatedAt": "2026-12-11T12:10:00.000Z",
     "publishedUrl": "https://jaystarblissstudios.com/portfolio/solar-mars-rover",
     "publishedAt": "2026-12-11T12:10:00.000Z"
   }
   ```
   (`publishedUrl` and `publishedAt` are omitted when `status !== "published"`.)
3. **Editorial Review & Separate Publish (Jaystarbliss Admin Center):**  
   Admins review (`under_review`, `changes_requested`, `approved`, `rejected`) and separately publish approved items into the existing `portfolio` collection while reusing verified Cloudinary assets without duplicate uploads. Every status change and publication emits a signed `showcase.status_updated` webhook to Build Buds.

---

## 8. Shared Cloudinary Media Governance

- **Endpoint:** `POST /api/v1/integrations/build-buds/media/sign` (HMAC auth)
- **Scopes Permitted for Build Buds:**
  - `build_buds_student_project` -> `build-buds/student-projects/<owner>/<project>` (ALWAYS enforces live Private Hub authorization; cannot be bypassed by request body flags)
  - `build_buds_profile_media` -> `build-buds/profile-media/<owner>` (images only, max 3MB)
- **Scopes Reserved for Jaystarbliss Admins Only:** `jbs_showcase_media`, `jbs_official_site_media` (`403 UPLOAD_SCOPE_FORBIDDEN` if requested by Build Buds).
- **Ownership Verification:** Every signed upload records ownership in `ecosystemMediaUploads`. Showcase intake and publication verify every reused Cloudinary asset against `ecosystemMediaUploads` (`422 MEDIA_OWNERSHIP_RECORD_NOT_FOUND` or `422 MEDIA_OWNERSHIP_MISMATCH`).
- **Secret Isolation:** `CLOUDINARY_API_SECRET` is server-only and never appears in responses or frontend bundles.

---

## 9. Community Statistics Contract (Build Buds → Jaystarbliss Admin Center)

Jaystarbliss Admin Center queries `BUILD_BUDS_COMMUNITY_STATISTICS_URL` using canonical V1.1 HMAC headers (`X-JBS-Service-Id: jaystarbliss-studios`, `X-JBS-Key-Id`, `X-JBS-Timestamp`, `X-JBS-Nonce`, `X-JBS-Signature`).

### Expected Aggregate Response Schema

```json
{
  "registeredBuilders": 142,
  "verifiedJaystarblissBuilders": 88,
  "activeBuilders": { "count": 64, "windowDays": 30 },
  "publishedProjects": { "total": 95, "publicCount": 61, "privateHubCount": 34 },
  "approvedShowcases": { "submittedCount": 14, "approvedCount": 9, "publishedCount": 7 },
  "schoolParticipation": {
    "syncedApprovedSchoolsCount": 12,
    "activeParticipatingSchoolsCount": 8,
    "schoolLinkedBuildersCount": 51
  },
  "activeDiscussionsCount": 27,
  "pendingModerationCount": 2,
  "generatedAt": "2026-12-11T12:00:00.000Z"
}
```

- Missing or malformed responses return `available: false, metrics: null` (never fabricated zeros).
- Admin health ONLY reports `CONNECTED` when service auth, webhook delivery config, AND live authenticated communication (`communityStatistics.available === true`) are all verified. Otherwise it reports `DEGRADED`, `PARTIALLY_CONFIGURED`, or `NOT_CONFIGURED`.

---

## 10. Standard Error Codes

| HTTP | Error Code | Meaning |
| --- | --- | --- |
| `400` | `INVALID_SSO_REDIRECT_URI` / `INVALID_SSO_STATE` / `INVALID_SSO_NONCE` | Malformed or unapproved SSO request parameters |
| `400` | `SSO_STATE_MISMATCH` / `SSO_NONCE_MISMATCH` / `SSO_REDIRECT_MISMATCH` | Exchange parameters do not match issued authorization code |
| `400` | `IDENTIFIER_REQUIRED_NAME_ONLY_DENIED` | Verification attempted with full name only |
| `401` | `MISSING_SERVICE_AUTH` / `INVALID_SERVICE_IDENTITY` / `MISSING_KEY_ID` / `UNKNOWN_KEY_ID` / `INVALID_SIGNATURE` / `INVALID_TIMESTAMP` | Canonical HMAC service authentication failed |
| `401` | `SSO_CODE_INVALID` / `SSO_CODE_EXPIRED` | Invalid or expired SSO authorization code |
| `403` | `HTTPS_REQUIRED` / `UPLOAD_SCOPE_FORBIDDEN` | Non-HTTPS production request or forbidden upload scope |
| `404` | `SUBMISSION_NOT_FOUND` / `ENDPOINT_NOT_FOUND` | Requested submission or route does not exist |
| `409` | `REPLAY_DETECTED` / `SSO_CODE_ALREADY_USED` / `SSO_NONCE_REPLAYED` / `DUPLICATE_SHOWCASE_SUBMISSION` | Replay or duplicate resource conflict |
| `422` | `PUBLICITY_CONSENT_REQUIRED` / `MEDIA_OWNERSHIP_RECORD_NOT_FOUND` / `MEDIA_OWNERSHIP_MISMATCH` / `UNAPPROVED_CLOUDINARY_ACCOUNT` / `UNAPPROVED_MEDIA_FOLDER` | Consent or Cloudinary media governance validation failed |
| `429` | `RATE_LIMIT_EXCEEDED` | Per-service rate limit exceeded (see `Retry-After`) |
| `503` | `SERVICE_AUTH_NOT_CONFIGURED` / `CLOUDINARY_SIGNING_NOT_CONFIGURED` | Required server credentials not configured |

---

## 11. Complete Endpoint Inventory

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/v1/integrations/build-buds/health` | Public (safe summary) | Readiness & contract version (`1.1`) |
| `GET` | `/api/v1/integrations/build-buds/sso/start` | Browser redirect | Validates `redirect_uri`, `state`, `nonce` -> `/sso/build-buds` |
| `POST` | `/api/v1/integrations/build-buds/sso/authorize` | Firebase Student Bearer | Issues 60s single-use code bound to `redirectUri`, `state`, `nonce` |
| `POST` | `/api/v1/integrations/build-buds/sso/logout` | Firebase Student Bearer | Emits `student.session.logout` webhook |
| `POST` | `/api/v1/integrations/build-buds/sso/exchange` | Canonical HMAC | Atomically exchanges code + verifies `state` + single-use `nonce` |
| `GET` | `/api/v1/integrations/build-buds/schools` | Canonical HMAC | Paginated/incremental approved schools directory |
| `POST` | `/api/v1/integrations/build-buds/students/verify` | Canonical HMAC | Verifies official student identity & Private Hub eligibility |
| `POST` | `/api/v1/integrations/build-buds/students/authorize-post` | Canonical HMAC | Real-time fail-closed Private Hub action authorization |
| `POST` | `/api/v1/integrations/build-buds/showcase-submissions` | Canonical HMAC | Submits project to `pending_review` with atomic dedupe & media ownership check |
| `GET` | `/api/v1/integrations/build-buds/showcase-submissions/:submissionId` | Canonical HMAC | Returns minimal showcase review/publication status |
| `POST` | `/api/v1/integrations/build-buds/media/sign` | Canonical HMAC | Issues scoped Cloudinary signed upload parameters & tracks ownership |

---

## 12. Required Environment Variables (Server-Side Only)

- `PUBLIC_APP_URL` (`https://jaystarblissstudios.com`)
- `BUILD_BUDS_BASE_URL` (`https://buildbuds.jaystarblissstudios.com`)
- `BUILD_BUDS_SSO_CALLBACK_URL` (`https://buildbuds.jaystarblissstudios.com/auth/jaystarbliss/callback`)
- `BUILD_BUDS_ALLOWED_REDIRECT_HOSTS` (`buildbuds.jaystarblissstudios.com`)
- `BUILD_BUDS_WEBHOOK_URL`
- `BUILD_BUDS_COMMUNITY_STATISTICS_URL`
- `ECOSYSTEM_ALLOWED_ORIGINS`
- `BUILD_BUDS_KEY_ID` (e.g. `jbs-bb-k1`), `BUILD_BUDS_API_KEY`
- `BUILD_BUDS_KEY_ID_PREVIOUS` (e.g. `jbs-bb-k0`), `BUILD_BUDS_API_KEY_PREVIOUS`
- `BUILD_BUDS_WEBHOOK_KEY_ID` (e.g. `jbs-wh-k1`), `BUILD_BUDS_WEBHOOK_SECRET`
- `BUILD_BUDS_WEBHOOK_KEY_ID_PREVIOUS` (e.g. `jbs-wh-k0`), `BUILD_BUDS_WEBHOOK_SECRET_PREVIOUS`
- `ECOSYSTEM_PSEUDONYM_SALT`
- `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`
- `CLOUDINARY_BUILD_BUDS_FOLDER`, `CLOUDINARY_JBS_FOLDER`
- `CLOUDINARY_PRESET_BB_STUDENT_PROJECTS`, `CLOUDINARY_PRESET_BB_PROFILE_MEDIA`, `CLOUDINARY_PRESET_JBS_SHOWCASE`, `CLOUDINARY_PRESET_JBS_OFFICIAL_SITE`
- Optional public browser variable (non-secret): `VITE_BUILD_BUDS_BASE_URL`


---

## 11. Two-Sided Identity Linking, Bidirectional SSO & Cross-Platform Project Sharing (V1.1 Extension)

### 11.1 Authoritative Two-Sided Student Identity Linking
- **Official Student Search (HMAC auth, rate-limited 30 req/min):**
  - `POST /api/v1/integrations/build-buds/students/search`
  - Returns minimal fields (`jaystarblissStudentId`, `displayName`, `schoolId`, `schoolName`, `verificationStatus`, `maskedEmail`, `alreadyLinked`, `existingLinkStatus`, `accountRestrictionState`), never raw emails, passwords, or billing details.
- **Submit Identity-Link Request (HMAC auth, idempotent):**
  - `POST /api/v1/integrations/build-buds/identity-link-requests`
  - Creates a `PENDING_JAYSTARBLISS_APPROVAL` request in `buildBudsIdentityLinkRequests` and notifies Jaystarbliss Super Admins (`recipientId: "super_admins"`).
- **Jaystarbliss Super Admin Review (`ecosystem-admin`):**
  - Strict Super Admin only (`SUPER_ADMIN_REQUIRED` 403 for ordinary admins, tutors, or Build Buds admins).
  - Enforces canonical 1-to-1 uniqueness via atomic transaction on `ecosystemIdentityLinks/{jaystarblissStudentId}` and `ecosystemIdentityLinkReverseIndex/{sha256(buildBudsUid)}`.
  - Lifecycle: `PENDING_JAYSTARBLISS_APPROVAL` → `APPROVED_SYNC_PENDING` → `ACTIVE` (upon Build Buds webhook acknowledgement or `POST /identity-link-requests/:requestId/ack`) or `SYNC_FAILED` (safely retryable via `retry_identity_link_sync`).
  - **Strict Entitlement Separation:** Approving an identity link NEVER grants Build Buds Private Hub access.
- **Unlink / Revoke:**
  - Strict Super Admin via `ecosystem-admin` (`unlink_identity_link`) or `POST /api/v1/integrations/build-buds/identity-link-requests/:requestId/unlink`.
  - Immediately marks canonical link `REVOKED` (fail-closed) and dispatches signed `student.identity_link_revoked` webhook.

### 11.2 Bidirectional SSO
- **Jaystarbliss → Build Buds (`/sso/authorize`, `/sso/exchange`, `/sso/build-buds`):**
  - Requires an active Super Admin-approved identity link (`403 IDENTITY_LINK_REQUIRED` / `IDENTITY_LINK_PENDING` / `IDENTITY_LINK_REVOKED` otherwise).
  - Binds `buildBudsUid` on authorization code issuance and verifies match on exchange. Never silently creates a link on exchange.
- **Build Buds → Jaystarbliss Portal (Reciprocal Handoff):**
  - `POST /api/v1/integrations/build-buds/sso/portal-handoff` (HMAC auth): resolves strictly by canonical `buildBudsUid` (never email/name), verifies active student status, and returns a single-use 60-second opaque handoff URL (`/sso/build-buds/return?token=...`).
  - `POST /api/v1/integrations/build-buds/sso/portal-handoff/complete`: atomically consumes token (stored hashed in `ecosystemPortalHandoffTokens`), re-verifies link and student status, and returns a short-lived Jaystarbliss Firebase Custom Token.

### 11.3 Direct Student Project Sharing (Jaystarbliss → Build Buds)
- `GET /api/v1/integrations/build-buds/student/link-status` (Student Bearer)
- `GET /api/v1/integrations/build-buds/student/share-destinations` (Student Bearer → signed outbound `GET /api/v1/integrations/jaystarbliss/share-destinations`)
- `POST /api/v1/integrations/build-buds/student/share` (Student Bearer → signed outbound `POST /api/v1/integrations/jaystarbliss/share`)
- Enforces active approved link, HTTPS-only SSRF-safe project & cover URLs, project ownership & visibility checks, live Private Hub entitlement for restricted destinations, and idempotent deduplication (`ecosystemProjectShares`).
