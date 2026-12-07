# Integrated Promotions, Programme Applications, Student Enrolment & Automated Billing Architecture

This document summarizes the collections, indexes, security rules, environment variables, and manual deployment steps for the Jaystarbliss Studios integrated programme marketing, application, electronic agreement, and Paystack one-time/recurring billing ecosystem.

---

## 1. End-to-End Lifecycle

```text
Promotional Banner CTA (promotions)
  -> Programme Discovery (/programs?tab=catalog or /programs/:slug)
  -> "Apply for This Programme"
  -> Auth / Self-Registration with validated return navigation (?returnTo=/portal/student/courses?applyProgram=...)
  -> Student Learning Tracks (/portal/student/courses: My Active Programmes / My Applications / Available Programmes)
  -> Programme Application Creation (programme_enrollments, initial status = PENDING_ADMIN_REVIEW / submitted)
  -> Admin Review & Approval (AdminApprovals -> /.netlify/functions/programme-enrollment-admin)
       - Free programme -> immediate ACTIVE enrolment
       - Paid programme -> deterministic invoice (invoices/inv_prog_{enrollmentId}) + optional Agreement dispatch (agreements)
  -> Electronic Agreement Signature (if required -> /.netlify/functions/agreements unlocks invoice to ISSUED)
  -> Billing Center Paystack Checkout (/.netlify/functions/paystack-initialize)
       - One-time payment -> Paystack transaction initialization
       - Recurring subscription -> Paystack Plan creation/caching (paystackPlans) + transaction with `plan` code
  -> Verified Paystack Webhook & Callback Reconciliation (/.netlify/functions/paystack-webhook & paystack-verify)
       - Atomic update of invoices, payments, programme_enrollments, billingSubscriptions, and student notifications
  -> Multi-Programme Isolation
       - Each programme maintains its own programme_enrollments/{id}, invoices/inv_prog_{id}, and billingSubscriptions/prog_enr_{id}
       - Cancelling auto-renewal (/.netlify/functions/paystack-subscription) or a failed renewal affects ONLY that programme.
```

---

## 2. Firestore Collections & Key Fields

| Collection | Ownership / Writers | Purpose & Key Fields |
|---|---|---|
| `promotions/{promoId}` | Admin (`isPromotionsAdmin`) | Banners & popups. Supports `ctaTargetType` (`PROGRAM_CATALOG`, `INDIVIDUAL_PROGRAM`, `INTERNAL_PAGE`, `CUSTOM_ROUTE`, `EXTERNAL_URL`), `ctaProgramId`, `ctaProgramSlug`, `ctaCustomRoute`, `ctaButtonStyle`, `ctaButtonColor`, `ctaButtonTextColor`, `sortOrder`, `startAt`, `endAt`. |
| `programs/{programId}` | Admin (`isAnyAdmin`) | Programme catalogue & structured billing metadata: `pricingConfig` (`pricingModel`, `billingType`, `billingInterval`, `currency`, `amount`, `amountMinorUnits`, `setupFee`, `gracePeriodDays`, `billingCycleCount`, `renewalSummary`, `cancellationTerms`) and `enrollmentControls` (`allowApplications`, `requiresApproval`, `requiresAgreement`, `allowAdminPriceOverride`). |
| `programme_enrollments/{id}` | Student create (strict initial defaults); Admin/Server update | Canonical per-student, per-programme application & enrolment record. Tracks `applicationStatus`, `enrollmentStatus`, `paymentStatus`, `approvedFee`, `amountPaid`, `remainingBalance`, `currency`, `billingType`, `billingInterval`, `requiresAgreement`, `agreementStatus`, `agreementId`, `invoiceId`, `invoiceStatus`, `subscriptionId`, `subscriptionStatus`, `paystackPlanCode`, `paystackSubscriptionCode`, `cancelAtPeriodEnd`, `pricingSnapshot`. |
| `invoices/inv_prog_{id}` | Admin / Server Admin SDK only | Deterministic invoice created upon admin approval (`AWAITING_AGREEMENT`, `ISSUED`, `PARTIALLY_PAID`, `PAID`, `VOID`). Students can read only their own invoices (`studentUid == request.auth.uid`). |
| `agreements/{agreementId}` | Admin create; Server signing via `/.netlify/functions/agreements` | Optional per-programme agreement (`programmeEnrollmentId`, `programId`, `programTitle`). Signing automatically updates `programme_enrollments/{id}` and unlocks `invoices/inv_prog_{id}`. |
| `paystackPlans/{planKey}` | Admin / Server Admin SDK only | Cache of live Paystack Plan codes keyed by `programId + interval + amountMinorUnits + currency` to avoid duplicate Paystack Plans. |
| `billingSubscriptions/prog_enr_{id}` | Admin / Server Admin SDK only | Per-programme subscription state (`ACTIVE`, `NON_RENEWING`, `GRACE_PERIOD`, `CANCELLED`, `paystackPlanCode`, `paystackSubscriptionCode`, `paystackEmailToken`, `paidThrough`, `nextDueAt`). |
| `payments/{reference}` | Admin / Server Admin SDK only | Verified payment ledger indexed by Paystack reference (idempotent). |
| `paystackWebhookEvents/{eventKey}` | Server Admin SDK only | Idempotency log for verified Paystack webhooks (`charge.success`, `subscription.create`, `invoice.payment_failed`, `subscription.not_renew`, `subscription.disable`, etc.). |
| `notifications/{id}` | Server / Authenticated | Targeted in-app notifications linking students to `/portal/student/courses`, `/portal/student/agreements`, `/portal/student/billing`, and admins to `/admin/approvals?tab=programme_apps&appId={id}`. |

---

## 3. Firestore Security Rules & Composite Indexes

- **Rules (`firestore.rules`)**:
  - `programme_enrollments`: Students may only create records for their own `studentUid` with `enrollmentStatus == 'PENDING_ADMIN_REVIEW'`, `paymentStatus == 'UNPAID'`, `billingResponsibility == 'STUDENT_SELF_FUNDED'`, `approvedFee == 0`, `amountPaid == 0`, and no spoofed `invoiceId`, `subscriptionId`, `paystackPlanCode`, or `approved` statuses. Updates/deletes are restricted to admins/server.
  - `invoices`: Readable by the owning student (`studentUid` or `payerUid`) and admins; writable only by admins/server.
  - `paystackPlans`: Admin/server-only read and write.
  - `paystackWebhookEvents`: Admin read-only; client writes completely denied (`allow write: if false`).
- **Composite Indexes (`firestore.indexes.json`)**:
  - `promotions`: `(placement ASC, status ASC, sortOrder ASC)`
  - `programme_enrollments`: `(studentUid ASC, createdAt DESC)`, `(enrollmentStatus ASC, createdAt DESC)`, `(applicationStatus ASC, createdAt DESC)`, `(programId ASC, enrollmentStatus ASC)`
  - `invoices`: `(studentUid ASC, createdAt DESC)`, `(programmeEnrollmentId ASC, createdAt DESC)`

Deploy composite indexes using Firebase CLI whenever `firestore.indexes.json` changes:

```bash
firebase deploy --only firestore:indexes
```

---

## 4. Required Backend Environment Variables

Configure these strictly in your Netlify / server environment (never prefix with `VITE_` and never commit secrets):

| Variable | Purpose |
|---|---|
| `PAYSTACK_SECRET_KEY` | Live or test Paystack Secret Key (`sk_live_...` / `sk_test_...`) used by `paystack-initialize`, `paystack-verify`, `paystack-subscription`, and Plan creation. |
| `PAYSTACK_WEBHOOK_SECRET` | Secret used to verify `x-paystack-signature` HMAC-SHA512 headers in `paystack-webhook` (falls back to `PAYSTACK_SECRET_KEY` if unset). |
| `PUBLIC_APP_URL` | Canonical production base URL (e.g. `https://jaystarbliss-studios.name.ng`) for Paystack callback URLs and email links. |
| `RESEND_API_KEY` | Transactional email API key for approval, agreement, and billing notifications. |
| `FIREBASE_PROJECT_ID` / `FIREBASE_CLIENT_EMAIL` / `FIREBASE_PRIVATE_KEY` | Firebase Admin SDK credentials for Netlify Functions. |

---

## 5. Manual Paystack Dashboard Configuration

In the **Paystack Dashboard → Settings → API Keys & Webhooks**:

1. Set the **Webhook URL** to:
   ```text
   https://<your-production-domain>/.netlify/functions/paystack-webhook
   ```
2. Ensure these webhook events are delivered/enabled:
   - `charge.success`
   - `charge.failed`
   - `charge.reversed`
   - `refund.processed`
   - `subscription.create`
   - `subscription.not_renew`
   - `subscription.disable`
   - `invoice.create`
   - `invoice.update`
   - `invoice.payment_failed`
3. Verify your Callback URL domain matches `PUBLIC_APP_URL` so students return cleanly to `/portal/student/billing?reference=...`.
