import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  DEFAULT_FIREBASE_AUTH_DOMAIN,
  resolveFirebaseAuthDomain,
} from '../src/lib/firebase.ts';
import {
  GOOGLE_REDIRECT_CONTEXT_KEY,
  GOOGLE_REDIRECT_CONTEXT_TTL_MS,
  saveGoogleRedirectContext,
  readGoogleRedirectContext,
  clearGoogleRedirectContext,
  mapGoogleRedirectAuthError,
} from '../src/lib/googleAuthRedirect.ts';
import { getFriendlyErrorMessage } from '../src/utils/friendlyErrors.ts';

const rootDir = process.cwd();
const readRepoFile = (relPath) =>
  fs.readFileSync(path.join(rootDir, relPath), 'utf8');

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      store.set(key, String(value));
    },
    removeItem(key) {
      store.delete(key);
    },
    size() {
      return store.size;
    },
  };
}

// ---------------------------------------------------------------------------
// 1. Firebase authDomain configuration & initialization invariants
// ---------------------------------------------------------------------------

test('resolveFirebaseAuthDomain falls back to default Firebase domain and normalizes custom domain', () => {
  assert.equal(DEFAULT_FIREBASE_AUTH_DOMAIN, 'jaystarbliss-studios.firebaseapp.com');
  assert.equal(resolveFirebaseAuthDomain(undefined), 'jaystarbliss-studios.firebaseapp.com');
  assert.equal(resolveFirebaseAuthDomain(''), 'jaystarbliss-studios.firebaseapp.com');
  assert.equal(resolveFirebaseAuthDomain('   '), 'jaystarbliss-studios.firebaseapp.com');
  assert.equal(resolveFirebaseAuthDomain('jaystarblissstudios.com'), 'jaystarblissstudios.com');
  assert.equal(
    resolveFirebaseAuthDomain('  https://jaystarblissstudios.com/__/auth/handler  '),
    'jaystarblissstudios.com'
  );
  assert.equal(
    resolveFirebaseAuthDomain('http://jaystarblissstudios.com/'),
    'jaystarblissstudios.com'
  );
});

test('src/lib/firebase.ts preserves project config, all 4 persistence tiers, and registers browserPopupRedirectResolver', () => {
  const src = readRepoFile('src/lib/firebase.ts');

  assert.match(src, /VITE_FIREBASE_AUTH_DOMAIN/);
  assert.match(src, /authDomain:\s*resolveFirebaseAuthDomain\(envAuthDomain\)/);
  assert.match(src, /projectId:\s*"jaystarbliss-studios"/);
  assert.match(src, /storageBucket:\s*"jaystarbliss-studios\.firebasestorage\.app"/);

  // All 4 persistence tiers preserved
  assert.match(src, /browserLocalPersistence/);
  assert.match(src, /indexedDBLocalPersistence/);
  assert.match(src, /browserSessionPersistence/);
  assert.match(src, /inMemoryPersistence/);

  // Critical for signInWithRedirect + getRedirectResult with initializeAuth
  assert.match(src, /popupRedirectResolver:\s*browserPopupRedirectResolver/);
});

// ---------------------------------------------------------------------------
// 2. Netlify reverse proxy configuration invariants
// ---------------------------------------------------------------------------

test('netlify.toml proxies /__/auth/* to Firebase Auth before SPA fallback while preserving existing rules', () => {
  const toml = readRepoFile('netlify.toml');

  // Secrets scanner allows public VITE_FIREBASE_AUTH_DOMAIN
  assert.match(toml, /SECRETS_SCAN_OMIT_KEYS\s*=\s*"[^"]*VITE_FIREBASE_AUTH_DOMAIN[^"]*"/);

  // Existing edge functions, legacy redirects, /index.html, and /api/* preserved
  assert.match(toml, /\[\[edge_functions\]\][\s\S]*path\s*=\s*"\/programs\/\*"/);
  assert.match(toml, /from\s*=\s*"https:\/\/jaystarbliss-studios\.name\.ng\/\*"/);
  assert.match(toml, /from\s*=\s*"\/index\.html"/);
  assert.match(toml, /from\s*=\s*"\/api\/\*"/);

  // /__/auth/* proxy rule exists with exact target, status 200, and force = true
  const authProxyMatch = toml.match(
    /\[\[redirects\]\]\s*\n\s*from\s*=\s*"\/__\/auth\/\*"\s*\n\s*to\s*=\s*"https:\/\/jaystarbliss-studios\.firebaseapp\.com\/__\/auth\/:splat"\s*\n\s*status\s*=\s*200\s*\n\s*force\s*=\s*true/
  );
  assert.ok(authProxyMatch, 'Expected exact /__/auth/* proxy rule with status 200 and force = true');

  // Catch-all SPA fallback exists AFTER the /__/auth/* proxy rule
  const spaFallbackIndex = toml.indexOf('from = "/*"');
  const authProxyIndex = toml.indexOf('from = "/__/auth/*"');
  const apiProxyIndex = toml.indexOf('from = "/api/*"');

  assert.ok(apiProxyIndex !== -1 && authProxyIndex !== -1 && spaFallbackIndex !== -1);
  assert.ok(
    authProxyIndex > apiProxyIndex,
    '/__/auth/* proxy should come after /api/* proxy'
  );
  assert.ok(
    authProxyIndex < spaFallbackIndex,
    '/__/auth/* proxy MUST appear before /* -> /index.html SPA fallback'
  );
});

// ---------------------------------------------------------------------------
// 3. SessionStorage redirect context preservation, validation, and TTL cleanup
// ---------------------------------------------------------------------------

test('saveGoogleRedirectContext / readGoogleRedirectContext / clearGoogleRedirectContext preserve valid same-origin context in sessionStorage', () => {
  const storage = createMemoryStorage();
  const baseTime = 1_750_000_000_000;

  const saved = saveGoogleRedirectContext(
    {
      portalMode: 'institute',
      instituteTab: 'school',
      returnTo: '/portal/school/billing?invoice=inv-123',
      programId: 'prog_robotics',
      programSlug: 'robotics-foundations',
    },
    storage,
    baseTime
  );

  assert.equal(saved?.portalMode, 'institute');
  assert.equal(saved?.instituteTab, 'school');
  assert.equal(saved?.returnTo, '/portal/school/billing?invoice=inv-123');
  assert.equal(saved?.programId, 'prog_robotics');
  assert.equal(saved?.programSlug, 'robotics-foundations');
  assert.equal(storage.size(), 1);

  const restored = readGoogleRedirectContext(storage, baseTime + 60_000);
  assert.deepEqual(restored, {
    portalMode: 'institute',
    instituteTab: 'school',
    returnTo: '/portal/school/billing?invoice=inv-123',
    programId: 'prog_robotics',
    programSlug: 'robotics-foundations',
    initiatedAt: baseTime,
  });

  clearGoogleRedirectContext(storage);
  assert.equal(readGoogleRedirectContext(storage, baseTime + 60_000), null);
  assert.equal(storage.size(), 0);
});

test('googleAuthRedirect rejects unsafe external returnTo URLs and auto-clears expired or malformed entries', () => {
  const storage = createMemoryStorage();
  const baseTime = 1_750_000_000_000;

  // Reject open-redirect attempts
  for (const badReturn of [
    'https://evil.example/phish',
    '//evil.example/phish',
    'javascript:alert(1)',
    'data:text/html,<h1>x</h1>',
  ]) {
    const saved = saveGoogleRedirectContext(
      {
        portalMode: 'client',
        instituteTab: 'staff',
        returnTo: badReturn,
      },
      storage,
      baseTime
    );
    assert.equal(saved?.returnTo, null, `Should reject unsafe returnTo: ${badReturn}`);
  }

  // Expired entry (> TTL) is rejected and automatically cleared
  saveGoogleRedirectContext(
    {
      portalMode: 'institute',
      instituteTab: 'staff',
      returnTo: '/portal/staff',
    },
    storage,
    baseTime
  );
  const expired = readGoogleRedirectContext(
    storage,
    baseTime + GOOGLE_REDIRECT_CONTEXT_TTL_MS + 1000
  );
  assert.equal(expired, null);
  assert.equal(storage.getItem(GOOGLE_REDIRECT_CONTEXT_KEY), null);

  // Malformed JSON is rejected and automatically cleared
  storage.setItem(GOOGLE_REDIRECT_CONTEXT_KEY, '{not-valid-json');
  assert.equal(readGoogleRedirectContext(storage, baseTime), null);
  assert.equal(storage.getItem(GOOGLE_REDIRECT_CONTEXT_KEY), null);

  // Tampered portalMode / instituteTab is rejected and cleared
  storage.setItem(
    GOOGLE_REDIRECT_CONTEXT_KEY,
    JSON.stringify({
      portalMode: 'super_admin_hack',
      instituteTab: 'staff',
      returnTo: '/admin',
      initiatedAt: baseTime,
    })
  );
  assert.equal(readGoogleRedirectContext(storage, baseTime), null);
  assert.equal(storage.getItem(GOOGLE_REDIRECT_CONTEXT_KEY), null);
});

// ---------------------------------------------------------------------------
// 4. Error mapping & friendly error classification
// ---------------------------------------------------------------------------

test('mapGoogleRedirectAuthError handles OAuth redirect failures cleanly without leaking internals', () => {
  assert.match(
    mapGoogleRedirectAuthError({ code: 'auth/redirect-cancelled-by-user' }),
    /cancelled/i
  );
  assert.match(
    mapGoogleRedirectAuthError({ code: 'auth/unauthorized-domain' }),
    /not authorized for this website domain/i
  );
  assert.match(
    mapGoogleRedirectAuthError({ code: 'auth/operation-not-allowed' }),
    /configuration issue/i
  );
  assert.match(
    mapGoogleRedirectAuthError({ message: 'Error 400: redirect_uri_mismatch' }),
    /configuration issue/i
  );
  assert.match(
    mapGoogleRedirectAuthError({ code: 'auth/account-exists-with-different-credential' }),
    /different sign-in method/i
  );
  assert.match(
    mapGoogleRedirectAuthError({ code: 'auth/network-request-failed' }),
    /internet connection/i
  );
  assert.match(
    mapGoogleRedirectAuthError({ code: 'auth/user-disabled' }),
    /disabled or suspended/i
  );
  assert.match(
    mapGoogleRedirectAuthError({ code: 'auth/missing-initial-state' }),
    /cookies are enabled/i
  );

  // Preserves explicit Jaystarbliss portal denial messages
  const portalMsg =
    'No active portal profile was found for this Google account. Please register first or contact an administrator.';
  assert.equal(mapGoogleRedirectAuthError(new Error(portalMsg)), portalMsg);

  // Shared friendlyErrors classifier also handles redirect codes
  assert.match(
    getFriendlyErrorMessage({ code: 'auth/unauthorized-domain' }),
    /temporarily unavailable on this domain/i
  );
  assert.match(
    getFriendlyErrorMessage({ code: 'auth/redirect-cancelled-by-user' }),
    /cancelled/i
  );
});

// ---------------------------------------------------------------------------
// 5. SecurePortalLogin.tsx redirect migration & regression invariants
// ---------------------------------------------------------------------------

test('SecurePortalLogin and AccountSignInMethods use full-page redirect auth without popup regression', () => {
  const src = readRepoFile('src/pages/SecurePortalLogin.tsx');
  const linkSrc = readRepoFile('src/components/portal/AccountSignInMethods.tsx');
  const authCtxSrc = readRepoFile('src/contexts/AuthContext.tsx');
  const authSvcSrc = readRepoFile('src/lib/unifiedAuthService.ts');
  const coreSrc = readRepoFile('api/_lib/unified-auth-core.ts');
  const backendSrc = readRepoFile('netlify/functions/unified-google-auth.ts');

  // Popup sign-in / linking removed from login and account settings
  assert.doesNotMatch(src, /\bsignInWithPopup\b/);
  assert.doesNotMatch(src, /\bbrowserPopupRedirectResolver\b/);
  assert.doesNotMatch(linkSrc, /\blinkWithPopup\b/);
  assert.doesNotMatch(linkSrc, /\breauthenticateWithPopup\b/);
  assert.doesNotMatch(linkSrc, /\bbrowserPopupRedirectResolver\b/);

  // Full-page redirect sign-in implemented
  assert.match(src, /\bsignInWithRedirect\b/);
  assert.match(src, /\bgetRedirectResult\b/);
  assert.match(src, /prompt:\s*'select_account'/);
  assert.match(src, /redirectHandledRef/);
  assert.match(src, /saveGoogleRedirectContext/);
  assert.match(src, /readGoogleRedirectContext/);
  assert.match(src, /clearGoogleRedirectContext/);
  assert.match(src, /saveGoogleRedirectIntent/);
  assert.match(src, /readGoogleRedirectIntent/);
  assert.match(src, /mapGoogleRedirectAuthError/);

  // Full-page redirect linking and reauthentication implemented
  assert.match(linkSrc, /\blinkWithRedirect\b/);
  assert.match(linkSrc, /\breauthenticateWithRedirect\b/);
  assert.match(linkSrc, /\bgetRedirectResult\b/);
  assert.match(linkSrc, /saveGoogleRedirectIntent/);

  // AuthContext defers resolution during active Google redirect handshake on /portal
  assert.match(authCtxSrc, /readGoogleRedirectIntent/);

  // Account verification, super-admin emails, role checks, and blocked-account enforcement preserved in unified auth layer
  assert.match(backendSrc, /johnrufai242@gmail\.com/);
  assert.match(backendSrc, /admin@jaystarbliss\.com/);
  assert.match(backendSrc, /admin@jaystarbliss-studios\.name\.ng/);
  assert.match(backendSrc, /contactEmail/);
  assert.match(backendSrc, /adminUid/);
  assert.match(backendSrc, /"parents"/);
  assert.match(backendSrc, /"tutors"/);
  assert.match(backendSrc, /"staff"/);
  const studentCoreSrc = readRepoFile('api/_lib/student-google-auth-core.ts');
  assert.match(coreSrc, /isAccountBlockedOrDisabled/);
  assert.match(studentCoreSrc, /DISABLED/);
  assert.match(studentCoreSrc, /SUSPENDED/);
  assert.match(studentCoreSrc, /BANNED/);

  // Non-Google login flows preserved
  assert.match(authSvcSrc, /signInWithEmailAndPassword/);
  assert.match(authSvcSrc, /signInWithCustomToken/);
  assert.match(src, /sendPasswordResetEmail/);
});

// ---------------------------------------------------------------------------
// 6. Operational documentation & env example invariants
// ---------------------------------------------------------------------------

test('docs/GOOGLE-OAUTH-REDIRECT-SETUP.md and .env.example document exact domains and redirect URIs', () => {
  const doc = readRepoFile('docs/GOOGLE-OAUTH-REDIRECT-SETUP.md');
  const envExample = readRepoFile('.env.example');

  assert.match(envExample, /VITE_FIREBASE_AUTH_DOMAIN=/);
  assert.match(doc, /https:\/\/jaystarblissstudios\.com\/__\/auth\/handler/);
  assert.match(doc, /https:\/\/jaystarbliss-studios\.firebaseapp\.com\/__\/auth\/handler/);
  assert.match(doc, /VITE_FIREBASE_AUTH_DOMAIN/);
  assert.match(doc, /jaystarblissstudios\.com/);
  assert.match(doc, /jaystarbliss-studios/);
});
