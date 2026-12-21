import assert from 'node:assert/strict';
import test from 'node:test';
import { FieldPath } from 'firebase-admin/firestore';

import {
  AUTHORITATIVE_PRIMARY_DATABASE_ID,
  DEFAULT_DATABASE_ID,
  InvalidDatabaseIdError,
  LEGACY_NAMED_DATABASE_ID,
  SECONDARY_REPLICA_DATABASE_ID,
  getActiveAdminDatabaseId,
  parseStrictDatabaseId,
  resolveRequestDatabaseId,
  runWithRequestDatabase,
} from '../api/_lib/firebase-admin.ts';

import {
  REPLICATION_CHECKPOINTS_COLLECTION,
  REPLICATION_CONFLICTS_COLLECTION,
  REPLICATION_DEAD_LETTER_COLLECTION,
  REPLICATION_LOCKS_COLLECTION,
  REPLICATION_LOCK_DOC_ID,
  REPLICATION_OUTBOX_COLLECTION,
  REPLICATION_STATE_COLLECTION,
  REPLICATION_STATE_DOC_ID,
  SYSTEM_REPLICATION_COLLECTIONS,
  applySingleReplicationEvent,
  classifyReplicationError,
  commitPrimaryAndReplicate,
  computeDocumentChecksum,
  detectProtectedFieldConflict,
  enqueueReplicationEvent,
  estimateReconciliationCost,
  getReplicationHealth,
  hashStudentAccessCodeServer,
  processReplicationOutboxBatch,
  redactSensitiveText,
  retryFailedReplicationEvents,
  runAccessIndexRebuildPage,
  runReconciliationPage,
  setReplicationPaused,
  validateReplicationTarget,
} from '../api/_lib/database-replication.ts';

import {
  ClientMirrorSyncBlockedError,
  runClientMirrorSync,
} from '../src/lib/databaseSync.ts';

import {
  SHA256_HEX_REGEX,
  buildClientAccessCodeHashes,
  buildStudentAccessIndexEntry,
  syncStudentAccessIndexEntryDetailed,
} from '../src/lib/studentAccessIndex.ts';

/**
 * In-memory Firestore Admin mock with read/write operation counters,
 * query/orderBy/startAfter/limit/count/getAll/runTransaction support,
 * and configurable fault injection for failure-path testing.
 */
function createMockAdminDb(label = 'mock') {
  const store = new Map(); // collectionName -> Map<docId, object>
  const metrics = {
    reads: 0,
    writes: 0,
    deletes: 0,
    countQueries: 0,
    readsByCollection: new Map(),
    writesByCollection: new Map(),
  };

  let faultHook = null; // (op: 'read'|'write'|'delete'|'query'|'count', col: string, id?: string) => Error | null

  const bumpRead = (col, n = 1) => {
    metrics.reads += n;
    metrics.readsByCollection.set(col, (metrics.readsByCollection.get(col) || 0) + n);
  };
  const bumpWrite = (col, n = 1) => {
    metrics.writes += n;
    metrics.writesByCollection.set(col, (metrics.writesByCollection.get(col) || 0) + n);
  };

  const getColMap = (name) => {
    if (!store.has(name)) store.set(name, new Map());
    return store.get(name);
  };

  const clone = (val) => (val === undefined ? undefined : JSON.parse(JSON.stringify(val)));

  const maybeThrow = (op, col, id) => {
    if (!faultHook) return;
    const err = faultHook(op, col, id);
    if (err) throw err;
  };

  const makeSnap = (col, id, data) => ({
    id,
    exists: data !== undefined,
    ref: makeDocRef(col, id),
    data: () => (data === undefined ? undefined : clone(data)),
  });

  const makeDocRef = (col, id) => ({
    id,
    path: `${col}/${id}`,
    _col: col,
    _id: id,
    async get() {
      maybeThrow('read', col, id);
      bumpRead(col, 1);
      const map = getColMap(col);
      return makeSnap(col, id, map.has(id) ? map.get(id) : undefined);
    },
    async set(data, opts) {
      maybeThrow('write', col, id);
      bumpWrite(col, 1);
      const map = getColMap(col);
      if (opts && opts.merge && map.has(id)) {
        map.set(id, { ...clone(map.get(id)), ...clone(data) });
      } else {
        map.set(id, clone(data));
      }
    },
    async delete() {
      maybeThrow('delete', col, id);
      metrics.deletes += 1;
      bumpWrite(col, 1);
      getColMap(col).delete(id);
    },
  });

  const matchesFilter = (docId, docData, f) => {
    const fieldVal = f.field === '__name__' ? docId : docData?.[f.field];
    switch (f.op) {
      case '==':
        return fieldVal === f.value;
      case '<=':
        return fieldVal <= f.value;
      case '<':
        return fieldVal < f.value;
      case '>=':
        return fieldVal >= f.value;
      case '>':
        return fieldVal > f.value;
      case 'in':
        return Array.isArray(f.value) && f.value.includes(fieldVal);
      default:
        return true;
    }
  };

  const makeQuery = (col, state = { filters: [], orderField: null, orderDir: 'asc', startAfterVal: undefined, limitN: null }) => {
    const evalRows = () => {
      const map = getColMap(col);
      let rows = Array.from(map.entries()).map(([id, data]) => ({ id, data }));
      for (const f of state.filters) {
        rows = rows.filter((r) => matchesFilter(r.id, r.data, f));
      }
      if (state.orderField) {
        const dir = state.orderDir === 'desc' ? -1 : 1;
        rows.sort((a, b) => {
          const av = state.orderField === '__name__' ? a.id : a.data?.[state.orderField];
          const bv = state.orderField === '__name__' ? b.id : b.data?.[state.orderField];
          if (av === bv) return 0;
          return av < bv ? -1 * dir : 1 * dir;
        });
      }
      if (state.startAfterVal !== undefined && state.orderField) {
        rows = rows.filter((r) => {
          const rv = state.orderField === '__name__' ? r.id : r.data?.[state.orderField];
          return state.orderDir === 'desc' ? rv < state.startAfterVal : rv > state.startAfterVal;
        });
      }
      if (typeof state.limitN === 'number') {
        rows = rows.slice(0, state.limitN);
      }
      return rows;
    };

    return {
      where(field, op, value) {
        const normalizedField = field === FieldPath.documentId() ? '__name__' : String(field);
        return makeQuery(col, {
          ...state,
          filters: [...state.filters, { field: normalizedField, op, value }],
        });
      },
      orderBy(field, dir = 'asc') {
        const isDocId = field === FieldPath.documentId() || (typeof field === 'object' && field !== null);
        return makeQuery(col, {
          ...state,
          orderField: isDocId ? '__name__' : String(field),
          orderDir: dir,
        });
      },
      startAfter(val) {
        return makeQuery(col, { ...state, startAfterVal: val });
      },
      limit(n) {
        return makeQuery(col, { ...state, limitN: n });
      },
      count() {
        return {
          async get() {
            maybeThrow('count', col);
            metrics.countQueries += 1;
            const rows = evalRows();
            return { data: () => ({ count: rows.length }) };
          },
        };
      },
      async get() {
        maybeThrow('query', col);
        const rows = evalRows();
        bumpRead(col, rows.length);
        const docs = rows.map((r) => makeSnap(col, r.id, r.data));
        return { empty: docs.length === 0, size: docs.length, docs };
      },
    };
  };

  return {
    label,
    store,
    metrics,
    setFault(fn) {
      faultHook = fn;
    },
    seed(col, id, data) {
      getColMap(col).set(id, clone(data));
    },
    peek(col, id) {
      const m = getColMap(col);
      return m.has(id) ? clone(m.get(id)) : undefined;
    },
    collection(col) {
      const base = makeQuery(col);
      return {
        ...base,
        doc(id) {
          return makeDocRef(col, id);
        },
      };
    },
    async getAll(...refs) {
      const snaps = [];
      for (const ref of refs) {
        snaps.push(await ref.get());
      }
      return snaps;
    },
    async runTransaction(fn) {
      const tx = {
        get: (ref) => ref.get(),
        set: (ref, data, opts) => ref.set(data, opts),
        delete: (ref) => ref.delete(),
      };
      return await fn(tx);
    },
  };
}

// ============================================================================
// A. INCREMENTAL REPLICATION TESTS
// ============================================================================
test('A. Incremental replication replicates only changed docs, ignores untouched collections, skips identical docs, and propagates deletions', async () => {
  const primary = createMockAdminDb('primary');
  const secondary = createMockAdminDb('secondary');

  // Seed unrelated collections that must NEVER be touched
  primary.seed('payments', 'pay_1', { amount: 50000 });
  primary.seed('schools', 'sch_1', { name: 'Oak Academy' });

  // 1. Create a student via commitPrimaryAndReplicate
  const createRes = await commitPrimaryAndReplicate({
    primaryDb: primary,
    secondaryDb: secondary,
    items: [
      {
        collection: 'students',
        documentId: 'stu_101',
        operation: 'create',
        data: { name: 'Ada Lovelace', schoolId: 'sch_1', updatedAt: '2026-06-01T10:00:00.000Z' },
      },
    ],
    actorUid: 'admin_1',
  });

  assert.equal(createRes.primaryCommitted, true);
  assert.equal(createRes.replicationStatus, 'synced');
  assert.equal(createRes.syncedCount, 1);
  assert.deepEqual(secondary.peek('students', 'stu_101')?.name, 'Ada Lovelace');
  assert.equal(primary.metrics.readsByCollection.get('payments') || 0, 0, 'Untouched payments collection had 0 reads');
  assert.equal(primary.metrics.readsByCollection.get('schools') || 0, 0, 'Untouched schools collection had 0 reads');

  // 2. Update only that document
  const updateRes = await commitPrimaryAndReplicate({
    primaryDb: primary,
    secondaryDb: secondary,
    items: [
      {
        collection: 'students',
        documentId: 'stu_101',
        operation: 'update',
        data: { name: 'Ada Lovelace', grade: 'JSS2', updatedAt: '2026-06-01T11:00:00.000Z' },
        merge: true,
      },
    ],
  });
  assert.equal(updateRes.replicationStatus, 'synced');
  assert.equal(secondary.peek('students', 'stu_101')?.grade, 'JSS2');

  // 3. Re-applying an identical document skips writing to secondary (0 secondary writes)
  const writesBefore = secondary.metrics.writes;
  const { event: dupEvent } = await enqueueReplicationEvent({
    primaryDb: primary,
    collection: 'students',
    documentId: 'stu_101',
    operation: 'update',
    sourceVersion: Date.now() + 999,
    checksum: computeDocumentChecksum(primary.peek('students', 'stu_101')),
  });
  const applyIdentical = await applySingleReplicationEvent({
    primaryDb: primary,
    secondaryDb: secondary,
    event: dupEvent,
  });
  assert.equal(applyIdentical.outcome, 'skipped_identical');
  assert.equal(secondary.metrics.writes, writesBefore, 'Identical doc must cause 0 secondary writes');

  // 4. Delete propagates deletion tombstone cleanly
  const delRes = await commitPrimaryAndReplicate({
    primaryDb: primary,
    secondaryDb: secondary,
    items: [{ collection: 'students', documentId: 'stu_101', operation: 'delete' }],
  });
  assert.equal(delRes.replicationStatus, 'synced');
  assert.equal(primary.peek('students', 'stu_101'), undefined);
  assert.equal(secondary.peek('students', 'stu_101'), undefined);
});

// ============================================================================
// B. IDEMPOTENCY TESTS
// ============================================================================
test('B. Idempotency: duplicate events deduplicate, re-apply is safe no-op, deleting already-deleted doc succeeds', async () => {
  const primary = createMockAdminDb('primary');
  const secondary = createMockAdminDb('secondary');

  primary.seed('users', 'u_1', { role: 'STUDENT', updatedAt: '2026-06-02T10:00:00.000Z' });
  const checksum = computeDocumentChecksum(primary.peek('users', 'u_1'));

  const first = await enqueueReplicationEvent({
    primaryDb: primary,
    collection: 'users',
    documentId: 'u_1',
    operation: 'update',
    sourceVersion: 1700000001000,
    checksum,
  });
  assert.equal(first.deduplicated, false);

  const duplicate = await enqueueReplicationEvent({
    primaryDb: primary,
    collection: 'users',
    documentId: 'u_1',
    operation: 'update',
    sourceVersion: 1700000001000,
    checksum,
  });
  assert.equal(duplicate.deduplicated, true);
  assert.equal(duplicate.event.eventId, first.event.eventId);

  const res1 = await applySingleReplicationEvent({ primaryDb: primary, secondaryDb: secondary, event: first.event });
  assert.equal(res1.outcome, 'applied');

  const res2 = await applySingleReplicationEvent({ primaryDb: primary, secondaryDb: secondary, event: first.event });
  assert.equal(res2.outcome, 'skipped_identical');

  // Delete an already-deleted document on secondary
  const { event: delEv } = await enqueueReplicationEvent({
    primaryDb: primary,
    collection: 'users',
    documentId: 'non_existent_user',
    operation: 'delete',
    sourceVersion: 1700000002000,
  });
  const delOutcome = await applySingleReplicationEvent({ primaryDb: primary, secondaryDb: secondary, event: delEv });
  assert.equal(delOutcome.outcome, 'already_deleted');
});

// ============================================================================
// C. FAILURE, QUOTA CIRCUIT-BREAKER, LEASE LOCK & CONFLICT TESTS
// ============================================================================
test('C1. Secondary unavailable queues pending without blocking primary; primary unavailable fails loudly', async () => {
  const primary = createMockAdminDb('primary');

  // Primary write succeeds even when secondary is null/unavailable
  const res = await commitPrimaryAndReplicate({
    primaryDb: primary,
    secondaryDb: null,
    items: [{ collection: 'students', documentId: 'stu_offline', operation: 'create', data: { name: 'Tunde' } }],
  });
  assert.equal(res.primaryCommitted, true);
  assert.equal(res.replicationStatus, 'pending_replication');
  assert.equal(res.pendingCount, 1);
  assert.equal(primary.peek('students', 'stu_offline')?.name, 'Tunde');

  // Primary failure throws loudly
  primary.setFault((op, col) => (op === 'write' && col === 'students' ? new Error('Primary down') : null));
  await assert.rejects(
    () =>
      commitPrimaryAndReplicate({
        primaryDb: primary,
        secondaryDb: null,
        items: [{ collection: 'students', documentId: 'stu_fail', operation: 'create', data: { name: 'Fail' } }],
      }),
    /Primary down/
  );
});

test('C2. Quota exhaustion halts batch immediately, enters cooldown (and auto-pauses on billing error), and preserves remaining queue', async () => {
  const primary = createMockAdminDb('primary');
  const secondary = createMockAdminDb('secondary');
  const now = 1_750_000_000_000;

  for (let i = 1; i <= 4; i++) {
    primary.seed('students', `s_${i}`, { name: `Student ${i}`, updatedAt: new Date(now).toISOString() });
    await enqueueReplicationEvent({
      primaryDb: primary,
      collection: 'students',
      documentId: `s_${i}`,
      operation: 'create',
      sourceVersion: now + i,
      nowMs: now,
    });
  }

  // Trigger daily quota error on 2nd secondary write
  let secWriteCalls = 0;
  secondary.setFault((op, col) => {
    if (op === 'write' && col === 'students') {
      secWriteCalls += 1;
      if (secWriteCalls === 2) {
        const e = new Error('RESOURCE_EXHAUSTED: Daily free tier quota exceeded');
        e.code = 8;
        return e;
      }
    }
    return null;
  });

  const batch1 = await processReplicationOutboxBatch({
    primaryDb: primary,
    secondaryDb: secondary,
    maxEvents: 10,
    nowFn: () => now,
  });
  assert.equal(batch1.completed, 1);
  assert.equal(batch1.haltedByQuota, true);
  assert.equal(batch1.quotaCategory, 'quota_daily');
  assert.equal(secWriteCalls, 2, 'Must stop immediately on first quota error instead of hammering remaining events');

  // Subsequent batch during cooldown skips immediately without hitting secondary
  const batchDuringCooldown = await processReplicationOutboxBatch({
    primaryDb: primary,
    secondaryDb: secondary,
    nowFn: () => now + 60_000,
  });
  assert.match(String(batchDuringCooldown.skippedReason || ''), /Quota cooldown/i);
  assert.equal(batchDuringCooldown.processed, 0);

  // Billing quota error must auto-pause replication
  secondary.setFault((op, col) => {
    if (op === 'write' && col === 'students') {
      return new Error('Billing account disabled / spending limit exceeded');
    }
    return null;
  });
  const afterCooldown = now + 20 * 60 * 1000;
  const batchBilling = await processReplicationOutboxBatch({
    primaryDb: primary,
    secondaryDb: secondary,
    nowFn: () => afterCooldown,
  });
  assert.equal(batchBilling.haltedByQuota, true);
  assert.equal(batchBilling.quotaCategory, 'quota_billing');
  const stateDoc = primary.peek(REPLICATION_STATE_COLLECTION, REPLICATION_STATE_DOC_ID);
  assert.equal(stateDoc.paused, true);
});

test('C3. Malformed events move to dead-letter, expired lease locks are reclaimed, and time budget stops cleanly', async () => {
  const primary = createMockAdminDb('primary');
  const secondary = createMockAdminDb('secondary');
  const now = 1_760_000_000_000;

  // Seed an expired lease lock from a crashed worker
  primary.seed(REPLICATION_LOCKS_COLLECTION, REPLICATION_LOCK_DOC_ID, {
    ownerId: 'crashed-worker',
    acquiredAt: new Date(now - 120_000).toISOString(),
    leaseUntil: now - 10_000,
  });

  // Seed a malformed event directly into replicationOutbox (system collection target)
  primary.seed(REPLICATION_OUTBOX_COLLECTION, 'bad_event_1', {
    eventId: 'bad_event_1',
    dedupeKey: 'bad_event_1',
    sourceDatabaseId: DEFAULT_DATABASE_ID,
    targetDatabaseId: LEGACY_NAMED_DATABASE_ID,
    collection: REPLICATION_OUTBOX_COLLECTION,
    documentId: 'loop',
    operation: 'create',
    sourceVersion: now,
    sourceUpdatedAt: new Date(now).toISOString(),
    createdAt: new Date(now).toISOString(),
    status: 'pending',
    attemptCount: 0,
    maxAttempts: 5,
    nextAttemptAt: now - 1000,
    lastError: null,
    lastErrorCategory: null,
    completedAt: null,
    checksum: null,
    tombstone: false,
  });

  const summary = await processReplicationOutboxBatch({
    primaryDb: primary,
    secondaryDb: secondary,
    nowFn: () => now,
  });
  assert.equal(summary.acquiredLock, true, 'Expired lease lock must be reclaimed safely');
  assert.equal(summary.deadLettered, 1, 'Malformed event targeting system collection must move to dead letter');
  assert.ok(primary.peek(REPLICATION_DEAD_LETTER_COLLECTION, 'bad_event_1'));

  // Active non-expired lock blocks overlapping worker
  primary.seed(REPLICATION_LOCKS_COLLECTION, REPLICATION_LOCK_DOC_ID, {
    ownerId: 'active-worker',
    acquiredAt: new Date(now).toISOString(),
    leaseUntil: now + 60_000,
  });
  const blocked = await processReplicationOutboxBatch({
    primaryDb: primary,
    secondaryDb: secondary,
    ownerId: 'second-worker',
    nowFn: () => now + 5_000,
  });
  assert.equal(blocked.acquiredLock, false);
  assert.match(String(blocked.skippedReason || ''), /lease/i);

  // Clear lock and verify time budget halts cleanly
  primary.store.get(REPLICATION_LOCKS_COLLECTION).delete(REPLICATION_LOCK_DOC_ID);
  for (let i = 1; i <= 5; i++) {
    primary.seed('students', `tb_${i}`, { name: `TB ${i}` });
    await enqueueReplicationEvent({
      primaryDb: primary,
      collection: 'students',
      documentId: `tb_${i}`,
      operation: 'create',
      sourceVersion: now + 100 + i,
      nowMs: now,
    });
  }
  let clock = now;
  const tbSummary = await processReplicationOutboxBatch({
    primaryDb: primary,
    secondaryDb: secondary,
    timeBudgetMs: 1000,
    nowFn: () => {
      clock += 600;
      return clock;
    },
  });
  assert.equal(tbSummary.haltedByTimeBudget, true);
  assert.ok(tbSummary.processed < 5, 'Time budget must halt before draining all 5 events');
});

test('C4. Protected-field conflict detection logs conflict record and respects conflict policy', async () => {
  const primary = createMockAdminDb('primary');
  const secondary = createMockAdminDb('secondary');

  primary.seed('payments', 'pay_conflict', {
    amountPaid: 10000,
    paymentStatus: 'PARTIALLY_PAID',
    updatedAt: '2026-06-01T10:00:00.000Z',
  });
  secondary.seed('payments', 'pay_conflict', {
    amountPaid: 25000,
    paymentStatus: 'PAID',
    updatedAt: '2026-06-01T12:00:00.000Z',
  });

  const conflictCheck = detectProtectedFieldConflict(
    primary.peek('payments', 'pay_conflict'),
    secondary.peek('payments', 'pay_conflict')
  );
  assert.equal(conflictCheck.hasConflict, true);
  assert.ok(conflictCheck.conflictingFields.includes('amountPaid'));

  const { event } = await enqueueReplicationEvent({
    primaryDb: primary,
    collection: 'payments',
    documentId: 'pay_conflict',
    operation: 'update',
    sourceVersion: Date.parse('2026-06-01T10:00:00.000Z'),
  });

  const preserved = await applySingleReplicationEvent({
    primaryDb: primary,
    secondaryDb: secondary,
    event,
    conflictPolicy: 'preserve_conflict_for_review',
  });
  assert.equal(preserved.outcome, 'conflict_preserved');
  assert.equal(secondary.peek('payments', 'pay_conflict').amountPaid, 25000, 'Preserve policy must not blindly overwrite newer protected fields');
  assert.ok(primary.store.get(REPLICATION_CONFLICTS_COLLECTION)?.size >= 1);
});

// ============================================================================
// D. DATABASE ROUTING & CONCURRENCY ISOLATION TESTS
// ============================================================================
test('D. Database routing isolates concurrent async requests and rejects invalid DB IDs strictly', async () => {
  assert.equal(AUTHORITATIVE_PRIMARY_DATABASE_ID, DEFAULT_DATABASE_ID);
  assert.equal(SECONDARY_REPLICA_DATABASE_ID, LEGACY_NAMED_DATABASE_ID);

  assert.throws(() => parseStrictDatabaseId('injected-db-id'), InvalidDatabaseIdError);
  assert.throws(
    () => resolveRequestDatabaseId({ 'X-Firebase-Database-Id': 'invalid/db' }, { strict: true }),
    InvalidDatabaseIdError
  );

  // Stress test 20 interleaved concurrent requests across async boundaries
  const tasks = Array.from({ length: 20 }, (_, i) => {
    const target = i % 2 === 0 ? DEFAULT_DATABASE_ID : LEGACY_NAMED_DATABASE_ID;
    return runWithRequestDatabase({ 'x-firebase-database-id': target }, async () => {
      await new Promise((r) => setTimeout(r, (i % 5) * 4));
      const observed1 = getActiveAdminDatabaseId();
      await new Promise((r) => setTimeout(r, ((20 - i) % 4) * 3));
      const observed2 = getActiveAdminDatabaseId();
      return { expected: target, observed1, observed2 };
    });
  });

  const results = await Promise.all(tasks);
  for (const r of results) {
    assert.equal(r.observed1, r.expected);
    assert.equal(r.observed2, r.expected);
  }
});

// ============================================================================
// E. STUDENT AUTH & ACCESS-DIRECTORY LIFECYCLE TESTS
// ============================================================================
test('E. Student access-index lifecycle: onboard, hash-only doc IDs, code rotation invalidation, rebuild, and primary-only fallback', async () => {
  const primary = createMockAdminDb('primary');
  const secondary = createMockAdminDb('secondary');

  // Onboard student + access index atomically on primary + replica
  const oldCode = 'JBS-OLD-9999';
  const oldHash = hashStudentAccessCodeServer(oldCode);
  assert.ok(SHA256_HEX_REGEX.test(oldHash));

  const onboardRes = await commitPrimaryAndReplicate({
    primaryDb: primary,
    secondaryDb: secondary,
    items: [
      {
        collection: 'individualStudents',
        documentId: 'stu_auth_1',
        operation: 'create',
        data: {
          name: 'Chidi Obi',
          username: 'chidi.obi',
          accessCode: oldCode,
          authEmail: 'stu_auth_1@student.jaystarbliss.local',
          active: true,
        },
      },
      {
        collection: 'studentAccessIndex',
        documentId: oldHash,
        operation: 'create',
        data: {
          studentDocId: 'stu_auth_1',
          authEmail: 'stu_auth_1@student.jaystarbliss.local',
          registrationType: 'individual',
          active: true,
        },
      },
    ],
  });
  assert.equal(onboardRes.replicationStatus, 'synced');
  assert.equal(secondary.peek('studentAccessIndex', oldHash)?.studentDocId, 'stu_auth_1');

  // Rotate access code: write new hash + delete old hash
  const newCode = 'JBS-NEW-7777';
  const newHash = hashStudentAccessCodeServer(newCode);
  const rotateRes = await commitPrimaryAndReplicate({
    primaryDb: primary,
    secondaryDb: secondary,
    items: [
      {
        collection: 'studentAccessIndex',
        documentId: newHash,
        operation: 'create',
        data: {
          studentDocId: 'stu_auth_1',
          authEmail: 'stu_auth_1@student.jaystarbliss.local',
          registrationType: 'individual',
          active: true,
        },
      },
      {
        collection: 'studentAccessIndex',
        documentId: oldHash,
        operation: 'delete',
      },
    ],
  });
  assert.equal(rotateRes.replicationStatus, 'synced');
  assert.equal(primary.peek('studentAccessIndex', oldHash), undefined);
  assert.equal(secondary.peek('studentAccessIndex', oldHash), undefined);
  assert.equal(secondary.peek('studentAccessIndex', newHash)?.active, true);

  // Server paginated rebuild restores access index from authoritative student records
  primary.seed('individualStudents', 'stu_rebuild_1', {
    name: 'Ngozi',
    username: 'ngozi.k',
    accessCode: 'JBS-REB-1234',
    authEmail: 'stu_rebuild_1@student.jaystarbliss.local',
    active: true,
  });
  const rebuildRes = await runAccessIndexRebuildPage({
    primaryDb: primary,
    secondaryDb: secondary,
    sourceCollection: 'individualStudents',
    pageSize: 50,
  });
  assert.equal(rebuildRes.completed, true);
  assert.ok(rebuildRes.indexedPrimary >= 2);
  const rebHash = hashStudentAccessCodeServer('JBS-REB-1234');
  assert.equal(primary.peek('studentAccessIndex', rebHash)?.studentDocId, 'stu_rebuild_1');
  assert.equal(secondary.peek('studentAccessIndex', rebHash)?.studentDocId, 'stu_rebuild_1');

  // Client zero-PII builder produces SHA-256 doc IDs only and rejects personal emails
  const hashes = await buildClientAccessCodeHashes('JBS-TEST-4321');
  assert.ok(hashes.length >= 1 && hashes.every((h) => SHA256_HEX_REGEX.test(h)));
  const builtEntry = await buildStudentAccessIndexEntry('s1', {
    accessCode: 'JBS-TEST-4321',
    username: 'ada.test',
    email: 'ada.personal@gmail.com',
    authEmail: 's1@student.jaystarbliss.local',
    active: true,
  });
  assert.ok(builtEntry);
  assert.equal(builtEntry.payload.studentDocId, 's1');
  assert.equal(builtEntry.payload.authEmail, 's1@student.jaystarbliss.local');
  assert.equal(JSON.stringify(builtEntry.payload).includes('ada.personal@gmail.com'), false);
  assert.equal(JSON.stringify(builtEntry.payload).includes('JBS-TEST-4321'), false);

  // When code is missing, syncStudentAccessIndexEntryDetailed returns honest failed status
  const missingCodeRes = await syncStudentAccessIndexEntryDetailed(null, null, 's_nocode', {});
  assert.equal(missingCodeRes.primarySynced, false);
  assert.equal(missingCodeRes.status, 'failed');

  // When secondary is unavailable during onboarding, primary index still commits and queues pending replication
  const primaryOnlyRes = await commitPrimaryAndReplicate({
    primaryDb: primary,
    secondaryDb: null,
    items: [
      {
        collection: 'studentAccessIndex',
        documentId: hashes[0],
        operation: 'create',
        data: { studentDocId: 's_offline', active: true },
      },
    ],
  });
  assert.equal(primaryOnlyRes.primaryCommitted, true);
  assert.equal(primaryOnlyRes.replicationStatus, 'pending_replication');
  assert.equal(primary.peek('studentAccessIndex', hashes[0])?.studentDocId, 's_offline');
});

// ============================================================================
// F. QUOTA PROTECTION & BOUNDED RECONCILIATION TESTS
// ============================================================================
test('F. Quota protection: client mirror blocked, cost estimate uses count() only, reconciliation strictly paginated & confirmation-gated', async () => {
  await assert.rejects(() => runClientMirrorSync({}), ClientMirrorSyncBlockedError);

  const primary = createMockAdminDb('primary');
  const secondary = createMockAdminDb('secondary');
  for (let i = 1; i <= 12; i++) {
    const id = `doc_${String(i).padStart(3, '0')}`;
    primary.seed('students', id, { name: `Student ${i}`, updatedAt: '2026-06-05T10:00:00.000Z' });
    if (i <= 5) {
      secondary.seed('students', id, { name: `Student ${i}`, updatedAt: '2026-06-05T10:00:00.000Z' });
    }
  }

  // Cost estimate uses ONLY count() aggregations (0 document reads)
  const readsBeforeEstimate = primary.metrics.reads + secondary.metrics.reads;
  const est = await estimateReconciliationCost({
    primaryDb: primary,
    secondaryDb: secondary,
    collections: ['students'],
  });
  assert.equal(primary.metrics.reads + secondary.metrics.reads, readsBeforeEstimate, 'Cost estimate must perform 0 doc reads');
  assert.equal(est.collections[0].primaryCount, 12);
  assert.equal(est.collections[0].secondaryCount, 5);
  assert.equal(est.totalEstimatedDocReads, 17);

  // Dry-run paginated reconciliation never mutates secondary and returns nextCursor
  const page1 = await runReconciliationPage({
    primaryDb: primary,
    secondaryDb: secondary,
    collection: 'students',
    pageSize: 6,
    dryRun: true,
  });
  assert.equal(page1.processedOnPage, 6);
  assert.equal(page1.identicalCount, 5);
  assert.deepEqual(page1.missingOnSecondary, ['doc_006']);
  assert.equal(page1.repairedCount, 0);
  assert.equal(page1.nextCursor, 'doc_006');
  assert.equal(page1.completed, false);
  assert.ok(primary.peek(REPLICATION_CHECKPOINTS_COLLECTION, page1.jobId));

  // Applying repairs without confirmReconciliation throws
  await assert.rejects(
    () =>
      runReconciliationPage({
        primaryDb: primary,
        secondaryDb: secondary,
        collection: 'students',
        pageSize: 6,
        applyRepairs: true,
        confirmReconciliation: false,
      }),
    /confirmReconciliation/
  );

  // Applying repairs with confirmation repairs missing doc on page 1
  const repairedPage1 = await runReconciliationPage({
    primaryDb: primary,
    secondaryDb: secondary,
    collection: 'students',
    pageSize: 6,
    applyRepairs: true,
    confirmReconciliation: true,
  });
  assert.equal(repairedPage1.repairedCount, 1);
  assert.equal(secondary.peek('students', 'doc_006')?.name, 'Student 6');

  // Health inspection is lightweight (uses count() + single state/lock docs)
  await setReplicationPaused({ primaryDb: primary, paused: true, reason: 'maintenance', actorUid: 'admin_1' });
  const health = await getReplicationHealth({ primaryDb: primary, secondaryDb: secondary });
  assert.equal(health.paused, true);
  assert.equal(health.primary.available, true);
  assert.equal(health.secondary.available, true);

  // Retry failed helper re-queues dead-letter events cleanly
  primary.seed(REPLICATION_DEAD_LETTER_COLLECTION, 'dl_1', {
    eventId: 'dl_1',
    dedupeKey: 'dl_1',
    collection: 'students',
    documentId: 'doc_007',
    operation: 'create',
    status: 'dead_letter',
    attemptCount: 5,
    maxAttempts: 5,
  });
  const retried = await retryFailedReplicationEvents({ primaryDb: primary, includeDeadLetter: true });
  assert.equal(retried.requeued, 1);
  assert.equal(retried.fromDeadLetter, 1);
  assert.equal(primary.peek(REPLICATION_OUTBOX_COLLECTION, 'dl_1')?.status, 'pending');
});

// ============================================================================
// G. SECURITY & SECRET REDACTION TESTS
// ============================================================================
test('G. Security: raw access codes/JWTs redacted from errors, system collections blocked as targets, error classification accurate', () => {
  const rawErr =
    'Failed login for accessCode=JBS-SECRET-9921 password="MySecret123" token=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig12345';
  const clean = redactSensitiveText(rawErr);
  assert.equal(clean.includes('JBS-SECRET-9921'), false);
  assert.equal(clean.includes('MySecret123'), false);
  assert.equal(clean.includes('eyJhbGciOiJIUzI1NiJ9'), false);
  assert.ok(clean.includes('[REDACTED'));

  // System replication collections must NEVER be accepted as replication targets (prevents infinite loops)
  for (const sysCol of SYSTEM_REPLICATION_COLLECTIONS) {
    const check = validateReplicationTarget(sysCol, 'any_doc');
    assert.equal(check.valid, false, `System collection ${sysCol} must be rejected`);
  }

  // Path traversal or malformed doc IDs rejected
  assert.equal(validateReplicationTarget('students', '../secrets').valid, false);
  assert.equal(validateReplicationTarget('students', 'a/b').valid, false);
  assert.equal(validateReplicationTarget('students', 'valid_doc_1').valid, true);

  // Error classifier distinguishes quota/unavailable/permission/network
  assert.equal(classifyReplicationError({ code: 8, message: 'Quota exceeded' }).category, 'quota_daily');
  assert.equal(classifyReplicationError({ message: 'Billing disabled' }).category, 'quota_billing');
  assert.equal(classifyReplicationError({ code: 14, message: 'UNAVAILABLE' }).category, 'unavailable');
  assert.equal(classifyReplicationError({ code: 7, message: 'PERMISSION_DENIED' }).category, 'permission');
  assert.equal(classifyReplicationError({ message: 'ECONNRESET timeout' }).category, 'network');
});
