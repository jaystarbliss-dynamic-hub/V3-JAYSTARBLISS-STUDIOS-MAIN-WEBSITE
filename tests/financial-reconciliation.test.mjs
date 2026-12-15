import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  MIN_TUTOR_WITHDRAWAL_NGN,
  toKobo,
  fromKobo,
  normalizePaymentReference,
  validateTutorWithdrawalAmount,
  validateExternalPayoutInput,
  buildExternalPayoutLedgerRecord,
  buildTutorVisibleExternalPayoutRecord,
  sanitizeLedgerEntryForTutor,
  buildReversingLedgerRecord,
  applyExternalPayoutWalletDelta,
  applyReversalWalletDelta,
  computeReconciliationSummary,
} from '../api/_lib/financial-reconciliation-core.ts';

test('Minimum tutor withdrawal threshold is ₦1,000 and validates boundaries accurately', () => {
  assert.equal(MIN_TUTOR_WITHDRAWAL_NGN, 1000);

  // ₦999 rejected
  const belowMin = validateTutorWithdrawalAmount({
    amountNaira: 999,
    availableBalanceNaira: 50000,
  });
  assert.equal(belowMin.valid, false);
  assert.match(belowMin.error || '', /1,000/);

  // ₦1,000 accepted
  const exactMin = validateTutorWithdrawalAmount({
    amountNaira: 1000,
    availableBalanceNaira: 1000,
  });
  assert.equal(exactMin.valid, true);
  assert.equal(exactMin.amountKobo, 100000);

  // ₦25,000 accepted
  const normalAmt = validateTutorWithdrawalAmount({
    amountNaira: 25000,
    availableBalanceNaira: 120000,
  });
  assert.equal(normalAmt.valid, true);
  assert.equal(normalAmt.amountKobo, 2500000);

  // Insufficient balance rejected
  const overBalance = validateTutorWithdrawalAmount({
    amountNaira: 5000,
    availableBalanceNaira: 4500,
  });
  assert.equal(overBalance.valid, false);
  assert.match(overBalance.error || '', /insufficient|exceeds/i);

  // Negative / zero / NaN rejected
  assert.equal(validateTutorWithdrawalAmount({ amountNaira: 0, availableBalanceNaira: 5000 }).valid, false);
  assert.equal(validateTutorWithdrawalAmount({ amountNaira: -500, availableBalanceNaira: 5000 }).valid, false);
  assert.equal(validateTutorWithdrawalAmount({ amountNaira: Number.NaN, availableBalanceNaira: 5000 }).valid, false);
});

test('Integer kobo conversions avoid floating-point drift', () => {
  assert.equal(toKobo(1000), 100000);
  assert.equal(toKobo(19.99), 1999);
  assert.equal(fromKobo(1999), 19.99);
  assert.equal(fromKobo(toKobo(25000.5)), 25000.5);
});

test('External payout ledger record NEVER triggers Paystack and strips internalNotes for tutors', () => {
  const input = {
    tutorId: 'tutor_uid_123',
    tutorName: 'Adaeze Okafor',
    tutorEmail: 'adaeze@example.com',
    amountNaira: 15000,
    paymentMethod: 'bank_transfer',
    paymentReference: '  gtb-2026-0091  ',
    paymentDate: '2026-12-15',
    reason: 'December cohort teaching settlement',
    internalNotes: 'CONFIDENTIAL: Paid from Zenith corporate account by CFO',
  };

  const validation = validateExternalPayoutInput(input);
  assert.equal(validation.valid, true);
  assert.equal(normalizePaymentReference(input.paymentReference), 'GTB-2026-0091');

  const ledgerRecord = buildExternalPayoutLedgerRecord({
    id: 'ext_ledger_1',
    linkedWithdrawalId: 'extw_1',
    input,
    actor: {
      uid: 'admin_1',
      email: 'admin@jaystarblissstudios.com',
      name: 'Super Admin',
    },
    nowIso: '2026-12-15T10:00:00.000Z',
  });

  assert.equal(ledgerRecord.paystackTransferTriggered, false);
  assert.equal(ledgerRecord.entryType, 'EXTERNAL_PAYOUT');
  assert.equal(ledgerRecord.amountKobo, 1500000);
  assert.equal(ledgerRecord.normalizedReference, 'GTB-2026-0091');
  assert.equal(ledgerRecord.internalNotes, input.internalNotes);

  // Tutor-visible wallet withdrawal projection MUST NOT expose internalNotes
  const tutorWithdrawal = buildTutorVisibleExternalPayoutRecord(ledgerRecord);
  assert.equal('internalNotes' in tutorWithdrawal, false);
  assert.equal(tutorWithdrawal.amount, 15000);
  assert.equal(tutorWithdrawal.status, 'PAID');
  assert.equal(tutorWithdrawal.source, 'EXTERNAL_OFF_PORTAL');

  // Sanitizer strips internalNotes and actor emails while preserving public fields
  const sanitized = sanitizeLedgerEntryForTutor(ledgerRecord);
  assert.equal('internalNotes' in sanitized, false);
  assert.equal('recordedByEmail' in sanitized, false);
  assert.equal(sanitized.paymentReference, 'gtb-2026-0091');
});

test('Append-only reversing entry restores wallet balance without deleting original record', () => {
  const original = buildExternalPayoutLedgerRecord({
    id: 'ext_ledger_2',
    linkedWithdrawalId: 'extw_2',
    input: {
      tutorId: 'tutor_uid_456',
      tutorName: 'Chidi Eze',
      amountNaira: 12500,
      paymentMethod: 'bank_transfer',
      paymentReference: 'UBA-9921',
      paymentDate: '2026-12-15',
      reason: 'Duplicate entry test',
    },
    actor: {
      uid: 'admin_1',
      email: 'admin@jaystarblissstudios.com',
      name: 'Super Admin',
    },
    nowIso: '2026-12-15T10:00:00.000Z',
  });

  const deducted = applyExternalPayoutWalletDelta({
    currentAvailableNaira: 20000,
    amountKobo: original.amountKobo,
  });
  assert.equal(deducted.nextAvailableNaira, 7500);

  const reversal = buildReversingLedgerRecord({
    id: 'rev_ledger_2',
    originalEntry: original,
    reason: 'Wrong tutor selected during manual entry',
    actor: {
      uid: 'admin_1',
      email: 'admin@jaystarblissstudios.com',
      name: 'Super Admin',
    },
    nowIso: '2026-12-15T10:05:00.000Z',
  });

  assert.equal(reversal.entryType, 'REVERSAL');
  assert.equal(reversal.direction, 'INFLOW');
  assert.equal(reversal.reversesEntryId, original.id);
  assert.equal(reversal.amountKobo, original.amountKobo);
  assert.equal(reversal.paystackTransferTriggered, false);

  const restored = applyReversalWalletDelta({
    currentAvailableNaira: deducted.nextAvailableNaira,
    amountKobo: reversal.amountKobo,
  });
  assert.equal(restored.nextAvailableNaira, 20000);
});

test('Reconciliation summary keeps Paystack balance distinct and never fabricates offline balances', () => {
  const offlineSummary = computeReconciliationSummary({
    paystackConnected: false,
    paystackError: 'PAYSTACK_SECRET_KEY not configured',
    paystackAvailableBalanceKobo: null,
    payments: [
      { id: 'p1', reference: 'PAY-001', status: 'PAID', amount: 30000 },
    ],
    withdrawals: [
      { id: 'w1', transferReference: 'TRF-001', status: 'PAID', netAmount: 4000 },
      // External off-portal withdrawal projection must NOT be double-counted alongside ledgerEntries
      { id: 'extw_1', transferReference: 'GTB-001', source: 'EXTERNAL_OFF_PORTAL', status: 'PAID', netAmount: 5000 },
    ],
    ledgerEntries: [
      {
        id: 'l1',
        entryType: 'EXTERNAL_PAYOUT',
        status: 'POSTED',
        amountKobo: 500000,
        paymentReference: 'GTB-001',
        reconciliationStatus: 'UNMATCHED',
      },
    ],
    tutorWallets: [
      { tutorId: 't1', availableBalance: 8000, reservedBalance: 2000 },
      { tutorId: 't2', availableBalance: 12000, reservedBalance: 0 },
    ],
    paystackItems: [
      { id: 'ps1', reference: 'PS-UNMATCHED-1', amountKobo: 150000, status: 'success', kind: 'transfer', createdAt: '2026-12-15T09:00:00Z' },
    ],
  });

  assert.equal(offlineSummary.paystackConnected, false);
  assert.equal(offlineSummary.paystackAvailableBalanceNaira, null);
  assert.equal(offlineSummary.balanceDiscrepancyNaira, null);
  // 30,000 inflow - 4,000 Paystack withdrawal - 5,000 external payout = 21,000 (no double count!)
  assert.equal(offlineSummary.portalRecordedBalanceNaira, 21000);
  assert.equal(offlineSummary.outstandingTutorLiabilitiesNaira, 22000);
  assert.equal(offlineSummary.unreconciledCount, 2);

  // Server function safety check: record_external_payout never initiates Paystack transfer POST
  const serverSource = fs.readFileSync(
    path.resolve('netlify/functions/admin-financial-reconciliation.ts'),
    'utf8'
  );
  assert.equal(
    serverSource.includes('api.paystack.co/transfer') && /method:\s*['"]POST['"]/.test(serverSource),
    false,
    'Reconciliation server function must NEVER POST to Paystack /transfer'
  );
});
