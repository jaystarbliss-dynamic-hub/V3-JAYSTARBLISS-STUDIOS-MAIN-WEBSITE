# Jaystarbliss Studios Ecosystem Integration Contract — Build Buds (`v1`)

## 1. Architecture Summary

Jaystarbliss Studios (`https://jaystarblissstudios.com`) is the central identity authority, affiliated-school authority, Private Hub entitlement engine, Cloudinary signing authority, and official Showcase publishing hub for the Jaystarbliss Studios ecosystem.

Build Buds (`https://buildbuds.jaystarblissstudios.com`) runs on its own Netlify site and its own independent Firebase project. The two platforms **never** share a Firestore database or expose Firebase service accounts across projects. All cross-platform communication flows through authenticated, versioned HTTPS endpoints under:

```
/api/v1/integrations/build-buds/*
```

mapped via `netlify.toml` to `netlify/functions/ecosystem-build-buds.ts`.

### Authoritative Data Sources (Jaystarbliss Studios)
- **Student Identity & Private Hub Entitlement**: `users`, `students`, `individualStudents` + live subscription/restriction engine (`api/_lib/subscription-service.ts`). Explicit server/admin fields: `privateHubAccess`, `privateHubStatus`, `privateHubReason`, `privateHubUpdatedAt`, `privateHubUpdatedBy` (client self-writes strictly denied in `firestore.rules`).
- **Affiliated Schools**: `schools` collection (only `APPROVED_ACTIVE` schools are projected by default; pending/rejected/draft schools are never exposed; sensitive fields such as emails, phone numbers, billing data, admin UIDs, and internal notes are stripped).
- **Official Public Showcase**: Existing `portfolio` collection (`AdminPortfolio` / `AdminPortfolioForm`). Build Buds submissions enter `ecosystemShowcaseSubmissions` as `pending_review` and are only written into `portfolio` after explicit review, approval, and a separate publish action.
- **Ecosystem Collections (Server-Write Only in `firestore.rules`)**:
  - `ecosystemSsoCodes` (no client read/write)
  - `ecosystemNonces` (no client read/write)
  - `ecosystemIntegrations` (admin read, no client write)
  - `ecosystemIdentityLinks` (admin read, no client write)
  - `ecosystemSyncEvents` (admin read, no client write)
  - `ecosystemShowcaseSubmissions` (admin read, no client write)
  - `ecosystemMediaUploads` (admin read, no client write)

---

## 2. Service Authentication, Signing & Replay Protection

All server-to-server Build Buds requests require `X-JBS-Service-Id: build-buds` over HTTPS (enforced in production) and authenticate using either:

1. **Recommended — HMAC-SHA256 Request Signature**
   - Headers:
     - `X-JBS-Service-Id: build-buds`
     - `X-JBS-Timestamp: <unix-seconds>` (must be within ±300 seconds)
     - `X-JBS-Nonce: <unique-12-to-128-char-string>` (consumed once atomically in `ecosystemNonces`)
     - `X-JBS-Signature: <hex(HMAC-SHA256(secret, canonicalPayload))>`
   - Canonical signing payload:
     ```
     METHOD\nCANONICAL_PATH\nTIMESTAMP\nNONCE\nSHA256_HEX(RAW_BODY)
     ```
     where `CANONICAL_PATH` is `/api/v1/integrations/build-buds/<subpath>`.
2. **Service Bearer Token (with key rotation)**
   - Headers: `X-JBS-Service-Id: build-buds` and `Authorization: Bearer <BUILD_BUDS_API_KEY>` (accepts both `BUILD_BUDS_API_KEY` and `BUILD_BUDS_API_KEY_PREVIOUS`).

### Outbound Webhooks (Jaystarbliss -> Build Buds)
- Sent to `BUILD_BUDS_WEBHOOK_URL` with headers:
  - `X-JBS-Source: jaystarbliss-studios`
  - `X-JBS-Event: <eventType>`
  - `X-JBS-Delivery-Id: <eventId>`
  - `X-JBS-Webhook-Timestamp: <unix-seconds>`
  - `X-JBS-Webhook-Signature: v1=<hex(HMAC-SHA256(BUILD_BUDS_WEBHOOK_SECRET, "${timestamp}.${rawBody}"))>`
  - `X-Idempotency-Key: <idempotencyKey>`
- Every outbound event is recorded in `ecosystemSyncEvents` with deduplication by `idempotencyKey` and safe admin retries via `/admin/ecosystem`.

---

## 3. Integration API Endpoints (`/api/v1/integrations/build-buds`)

| Method & Path | Auth | Purpose |
|---|---|---|
| `GET /health` | Public (safe, zero secrets) | Returns integration readiness flags (`serviceAuthConfigured`, `webhookSigningConfigured`, `outboundWebhookConfigured`, `cloudinarySigningConfigured`, `ssoConfigured`). |
| `POST /sso/authorize` | Student Firebase ID Token (`Bearer`) | Issues a 60-second single-use opaque authorization code and allowlisted Build Buds callback URL (`?code=...&state=...`). Never places tokens or secrets in URLs. |
| `POST /sso/exchange` | Build Buds Service Auth | Atomically consumes the single-use code, re-verifies live Private Hub eligibility, records the link in `ecosystemIdentityLinks`, and returns authoritative student identity & entitlement status. |
| `POST /sso/logout` | Student Firebase ID Token (`Bearer`) | Dispatches a signed `student.session.logout` sync event to Build Buds when a student signs out of the Jaystarbliss portal. |
| `GET /schools` | Build Buds Service Auth | Paginated (`limit`, `cursor`, `updatedSince`, `includeInactive`) directory of approved affiliated schools with strictly sanitized public display fields. |
| `POST /students/verify` | Build Buds Service Auth | Verifies an official Jaystarbliss student by `jaystarblissStudentId` or `jaystarblissUid`. Rejects full-name-only lookups (`400 IDENTIFIER_REQUIRED_NAME_ONLY_DENIED`). |
| `POST /students/authorize-post` | Build Buds Service Auth | Fail-closed real-time check before Build Buds permits `CREATE_POST`, `PUBLISH_PROJECT`, `UPLOAD_MEDIA`, or `GENERAL_PUBLISH` in the Private Hub. Reflects admin revocations immediately. |
| `POST /showcase-submissions` | Build Buds Service Auth | Receives a Build Buds admin showcase nomination (with verified publicity consent and verified shared Cloudinary media). Deduplicates by `X-Idempotency-Key` / `sourceProjectId` and always stores as `pending_review`. |
| `POST /media/sign` | Build Buds Service Auth | Issues short-lived server-signed Cloudinary upload parameters restricted to `build_buds_student_project` or `build_buds_profile_media`, validating file MIME type, size limits, and live Private Hub authority. |

---

## 4. Shared Cloudinary Governance

- **Cloud Account**: Shared Cloudinary cloud configured via server-side `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET` (never exposed in frontend bundles or `VITE_*`).
- **Folder & Preset Isolation**:
  - `build-buds/student-projects/<owner>/<project>` (`CLOUDINARY_PRESET_BB_STUDENT_PROJECTS`)
  - `build-buds/profile-media/<owner>` (`CLOUDINARY_PRESET_BB_PROFILE_MEDIA`)
  - `jaystarbliss-studios/showcase/<owner>` (`CLOUDINARY_PRESET_JBS_SHOWCASE`)
  - `jaystarbliss-studios/official-site/<owner>` (`CLOUDINARY_PRESET_JBS_OFFICIAL_SITE`)
- **Zero-Duplicate Showcase Reuse**: When Jaystarbliss publishes an approved Build Buds submission into `portfolio`, verified `res.cloudinary.com` assets under `build-buds/` are validated and referenced directly without re-uploading.

---

## 5. Admin Center & Student Portal Integration

- **Admin Ecosystem Hub (`/admin/ecosystem`)**: Integration status, live Build Buds Community Overview (never fabricated when unconfigured/offline), approved-school sync trigger, failed sync event retry, Cloudinary governance summary, and immediate Private Hub grant/revoke controls for SSO-linked students.
- **Incoming Showcase Submissions (`/admin/ecosystem/showcase-submissions`)**: Full editorial queue (`pending_review` -> `under_review` / `changes_requested` / `approved` / `rejected`), metadata & attribution editor, media preview, immutable audit trail, and separate explicit **Publish to Official Showcase** action writing into `portfolio`.
- **Student Portal SSO Launcher (`StudentDashboard.tsx`)**: One-click **Open Build Buds** launch using `/api/v1/integrations/build-buds/sso/authorize`, plus clean logout notification on student sign-out.

---

## 6. Required Environment Variables & Key Rotation

Configure in Netlify Environment Variables (server-side only; never `VITE_`-prefixed for secrets):

- `BUILD_BUDS_BASE_URL=https://buildbuds.jaystarblissstudios.com`
- `BUILD_BUDS_SSO_CALLBACK_URL=https://buildbuds.jaystarblissstudios.com/auth/jaystarbliss/callback`
- `BUILD_BUDS_ALLOWED_REDIRECT_HOSTS=buildbuds.jaystarblissstudios.com`
- `BUILD_BUDS_WEBHOOK_URL=https://buildbuds.jaystarblissstudios.com/api/webhooks/jaystarbliss`
- `BUILD_BUDS_COMMUNITY_OVERVIEW_URL=https://buildbuds.jaystarblissstudios.com/api/v1/integrations/jaystarbliss/overview`
- `ECOSYSTEM_ALLOWED_ORIGINS=https://jaystarblissstudios.com,https://www.jaystarblissstudios.com,https://buildbuds.jaystarblissstudios.com`
- `BUILD_BUDS_API_KEY` / `BUILD_BUDS_API_KEY_PREVIOUS`
- `BUILD_BUDS_WEBHOOK_SECRET` / `BUILD_BUDS_WEBHOOK_SECRET_PREVIOUS`
- `ECOSYSTEM_PSEUDONYM_SALT`
- `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`

**Zero-Downtime Key Rotation**:
1. Copy the active key into `*_PREVIOUS` and set the new key in the primary variable on Jaystarbliss Studios.
2. Deploy Jaystarbliss Studios (both slots are accepted seamlessly).
3. Update Build Buds to send the new key and verify traffic succeeds.
4. Clear `*_PREVIOUS` and redeploy.
