#!/usr/bin/env node
/**
 * Idempotent Legacy Schedule Time-Zone & Conflict Slot-Lock Migration Script.
 *
 * Safely inspects existing `classSchedules` documents and:
 * 1. Interprets legacy schedules missing `scheduleTimeZone`/`startAt`/`endAt`
 *    strictly in `Africa/Lagos` (never the operator's local system time zone),
 *    preserving the exact original instant and legacy `date`/`startTime`/`endTime` fields.
 * 2. Indexes active future schedules into `tutorScheduleSlots` for transactional
 *    concurrency-safe conflict detection.
 * 3. Flags any ambiguous/malformed or overlapping future schedules for admin review
 *    WITHOUT erasing or rewriting completed historical classes or attendance records.
 *
 * Usage:
 *   npx tsx scripts/migrate-schedules-timezone-conflicts.mjs           # Dry-run (default, zero writes)
 *   npx tsx scripts/migrate-schedules-timezone-conflicts.mjs --apply   # Apply idempotent migration
 *   npx tsx scripts/migrate-schedules-timezone-conflicts.mjs --limit=500 --apply
 */

import { scanAndBackfillLegacySchedules } from '../api/_lib/schedule-conflict-service';
import { getAdminDb } from '../api/_lib/firebase-admin';

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const limitArg = args.find((a) => a.startsWith('--limit='));
  const maxDocs = limitArg ? Math.max(1, Math.min(2000, Number(limitArg.split('=')[1]) || 500)) : 500;

  console.log('===================================================================');
  console.log(' Jaystarbliss Studios — Schedule Time-Zone & Conflict Migration');
  console.log(` Mode:  ${apply ? 'APPLY (writing idempotent updates)' : 'DRY-RUN (read-only preview)'}`);
  console.log(` Limit: ${maxDocs} schedule documents`);
  console.log('===================================================================');

  const db = getAdminDb();
  const report = await scanAndBackfillLegacySchedules(db, {
    dryRun: !apply,
    limit: maxDocs,
    actor: {
      uid: 'cli-migration-script',
      name: 'CLI Schedule Migration Script',
      role: 'SUPER_ADMIN',
    },
  });

  console.log('\nMigration Report:');
  console.log(JSON.stringify(report, null, 2));

  if (!apply) {
    console.log('\nDry-run complete. Re-run with --apply to persist changes.');
  } else {
    console.log('\nIdempotent migration applied successfully.');
  }
}

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
