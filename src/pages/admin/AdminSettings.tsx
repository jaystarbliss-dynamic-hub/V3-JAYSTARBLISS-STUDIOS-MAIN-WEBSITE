import React, { useState, useEffect } from 'react';
import { doc, getDoc, setDoc, collection, getDocs, query, limit, writeBatch, serverTimestamp } from 'firebase/firestore';
import {
  db,
  auth,
  DEFAULT_DATABASE_ID,
  LEGACY_NAMED_DATABASE_ID,
  getActiveDatabaseId,
  setActiveDatabaseId,
  getFirestoreById,
  getDatabaseHeaders
} from '../../lib/firebase';
import {
  SYNC_COLLECTION_GROUPS,
  getCollectionsForGroups,
  runClientMirrorSync,
  type MirrorSyncDirection,
  type MirrorSyncSummary,
  type CollectionSyncResult
} from '../../lib/databaseSync';
import { syncStudentsBatchToAccessIndex } from '../../lib/studentAccessIndex';
import { useTheme } from '../../contexts/ThemeContext';
import {
  Loader2,
  Save,
  AlertCircle,
  CheckCircle2,
  Settings as SettingsIcon,
  MessageSquare,
  Home,
  Puzzle,
  Palette,
  Building2,
  MessageCircle,
  Mail,
  Send,
  Check,
  Eye,
  X,
  Database,
  RefreshCw,
  Cloud,
  Monitor,
  Share2,
  Plus,
  Pencil,
  Trash2,
  Sun,
  Moon,
  Download,
  Phone,
  Globe,
  Shield
} from 'lucide-react';
import { PasswordResetEmailTemplate } from '../../components/email/PasswordResetEmailTemplate';
import { logBannerDiagnostic } from '../../lib/bannerDiagnostics';
import { MARQUEE_BANNER_CACHE_KEY } from '../../components/ui/MarqueeBanner';

type SettingsTab = 'general' | 'communications' | 'homepage' | 'integrations';

interface CustomChannel {
  id: string;
  label: string;
  type: 'whatsapp' | 'email' | 'phone' | 'link';
  value: string;
  description?: string;
  active: boolean;
}

type ChannelEditTarget =
  | {
      kind: 'builtin';
      field: 'whatsappNumber' | 'infoWhatsapp' | 'supportWhatsapp' | 'infoEmail' | 'supportEmail';
      label: string;
      type: 'whatsapp' | 'email';
      value: string;
      placeholder: string;
    }
  | {
      kind: 'custom';
      id: string | null;
      label: string;
      type: 'whatsapp' | 'email' | 'phone' | 'link';
      value: string;
      description: string;
      active: boolean;
    };

const AdminSettings: React.FC = () => {
  const { theme, toggleTheme, isHighContrast, toggleHighContrast } = useTheme();
  const [activeTab, setActiveTab] = useState<SettingsTab>('general');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [message, setMessage] = useState({ type: '', text: '' });

  // Resend Email Test State
  const [testEmailRecipient, setTestEmailRecipient] = useState('');
  const [sendingTestEmail, setSendingTestEmail] = useState(false);
  const [testEmailResult, setTestEmailResult] = useState<{ success: boolean; message: string } | null>(null);
  const [showEmailPreview, setShowEmailPreview] = useState(false);

  // Database Sync State
  const activeDbId = getActiveDatabaseId();
  const [syncingLegacyDb, setSyncingLegacyDb] = useState(false);
  const [syncProgress, setSyncProgress] = useState<{ current: number; total: number; collection: string } | null>(null);
  const [selectedSyncGroups, setSelectedSyncGroups] = useState<string[]>(
    SYNC_COLLECTION_GROUPS.map((g) => g.id)
  );
  const [includeAuthRecovery, setIncludeAuthRecovery] = useState(false);
  const [lastSyncSummary, setLastSyncSummary] = useState<MirrorSyncSummary | null>(null);
  const [showSyncDetails, setShowSyncDetails] = useState(false);
  const [legacySyncResult, setLegacySyncResult] = useState<{ success: boolean; message: string } | null>(null);
  const [rebuildingIndex, setRebuildingIndex] = useState(false);
  const [checkingDbStatus, setCheckingDbStatus] = useState(false);
  const [dbStatusRows, setDbStatusRows] = useState<Array<{
    collection: string;
    defaultCount: number;
    legacyCount: number;
    defaultQuotaHit?: boolean;
    legacyQuotaHit?: boolean;
  }> | null>(null);

  // Channel Edit / Add Modal State
  const [channelModal, setChannelModal] = useState<ChannelEditTarget | null>(null);

  const [settings, setSettings] = useState<{
    companyName: string;
    contactEmail: string;
    contactPhone: string;
    secondaryPhone: string;
    infoEmail: string;
    infoWhatsapp: string;
    supportEmail: string;
    supportWhatsapp: string;
    whatsappNumber: string;
    googleBusinessUrl: string;
    address: string;
    heroHeading: string;
    heroSubheading: string;
    twitter: string;
    linkedin: string;
    instagram: string;
    cloudinaryCloudName: string;
    cloudinaryUploadPreset: string;
    cloudinaryApiKey: string;
    cloudinaryApiSecret: string;
    customChannels: CustomChannel[];
  }>({
    companyName: 'Jaystarbliss Studios',
    contactEmail: 'jaystarblissstudios@gmail.com',
    contactPhone: '+234 913 651 8194',
    secondaryPhone: '+234 913 052 9010',
    infoEmail: 'info@jaystarbliss-studios.name.ng',
    infoWhatsapp: '+234 913 052 9010',
    supportEmail: 'support@jaystarblissstudios.com',
    supportWhatsapp: '+234 707 763 8925',
    whatsappNumber: '+234 913 651 8194',
    googleBusinessUrl: 'https://share.google/mqVU8pAgKEDjOfGHe',
    address: 'Lagos, Nigeria',
    heroHeading: 'LEARN. CREATE. INNOVATE.',
    heroSubheading: 'Empowering learners of all ages and building scalable modern tech solutions.',
    twitter: '',
    linkedin: '',
    instagram: '',
    cloudinaryCloudName: 'jaystarbliss',
    cloudinaryUploadPreset: 'jaystarbliss_cms',
    cloudinaryApiKey: '',
    cloudinaryApiSecret: '',
    customChannels: []
  });

  // Banner State
  const [banner, setBanner] = useState({
    enabled: true,
    message:
      'Live System Notice: The website is currently undergoing active maintenance and progressive feature rollouts. Some modules, links, and resources may be dynamically updated in real-time. Thank you for learning and building with Jaystarbliss Studios!',
    badgeText: 'MAINTENANCE NOTICE',
    variant: 'maintenance',
    speed: 'normal',
    linkUrl: '/portal',
    linkLabel: 'Access Portal',
    showDismiss: true
  });

  useEffect(() => {
    const fetchSettings = async () => {
      try {
        const docRef = doc(db, 'settings', 'global');
        const docSnap = await getDoc(docRef);

        if (docSnap.exists()) {
          const data = docSnap.data();
          setSettings(prev => ({
            ...prev,
            ...data,
            customChannels: Array.isArray(data.customChannels) ? data.customChannels : prev.customChannels
          }));
        }

        // Fetch banner settings
        const bannerRef = doc(db, 'settings', 'banner');
        const bannerSnap = await getDoc(bannerRef);
        if (bannerSnap.exists()) {
          const bData = bannerSnap.data();
          setBanner(prev => ({ ...prev, ...bData }));
        }

        if (auth.currentUser?.email) {
          setTestEmailRecipient(auth.currentUser.email);
        }

        // Also check if cloudinary specific settings exist
        const cloudRef = doc(db, 'settings', 'cloudinary');
        const cloudSnap = await getDoc(cloudRef);
        if (cloudSnap.exists()) {
          const cData = cloudSnap.data();
          setSettings(prev => ({
            ...prev,
            cloudinaryCloudName: cData.cloudName || prev.cloudinaryCloudName,
            cloudinaryUploadPreset: cData.uploadPreset || prev.cloudinaryUploadPreset,
            cloudinaryApiKey: cData.apiKey || prev.cloudinaryApiKey,
            cloudinaryApiSecret: cData.apiSecret || prev.cloudinaryApiSecret
          }));
        }
      } catch (error) {
        console.error('Error fetching settings:', error);
      } finally {
        setLoading(false);
      }
    };

    fetchSettings();
  }, []);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    const { name, value, type } = e.target;
    setHasUnsavedChanges(true);
    if (type === 'checkbox') {
      const checked = (e.target as HTMLInputElement).checked;
      setSettings(prev => ({ ...prev, [name]: checked }));
    } else {
      setSettings(prev => ({ ...prev, [name]: value }));
    }
  };

  const handleBannerChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    const { name, value, type } = e.target;
    setHasUnsavedChanges(true);
    if (type === 'checkbox') {
      const checked = (e.target as HTMLInputElement).checked;
      setBanner(prev => ({ ...prev, [name]: checked }));
    } else {
      setBanner(prev => ({ ...prev, [name]: value }));
    }
  };

  const handleSaveAll = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setSaving(true);
    setMessage({ type: '', text: '' });

    try {
      const user = auth.currentUser;
      const settingsRef = doc(db, 'settings', 'global');

      await setDoc(
        settingsRef,
        {
          ...settings,
          updatedAt: serverTimestamp(),
          updatedBy: user?.uid || 'unknown'
        },
        { merge: true }
      );

      // Save Banner configuration to settings/banner
      const bannerRef = doc(db, 'settings', 'banner');
      await setDoc(
        bannerRef,
        {
          ...banner,
          updatedAt: serverTimestamp(),
          updatedBy: user?.uid || 'unknown'
        },
        { merge: true }
      );

      try {
        sessionStorage.removeItem(MARQUEE_BANNER_CACHE_KEY);
      } catch {
        // ignore storage errors
      }
      logBannerDiagnostic('AdminSettings', 'marquee_banner_saved', {
        docPath: 'settings/banner',
        enabled: banner.enabled,
        variant: banner.variant,
        speed: banner.speed,
        linkUrl: banner.linkUrl,
        messagePreview: String(banner.message || '').slice(0, 80),
        cacheCleared: true
      });

      // Save public Cloudinary configuration (API secret is managed strictly server-side via environment variables)
      const cloudinaryRef = doc(db, 'settings', 'cloudinary');
      await setDoc(
        cloudinaryRef,
        {
          cloudName: settings.cloudinaryCloudName || 'jaystarbliss',
          uploadPreset: settings.cloudinaryUploadPreset || 'jaystarbliss_cms',
          updatedAt: serverTimestamp()
        },
        { merge: true }
      );

      localStorage.setItem('cloudinary_cloud_name', settings.cloudinaryCloudName);
      localStorage.setItem('cloudinary_upload_preset', settings.cloudinaryUploadPreset);

      setHasUnsavedChanges(false);
      setMessage({ type: 'success', text: 'All platform settings saved successfully.' });
    } catch (error) {
      console.error('Error saving settings:', error);
      setMessage({ type: 'error', text: 'Failed to save settings. Please try again.' });
    } finally {
      setSaving(false);
    }
  };

  const handleSendTestEmail = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!testEmailRecipient || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(testEmailRecipient)) {
      setTestEmailResult({ success: false, message: 'Please enter a valid recipient email address for testing.' });
      return;
    }
    setSendingTestEmail(true);
    setTestEmailResult(null);
    try {
      const token = await auth.currentUser?.getIdToken();
      const res = await fetch('/.netlify/functions/send-client-email', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({
          action: 'test_email',
          to: testEmailRecipient
        })
      });

      const text = await res.text();
      let data: any = null;
      try {
        data = text ? JSON.parse(text) : {};
      } catch {
        data = null;
      }

      if (!res.ok) {
        const errorMsg =
          data?.error ||
          (res.status === 404
            ? 'Email backend endpoint not active in local preview. RESEND_API_KEY is configured for production.'
            : `Test email delivery failed (Status: ${res.status}).`);
        throw new Error(errorMsg);
      }

      setTestEmailResult({
        success: true,
        message: data?.message || `Test email successfully dispatched to ${testEmailRecipient} via Resend.`
      });
    } catch (err: any) {
      setTestEmailResult({
        success: false,
        message: err.message || 'Unable to dispatch test email.'
      });
    } finally {
      setSendingTestEmail(false);
    }
  };

  const handleDownloadStudentCredentialsCsv = async () => {
    try {
      const [indSnap, stdSnap] = await Promise.all([
        getDocs(query(collection(db, 'individualStudents'), limit(1000))).catch(() => ({ docs: [] } as any)),
        getDocs(query(collection(db, 'students'), limit(1000))).catch(() => ({ docs: [] } as any))
      ]);
      const studentMap = new Map<string, any>();
      const aliasMap = new Map<string, string>();
      [...stdSnap.docs, ...indSnap.docs].forEach((d: any) => {
        const data = d.data() || {};
        const fullName = String(data.fullName || data.studentName || data.name || '').trim().replace(/\s+/g, ' ');
        const uname = String(data.username || '').trim().toLowerCase();
        if (!fullName && !uname) return;
        const schoolKey = String(data.schoolId || 'individual').trim().toLowerCase();
        const nameKey = fullName ? `${fullName.toLowerCase()}|${schoolKey}` : '';
        const existingId =
          (studentMap.has(d.id) ? d.id : '') ||
          (uname && aliasMap.get(`u:${uname}`)) ||
          (nameKey && aliasMap.get(`n:${nameKey}`)) ||
          d.id;
        studentMap.set(existingId, { id: existingId, ...studentMap.get(existingId), ...data, fullName: fullName || uname });
        if (uname) aliasMap.set(`u:${uname}`, existingId);
        if (nameKey) aliasMap.set(`n:${nameKey}`, existingId);
      });

      const list = Array.from(studentMap.values()).sort((a, b) =>
        String(a.fullName || '').localeCompare(String(b.fullName || ''))
      );
      if (list.length === 0) {
        setLegacySyncResult({ success: false, message: 'No student records found to export.' });
        return;
      }

      const csvRows = [
        ['Full Name', 'Class', 'Programme', 'Username', 'Access Code', 'School ID', 'Portal URL'],
        ...list.map((s: any) => [
          `"${String(s.fullName || s.studentName || s.name || 'Student').replace(/"/g, '""')}"`,
          `"${String(s.class || s.grade || 'Grade 1').replace(/"/g, '""')}"`,
          `"${String(s.track || s.programName || 'Digital Literacy').replace(/"/g, '""')}"`,
          `"${String(s.username || s.id).replace(/"/g, '""')}"`,
          `"${String(s.accessCode || s.passcode || s.code || '').replace(/"/g, '""')}"`,
          `"${String(s.schoolId || 'individual').replace(/"/g, '""')}"`,
          `"${window.location.origin}/portal"`
        ])
      ];
      const blob = new Blob([csvRows.map(r => r.join(',')).join('\n')], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `jaystarbliss_student_credentials_${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setLegacySyncResult({
        success: true,
        message: `Downloaded CSV with ${list.length} student credential record(s) from ${activeDbId === DEFAULT_DATABASE_ID ? '(default)' : 'AI Shared Quota'}.`
      });
    } catch (err: any) {
      setLegacySyncResult({
        success: false,
        message: err?.message || 'Unable to download student credentials CSV.'
      });
    }
  };


  const toggleSyncGroup = (groupId: string) => {
    setSelectedSyncGroups((prev) =>
      prev.includes(groupId) ? prev.filter((id) => id !== groupId) : [...prev, groupId]
    );
  };

  const handleMirrorSyncDatabases = async (direction: MirrorSyncDirection = 'both') => {
    const collections = getCollectionsForGroups(selectedSyncGroups);
    if (selectedSyncGroups.length === 0 || collections.length === 0) {
      setLegacySyncResult({
        success: false,
        message: 'Select at least one data group to mirror before running sync.'
      });
      return;
    }

    setSyncingLegacyDb(true);
    setLegacySyncResult(null);
    setLastSyncSummary(null);
    setSyncProgress({ current: 0, total: collections.length, collection: 'Preparing...' });

    try {
      let recoveredFromAuth = 0;
      if (includeAuthRecovery && auth.currentUser) {
        try {
          const token = await auth.currentUser.getIdToken();
          const res = await fetch('/.netlify/functions/admin-students-directory', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
              ...getDatabaseHeaders()
            }
          });
          if (res.ok) {
            const payload = await res.json().catch(() => ({}));
            recoveredFromAuth = Number(payload.recoveredCount || 0);
          }
        } catch {
          // ignore if Netlify function unavailable in preview
        }
      }

      // Prefer server-side Admin SDK mirror sync so server-only collections (jdiExams, jdiExamAttempts,
      // jdiQuestionBank, studentAccessIndex, schoolPasscodes) mirror 100% faithfully without rules blocks.
      let summary: MirrorSyncSummary | null = null;
      let usedServerSync = false;

      if (auth.currentUser) {
        try {
          const token = await auth.currentUser.getIdToken();
          const CHUNK_SIZE = 4;
          const allResults: CollectionSyncResult[] = [];
          const allErrors: string[] = [];
          let totalCopiedDef = 0;
          let totalCopiedLeg = 0;
          let totalMerged = 0;
          let totalSkipped = 0;
          let totalCheckedDocs = 0;
          let hitQuota = false;
          let serverAvailable = true;

          for (let i = 0; i < collections.length; i += CHUNK_SIZE) {
            const batchCols = collections.slice(i, i + CHUNK_SIZE);
            setSyncProgress({
              current: Math.min(i + batchCols.length, collections.length),
              total: collections.length,
              collection: `${batchCols[0]}${batchCols.length > 1 ? ` (+${batchCols.length - 1})` : ''}`,
            });

            const res = await fetch('/.netlify/functions/admin-database-sync', {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json',
                ...getDatabaseHeaders(),
              },
              body: JSON.stringify({
                action: 'mirror',
                direction,
                collections: batchCols,
              }),
            });

            const payload = await res.json().catch(() => ({}));
            if (res.status === 404 || res.status === 503 || payload?.fallback) {
              serverAvailable = false;
              break;
            }
            if (!res.ok) {
              throw new Error(payload?.error || `Server sync failed (${res.status})`);
            }

            usedServerSync = true;
            totalCopiedDef += Number(payload.copiedToDefault || 0);
            totalCopiedLeg += Number(payload.copiedToLegacy || 0);
            totalMerged += Number(payload.mergedCount || 0);
            totalSkipped += Number(payload.skippedIdentical || 0);
            totalCheckedDocs += Number(payload.checkedDocs || 0);
            if (Array.isArray(payload.collectionResults)) {
              allResults.push(...payload.collectionResults);
            }
            if (Array.isArray(payload.errors)) {
              allErrors.push(...payload.errors);
            }
            if (payload.quotaHit) {
              hitQuota = true;
              break;
            }
          }

          if (serverAvailable && usedServerSync) {
            summary = {
              copiedToDefault: totalCopiedDef,
              copiedToLegacy: totalCopiedLeg,
              mergedCount: totalMerged,
              skippedIdentical: totalSkipped,
              checkedDocs: totalCheckedDocs,
              collectionsChecked: allResults.length,
              totalCollections: collections.length,
              collectionResults: allResults,
              errors: allErrors,
              quotaHit: hitQuota,
            };
          }
        } catch (serverErr: any) {
          console.warn('[AdminSettings] Server mirror sync unavailable, falling back to client sync:', serverErr);
        }
      }

      if (!summary) {
        const { getDocsFromCache } = await import('firebase/firestore');
        const defaultFirestore = getFirestoreById(DEFAULT_DATABASE_ID);
        const legacyFirestore = getFirestoreById(LEGACY_NAMED_DATABASE_ID);

        summary = await runClientMirrorSync({
          defaultDb: defaultFirestore,
          legacyDb: legacyFirestore,
          direction,
          collections,
          collectionFn: collection,
          docFn: doc,
          getDocsFn: getDocs,
          getDocsFromCacheFn: getDocsFromCache,
          writeBatchFn: writeBatch,
          onProgress: (p) => setSyncProgress(p)
        });
      }

      setLastSyncSummary(summary);
      const changedCollections = summary.collectionResults
        .filter((r) => r.copiedToDefault > 0 || r.copiedToLegacy > 0 || r.mergedCount > 0)
        .map((r) => `${r.collection}: +${r.copiedToDefault}→def/+${r.copiedToLegacy}→ai`);

      const authSuffix = includeAuthRecovery ? ` Verified ${recoveredFromAuth} Auth account(s).` : '';
      const modeTag = usedServerSync ? 'Server-side full sync' : 'Client-side sync';
      const errorSuffix =
        summary.errors.length > 0
          ? ` ${summary.errors.length} collection warning(s) occurred.`
          : '';

      if (summary.quotaHit) {
        setLegacySyncResult({
          success: false,
          message: `${modeTag} paused due to daily Firestore read quota after checking ${summary.collectionsChecked}/${summary.totalCollections} collections. Saved ${summary.copiedToDefault} -> (default) and ${summary.copiedToLegacy} -> AI Shared before stopping.${errorSuffix}`
        });
      } else if (
        summary.copiedToDefault > 0 ||
        summary.copiedToLegacy > 0 ||
        summary.mergedCount > 0 ||
        recoveredFromAuth > 0
      ) {
        setLegacySyncResult({
          success: summary.errors.length === 0,
          message: `${modeTag} finished across ${summary.collectionsChecked} collections (${summary.checkedDocs} unique docs). Copied ${summary.copiedToDefault} -> (default), ${summary.copiedToLegacy} -> AI Shared Quota, merged ${summary.mergedCount} conflict(s), skipped ${summary.skippedIdentical} identical.${changedCollections.length > 0 ? ` [${changedCollections.slice(0, 6).join(', ')}${changedCollections.length > 6 ? '…' : ''}]` : ''}${authSuffix}${errorSuffix}`
        });
      } else {
        setLegacySyncResult({
          success: summary.errors.length === 0,
          message: `${modeTag}: both databases are identical across all ${summary.skippedIdentical} checked document(s) in ${summary.collectionsChecked} collections.${authSuffix}${errorSuffix}`
        });
      }
    } catch (err: any) {
      const msg = String(err?.message || err || '');
      const isQuota = msg.toLowerCase().includes('quota') || err?.code === 'resource-exhausted';
      setLegacySyncResult({
        success: false,
        message: isQuota
          ? 'Daily Firestore quota is temporarily exhausted. Switch to the standby database or retry after the Midnight PT (8:00 AM WAT) reset.'
          : `Database sync warning: ${msg}`
      });
    } finally {
      setSyncingLegacyDb(false);
      setSyncProgress(null);
    }
  };

  const handleRebuildStudentAccessDirectory = async () => {
    setRebuildingIndex(true);
    setLegacySyncResult(null);
    try {
      if (auth.currentUser) {
        const token = await auth.currentUser.getIdToken();
        const res = await fetch('/.netlify/functions/admin-database-sync', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            ...getDatabaseHeaders(),
          },
          body: JSON.stringify({ action: 'rebuild_student_access_index' }),
        });
        const payload = await res.json().catch(() => ({}));
        if (res.ok && !payload.fallback) {
          setLegacySyncResult({
            success: Boolean(payload.ok),
            message: `Student Access Directory synchronized: indexed ${payload.indexedStudents || 0} student(s) (${payload.hashDocsPrepared || 0} login hashes written: ${payload.wroteDefault || 0} -> (default), ${payload.wroteLegacy || 0} -> AI Shared Quota).${payload.quotaHit ? ' One database hit daily quota.' : ''}`,
          });
          return;
        }
      }

      // Client fallback (syncs active & standby databases directly)
      const defaultFirestore = getFirestoreById(DEFAULT_DATABASE_ID);
      const legacyFirestore = getFirestoreById(LEGACY_NAMED_DATABASE_ID);
      const merged = new Map<string, Record<string, any>>();
      for (const targetDb of [db, defaultFirestore === db ? legacyFirestore : defaultFirestore]) {
        for (const colName of ['individualStudents', 'students'] as const) {
          const snap = await getDocs(collection(targetDb, colName)).catch(() => null);
          snap?.docs.forEach((d) => {
            const prev = merged.get(d.id) || {};
            const next = d.data() || {};
            merged.set(d.id, {
              ...prev,
              ...next,
              accessCode: next.accessCode || prev.accessCode || next.passcode || prev.passcode || '',
              accessCodeHash: next.accessCodeHash || prev.accessCodeHash || '',
              username: next.username || prev.username || '',
            });
          });
        }
      }
      const studentList = Array.from(merged.entries()).map(([id, data]) => ({ id, data }));
      const syncedCount = await syncStudentsBatchToAccessIndex(defaultFirestore, studentList, {
        force: true,
        standbyDb: legacyFirestore,
      });
      setLegacySyncResult({
        success: true,
        message: `Student Access Directory synchronized across both databases for ${syncedCount} student(s).`,
      });
    } catch (err: any) {
      setLegacySyncResult({
        success: false,
        message: err?.message || 'Unable to synchronize student access directory.',
      });
    } finally {
      setRebuildingIndex(false);
    }
  };

  const handleCheckDbStatus = async () => {
    setCheckingDbStatus(true);
    setLegacySyncResult(null);
    try {
      if (auth.currentUser) {
        const token = await auth.currentUser.getIdToken();
        const res = await fetch('/.netlify/functions/admin-database-sync', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            ...getDatabaseHeaders(),
          },
          body: JSON.stringify({ action: 'status' }),
        });
        const payload = await res.json().catch(() => ({}));
        if (res.ok && Array.isArray(payload.counts)) {
          setDbStatusRows(payload.counts);
          if (payload.defaultQuotaHit || payload.legacyQuotaHit) {
            const which =
              payload.defaultQuotaHit && payload.legacyQuotaHit
                ? 'both databases'
                : payload.defaultQuotaHit
                ? '(default)'
                : 'AI Shared Quota';
            setLegacySyncResult({
              success: false,
              message: `Daily Firestore quota alert detected on ${which}. Switch to the healthy database or wait for the Midnight PT (8:00 AM WAT) reset.`,
            });
          }
          return;
        }
      }
      setLegacySyncResult({
        success: false,
        message: 'Live server count verification requires the live deployment endpoint.',
      });
    } catch (err: any) {
      setLegacySyncResult({
        success: false,
        message: err?.message || 'Could not check database counts.',
      });
    } finally {
      setCheckingDbStatus(false);
    }
  };

  // Canonical built-in communication channels mapped to settings/global fields
  const builtinChannels: Array<{
    field: 'whatsappNumber' | 'infoWhatsapp' | 'supportWhatsapp' | 'infoEmail' | 'supportEmail';
    label: string;
    role: string;
    type: 'whatsapp' | 'email';
    value: string;
    placeholder: string;
  }> = [
    {
      field: 'whatsappNumber',
      label: 'WhatsApp (Primary)',
      role: 'Floating site button',
      type: 'whatsapp',
      value: settings.whatsappNumber,
      placeholder: '+234 913 651 8194'
    },
    {
      field: 'infoWhatsapp',
      label: 'WhatsApp (Admissions & Info)',
      role: 'Programs & services desk',
      type: 'whatsapp',
      value: settings.infoWhatsapp,
      placeholder: '+234 913 052 9010'
    },
    {
      field: 'supportWhatsapp',
      label: 'WhatsApp (Technical Support)',
      role: 'Portal & student helpdesk',
      type: 'whatsapp',
      value: settings.supportWhatsapp,
      placeholder: '+234 707 763 8925'
    },
    {
      field: 'infoEmail',
      label: 'Info Desk Email',
      role: 'Public & corporate inquiries',
      type: 'email',
      value: settings.infoEmail,
      placeholder: 'info@jaystarbliss-studios.name.ng'
    },
    {
      field: 'supportEmail',
      label: 'Support Desk Email',
      role: 'Credentials, CBT & billing',
      type: 'email',
      value: settings.supportEmail,
      placeholder: 'support@jaystarblissstudios.com'
    }
  ];

  const handleSaveChannelModal = (e: React.FormEvent) => {
    e.preventDefault();
    if (!channelModal) return;
    setHasUnsavedChanges(true);

    if (channelModal.kind === 'builtin') {
      const targetField = channelModal.field;
      setSettings(prev => ({
        ...prev,
        [targetField]: channelModal.value.trim()
      }));
    } else {
      const trimmedVal = channelModal.value.trim();
      const trimmedLabel = channelModal.label.trim();
      if (!trimmedLabel || !trimmedVal) return;

      if (channelModal.id) {
        setSettings(prev => ({
          ...prev,
          customChannels: prev.customChannels.map(ch =>
            ch.id === channelModal.id
              ? {
                  ...ch,
                  label: trimmedLabel,
                  type: channelModal.type,
                  value: trimmedVal,
                  description: channelModal.description.trim(),
                  active: channelModal.active
                }
              : ch
          )
        }));
      } else {
        const newChannel: CustomChannel = {
          id: `ch_${Date.now()}`,
          label: trimmedLabel,
          type: channelModal.type,
          value: trimmedVal,
          description: channelModal.description.trim(),
          active: channelModal.active
        };
        setSettings(prev => ({
          ...prev,
          customChannels: [...prev.customChannels, newChannel]
        }));
      }
    }

    setChannelModal(null);
  };

  const handleClearBuiltinChannel = (
    field: 'whatsappNumber' | 'infoWhatsapp' | 'supportWhatsapp' | 'infoEmail' | 'supportEmail'
  ) => {
    setHasUnsavedChanges(true);
    setSettings(prev => ({ ...prev, [field]: '' }));
  };

  const handleDeleteCustomChannel = (id: string) => {
    setHasUnsavedChanges(true);
    setSettings(prev => ({
      ...prev,
      customChannels: prev.customChannels.filter(ch => ch.id !== id)
    }));
  };

  const inputClass =
    'w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-brand-red/25 focus:border-brand-red transition-colors';

  const labelClass = 'block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5';

  const tabs: Array<{ id: SettingsTab; label: string; icon: React.ComponentType<{ size?: number; className?: string }> }> = [
    { id: 'general', label: 'General', icon: SettingsIcon },
    { id: 'communications', label: 'Communications', icon: MessageSquare },
    { id: 'homepage', label: 'Homepage', icon: Home },
    { id: 'integrations', label: 'Integrations', icon: Puzzle }
  ];

  if (loading) {
    return (
      <div className="flex justify-center items-center py-20">
        <Loader2 className="w-7 h-7 animate-spin text-brand-red" />
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto pb-12 space-y-6">
      {/* Top Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">Settings</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Manage your platform settings and configuration.
          </p>
        </div>

        <div className="flex items-center gap-3">
          {hasUnsavedChanges && (
            <span className="text-xs font-medium text-amber-600 dark:text-amber-400 whitespace-nowrap">
              Unsaved changes
            </span>
          )}
          <button
            type="button"
            onClick={() => handleSaveAll()}
            disabled={saving}
            className="inline-flex items-center gap-2 bg-brand-red hover:bg-red-700 disabled:opacity-60 text-white px-4 py-2.5 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer shadow-xs"
          >
            {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
            <span>{saving ? 'Saving...' : 'Save changes'}</span>
          </button>
        </div>
      </div>

      {/* Feedback Notice */}
      {message.text && (
        <div
          className={`px-4 py-3 rounded-xl flex items-center justify-between gap-3 border text-sm ${
            message.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/80 text-emerald-800 dark:text-emerald-300'
              : 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-800/80 text-red-800 dark:text-red-300'
          }`}
        >
          <div className="flex items-center gap-2.5">
            {message.type === 'success' ? (
              <CheckCircle2 size={17} className="shrink-0" />
            ) : (
              <AlertCircle size={17} className="shrink-0" />
            )}
            <span className="font-medium">{message.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setMessage({ type: '', text: '' })}
            className="text-current opacity-60 hover:opacity-100 cursor-pointer"
            aria-label="Dismiss message"
          >
            <X size={15} />
          </button>
        </div>
      )}

      {/* Horizontal Navigation Tabs */}
      <div className="border-b border-slate-200 dark:border-slate-800 overflow-x-auto">
        <nav className="flex items-center gap-6 -mb-px" aria-label="Settings sections">
          {tabs.map(tab => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-2 py-3 px-0.5 border-b-2 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive
                    ? 'border-brand-red text-brand-red dark:text-red-400'
                    : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <Icon size={16} className={isActive ? 'text-brand-red dark:text-red-400' : 'text-slate-400 dark:text-slate-500'} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Tab Content */}
      <form onSubmit={handleSaveAll} className="space-y-4">
        {/* ================= GENERAL TAB ================= */}
        {activeTab === 'general' && (
          <div className="space-y-4">
            {/* Section 1: Theme Appearance & Announcement */}
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 md:p-6">
              <div className="flex flex-col lg:flex-row gap-6 lg:gap-10">
                {/* Left Column */}
                <div className="lg:w-72 shrink-0 flex items-start gap-3">
                  <div className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0 mt-0.5">
                    <Palette size={18} />
                  </div>
                  <div>
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                      Theme Appearance &amp; Announcement
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                      Customize the admin workspace contrast and configure the global announcement banner shown across the site.
                    </p>
                  </div>
                </div>

                {/* Right Column */}
                <div className="flex-1 min-w-0 space-y-5">
                  {/* Interface Theme + Contrast Controls */}
                  <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-slate-100 dark:border-slate-800">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          if (theme === 'dark') toggleTheme();
                        }}
                        className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          theme === 'light'
                            ? 'border-brand-red bg-brand-red/5 text-brand-red dark:text-red-400'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <Sun size={14} />
                        <span>Light Mode</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          if (theme === 'light') toggleTheme();
                        }}
                        className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          theme === 'dark'
                            ? 'border-brand-red bg-brand-red/10 text-red-400'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <Moon size={14} />
                        <span>Dark Mode</span>
                      </button>
                    </div>

                    <label className="inline-flex items-center gap-2.5 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={isHighContrast}
                        onChange={toggleHighContrast}
                        className="sr-only peer"
                      />
                      <div className="relative w-9 h-5 bg-slate-300 dark:bg-slate-700 rounded-full peer peer-checked:bg-brand-red after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:after:translate-x-4" />
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        High Contrast Mode (WCAG AAA)
                      </span>
                    </label>
                  </div>

                  {/* Announcement Banner Enable Toggle */}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <label className="inline-flex items-center gap-3 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        name="enabled"
                        checked={banner.enabled}
                        onChange={handleBannerChange}
                        className="sr-only peer"
                      />
                      <div className="relative w-10 h-5 bg-slate-300 dark:bg-slate-700 rounded-full peer peer-checked:bg-brand-red after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:after:translate-x-5" />
                      <span className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                        Enable Announcement Banner
                      </span>
                    </label>

                    <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-400 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        name="showDismiss"
                        checked={banner.showDismiss}
                        onChange={handleBannerChange}
                        className="rounded border-slate-300 dark:border-slate-600 text-brand-red focus:ring-brand-red"
                      />
                      <span>Allow visitors to dismiss</span>
                    </label>
                  </div>

                  {/* Banner Form Fields */}
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
                    <div className="md:col-span-6">
                      <label className={labelClass}>Banner Message</label>
                      <input
                        type="text"
                        name="message"
                        value={banner.message}
                        onChange={handleBannerChange}
                        placeholder="Enter announcement text..."
                        className={inputClass}
                      />
                    </div>
                    <div className="md:col-span-3">
                      <label className={labelClass}>Call-to-Action Label</label>
                      <input
                        type="text"
                        name="linkLabel"
                        value={banner.linkLabel || ''}
                        onChange={handleBannerChange}
                        placeholder="Access Portal"
                        className={inputClass}
                      />
                    </div>
                    <div className="md:col-span-3">
                      <label className={labelClass}>Link URL</label>
                      <input
                        type="text"
                        name="linkUrl"
                        value={banner.linkUrl || ''}
                        onChange={handleBannerChange}
                        placeholder="/portal"
                        className={inputClass}
                      />
                    </div>

                    <div className="md:col-span-4">
                      <label className={labelClass}>Badge Label</label>
                      <input
                        type="text"
                        name="badgeText"
                        value={banner.badgeText || ''}
                        onChange={handleBannerChange}
                        placeholder="MAINTENANCE NOTICE"
                        className={inputClass}
                      />
                    </div>
                    <div className="md:col-span-4">
                      <label className={labelClass}>Visual Theme</label>
                      <select
                        name="variant"
                        value={banner.variant || 'maintenance'}
                        onChange={handleBannerChange}
                        className={inputClass}
                      >
                        <option value="maintenance">Dark Slate &amp; Amber</option>
                        <option value="warning">Warning Amber</option>
                        <option value="crimson">Crimson Alert</option>
                        <option value="info">Ocean Blue</option>
                        <option value="emerald">Emerald Green</option>
                      </select>
                    </div>
                    <div className="md:col-span-4">
                      <label className={labelClass}>Scroll Speed</label>
                      <select
                        name="speed"
                        value={banner.speed || 'normal'}
                        onChange={handleBannerChange}
                        className={inputClass}
                      >
                        <option value="slow">Slow (45s loop)</option>
                        <option value="normal">Normal (30s loop)</option>
                        <option value="fast">Fast (20s loop)</option>
                      </select>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* Section 2: Company Information */}
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 md:p-6">
              <div className="flex flex-col lg:flex-row gap-6 lg:gap-10">
                {/* Left Column */}
                <div className="lg:w-72 shrink-0 flex items-start gap-3">
                  <div className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0 mt-0.5">
                    <Building2 size={18} />
                  </div>
                  <div>
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">Company Information</h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                      Your organization&apos;s public identity, primary phone numbers, location, and profile links.
                    </p>
                  </div>
                </div>

                {/* Right Column */}
                <div className="flex-1 min-w-0 grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <label className={labelClass}>Company Name</label>
                    <input
                      type="text"
                      name="companyName"
                      value={settings.companyName}
                      onChange={handleChange}
                      className={inputClass}
                    />
                  </div>

                  <div>
                    <label className={labelClass}>Contact Email</label>
                    <input
                      type="email"
                      name="contactEmail"
                      value={settings.contactEmail}
                      onChange={handleChange}
                      className={inputClass}
                    />
                  </div>

                  <div>
                    <label className={labelClass}>Google Business Profile URL</label>
                    <input
                      type="text"
                      name="googleBusinessUrl"
                      value={settings.googleBusinessUrl}
                      onChange={handleChange}
                      placeholder="https://share.google/..."
                      className={inputClass}
                    />
                  </div>

                  <div>
                    <label className={labelClass}>Main Phone</label>
                    <input
                      type="text"
                      name="contactPhone"
                      value={settings.contactPhone}
                      onChange={handleChange}
                      className={inputClass}
                    />
                  </div>

                  <div>
                    <label className={labelClass}>Secondary Phone</label>
                    <input
                      type="text"
                      name="secondaryPhone"
                      value={settings.secondaryPhone}
                      onChange={handleChange}
                      className={inputClass}
                    />
                  </div>

                  <div>
                    <label className={labelClass}>Office Address</label>
                    <input
                      type="text"
                      name="address"
                      value={settings.address}
                      onChange={handleChange}
                      className={inputClass}
                    />
                  </div>
                </div>
              </div>
            </section>
          </div>
        )}

        {/* ================= COMMUNICATIONS TAB ================= */}
        {activeTab === 'communications' && (
          <div className="space-y-4">
            {/* Official Communication Channels */}
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 md:p-6">
              <div className="flex flex-col lg:flex-row gap-6 lg:gap-10">
                {/* Left Column */}
                <div className="lg:w-72 shrink-0 flex items-start gap-3">
                  <div className="w-9 h-9 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0 mt-0.5">
                    <MessageCircle size={18} />
                  </div>
                  <div>
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                      Official Communication Channels
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                      Manage WhatsApp desks and department email addresses surfaced across the website and portal.
                    </p>
                  </div>
                </div>

                {/* Right Column: Action + Clean Table */}
                <div className="flex-1 min-w-0 space-y-3">
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() =>
                        setChannelModal({
                          kind: 'custom',
                          id: null,
                          label: '',
                          type: 'whatsapp',
                          value: '',
                          description: '',
                          active: true
                        })
                      }
                      className="inline-flex items-center gap-1.5 bg-brand-red hover:bg-red-700 text-white px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Plus size={14} />
                      <span>Add Channel</span>
                    </button>
                  </div>

                  <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 text-xs font-semibold text-slate-500 dark:text-slate-400">
                          <th className="py-2.5 px-4">Channel</th>
                          <th className="py-2.5 px-4">Details</th>
                          <th className="py-2.5 px-4">Status</th>
                          <th className="py-2.5 px-4 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                        {builtinChannels.map(ch => {
                          const isActive = Boolean(ch.value && ch.value.trim().length > 0);
                          return (
                            <tr
                              key={ch.field}
                              className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40 transition-colors"
                            >
                              <td className="py-3 px-4">
                                <div className="flex items-center gap-2.5">
                                  <span
                                    className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                                      ch.type === 'whatsapp'
                                        ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                                    }`}
                                  >
                                    {ch.type === 'whatsapp' ? <MessageCircle size={15} /> : <Mail size={15} />}
                                  </span>
                                  <div>
                                    <div className="font-semibold text-slate-900 dark:text-white text-xs sm:text-sm">
                                      {ch.label}
                                    </div>
                                    <div className="text-[11px] text-slate-500 dark:text-slate-400">{ch.role}</div>
                                  </div>
                                </div>
                              </td>
                              <td className="py-3 px-4 font-mono text-xs text-slate-700 dark:text-slate-300">
                                {ch.value || <span className="italic text-slate-400">Not configured</span>}
                              </td>
                              <td className="py-3 px-4">
                                <span
                                  className={`inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap ${
                                    isActive
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-slate-400 dark:text-slate-500'
                                  }`}
                                >
                                  <span
                                    className={`w-1.5 h-1.5 rounded-full ${
                                      isActive ? 'bg-emerald-500' : 'bg-slate-400'
                                    }`}
                                  />
                                  {isActive ? 'Active' : 'Unset'}
                                </span>
                              </td>
                              <td className="py-3 px-4 text-right">
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setChannelModal({
                                        kind: 'builtin',
                                        field: ch.field,
                                        label: ch.label,
                                        type: ch.type,
                                        value: ch.value,
                                        placeholder: ch.placeholder
                                      })
                                    }
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
                                  >
                                    <Pencil size={12} />
                                    <span>Edit</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleClearBuiltinChannel(ch.field)}
                                    disabled={!isActive}
                                    title="Clear channel value"
                                    className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-red-50 dark:hover:bg-red-950/30 hover:border-red-200 dark:hover:border-red-900 text-slate-500 hover:text-red-600 disabled:opacity-35 transition-colors cursor-pointer"
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}

                        {settings.customChannels.map(ch => (
                          <tr
                            key={ch.id}
                            className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40 transition-colors"
                          >
                            <td className="py-3 px-4">
                              <div className="flex items-center gap-2.5">
                                <span
                                  className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                                    ch.type === 'whatsapp'
                                      ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                                  }`}
                                >
                                  {ch.type === 'whatsapp' ? (
                                    <MessageCircle size={15} />
                                  ) : ch.type === 'email' ? (
                                    <Mail size={15} />
                                  ) : ch.type === 'phone' ? (
                                    <Phone size={15} />
                                  ) : (
                                    <Globe size={15} />
                                  )}
                                </span>
                                <div>
                                  <div className="font-semibold text-slate-900 dark:text-white text-xs sm:text-sm">
                                    {ch.label}
                                  </div>
                                  {ch.description && (
                                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                      {ch.description}
                                    </div>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td className="py-3 px-4 font-mono text-xs text-slate-700 dark:text-slate-300">
                              {ch.value}
                            </td>
                            <td className="py-3 px-4">
                              <span
                                className={`inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap ${
                                  ch.active
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-slate-400 dark:text-slate-500'
                                }`}
                              >
                                <span
                                  className={`w-1.5 h-1.5 rounded-full ${
                                    ch.active ? 'bg-emerald-500' : 'bg-slate-400'
                                  }`}
                                />
                                {ch.active ? 'Active' : 'Paused'}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setChannelModal({
                                      kind: 'custom',
                                      id: ch.id,
                                      label: ch.label,
                                      type: ch.type,
                                      value: ch.value,
                                      description: ch.description || '',
                                      active: ch.active
                                    })
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
                                >
                                  <Pencil size={12} />
                                  <span>Edit</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteCustomChannel(ch.id)}
                                  title="Delete custom channel"
                                  className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-red-50 dark:hover:bg-red-950/30 hover:border-red-200 dark:hover:border-red-900 text-slate-500 hover:text-red-600 transition-colors cursor-pointer"
                                >
                                  <Trash2 size={13} />
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </section>

            {/* Email Gateway & Client Communication */}
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 md:p-6">
              <div className="flex flex-col lg:flex-row gap-6 lg:gap-10">
                {/* Left Column */}
                <div className="lg:w-72 shrink-0 flex items-start gap-3">
                  <div className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0 mt-0.5">
                    <Mail size={18} />
                  </div>
                  <div>
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                      Email Gateway &amp; Client Communication
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                      Verify Resend email delivery, preview transactional templates, and test live dispatch.
                    </p>
                  </div>
                </div>

                {/* Right Column */}
                <div className="flex-1 min-w-0 space-y-5">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className={labelClass}>Email Provider &amp; Status</label>
                      <div className="px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-sm text-slate-800 dark:text-slate-200 flex items-center justify-between">
                        <span className="font-semibold">Resend API Gateway</span>
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                          Connected
                        </span>
                      </div>
                    </div>

                    <div>
                      <label className={labelClass}>Default Sender Identity</label>
                      <div className="px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-sm font-mono text-slate-700 dark:text-slate-300 truncate">
                        Jaystarbliss Studios &lt;onboarding@resend.dev&gt;
                      </div>
                    </div>
                  </div>

                  {/* Test Email Dispatch Row */}
                  <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-xs font-bold text-slate-800 dark:text-slate-200">
                          Send Live Test Email
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Dispatches a test message through the Resend serverless endpoint.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowEmailPreview(true)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Eye size={14} />
                        <span>Preview Reset Template</span>
                      </button>
                    </div>

                    <div className="flex flex-col sm:flex-row gap-2.5">
                      <input
                        type="email"
                        value={testEmailRecipient}
                        onChange={e => setTestEmailRecipient(e.target.value)}
                        placeholder="Recipient email address..."
                        className={`${inputClass} flex-1 font-mono`}
                      />
                      <button
                        type="button"
                        onClick={() => handleSendTestEmail()}
                        disabled={sendingTestEmail || !testEmailRecipient}
                        className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-slate-900 dark:bg-brand-red hover:bg-slate-800 dark:hover:bg-red-700 disabled:opacity-50 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {sendingTestEmail ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                        <span>{sendingTestEmail ? 'Sending...' : 'Send Test Email'}</span>
                      </button>
                    </div>

                    {testEmailResult && (
                      <div
                        className={`p-3 rounded-lg border text-xs flex items-start gap-2 ${
                          testEmailResult.success
                            ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                            : 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-800 text-red-800 dark:text-red-300'
                        }`}
                      >
                        {testEmailResult.success ? (
                          <CheckCircle2 size={15} className="shrink-0 mt-0.5" />
                        ) : (
                          <AlertCircle size={15} className="shrink-0 mt-0.5" />
                        )}
                        <span>{testEmailResult.message}</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </section>
          </div>
        )}

        {/* ================= HOMEPAGE TAB ================= */}
        {activeTab === 'homepage' && (
          <div className="space-y-4">
            {/* Homepage Hero Content */}
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 md:p-6">
              <div className="flex flex-col lg:flex-row gap-6 lg:gap-10">
                {/* Left Column */}
                <div className="lg:w-72 shrink-0 flex items-start gap-3">
                  <div className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0 mt-0.5">
                    <Monitor size={18} />
                  </div>
                  <div>
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">Homepage Hero Content</h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                      Update the main headline and supporting statement displayed on the public landing page.
                    </p>
                  </div>
                </div>

                {/* Right Column */}
                <div className="flex-1 min-w-0 grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className={labelClass}>Main Headline</label>
                    <input
                      type="text"
                      name="heroHeading"
                      value={settings.heroHeading}
                      onChange={handleChange}
                      className={`${inputClass} font-bold`}
                    />
                  </div>
                  <div>
                    <label className={labelClass}>Supporting Text</label>
                    <input
                      type="text"
                      name="heroSubheading"
                      value={settings.heroSubheading}
                      onChange={handleChange}
                      className={inputClass}
                    />
                  </div>
                </div>
              </div>
            </section>

            {/* Social Media Links */}
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 md:p-6">
              <div className="flex flex-col lg:flex-row gap-6 lg:gap-10">
                {/* Left Column */}
                <div className="lg:w-72 shrink-0 flex items-start gap-3">
                  <div className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0 mt-0.5">
                    <Share2 size={18} />
                  </div>
                  <div>
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">Social Media Links</h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                      Connect official studio social profiles linked from the homepage and footer.
                    </p>
                  </div>
                </div>

                {/* Right Column */}
                <div className="flex-1 min-w-0 grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <label className={labelClass}>Twitter / X URL</label>
                    <input
                      type="url"
                      name="twitter"
                      value={settings.twitter}
                      onChange={handleChange}
                      placeholder="https://x.com/..."
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label className={labelClass}>LinkedIn URL</label>
                    <input
                      type="url"
                      name="linkedin"
                      value={settings.linkedin}
                      onChange={handleChange}
                      placeholder="https://linkedin.com/company/..."
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label className={labelClass}>Instagram URL</label>
                    <input
                      type="url"
                      name="instagram"
                      value={settings.instagram}
                      onChange={handleChange}
                      placeholder="https://instagram.com/..."
                      className={inputClass}
                    />
                  </div>
                </div>
              </div>
            </section>
          </div>
        )}

        {/* ================= INTEGRATIONS TAB ================= */}
        {activeTab === 'integrations' && (
          <div className="space-y-4">
            {/* Cloudinary Image Storage & CDN */}
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 md:p-6">
              <div className="flex flex-col lg:flex-row gap-6 lg:gap-10">
                {/* Left Column */}
                <div className="lg:w-72 shrink-0 flex items-start gap-3">
                  <div className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0 mt-0.5">
                    <Cloud size={18} />
                  </div>
                  <div>
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                      Cloudinary Image Storage &amp; CDN
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                      Configure Cloudinary credentials used to upload and serve CMS images across the site.
                    </p>
                  </div>
                </div>

                {/* Right Column */}
                <div className="flex-1 min-w-0 grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className={labelClass}>Cloud Name</label>
                    <input
                      type="text"
                      name="cloudinaryCloudName"
                      value={settings.cloudinaryCloudName}
                      onChange={handleChange}
                      placeholder="e.g. jaystarbliss"
                      className={`${inputClass} font-mono`}
                    />
                    <p className="text-[11px] text-slate-400 mt-1">Your Cloudinary account cloud name identifier.</p>
                  </div>

                  <div>
                    <label className={labelClass}>Unsigned Upload Preset</label>
                    <input
                      type="text"
                      name="cloudinaryUploadPreset"
                      value={settings.cloudinaryUploadPreset}
                      onChange={handleChange}
                      placeholder="e.g. jaystarbliss_cms"
                      className={`${inputClass} font-mono`}
                    />
                    <p className="text-[11px] text-slate-400 mt-1">
                      Cloudinary Settings &gt; Upload &gt; Upload Presets (Unsigned).
                    </p>
                  </div>
                </div>
              </div>
            </section>

            {/* Dual-Database Failover & Mirror Sync */}
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 md:p-6">
              <div className="flex flex-col lg:flex-row gap-6 lg:gap-10">
                {/* Left Column */}
                <div className="lg:w-72 shrink-0 flex items-start gap-3">
                  <div className="w-9 h-9 rounded-lg bg-[#14284B]/10 dark:bg-[#14284B]/40 text-[#14284B] dark:text-slate-100 flex items-center justify-center shrink-0 mt-0.5">
                    <Database size={18} />
                  </div>
                  <div>
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                      Database Failover &amp; Sync
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                      Switch your active Firestore database immediately, run non-destructive two-way mirror sync across all app data groups, or export student credentials.
                    </p>
                    <div className="mt-2.5 text-xs text-slate-600 dark:text-slate-300">
                      Active:{' '}
                      <span className="font-mono font-semibold text-[#14284B] dark:text-white">
                        {activeDbId === DEFAULT_DATABASE_ID ? '(default)' : 'AI Shared Quota'}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Right Column */}
                <div className="flex-1 min-w-0 space-y-4">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => handleMirrorSyncDatabases('both')}
                      disabled={syncingLegacyDb || rebuildingIndex}
                      className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#14284B] hover:bg-[#1e3a6e] disabled:opacity-50 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {syncingLegacyDb ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                      <span>{syncingLegacyDb ? 'Mirroring Databases...' : 'Two-Way Mirror Sync'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleRebuildStudentAccessDirectory}
                      disabled={rebuildingIndex || syncingLegacyDb}
                      className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#B91C1C] hover:bg-[#991B1B] disabled:opacity-50 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {rebuildingIndex ? <Loader2 size={14} className="animate-spin" /> : <Shield size={14} />}
                      <span>{rebuildingIndex ? 'Syncing Access Codes...' : 'Sync Student Access Directory'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleCheckDbStatus}
                      disabled={checkingDbStatus || syncingLegacyDb}
                      className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {checkingDbStatus ? <Loader2 size={14} className="animate-spin" /> : <Database size={14} />}
                      <span>{checkingDbStatus ? 'Checking...' : 'Check DB Counts & Quota'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleDownloadStudentCredentialsCsv}
                      className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Download size={14} />
                      <span>Export Student Credentials CSV</span>
                    </button>
                  </div>

                  {dbStatusRows && (
                    <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
                      <table className="w-full text-[11px] text-left">
                        <thead>
                          <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                            <th className="py-1.5 pr-3 font-semibold">Collection</th>
                            <th className="py-1.5 px-3 font-semibold">(default)</th>
                            <th className="py-1.5 px-3 font-semibold">AI Shared Quota</th>
                            <th className="py-1.5 pl-3 font-semibold">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {dbStatusRows.map((row) => {
                            const matched =
                              row.defaultCount >= 0 &&
                              row.legacyCount >= 0 &&
                              row.defaultCount === row.legacyCount;
                            return (
                              <tr key={row.collection}>
                                <td className="py-1.5 pr-3 font-mono text-slate-800 dark:text-slate-200">
                                  {row.collection}
                                </td>
                                <td className="py-1.5 px-3 font-mono">
                                  {row.defaultQuotaHit ? (
                                    <span className="text-[#B91C1C] font-semibold">Quota Hit</span>
                                  ) : row.defaultCount >= 0 ? (
                                    row.defaultCount
                                  ) : (
                                    '—'
                                  )}
                                </td>
                                <td className="py-1.5 px-3 font-mono">
                                  {row.legacyQuotaHit ? (
                                    <span className="text-[#B91C1C] font-semibold">Quota Hit</span>
                                  ) : row.legacyCount >= 0 ? (
                                    row.legacyCount
                                  ) : (
                                    '—'
                                  )}
                                </td>
                                <td className="py-1.5 pl-3 font-semibold">
                                  {row.defaultQuotaHit || row.legacyQuotaHit ? (
                                    <span className="text-[#B91C1C]">Quota Reached</span>
                                  ) : matched ? (
                                    <span className="text-[#14284B] dark:text-slate-200">In Sync</span>
                                  ) : (
                                    <span className="text-[#B91C1C]">Needs Sync</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {/* Scope selector so admins can sync all groups or minimize reads by selecting specific groups */}
                  <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                        Sync Scope ({selectedSyncGroups.length}/{SYNC_COLLECTION_GROUPS.length} groups · {getCollectionsForGroups(selectedSyncGroups).length} collections)
                      </span>
                      <div className="flex items-center gap-3 text-[11px] font-semibold">
                        <button
                          type="button"
                          onClick={() => setSelectedSyncGroups(SYNC_COLLECTION_GROUPS.map((g) => g.id))}
                          className="text-[#14284B] dark:text-slate-200 hover:underline cursor-pointer"
                        >
                          Select All
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectedSyncGroups(['identity', 'billing', 'academic'])}
                          className="text-slate-600 dark:text-slate-400 hover:underline cursor-pointer"
                        >
                          Core Only
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectedSyncGroups([])}
                          className="text-[#B91C1C] hover:underline cursor-pointer"
                        >
                          Clear
                        </button>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                      {SYNC_COLLECTION_GROUPS.map((group) => {
                        const checked = selectedSyncGroups.includes(group.id);
                        return (
                          <label
                            key={group.id}
                            className={`flex items-start gap-2 p-2 rounded-md border text-[11px] cursor-pointer transition-colors ${
                              checked
                                ? 'border-[#14284B] bg-white dark:bg-slate-900 text-slate-900 dark:text-white'
                                : 'border-slate-200 dark:border-slate-800 bg-transparent text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleSyncGroup(group.id)}
                              className="mt-0.5 accent-[#14284B] cursor-pointer"
                            />
                            <span className="leading-snug">
                              <span className="font-semibold block">{group.label}</span>
                              <span className="text-[10px] text-slate-500 dark:text-slate-400">
                                {group.collections.length} collections
                              </span>
                            </span>
                          </label>
                        );
                      })}
                    </div>
                    <label className="inline-flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300 pt-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={includeAuthRecovery}
                        onChange={(e) => setIncludeAuthRecovery(e.target.checked)}
                        className="accent-[#14284B] cursor-pointer"
                      />
                      <span>Also scan Firebase Auth accounts for unlinked student profiles (uses extra reads)</span>
                    </label>
                  </div>

                  {syncProgress && (
                    <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/60 space-y-1.5">
                      <div className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-200 font-medium">
                        <span className="flex items-center gap-2">
                          <Loader2 size={13} className="animate-spin text-[#14284B] dark:text-white" />
                          <span>Checking <span className="font-mono">{syncProgress.collection}</span></span>
                        </span>
                        <span className="font-mono text-[11px] text-slate-500">
                          {syncProgress.current}/{syncProgress.total}
                        </span>
                      </div>
                      <div className="w-full h-1.5 bg-slate-200 dark:bg-slate-800 rounded-sm overflow-hidden">
                        <div
                          className="h-full bg-[#14284B] transition-all duration-200"
                          style={{
                            width: `${syncProgress.total > 0 ? Math.min(100, Math.round((syncProgress.current / syncProgress.total) * 100)) : 0}%`
                          }}
                        />
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div
                      className={`p-4 rounded-xl border flex flex-col justify-between gap-3 ${
                        activeDbId === DEFAULT_DATABASE_ID
                          ? 'border-[#14284B] bg-[#14284B]/5 dark:bg-[#14284B]/20'
                          : 'border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold font-mono text-slate-900 dark:text-white">
                            (default) — Standard Edition
                          </span>
                          <span
                            className={`text-[11px] font-bold uppercase tracking-wider ${
                              activeDbId === DEFAULT_DATABASE_ID
                                ? 'text-[#14284B] dark:text-white'
                                : 'text-slate-400'
                            }`}
                          >
                            {activeDbId === DEFAULT_DATABASE_ID ? 'Active' : 'Standby'}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                          Region nam5 • Independent 50k daily reads / 20k writes.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={activeDbId === DEFAULT_DATABASE_ID}
                          onClick={() => setActiveDatabaseId(DEFAULT_DATABASE_ID, true)}
                          className="px-3 py-1.5 rounded-lg bg-[#14284B] hover:bg-[#1e3a6e] disabled:opacity-40 text-white text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
                        >
                          {activeDbId === DEFAULT_DATABASE_ID ? 'Currently Active' : 'Switch to (default)'}
                        </button>
                        <button
                          type="button"
                          disabled={syncingLegacyDb}
                          onClick={() => handleMirrorSyncDatabases('legacy-to-default')}
                          className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer"
                        >
                          Pull from AI Shared
                        </button>
                      </div>
                    </div>

                    <div
                      className={`p-4 rounded-xl border flex flex-col justify-between gap-3 ${
                        activeDbId === LEGACY_NAMED_DATABASE_ID
                          ? 'border-[#14284B] bg-[#14284B]/5 dark:bg-[#14284B]/20'
                          : 'border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold font-mono text-slate-900 dark:text-white truncate">
                            AI Shared Quota (us-west1)
                          </span>
                          <span
                            className={`text-[11px] font-bold uppercase tracking-wider ${
                              activeDbId === LEGACY_NAMED_DATABASE_ID
                                ? 'text-[#14284B] dark:text-white'
                                : 'text-slate-400'
                            }`}
                          >
                            {activeDbId === LEGACY_NAMED_DATABASE_ID ? 'Active' : 'Standby'}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                          Enterprise Edition • Resets daily at Midnight PT (8:00 AM WAT).
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={activeDbId === LEGACY_NAMED_DATABASE_ID}
                          onClick={() => setActiveDatabaseId(LEGACY_NAMED_DATABASE_ID, true)}
                          className="px-3 py-1.5 rounded-lg bg-[#14284B] hover:bg-[#1e3a6e] disabled:opacity-40 text-white text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
                        >
                          {activeDbId === LEGACY_NAMED_DATABASE_ID
                            ? 'Currently Active'
                            : 'Switch to AI Shared'}
                        </button>
                        <button
                          type="button"
                          disabled={syncingLegacyDb}
                          onClick={() => handleMirrorSyncDatabases('default-to-legacy')}
                          className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer"
                        >
                          Push to AI Shared
                        </button>
                      </div>
                    </div>
                  </div>

                  {legacySyncResult && (
                    <div
                      className={`p-3 rounded-lg border text-xs space-y-2 ${
                        legacySyncResult.success
                          ? 'bg-slate-50 dark:bg-slate-800/60 border-[#14284B]/40 text-slate-900 dark:text-slate-100'
                          : 'bg-[#B91C1C]/5 dark:bg-[#B91C1C]/15 border-[#B91C1C]/40 text-[#B91C1C] dark:text-red-300'
                      }`}
                    >
                      <div className="flex items-start gap-2">
                        {legacySyncResult.success ? (
                          <CheckCircle2 size={15} className="shrink-0 mt-0.5 text-[#14284B] dark:text-white" />
                        ) : (
                          <AlertCircle size={15} className="shrink-0 mt-0.5 text-[#B91C1C]" />
                        )}
                        <span className="leading-relaxed flex-1">{legacySyncResult.message}</span>
                      </div>
                      {lastSyncSummary && lastSyncSummary.collectionResults.length > 0 && (
                        <div className="pt-1 border-t border-slate-200 dark:border-slate-700">
                          <button
                            type="button"
                            onClick={() => setShowSyncDetails((prev) => !prev)}
                            className="text-[11px] font-semibold text-[#14284B] dark:text-slate-200 hover:underline cursor-pointer"
                          >
                            {showSyncDetails ? 'Hide per-collection report' : 'View per-collection report'}
                          </button>
                          {showSyncDetails && (
                            <div className="mt-2 max-h-56 overflow-y-auto border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
                              {lastSyncSummary.collectionResults
                                .filter((r) => r.defaultCount > 0 || r.legacyCount > 0 || r.error)
                                .map((row) => (
                                  <div key={row.collection} className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-700 dark:text-slate-300">
                                    <span className="font-mono font-medium truncate">{row.collection}</span>
                                    <span className="shrink-0 font-mono text-[10px]">
                                      {row.error
                                        ? `WARN: ${row.error.slice(0, 48)}`
                                        : `def:${row.defaultCount} ai:${row.legacyCount} +def:${row.copiedToDefault} +ai:${row.copiedToLegacy} skip:${row.skippedIdentical}`}
                                    </span>
                                  </div>
                                ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </section>
          </div>
        )}
      </form>

      {/* Modal: Edit / Add Communication Channel */}
      {channelModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {channelModal.kind === 'builtin'
                  ? `Edit ${channelModal.label}`
                  : channelModal.id
                  ? 'Edit Communication Channel'
                  : 'Add Communication Channel'}
              </h3>
              <button
                type="button"
                onClick={() => setChannelModal(null)}
                className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                aria-label="Close modal"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSaveChannelModal} className="p-5 space-y-4">
              {channelModal.kind === 'custom' && (
                <>
                  <div>
                    <label className={labelClass}>Channel Label</label>
                    <input
                      type="text"
                      required
                      value={channelModal.label}
                      onChange={e => setChannelModal({ ...channelModal, label: e.target.value })}
                      placeholder="e.g. Admissions Hotline"
                      className={inputClass}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className={labelClass}>Channel Type</label>
                      <select
                        value={channelModal.type}
                        onChange={e =>
                          setChannelModal({
                            ...channelModal,
                            type: e.target.value as CustomChannel['type']
                          })
                        }
                        className={inputClass}
                      >
                        <option value="whatsapp">WhatsApp</option>
                        <option value="email">Email</option>
                        <option value="phone">Phone</option>
                        <option value="link">Link / URL</option>
                      </select>
                    </div>
                    <div>
                      <label className={labelClass}>Status</label>
                      <select
                        value={channelModal.active ? 'active' : 'paused'}
                        onChange={e =>
                          setChannelModal({
                            ...channelModal,
                            active: e.target.value === 'active'
                          })
                        }
                        className={inputClass}
                      >
                        <option value="active">Active</option>
                        <option value="paused">Paused</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className={labelClass}>Role / Description (Optional)</label>
                    <input
                      type="text"
                      value={channelModal.description}
                      onChange={e => setChannelModal({ ...channelModal, description: e.target.value })}
                      placeholder="e.g. Parent billing support"
                      className={inputClass}
                    />
                  </div>
                </>
              )}

              <div>
                <label className={labelClass}>
                  {channelModal.type === 'email'
                    ? 'Email Address'
                    : channelModal.type === 'link'
                    ? 'Channel URL'
                    : 'Phone / WhatsApp Number'}
                </label>
                <input
                  type={channelModal.type === 'email' ? 'email' : 'text'}
                  required={channelModal.kind === 'custom'}
                  value={channelModal.value}
                  onChange={e => setChannelModal({ ...channelModal, value: e.target.value })}
                  placeholder={channelModal.kind === 'builtin' ? channelModal.placeholder : 'Enter contact details...'}
                  className={`${inputClass} font-mono`}
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setChannelModal(null)}
                  className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-brand-red hover:bg-red-700 text-white text-xs font-semibold cursor-pointer"
                >
                  <Check size={14} />
                  <span>Apply Channel</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Interactive Password Reset Template Preview */}
      {showEmailPreview && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="relative w-full max-w-3xl bg-slate-950 rounded-2xl border border-slate-800 overflow-hidden shadow-2xl my-8">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 bg-slate-900/80">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-rose-500/20 text-rose-400 flex items-center justify-center">
                  <Mail size={16} />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white">Password Reset Email Template Preview</h3>
                  <p className="text-[11px] text-slate-400">
                    Branded with official logo, security parameters &amp; high-contrast CTA button
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowEmailPreview(false)}
                className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                aria-label="Close preview"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-4 sm:p-6 max-h-[75vh] overflow-y-auto bg-slate-900/40">
              <PasswordResetEmailTemplate
                recipientName="Administrator"
                recipientEmail={testEmailRecipient || 'admin@jaystarblissstudios.com'}
                resetUrl="https://jaystarblissstudios.com/portal?mode=resetPassword&token=demo_auth_action_code_preview"
                expiresIn="1 Hour (Single Use)"
                supportWhatsapp={settings.supportWhatsapp || '+234 707 763 8925'}
                supportEmail={settings.supportEmail || 'support@jaystarblissstudios.com'}
              />
            </div>

            <div className="px-6 py-3 border-t border-slate-800 bg-slate-900/60 flex justify-end">
              <button
                type="button"
                onClick={() => setShowEmailPreview(false)}
                className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold transition-colors cursor-pointer"
              >
                Close Preview
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminSettings;
