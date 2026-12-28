import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { EcosystemWorkspaceNav } from '../../components/admin/ui/AdminWorkspacePrimitives';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  ExternalLink,
  Eye,
  FileEdit,
  FolderOpen,
  Globe,
  History,
  Image as ImageIcon,
  MessageSquareWarning,
  RefreshCw,
  Send,
  ShieldCheck,
  Video,
  XCircle,
} from 'lucide-react';
import {
  fetchShowcaseSubmissions,
  publishShowcaseSubmissionAction,
  reviewShowcaseSubmissionAction,
} from '../../services/ecosystemService';
import type {
  ShowcaseSubmissionRecord,
  ShowcaseSubmissionStatus,
} from '../../../api/_lib/ecosystem/types';
import { useToast } from '../../contexts/ToastContext';
import { BuildBudsLogoContainer, BuildBudsWordmark } from '../../components/common/BuildBudsBrand';

const STATUS_TABS: Array<{ key: ShowcaseSubmissionStatus | 'all'; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'pending_review', label: 'Pending Review' },
  { key: 'under_review', label: 'Under Review' },
  { key: 'changes_requested', label: 'Changes Requested' },
  { key: 'approved', label: 'Approved' },
  { key: 'published', label: 'Published' },
  { key: 'rejected', label: 'Rejected' },
];

const STATUS_STYLE: Record<ShowcaseSubmissionStatus, string> = {
  pending_review: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/30 dark:text-amber-300 dark:border-amber-900/50',
  under_review: 'bg-blue-50 text-blue-800 border-blue-200 dark:bg-blue-950/30 dark:text-blue-300 dark:border-blue-900/50',
  changes_requested: 'bg-orange-50 text-orange-800 border-orange-200 dark:bg-orange-950/30 dark:text-orange-300 dark:border-orange-900/50',
  approved: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-300 dark:border-emerald-900/50',
  published: 'bg-[#1E293B] text-white border-[#1E293B] dark:bg-emerald-600 dark:border-emerald-500',
  rejected: 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/30 dark:text-red-300 dark:border-red-900/50',
};

const formatDateTime = (iso?: string | null) => {
  if (!iso) return '—';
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

const safeHttpsUrl = (raw?: string | null): string | null => {
  try {
    const parsed = new URL(String(raw || '').trim());
    if (parsed.protocol === 'https:') return parsed.toString();
  } catch {
    return null;
  }
  return null;
};

const AdminShowcaseSubmissions: React.FC = () => {
  const { toast } = useToast();
  const [submissions, setSubmissions] = useState<ShowcaseSubmissionRecord[]>([]);
  const [statusFilter, setStatusFilter] = useState<ShowcaseSubmissionStatus | 'all'>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Editable editorial draft fields
  const [editorialTitle, setEditorialTitle] = useState('');
  const [editorialDescription, setEditorialDescription] = useState('');
  const [editorialCaption, setEditorialCaption] = useState('');
  const [attributionLabel, setAttributionLabel] = useState('');
  const [editorialNotes, setEditorialNotes] = useState('');
  const [decisionReason, setDecisionReason] = useState('');
  const [isFeatured, setIsFeatured] = useState(false);

  const loadSubmissions = async (preserveSelected = true) => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchShowcaseSubmissions('all');
      setSubmissions(list);
      if (list.length > 0 && (!preserveSelected || !list.some((s) => s.id === selectedId))) {
        setSelectedId(list[0].id);
      } else if (list.length === 0) {
        setSelectedId(null);
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load incoming Build Buds showcase submissions.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadSubmissions(false);
  }, []);

  const filtered = useMemo(() => {
    if (statusFilter === 'all') return submissions;
    return submissions.filter((s) => s.status === statusFilter);
  }, [submissions, statusFilter]);

  const countsByStatus = useMemo(() => {
    const counts: Record<string, number> = { all: submissions.length };
    for (const s of submissions) {
      counts[s.status] = (counts[s.status] || 0) + 1;
    }
    return counts;
  }, [submissions]);

  const selected = useMemo(
    () => submissions.find((s) => s.id === selectedId) || filtered[0] || null,
    [submissions, selectedId, filtered]
  );

  useEffect(() => {
    if (!selected) return;
    setEditorialTitle(selected.editorialTitle || selected.title);
    setEditorialDescription(selected.editorialDescription || selected.description);
    setEditorialCaption(selected.editorialCaption || '');
    setAttributionLabel(selected.student.attributionLabel || selected.student.displayName);
    setEditorialNotes(selected.editorialNotes || '');
    setDecisionReason(selected.reviewDecisionReason || '');
    setIsFeatured(false);
  }, [selected?.id]);

  const handleReviewAction = async (
    nextStatus?: Exclude<ShowcaseSubmissionStatus, 'published'>
  ) => {
    if (!selected) return;
    if (
      (nextStatus === 'changes_requested' || nextStatus === 'rejected') &&
      !decisionReason.trim() &&
      !editorialNotes.trim()
    ) {
      toast.error('Please enter a review note or reason before requesting changes or rejecting.');
      return;
    }

    setSaving(true);
    try {
      const updated = await reviewShowcaseSubmissionAction({
        submissionId: selected.id,
        nextStatus,
        editorialTitle,
        editorialDescription,
        editorialCaption,
        attributionLabel,
        editorialNotes,
        decisionReason: decisionReason.trim() || editorialNotes.trim(),
      });
      setSubmissions((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      toast.success(
        nextStatus
          ? `Submission updated to "${nextStatus.replace(/_/g, ' ')}".`
          : 'Editorial changes saved.'
      );
    } catch (err: any) {
      toast.error(err?.message || 'Unable to update showcase submission.');
    } finally {
      setSaving(false);
    }
  };

  const handlePublishToShowcase = async () => {
    if (!selected || selected.status !== 'approved') {
      toast.error('Submission must be approved before it can be published to the public Showcase.');
      return;
    }

    setPublishing(true);
    try {
      const res = await publishShowcaseSubmissionAction({
        submissionId: selected.id,
        isFeatured,
      });
      setSubmissions((prev) =>
        prev.map((s) => (s.id === res.submission.id ? res.submission : s))
      );
      toast.success(
        `Published to the official Jaystarbliss Showcase (portfolio/${res.portfolioId}) reusing verified Cloudinary assets.`
      );
    } catch (err: any) {
      toast.error(err?.message || 'Unable to publish submission to Showcase.');
    } finally {
      setPublishing(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto space-y-5">
      <EcosystemWorkspaceNav />
      {/* Header */}
      <div className="relative overflow-hidden bg-gradient-to-br from-[#FFCB05]/[0.08] via-white to-[#D4006A]/[0.08] dark:from-[#FFCB05]/[0.07] dark:via-[#111114] dark:to-[#D4006A]/[0.12] border border-[#F97316]/35 dark:border-[#FFCB05]/25 rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 shadow-sm">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-[#FFCB05] via-[#F97316] to-[#D4006A]" />
        <div className="flex items-start gap-3.5 min-w-0">
          <BuildBudsLogoContainer size="md" active />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Link
                to="/admin/ecosystem"
                className="inline-flex items-center gap-1 text-xs font-bold text-slate-500 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-white"
              >
                <ArrowLeft size={13} />
                Jaystarbliss Ecosystem
              </Link>
              <span className="text-slate-300 dark:text-zinc-700">/</span>
              <span className="text-xs font-mono font-bold uppercase tracking-wider text-[#B91C1C] dark:text-red-400">
                Incoming Showcase Submissions
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white mt-1.5 tracking-tight flex flex-wrap items-baseline gap-1.5">
              <BuildBudsWordmark className="text-2xl sm:text-[26px] leading-none" />
              <span>Showcase Submission Review Center</span>
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-zinc-300 mt-1">
              Projects forwarded from Build Buds always enter as <span className="font-mono font-semibold">pending_review</span>. Nothing goes live on the Jaystarbliss Showcase until reviewed, approved, and explicitly published.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Link
            to="/admin/portfolio"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-bold text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 whitespace-nowrap shrink-0"
          >
            <Globe size={14} />
            Existing Showcase CMS
          </Link>
          <button
            type="button"
            onClick={() => void loadSubmissions(true)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1E293B] text-white text-xs font-bold hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            Refresh Queue
          </button>
        </div>
      </div>

      {/* Status Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        {STATUS_TABS.map((tab) => {
          const active = statusFilter === tab.key;
          const count = countsByStatus[tab.key] || 0;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setStatusFilter(tab.key)}
              className={`inline-flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                active
                  ? 'bg-[#1E293B] text-white border-[#1E293B] dark:bg-[#B91C1C] dark:border-[#B91C1C]'
                  : 'bg-white dark:bg-[#111114] text-slate-600 dark:text-zinc-300 border-slate-200 dark:border-zinc-800 hover:bg-slate-50 dark:hover:bg-zinc-900'
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`px-1.5 py-0.5 rounded-md text-[10px] font-black tabular-nums ${
                  active ? 'bg-white/20 text-white' : 'bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300'
                }`}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-xs text-red-800 dark:text-red-300 flex items-center gap-2">
          <AlertTriangle size={15} />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 rounded-2xl p-10 text-center">
          <RefreshCw className="w-6 h-6 animate-spin text-[#B91C1C] mx-auto mb-3" />
          <p className="text-sm font-semibold text-slate-600 dark:text-zinc-300">
            Loading incoming Build Buds showcase submissions...
          </p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 rounded-2xl p-10 text-center">
          <FolderOpen className="w-8 h-8 text-slate-400 mx-auto mb-3" />
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            No Showcase Submissions in This Queue
          </h2>
          <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1 max-w-md mx-auto">
            When Build Buds administrators forward an eligible student project with verified publicity consent to <code className="font-mono">/api/v1/integrations/build-buds/showcase-submissions</code>, it will appear here for editorial review.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Submission Queue List */}
          <div className="lg:col-span-4 space-y-2.5">
            {filtered.map((item) => {
              const isSelected = selected?.id === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelectedId(item.id)}
                  className={`w-full text-left p-4 rounded-2xl border transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-white dark:bg-[#16161B] border-[#1E293B] dark:border-[#B91C1C] ring-2 ring-[#1E293B]/10 dark:ring-red-500/20'
                      : 'bg-white dark:bg-[#111114] border-slate-200 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white line-clamp-1">
                      {item.editorialTitle || item.title}
                    </h3>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10px] font-bold border shrink-0 uppercase ${STATUS_STYLE[item.status]}`}
                    >
                      {item.status.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-zinc-400 mt-1 line-clamp-2">
                    {item.editorialDescription || item.description}
                  </p>
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-zinc-400">
                    <span className="font-semibold text-slate-700 dark:text-zinc-300">
                      {item.student.attributionLabel || item.student.displayName}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Clock size={11} />
                      {formatDateTime(item.submittedAt)}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Selected Submission Detail & Review Workspace */}
          {selected && (
            <div className="lg:col-span-8 bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 rounded-2xl p-5 sm:p-6 space-y-6">
              {/* Top Metadata Bar */}
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-4 border-b border-slate-200 dark:border-zinc-800">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border uppercase ${STATUS_STYLE[selected.status]}`}
                    >
                      {selected.status.replace(/_/g, ' ')}
                    </span>
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900/50 text-[11px] font-bold">
                      <ShieldCheck size={12} />
                      {selected.publicityConsent.verified
                        ? 'Publicity Consent Verified'
                        : 'Consent Missing'}
                    </span>
                  </div>
                  <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white mt-2">
                    {selected.title}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1 font-mono">
                    Source Project ID: {selected.sourceProjectId} • Submission ID: {selected.id}
                  </p>
                </div>

                {safeHttpsUrl(selected.sourceProjectUrl) && (
                  <a
                    href={safeHttpsUrl(selected.sourceProjectUrl)!}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 text-xs font-bold text-[#1E293B] dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 shrink-0"
                  >
                    <ExternalLink size={13} />
                    Open Original Project
                  </a>
                )}
              </div>

              {/* Attribution, Consent & Forwarding Metadata */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800">
                  <span className="text-[10px] uppercase tracking-wider text-slate-400 font-bold block">
                    Student &amp; Attribution
                  </span>
                  <p className="font-bold text-slate-900 dark:text-white mt-1">
                    {selected.student.displayName}
                  </p>
                  <p className="text-slate-500 dark:text-zinc-400 mt-0.5">
                    Pref: {selected.student.publicityPreference}
                    {selected.student.schoolName ? ` • ${selected.student.schoolName}` : ''}
                  </p>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800">
                  <span className="text-[10px] uppercase tracking-wider text-slate-400 font-bold block">
                    Forwarded By (Build Buds Admin)
                  </span>
                  <p className="font-bold text-slate-900 dark:text-white mt-1">
                    {selected.submittedBy.adminName}
                  </p>
                  <p className="text-slate-500 dark:text-zinc-400 mt-0.5">
                    {formatDateTime(selected.submittedAt)}
                  </p>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800">
                  <span className="text-[10px] uppercase tracking-wider text-slate-400 font-bold block">
                    Consent &amp; Showcase Status
                  </span>
                  <p className="font-bold text-slate-900 dark:text-white mt-1">
                    {selected.publicityConsent.guardianApproved
                      ? 'Student + Guardian Approved'
                      : 'Verified Publicity Consent'}
                  </p>
                  <p className="text-slate-500 dark:text-zinc-400 mt-0.5 font-mono truncate">
                    {selected.publishedPortfolioId
                      ? `portfolio/${selected.publishedPortfolioId}`
                      : 'Not yet published'}
                  </p>
                </div>
              </div>

              {/* Media Previews & Shared Cloudinary Public IDs */}
              <div className="space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400 flex items-center gap-1.5">
                  <Eye size={13} />
                  Verified Cloudinary Media Assets ({selected.media.length}) — Reused Directly on Publish
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {selected.media.map((asset, index) => {
                    const safeAssetUrl = safeHttpsUrl(asset.secureUrl);
                    return (
                      <div
                        key={`${asset.publicId}-${index}`}
                        className="rounded-xl border border-slate-200 dark:border-zinc-800 overflow-hidden bg-slate-50 dark:bg-zinc-900"
                      >
                        <div className="aspect-video bg-slate-900 flex items-center justify-center overflow-hidden">
                          {safeAssetUrl ? (
                            asset.resourceType === 'video' ? (
                              <video
                                src={safeAssetUrl}
                                controls
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <img
                                src={safeAssetUrl}
                                alt={asset.altText || selected.title}
                                className="w-full h-full object-cover"
                              />
                            )
                          ) : (
                            <span className="text-xs text-slate-400">Invalid media URL</span>
                          )}
                        </div>
                        <div className="p-3 text-[11px] space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1 font-bold text-slate-700 dark:text-zinc-200 uppercase">
                              {asset.resourceType === 'video' ? <Video size={12} /> : <ImageIcon size={12} />}
                              {asset.resourceType}
                            </span>
                            {safeAssetUrl && (
                              <a
                                href={safeAssetUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-[#B91C1C] dark:text-red-400 hover:underline font-semibold"
                              >
                                Open Media
                              </a>
                            )}
                          </div>
                          <p className="font-mono text-[10px] text-slate-500 dark:text-zinc-400 break-all">
                            {asset.publicId}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Editorial Controls */}
              <div className="space-y-4 pt-2 border-t border-slate-200 dark:border-zinc-800">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400 flex items-center gap-1.5">
                  <FileEdit size={13} />
                  Editorial Review &amp; Showcase Copy
                </h3>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-1">
                      Proposed Showcase Title
                    </label>
                    <input
                      type="text"
                      value={editorialTitle}
                      onChange={(e) => setEditorialTitle(e.target.value)}
                      disabled={selected.status === 'published'}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-1">
                      Public Student Attribution Label
                    </label>
                    <input
                      type="text"
                      value={attributionLabel}
                      onChange={(e) => setAttributionLabel(e.target.value)}
                      disabled={selected.status === 'published'}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs text-slate-900 dark:text-white"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-1">
                    Proposed Showcase Description
                  </label>
                  <textarea
                    rows={3}
                    value={editorialDescription}
                    onChange={(e) => setEditorialDescription(e.target.value)}
                    disabled={selected.status === 'published'}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs text-slate-900 dark:text-white"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-1">
                      Editorial Caption (Appended on Showcase)
                    </label>
                    <input
                      type="text"
                      value={editorialCaption}
                      onChange={(e) => setEditorialCaption(e.target.value)}
                      placeholder="Optional highlight caption for Jaystarbliss Showcase..."
                      disabled={selected.status === 'published'}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-1">
                      Editorial / Review Notes (Required for Changes Requested or Reject)
                    </label>
                    <input
                      type="text"
                      value={decisionReason}
                      onChange={(e) => setDecisionReason(e.target.value)}
                      placeholder="Add internal review note or change request feedback..."
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs text-slate-900 dark:text-white"
                    />
                  </div>
                </div>

                {/* Review Action Buttons */}
                {selected.status !== 'published' && (
                  <div className="flex flex-wrap items-center gap-2 pt-2">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleReviewAction(undefined)}
                      className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 text-xs font-bold text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
                    >
                      Save Edits
                    </button>
                    {selected.status === 'pending_review' && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleReviewAction('under_review')}
                        className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                      >
                        Mark Under Review
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleReviewAction('changes_requested')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                    >
                      <MessageSquareWarning size={13} />
                      Request Changes
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleReviewAction('approved')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                    >
                      <CheckCircle2 size={13} />
                      Approve for Showcase
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleReviewAction('rejected')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                    >
                      <XCircle size={13} />
                      Reject
                    </button>
                  </div>
                )}

                {/* Separate Explicit Publish Panel (Only enabled when status === 'approved') */}
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-zinc-900/80 border border-slate-200 dark:border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-bold text-slate-900 dark:text-white">
                      Step 2 — Publish to Official Jaystarbliss Showcase
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-zinc-400 mt-0.5">
                      {selected.status === 'published'
                        ? `Already published to existing portfolio collection (${selected.publishedPortfolioId}).`
                        : selected.status === 'approved'
                        ? 'Approved and ready. Publishing writes directly into the existing Jaystarbliss portfolio Showcase without duplicating Cloudinary uploads.'
                        : 'Approval is required before this project can be published to the public Jaystarbliss Showcase.'}
                    </p>
                    {selected.status === 'approved' && (
                      <label className="inline-flex items-center gap-2 mt-2 text-xs text-slate-700 dark:text-zinc-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={isFeatured}
                          onChange={(e) => setIsFeatured(e.target.checked)}
                          className="rounded border-slate-300"
                        />
                        Feature prominently on Jaystarbliss Showcase
                      </label>
                    )}
                  </div>

                  {selected.status === 'published' && selected.publishedPortfolioId ? (
                    <Link
                      to={`/admin/portfolio/${selected.publishedPortfolioId}`}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#1E293B] text-white text-xs font-bold hover:bg-slate-800 shrink-0"
                    >
                      <Globe size={14} />
                      View in Showcase CMS
                    </Link>
                  ) : (
                    <button
                      type="button"
                      disabled={selected.status !== 'approved' || publishing}
                      onClick={() => void handlePublishToShowcase()}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#B91C1C] hover:bg-red-800 text-white text-xs font-bold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
                    >
                      <Send size={14} />
                      {publishing ? 'Publishing...' : 'Publish to Official Showcase'}
                    </button>
                  )}
                </div>
              </div>

              {/* Immutable Audit History */}
              <div className="pt-2 border-t border-slate-200 dark:border-zinc-800">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400 flex items-center gap-1.5 mb-2.5">
                  <History size={13} />
                  Audit History ({selected.auditHistory.length})
                </h3>
                <div className="space-y-2">
                  {selected.auditHistory.map((entry, idx) => (
                    <div
                      key={`${entry.at}-${idx}`}
                      className="p-2.5 rounded-xl bg-slate-50 dark:bg-zinc-900 border border-slate-200/80 dark:border-zinc-800 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-1"
                    >
                      <div>
                        <span className="font-mono font-bold text-slate-800 dark:text-zinc-200">
                          {entry.action}
                        </span>{' '}
                        <span className="text-slate-500 dark:text-zinc-400">
                          by {entry.actorName} ({entry.actorSystem})
                        </span>
                        {entry.note && (
                          <p className="text-[11px] text-slate-600 dark:text-zinc-400 mt-0.5">
                            {entry.note}
                          </p>
                        )}
                      </div>
                      <span className="text-[11px] text-slate-400 font-mono shrink-0">
                        {formatDateTime(entry.at)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default AdminShowcaseSubmissions;
