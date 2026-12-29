import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_DATABASE_ID,
  LEGACY_NAMED_DATABASE_ID,
  AUTHORITATIVE_PRIMARY_DATABASE_ID,
  SECONDARY_REPLICA_DATABASE_ID,
  ACTIVE_DB_STORAGE_KEY,
  READ_CACHE_PREFIX,
  isValidDatabaseId,
  normalizeClientDatabaseId,
  getActiveDatabaseId,
  getStandbyDatabaseId,
  setActiveDatabaseId,
  getDatabaseHeaders,
  isUsingFailoverStandbyDatabase,
} from '../src/lib/firebase.ts';

import {
  normalizeDatabaseId as normalizeAdminDatabaseId,
  applyRequestDatabaseHeader,
  getActiveAdminDatabaseId,
  resolveRequestDatabaseId,
  InvalidDatabaseIdError,
  runWithRequestDatabase,
} from '../api/_lib/firebase-admin.ts';

import {
  ALL_SYNC_COLLECTIONS,
  ClientMirrorSyncBlockedError,
  deepEqualDocs,
  extractDocTimestampMillis,
  getCollectionsForGroups,
  isQuotaError,
  mergeNonDestructive,
  planCollectionSync,
  runClientMirrorSync,
} from '../src/lib/databaseSync.ts';

import {
  cachedRead,
  clearAllReadCaches,
} from '../src/lib/firestoreReadCache.ts';

function installMockWindow() {
  const localMap = new Map();
  const sessionMap = new Map();
  let reloads = 0;

  const makeStorage = (map) => ({
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    key: (i) => Array.from(map.keys())[i] ?? null,
    get length() {
      return map.size;
    },
  });

  globalThis.window = {
    localStorage: makeStorage(localMap),
    sessionStorage: makeStorage(sessionMap),
    location: {
      reload: () => {
        reloads += 1;
      },
    },
  };

  return { localMap, sessionMap, getReloads: () => reloads };
}

test('client database ID validation and switching persists, clears caches, and never alters primary authority', () => {
  const mock = installMockWindow();
  assert.equal(isValidDatabaseId(DEFAULT_DATABASE_ID), true);
  assert.equal(isValidDatabaseId(LEGACY_NAMED_DATABASE_ID), true);
  assert.equal(isValidDatabaseId('unknown-db'), false);
  assert.equal(normalizeClientDatabaseId('unknown-db'), DEFAULT_DATABASE_ID);
  assert.equal(normalizeClientDatabaseId(LEGACY_NAMED_DATABASE_ID), LEGACY_NAMED_DATABASE_ID);
  assert.equal(AUTHORITATIVE_PRIMARY_DATABASE_ID, DEFAULT_DATABASE_ID);
  assert.equal(SECONDARY_REPLICA_DATABASE_ID, LEGACY_NAMED_DATABASE_ID);

  mock.sessionMap.set('jaystar_banner_cache_v1', 'stale');
  mock.sessionMap.set(`${READ_CACHE_PREFIX}(default)::catalog_programs_v1`, 'stale-prog');
  mock.sessionMap.set('unrelated_key', 'keep');

  setActiveDatabaseId(LEGACY_NAMED_DATABASE_ID, true);
  assert.equal(mock.localMap.get(ACTIVE_DB_STORAGE_KEY), LEGACY_NAMED_DATABASE_ID);
  assert.equal(getActiveDatabaseId(), LEGACY_NAMED_DATABASE_ID);
  assert.equal(getStandbyDatabaseId(), DEFAULT_DATABASE_ID);
  assert.equal(isUsingFailoverStandbyDatabase(), true);
  assert.equal(AUTHORITATIVE_PRIMARY_DATABASE_ID, DEFAULT_DATABASE_ID);
  assert.equal(getDatabaseHeaders()['X-Firebase-Database-Id'], LEGACY_NAMED_DATABASE_ID);
  assert.equal(mock.getReloads(), 1);
  assert.equal(mock.sessionMap.has('jaystar_banner_cache_v1'), false);
  assert.equal(mock.sessionMap.has(`${READ_CACHE_PREFIX}(default)::catalog_programs_v1`), false);
  assert.equal(mock.sessionMap.get('unrelated_key'), 'keep');

  setActiveDatabaseId(DEFAULT_DATABASE_ID, false);
  assert.equal(getActiveDatabaseId(), DEFAULT_DATABASE_ID);
  assert.equal(getStandbyDatabaseId(), LEGACY_NAMED_DATABASE_ID);
  assert.equal(isUsingFailoverStandbyDatabase(), false);
  assert.equal(mock.getReloads(), 1);
});

test('admin database header routing isolates concurrent requests and rejects invalid IDs in strict mode', async () => {
  assert.equal(normalizeAdminDatabaseId(LEGACY_NAMED_DATABASE_ID), LEGACY_NAMED_DATABASE_ID);
  assert.equal(normalizeAdminDatabaseId('bogus-db'), DEFAULT_DATABASE_ID);

  assert.throws(
    () => resolveRequestDatabaseId({ 'X-Firebase-Database-Id': 'bogus-db' }, { strict: true }),
    InvalidDatabaseIdError
  );

  // Concurrent async requests targeting different DBs must never leak across await boundaries
  const [resDefault, resLegacy] = await Promise.all([
    runWithRequestDatabase({ 'X-Firebase-Database-Id': DEFAULT_DATABASE_ID }, async () => {
      await new Promise((r) => setTimeout(r, 20));
      return getActiveAdminDatabaseId();
    }),
    runWithRequestDatabase({ 'x-firebase-database-id': LEGACY_NAMED_DATABASE_ID }, async () => {
      await new Promise((r) => setTimeout(r, 5));
      return getActiveAdminDatabaseId();
    }),
  ]);
  assert.equal(resDefault, DEFAULT_DATABASE_ID);
  assert.equal(resLegacy, LEGACY_NAMED_DATABASE_ID);

  assert.equal(
    applyRequestDatabaseHeader({ 'X-Firebase-Database-Id': DEFAULT_DATABASE_ID }),
    DEFAULT_DATABASE_ID
  );
  assert.equal(getActiveAdminDatabaseId(), DEFAULT_DATABASE_ID);
});

test('sync collection registry covers core billing, identity, exam, and coding lab collections', () => {
  for (const required of [
    'users',
    'students',
    'individualStudents',
    'schools',
    'payments',
    'billingSubscriptions',
    'programme_enrollments',
    'enrollment_requests',
    'programs',
    'jdiExams',
    'jdiExamAttempts',
    'codingLabProgress',
    'settings',
  ]) {
    assert.ok(ALL_SYNC_COLLECTIONS.includes(required), `Missing required collection: ${required}`);
  }
  const billingOnly = getCollectionsForGroups(['billing']);
  assert.ok(billingOnly.includes('payments'));
  assert.ok(!billingOnly.includes('jdiExams'));
});

test('planCollectionSync handles missing, identical, newer, equal-timestamp merge, and directions', () => {
  assert.equal(
    deepEqualDocs({ a: 1, b: { seconds: 100, nanoseconds: 0 } }, { b: { _seconds: 100, _nanoseconds: 0 }, a: 1 }),
    true
  );
  assert.equal(extractDocTimestampMillis({ paidAt: '2026-05-01T10:00:00.000Z' }), Date.parse('2026-05-01T10:00:00.000Z'));

  const merged = mergeNonDestructive(
    { name: 'Ada', phone: '', meta: { school: 'Oak' } },
    { name: 'Ada', phone: '0801234', parentId: 'p1', meta: { grade: '5' } }
  );
  assert.deepEqual(merged, { name: 'Ada', phone: '0801234', parentId: 'p1', meta: { school: 'Oak', grade: '5' } });

  const defMap = new Map([
    ['only-def', { v: 1 }],
    ['same', { name: 'Same', updatedAt: 1000000000000 }],
    ['older-def', { status: 'PENDING', updatedAt: 1700000000000 }],
    ['newer-def', { status: 'PAID', updatedAt: 1800000000000 }],
    ['conflict', { name: 'Kemi', email: '', extraDef: true }],
  ]);
  const legMap = new Map([
    ['only-leg', { v: 2 }],
    ['same', { updatedAt: 1000000000000, name: 'Same' }],
    ['older-def', { status: 'PAID', updatedAt: 1750000000000 }],
    ['newer-def', { status: 'PENDING', updatedAt: 1700000000000 }],
    ['conflict', { name: 'Kemi', email: 'kemi@example.com', extraLeg: true }],
  ]);

  const both = planCollectionSync(defMap, legMap, 'both');
  assert.equal(both.identicalCount, 1);
  assert.equal(both.mergedCount, 1);
  assert.deepEqual(both.toDefault.map((w) => w.id).sort(), ['conflict', 'older-def', 'only-leg']);
  assert.deepEqual(both.toLegacy.map((w) => w.id).sort(), ['conflict', 'newer-def', 'only-def']);

  const mergedConflict = both.toDefault.find((w) => w.id === 'conflict');
  assert.equal(mergedConflict.data.email, 'kemi@example.com');
  assert.equal(mergedConflict.data.extraDef, true);
  assert.equal(mergedConflict.data.extraLeg, true);

  const pushOnly = planCollectionSync(defMap, legMap, 'default-to-legacy');
  assert.equal(pushOnly.toDefault.length, 0);
  assert.ok(pushOnly.toLegacy.length > 0);
});

test('runClientMirrorSync is permanently blocked with ClientMirrorSyncBlockedError to protect quota', async () => {
  assert.equal(isQuotaError({ code: 'resource-exhausted' }), true);
  await assert.rejects(
    () =>
      runClientMirrorSync({
        defaultDb: { id: 'A' },
        legacyDb: { id: 'B' },
        direction: 'both',
        collections: ['users'],
        collectionFn: () => ({}),
        docFn: () => ({}),
        getDocsFn: async () => ({ docs: [] }),
        writeBatchFn: () => ({ set: () => {}, commit: async () => {} }),
      }),
    (err) => err instanceof ClientMirrorSyncBlockedError && err.code === 'CLIENT_MIRROR_SYNC_DISABLED'
  );
});

test('cachedRead scopes entries by database ID, deduplicates concurrent requests, and clears on DB switch', async () => {
  installMockWindow();
  clearAllReadCaches();

  let fetchCount = 0;
  const fetcher = async () => {
    fetchCount += 1;
    await new Promise((r) => setTimeout(r, 15));
    return { val: `db-${fetchCount}` };
  };

  setActiveDatabaseId(DEFAULT_DATABASE_ID, false);
  const [a, b] = await Promise.all([
    cachedRead('programs_test', 60_000, fetcher),
    cachedRead('programs_test', 60_000, fetcher),
  ]);
  assert.equal(fetchCount, 1);
  assert.deepEqual(a, b);

  // Repeat read hits cache
  const c = await cachedRead('programs_test', 60_000, fetcher);
  assert.equal(fetchCount, 1);
  assert.deepEqual(c, a);

  // Different DB ID bypasses the other DB's cache
  const d = await cachedRead('programs_test', 60_000, fetcher, { dbId: LEGACY_NAMED_DATABASE_ID });
  assert.equal(fetchCount, 2);
  assert.notEqual(d.val, a.val);

  // Switching DB clears in-memory cache automatically
  setActiveDatabaseId(LEGACY_NAMED_DATABASE_ID, false);
  const e = await cachedRead('programs_test', 60_000, fetcher);
  assert.equal(fetchCount, 3);
  assert.notEqual(e.val, d.val);
});

test('student login, server database sync, admin UI, and exam delivery prevent quota blowups', async () => {
  const { readFileSync } = await import('node:fs');

  const portalLoginFn = readFileSync(new URL('../netlify/functions/portal-access-login.ts', import.meta.url), 'utf8');
  assert.ok(portalLoginFn.includes('studentAccessIndex'), 'portal-access-login must do O(1) studentAccessIndex lookup');
  assert.ok(portalLoginFn.includes('QUOTA_EXHAUSTED'), 'portal-access-login must distinguish Firestore quota exhaustion');
  assert.ok(!portalLoginFn.includes('Step 5:'), 'portal-access-login must not run unbounded Step 5 full collection scans');

  const secureLoginPage = readFileSync(new URL('../src/pages/SecurePortalLogin.tsx', import.meta.url), 'utf8');
  const unifiedAuthService = readFileSync(new URL('../src/lib/unifiedAuthService.ts', import.meta.url), 'utf8');
  assert.ok(secureLoginPage.includes('getDatabaseHeaders'), 'SecurePortalLogin must pass X-Firebase-Database-Id');
  assert.ok(unifiedAuthService.includes('getStandbyFirestore'), 'unifiedAuthService must fail over to standby DB on index lookup');
  assert.ok(!secureLoginPage.includes('limit(300)'), 'SecurePortalLogin must not fall back to 300-doc client broad scans');

  const adminSyncFn = readFileSync(new URL('../netlify/functions/admin-database-sync.ts', import.meta.url), 'utf8');
  assert.ok(adminSyncFn.includes('FULL_MIRROR_DISABLED'), 'admin-database-sync must block legacy full mirror action');
  assert.ok(adminSyncFn.includes('process_outbox'));
  assert.ok(adminSyncFn.includes('reconcile_page'));
  assert.ok(adminSyncFn.includes('rebuild_student_access_index'));
  assert.ok(adminSyncFn.includes('"status"') || adminSyncFn.includes("'status'"));

  const adminSettingsPage = readFileSync(new URL('../src/pages/admin/AdminSettings.tsx', import.meta.url), 'utf8');
  assert.ok(!adminSettingsPage.includes('runClientMirrorSync'), 'AdminSettings must never invoke browser full-collection mirror sync');
  assert.ok(!adminSettingsPage.includes('Two-Way Mirror Sync'), 'AdminSettings must not expose legacy Two-Way Mirror Sync button');

  const jdiExamsFn = readFileSync(new URL('../netlify/functions/jdi-examinations.ts', import.meta.url), 'utf8');
  assert.ok(jdiExamsFn.includes('loadCachedExamCatalog'), 'jdi-examinations must cache exam catalogs per DB');
  assert.ok(jdiExamsFn.includes('QUOTA_EXHAUSTED'), 'jdi-examinations must surface quota exhaustion cleanly');
});


