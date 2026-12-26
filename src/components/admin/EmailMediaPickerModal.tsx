import React, { useEffect, useState } from 'react';
import {
  X,
  Image as ImageIcon,
  Upload,
  Search,
  Link2,
  Check,
  Loader2,
  AlertCircle,
  ExternalLink,
  Trash2,
} from 'lucide-react';
import { auth } from '../../lib/firebase';
import { uploadImageToCloudinary } from '../../lib/cloudinary';
import {
  CURATED_EMAIL_MEDIA_LIBRARY,
  sanitizeEmailImageUrl,
} from '../../../api/_lib/email-templates';

export interface SelectedEmailImage {
  url: string;
  alt: string;
}

interface EmailMediaPickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUrl?: string;
  currentAlt?: string;
  onSelect: (image: SelectedEmailImage) => void;
  onRemove?: () => void;
}

interface OnlineMediaResult {
  id: string;
  title: string;
  url: string;
  thumbnailUrl: string;
  alt: string;
  photographer: string;
  provider: string;
  attributionUrl?: string;
}

type PickerTab = 'library' | 'upload' | 'online' | 'url';

const LIBRARY_CATEGORIES = [
  'All',
  'Coding & Robotics',
  'Students & Classrooms',
  'Parents & Families',
  'Schools & Academic',
  'Achievements',
  'Studio & Minimal',
  'Billing & Notices',
];

export const EmailMediaPickerModal: React.FC<EmailMediaPickerModalProps> = ({
  isOpen,
  onClose,
  currentUrl = '',
  currentAlt = '',
  onSelect,
  onRemove,
}) => {
  const [activeTab, setActiveTab] = useState<PickerTab>('library');
  const [libraryCategory, setLibraryCategory] = useState<string>('All');
  const [selectedUrl, setSelectedUrl] = useState<string>(currentUrl);
  const [selectedAlt, setSelectedAlt] = useState<string>(currentAlt);

  // Upload state
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  // Online search state
  const [searchQuery, setSearchQuery] = useState('students coding laptop');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<OnlineMediaResult[]>([]);
  const [searchProvider, setSearchProvider] = useState<string>('');
  const [searchSetupHint, setSearchSetupHint] = useState<string | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);

  // Direct URL state
  const [manualUrl, setManualUrl] = useState(currentUrl);
  const [manualUrlError, setManualUrlError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setSelectedUrl(currentUrl);
      setSelectedAlt(currentAlt);
      setManualUrl(currentUrl);
      setUploadError(null);
      setManualUrlError(null);
    }
  }, [isOpen, currentUrl, currentAlt]);

  useEffect(() => {
    if (isOpen && activeTab === 'online' && searchResults.length === 0 && !searching) {
      void runOnlineSearch('students coding laptop');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, activeTab]);

  if (!isOpen) return null;

  const filteredLibrary =
    libraryCategory === 'All'
      ? CURATED_EMAIL_MEDIA_LIBRARY
      : CURATED_EMAIL_MEDIA_LIBRARY.filter((a) => a.category === libraryCategory);

  const handleFileUpload = async (file: File | null) => {
    if (!file) return;
    setUploadError(null);
    const allowed = ['image/jpeg', 'image/png', 'image/webp'];
    if (!allowed.includes(file.type)) {
      setUploadError('Please upload a JPG, PNG, or WebP image file.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setUploadError('Image must be 5 MB or smaller for fast email delivery.');
      return;
    }

    setUploading(true);
    try {
      const res = await uploadImageToCloudinary(file);
      const safe = sanitizeEmailImageUrl(res.secureUrl || res.url);
      if (!safe) {
        throw new Error('Uploaded image did not return a valid HTTPS URL.');
      }
      setSelectedUrl(safe);
      if (!selectedAlt) {
        setSelectedAlt(file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '));
      }
    } catch (err: any) {
      setUploadError(err?.message || 'Upload failed. Please try another image or check network.');
    } finally {
      setUploading(false);
    }
  };

  const runOnlineSearch = async (queryOverride?: string) => {
    const q = (queryOverride ?? searchQuery).trim();
    setSearching(true);
    setSearchError(null);
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) {
        throw new Error('Please sign in again to search online media.');
      }
      const res = await fetch('/.netlify/functions/admin-media-search', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ q, page: 1 }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Could not search online photos.');
      }
      setSearchResults(data.results || []);
      setSearchProvider(data.provider || 'Curated Library');
      setSearchSetupHint(data.setupHint || null);
    } catch (err: any) {
      setSearchError(err?.message || 'Online search failed.');
    } finally {
      setSearching(false);
    }
  };

  const handleApplyManualUrl = () => {
    setManualUrlError(null);
    const safe = sanitizeEmailImageUrl(manualUrl);
    if (!safe) {
      setManualUrlError('Please enter a valid public HTTPS image URL (starting with https://).');
      return;
    }
    setSelectedUrl(safe);
    if (!selectedAlt) {
      setSelectedAlt('Jaystarbliss Studios editorial visual');
    }
  };

  const handleConfirm = () => {
    const safe = sanitizeEmailImageUrl(selectedUrl);
    if (!safe) return;
    onSelect({
      url: safe,
      alt: selectedAlt.trim() || 'Jaystarbliss Studios visual',
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Choose Email Image"
    >
      <div className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Insert Email Image
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Choose from curated studio photos, upload from your device, search stock media, or paste an HTTPS link.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-900 transition-colors"
            aria-label="Close image picker"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* PowerPoint-style Horizontal Tabs */}
        <div className="flex items-center gap-1 px-6 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 overflow-x-auto">
          {[
            { id: 'library' as PickerTab, label: 'Media Library', icon: ImageIcon },
            { id: 'upload' as PickerTab, label: 'Upload Image', icon: Upload },
            { id: 'online' as PickerTab, label: 'Search Online', icon: Search },
            { id: 'url' as PickerTab, label: 'Image URL', icon: Link2 },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-2 px-4 py-3 text-xs font-medium border-b-2 whitespace-nowrap transition-colors ${
                  active
                    ? 'border-red-600 text-slate-900 dark:text-white'
                    : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6">
          {/* TAB 1: CURATED MEDIA LIBRARY */}
          {activeTab === 'library' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <label className="text-xs font-medium text-slate-600 dark:text-slate-400">
                  Category
                </label>
                <select
                  value={libraryCategory}
                  onChange={(e) => setLibraryCategory(e.target.value)}
                  className="text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-red-600/20"
                >
                  {LIBRARY_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3.5">
                {filteredLibrary.map((asset) => {
                  const isSelected = selectedUrl === asset.url;
                  return (
                    <button
                      key={asset.id}
                      type="button"
                      onClick={() => {
                        setSelectedUrl(asset.url);
                        setSelectedAlt(asset.alt);
                      }}
                      className={`group text-left rounded-xl overflow-hidden border transition-all ${
                        isSelected
                          ? 'border-red-600 ring-2 ring-red-600/20'
                          : 'border-slate-200 dark:border-slate-800 hover:border-slate-400 dark:hover:border-slate-600'
                      }`}
                    >
                      <div className="relative aspect-[16/10] bg-slate-100 dark:bg-slate-900 overflow-hidden">
                        <img
                          src={asset.thumbnailUrl || asset.url}
                          alt={asset.alt}
                          loading="lazy"
                          className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                        />
                        {isSelected && (
                          <div className="absolute top-2 right-2 w-6 h-6 rounded-full bg-red-600 text-white flex items-center justify-center shadow-sm">
                            <Check className="w-3.5 h-3.5" />
                          </div>
                        )}
                      </div>
                      <div className="px-3 py-2 bg-white dark:bg-slate-950">
                        <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                          {asset.title}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {asset.category} · {asset.photographer}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* TAB 2: UPLOAD IMAGE */}
          {activeTab === 'upload' && (
            <div className="max-w-lg mx-auto py-4 space-y-4">
              <label className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-red-500 dark:hover:border-red-500 bg-slate-50/70 dark:bg-slate-900/40 px-6 py-12 cursor-pointer transition-colors">
                {uploading ? (
                  <>
                    <Loader2 className="w-7 h-7 text-red-600 animate-spin mb-3" />
                    <span className="text-sm font-medium text-slate-800 dark:text-slate-200">
                      Uploading to secure image CDN...
                    </span>
                  </>
                ) : (
                  <>
                    <Upload className="w-7 h-7 text-slate-400 mb-3" />
                    <span className="text-sm font-medium text-slate-800 dark:text-slate-200">
                      Click to choose an image from your device
                    </span>
                    <span className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      JPG, PNG, or WebP · Recommended 1200×600px landscape · Max 5 MB
                    </span>
                  </>
                )}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  disabled={uploading}
                  onChange={(e) => void handleFileUpload(e.target.files?.[0] || null)}
                />
              </label>

              {uploadError && (
                <div className="flex items-start gap-2 rounded-lg border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/30 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{uploadError}</span>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: SEARCH ONLINE */}
          {activeTab === 'online' && (
            <div className="space-y-4">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runOnlineSearch();
                }}
                className="flex items-center gap-2"
              >
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search high-resolution photos (e.g. coding classroom, graduation, workspace)..."
                    className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-red-600/20"
                  />
                </div>
                <button
                  type="submit"
                  disabled={searching}
                  className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium hover:opacity-90 disabled:opacity-50 transition-opacity"
                >
                  {searching ? 'Searching...' : 'Search'}
                </button>
              </form>

              {searchSetupHint && (
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 px-3.5 py-2.5 text-xs text-slate-600 dark:text-slate-400">
                  {searchSetupHint}
                </div>
              )}

              {searchError && (
                <div className="flex items-center gap-2 rounded-lg border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/30 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{searchError}</span>
                </div>
              )}

              {searching ? (
                <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Searching stock media...
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3.5">
                  {searchResults.map((photo) => {
                    const isSelected = selectedUrl === photo.url;
                    return (
                      <button
                        key={photo.id}
                        type="button"
                        onClick={() => {
                          setSelectedUrl(photo.url);
                          setSelectedAlt(photo.alt || photo.title);
                        }}
                        className={`group text-left rounded-xl overflow-hidden border transition-all ${
                          isSelected
                            ? 'border-red-600 ring-2 ring-red-600/20'
                            : 'border-slate-200 dark:border-slate-800 hover:border-slate-400 dark:hover:border-slate-600'
                        }`}
                      >
                        <div className="relative aspect-[16/10] bg-slate-100 dark:bg-slate-900 overflow-hidden">
                          <img
                            src={photo.thumbnailUrl || photo.url}
                            alt={photo.alt}
                            loading="lazy"
                            className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                          />
                          {isSelected && (
                            <div className="absolute top-2 right-2 w-6 h-6 rounded-full bg-red-600 text-white flex items-center justify-center shadow-sm">
                              <Check className="w-3.5 h-3.5" />
                            </div>
                          )}
                        </div>
                        <div className="px-3 py-2 bg-white dark:bg-slate-950 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                              {photo.title}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              {photo.photographer} · {searchProvider || photo.provider}
                            </div>
                          </div>
                          {photo.attributionUrl && (
                            <a
                              href={photo.attributionUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 shrink-0"
                              title="View photo source"
                            >
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 4: DIRECT IMAGE URL */}
          {activeTab === 'url' && (
            <div className="max-w-xl mx-auto py-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Public HTTPS Image URL
                </label>
                <div className="flex gap-2">
                  <input
                    type="url"
                    value={manualUrl}
                    onChange={(e) => setManualUrl(e.target.value)}
                    placeholder="https://images.pexels.com/photos/..."
                    className="flex-1 px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-red-600/20"
                  />
                  <button
                    type="button"
                    onClick={handleApplyManualUrl}
                    className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-900"
                  >
                    Load Preview
                  </button>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1.5">
                  Must be a publicly accessible HTTPS link so Gmail, Outlook, and Apple Mail can render the image reliably.
                </p>
              </div>

              {manualUrlError && (
                <div className="flex items-center gap-2 rounded-lg border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/30 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{manualUrlError}</span>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer: Selected Preview + Alt Text + Actions */}
        <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            {selectedUrl ? (
              <img
                src={selectedUrl}
                alt={selectedAlt || 'Selected preview'}
                className="w-16 h-10 rounded-md object-cover border border-slate-200 dark:border-slate-700 shrink-0 bg-slate-100"
              />
            ) : (
              <div className="w-16 h-10 rounded-md border border-dashed border-slate-300 dark:border-slate-700 flex items-center justify-center text-slate-400 shrink-0">
                <ImageIcon className="w-4 h-4" />
              </div>
            )}
            <div className="min-w-0 flex-1">
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Image Alt Text (Accessibility &amp; Email Fallback)
              </label>
              <input
                type="text"
                value={selectedAlt}
                onChange={(e) => setSelectedAlt(e.target.value)}
                placeholder="Describe this image for screen readers..."
                className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200"
              />
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 justify-end">
            {onRemove && currentUrl && (
              <button
                type="button"
                onClick={() => {
                  onRemove();
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Remove
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-900 transition-colors"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              disabled={!sanitizeEmailImageUrl(selectedUrl)}
              className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium hover:opacity-90 disabled:opacity-40 transition-opacity"
            >
              Use Selected Image
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
