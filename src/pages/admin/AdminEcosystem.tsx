import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { EcosystemWorkspaceNav } from '../../components/admin/ui/AdminWorkspacePrimitives';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Cloud,
  ExternalLink,
  FileSearch,
  FolderOpen,
  Globe,
  KeyRound,
  Link2,
  Link2Off,
  Lock,
  RefreshCw,
  RotateCcw,
  School,
  ShieldAlert,
  ShieldCheck,
  Users,
  Webhook,
  X,
  XCircle,
} from 'lucide-react';
import {
  fetchEcosystemOverview,
  fetchIdentityLinkRequests,
  fetchLinkedEcosystemStudents,
  retryEcosystemSyncEvents,
  retryIdentityLinkSyncAction,
  reviewIdentityLinkRequestAction,
  triggerApprovedSchoolsSync,
  unlinkIdentityLinkAction,
  updateStudentPrivateHubAccess,
  type EcosystemOverviewResponse,
} from '../../services/ecosystemService';
import type {
  BuildBudsIdentityLinkRequestRecord,
  EcosystemIdentityLinkRecord,
  IdentityLinkStatus,
} from '../../../api/_lib/ecosystem/types';
import { useToast } from '../../contexts/ToastContext';
import { BuildBudsLogoContainer, BuildBudsWordmark } from '../../components/common/BuildBudsBrand';

const formatDateTime = (iso?: string | null) => {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const safeHttpsHref = (raw?: string | null, fallback = 'https://buildbuds.jaystarblissstudios.com') => {
  try {
    const parsed = new URL(String(raw || '').trim());
    if (parsed.protocol === 'https:') return parsed.toString();
  } catch {
    // fall back
  }
  return fallback;
};

const LINK_STATUS_FILTERS: Array<{ value: IdentityLinkStatus | 'all'; label: string }> = [
  { value: 'all', label: 'All Requests' },
  { value: 'PENDING_JAYSTARBLISS_APPROVAL', label: 'Pending Approval' },
  { value: 'ADDITIONAL_VERIFICATION_REQUESTED', label: 'More Verification' },
  { value: 'APPROVED_SYNC_PENDING', label: 'Sync Pending' },
  { value: 'SYNC_FAILED', label: 'Sync Failed' },
  { value: 'ACTIVE', label: 'Active' },
  { value: 'REJECTED', label: 'Rejected' },
  { value: 'REVOKED', label: 'Revoked' },
];

function getLinkStatusBadge(status: IdentityLinkStatus | string): { label: string; className: string } {
  switch (status) {
    case 'ACTIVE':
      return {
        label: 'ACTIVE',
        className:
          'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900/50',
      };
    case 'APPROVED_SYNC_PENDING':
      return {
        label: 'APPROVED · SYNC PENDING',
        className:
          'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900/50',
      };
    case 'SYNC_FAILED':
      return {
        label: 'SYNC FAILED',
        className:
          'bg-red-50 text-[#B91C1C] border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-900/50',
      };
    case 'PENDING_JAYSTARBLISS_APPROVAL':
      return {
        label: 'PENDING APPROVAL',
        className:
          'bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-900/50',
      };
    case 'ADDITIONAL_VERIFICATION_REQUESTED':
      return {
        label: 'MORE VERIFICATION',
        className:
          'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900/50',
      };
    case 'REJECTED':
      return {
        label: 'REJECTED',
        className:
          'bg-slate-100 text-slate-700 border-slate-200 dark:bg-zinc-800 dark:text-zinc-300 dark:border-zinc-700',
      };
    case 'REVOKED':
      return {
        label: 'REVOKED',
        className:
          'bg-red-50 text-[#B91C1C] border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-900/50',
      };
    default:
      return {
        label: String(status || 'UNKNOWN'),
        className:
          'bg-slate-100 text-slate-700 border-slate-200 dark:bg-zinc-800 dark:text-zinc-300 dark:border-zinc-700',
      };
  }
}

type ConfirmModalState =
  | {
      kind: 'review';
      request: BuildBudsIdentityLinkRequestRecord;
      decision: 'approve' | 'reject' | 'request_more_verification';
    }
  | {
      kind: 'unlink';
      studentId: string;
      studentName: string;
      buildBudsUid?: string | null;
      requestId?: string | null;
    }
  | null;

const AdminEcosystem: React.FC = () => {
  const { toast } = useToast();
  const [overview, setOverview] = useState<EcosystemOverviewResponse | null>(null);
  const [linkedStudents, setLinkedStudents] = useState<EcosystemIdentityLinkRecord[]>([]);
  const [linkRequests, setLinkRequests] = useState<BuildBudsIdentityLinkRequestRecord[]>([]);
  const [statusFilter, setStatusFilter] = useState<IdentityLinkStatus | 'all'>('all');

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [syncingSchools, setSyncingSchools] = useState(false);
  const [updatingStudentId, setUpdatingStudentId] = useState<string | null>(null);
  const [retryingRequestId, setRetryingRequestId] = useState<string | null>(null);
  const [confirmModal, setConfirmModal] = useState<ConfirmModalState>(null);
  const [decisionNote, setDecisionNote] = useState('');
  const [submittingDecision, setSubmittingDecision] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadData = async (silent = false) => {
    if (!silent) setLoading(true);
    else setRefreshing(true);
    setError(null);
    try {
      const ov = await fetchEcosystemOverview();
      setOverview(ov);
      const [links, requests] = await Promise.all([
        fetchLinkedEcosystemStudents().catch(() => []),
        ov.actor?.isStrictSuperAdmin
          ? fetchIdentityLinkRequests('all').catch(() => [])
          : Promise.resolve([]),
      ]);
      setLinkedStudents(links);
      setLinkRequests(requests);
    } catch (err: any) {
      setError(err?.message || 'Unable to load Jaystarbliss Ecosystem telemetry.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  const filteredRequests = useMemo(() => {
    if (statusFilter === 'all') return linkRequests;
    return linkRequests.filter((r) => r.status === statusFilter);
  }, [linkRequests, statusFilter]);

  const handleRetrySyncs = async () => {
    setRetrying(true);
    try {
      const res = await retryEcosystemSyncEvents();
      toast.success(
        `Sync retry complete: ${res.delivered} delivered, ${res.failed} failed out of ${res.attempted} queued event(s).`
      );
      await loadData(true);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to retry sync events.');
    } finally {
      setRetrying(false);
    }
  };

  const handleSyncApprovedSchools = async () => {
    setSyncingSchools(true);
    try {
      const res = await triggerApprovedSchoolsSync();
      toast.success(`Dispatched synchronization updates for ${res.synced} approved affiliated school(s).`);
      await loadData(true);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to trigger school synchronization.');
    } finally {
      setSyncingSchools(false);
    }
  };

  const handleTogglePrivateHub = async (link: EcosystemIdentityLinkRecord) => {
    const nextAllow = !link.privateHubEligible;
    setUpdatingStudentId(link.jaystarblissStudentId);
    try {
      await updateStudentPrivateHubAccess({
        studentId: link.jaystarblissStudentId,
        allow: nextAllow,
        reason: nextAllow
          ? 'Granted via Jaystarbliss Ecosystem Admin Center'
          : 'Revoked via Jaystarbliss Ecosystem Admin Center',
      });
      toast.success(
        nextAllow
          ? `Private Hub access granted for ${link.displayName}.`
          : `Private Hub access immediately revoked for ${link.displayName} (identity link preserved).`
      );
      await loadData(true);
    } catch (err: any) {
      toast.error(err?.message || 'Unable to update Private Hub entitlement.');
    } finally {
      setUpdatingStudentId(null);
    }
  };

  const handleRetryRequestSync = async (requestId: string) => {
    setRetryingRequestId(requestId);
    try {
      const res = await retryIdentityLinkSyncAction(requestId);
      toast.success(`Identity link sync retried — current sync status: ${res.syncStatus}.`);
      await loadData(true);
    } catch (err: any) {
      toast.error(err?.message || 'Unable to retry identity-link synchronization.');
    } finally {
      setRetryingRequestId(null);
    }
  };

  const handleConfirmModalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmModal) return;

    const note = decisionNote.trim();
    if (
      (confirmModal.kind === 'unlink' ||
        (confirmModal.kind === 'review' && confirmModal.decision !== 'approve')) &&
      note.length < 4
    ) {
      toast.error('Please enter a brief audit reason/note (at least 4 characters).');
      return;
    }

    setSubmittingDecision(true);
    try {
      if (confirmModal.kind === 'review') {
        const res = await reviewIdentityLinkRequestAction({
          requestId: confirmModal.request.requestId,
          decision: confirmModal.decision,
          reviewNote: note || undefined,
        });
        if (confirmModal.decision === 'approve') {
          toast.success(
            res.request.status === 'ACTIVE'
              ? `Identity link approved and confirmed active for ${confirmModal.request.studentDisplayName}.`
              : `Identity link approved (${res.request.status.replace(/_/g, ' ')}) — Private Hub entitlement unchanged.`
          );
        } else if (confirmModal.decision === 'request_more_verification') {
          toast.success('Additional verification requested from Build Buds admin.');
        } else {
          toast.success('Identity-link request rejected.');
        }
      } else {
        await unlinkIdentityLinkAction({
          studentId: confirmModal.studentId,
          requestId: confirmModal.requestId || undefined,
          reason: note,
        });
        toast.success(
          `Identity link revoked for ${confirmModal.studentName}. SSO and cross-platform access disabled immediately.`
        );
      }

      setConfirmModal(null);
      setDecisionNote('');
      await loadData(true);
    } catch (err: any) {
      toast.error(err?.message || 'Unable to complete this identity governance action.');
    } finally {
      setSubmittingDecision(false);
    }
  };

  if (loading) {
    return (
      <div className="p-6 max-w-7xl mx-auto">
        <div className="bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 rounded-2xl p-10 text-center">
          <RefreshCw className="w-6 h-6 animate-spin text-[#B91C1C] mx-auto mb-3" />
          <p className="text-sm font-semibold text-slate-700 dark:text-zinc-200">
            Loading Jaystarbliss Ecosystem readiness and Build Buds integration telemetry...
          </p>
        </div>
      </div>
    );
  }

  if (error || !overview) {
    return (
      <div className="p-6 max-w-7xl mx-auto">
        <div className="bg-white dark:bg-[#111114] border border-red-200 dark:border-red-900/50 rounded-2xl p-6">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-[#B91C1C] shrink-0 mt-0.5" />
            <div className="flex-1">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Jaystarbliss Ecosystem Unavailable
              </h2>
              <p className="text-sm text-slate-600 dark:text-zinc-400 mt-1">
                {error || 'Unable to load ecosystem status.'}
              </p>
              <button
                type="button"
                onClick={() => void loadData()}
                className="mt-4 inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#1E293B] text-white text-xs font-bold hover:bg-slate-800 cursor-pointer"
              >
                <RefreshCw size={14} />
                Retry Connection
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const { integration, metrics, communityStatistics, cloudinaryConfigSummary } = overview;
  const isStrictSuperAdmin = Boolean(overview.actor?.isStrictSuperAdmin);
  const pendingIdentityCount = metrics.pendingIdentityLinkRequestsCount ?? 0;
  const syncPendingCount = metrics.syncPendingIdentityLinksCount ?? 0;
  const syncFailedCount = metrics.syncFailedIdentityLinksCount ?? 0;

  const statusTone =
    integration.status === 'CONNECTED'
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-300 dark:border-emerald-900/50'
      : integration.status === 'DEGRADED'
      ? 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/30 dark:text-red-300 dark:border-red-900/50'
      : integration.status === 'PARTIALLY_CONFIGURED'
      ? 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/30 dark:text-amber-300 dark:border-amber-900/50'
      : 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-zinc-800 dark:text-zinc-300 dark:border-zinc-700';

  const readinessItems = [
    {
      label: 'SSO Readiness',
      ready: integration.ssoReady,
      detail: integration.ssoReady ? 'Bidirectional SSO + approved links' : 'Service key required',
      icon: ShieldCheck,
    },
    {
      label: 'Service Auth (HMAC)',
      ready: integration.serviceAuthReady,
      detail: integration.serviceAuthReady
        ? `Key ID: ${integration.serviceKeyId || 'configured'}`
        : 'Not configured',
      icon: KeyRound,
    },
    {
      label: 'Webhook Delivery',
      ready: integration.webhookReady,
      detail: integration.webhookReady
        ? `Key ID: ${integration.webhookKeyId || 'configured'}`
        : 'Endpoint/secret missing',
      icon: Webhook,
    },
    {
      label: 'Cloudinary Signing',
      ready: integration.cloudinarySigningReady,
      detail: integration.cloudinarySigningReady ? 'Server-side signing active' : 'Env credentials missing',
      icon: Cloud,
    },
  ];

  const pubSummary = metrics.showcasePublicationSummary;

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <EcosystemWorkspaceNav />
      {/* Header */}
      <div className="relative overflow-hidden bg-gradient-to-br from-[#FFCB05]/[0.08] via-white to-[#D4006A]/[0.08] dark:from-[#FFCB05]/[0.07] dark:via-[#111114] dark:to-[#D4006A]/[0.12] border border-[#F97316]/35 dark:border-[#FFCB05]/25 rounded-2xl p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 shadow-sm">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-[#FFCB05] via-[#F97316] to-[#D4006A]" />
        <div className="flex items-start gap-3.5 min-w-0">
          <BuildBudsLogoContainer size="lg" active={integration.status === 'CONNECTED'} />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#1E293B] text-white text-[11px] font-mono font-bold uppercase tracking-wider">
                <Globe size={12} />
                Jaystarbliss Ecosystem {overview.contractVersion ? `V${overview.contractVersion}` : ''}
              </span>
              <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-bold ${statusTone}`}>
                {integration.status === 'CONNECTED' ? (
                  <CheckCircle2 size={13} />
                ) : (
                  <AlertTriangle size={13} />
                )}
                <span>Build Buds: {integration.status.replace(/_/g, ' ')}</span>
              </span>
              {isStrictSuperAdmin && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-red-50 text-[#B91C1C] dark:bg-red-950/40 dark:text-red-300 border border-red-200 dark:border-red-900/50 text-[11px] font-bold">
                  <ShieldCheck size={12} />
                  Super Admin Authority
                </span>
              )}
            </div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white mt-2.5 tracking-tight flex flex-wrap items-baseline gap-1.5">
              <span>Central Identity Authority &amp;</span>
              <BuildBudsWordmark className="text-2xl sm:text-[26px] leading-none" />
              <span>Integration Hub</span>
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-zinc-300 mt-1">
              Official authority for two-sided student identity linking, separate Private Hub entitlements, affiliated school synchronization, signed Cloudinary media, and Showcase editorial review for{' '}
              <a
                href={safeHttpsHref(integration.subdomain)}
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono text-[#B91C1C] dark:text-red-400 hover:underline inline-flex items-center gap-1"
              >
                {safeHttpsHref(integration.subdomain)}
                <ExternalLink size={12} />
              </a>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <Link
            to="/admin/ecosystem/showcase-submissions"
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#B91C1C] hover:bg-red-800 text-white text-xs font-bold transition-colors whitespace-nowrap shrink-0"
          >
            <FolderOpen size={14} />
            Incoming Showcase Submissions
            {metrics.pendingShowcaseReviewCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-md bg-white/20 text-[11px] font-black tabular-nums">
                {metrics.pendingShowcaseReviewCount}
              </span>
            )}
          </Link>
          <button
            type="button"
            onClick={() => void loadData(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} />
            Refresh
          </button>
        </div>
      </div>

      {/* Integration Readiness Strip (Truthful Verification) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {readinessItems.map((item) => {
          const Icon = item.icon;
          return (
            <div
              key={item.label}
              className="bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 rounded-xl p-4 flex items-start gap-3"
            >
              <div
                className={`p-2 rounded-lg shrink-0 ${
                  item.ready
                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                    : 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300'
                }`}
              >
                <Icon size={16} />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-bold text-slate-900 dark:text-white">{item.label}</span>
                  <span
                    className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                      item.ready
                        ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                        : 'bg-slate-100 text-slate-600 dark:bg-zinc-800 dark:text-zinc-400'
                    }`}
                  >
                    {item.ready ? 'READY' : 'PENDING'}
                  </span>
                </div>
                <p className="text-[11px] font-mono text-slate-500 dark:text-zinc-400 mt-1 truncate">
                  {item.detail}
                </p>
              </div>
            </div>
          );
        })}
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
        <div className="bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-zinc-400">Identity-Link Queue</span>
            <Link2 size={16} className={pendingIdentityCount > 0 ? 'text-[#B91C1C]' : 'text-[#1E293B] dark:text-zinc-300'} />
          </div>
          <p className="text-2xl font-black text-slate-900 dark:text-white mt-2 tabular-nums">
            {pendingIdentityCount}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-zinc-400 mt-1">
            {syncPendingCount} sync pending • {syncFailedCount} sync failed
          </p>
        </div>

        <div className="bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-zinc-400">Linked Students (SSO)</span>
            <Users size={16} className="text-[#1E293B] dark:text-zinc-300" />
          </div>
          <p className="text-2xl font-black text-slate-900 dark:text-white mt-2 tabular-nums">
            {metrics.linkedStudentsCount}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-zinc-400 mt-1">
            {metrics.activePrivateHubLinkedCount} with explicit active Private Hub grant
          </p>
        </div>

        <div className="bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-zinc-400">Approved Affiliated Schools</span>
            <School size={16} className="text-[#1E293B] dark:text-zinc-300" />
          </div>
          <p className="text-2xl font-black text-slate-900 dark:text-white mt-2 tabular-nums">
            {metrics.approvedAffiliatedSchoolsCount}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-zinc-400 mt-1">
            Last school sync: {formatDateTime(integration.lastSuccessfulSchoolSyncAt)}
          </p>
        </div>

        <div className="bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-zinc-400">Showcase Pipeline</span>
            <FolderOpen size={16} className="text-[#B91C1C]" />
          </div>
          <p className="text-2xl font-black text-slate-900 dark:text-white mt-2 tabular-nums">
            {metrics.pendingShowcaseReviewCount}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-zinc-400 mt-1">
            {pubSummary?.approvedAwaitingPublish ?? metrics.approvedAwaitingPublishCount} approved •{' '}
            {pubSummary?.published ?? metrics.publishedBuildBudsProjectsCount} published
          </p>
        </div>

        <div className="bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-zinc-400">Failed Sync Events</span>
            {metrics.failedSyncEventsCount > 0 ? (
              <ShieldAlert size={16} className="text-[#B91C1C]" />
            ) : (
              <ShieldCheck size={16} className="text-emerald-600" />
            )}
          </div>
          <p className="text-2xl font-black text-slate-900 dark:text-white mt-2 tabular-nums">
            {metrics.failedSyncEventsCount}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-zinc-400 mt-1">
            Last webhook success: {formatDateTime(integration.lastSuccessfulSyncAt)}
          </p>
        </div>
      </div>

      {/* Build Buds Identity-Link Approval Queue (Super Admin Authoritative Governance) */}
      <div className="bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-zinc-800">
          <div>
            <div className="flex items-center gap-2.5">
              <BuildBudsLogoContainer size="xs" />
              <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-baseline gap-1.5">
                <BuildBudsWordmark className="text-lg leading-none" />
                <span>Identity-Link Requests</span>
              </h2>
              {pendingIdentityCount > 0 && (
                <span className="px-2 py-0.5 rounded-md bg-[#B91C1C] text-white text-[11px] font-black tabular-nums">
                  {pendingIdentityCount} pending
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1">
              Two-sided verification workflow: Build Buds admins submit link requests; only a Jaystarbliss Super Admin can approve, request more verification, reject, or revoke canonical 1-to-1 links.
            </p>
          </div>
          <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 text-[11px] font-semibold text-slate-600 dark:text-zinc-300 self-start lg:self-auto">
            <Lock size={12} className="text-[#B91C1C] shrink-0" />
            <span>Approving an identity link NEVER grants Private Hub access</span>
          </div>
        </div>

        {!isStrictSuperAdmin ? (
          <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 flex items-start gap-3">
            <ShieldAlert size={18} className="text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="text-xs text-amber-900 dark:text-amber-200">
              <p className="font-bold">Super Admin Approval Authority Required</p>
              <p className="mt-0.5">
                Your current administrator account does not hold strict Jaystarbliss Super Admin authority. Only Super Admins can view and approve/reject Build Buds identity-link requests or unlink accounts.
              </p>
            </div>
          </div>
        ) : (
          <>
            {/* Status Filter Chips */}
            <div className="flex flex-wrap items-center gap-1.5">
              {LINK_STATUS_FILTERS.map((f) => {
                const count =
                  f.value === 'all'
                    ? linkRequests.length
                    : linkRequests.filter((r) => r.status === f.value).length;
                const active = statusFilter === f.value;
                return (
                  <button
                    key={f.value}
                    type="button"
                    onClick={() => setStatusFilter(f.value)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#1E293B] text-white border-[#1E293B] dark:bg-white dark:text-slate-900 dark:border-white'
                        : 'bg-white dark:bg-zinc-900 text-slate-600 dark:text-zinc-300 border-slate-200 dark:border-zinc-700 hover:bg-slate-50 dark:hover:bg-zinc-800'
                    }`}
                  >
                    {f.label}
                    <span className="ml-1.5 opacity-75 tabular-nums">({count})</span>
                  </button>
                );
              })}
            </div>

            {filteredRequests.length === 0 ? (
              <div className="p-8 rounded-xl bg-slate-50 dark:bg-zinc-900/60 border border-dashed border-slate-200 dark:border-zinc-800 text-center">
                <Link2 size={22} className="mx-auto text-slate-400 mb-2" />
                <p className="text-xs font-bold text-slate-700 dark:text-zinc-200">
                  No identity-link requests in this view
                </p>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                  When a Build Buds admin submits a student linking request via the signed integration API, it will appear here for Super Admin verification.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {filteredRequests.map((req) => {
                  const badge = getLinkStatusBadge(req.status);
                  const canReview =
                    req.status === 'PENDING_JAYSTARBLISS_APPROVAL' ||
                    req.status === 'ADDITIONAL_VERIFICATION_REQUESTED';
                  const canRetrySync =
                    req.status === 'APPROVED_SYNC_PENDING' || req.status === 'SYNC_FAILED';
                  const canRevoke =
                    req.status === 'ACTIVE' ||
                    req.status === 'APPROVED_SYNC_PENDING' ||
                    req.status === 'SYNC_FAILED';

                  return (
                    <div
                      key={req.requestId}
                      className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/60 dark:bg-zinc-900/40 p-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-black tracking-wide ${badge.className}`}
                          >
                            {badge.label}
                          </span>
                          <span className="text-[11px] font-mono text-slate-500 dark:text-zinc-400">
                            {req.requestId}
                          </span>
                          <span className="text-[11px] text-slate-400">·</span>
                          <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                            Requested {formatDateTime(req.createdAt)}
                          </span>
                        </div>
                        <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                          Requested by Build Buds Admin:{' '}
                          <strong className="text-slate-800 dark:text-zinc-200">
                            {req.requestedByBuildBudsAdmin?.adminName || 'Build Buds Admin'}
                          </strong>
                          {req.requestedByBuildBudsAdmin?.adminEmail
                            ? ` (${req.requestedByBuildBudsAdmin.adminEmail})`
                            : ''}
                        </span>
                      </div>

                      {/* Side-by-side comparison */}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                        <div className="p-3.5 rounded-xl bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">
                            Build Buds Account (Requesting Side)
                          </p>
                          <p className="font-bold text-slate-900 dark:text-white">
                            {req.buildBudsDisplayName}
                          </p>
                          <p className="text-[11px] font-mono text-slate-500 dark:text-zinc-400 mt-0.5">
                            UID: {req.buildBudsUid}
                          </p>
                          {req.buildBudsEmail && (
                            <p className="text-[11px] text-slate-600 dark:text-zinc-300 mt-0.5">
                              Email: {req.buildBudsEmail}
                            </p>
                          )}
                          {req.verificationEvidence?.summary && (
                            <div className="mt-2 p-2 rounded-lg bg-slate-50 dark:bg-zinc-900 border border-slate-200/80 dark:border-zinc-800 text-[11px] text-slate-600 dark:text-zinc-300">
                              <strong className="text-slate-800 dark:text-zinc-100">
                                Evidence ({req.verificationEvidence.matchMethod || 'admin_verified'}):
                              </strong>{' '}
                              {req.verificationEvidence.summary}
                            </div>
                          )}
                        </div>

                        <div className="p-3.5 rounded-xl bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">
                            Official Jaystarbliss Student (Authoritative Record)
                          </p>
                          <p className="font-bold text-slate-900 dark:text-white">
                            {req.studentDisplayName}
                          </p>
                          <p className="text-[11px] font-mono text-slate-500 dark:text-zinc-400 mt-0.5">
                            Student ID: {req.jaystarblissStudentId}
                          </p>
                          <p className="text-[11px] text-slate-600 dark:text-zinc-300 mt-0.5">
                            School: {req.schoolName || 'Individual / Independent'} · Status:{' '}
                            <strong>{req.studentVerificationStatus}</strong>
                          </p>
                          <p className="text-[11px] mt-1.5 text-slate-500 dark:text-zinc-400">
                            Private Hub Policy:{' '}
                            <strong className="text-slate-700 dark:text-zinc-300">
                              Strictly separate — unchanged by identity-link approval
                            </strong>
                          </p>
                        </div>
                      </div>

                      {req.reviewNote && (
                        <p className="text-xs text-slate-600 dark:text-zinc-300 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 rounded-lg px-3 py-2">
                          <strong>Super Admin Review Note:</strong> {req.reviewNote}
                          {req.reviewedBy?.adminName ? ` — ${req.reviewedBy.adminName}` : ''}
                        </p>
                      )}

                      {req.lastSyncError && (
                        <p className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 rounded-lg px-3 py-2">
                          <strong>Last Build Buds Sync Error:</strong> {req.lastSyncError}
                        </p>
                      )}

                      {/* Action Row */}
                      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                        {canReview && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setDecisionNote('');
                                setConfirmModal({
                                  kind: 'review',
                                  request: req,
                                  decision: 'reject',
                                });
                              }}
                              className="px-3 py-1.5 rounded-lg border border-red-200 dark:border-red-900/60 text-[#B91C1C] dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40 text-xs font-bold cursor-pointer"
                            >
                              Reject
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setDecisionNote('');
                                setConfirmModal({
                                  kind: 'review',
                                  request: req,
                                  decision: 'request_more_verification',
                                });
                              }}
                              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 text-xs font-bold cursor-pointer"
                            >
                              Request More Verification
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setDecisionNote('');
                                setConfirmModal({
                                  kind: 'review',
                                  request: req,
                                  decision: 'approve',
                                });
                              }}
                              className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <CheckCircle2 size={13} />
                              Approve Identity Link
                            </button>
                          </>
                        )}
                        {canRetrySync && (
                          <button
                            type="button"
                            disabled={retryingRequestId === req.requestId}
                            onClick={() => void handleRetryRequestSync(req.requestId)}
                            className="px-3 py-1.5 rounded-lg bg-[#1E293B] hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            <RotateCcw
                              size={12}
                              className={retryingRequestId === req.requestId ? 'animate-spin' : ''}
                            />
                            Retry Sync to Build Buds
                          </button>
                        )}
                        {canRevoke && (
                          <button
                            type="button"
                            onClick={() => {
                              setDecisionNote('');
                              setConfirmModal({
                                kind: 'unlink',
                                studentId: req.jaystarblissStudentId,
                                studentName: req.studentDisplayName,
                                buildBudsUid: req.buildBudsUid,
                                requestId: req.requestId,
                              });
                            }}
                            className="px-3 py-1.5 rounded-lg border border-red-200 dark:border-red-900/60 text-[#B91C1C] dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Link2Off size={12} />
                            Unlink / Revoke
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>

      {/* Live Build Buds Community Statistics (NEVER mocked or fabricated) */}
      <div className="bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 rounded-2xl p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-zinc-800">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Build Buds Community Statistics (Authenticated Live Feed)
            </h2>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
              Verified server-to-server aggregate telemetry. Connection is only reported as CONNECTED when live authenticated communication succeeds.
            </p>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold border self-start sm:self-auto ${
              communityStatistics.available
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-300 dark:border-emerald-900/50'
                : 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-zinc-800 dark:text-zinc-300 dark:border-zinc-700'
            }`}
          >
            {communityStatistics.available ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
            {communityStatistics.status}
          </span>
        </div>

        {communityStatistics.available && communityStatistics.metrics ? (
          <div className="space-y-3 pt-4">
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
              {[
                {
                  label: 'Registered Builders',
                  value: communityStatistics.metrics.registeredBuilders,
                  sub: `${communityStatistics.metrics.verifiedJaystarblissBuilders} verified JBS`,
                },
                {
                  label: `Active Builders (${communityStatistics.metrics.activeBuilders.windowDays}d)`,
                  value: communityStatistics.metrics.activeBuilders.count,
                  sub: 'Recent activity window',
                },
                {
                  label: 'Published Projects',
                  value: communityStatistics.metrics.publishedProjects.total,
                  sub: `${communityStatistics.metrics.publishedProjects.publicCount} public • ${communityStatistics.metrics.publishedProjects.privateHubCount} Private Hub`,
                },
                {
                  label: 'Showcase Submissions',
                  value: communityStatistics.metrics.approvedShowcases.submittedCount,
                  sub: `${communityStatistics.metrics.approvedShowcases.approvedCount} approved • ${communityStatistics.metrics.approvedShowcases.publishedCount} live`,
                },
                {
                  label: 'Participating Schools',
                  value: communityStatistics.metrics.schoolParticipation.activeParticipatingSchoolsCount,
                  sub: `${communityStatistics.metrics.schoolParticipation.syncedApprovedSchoolsCount} synced approved`,
                },
                {
                  label: 'School-Linked Builders',
                  value: communityStatistics.metrics.schoolParticipation.schoolLinkedBuildersCount,
                  sub:
                    typeof communityStatistics.metrics.pendingModerationCount === 'number'
                      ? `${communityStatistics.metrics.pendingModerationCount} pending moderation`
                      : `Generated ${formatDateTime(communityStatistics.metrics.generatedAt)}`,
                },
              ].map((item) => (
                <div
                  key={item.label}
                  className="p-3.5 rounded-xl bg-slate-50 dark:bg-zinc-900/70 border border-slate-200/80 dark:border-zinc-800"
                >
                  <p className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">{item.label}</p>
                  <p className="text-xl font-black text-slate-900 dark:text-white mt-1 tabular-nums">
                    {item.value}
                  </p>
                  <p className="text-[10px] text-slate-500 dark:text-zinc-400 mt-1 truncate">{item.sub}</p>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="mt-4 p-4 rounded-xl bg-slate-50 dark:bg-zinc-900/60 border border-dashed border-slate-300 dark:border-zinc-700 flex items-start gap-3">
            <AlertTriangle size={18} className="text-amber-600 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-bold text-slate-800 dark:text-zinc-200">
                Live Community Statistics Unavailable
              </p>
              <p className="text-xs text-slate-600 dark:text-zinc-400 mt-1">
                {communityStatistics.errorMessage ||
                  'Live telemetry from Build Buds is currently unavailable. Configure BUILD_BUDS_COMMUNITY_STATISTICS_URL and canonical HMAC credentials to enable live community metrics.'}
              </p>
              <p className="text-[11px] text-slate-400 dark:text-zinc-500 mt-1.5">
                Last checked: {formatDateTime(communityStatistics.fetchedAt)}
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Sync Controls, SSO/Entitlement Diagnostics & Shared Cloudinary Configuration */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Sync Pipeline &amp; Live Diagnostics
              </h2>
              <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                Canonical V1.1 HMAC-SHA256 webhooks with replay-protected nonces, acknowledgements, and exponential retry ledger.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800">
              <span className="text-slate-500 dark:text-zinc-400 block">Last Successful SSO</span>
              <span className="font-bold text-slate-900 dark:text-white mt-0.5 block">
                {formatDateTime(integration.lastSuccessfulSsoAt)}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800">
              <span className="text-slate-500 dark:text-zinc-400 block">Last Entitlement Check</span>
              <span className="font-bold text-slate-900 dark:text-white mt-0.5 block">
                {formatDateTime(integration.lastEntitlementCheckAt)}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800">
              <span className="text-slate-500 dark:text-zinc-400 block">Last Successful School Sync</span>
              <span className="font-bold text-slate-900 dark:text-white mt-0.5 block">
                {formatDateTime(integration.lastSuccessfulSchoolSyncAt)}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800">
              <span className="text-slate-500 dark:text-zinc-400 block">Live Communication</span>
              <span className="font-bold text-slate-900 dark:text-white mt-0.5 block">
                {integration.liveCommunicationVerified ? 'Verified Live' : 'Unverified / Offline'}
              </span>
            </div>
          </div>

          {integration.lastSyncError && (
            <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-xs text-red-800 dark:text-red-300">
              <strong>Last sync notice:</strong> {integration.lastSyncError}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleSyncApprovedSchools}
              disabled={syncingSchools}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#1E293B] hover:bg-slate-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              <School size={14} />
              {syncingSchools ? 'Syncing Schools...' : 'Sync Approved Schools Now'}
            </button>
            <button
              type="button"
              onClick={handleRetrySyncs}
              disabled={retrying}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              <RotateCcw size={14} className={retrying ? 'animate-spin' : ''} />
              {retrying ? 'Retrying...' : `Retry Failed Events (${metrics.failedSyncEventsCount})`}
            </button>
          </div>
        </div>

        {/* Shared Cloudinary Governance Summary */}
        <div className="bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Cloud size={16} className="text-[#1E293B] dark:text-zinc-300" />
                Shared Cloudinary Media Governance
              </h2>
              <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                Server-signed uploads isolate Build Buds and Jaystarbliss folders and verify ownership records before Showcase reuse.
              </p>
            </div>
            <span
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                cloudinaryConfigSummary.signingReady
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-300'
                  : 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/30 dark:text-amber-300'
              }`}
            >
              {cloudinaryConfigSummary.signingReady ? 'Signing Ready' : 'Env Required'}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs font-mono">
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800">
              <span className="text-[10px] font-sans uppercase tracking-wider text-slate-400 block">Build Buds Folder</span>
              <span className="text-slate-900 dark:text-zinc-100 font-bold">{cloudinaryConfigSummary.buildBudsFolder}/</span>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800">
              <span className="text-[10px] font-sans uppercase tracking-wider text-slate-400 block">Jaystarbliss Folder</span>
              <span className="text-slate-900 dark:text-zinc-100 font-bold">{cloudinaryConfigSummary.jaystarblissFolder}/</span>
            </div>
          </div>

          <div className="text-[11px] text-slate-600 dark:text-zinc-400 space-y-1">
            <p className="font-semibold text-slate-700 dark:text-zinc-300">Configured Signed Presets:</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 font-mono text-[11px]">
              {Object.entries(cloudinaryConfigSummary.presets).map(([key, val]) => (
                <div key={key} className="truncate text-slate-500 dark:text-zinc-400">
                  • {val}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Linked Students & Immediate Private Hub Authority Control */}
      <div className="bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 rounded-2xl p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-slate-200 dark:border-zinc-800">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Approved Linked Students &amp; Separate Private Hub Entitlement Control
            </h2>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
              Identity linking and Private Hub eligibility are strictly separate. Revoking Private Hub access keeps the student&apos;s linked identity intact; unlinking revokes cross-platform SSO immediately.
            </p>
          </div>
          <Link
            to="/admin/ecosystem/showcase-submissions"
            className="text-xs font-bold text-[#B91C1C] dark:text-red-400 hover:underline inline-flex items-center gap-1"
          >
            Open Showcase Review Center
            <ArrowRight size={13} />
          </Link>
        </div>

        {linkedStudents.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-zinc-400 py-6 text-center">
            No students currently have an approved Build Buds identity link. Once a Super Admin approves a Build Buds identity-link request, the linked student and separate Private Hub controls will appear here.
          </p>
        ) : (
          <div className="overflow-x-auto mt-3">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-zinc-800 text-slate-500 dark:text-zinc-400">
                  <th className="py-2.5 pr-4 font-semibold">Student</th>
                  <th className="py-2.5 pr-4 font-semibold">School</th>
                  <th className="py-2.5 pr-4 font-semibold">Identity Link</th>
                  <th className="py-2.5 pr-4 font-semibold">Private Hub</th>
                  <th className="py-2.5 pr-4 font-semibold">Last Verified</th>
                  <th className="py-2.5 text-right font-semibold">Authority Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                {linkedStudents.map((link) => {
                  const linkBadge = getLinkStatusBadge(link.linkStatus || link.verificationStatus);
                  const isRevoked = link.linkStatus === 'REVOKED' || Boolean(link.revokedAt);
                  return (
                    <tr key={link.jaystarblissStudentId}>
                      <td className="py-3 pr-4">
                        <p className="font-bold text-slate-900 dark:text-white">{link.displayName}</p>
                        <p className="text-[11px] font-mono text-slate-400">
                          {link.jaystarblissStudentId}
                          {link.buildBudsUid ? ` → ${link.buildBudsUid}` : ''}
                        </p>
                      </td>
                      <td className="py-3 pr-4 text-slate-600 dark:text-zinc-300">
                        {link.schoolName || 'Individual / Independent'}
                      </td>
                      <td className="py-3 pr-4">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border font-bold text-[10px] ${linkBadge.className}`}
                        >
                          {linkBadge.label}
                        </span>
                      </td>
                      <td className="py-3 pr-4">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-bold text-[11px] ${
                            link.privateHubEligible
                              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                              : 'bg-slate-100 text-slate-600 dark:bg-zinc-800 dark:text-zinc-300'
                          }`}
                        >
                          {link.privateHubEligible ? 'ELIGIBLE' : link.entitlementStatus}
                        </span>
                      </td>
                      <td className="py-3 pr-4 text-slate-500 dark:text-zinc-400">
                        {formatDateTime(link.lastVerifiedAt)}
                      </td>
                      <td className="py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={updatingStudentId === link.jaystarblissStudentId || isRevoked}
                            onClick={() => void handleTogglePrivateHub(link)}
                            className={`px-3 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer disabled:opacity-50 ${
                              link.privateHubEligible
                                ? 'bg-red-50 text-[#B91C1C] hover:bg-red-100 dark:bg-red-950/40 dark:text-red-300'
                                : 'bg-emerald-600 text-white hover:bg-emerald-700'
                            }`}
                          >
                            {updatingStudentId === link.jaystarblissStudentId
                              ? 'Updating...'
                              : link.privateHubEligible
                              ? 'Revoke Private Hub'
                              : 'Grant Private Hub'}
                          </button>
                          {isStrictSuperAdmin && !isRevoked && (
                            <button
                              type="button"
                              onClick={() => {
                                setDecisionNote('');
                                setConfirmModal({
                                  kind: 'unlink',
                                  studentId: link.jaystarblissStudentId,
                                  studentName: link.displayName,
                                  buildBudsUid: link.buildBudsUid,
                                  requestId: link.approvalRequestId || null,
                                });
                              }}
                              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 text-slate-600 dark:text-zinc-300 hover:bg-red-50 hover:text-[#B91C1C] dark:hover:bg-red-950/30 text-[11px] font-bold cursor-pointer"
                              title="Unlink Build Buds identity"
                            >
                              Unlink
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Recent Identity & Entitlement Audit Log */}
      {isStrictSuperAdmin && overview.recentIdentityAuditLogs && (
        <div className="bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 rounded-2xl p-5 sm:p-6">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <FileSearch size={16} className="text-[#1E293B] dark:text-zinc-300" />
              Immutable Identity-Link Audit Log
            </h2>
            <span className="text-[11px] font-mono text-slate-400">Append-only server ledger</span>
          </div>
          {overview.recentIdentityAuditLogs.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-zinc-400 py-4 text-center">
              No identity-link audit events have been recorded yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-zinc-800 text-slate-500 dark:text-zinc-400">
                    <th className="py-2 pr-4 font-semibold">Action</th>
                    <th className="py-2 pr-4 font-semibold">Actor</th>
                    <th className="py-2 pr-4 font-semibold">Student / Build Buds UID</th>
                    <th className="py-2 pr-4 font-semibold">Transition</th>
                    <th className="py-2 font-semibold">Recorded</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                  {overview.recentIdentityAuditLogs.slice(0, 20).map((log) => (
                    <tr key={log.auditId}>
                      <td className="py-2.5 pr-4 font-mono text-[11px] text-slate-800 dark:text-zinc-200">
                        {log.action}
                      </td>
                      <td className="py-2.5 pr-4 text-slate-600 dark:text-zinc-300">
                        {log.actorName}{' '}
                        <span className="text-[10px] text-slate-400">({log.actorRole})</span>
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-[11px] text-slate-500 dark:text-zinc-400">
                        {log.jaystarblissStudentId || '—'}
                        {log.buildBudsUid ? ` / ${log.buildBudsUid}` : ''}
                      </td>
                      <td className="py-2.5 pr-4 text-[11px] text-slate-600 dark:text-zinc-300">
                        {log.previousStatus ? `${log.previousStatus} → ` : ''}
                        <strong>{log.resultingStatus || '—'}</strong>
                        {log.reason && (
                          <p className="text-[10px] text-slate-400 max-w-xs truncate">{log.reason}</p>
                        )}
                      </td>
                      <td className="py-2.5 text-slate-500 dark:text-zinc-400">
                        {formatDateTime(log.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Recent Sync Event Ledger */}
      <div className="bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 rounded-2xl p-5 sm:p-6">
        <h2 className="text-base font-bold text-slate-900 dark:text-white mb-3">
          Recent Outbound Synchronization Events
        </h2>
        {overview.recentSyncEvents.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-zinc-400 py-4 text-center">
            No synchronization events have been recorded yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-zinc-800 text-slate-500 dark:text-zinc-400">
                  <th className="py-2 pr-4 font-semibold">Event</th>
                  <th className="py-2 pr-4 font-semibold">Entity</th>
                  <th className="py-2 pr-4 font-semibold">Status</th>
                  <th className="py-2 pr-4 font-semibold">Attempts</th>
                  <th className="py-2 font-semibold">Updated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                {overview.recentSyncEvents.map((ev) => (
                  <tr key={ev.eventId}>
                    <td className="py-2.5 pr-4 font-mono text-slate-800 dark:text-zinc-200">{ev.eventType}</td>
                    <td className="py-2.5 pr-4 font-mono text-slate-500 dark:text-zinc-400">
                      {ev.entityType}/{ev.entityId}
                    </td>
                    <td className="py-2.5 pr-4">
                      <span
                        className={`px-2 py-0.5 rounded-md font-bold text-[10px] ${
                          ev.status === 'DELIVERED'
                            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                            : ev.status === 'FAILED'
                            ? 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300'
                            : 'bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
                        }`}
                      >
                        {ev.status}
                      </span>
                      {ev.acknowledgedAt && (
                        <span className="ml-1.5 text-[10px] text-emerald-600 dark:text-emerald-400">
                          Ack {formatDateTime(ev.acknowledgedAt)}
                        </span>
                      )}
                      {ev.lastError && (
                        <p className="text-[11px] text-red-600 dark:text-red-400 mt-1 max-w-md truncate">
                          {ev.lastError}
                        </p>
                      )}
                    </td>
                    <td className="py-2.5 pr-4 tabular-nums text-slate-600 dark:text-zinc-300">
                      {ev.attempts}/{ev.maxAttempts}
                      {ev.nextRetryAt && ev.status !== 'DELIVERED' && (
                        <span className="block text-[10px] text-slate-400">
                          Next: {formatDateTime(ev.nextRetryAt)}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 text-slate-500 dark:text-zinc-400">
                      {formatDateTime(ev.updatedAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Deliberate Confirmation Modal for Identity-Link Review & Unlink */}
      {confirmModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 shadow-2xl p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                  {confirmModal.kind === 'unlink'
                    ? 'Revoke & Unlink Student Identity'
                    : confirmModal.decision === 'approve'
                    ? 'Confirm Identity-Link Approval'
                    : confirmModal.decision === 'request_more_verification'
                    ? 'Request Additional Verification'
                    : 'Reject Identity-Link Request'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                  {confirmModal.kind === 'unlink'
                    ? `${confirmModal.studentName} (${confirmModal.studentId})`
                    : `${confirmModal.request.buildBudsDisplayName} ↔ ${confirmModal.request.studentDisplayName}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setConfirmModal(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-500 cursor-pointer"
                aria-label="Close confirmation dialog"
              >
                <X size={16} />
              </button>
            </div>

            {confirmModal.kind === 'review' && confirmModal.decision === 'approve' && (
              <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 text-xs text-emerald-900 dark:text-emerald-200 space-y-1">
                <p className="font-bold flex items-center gap-1.5">
                  <ShieldCheck size={14} />
                  Canonical 1-to-1 Identity Link Only
                </p>
                <p>
                  This links Build Buds UID{' '}
                  <code className="font-mono font-bold">{confirmModal.request.buildBudsUid}</code> to
                  official Jaystarbliss Student{' '}
                  <code className="font-mono font-bold">
                    {confirmModal.request.jaystarblissStudentId}
                  </code>
                  . Private Hub entitlement will <strong>NOT</strong> be granted by this approval.
                </p>
              </div>
            )}

            {confirmModal.kind === 'unlink' && (
              <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-xs text-red-900 dark:text-red-200 space-y-1">
                <p className="font-bold flex items-center gap-1.5">
                  <Clock size={14} />
                  Immediate Fail-Closed Revocation
                </p>
                <p>
                  SSO and project sharing between Jaystarbliss and Build Buds will stop immediately,
                  even if Build Buds is temporarily unreachable when the revocation webhook is sent.
                </p>
              </div>
            )}

            <form onSubmit={handleConfirmModalSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-zinc-300 mb-1.5">
                  {confirmModal.kind === 'review' && confirmModal.decision === 'approve'
                    ? 'Optional Verification Audit Note'
                    : 'Audit Reason / Note *'}
                </label>
                <textarea
                  rows={3}
                  required={
                    confirmModal.kind === 'unlink' ||
                    (confirmModal.kind === 'review' && confirmModal.decision !== 'approve')
                  }
                  value={decisionNote}
                  onChange={(e) => setDecisionNote(e.target.value)}
                  placeholder={
                    confirmModal.kind === 'unlink'
                      ? 'Explain why this Build Buds identity link is being revoked...'
                      : confirmModal.decision === 'approve'
                      ? 'Optional note recorded in the immutable identity audit log...'
                      : 'Provide clear instructions or the reason for this decision...'
                  }
                  className="w-full rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3.5 py-2 text-xs text-slate-900 dark:text-white focus:ring-2 focus:ring-[#B91C1C] outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmModal(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 text-xs font-bold text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingDecision}
                  className={`px-4 py-2 rounded-xl text-white text-xs font-bold cursor-pointer disabled:opacity-50 ${
                    confirmModal.kind === 'review' && confirmModal.decision === 'approve'
                      ? 'bg-emerald-600 hover:bg-emerald-700'
                      : confirmModal.kind === 'review' &&
                        confirmModal.decision === 'request_more_verification'
                      ? 'bg-[#1E293B] hover:bg-slate-800'
                      : 'bg-[#B91C1C] hover:bg-red-800'
                  }`}
                >
                  {submittingDecision
                    ? 'Processing...'
                    : confirmModal.kind === 'unlink'
                    ? 'Confirm Revocation'
                    : confirmModal.decision === 'approve'
                    ? 'Approve Link'
                    : confirmModal.decision === 'request_more_verification'
                    ? 'Send Verification Request'
                    : 'Confirm Rejection'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminEcosystem;
