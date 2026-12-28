import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ExternalLink,
  Loader2,
  RefreshCw,
  Search,
  UserCheck,
  X,
} from 'lucide-react';
import { billingPost, formatNaira } from '../../../lib/billing';
import { useToast } from '../../../contexts/ToastContext';

export interface BillingPaymentQueryRecord {
  id: string;
  queryRef: string;
  parentUid: string;
  parentName: string;
  parentEmail: string;
  childId: string;
  studentName: string;
  programId: string;
  programmeEnrollmentId?: string | null;
  programName: string;
  currentAgreedAmount: number;
  amountPaidAtQuery: number;
  remainingBalanceAtQuery: number;
  expectedAmount?: number | null;
  reason: string;
  reasonLabel: string;
  description: string;
  evidenceUrl?: string | null;
  status: 'OPEN' | 'IN_REVIEW' | 'AWAITING_PARENT' | 'RESOLVED' | 'REJECTED';
  assignedAdminUid?: string | null;
  assignedAdminName?: string | null;
  adminResponse?: string | null;
  resolutionOutcome?: string | null;
  activityHistory?: Array<{
    timestamp: string;
    actorRole: string;
    actorName: string;
    action: string;
    status: string;
    note?: string | null;
  }>;
  createdAt?: string | null;
  updatedAt?: string | null;
  resolvedAt?: string | null;
}

interface BillingPaymentQueriesPanelProps {
  onOpenParentAccount?: (parentUid: string, parentName: string) => void;
  onQueriesLoaded?: (openCount: number) => void;
}

const STATUS_FILTERS = [
  { id: 'ALL', label: 'All' },
  { id: 'OPEN', label: 'Open' },
  { id: 'IN_REVIEW', label: 'In Review' },
  { id: 'AWAITING_PARENT', label: 'Awaiting Parent' },
  { id: 'RESOLVED', label: 'Resolved' },
  { id: 'REJECTED', label: 'Rejected' },
] as const;

const formatDateTime = (iso?: string | null) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-NG', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const statusBadgeClass = (status: string) => {
  switch (status) {
    case 'OPEN':
      return 'bg-red-50 text-[#B91C1C] border-red-200 dark:bg-red-950/30 dark:text-red-300 dark:border-red-900/50';
    case 'IN_REVIEW':
      return 'bg-slate-100 text-[#14284B] border-slate-200 dark:bg-zinc-800 dark:text-zinc-200 dark:border-zinc-700';
    case 'AWAITING_PARENT':
      return 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/30 dark:text-amber-300 dark:border-amber-900/50';
    case 'RESOLVED':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-300 dark:border-emerald-900/50';
    default:
      return 'bg-slate-50 text-slate-600 border-slate-200 dark:bg-zinc-900 dark:text-zinc-400 dark:border-zinc-800';
  }
};

export const BillingPaymentQueriesPanel: React.FC<BillingPaymentQueriesPanelProps> = ({
  onOpenParentAccount,
  onQueriesLoaded,
}) => {
  const { toast } = useToast();
  const [queries, setQueries] = useState<BillingPaymentQueryRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [selected, setSelected] = useState<BillingPaymentQueryRecord | null>(null);

  // Action form inside detail drawer
  const [draftStatus, setDraftStatus] = useState<string>('IN_REVIEW');
  const [adminResponse, setAdminResponse] = useState('');
  const [resolutionOutcome, setResolutionOutcome] = useState('');
  const [updating, setUpdating] = useState(false);

  const loadQueries = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await billingPost<any>('billing-queries', {
        action: 'list_queries',
      });
      const list: BillingPaymentQueryRecord[] = Array.isArray(res?.queries) ? res.queries : [];
      setQueries(list);
      const openCount = list.filter((q) => !['RESOLVED', 'REJECTED'].includes(q.status)).length;
      onQueriesLoaded?.(openCount);
      setSelected((prev) => (prev ? list.find((q) => q.id === prev.id) || null : null));
    } catch (err: any) {
      setError(err?.message || 'Unable to load payment queries.');
    } finally {
      setLoading(false);
    }
  }, [onQueriesLoaded]);

  useEffect(() => {
    void loadQueries();
  }, [loadQueries]);

  const filteredQueries = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return queries.filter((item) => {
      if (statusFilter !== 'ALL' && item.status !== statusFilter) return false;
      if (!q) return true;
      return (
        item.queryRef.toLowerCase().includes(q) ||
        item.parentName.toLowerCase().includes(q) ||
        item.parentEmail.toLowerCase().includes(q) ||
        item.studentName.toLowerCase().includes(q) ||
        item.programName.toLowerCase().includes(q) ||
        item.reasonLabel.toLowerCase().includes(q)
      );
    });
  }, [queries, statusFilter, searchTerm]);

  const openDetail = (item: BillingPaymentQueryRecord) => {
    setSelected(item);
    setDraftStatus(item.status === 'OPEN' ? 'IN_REVIEW' : item.status);
    setAdminResponse(item.adminResponse || '');
    setResolutionOutcome(item.resolutionOutcome || '');
  };

  const handleUpdateQuery = async (overrideStatus?: string, takeOwnership = true) => {
    if (!selected) return;
    const nextStatus = overrideStatus || draftStatus;
    setUpdating(true);
    try {
      const res = await billingPost<any>('billing-queries', {
        action: 'update_query',
        queryId: selected.id,
        status: nextStatus,
        adminResponse: adminResponse.trim() || undefined,
        resolutionOutcome: resolutionOutcome.trim() || undefined,
        takeOwnership,
      });
      if (res?.error) {
        toast(res.error, 'error');
        return;
      }
      const deliveryNote = res?.delivery?.emailAccepted
        ? 'Parent notified via portal and email.'
        : 'Parent portal notification recorded.';
      toast(`Query ${selected.queryRef} updated to ${nextStatus.replace(/_/g, ' ')}. ${deliveryNote}`, 'success');
      await loadQueries();
    } catch (err: any) {
      toast(err?.message || 'Failed to update payment query.', 'error');
    } finally {
      setUpdating(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {STATUS_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setStatusFilter(f.id)}
              className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                statusFilter === f.id
                  ? 'bg-[#14284B] text-white'
                  : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-800'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search ref, parent, student..."
              className="w-56 rounded-lg border border-slate-200 bg-white pl-8 pr-3 py-1.5 text-xs text-slate-900 focus:border-[#14284B] focus:outline-none dark:border-zinc-800 dark:bg-zinc-900 dark:text-white"
            />
          </div>
          <button
            type="button"
            onClick={() => void loadQueries()}
            className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 cursor-pointer"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
          <AlertCircle size={15} /> {error}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-12 text-xs text-slate-500 dark:text-zinc-400">
          <Loader2 size={16} className="animate-spin" /> Loading payment queries...
        </div>
      ) : filteredQueries.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 py-12 text-center text-xs text-slate-500 dark:border-zinc-800 dark:text-zinc-400">
          No parent payment queries match the current filter.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white dark:border-zinc-800 dark:bg-[#111318]">
          <table className="min-w-full divide-y divide-slate-200 text-xs dark:divide-zinc-800">
            <thead className="bg-[#F8FAFC] dark:bg-zinc-900/60">
              <tr className="text-left text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                <th className="px-3.5 py-2.5">Reference</th>
                <th className="px-3.5 py-2.5">Parent</th>
                <th className="px-3.5 py-2.5">Student &amp; Programme</th>
                <th className="px-3.5 py-2.5">Reason</th>
                <th className="px-3.5 py-2.5 text-right">Amount Queried</th>
                <th className="px-3.5 py-2.5">Submitted</th>
                <th className="px-3.5 py-2.5">Status</th>
                <th className="px-3.5 py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-zinc-800">
              {filteredQueries.map((item) => (
                <tr
                  key={item.id}
                  onClick={() => openDetail(item)}
                  className="cursor-pointer hover:bg-slate-50/80 dark:hover:bg-zinc-900/50"
                >
                  <td className="px-3.5 py-3 font-mono font-semibold text-[#14284B] dark:text-white">
                    {item.queryRef}
                  </td>
                  <td className="px-3.5 py-3">
                    <div className="font-medium text-slate-900 dark:text-white">{item.parentName}</div>
                    <div className="text-[11px] text-slate-500 dark:text-zinc-400">{item.parentEmail}</div>
                  </td>
                  <td className="px-3.5 py-3">
                    <div className="font-medium text-slate-900 dark:text-white">{item.studentName}</div>
                    <div className="text-[11px] text-slate-500 dark:text-zinc-400">{item.programName}</div>
                  </td>
                  <td className="px-3.5 py-3 text-slate-700 dark:text-zinc-300 max-w-[200px] truncate">
                    {item.reasonLabel}
                  </td>
                  <td className="px-3.5 py-3 text-right font-semibold tabular-nums text-slate-900 dark:text-white">
                    {formatNaira(item.currentAgreedAmount)}
                    {item.expectedAmount !== null && item.expectedAmount !== undefined && (
                      <div className="text-[10px] font-normal text-slate-500 dark:text-zinc-400">
                        Parent expects {formatNaira(item.expectedAmount)}
                      </div>
                    )}
                  </td>
                  <td className="px-3.5 py-3 text-slate-600 dark:text-zinc-400 whitespace-nowrap">
                    {formatDateTime(item.createdAt)}
                  </td>
                  <td className="px-3.5 py-3">
                    <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${statusBadgeClass(item.status)}`}>
                      {item.status.replace(/_/g, ' ')}
                    </span>
                  </td>
                  <td className="px-3.5 py-3 text-right">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openDetail(item);
                      }}
                      className="rounded-md border border-slate-300 px-2.5 py-1 text-[11px] font-medium text-[#14284B] hover:bg-slate-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
                    >
                      Review
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Detail Review Modal / Panel */}
      {selected && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/55 backdrop-blur-[1px]">
          <div className="flex h-full w-full max-w-xl flex-col bg-white shadow-2xl dark:bg-[#0D0F12] border-l border-slate-200 dark:border-zinc-800">
            <div className="flex items-start justify-between border-b border-slate-200 bg-[#F8FAFC] px-5 py-4 dark:border-zinc-800 dark:bg-[#111318]">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-sm font-semibold text-[#14284B] dark:text-white">
                    {selected.queryRef}
                  </span>
                  <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${statusBadgeClass(selected.status)}`}>
                    {selected.status.replace(/_/g, ' ')}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-600 dark:text-zinc-400">
                  {selected.parentName} · {selected.studentName} · {selected.programName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200/70 dark:hover:bg-zinc-800 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5 text-xs">
              {/* Financial Snapshot */}
              <div className="grid grid-cols-3 gap-3 rounded-lg border border-slate-200 bg-[#F8FAFC] p-3.5 dark:border-zinc-800 dark:bg-zinc-900/50">
                <div>
                  <span className="text-[11px] text-slate-500 dark:text-zinc-400 block">Agreed Amount</span>
                  <span className="font-semibold tabular-nums text-[#14284B] dark:text-white">
                    {formatNaira(selected.currentAgreedAmount)}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500 dark:text-zinc-400 block">Paid / Remaining</span>
                  <span className="font-medium tabular-nums text-slate-800 dark:text-zinc-200">
                    {formatNaira(selected.amountPaidAtQuery)} / {formatNaira(selected.remainingBalanceAtQuery)}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500 dark:text-zinc-400 block">Parent Expects</span>
                  <span className="font-semibold tabular-nums text-slate-900 dark:text-white">
                    {selected.expectedAmount !== null && selected.expectedAmount !== undefined
                      ? formatNaira(selected.expectedAmount)
                      : 'Not specified'}
                  </span>
                </div>
              </div>

              {/* Parent Explanation */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                  Parent Submission ({selected.reasonLabel})
                </div>
                <p className="rounded-lg border border-slate-200 p-3.5 text-slate-800 leading-relaxed dark:border-zinc-800 dark:text-zinc-200">
                  {selected.description}
                </p>
                {selected.evidenceUrl && (
                  <a
                    href={selected.evidenceUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#14284B] hover:underline dark:text-slate-300"
                  >
                    View Supporting Evidence <ExternalLink size={12} />
                  </a>
                )}
              </div>

              {/* Direct link to Parent Account Workspace for manual fee adjustment */}
              {onOpenParentAccount && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 dark:border-zinc-800 dark:bg-zinc-900/40">
                  <span className="text-[11px] text-slate-600 dark:text-zinc-400">
                    Resolving a query never alters fees or invoices automatically. To adjust an agreed fee, open the parent account.
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const pid = selected.parentUid;
                      const pname = selected.parentName;
                      setSelected(null);
                      onOpenParentAccount(pid, pname);
                    }}
                    className="inline-flex items-center gap-1 rounded-md bg-[#14284B] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#0f1f3b] cursor-pointer"
                  >
                    <UserCheck size={12} /> Open Parent Account
                  </button>
                </div>
              )}

              {/* Admin Response & Status Controls */}
              <div className="space-y-3 border-t border-slate-200 pt-4 dark:border-zinc-800">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-medium text-slate-700 dark:text-zinc-300 mb-1">
                      Update Status
                    </label>
                    <select
                      value={draftStatus}
                      onChange={(e) => setDraftStatus(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
                    >
                      <option value="OPEN">Open</option>
                      <option value="IN_REVIEW">In Review</option>
                      <option value="AWAITING_PARENT">Awaiting Parent Information</option>
                      <option value="RESOLVED">Resolved</option>
                      <option value="REJECTED">Rejected</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 dark:text-zinc-300 mb-1">
                      Resolution Outcome (optional)
                    </label>
                    <input
                      type="text"
                      value={resolutionOutcome}
                      onChange={(e) => setResolutionOutcome(e.target.value)}
                      placeholder="e.g. Fee updated in parent account / Confirmed accurate"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-zinc-300 mb-1">
                    Administrator Response (sent to parent)
                  </label>
                  <textarea
                    rows={3}
                    value={adminResponse}
                    onChange={(e) => setAdminResponse(e.target.value)}
                    placeholder="Write a clear response explaining our review, next steps, or resolution..."
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#14284B] focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2">
                  {selected.status === 'OPEN' && (
                    <button
                      type="button"
                      disabled={updating}
                      onClick={() => void handleUpdateQuery('IN_REVIEW', true)}
                      className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-[#14284B] hover:bg-slate-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-900 cursor-pointer"
                    >
                      Acknowledge &amp; Mark In Review
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={updating}
                    onClick={() => void handleUpdateQuery()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#14284B] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#0f1f3b] disabled:opacity-50 cursor-pointer"
                  >
                    {updating && <Loader2 size={13} className="animate-spin" />}
                    Save Update &amp; Notify Parent
                  </button>
                </div>
              </div>

              {/* Activity Timeline */}
              {Array.isArray(selected.activityHistory) && selected.activityHistory.length > 0 && (
                <div className="border-t border-slate-200 pt-4 dark:border-zinc-800 space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                    Query Activity History
                  </div>
                  <div className="space-y-2">
                    {selected.activityHistory.map((h, idx) => (
                      <div key={idx} className="rounded-lg border border-slate-200/80 p-2.5 dark:border-zinc-800">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-semibold text-slate-800 dark:text-zinc-200">
                            {h.actorName} ({h.actorRole})
                          </span>
                          <span className="tabular-nums text-slate-500 dark:text-zinc-400">
                            {formatDateTime(h.timestamp)}
                          </span>
                        </div>
                        {h.note && <p className="mt-1 text-slate-600 dark:text-zinc-300">{h.note}</p>}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
