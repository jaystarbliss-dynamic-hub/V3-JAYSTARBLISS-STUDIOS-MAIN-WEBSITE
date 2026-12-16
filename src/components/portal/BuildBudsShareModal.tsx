import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Globe,
  Hash,
  Image as ImageIcon,
  Link as LinkIcon,
  Loader2,
  Lock,
  Send,
  Users,
  X,
} from 'lucide-react';
import type { BuildBudsShareDestination } from '../../../api/_lib/ecosystem/types';
import {
  fetchBuildBudsShareDestinations,
  shareProjectToBuildBuds,
} from '../../services/ecosystemService';
import { BuildBudsLogoContainer, BuildBudsWordmark } from '../common/BuildBudsBrand';

interface BuildBudsShareModalProps {
  open: boolean;
  onClose: () => void;
  privateHubEligible: boolean;
  defaultTitle?: string;
  defaultUrl?: string;
  defaultDescription?: string;
}

function createIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `jbs-share-${crypto.randomUUID()}`;
  }
  return `jbs-share-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

const FALLBACK_PUBLIC_DESTINATION: BuildBudsShareDestination = {
  id: 'community_feed',
  type: 'community_feed',
  label: 'Build Buds Community Feed',
  visibility: 'public',
  requiresPrivateHub: false,
};

export const BuildBudsShareModal: React.FC<BuildBudsShareModalProps> = ({
  open,
  onClose,
  privateHubEligible,
  defaultTitle = '',
  defaultUrl = '',
  defaultDescription = '',
}) => {
  const [loadingDestinations, setLoadingDestinations] = useState(false);
  const [destinations, setDestinations] = useState<BuildBudsShareDestination[]>([]);
  const [serverPrivateHubEligible, setServerPrivateHubEligible] = useState(privateHubEligible);
  const [destinationNotice, setDestinationNotice] = useState<string | null>(null);
  const [selectedDestinationId, setSelectedDestinationId] = useState<string>('');

  const [title, setTitle] = useState(defaultTitle);
  const [projectUrl, setProjectUrl] = useState(defaultUrl);
  const [description, setDescription] = useState(defaultDescription);
  const [coverImageUrl, setCoverImageUrl] = useState('');
  const [tagsInput, setTagsInput] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => createIdempotencyKey());

  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successInfo, setSuccessInfo] = useState<{
    postUrl?: string | null;
    destinationLabel: string;
    message: string;
  } | null>(null);

  useEffect(() => {
    if (!open) return;
    setErrorMessage(null);
    setSuccessInfo(null);
    setDestinationNotice(null);
    setTitle(defaultTitle);
    setProjectUrl(defaultUrl);
    setDescription(defaultDescription);
    setCoverImageUrl('');
    setTagsInput('');
    setIdempotencyKey(createIdempotencyKey());

    let cancelled = false;
    const load = async () => {
      setLoadingDestinations(true);
      try {
        const res = await fetchBuildBudsShareDestinations();
        if (cancelled) return;
        const list = res.destinations.length > 0 ? res.destinations : [FALLBACK_PUBLIC_DESTINATION];
        setDestinations(list);
        setServerPrivateHubEligible(res.privateHubEligible);
        if (res.destinations.length === 0) {
          setDestinationNotice(
            'Using default Community Feed destination. Additional Build Buds channels and groups will appear once Build Buds returns your memberships.'
          );
        }
        const firstAllowed =
          list.find((d) => !d.requiresPrivateHub || res.privateHubEligible) || list[0];
        if (firstAllowed) {
          setSelectedDestinationId(firstAllowed.id);
        }
      } catch (err: unknown) {
        if (!cancelled) {
          setDestinations([FALLBACK_PUBLIC_DESTINATION]);
          setSelectedDestinationId(FALLBACK_PUBLIC_DESTINATION.id);
          setDestinationNotice(
            err instanceof Error && err.message
              ? `${err.message} You can still try sharing to the public Community Feed once Build Buds is reachable.`
              : 'Live Build Buds destination list is temporarily unavailable.'
          );
        }
      } finally {
        if (!cancelled) setLoadingDestinations(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [open, defaultTitle, defaultUrl, defaultDescription]);

  const selectedDestination = useMemo(
    () => destinations.find((d) => d.id === selectedDestinationId) || null,
    [destinations, selectedDestinationId]
  );

  const isSelectedBlocked = Boolean(
    selectedDestination?.requiresPrivateHub && !serverPrivateHubEligible
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    const trimmedTitle = title.trim();
    const trimmedUrl = projectUrl.trim();
    if (!selectedDestination) {
      setErrorMessage('Please select a Build Buds destination.');
      return;
    }
    if (isSelectedBlocked) {
      setErrorMessage(
        'This destination requires an active Jaystarbliss Private Hub entitlement.'
      );
      return;
    }
    if (trimmedTitle.length < 2) {
      setErrorMessage('Please enter a project title of at least 2 characters.');
      return;
    }
    if (!trimmedUrl.toLowerCase().startsWith('https://')) {
      setErrorMessage('Project links must start with https:// for student safety.');
      return;
    }
    const trimmedCover = coverImageUrl.trim();
    if (trimmedCover && !trimmedCover.toLowerCase().startsWith('https://')) {
      setErrorMessage('Cover image URL must start with https://.');
      return;
    }

    const tags = tagsInput
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)
      .slice(0, 8);

    setSubmitting(true);
    try {
      const response = await shareProjectToBuildBuds({
        idempotencyKey,
        destinationType: selectedDestination.type,
        destinationId: selectedDestination.id,
        destinationVisibility: selectedDestination.visibility,
        requiresPrivateHub: selectedDestination.requiresPrivateHub,
        title: trimmedTitle,
        projectUrl: trimmedUrl,
        description: description.trim() || undefined,
        coverImageUrl: trimmedCover || null,
        tags,
      });
      setSuccessInfo({
        postUrl: response.share?.buildBudsPostUrl || null,
        destinationLabel: selectedDestination.label,
        message: response.deduplicated
          ? 'This project share was already published to Build Buds.'
          : 'Your project has been published to Build Buds!',
      });
    } catch (err: unknown) {
      setErrorMessage(
        err instanceof Error && err.message
          ? err.message
          : 'Unable to share your project to Build Buds right now.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#111827] border border-[#F97316]/35 dark:border-[#FFCB05]/25 shadow-2xl overflow-hidden">
        <div className="h-1 bg-gradient-to-r from-[#FFCB05] via-[#F97316] to-[#D4006A]" />
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-gradient-to-r from-[#FFCB05]/[0.08] via-white to-[#D4006A]/[0.07] dark:from-[#FFCB05]/[0.06] dark:via-[#111827] dark:to-[#D4006A]/[0.1] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <BuildBudsLogoContainer size="sm" active />
            <div className="min-w-0">
              <h3 className="text-base font-bold text-[#1E293B] dark:text-white flex flex-wrap items-baseline gap-1.5">
                <span>Share Project to</span>
                <BuildBudsWordmark className="text-lg leading-none" />
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Publish a project or link directly from your verified Jaystarbliss account.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer shrink-0"
            aria-label="Close modal"
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-6 max-h-[80vh] overflow-y-auto">
          {successInfo ? (
            <div className="space-y-4 py-2 text-center">
              <div className="w-12 h-12 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-300 flex items-center justify-center mx-auto">
                <CheckCircle2 size={24} />
              </div>
              <div>
                <h4 className="text-base font-extrabold text-slate-900 dark:text-white">
                  Shared to {successInfo.destinationLabel}
                </h4>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                  {successInfo.message}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
                {successInfo.postUrl && (
                  <a
                    href={successInfo.postUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#111827] hover:bg-[#1E293B] border border-[#FFCB05]/60 text-white text-xs font-bold whitespace-nowrap shrink-0"
                  >
                    <span>View on</span>
                    <BuildBudsWordmark variant="on-dark" className="text-sm leading-none" />
                    <ExternalLink size={13} className="text-[#FFCB05]" />
                  </a>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {errorMessage && (
                <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 flex items-start gap-2.5 text-xs text-red-800 dark:text-red-300">
                  <AlertTriangle size={15} className="shrink-0 mt-0.5 text-[#B91C1C]" />
                  <span>{errorMessage}</span>
                </div>
              )}

              {destinationNotice && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 text-xs text-amber-800 dark:text-amber-300">
                  {destinationNotice}
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Where should this project be shared? *
                </label>
                {loadingDestinations ? (
                  <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center gap-2 text-xs text-slate-500">
                    <Loader2 size={14} className="animate-spin text-[#B91C1C]" />
                    Loading your Build Buds feeds, channels, and groups...
                  </div>
                ) : (
                  <div className="space-y-2">
                    {destinations.map((dest) => {
                      const locked = Boolean(dest.requiresPrivateHub && !serverPrivateHubEligible);
                      const isSelected = selectedDestinationId === dest.id;
                      return (
                        <button
                          key={dest.id}
                          type="button"
                          disabled={locked}
                          onClick={() => setSelectedDestinationId(dest.id)}
                          className={`w-full text-left p-3 rounded-xl border transition-colors flex items-center justify-between gap-3 ${
                            locked
                              ? 'opacity-60 cursor-not-allowed bg-slate-50 dark:bg-slate-900/50 border-slate-200 dark:border-slate-800'
                              : isSelected
                              ? 'border-[#B91C1C] bg-red-50/40 dark:bg-red-950/20 cursor-pointer'
                              : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 shrink-0">
                              {dest.type === 'channel' ? (
                                <Hash size={13} />
                              ) : dest.type === 'group' ? (
                                <Users size={13} />
                              ) : (
                                <Globe size={13} />
                              )}
                            </span>
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                                {dest.label}
                              </p>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate capitalize">
                                {dest.type.replace(/_/g, ' ')} · {dest.visibility}
                              </p>
                            </div>
                          </div>
                          {dest.requiresPrivateHub && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 shrink-0">
                              <Lock size={10} />
                              {locked ? 'Private Hub Required' : 'Private Hub'}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Project Title *
                </label>
                <input
                  required
                  type="text"
                  maxLength={160}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g., Solar System Interactive Game in Scratch"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm text-[#1E293B] dark:text-white focus:ring-2 focus:ring-[#B91C1C] outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Project Link (HTTPS) *
                </label>
                <div className="relative">
                  <LinkIcon
                    size={14}
                    className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
                  />
                  <input
                    required
                    type="url"
                    value={projectUrl}
                    onChange={(e) => setProjectUrl(e.target.value)}
                    placeholder="https://..."
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-3.5 py-2.5 text-sm font-mono text-[#1E293B] dark:text-white focus:ring-2 focus:ring-[#B91C1C] outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Project Description
                </label>
                <textarea
                  rows={3}
                  maxLength={1000}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Share what you built, what tools you used, and what feedback you'd love..."
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2 text-sm text-[#1E293B] dark:text-white focus:ring-2 focus:ring-[#B91C1C] outline-none resize-y"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                    Cover Image URL (optional)
                  </label>
                  <div className="relative">
                    <ImageIcon
                      size={14}
                      className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                    />
                    <input
                      type="url"
                      value={coverImageUrl}
                      onChange={(e) => setCoverImageUrl(e.target.value)}
                      placeholder="https://..."
                      className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 pl-8 pr-3 py-2 text-xs font-mono text-[#1E293B] dark:text-white focus:ring-2 focus:ring-[#B91C1C] outline-none"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                    Tags (comma separated)
                  </label>
                  <input
                    type="text"
                    value={tagsInput}
                    onChange={(e) => setTagsInput(e.target.value)}
                    placeholder="coding, robotics, web"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-[#1E293B] dark:text-white focus:ring-2 focus:ring-[#B91C1C] outline-none"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || loadingDestinations || isSelectedBlocked}
                  className="px-5 py-2 rounded-xl bg-[#111827] hover:bg-[#1E293B] border border-[#FFCB05]/60 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {submitting ? (
                    <Loader2 size={14} className="animate-spin text-[#FFCB05]" />
                  ) : (
                    <Send size={14} className="text-[#FFCB05]" />
                  )}
                  {submitting ? (
                    <span>Sharing...</span>
                  ) : (
                    <>
                      <span>Share to</span>
                      <BuildBudsWordmark variant="on-dark" className="text-sm leading-none" />
                    </>
                  )}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};

export default BuildBudsShareModal;
