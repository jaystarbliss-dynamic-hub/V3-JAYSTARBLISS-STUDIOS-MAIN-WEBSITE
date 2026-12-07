# Google OAuth Redirect Authentication & Custom Auth Domain Setup

This guide covers the production rollout, manual console configuration, local development behavior, verification checklist, and troubleshooting steps for **Jaystarbliss Studios**'s Firebase Authentication Google OAuth redirect flow on **`https://jaystarblissstudios.com`**.

---

## 1. Architecture Overview

- **Authentication Provider**: Firebase Authentication (preserved — no parallel auth system or custom OAuth backend).
- **Firebase Project ID**: `jaystarbliss-studios`
- **Default / Fallback Auth Domain**: `jaystarbliss-studios.firebaseapp.com`
- **Target Production Auth Domain**: `jaystarblissstudios.com` (controlled via the public Vite environment variable `VITE_FIREBASE_AUTH_DOMAIN`)
- **Production OAuth Redirect URI**: `https://jaystarblissstudios.com/__/auth/handler`
- **Reverse Proxy**: Netlify proxies `/__/auth/*` requests on `jaystarblissstudios.com` directly to `https://jaystarbliss-studios.firebaseapp.com/__/auth/:splat` (`status = 200`, `force = true`), positioned **before** the SPA catch-all (`/* -> /index.html`).

Because Firebase Auth's redirect handler is served from the same origin (`https://jaystarblissstudios.com/__/auth/handler`), users see **Jaystarbliss Studios** on Google's sign-in consent screen instead of `jaystarbliss-studios.firebaseapp.com`, and modern browsers with strict third-party cookie / ITP partitioning (including Safari and iOS) retain Firebase redirect state reliably.

---

## 2. Division of Responsibilities

### A. Code-Level Changes (Completed in Repository)

1. **`src/lib/firebase.ts`**:
   - Added `resolveFirebaseAuthDomain()` so `firebaseConfig.authDomain` reads `import.meta.env.VITE_FIREBASE_AUTH_DOMAIN` when configured and safely falls back to `jaystarbliss-studios.firebaseapp.com`.
   - Registered `popupRedirectResolver: browserPopupRedirectResolver` inside `initializeAuth(...)` alongside all four existing persistence tiers (`browserLocalPersistence`, `indexedDBLocalPersistence`, `browserSessionPersistence`, `inMemoryPersistence`).
   - Preserved `projectId`, `storageBucket`, `apiKey`, `messagingSenderId`, `appId`, and Firestore initialization without changes.
2. **`netlify.toml`**:
   - Added the `[[redirects]]` reverse-proxy rule for `/__/auth/*` -> `https://jaystarbliss-studios.firebaseapp.com/__/auth/:splat` (`status = 200`, `force = true`) ahead of the `/* -> /index.html` SPA fallback while preserving `/api/*`, legacy `.name.ng` 301 redirects, and `[[edge_functions]]`.
   - Added `VITE_FIREBASE_AUTH_DOMAIN` to `SECRETS_SCAN_OMIT_KEYS` since the auth domain is a public client identifier bundled into `dist/`.
3. **`src/lib/googleAuthRedirect.ts`**:
   - Stores temporary redirect context (`portalMode`, `instituteTab`, validated same-origin `returnTo`, `programId`, `programSlug`) in `sessionStorage` with a 10-minute TTL and automatic cleanup.
   - Maps Google redirect OAuth errors to clear, user-friendly messages without exposing internal stack traces or Firebase codes.
4. **`src/pages/SecurePortalLogin.tsx`**:
   - Migrated Google sign-in from `signInWithPopup` to `signInWithRedirect` + `getRedirectResult`.
   - Preserved `prompt: 'select_account'`, React 19 StrictMode-safe redirect resolution, all role lookups (Super Admin, School Admin across all 5 fields, Parent, Approved Tutor/Staff across `tutors`/`staff`/`tutor_applications`, Client), blocked-account checks (`DISABLED`/`SUSPENDED`/`BANNED`), `googleAllowed` gates, and all non-Google sign-in methods.
5. **`.env.example`**:
   - Documented `VITE_FIREBASE_AUTH_DOMAIN` (intentionally blank by default for local dev fallback).

---

### B. Manual Administrator Tasks (Required Before Production Verification)

Code deployment alone is **not sufficient** to make the custom auth domain live. A project administrator must complete all three external dashboard steps below:

#### Step 1: Google Cloud Console — Authorized Redirect URIs & JavaScript Origins
1. Open [Google Cloud Console](https://console.cloud.google.com/) and select project **`jaystarbliss-studios`**.
2. Navigate to **APIs & Services -> Credentials** (or **Google Auth Platform -> Clients**).
3. Open the **OAuth 2.0 Web Client** used by Firebase Authentication (typically named `Web client (auto created by Google Service)`).
4. Under **Authorized redirect URIs**:
   - **Add**: `https://jaystarblissstudios.com/__/auth/handler`
   - **Keep**: `https://jaystarbliss-studios.firebaseapp.com/__/auth/handler` *(Do NOT remove this — local development, Netlify previews, and fallback flows depend on it.)*
5. Under **Authorized JavaScript origins**, confirm `https://jaystarblissstudios.com` is present (keep any existing Firebase or localhost origins).
6. Click **Save** and allow up to 5 minutes for Google OAuth propagation.
7. Under **Google Auth Platform -> Branding**, confirm the application name is **Jaystarbliss Studios** and `jaystarblissstudios.com` is listed as an authorized domain.

#### Step 2: Firebase Console — Authorized Domains & Provider Check
1. Open [Firebase Console](https://console.firebase.google.com/) and select project **`jaystarbliss-studios`**.
2. Go to **Authentication -> Settings -> Authorized domains**.
3. Confirm **`jaystarblissstudios.com`** is listed. If not, click **Add domain** and add `jaystarblissstudios.com`.
4. Keep **`jaystarbliss-studios.firebaseapp.com`** and **`localhost`** in the Authorized domains list.
5. Go to **Authentication -> Sign-in method -> Google** and verify the provider remains **Enabled**.

#### Step 3: Netlify Dashboard — Production Environment Variable
1. Open your site in the [Netlify Dashboard](https://app.netlify.com/).
2. Navigate to **Site configuration -> Environment variables**.
3. Add a new variable:
   - **Key**: `VITE_FIREBASE_AUTH_DOMAIN`
   - **Value**: `jaystarblissstudios.com`
   - **Scopes / Deploy contexts**: Scope to **Production** only (leave Deploy Previews and Branch Deploys unset so preview domains fall back cleanly to `jaystarbliss-studios.firebaseapp.com`).
4. Save the variable.
5. **Trigger a fresh Production deploy** (e.g., **Deploys -> Trigger deploy -> Clear cache and deploy site**). Vite inlines `VITE_*` variables at build time, so setting the variable without rebuilding will not update the live bundle.

---

## 3. Local Development & Deploy Preview Behavior

- **Local Development (`localhost`)**: Keep `VITE_FIREBASE_AUTH_DOMAIN` unset in your local `.env` file. `resolveFirebaseAuthDomain()` automatically falls back to `jaystarbliss-studios.firebaseapp.com`, which is already authorized for `localhost` redirects without requiring a local `/__/auth/*` reverse proxy.
- **Netlify Deploy Previews (`*.netlify.app`)**: Because `VITE_FIREBASE_AUTH_DOMAIN` is scoped only to Production, preview builds automatically fall back to `jaystarbliss-studios.firebaseapp.com`. (If you need Google sign-in on a specific preview domain, ensure that preview hostname is also listed in Firebase Authorized domains.)

---

## 4. Deployment & Proxy Verification Procedure

Follow this order to avoid any sign-in downtime:

1. Complete **Step 1 (Google Cloud Console)** and **Step 2 (Firebase Console)** first so Google and Firebase accept `https://jaystarblissstudios.com/__/auth/handler` before traffic shifts.
2. Deploy the updated repository code (including `netlify.toml` with the `/__/auth/*` proxy rule) to Netlify Production.
3. Verify the Netlify reverse proxy is serving Firebase's auth helper rather than the React SPA:
   ```bash
   curl -i https://jaystarblissstudios.com/__/auth/iframe
   ```
   - **Expected**: HTTP `200` returning Firebase Auth's helper HTML/JS (referencing Firebase / Google APIs), **not** Jaystarbliss Studios's React `index.html`.
   - You can also open `https://jaystarblissstudios.com/__/auth/handler` in a browser tab; it should render Firebase's auth handler response (or missing-parameter notice from Firebase), not the Jaystarbliss portal or a 404 page.
4. Set `VITE_FIREBASE_AUTH_DOMAIN=jaystarblissstudios.com` in Netlify (Production context) and trigger a fresh Production build.
5. Run the full Production Testing Checklist below on `https://jaystarblissstudios.com`.

---

## 5. Production Testing Checklist

Execute every check below on the live **`https://jaystarblissstudios.com`** deployment before declaring production readiness:

### Browser & Device Matrix
- [ ] **Desktop Chrome**: Full-page redirect completes and signs in cleanly.
- [ ] **Desktop Safari**: Full-page redirect completes without ITP / missing-state errors.
- [ ] **Desktop Firefox**: Full-page redirect completes cleanly.
- [ ] **Mobile Chrome (Android)**: Full-page redirect returns to portal without popup blockers or blank screen.
- [ ] **Mobile Safari (iOS)**: Full-page redirect completes reliably across full-page navigation.

### Branding & Proxy Verification
- [ ] Clicking **Continue with Google** navigates full-page (no popup window) to Google Sign-In.
- [ ] Google Sign-In displays **Jaystarbliss Studios** branding and uses `https://jaystarblissstudios.com/__/auth/handler` (not `jaystarbliss-studios.firebaseapp.com`).
- [ ] Account chooser (`prompt=select_account`) is shown so users can pick between multiple Google accounts.

### Role, Authorization & Edge-Case Verification
- [ ] **Super Admin** Google account resolves and navigates to the Super Admin workspace.
- [ ] **School Admin** Google account resolves (matched by `contactEmail`, `email`, `adminEmail`, `adminUid`, or `userId`) and routes to the School Portal.
- [ ] **Parent** Google account resolves and routes to the Parent Portal.
- [ ] **Approved Tutor / Staff** Google account resolves (across `tutors`, `staff`, or approved `tutor_applications`) and routes to the Staff/Tutor workspace.
- [ ] **Client** Google account resolves and routes to the Client workspace.
- [ ] **Unregistered Google account** is immediately signed out and shown the clear Jaystarbliss access-denial message.
- [ ] **Disabled / Suspended / Banned account** is immediately signed out and shown the blocked-account notice.
- [ ] **Portal tab mismatch** (e.g., School Admin attempting Staff tab or vice versa) is rejected cleanly and signed out.
- [ ] **User cancellation** (clicking Back or cancelling on Google's screen) returns to `/portal` cleanly with no stuck loading spinner or unhandled error.
- [ ] **Deep-link / Programme context**: Starting from `/portal?returnTo=/programs/robotics&programId=...&programSlug=robotics` preserves and routes to the intended same-origin destination after Google redirect. External `returnTo` URLs (e.g. `https://evil.example`) are ignored.

### Non-Google Sign-In Regression Verification
- [ ] Email & password sign-in works for existing accounts.
- [ ] Student access-code login works unchanged.
- [ ] School temporary-password login works unchanged.
- [ ] Password reset flow works unchanged.

---

## 6. Troubleshooting Common OAuth Redirect Errors

| Error / Symptom | Root Cause | Exact Fix |
|---|---|---|
| **`Error 400: redirect_uri_mismatch`** | `https://jaystarblissstudios.com/__/auth/handler` is missing or mistyped in the Google Cloud OAuth Web Client. | Add `https://jaystarblissstudios.com/__/auth/handler` under Google Cloud Console -> Credentials -> OAuth 2.0 Web Client -> Authorized redirect URIs, save, and wait 2–5 minutes. |
| **`auth/unauthorized-domain`** | `jaystarblissstudios.com` is not listed in Firebase Authentication Authorized domains. | Add `jaystarblissstudios.com` in Firebase Console -> Authentication -> Settings -> Authorized domains. |
| **SPA `index.html` loads at `/__/auth/handler` or redirect loops back to `/portal` unauthenticated** | The `/__/auth/*` Netlify redirect rule is missing, placed after `/* -> /index.html`, or missing `status = 200` / `force = true`. | Confirm `netlify.toml` has `from = "/__/auth/*"`, `to = "https://jaystarbliss-studios.firebaseapp.com/__/auth/:splat"`, `status = 200`, `force = true` **above** the `/*` rule, then redeploy. |
| **Google screen still shows `jaystarbliss-studios.firebaseapp.com`** | `VITE_FIREBASE_AUTH_DOMAIN` was not set for Production or the site was not rebuilt after adding it. | Set `VITE_FIREBASE_AUTH_DOMAIN=jaystarblissstudios.com` in Netlify Production env vars and run a fresh Production deploy with cache cleared. |
| **`auth/missing-initial-state` on Safari / iOS** | Cross-origin auth domain caused browser storage partitioning (ITP) or private-mode session storage was cleared between origins. | Verify the live bundle uses `authDomain: "jaystarblissstudios.com"` (same-origin as the portal) and `/__/auth/*` is proxied with HTTP 200. |
| **`auth/account-exists-with-different-credential`** | The user's email is registered with an email/password account that cannot automatically link to Google. | Instruct the user to sign in using their Email & Password credentials on the portal. |
| **`auth/operation-not-allowed`** | Google Sign-In provider is disabled in Firebase Console. | Re-enable Google under Firebase Console -> Authentication -> Sign-in method. |
