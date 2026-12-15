export const MIN_TUTOR_WITHDRAWAL_NGN = 1000;
export const MIN_TUTOR_WITHDRAWAL_KOBO = 100000;

export type ExternalPaymentMethod =
  | "bank_transfer"
  | "paystack_dashboard_transfer"
  | "cash"
  | "cheque"
  | "mobile_money"
  | "other";

export type LedgerEntryType = "EXTERNAL_PAYOUT" | "REVERSAL" | "RECONCILIATION_ADJUSTMENT";
export type LedgerEntryStatus = "POSTED" | "REVERSED";
export type ReconciliationMatchStatus = "UNMATCHED" | "MATCHED" | "DISCREPANCY";

export interface ExternalPayoutInput {
  tutorId: string;
  tutorName?: string;
  tutorEmail?: string;
  amountNaira: number;
  paymentDate: string;
  paymentReference: string;
  paymentMethod: ExternalPaymentMethod | string;
  reason: string;
  internalNotes?: string;
  matchedPaystackReference?: string;
  allowOverdraftAdjustment?: boolean;
}

export interface FinancialLedgerEntry {
  id: string;
  entryType: LedgerEntryType;
  direction: "OUTFLOW" | "INFLOW";
  status: LedgerEntryStatus;
  reconciliationStatus: ReconciliationMatchStatus;
  tutorId: string;
  tutorName: string;
  tutorEmail: string;
  amountKobo: number;
  amountNaira: number;
  currency: "NGN";
  paymentDate: string;
  paymentReference: string;
  normalizedReference: string;
  paymentMethod: string;
  reason: string;
  internalNotes: string;
  paystackTransferTriggered: false;
  matchedPaystackReference: string | null;
  linkedWithdrawalId: string | null;
  reversesEntryId: string | null;
  reversedByEntryId: string | null;
  reversedAt: string | null;
  reversalReason: string | null;
  recordedByUid: string;
  recordedByEmail: string;
  recordedByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface TutorVisiblePayoutRecord {
  id: string;
  staffId: string;
  staffName: string;
  amount: number;
  grossAmount: number;
  serviceFee: number;
  netAmount: number;
  currency: "NGN";
  status: "PAID" | "REVERSED";
  source: "EXTERNAL_OFF_PORTAL";
  label: string;
  description: string;
  paymentMethod: string;
  transferReference: string;
  reference: string;
  ledgerEntryId: string;
  paidAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface PaystackTransferOrTxnSummary {
  id: string;
  kind: "transaction" | "transfer";
  reference: string;
  amountKobo: number;
  amountNaira: number;
  status: string;
  currency: string;
  channel: string;
  counterparty: string;
  paidAt: string | null;
  createdAt: string | null;
}

export interface ReconciliationSummary {
  paystackConnected: boolean;
  paystackError: string | null;
  paystackAvailableBalanceKobo: number | null;
  paystackAvailableBalanceNaira: number | null;
  paystackPendingBalanceKobo: number | null;
  portalInflowsKobo: number;
  portalPaystackWithdrawalsKobo: number;
  portalExternalPayoutsKobo: number;
  portalRecordedBalanceKobo: number;
  portalRecordedBalanceNaira: number;
  outstandingTutorLiabilitiesKobo: number;
  outstandingTutorLiabilitiesNaira: number;
  balanceDiscrepancyKobo: number | null;
  balanceDiscrepancyNaira: number | null;
  unreconciledCount: number;
  matchedCount: number;
  unmatchedPaystackItems: PaystackTransferOrTxnSummary[];
  unmatchedPortalEntryIds: string[];
}

export function toKobo(amountNaira: number): number {
  const num = Number(amountNaira);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

export function fromKobo(amountKobo: number): number {
  const num = Number(amountKobo);
  if (!Number.isFinite(num)) return 0;
  return Number((Math.round(num) / 100).toFixed(2));
}

export function normalizePaymentReference(reference: string): string {
  return String(reference || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 120);
}

export function validateTutorWithdrawalAmount(params: {
  amountNaira: number;
  availableBalanceNaira: number;
  configuredMinimumNaira?: number;
}): { valid: boolean; error?: string; amountKobo: number; minimumNaira: number } {
  const rawMin = Number(params.configuredMinimumNaira);
  const minimumNaira =
    Number.isFinite(rawMin) && rawMin > 0 ? rawMin : MIN_TUTOR_WITHDRAWAL_NGN;
  const amountNaira = Number(params.amountNaira);
  const availableNaira = Number(params.availableBalanceNaira);

  if (!Number.isFinite(amountNaira) || amountNaira <= 0) {
    return {
      valid: false,
      error: "Enter a valid withdrawal amount greater than zero.",
      amountKobo: 0,
      minimumNaira,
    };
  }

  const amountKobo = toKobo(amountNaira);
  const minKobo = toKobo(minimumNaira);
  const availKobo = toKobo(Number.isFinite(availableNaira) ? availableNaira : 0);

  if (amountKobo < minKobo) {
    return {
      valid: false,
      error: `Minimum withdrawal is ₦${minimumNaira.toLocaleString("en-NG")}.`,
      amountKobo,
      minimumNaira,
    };
  }

  if (amountKobo > availKobo) {
    return {
      valid: false,
      error: "Withdrawal amount exceeds your available wallet balance.",
      amountKobo,
      minimumNaira,
    };
  }

  return { valid: true, amountKobo, minimumNaira };
}

export function validateExternalPayoutInput(input: ExternalPayoutInput): {
  valid: boolean;
  error?: string;
  amountKobo: number;
  normalizedReference: string;
  paymentDateIso: string;
} {
  const tutorId = String(input.tutorId || "").trim();
  if (!tutorId) {
    return { valid: false, error: "Select a tutor before recording an external payout.", amountKobo: 0, normalizedReference: "", paymentDateIso: "" };
  }

  const amountNaira = Number(input.amountNaira);
  const amountKobo = toKobo(amountNaira);
  if (!Number.isFinite(amountNaira) || amountKobo <= 0) {
    return { valid: false, error: "Enter a positive payout amount greater than ₦0.", amountKobo: 0, normalizedReference: "", paymentDateIso: "" };
  }

  const normalizedReference = normalizePaymentReference(input.paymentReference);
  if (!normalizedReference || normalizedReference.length < 3) {
    return { valid: false, error: "Provide a unique payment reference (at least 3 characters).", amountKobo, normalizedReference: "", paymentDateIso: "" };
  }

  const paymentMethod = String(input.paymentMethod || "").trim();
  if (!paymentMethod) {
    return { valid: false, error: "Select the payment method or source used.", amountKobo, normalizedReference, paymentDateIso: "" };
  }

  const reason = String(input.reason || "").trim();
  if (reason.length < 3) {
    return { valid: false, error: "Provide a brief reason or description for this external payout.", amountKobo, normalizedReference, paymentDateIso: "" };
  }

  const parsedDate = input.paymentDate ? new Date(input.paymentDate) : null;
  if (!parsedDate || Number.isNaN(parsedDate.getTime())) {
    return { valid: false, error: "Provide a valid payment date.", amountKobo, normalizedReference, paymentDateIso: "" };
  }

  return {
    valid: true,
    amountKobo,
    normalizedReference,
    paymentDateIso: parsedDate.toISOString(),
  };
}

export function buildExternalPayoutLedgerRecord(params: {
  id: string;
  linkedWithdrawalId: string;
  input: ExternalPayoutInput;
  actor: { uid: string; email: string; name: string };
  nowIso?: string;
}): FinancialLedgerEntry {
  const validation = validateExternalPayoutInput(params.input);
  if (!validation.valid) {
    throw new Error(validation.error || "INVALID_EXTERNAL_PAYOUT_INPUT");
  }
  const nowIso = params.nowIso || new Date().toISOString();
  const matchedRef = String(params.input.matchedPaystackReference || "").trim() || null;

  return {
    id: params.id,
    entryType: "EXTERNAL_PAYOUT",
    direction: "OUTFLOW",
    status: "POSTED",
    reconciliationStatus: matchedRef ? "MATCHED" : "UNMATCHED",
    tutorId: String(params.input.tutorId).trim(),
    tutorName: String(params.input.tutorName || "Tutor").trim(),
    tutorEmail: String(params.input.tutorEmail || "").trim().toLowerCase(),
    amountKobo: validation.amountKobo,
    amountNaira: fromKobo(validation.amountKobo),
    currency: "NGN",
    paymentDate: validation.paymentDateIso,
    paymentReference: String(params.input.paymentReference).trim(),
    normalizedReference: validation.normalizedReference,
    paymentMethod: String(params.input.paymentMethod).trim(),
    reason: String(params.input.reason).trim(),
    internalNotes: String(params.input.internalNotes || "").trim(),
    paystackTransferTriggered: false,
    matchedPaystackReference: matchedRef,
    linkedWithdrawalId: params.linkedWithdrawalId,
    reversesEntryId: null,
    reversedByEntryId: null,
    reversedAt: null,
    reversalReason: null,
    recordedByUid: params.actor.uid,
    recordedByEmail: params.actor.email,
    recordedByName: params.actor.name,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export function buildTutorVisibleExternalPayoutRecord(
  ledgerEntry: FinancialLedgerEntry
): TutorVisiblePayoutRecord {
  const methodLabel = ledgerEntry.paymentMethod
    .replace(/_/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());

  return {
    id: ledgerEntry.linkedWithdrawalId || `ext_${ledgerEntry.id}`,
    staffId: ledgerEntry.tutorId,
    staffName: ledgerEntry.tutorName,
    amount: ledgerEntry.amountNaira,
    grossAmount: ledgerEntry.amountNaira,
    serviceFee: 0,
    netAmount: ledgerEntry.amountNaira,
    currency: "NGN",
    status: ledgerEntry.status === "REVERSED" ? "REVERSED" : "PAID",
    source: "EXTERNAL_OFF_PORTAL",
    label: "External Payout (Recorded by Admin)",
    description: `${ledgerEntry.reason} (${methodLabel})`,
    paymentMethod: ledgerEntry.paymentMethod,
    transferReference: ledgerEntry.paymentReference,
    reference: ledgerEntry.paymentReference,
    ledgerEntryId: ledgerEntry.id,
    paidAt: ledgerEntry.paymentDate,
    createdAt: ledgerEntry.createdAt,
    updatedAt: ledgerEntry.updatedAt,
  };
}

export function sanitizeLedgerEntryForTutor(entry: Record<string, any>): Record<string, any> {
  const sanitized = { ...(entry || {}) };
  delete sanitized.internalNotes;
  delete sanitized.adminNotes;
  delete sanitized.recordedByEmail;
  delete sanitized.recordedByUid;
  delete sanitized.auditMetadata;
  return sanitized;
}

export function buildReversingLedgerRecord(params: {
  id: string;
  originalEntry: FinancialLedgerEntry;
  reason: string;
  actor: { uid: string; email: string; name: string };
  nowIso?: string;
}): FinancialLedgerEntry {
  if (params.originalEntry.status === "REVERSED") {
    throw new Error("ENTRY_ALREADY_REVERSED");
  }
  const cleanReason = String(params.reason || "").trim();
  if (cleanReason.length < 3) {
    throw new Error("A reversal reason of at least 3 characters is required.");
  }
  const nowIso = params.nowIso || new Date().toISOString();
  const revRef = `REV-${params.originalEntry.normalizedReference}-${params.id.slice(0, 6)}`.slice(0, 120);

  return {
    id: params.id,
    entryType: "REVERSAL",
    direction: params.originalEntry.direction === "OUTFLOW" ? "INFLOW" : "OUTFLOW",
    status: "POSTED",
    reconciliationStatus: "MATCHED",
    tutorId: params.originalEntry.tutorId,
    tutorName: params.originalEntry.tutorName,
    tutorEmail: params.originalEntry.tutorEmail,
    amountKobo: params.originalEntry.amountKobo,
    amountNaira: fromKobo(params.originalEntry.amountKobo),
    currency: "NGN",
    paymentDate: nowIso,
    paymentReference: revRef,
    normalizedReference: normalizePaymentReference(revRef),
    paymentMethod: params.originalEntry.paymentMethod,
    reason: `Reversal of ${params.originalEntry.paymentReference}: ${cleanReason}`,
    internalNotes: `Reverses ledger entry ${params.originalEntry.id}`,
    paystackTransferTriggered: false,
    matchedPaystackReference: params.originalEntry.matchedPaystackReference,
    linkedWithdrawalId: params.originalEntry.linkedWithdrawalId,
    reversesEntryId: params.originalEntry.id,
    reversedByEntryId: null,
    reversedAt: null,
    reversalReason: cleanReason,
    recordedByUid: params.actor.uid,
    recordedByEmail: params.actor.email,
    recordedByName: params.actor.name,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export function applyExternalPayoutWalletDelta(params: {
  currentAvailableNaira: number;
  amountKobo: number;
  allowOverdraftAdjustment?: boolean;
}): { nextAvailableNaira: number; nextAvailableKobo: number; overdraftWarning: boolean } {
  const currentKobo = toKobo(params.currentAvailableNaira);
  const rawNextKobo = currentKobo - params.amountKobo;
  if (rawNextKobo < 0 && !params.allowOverdraftAdjustment) {
    throw new Error("INSUFFICIENT_TUTOR_PAYABLE_BALANCE");
  }
  return {
    nextAvailableKobo: rawNextKobo,
    nextAvailableNaira: fromKobo(rawNextKobo),
    overdraftWarning: rawNextKobo < 0,
  };
}

export function applyReversalWalletDelta(params: {
  currentAvailableNaira: number;
  amountKobo: number;
}): { nextAvailableNaira: number; nextAvailableKobo: number } {
  const currentKobo = toKobo(params.currentAvailableNaira);
  const nextKobo = currentKobo + params.amountKobo;
  return {
    nextAvailableKobo: nextKobo,
    nextAvailableNaira: fromKobo(nextKobo),
  };
}

const SUCCESSFUL_STATUS_SET = new Set([
  "PAID",
  "SUCCESS",
  "SUCCESSFUL",
  "COMPLETED",
  "APPROVED",
  "CONFIRMED",
  "VERIFIED",
]);

function isPaidStatus(status: unknown): boolean {
  return SUCCESSFUL_STATUS_SET.has(String(status || "").trim().toUpperCase());
}

export function computeReconciliationSummary(params: {
  paystackConnected: boolean;
  paystackError?: string | null;
  paystackAvailableBalanceKobo?: number | null;
  paystackPendingBalanceKobo?: number | null;
  payments: Array<Record<string, any>>;
  withdrawals: Array<Record<string, any>>;
  ledgerEntries: Array<Partial<FinancialLedgerEntry>>;
  tutorWallets: Array<Record<string, any>>;
  paystackItems?: PaystackTransferOrTxnSummary[];
}): ReconciliationSummary {
  // 1. Portal inflows from verified Paystack / portal payments (excluding internal transfers & offline manual entries if marked non-gateway)
  let portalInflowsKobo = 0;
  const knownPortalRefs = new Set<string>();

  for (const p of params.payments || []) {
    if (!p || typeof p !== "object") continue;
    const ref = normalizePaymentReference(String(p.reference || p.id || ""));
    if (ref) knownPortalRefs.add(ref);
    if (p.type === "transfer_to" || p.type === "outflow") continue;
    if (!isPaidStatus(p.status ?? p.paymentStatus)) continue;
    const naira = Number(p.customerTotal ?? p.totalAmount ?? p.amountPaid ?? p.baseAmount ?? p.amount ?? 0);
    if (Number.isFinite(naira) && naira > 0) {
      portalInflowsKobo += toKobo(naira);
    }
  }

  // 2. Portal withdrawals (Paystack automatic payouts only — external payouts are counted via financialLedgerEntries to prevent double-counting)
  let portalPaystackWithdrawalsKobo = 0;
  for (const w of params.withdrawals || []) {
    if (!w || typeof w !== "object") continue;
    const ref = normalizePaymentReference(String(w.transferReference || w.reference || w.id || ""));
    if (ref) knownPortalRefs.add(ref);
    if (String(w.source || "").toUpperCase() === "EXTERNAL_OFF_PORTAL") continue;
    if (!isPaidStatus(w.status)) continue;
    const amt = Number(w.netAmount ?? w.amount ?? w.grossAmount ?? 0);
    if (Number.isFinite(amt) && amt > 0) {
      portalPaystackWithdrawalsKobo += toKobo(amt);
    }
  }

  // 3. External payouts & reversals from immutable financialLedgerEntries
  let portalExternalPayoutsKobo = 0;
  const unmatchedPortalEntryIds: string[] = [];
  let matchedCount = 0;

  for (const entry of params.ledgerEntries || []) {
    if (!entry || typeof entry !== "object") continue;
    const entryRef = normalizePaymentReference(String(entry.paymentReference || ""));
    if (entryRef) knownPortalRefs.add(entryRef);
    const matchedRef = normalizePaymentReference(String(entry.matchedPaystackReference || ""));
    if (matchedRef) knownPortalRefs.add(matchedRef);

    const kobo =
      typeof entry.amountKobo === "number" && Number.isFinite(entry.amountKobo)
        ? Math.round(entry.amountKobo)
        : toKobo(Number(entry.amountNaira || 0));

    if (entry.entryType === "EXTERNAL_PAYOUT" && entry.status === "POSTED") {
      portalExternalPayoutsKobo += kobo;
      if (entry.reconciliationStatus === "MATCHED" || matchedRef) {
        matchedCount += 1;
      } else if (entry.id) {
        unmatchedPortalEntryIds.push(entry.id);
      }
    }
  }

  // 4. Outstanding tutor payable liabilities (sum of positive wallet available + reserved balances)
  let outstandingTutorLiabilitiesKobo = 0;
  for (const wallet of params.tutorWallets || []) {
    if (!wallet || typeof wallet !== "object") continue;
    const avail = Math.max(0, Number(wallet.availableBalance || 0));
    const reserved = Math.max(0, Number(wallet.reservedBalance || 0));
    outstandingTutorLiabilitiesKobo += toKobo(avail) + toKobo(reserved);
  }

  // 5. Match Paystack items against known portal references
  const unmatchedPaystackItems: PaystackTransferOrTxnSummary[] = [];
  for (const item of params.paystackItems || []) {
    const normRef = normalizePaymentReference(item.reference);
    if (normRef && knownPortalRefs.has(normRef)) {
      matchedCount += 1;
    } else if (isPaidStatus(item.status)) {
      unmatchedPaystackItems.push(item);
    }
  }

  const portalRecordedBalanceKobo =
    portalInflowsKobo - portalPaystackWithdrawalsKobo - portalExternalPayoutsKobo;

  const paystackAvailableBalanceKobo =
    params.paystackConnected &&
    typeof params.paystackAvailableBalanceKobo === "number" &&
    Number.isFinite(params.paystackAvailableBalanceKobo)
      ? Math.round(params.paystackAvailableBalanceKobo)
      : null;

  const balanceDiscrepancyKobo =
    paystackAvailableBalanceKobo !== null
      ? paystackAvailableBalanceKobo - portalRecordedBalanceKobo
      : null;

  return {
    paystackConnected: Boolean(params.paystackConnected),
    paystackError: params.paystackError || null,
    paystackAvailableBalanceKobo,
    paystackAvailableBalanceNaira:
      paystackAvailableBalanceKobo !== null ? fromKobo(paystackAvailableBalanceKobo) : null,
    paystackPendingBalanceKobo:
      params.paystackConnected && typeof params.paystackPendingBalanceKobo === "number"
        ? Math.round(params.paystackPendingBalanceKobo)
        : null,
    portalInflowsKobo,
    portalPaystackWithdrawalsKobo,
    portalExternalPayoutsKobo,
    portalRecordedBalanceKobo,
    portalRecordedBalanceNaira: fromKobo(portalRecordedBalanceKobo),
    outstandingTutorLiabilitiesKobo,
    outstandingTutorLiabilitiesNaira: fromKobo(outstandingTutorLiabilitiesKobo),
    balanceDiscrepancyKobo,
    balanceDiscrepancyNaira:
      balanceDiscrepancyKobo !== null ? fromKobo(balanceDiscrepancyKobo) : null,
    unreconciledCount: unmatchedPortalEntryIds.length + unmatchedPaystackItems.length,
    matchedCount,
    unmatchedPaystackItems,
    unmatchedPortalEntryIds,
  };
}
