import React, { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { doc, getDoc, setDoc, deleteField, collection, getDocs, query, limit, serverTimestamp } from 'firebase/firestore';
import {
  db,
  auth,
  AUTHORITATIVE_PRIMARY_DATABASE_ID,
  DEFAULT_DATABASE_ID,
  LEGACY_NAMED_DATABASE_ID,
  SECONDARY_REPLICA_DATABASE_ID,
  getActiveDatabaseId,
  setActiveDatabaseId,
  getDatabaseHeaders
} from '../../lib/firebase';
import {
  ALL_SYNC_COLLECTIONS,
  type AccessIndexRebuildPageResponse,
  type ReconciliationCostEstimate,
  type ReconciliationPageResponse,
  type ReplicationHealthResponse,
} from '../../lib/databaseSync';
import { useTheme } from '../../contexts/ThemeContext';
import { SiteRouteSelect } from '../../components/admin/SiteRouteSelect';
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
import AdminAtmosphereSettingsPanel from '../../components/admin/AdminAtmosphereSettingsPanel';
import AdminSecurityMigrationPanel from '../../components/admin/AdminSecurityMigrationPanel';
import AccountSignInMethods from '../../components/portal/AccountSignInMethods';
import TimeZoneSettingsCard from '../../components/settings/TimeZoneSettingsCard';
import { SystemSecurityWorkspaceNav } from '../../components/admin/ui/AdminWorkspacePrimitives';
import {
  pickPublicBannerSettings,
  pickPublicCloudinarySettings,
  pickPublicGlobalSettings,
} from '../../lib/publicSettings';
import { invalidatePublicSettingsCache } from '../../lib/publicSettingsClient';

type SettingsTab = 'general' | 'communications' | 'homepage' | 'atmosphere' | 'integrations' | 'advanced';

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
  const { themePreference, setTheme, isHighContrast, toggleHighContrast } = useTheme();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTabParam = searchParams.get('tab');
  const [activeTab, setActiveTab] = useState<SettingsTab>(
    initialTabParam === 'advanced' ? 'advanced' : 'general'
  );
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const tabParam = searchParams.get('tab');
    if (tabParam === 'advanced') {
      setActiveTab('advanced');
    } else if (activeTab === 'advanced') {
      setActiveTab('general');
    }
  }, [searchParams]);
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
  const [legacySyncResult, setLegacySyncResult] = useState<{ success: boolean; message: string } | null>(null);
  const [checkingDbStatus, setCheckingDbStatus] = useState(false);
  const [replicationHealth, setReplicationHealth] = useState<ReplicationHealthResponse['health'] | null>(null);
  const [processingOutbox, setProcessingOutbox] = useState(false);
  const [togglingPause, setTogglingPause] = useState(false);
  const [retryingFailed, setRetryingFailed] = useState(false);
  const [inspectingQueue, setInspectingQueue] = useState(false);
  const [queueSnapshot, setQueueSnapshot] = useState<{
    pending: Array<Record<string, any>>;
    deadLetter: Array<Record<string, any>>;
    conflicts: Array<Record<string, any>>;
  } | null>(null);
  const [reconcileCollection, setReconcileCollection] = useState<string>('individualStudents');
  const [estimatingReconcile, setEstimatingReconcile] = useState(false);
  const [reconcileEstimate, setReconcileEstimate] = useState<ReconciliationCostEstimate | null>(null);
  const [runningReconcile, setRunningReconcile] = useState(false);
  const [confirmReconcileRepairs, setConfirmReconcileRepairs] = useState(false);
  const [reconcilePageResult, setReconcilePageResult] = useState<ReconciliationPageResponse | null>(null);
  const [rebuildSourceCollection, setRebuildSourceCollection] = useState<'individualStudents' | 'students'>('individualStudents');
  const [confirmAccessRebuild, setConfirmAccessRebuild] = useState(false);
  const [rebuildingIndex, setRebuildingIndex] = useState(false);
  const [rebuildPageResult, setRebuildPageResult] = useState<AccessIndexRebuildPageResponse | null>(null);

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
          const rawData = docSnap.data() || {};
          const {
            cloudinaryApiSecret: _discardSecret,
            cloudinaryApiKey: _discardKey,
            ...safeGlobalData
          } = rawData;
          setSettings(prev => ({
            ...prev,
            ...safeGlobalData,
            customChannels: Array.isArray(safeGlobalData.customChannels)
              ? safeGlobalData.customChannels
              : prev.customChannels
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

        // Load public Cloudinary configuration only (never load private secrets into client state)
        const cloudRef = doc(db, 'settings', 'cloudinary');
        const cloudSnap = await getDoc(cloudRef);
        if (cloudSnap.exists()) {
          const cData = cloudSnap.data();
          setSettings(prev => ({
            ...prev,
            cloudinaryCloudName: cData.cloudName || prev.cloudinaryCloudName,
            cloudinaryUploadPreset: cData.uploadPreset || prev.cloudinaryUploadPreset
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

      const safeGlobalPayload: Record<string, unknown> = {
        ...settings,
        // Scrub any legacy private Cloudinary credentials from publicly readable settings docs
        cloudinaryApiSecret: deleteField(),
        cloudinaryApiKey: deleteField(),
        updatedAt: serverTimestamp(),
        updatedBy: user?.uid || 'unknown'
      };

      await setDoc(settingsRef, safeGlobalPayload, { merge: true });

      // Mirror strictly allowlisted public branding & contact fields to publicSettings/global
      await setDoc(
        doc(db, 'publicSettings', 'global'),
        {
          ...pickPublicGlobalSettings(settings),
          updatedAt: serverTimestamp()
        },
        { merge: false }
      );

      // Save Banner configuration to settings/banner and publicSettings/banner
      const bannerRef = doc(db, 'settings', 'banner');
      await Promise.all([
        setDoc(
          bannerRef,
          {
            ...banner,
            updatedAt: serverTimestamp(),
            updatedBy: user?.uid || 'unknown'
          },
          { merge: true }
        ),
        setDoc(
          doc(db, 'publicSettings', 'banner'),
          {
            ...pickPublicBannerSettings(banner),
            updatedAt: serverTimestamp()
          },
          { merge: false }
        )
      ]);

      try {
        sessionStorage.removeItem(MARQUEE_BANNER_CACHE_KEY);
      } catch {
        // ignore storage errors
      }
      logBannerDiagnostic('AdminSettings', 'marquee_banner_saved', {
        docPath: 'publicSettings/banner',
        enabled: banner.enabled,
        variant: banner.variant,
        speed: banner.speed,
        linkUrl: banner.linkUrl,
        messagePreview: String(banner.message || '').slice(0, 80),
        cacheCleared: true
      });

      // Save public Cloudinary configuration only; scrub any legacy secret fields
      const cloudinaryRef = doc(db, 'settings', 'cloudinary');
      const publicCloudConfig = pickPublicCloudinarySettings({
        cloudName: settings.cloudinaryCloudName,
        uploadPreset: settings.cloudinaryUploadPreset
      });
      await Promise.all([
        setDoc(
          cloudinaryRef,
          {
            ...publicCloudConfig,
            apiSecret: deleteField(),
            apiKey: deleteField(),
            updatedAt: serverTimestamp()
          },
          { merge: true }
        ),
        setDoc(
          doc(db, 'publicSettings', 'cloudinary'),
          {
            ...publicCloudConfig,
            updatedAt: serverTimestamp()
          },
          { merge: false }
        )
      ]);

      localStorage.setItem('cloudinary_cloud_name', settings.cloudinaryCloudName);
      localStorage.setItem('cloudinary_upload_preset', settings.cloudinaryUploadPreset);
      invalidatePublicSettingsCache();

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


  const callAdminDatabaseSync = async (bodyPayload: Record<string, unknown>) => {
    if (!auth.currentUser) {
      throw new Error('Super Admin authentication is required for database operations.');
    }
    const token = await auth.currentUser.getIdToken();
    const res = await fetch('/.netlify/functions/admin-database-sync', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...getDatabaseHeaders(),
      },
      body: JSON.stringify(bodyPayload),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(payload?.error || `Database sync request failed (${res.status})`);
    }
    return payload;
  };

  const handleCheckDbStatus = async () => {
    setCheckingDbStatus(true);
    setLegacySyncResult(null);
    try {
      const payload = await callAdminDatabaseSync({ action: 'status' });
      if (payload?.health) {
        setReplicationHealth(payload.health);
        const h = payload.health;
        if (h.inQuotaCooldown || h.lastQuotaError) {
          setLegacySyncResult({
            success: !h.inQuotaCooldown,
            message: h.inQuotaCooldown
              ? `Replica is in quota cooldown (${h.lastQuotaErrorCategory || 'quota'}) until ${new Date(h.quotaCooldownUntil).toLocaleTimeString()}. Pending events remain safely queued.`
              : `Health refreshed. Pending: ${h.counts.pending}, Failed/Dead-letter: ${h.counts.deadLetter}, Unresolved conflicts: ${h.counts.unresolvedConflicts}.`,
          });
        } else {
          setLegacySyncResult({
            success: Boolean(h.primary.available),
            message: `Health refreshed. Primary: ${h.primary.available ? 'Online' : 'Unavailable'} · Secondary: ${h.secondary.available ? 'Online' : 'Unavailable'} · Pending events: ${h.counts.pending}.`,
          });
        }
      }
    } catch (err: any) {
      setLegacySyncResult({
        success: false,
        message: err?.message || 'Could not load database replication health.',
      });
    } finally {
      setCheckingDbStatus(false);
    }
  };

  const handleProcessOutboxBatch = async () => {
    setProcessingOutbox(true);
    setLegacySyncResult(null);
    try {
      const payload = await callAdminDatabaseSync({ action: 'process_outbox', maxEvents: 25, timeBudgetMs: 7500 });
      const s = payload?.summary;
      setLegacySyncResult({
        success: !s?.haltedByQuota && !s?.haltedByUnavailable,
        message: s?.skippedReason
          ? `Outbox run skipped: ${s.skippedReason}`
          : `Processed ${s?.processed || 0} outbox event(s): ${s?.completed || 0} completed (${s?.skippedIdentical || 0} identical skipped, ${s?.deleted || 0} deleted), ${s?.retried || 0} scheduled for retry, ${s?.deadLettered || 0} dead-lettered.${s?.haltedByQuota ? ' Halted early due to quota protection.' : ''}`,
      });
      await handleCheckDbStatus();
    } catch (err: any) {
      setLegacySyncResult({
        success: false,
        message: err?.message || 'Unable to process replication outbox.',
      });
    } finally {
      setProcessingOutbox(false);
    }
  };

  const handleToggleReplicationPause = async () => {
    setTogglingPause(true);
    setLegacySyncResult(null);
    try {
      const nextPause = !replicationHealth?.paused;
      await callAdminDatabaseSync({
        action: nextPause ? 'pause_replication' : 'resume_replication',
        reason: nextPause ? 'Paused by Super Admin in Admin Settings' : undefined,
        clearCooldown: !nextPause,
      });
      setLegacySyncResult({
        success: true,
        message: nextPause
          ? 'Background incremental replication paused. New primary writes will queue safely in the outbox.'
          : 'Incremental replication resumed and quota cooldown cleared.',
      });
      await handleCheckDbStatus();
    } catch (err: any) {
      setLegacySyncResult({
        success: false,
        message: err?.message || 'Unable to update replication pause state.',
      });
    } finally {
      setTogglingPause(false);
    }
  };

  const handleRetryFailedEvents = async () => {
    setRetryingFailed(true);
    setLegacySyncResult(null);
    try {
      const payload = await callAdminDatabaseSync({
        action: 'retry_failed',
        limit: 50,
        includeDeadLetter: true,
      });
      setLegacySyncResult({
        success: true,
        message: `Re-queued ${payload.requeued || 0} event(s) (${payload.fromDeadLetter || 0} restored from dead-letter) for immediate retry.`,
      });
      await handleCheckDbStatus();
    } catch (err: any) {
      setLegacySyncResult({
        success: false,
        message: err?.message || 'Unable to retry failed replication events.',
      });
    } finally {
      setRetryingFailed(false);
    }
  };

  const handleInspectQueue = async () => {
    setInspectingQueue(true);
    try {
      const payload = await callAdminDatabaseSync({ action: 'inspect_queue', limit: 20 });
      setQueueSnapshot({
        pending: Array.isArray(payload.pending) ? payload.pending : [],
        deadLetter: Array.isArray(payload.deadLetter) ? payload.deadLetter : [],
        conflicts: Array.isArray(payload.conflicts) ? payload.conflicts : [],
      });
    } catch (err: any) {
      setLegacySyncResult({
        success: false,
        message: err?.message || 'Unable to inspect replication queue.',
      });
    } finally {
      setInspectingQueue(false);
    }
  };

  const handleEstimateReconciliation = async () => {
    setEstimatingReconcile(true);
    setReconcileEstimate(null);
    setReconcilePageResult(null);
    try {
      const payload = await callAdminDatabaseSync({
        action: 'estimate_reconciliation',
        collections: [reconcileCollection],
      });
      if (payload?.estimate) {
        setReconcileEstimate(payload.estimate);
      }
    } catch (err: any) {
      setLegacySyncResult({
        success: false,
        message: err?.message || 'Unable to estimate reconciliation cost.',
      });
    } finally {
      setEstimatingReconcile(false);
    }
  };

  const handleRunReconciliationPage = async (applyRepairs: boolean, resumeFromCursor?: string | null, resumeJobId?: string | null) => {
    if (applyRepairs && !confirmReconcileRepairs) {
      setLegacySyncResult({
        success: false,
        message: 'Confirm reconciliation repairs using the checkbox before applying changes.',
      });
      return;
    }
    setRunningReconcile(true);
    setLegacySyncResult(null);
    try {
      const payload = await callAdminDatabaseSync({
        action: 'reconcile_page',
        collection: reconcileCollection,
        pageSize: 50,
        cursor: resumeFromCursor || null,
        jobId: resumeJobId || null,
        dryRun: !applyRepairs,
        applyRepairs,
        confirmReconciliation: applyRepairs && confirmReconcileRepairs,
      });
      if (payload?.page) {
        setReconcilePageResult(payload.page);
        const p: ReconciliationPageResponse = payload.page;
        setLegacySyncResult({
          success: !p.haltedByQuota && !p.error,
          message: p.haltedByQuota
            ? `Reconciliation page halted cleanly due to quota protection. Checkpoint saved (${p.jobId}).`
            : `${p.dryRun ? 'Dry-run' : 'Repair'} page on "${p.collection}": checked ${p.processedOnPage} doc(s), ${p.identicalCount} identical, ${p.missingOnSecondary.length} missing on replica, ${p.driftedDocIds.length} drifted${!p.dryRun ? `, ${p.repairedCount} repaired` : ''}.${p.completed ? ' Collection scan complete.' : ' Click Next Page to continue.'}`,
        });
      }
    } catch (err: any) {
      setLegacySyncResult({
        success: false,
        message: err?.message || 'Controlled reconciliation failed.',
      });
    } finally {
      setRunningReconcile(false);
    }
  };

  const handleRebuildStudentAccessDirectory = async (resumeCursor?: string | null, resumeJobId?: string | null) => {
    if (!confirmAccessRebuild) {
      setLegacySyncResult({
        success: false,
        message: 'Please check the confirmation box before running paginated student access directory rebuild.',
      });
      return;
    }
    setRebuildingIndex(true);
    setLegacySyncResult(null);
    try {
      const payload = await callAdminDatabaseSync({
        action: 'rebuild_student_access_index',
        sourceCollection: rebuildSourceCollection,
        pageSize: 50,
        cursor: resumeCursor || null,
        jobId: resumeJobId || null,
        confirmRebuild: true,
      });
      if (payload?.page) {
        const p: AccessIndexRebuildPageResponse = payload.page;
        setRebuildPageResult(p);
        setLegacySyncResult({
          success: !p.haltedByQuota && !p.error,
          message: p.haltedByQuota
            ? `Access directory rebuild paused due to quota protection. Resume from checkpoint ${p.jobId}.`
            : `Indexed ${p.indexedPrimary} student(s) from "${p.sourceCollection}" (${p.replicatedToSecondary} synced to replica, ${p.queuedForSecondary} queued).${p.completed ? ' Collection completed.' : ' Click Next Page to continue.'}`,
        });
      }
    } catch (err: any) {
      setLegacySyncResult({
        success: false,
        message: err?.message || 'Unable to run server-side student access directory rebuild.',
      });
    } finally {
      setRebuildingIndex(false);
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
    { id: 'atmosphere', label: 'Appearance & Atmosphere', icon: Palette },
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
      <SystemSecurityWorkspaceNav />

      {/* Top Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#14284B] dark:text-white tracking-tight">
            {activeTab === 'advanced' ? 'Advanced System Tools' : 'Platform Settings'}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            {activeTab === 'advanced'
              ? 'Super-Admin database replication, outbox recovery, access-directory maintenance, and failover controls.'
              : 'Manage general platform configuration, communications, homepage messaging, atmosphere, and media storage.'}
          </p>
        </div>

        {activeTab !== 'atmosphere' && activeTab !== 'advanced' && (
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
              className="inline-flex items-center gap-2 bg-[#B91C1C] hover:bg-red-800 disabled:opacity-60 text-white px-4 py-2.5 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer shadow-xs"
            >
              {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
              <span>{saving ? 'Saving...' : 'Save changes'}</span>
            </button>
          </div>
        )}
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

      {/* Horizontal Navigation Tabs (Ordinary Platform Settings only) */}
      {activeTab !== 'advanced' && (
        <div className="border-b border-slate-200 dark:border-slate-800 overflow-x-auto">
          <nav className="flex items-center gap-6 -mb-px" aria-label="Settings sections">
            {tabs.map(tab => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(tab.id);
                    if (searchParams.get('tab') === 'advanced') {
                      setSearchParams({}, { replace: true });
                    }
                  }}
                  className={`inline-flex items-center gap-2 py-3 px-0.5 border-b-2 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isActive
                      ? 'border-[#B91C1C] text-[#14284B] dark:text-white'
                      : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <Icon size={16} className={isActive ? 'text-[#B91C1C]' : 'text-slate-400 dark:text-slate-500'} />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>
        </div>
      )}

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
                        onClick={() => setTheme('system')}
                        className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          themePreference === 'system'
                            ? 'border-brand-red bg-brand-red/5 text-brand-red dark:text-red-400'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <Monitor size={14} />
                        <span>Automatic</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setTheme('light')}
                        className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          themePreference === 'light'
                            ? 'border-brand-red bg-brand-red/5 text-brand-red dark:text-red-400'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <Sun size={14} />
                        <span>Light Mode</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setTheme('dark')}
                        className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          themePreference === 'dark'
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
                      <label className={labelClass}>Button Destination Page</label>
                      <SiteRouteSelect
                        name="linkUrl"
                        value={banner.linkUrl || ''}
                        onChange={(nextUrl) =>
                          setBanner((prev) => ({ ...prev, linkUrl: nextUrl }))
                        }
                        allowEmpty
                        allowCustom
                        emptyLabel="— No link —"
                        placeholder="/portal or https://..."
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

                  <div className="md:col-span-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/40 px-3.5 py-2.5 flex items-start gap-2.5">
                    <Shield size={15} className="text-[#14284B] dark:text-slate-300 shrink-0 mt-0.5" />
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      <span className="font-semibold text-[#14284B] dark:text-white">Server-side credential protection:</span>{' '}
                      Private Cloudinary signing credentials are stored strictly in server environment variables and are never saved in browser-readable Firestore settings documents.
                    </p>
                  </div>
                </div>
              </div>
            </section>
          </div>
        )}

        {/* ================= ADVANCED SYSTEM TOOLS TAB (SUPER ADMIN ONLY) ================= */}
        {activeTab === 'advanced' && (
          <div className="space-y-4">
            {/* Firestore Security & Data Hardening Migration */}
            <AdminSecurityMigrationPanel />

            {/* Dual-Database Failover & Incremental Outbox Replication */}
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 md:p-6">
              <div className="flex flex-col lg:flex-row gap-6 lg:gap-10">
                {/* Left Column */}
                <div className="lg:w-72 shrink-0 flex items-start gap-3">
                  <div className="w-9 h-9 rounded-lg bg-[#14284B]/10 dark:bg-[#14284B]/40 text-[#14284B] dark:text-slate-100 flex items-center justify-center shrink-0 mt-0.5">
                    <Database size={18} />
                  </div>
                  <div>
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                      Database Replication &amp; Failover
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                      Incremental outbox replication keeps the secondary replica synchronized without full-collection scans. Switching active session routing never changes authoritative primary ownership.
                    </p>
                    <div className="mt-3 space-y-1 text-xs text-slate-600 dark:text-slate-300">
                      <div>
                        Authoritative Primary:{' '}
                        <span className="font-mono font-semibold text-[#14284B] dark:text-white">
                          {AUTHORITATIVE_PRIMARY_DATABASE_ID === DEFAULT_DATABASE_ID ? '(default)' : 'AI Shared Quota'}
                        </span>
                      </div>
                      <div>
                        Secondary Replica:{' '}
                        <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">
                          {SECONDARY_REPLICA_DATABASE_ID === LEGACY_NAMED_DATABASE_ID ? 'AI Shared Quota' : '(default)'}
                        </span>
                      </div>
                      <div>
                        Active Session DB:{' '}
                        <span className="font-mono font-semibold text-[#14284B] dark:text-white">
                          {activeDbId === DEFAULT_DATABASE_ID ? '(default)' : 'AI Shared Quota'}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Right Column */}
                <div className="flex-1 min-w-0 space-y-4">
                  {/* Outbox Controls */}
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={handleCheckDbStatus}
                      disabled={checkingDbStatus}
                      className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#14284B] hover:bg-[#1e3a6e] disabled:opacity-50 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {checkingDbStatus ? <Loader2 size={14} className="animate-spin" /> : <Database size={14} />}
                      <span>{checkingDbStatus ? 'Refreshing...' : 'Refresh Replication Health'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleProcessOutboxBatch}
                      disabled={processingOutbox}
                      className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-[#14284B] text-[#14284B] dark:text-slate-100 hover:bg-[#14284B]/5 disabled:opacity-50 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {processingOutbox ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                      <span>{processingOutbox ? 'Processing Batch...' : 'Process Outbox Batch (Max 25)'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleToggleReplicationPause}
                      disabled={togglingPause}
                      className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {togglingPause ? <Loader2 size={14} className="animate-spin" /> : <Shield size={14} />}
                      <span>{replicationHealth?.paused ? 'Resume Replication' : 'Pause Replication'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleRetryFailedEvents}
                      disabled={retryingFailed}
                      className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {retryingFailed ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                      <span>Retry Failed / Dead-Letter</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleInspectQueue}
                      disabled={inspectingQueue}
                      className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {inspectingQueue ? <Loader2 size={14} className="animate-spin" /> : <Eye size={14} />}
                      <span>Inspect Queue</span>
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

                  {/* Lightweight Replication Health Summary */}
                  {replicationHealth && (
                    <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 space-y-2.5 text-xs">
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                        <div className="p-2.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                          <div className="text-[10px] uppercase text-slate-500 font-semibold">Pending Queue</div>
                          <div className="text-base font-bold font-mono text-slate-900 dark:text-white mt-0.5">
                            {replicationHealth.counts.pending}
                          </div>
                        </div>
                        <div className="p-2.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                          <div className="text-[10px] uppercase text-slate-500 font-semibold">Dead-Letter</div>
                          <div className="text-base font-bold font-mono text-[#B91C1C] mt-0.5">
                            {replicationHealth.counts.deadLetter}
                          </div>
                        </div>
                        <div className="p-2.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                          <div className="text-[10px] uppercase text-slate-500 font-semibold">Conflicts</div>
                          <div className="text-base font-bold font-mono text-amber-600 dark:text-amber-400 mt-0.5">
                            {replicationHealth.counts.unresolvedConflicts}
                          </div>
                        </div>
                        <div className="p-2.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                          <div className="text-[10px] uppercase text-slate-500 font-semibold">Replication Lag</div>
                          <div className="text-base font-bold font-mono text-slate-900 dark:text-white mt-0.5">
                            {replicationHealth.replicationLagMs > 0
                              ? `${Math.round(replicationHealth.replicationLagMs / 1000)}s`
                              : '0s'}
                          </div>
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-slate-600 dark:text-slate-300">
                        <div>
                          Primary: <span className="font-semibold">{replicationHealth.primary.available ? 'Available' : `Unavailable (${replicationHealth.primary.errorCategory || 'error'})`}</span>
                        </div>
                        <div>
                          Secondary: <span className="font-semibold">{replicationHealth.secondary.available ? 'Available' : `Unavailable (${replicationHealth.secondary.errorCategory || 'error'})`}</span>
                        </div>
                        <div>
                          Replication State: <span className="font-semibold">{replicationHealth.paused ? 'Paused' : replicationHealth.inQuotaCooldown ? 'Quota Cooldown' : 'Active'}</span>
                        </div>
                        <div>
                          Last Successful Sync: <span className="font-mono">{replicationHealth.lastSuccessfulReplicationAt ? new Date(replicationHealth.lastSuccessfulReplicationAt).toLocaleString() : 'Never recorded'}</span>
                        </div>
                        {replicationHealth.lastQuotaError && (
                          <div className="sm:col-span-2 text-[#B91C1C]">
                            Last Quota Alert ({replicationHealth.lastQuotaErrorCategory || 'quota'}): {replicationHealth.lastQuotaError}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Queue Inspection Table */}
                  {queueSnapshot && (
                    <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2 text-[11px]">
                      <div className="flex items-center justify-between">
                        <span className="font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                          Queue Inspector ({queueSnapshot.pending.length} pending · {queueSnapshot.deadLetter.length} dead-letter · {queueSnapshot.conflicts.length} conflicts)
                        </span>
                        <button
                          type="button"
                          onClick={() => setQueueSnapshot(null)}
                          className="text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                        >
                          Close
                        </button>
                      </div>
                      {queueSnapshot.pending.length === 0 && queueSnapshot.deadLetter.length === 0 && queueSnapshot.conflicts.length === 0 ? (
                        <p className="text-slate-500">Outbox queue, dead-letter queue, and conflict log are empty.</p>
                      ) : (
                        <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                          {queueSnapshot.pending.map((item) => (
                            <div key={item.eventId} className="py-1.5 flex items-center justify-between gap-2">
                              <span className="font-mono truncate">{item.collection}/{item.documentId} ({item.operation})</span>
                              <span className="text-slate-500 shrink-0">status: {item.status} · attempts: {item.attemptCount}</span>
                            </div>
                          ))}
                          {queueSnapshot.deadLetter.map((item) => (
                            <div key={item.id} className="py-1.5 flex items-center justify-between gap-2 text-[#B91C1C]">
                              <span className="font-mono truncate">DLQ: {item.collection}/{item.documentId}</span>
                              <span className="shrink-0">{item.lastErrorCategory || 'error'}</span>
                            </div>
                          ))}
                          {queueSnapshot.conflicts.map((item) => (
                            <div key={item.id} className="py-1.5 flex items-center justify-between gap-2 text-amber-700 dark:text-amber-400">
                              <span className="font-mono truncate">CONFLICT: {item.collection}/{item.documentId}</span>
                              <span className="shrink-0">{Array.isArray(item.conflictingFields) ? item.conflictingFields.join(', ') : 'fields'}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Controlled Single-Collection Paginated Reconciliation */}
                  <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 space-y-3">
                    <div>
                      <div className="text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                        Controlled Single-Collection Reconciliation (Paginated · Max 50 Docs / Page)
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        Full multi-collection mirroring is disabled to protect daily quota. Estimate cost with aggregation counts first, preview differences with dry-run, and confirm before repairing.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={reconcileCollection}
                        onChange={(e) => {
                          setReconcileCollection(e.target.value);
                          setReconcileEstimate(null);
                          setReconcilePageResult(null);
                        }}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono text-slate-800 dark:text-slate-100"
                      >
                        {ALL_SYNC_COLLECTIONS.map((col) => (
                          <option key={col} value={col}>
                            {col}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        onClick={handleEstimateReconciliation}
                        disabled={estimatingReconcile || runningReconcile}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                      >
                        {estimatingReconcile ? 'Estimating...' : 'Estimate Cost (count only)'}
                      </button>

                      <button
                        type="button"
                        onClick={() => handleRunReconciliationPage(false)}
                        disabled={runningReconcile}
                        className="px-3 py-1.5 rounded-lg border border-[#14284B] text-[#14284B] dark:text-slate-100 hover:bg-[#14284B]/5 text-xs font-semibold cursor-pointer"
                      >
                        {runningReconcile ? 'Scanning Page...' : 'Run Dry-Run Page'}
                      </button>

                      <button
                        type="button"
                        onClick={() => handleRunReconciliationPage(true)}
                        disabled={runningReconcile || !confirmReconcileRepairs}
                        className="px-3 py-1.5 rounded-lg bg-[#B91C1C] hover:bg-[#991B1B] disabled:opacity-40 text-white text-xs font-semibold cursor-pointer"
                      >
                        Apply Repairs (This Page)
                      </button>

                      {reconcilePageResult && !reconcilePageResult.completed && reconcilePageResult.nextCursor && (
                        <button
                          type="button"
                          onClick={() =>
                            handleRunReconciliationPage(
                              !reconcilePageResult.dryRun,
                              reconcilePageResult.nextCursor,
                              reconcilePageResult.jobId
                            )
                          }
                          disabled={runningReconcile}
                          className="px-3 py-1.5 rounded-lg bg-[#14284B] text-white text-xs font-semibold cursor-pointer"
                        >
                          Next Page →
                        </button>
                      )}
                    </div>

                    <label className="inline-flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={confirmReconcileRepairs}
                        onChange={(e) => setConfirmReconcileRepairs(e.target.checked)}
                        className="accent-[#B91C1C] cursor-pointer"
                      />
                      <span>I confirm applying primary-to-secondary reconciliation writes for this single collection page.</span>
                    </label>

                    {reconcileEstimate && reconcileEstimate.collections[0] && (
                      <div className="text-[11px] font-mono text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md px-3 py-2">
                        Estimated cost for {reconcileEstimate.collections[0].collection}: primary={reconcileEstimate.collections[0].primaryCount} docs, replica={reconcileEstimate.collections[0].secondaryCount} docs (~{reconcileEstimate.totalEstimatedDocReads} reads for full scan; each page reads ≤100 docs).
                      </div>
                    )}
                  </div>

                  {/* Paginated Student Access Directory Rebuild (Server-Only) */}
                  <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 space-y-2.5">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                      Paginated Student Access Directory Rebuild (Server-Only)
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={rebuildSourceCollection}
                        onChange={(e) => {
                          setRebuildSourceCollection(e.target.value as 'individualStudents' | 'students');
                          setRebuildPageResult(null);
                        }}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono text-slate-800 dark:text-slate-100"
                      >
                        <option value="individualStudents">individualStudents</option>
                        <option value="students">students</option>
                      </select>

                      <button
                        type="button"
                        onClick={() => handleRebuildStudentAccessDirectory()}
                        disabled={rebuildingIndex || !confirmAccessRebuild}
                        className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#B91C1C] hover:bg-[#991B1B] disabled:opacity-40 text-white text-xs font-semibold cursor-pointer"
                      >
                        {rebuildingIndex ? <Loader2 size={13} className="animate-spin" /> : <Shield size={13} />}
                        <span>{rebuildingIndex ? 'Indexing Page...' : 'Rebuild Access Directory Page (50)'}</span>
                      </button>

                      {rebuildPageResult && !rebuildPageResult.completed && rebuildPageResult.nextCursor && (
                        <button
                          type="button"
                          onClick={() =>
                            handleRebuildStudentAccessDirectory(rebuildPageResult.nextCursor, rebuildPageResult.jobId)
                          }
                          disabled={rebuildingIndex}
                          className="px-3 py-1.5 rounded-lg bg-[#14284B] text-white text-xs font-semibold cursor-pointer"
                        >
                          Next Page →
                        </button>
                      )}
                    </div>
                    <label className="inline-flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={confirmAccessRebuild}
                        onChange={(e) => setConfirmAccessRebuild(e.target.checked)}
                        className="accent-[#B91C1C] cursor-pointer"
                      />
                      <span>Confirm server-side paginated rebuild of zero-PII SHA-256 student login hashes.</span>
                    </label>
                  </div>

                  {/* Active Session Failover Routing Cards */}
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
                          <span className="text-[11px] font-bold uppercase tracking-wider text-[#14284B] dark:text-white">
                            {AUTHORITATIVE_PRIMARY_DATABASE_ID === DEFAULT_DATABASE_ID ? 'Primary' : 'Replica'} · {activeDbId === DEFAULT_DATABASE_ID ? 'Active' : 'Standby'}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                          Region nam5 • Authoritative primary store by default. Verify exact quota &amp; billing tier in Firebase Console.
                        </p>
                      </div>
                      <div>
                        <button
                          type="button"
                          disabled={activeDbId === DEFAULT_DATABASE_ID}
                          onClick={() => setActiveDatabaseId(DEFAULT_DATABASE_ID, true)}
                          className="px-3 py-1.5 rounded-lg bg-[#14284B] hover:bg-[#1e3a6e] disabled:opacity-40 text-white text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
                        >
                          {activeDbId === DEFAULT_DATABASE_ID ? 'Currently Active Session DB' : 'Route Session to (default)'}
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
                          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                            {SECONDARY_REPLICA_DATABASE_ID === LEGACY_NAMED_DATABASE_ID ? 'Replica' : 'Primary'} · {activeDbId === LEGACY_NAMED_DATABASE_ID ? 'Active' : 'Standby'}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                          Enterprise Edition standby replica • Switching routes this browser session without altering primary authority or triggering bulk sync.
                        </p>
                      </div>
                      <div>
                        <button
                          type="button"
                          disabled={activeDbId === LEGACY_NAMED_DATABASE_ID}
                          onClick={() => setActiveDatabaseId(LEGACY_NAMED_DATABASE_ID, true)}
                          className="px-3 py-1.5 rounded-lg bg-[#14284B] hover:bg-[#1e3a6e] disabled:opacity-40 text-white text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
                        >
                          {activeDbId === LEGACY_NAMED_DATABASE_ID
                            ? 'Currently Active Session DB'
                            : 'Route Session to Standby'}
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
                    </div>
                  )}
                </div>
              </div>
            </section>
          </div>
        )}
      </form>

      {/* Admin Time Zone & Organisation Default Scheduling Time Zone */}
      {activeTab === 'general' && (
        <div className="mt-6">
          <TimeZoneSettingsCard adminOrgMode />
        </div>
      )}

      {/* Admin Personal Account & Sign-in Methods (Google Account Linking) */}
      {activeTab === 'general' && <AccountSignInMethods roleLabel="admin" />}

      {/* ================= APPEARANCE & ATMOSPHERE TAB ================= */}
      {activeTab === 'atmosphere' && <AdminAtmosphereSettingsPanel />}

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
