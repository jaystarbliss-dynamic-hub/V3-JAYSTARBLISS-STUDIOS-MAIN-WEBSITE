import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Cloud,
  ExternalLink,
  FolderOpen,
  Globe,
  KeyRound,
  RefreshCw,
  RotateCcw,
  School,
  ShieldAlert,
  ShieldCheck,
  Users,
  Webhook,
  XCircle,
} from 'lucide-react';
import {
  fetchEcosystemOverview,
  fetchLinkedEcosystemStudents,
  retryEcosystemSyncEvents,
  triggerApprovedSchoolsSync,
  updateStudentPrivateHubAccess,
  type EcosystemOverviewResponse,
} from '../../services/ecosystemService';
import type { EcosystemIdentityLinkRecord } from '../../../api/_lib/ecosystem/types';
import { useToast } from '../../contexts/ToastContext';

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

const AdminEcosystem: React.FC = () => {
  const { toast } = useToast();
  const [overview, setOverview] = useState<EcosystemOverviewResponse | null>(null);
  const [linkedStudents, setLinkedStudents] = useState<EcosystemIdentityLinkRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [syncingSchools, setSyncingSchools] = useState(false);
  const [updatingStudentId, setUpdatingStudentId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadData = async (silent = false) => {
    if (!silent) setLoading(true);
    else setRefreshing(true);
    setError(null);
    try {
      const [ov, links] = await Promise.all([
        fetchEcosystemOverview(),
        fetchLinkedEcosystemStudents().catch(() => []),
      ]);
      setOverview(ov);
      setLinkedStudents(links);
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
          : `Private Hub access immediately revoked for ${link.displayName}.`
      );
      await loadData(true);
    } catch (err: any) {
      toast.error(err?.message || 'Unable to update Private Hub entitlement.');
    } finally {
      setUpdatingStudentId(null);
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
      detail: integration.ssoReady ? 'OAuth code + state/nonce ready' : 'Service key required',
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
    <div className="p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 rounded-2xl p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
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
              Build Buds: {integration.status.replace(/_/g, ' ')}
            </span>
          </div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white mt-2.5 tracking-tight">
            Central Identity Authority &amp; Build Buds Integration Hub
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-zinc-400 mt-1">
            Official authority for student identity, explicit Private Hub entitlements, affiliated school synchronization, signed Cloudinary media, and Showcase editorial review for{' '}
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

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <Link
            to="/admin/ecosystem/showcase-submissions"
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#B91C1C] hover:bg-red-800 text-white text-xs font-bold transition-colors"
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
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 text-xs font-bold cursor-pointer disabled:opacity-50"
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
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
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
            <span className="text-xs font-semibold text-slate-500 dark:text-zinc-400">Showcase Publication Pipeline</span>
            <FolderOpen size={16} className="text-[#B91C1C]" />
          </div>
          <p className="text-2xl font-black text-slate-900 dark:text-white mt-2 tabular-nums">
            {metrics.pendingShowcaseReviewCount}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-zinc-400 mt-1">
            {pubSummary?.approvedAwaitingPublish ?? metrics.approvedAwaitingPublishCount} approved •{' '}
            {pubSummary?.published ?? metrics.publishedBuildBudsProjectsCount} published •{' '}
            {pubSummary?.changesRequested ?? 0} changes req.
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

      {/* Sync Controls & Shared Cloudinary Configuration */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                School, Entitlement &amp; Showcase Webhook Pipeline
              </h2>
              <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                Canonical V1.1 HMAC-SHA256 webhooks with replay-protected nonces and idempotent retry ledger.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs">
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
              SSO-Linked Students &amp; Explicit Private Hub Entitlement Control
            </h2>
            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
              School affiliation alone never grants Private Hub access. Grants and revocations take effect immediately on Build Buds posting and upload checks.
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
            No students have completed Build Buds SSO handoff yet. Once students sign into Build Buds via Jaystarbliss SSO, their linked identity and explicit Private Hub status will appear here.
          </p>
        ) : (
          <div className="overflow-x-auto mt-3">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-zinc-800 text-slate-500 dark:text-zinc-400">
                  <th className="py-2.5 pr-4 font-semibold">Student</th>
                  <th className="py-2.5 pr-4 font-semibold">School</th>
                  <th className="py-2.5 pr-4 font-semibold">Private Hub Status</th>
                  <th className="py-2.5 pr-4 font-semibold">Last Verified</th>
                  <th className="py-2.5 text-right font-semibold">Authority Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                {linkedStudents.map((link) => (
                  <tr key={link.jaystarblissStudentId}>
                    <td className="py-3 pr-4">
                      <p className="font-bold text-slate-900 dark:text-white">{link.displayName}</p>
                      <p className="text-[11px] font-mono text-slate-400">{link.jaystarblissStudentId}</p>
                    </td>
                    <td className="py-3 pr-4 text-slate-600 dark:text-zinc-300">
                      {link.schoolName || 'Individual / Independent'}
                    </td>
                    <td className="py-3 pr-4">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-bold text-[11px] ${
                          link.privateHubEligible
                            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                            : 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300'
                        }`}
                      >
                        {link.privateHubEligible ? 'ELIGIBLE' : link.entitlementStatus}
                      </span>
                    </td>
                    <td className="py-3 pr-4 text-slate-500 dark:text-zinc-400">
                      {formatDateTime(link.lastVerifiedAt)}
                    </td>
                    <td className="py-3 text-right">
                      <button
                        type="button"
                        disabled={updatingStudentId === link.jaystarblissStudentId}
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
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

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
                      {ev.lastError && (
                        <p className="text-[11px] text-red-600 dark:text-red-400 mt-1 max-w-md truncate">
                          {ev.lastError}
                        </p>
                      )}
                    </td>
                    <td className="py-2.5 pr-4 tabular-nums text-slate-600 dark:text-zinc-300">
                      {ev.attempts}/{ev.maxAttempts}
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
    </div>
  );
};

export default AdminEcosystem;
