/**
 * Safe Diagnostic & Optional Non-Destructive Repair Script for Parent Billing Records.
 *
 * Default mode is strictly READ-ONLY (dry-run). No Firestore documents are modified
 * unless `--apply` is explicitly supplied on the command line.
 *
 * Usage:
 *   npx tsx scripts/audit-parent-billing-records.ts --email=parent@example.com
 *   npx tsx scripts/audit-parent-billing-records.ts --parentId=<uid>
 *   npx tsx scripts/audit-parent-billing-records.ts --email=parent@example.com --apply
 *
 * Prerequisites:
 *   Set FIREBASE_SERVICE_ACCOUNT_JSON or GOOGLE_APPLICATION_CREDENTIALS in your environment.
 */

import { adminDb, hasAdminDb } from '../api/_lib/firebase-admin';
import {
  computeParentBillingTotals,
  filterGenuinePendingParentEnrollmentRequests,
  isNonBillableOrHistoricalProgramme,
  mergeNonEmptyStudentDocs,
  resolveStudentCanonicalBillingItems,
} from '../api/_lib/parent-billing-resolver';
import {
  classifyProgrammeBillingSource,
  isSuccessfulPaymentRecord,
  resolveCatalogProgramFee,
} from '../api/_lib/billing-responsibility';
import {
  buildStudentRenewalAlignmentPatch,
  dedupeAndFilterParentChildren,
  extractBestStudentName,
  isGhostOrNamelessStudentRecord,
  normalizeRenewalAlignmentDate,
  shouldAlignBillingSubscriptionRecord,
  shouldAlignProgrammeEnrollmentRecord,
} from '../api/_lib/billing-account-hygiene';

function parseArgs(argv: string[]) {
  const args: { email?: string; parentId?: string; apply: boolean; limit: number; alignPaidThrough?: string } = {
    apply: false,
    limit: 50,
  };
  for (const raw of argv) {
    if (raw === '--apply') args.apply = true;
    else if (raw.startsWith('--email=')) args.email = raw.slice('--email='.length).trim().toLowerCase();
    else if (raw.startsWith('--parentId=')) args.parentId = raw.slice('--parentId='.length).trim();
    else if (raw.startsWith('--align-paid-through=')) {
      args.alignPaidThrough = raw.slice('--align-paid-through='.length).trim();
    } else if (raw.startsWith('--limit=')) {
      const n = Number(raw.slice('--limit='.length));
      if (Number.isFinite(n) && n > 0) args.limit = Math.min(500, Math.round(n));
    }
  }
  return args;
}

async function auditParentAccount(parentUid: string, catalogById: Map<string, any>, catalogByTitle: Map<string, any>, apply: boolean) {
  const [userSnap, parentDocSnap] = await Promise.all([
    adminDb.collection('users').doc(parentUid).get().catch(() => null),
    adminDb.collection('parents').doc(parentUid).get().catch(() => null),
  ]);
  const parentUser = userSnap?.exists ? userSnap.data() || {} : {};
  const parentProfile = parentDocSnap?.exists ? parentDocSnap.data() || {} : {};
  const parentEmail = String(parentUser.email || parentProfile.email || '').trim().toLowerCase();
  const parentName = String(parentUser.fullName || parentUser.name || parentProfile.fullName || parentUid);

  const queries: Promise<any>[] = [
    adminDb.collection('students').where('parentId', '==', parentUid).limit(100).get().catch(() => ({ docs: [] })),
    adminDb.collection('students').where('parentUid', '==', parentUid).limit(100).get().catch(() => ({ docs: [] })),
    adminDb.collection('students').where('parentUserId', '==', parentUid).limit(100).get().catch(() => ({ docs: [] })),
    adminDb.collection('students').where('guardianId', '==', parentUid).limit(100).get().catch(() => ({ docs: [] })),
    adminDb.collection('individualStudents').where('parentId', '==', parentUid).limit(100).get().catch(() => ({ docs: [] })),
    adminDb.collection('individualStudents').where('parentUid', '==', parentUid).limit(100).get().catch(() => ({ docs: [] })),
    adminDb.collection('individualStudents').where('parentUserId', '==', parentUid).limit(100).get().catch(() => ({ docs: [] })),
    adminDb.collection('individualStudents').where('guardianId', '==', parentUid).limit(100).get().catch(() => ({ docs: [] })),
  ];
  if (parentEmail) {
    queries.push(
      adminDb.collection('students').where('parentEmail', '==', parentEmail).limit(100).get().catch(() => ({ docs: [] })),
      adminDb.collection('individualStudents').where('parentEmail', '==', parentEmail).limit(100).get().catch(() => ({ docs: [] }))
    );
  }
  const snaps = await Promise.all(queries);
  const childCandidates: Array<{ docId: string; data: Record<string, any>; sourceCollection?: string }> = [];
  const ghostStubDocs: Array<{ col: string; id: string; programName: string }> = [];
  for (const snap of snaps) {
    for (const d of snap.docs || []) {
      const raw = d.data() || {};
      const col = d.ref?.parent?.id || 'students';
      if (isGhostOrNamelessStudentRecord(raw) || !extractBestStudentName(raw)) {
        ghostStubDocs.push({
          col,
          id: d.id,
          programName: String(raw.programName || raw.programTitle || 'Unknown'),
        });
      }
      childCandidates.push({ docId: d.id, data: raw, sourceCollection: col });
    }
  }
  const children = dedupeAndFilterParentChildren(childCandidates, {
    parentUid,
    parentEmail,
    mergeDocs: mergeNonEmptyStudentDocs,
  });
  const childIds = children.map((c) => c.id);

  // Load programme_enrollments, billingSubscriptions, enrollment_requests, payments
  const [peSnap, reqSnap, paySnap] = await Promise.all([
    adminDb.collection('programme_enrollments').where('parentId', '==', parentUid).limit(100).get().catch(() => ({ docs: [] })),
    adminDb.collection('enrollment_requests').where('parentId', '==', parentUid).limit(100).get().catch(() => ({ docs: [] })),
    adminDb.collection('payments').where('parentId', '==', parentUid).limit(200).get().catch(() => ({ docs: [] })),
  ]);

  const programmeEnrollments = (peSnap.docs || []).map((d: any) => ({ id: d.id, ...(d.data() || {}) }));
  const enrollmentRequests = (reqSnap.docs || []).map((d: any) => ({ id: d.id, ...(d.data() || {}) }));
  const payments = (paySnap.docs || []).map((d: any) => ({ id: d.id, ...(d.data() || {}) }));

  const lookupCatalogFee = (progId?: string, progName?: string, mode?: string) => {
    const hit =
      (progId ? catalogById.get(String(progId)) : null) ||
      (progName ? catalogByTitle.get(String(progName).trim().toLowerCase()) : null) ||
      null;
    return resolveCatalogProgramFee(hit, mode);
  };

  const nowMs = Date.now();
  const feeItems: any[] = [];
  const findings: string[] = [];

  for (const ghost of ghostStubDocs) {
    findings.push(
      `[NAMELESS_GHOST_STUB] ${ghost.col}/${ghost.id} (programme="${ghost.programName}") has no student name and is filtered out by canonical hygiene.`
    );
  }

  for (const child of children) {
    const childPEs = programmeEnrollments.filter((pe) => {
      const sid = String(pe.studentDocId || pe.studentId || pe.studentUid || '').trim();
      return sid && (sid === child.id || sid === String(child.firebaseUid || ''));
    });

    if (child.endDate && child.nextDueDate) {
      const endMs = new Date(child.endDate).getTime();
      const dueMs = new Date(child.nextDueDate).getTime();
      if (Number.isFinite(endMs) && endMs < nowMs && Number.isFinite(dueMs) && dueMs > nowMs) {
        findings.push(
          `[METADATA_ANOMALY] Child "${child.fullName || child.id}" has past endDate (${child.endDate}) alongside future nextDueDate (${child.nextDueDate}).`
        );
      }
    }

    const canonical = resolveStudentCanonicalBillingItems({
      child,
      programmeEnrollments: childPEs,
      catalogLookup: lookupCatalogFee,
      now: new Date(nowMs),
    });

    for (const item of canonical.parentPayableItems) {
      if (classifyProgrammeBillingSource(item, child) !== 'PARENT_FUNDED') continue;
      feeItems.push({
        childId: child.id,
        childName: child.fullName || child.name || child.id,
        programId: item.programId,
        programName: item.programName,
        contractAmount: Number(item.contractAmount ?? item.agreedFee ?? 0),
        agreedFee: Number(item.agreedFee ?? item.contractAmount ?? 0),
        amount: Number(item.amount ?? item.remainingBalance ?? 0),
        amountPaid: Number(item.amountPaid ?? 0),
        status: String(item.status || (Number(item.amount || 0) <= 0 ? 'PAID' : 'DUE')),
      });
    }

    if (canonical.parentPayableItems.length === 0 && !isNonBillableOrHistoricalProgramme(child, { nowMs, child })) {
      findings.push(
        `[NO_ACTIVE_PROGRAMME] Child "${child.fullName || child.id}" has no resolved active billable programme.`
      );
    }
  }

  const familyTotals = computeParentBillingTotals(feeItems);
  const genuinePending = filterGenuinePendingParentEnrollmentRequests({
    requests: enrollmentRequests,
    linkedChildren: children,
    programmeEnrollments,
  });
  const genuinePendingIds = new Set(genuinePending.map((r: any) => String(r.id)));
  const stalePendingRequests = enrollmentRequests.filter(
    (r: any) => String(r.status || '').trim().toLowerCase() === 'pending' && !genuinePendingIds.has(String(r.id))
  );

  for (const stale of stalePendingRequests) {
    findings.push(
      `[STALE_PENDING_REQUEST] enrollment_requests/${stale.id} ("${stale.studentName || 'Unknown'}" — ${stale.plan || 'Unknown Plan'}) is still status="pending" even though the child is already linked & active.`
    );
  }

  const parentDocBaseAmount = Number(parentUser?.billing?.baseAmount || 0);
  if (parentDocBaseAmount > 0 && parentDocBaseAmount !== familyTotals.totalAgreedFees) {
    findings.push(
      `[PARENT_BASE_AMOUNT_DRIFT] users/${parentUid}.billing.baseAmount=${parentDocBaseAmount} differs from active family monthly total=${familyTotals.totalAgreedFees}.`
    );
  }

  const successfulPayments = payments.filter((p) => isSuccessfulPaymentRecord(p));
  const sumCustomerTotal = successfulPayments.reduce(
    (acc, p) => acc + Number(p.customerTotal || p.amount || 0),
    0
  );
  const sumBaseAmount = successfulPayments.reduce(
    (acc, p) => acc + Number(p.baseAmount || p.amount || 0),
    0
  );

  console.log('\n============================================================');
  console.log(`Parent: ${parentName} (${parentEmail || 'no-email'}) [uid=${parentUid}]`);
  console.log(`Linked Children (${childIds.length}): ${children.map((c) => `${c.fullName || c.id} [${c.id}]`).join(', ') || 'None'}`);
  console.log(`Active Parent-Payable Programmes (${feeItems.length}):`);
  for (const fi of feeItems) {
    console.log(
      `  - ${fi.childName}: ${fi.programName} | Agreed: ₦${fi.contractAmount.toLocaleString()} | Paid: ₦${fi.amountPaid.toLocaleString()} | Due: ₦${fi.amount.toLocaleString()} | Status: ${fi.status}`
    );
  }
  console.log(
    `Family Totals: Agreed=₦${familyTotals.totalAgreedFees.toLocaleString()}, Paid=₦${familyTotals.totalAmountPaid.toLocaleString()}, Balance=₦${familyTotals.totalOutstandingBalance.toLocaleString()} (${familyTotals.progressPercent}%)`
  );
  console.log(
    `Verified Payments (${successfulPayments.length}): Base Sum=₦${sumBaseAmount.toLocaleString()}, Gateway-Inclusive Sum=₦${sumCustomerTotal.toLocaleString()}`
  );
  console.log(
    `Enrollment Requests: Total=${enrollmentRequests.length}, Genuine Pending=${genuinePending.length}, Stale Pending=${stalePendingRequests.length}`
  );

  if (findings.length === 0) {
    console.log('Status: CLEAN (no discrepancies found)');
  } else {
    console.log(`Findings (${findings.length}):`);
    for (const f of findings) console.log(`  * ${f}`);
  }

  // Safe non-destructive repair ONLY when --apply is passed
  if (apply && stalePendingRequests.length > 0) {
    for (const stale of stalePendingRequests) {
      await adminDb.collection('enrollment_requests').doc(String(stale.id)).set(
        {
          status: 'approved',
          approvedAt: new Date().toISOString(),
          reconciledBy: 'audit-parent-billing-records',
          reconciledReason: 'Child already actively linked to parent account',
        },
        { merge: true }
      );
      console.log(`  [APPLIED] Marked stale enrollment_requests/${stale.id} as status="approved".`);
    }
  } else if (!apply && stalePendingRequests.length > 0) {
    console.log('  [DRY-RUN] Re-run with --apply to reconcile stale pending enrollment_requests documents safely.');
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!hasAdminDb || !adminDb) {
    console.error(
      'ERROR: Firebase Admin SDK credentials are not configured in this environment. Set FIREBASE_SERVICE_ACCOUNT_JSON or GOOGLE_APPLICATION_CREDENTIALS and re-run.'
    );
    process.exit(1);
  }

  console.log(`Mode: ${args.apply ? 'APPLY (safe non-destructive updates enabled)' : 'DRY-RUN (read-only)'}`);

  const programsSnap = await adminDb.collection('programs').limit(300).get().catch(() => ({ docs: [] as any[] }));
  const catalogById = new Map<string, any>();
  const catalogByTitle = new Map<string, any>();
  for (const d of programsSnap.docs || []) {
    const p = { id: d.id, ...(d.data() || {}) };
    catalogById.set(d.id, p);
    const title = String(p.title || p.name || '').trim().toLowerCase();
    if (title) catalogByTitle.set(title, p);
  }

  const targetParentUids = new Set<string>();
  if (args.parentId) {
    targetParentUids.add(args.parentId);
  } else if (args.email) {
    const [uSnap, pSnap] = await Promise.all([
      adminDb.collection('users').where('email', '==', args.email).limit(10).get().catch(() => ({ docs: [] as any[] })),
      adminDb.collection('parents').where('email', '==', args.email).limit(10).get().catch(() => ({ docs: [] as any[] })),
    ]);
    for (const d of [...(uSnap.docs || []), ...(pSnap.docs || [])]) {
      targetParentUids.add(d.id);
    }
  } else {
    const pSnap = await adminDb.collection('users').where('role', '==', 'parent').limit(args.limit).get().catch(() => ({ docs: [] as any[] }));
    for (const d of pSnap.docs || []) targetParentUids.add(d.id);
  }

  if (targetParentUids.size === 0) {
    console.log('No matching parent accounts found.');
    return;
  }

  if (args.alignPaidThrough) {
    const targetIso = normalizeRenewalAlignmentDate(args.alignPaidThrough);
    if (!targetIso) {
      console.error(`ERROR: Invalid --align-paid-through date "${args.alignPaidThrough}". Expected YYYY-MM-DD (e.g. 2027-02-01).`);
      process.exit(1);
    }
    const nowIso = new Date().toISOString();
    const [indSnap, stdSnap, enrSnap, subSnap] = await Promise.all([
      adminDb.collection('individualStudents').limit(1000).get().catch(() => ({ docs: [] as any[] })),
      adminDb.collection('students').limit(1000).get().catch(() => ({ docs: [] as any[] })),
      adminDb.collection('programme_enrollments').limit(1000).get().catch(() => ({ docs: [] as any[] })),
      adminDb.collection('billingSubscriptions').limit(1000).get().catch(() => ({ docs: [] as any[] })),
    ]);

    let studentUpdates = 0;
    let ghostSkips = 0;
    let enrUpdates = 0;
    let subUpdates = 0;

    for (const [colName, docs] of [
      ['individualStudents', indSnap.docs || []],
      ['students', stdSnap.docs || []],
    ] as const) {
      for (const d of docs) {
        const res = buildStudentRenewalAlignmentPatch(d.data() || {}, targetIso, 'cli-audit-script', nowIso);
        if (res.skip) {
          if (res.reason === 'ghost_or_nameless') ghostSkips += 1;
          continue;
        }
        studentUpdates += 1;
        if (args.apply) {
          await adminDb.collection(colName).doc(d.id).set(res.patch, { merge: true });
        }
      }
    }

    for (const d of enrSnap.docs || []) {
      if (!shouldAlignProgrammeEnrollmentRecord(d.data() || {})) continue;
      enrUpdates += 1;
      if (args.apply) {
        await adminDb.collection('programme_enrollments').doc(d.id).set(
          { paymentStatus: 'PAID', status: 'ACTIVE', remainingBalance: 0, paidThrough: targetIso, nextDueDate: targetIso, updatedAt: nowIso },
          { merge: true }
        );
      }
    }

    for (const d of subSnap.docs || []) {
      if (!shouldAlignBillingSubscriptionRecord(d.data() || {})) continue;
      subUpdates += 1;
      if (args.apply) {
        await adminDb.collection('billingSubscriptions').doc(d.id).set(
          { status: 'ACTIVE', remainingBalance: 0, currentPeriodEndAt: targetIso, nextDueAt: targetIso, nextDueDate: targetIso, updatedAt: nowIso },
          { merge: true }
        );
      }
    }

    console.log(
      `\n[RENEWAL ALIGNMENT ${args.apply ? 'APPLIED' : 'DRY-RUN'}] Target=${targetIso} | Students=${studentUpdates}, Enrolments=${enrUpdates}, Subscriptions=${subUpdates}, SkippedGhostStubs=${ghostSkips}`
    );
    return;
  }

  for (const uid of targetParentUids) {
    await auditParentAccount(uid, catalogById, catalogByTitle, args.apply);
  }
}

main().catch((err) => {
  console.error('Audit script failed:', err);
  process.exit(1);
});
