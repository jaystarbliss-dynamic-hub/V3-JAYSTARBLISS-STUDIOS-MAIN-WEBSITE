import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  collection,
  getDocs,
  deleteDoc,
  doc,
  limit,
  query,
  where,
  orderBy,
} from 'firebase/firestore';
import { db, auth, getDatabaseHeaders } from '../../lib/firebase';
import { useToast } from '../../contexts/ToastContext';
import { SiteRouteSelect } from '../../components/admin/SiteRouteSelect';
import { CommunicationsSupportWorkspaceNav } from '../../components/admin/ui/AdminWorkspacePrimitives';
import {
  BarChart3,
  Send,
  Layers,
  Mail,
  RefreshCw,
  RotateCcw,
  Search,
  X,
  Image as ImageIcon,
  Paperclip,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  Clock,
  ExternalLink,
  ChevronRight,
  Loader2,
  ShieldCheck,
  Gauge,
  PauseCircle,
  Save,
} from 'lucide-react';
import type {
  AppNotification,
  NotificationPriority,
  NotificationCategory,
} from '../../types/notifications';
import {
  type AutomatedEmailEventSlot,
  type EmailLayoutVariant,
  type EmailTemplateDefinition,
  AUTOMATED_EMAIL_EVENT_SLOTS,
  SYSTEM_EMAIL_TEMPLATES,
} from '../../../api/_lib/email-templates';
import { EmailPreviewFrame } from '../../components/admin/EmailPreviewFrame';
import { EmailMediaPickerModal } from '../../components/admin/EmailMediaPickerModal';
import { EmailTemplateStudio } from '../../components/admin/EmailTemplateStudio';

interface AudienceEstimate {
  audienceLabel: string;
  totalRecipients: number;
  deliverableEmailCount: number;
  skippedNoEmailCount: number;
  optedOutOptionalCount: number;
  deliveryChannel: 'portal_and_email' | 'portal_only';
  category: string;
}

interface DispatchSummary {
  dispatchId: string;
  notificationId: string;
  audienceLabel: string;
  deliveryChannel: 'portal_and_email' | 'portal_only';
  totalRecipients: number;
  portalNotificationsCreated: number;
  emailsAttempted: number;
  emailsAccepted: number;
  emailsFailed: number;
  emailsSkippedNoEmail: number;
  emailsSkippedOptOut: number;
  emailsSuppressed: number;
  failures: Array<{
    recipientName: string;
    recipientEmail: string | null;
    status: string;
    error: string;
  }>;
}

interface EmailDeliveryRecord {
  deliveryId: string;
  recipientUid: string | null;
  recipientEmail: string;
  recipientRole: string | null;
  category: string;
  subject: string;
  provider: string;
  resendMessageId: string | null;
  status: string;
  attemptCount: number;
  lastAttemptAt: string;
  acceptedAt: string | null;
  deliveredAt: string | null;
  openedAt: string | null;
  clickedAt: string | null;
  openCount: number;
  clickCount: number;
  attachmentCount: number;
  attachmentNames: string[];
  bounceInfo: any;
  complaintInfo: any;
  lastError: string | null;
  notificationId: string | null;
  templateKey: string | null;
  templateName: string | null;
  createdAt: string;
  canRetry: boolean;
  retryBlockedReason: string | null;
}

interface DeliverySummaryCounts {
  total: number;
  queued: number;
  accepted: number;
  sent: number;
  delivered: number;
  delayed: number;
  failed: number;
  bounced: number;
  complained: number;
  suppressed: number;
  skippedNoEmail: number;
}

interface EmailAnalyticsData {
  range: string;
  totals: {
    total: number;
    accepted: number;
    sent: number;
    delivered: number;
    delayed: number;
    failed: number;
    bounced: number;
    complained: number;
    suppressed: number;
    skippedNoEmail: number;
    retriedCount: number;
    openedCount: number;
    clickedCount: number;
    openTrackingObserved: boolean;
    clickTrackingObserved: boolean;
  };
  byCategory: Array<{
    category: string;
    total: number;
    accepted: number;
    delivered: number;
    failed: number;
    bounced: number;
  }>;
  byTemplate: Array<{
    templateKey: string;
    templateName: string;
    total: number;
    accepted: number;
    delivered: number;
    failed: number;
  }>;
  failureReasons: Array<{ reason: string; count: number }>;
  dailySeries: Array<{ date: string; accepted: number; delivered: number; failed: number }>;
}

interface AttachmentDraft {
  filename: string;
  content: string;
  contentType: string;
  sizeBytes: number;
}

interface EmailQuotaConfigView {
  monthlyLimit: number | null;
  dailyLimit: number | null;
  providerPlanVerified: boolean;
  providerPlanName: string;
  warningThresholds: number[];
  autoDeferAtPercent: {
    p4: number;
    p3: number;
    p2: number;
  };
  suspendOptionalEmails: boolean;
  categoryBudgets: Record<string, number>;
  adminAlertEmails: string[];
  updatedAt?: string;
  updatedBy?: string;
}

interface EmailQuotaOverviewData {
  currentMonthKey: string;
  todayKey: string;
  config: EmailQuotaConfigView;
  currentMonthUsage: {
    monthKey: string;
    totalSent: number;
    totalFailed: number;
    totalSuppressed: number;
    totalSkippedNoEmail: number;
    totalDeferredQuota: number;
    totalRateLimited: number;
    byPriority: Record<string, number>;
    byCategory: Record<string, number>;
    byTrigger: Record<string, number>;
    byDay: Record<string, number>;
    alertsSentThresholds: number[];
    hardLimitAlertSentAt?: string | null;
  };
  dailyUsed: number;
  monthlyUsed: number;
  remainingAllowance: number | null;
  usagePercent: number | null;
  upcoming7DayRemindersEstimate: number;
  topTriggers: Array<{ trigger: string; count: number }>;
  history: Array<{
    monthKey: string;
    totalSent?: number;
    totalFailed?: number;
    totalDeferredQuota?: number;
  }>;
  resendConfigured: boolean;
  verifiedSenderConfigured: boolean;
  verifiedSenderAddress: string | null;
  providerPlanVerified: boolean;
}

type WorkspaceTab = 'overview' | 'quota' | 'compose' | 'templates' | 'deliveries';

const MULTI_RECIPIENT_TYPES = new Set([
  'all',
  'all_students',
  'all_parents',
  'all_staff',
  'all_schools',
  'school',
  'school_students',
]);

const ALLOWED_ATTACHMENT_TYPES = new Set([
  'application/pdf',
  'text/csv',
  'image/png',
  'image/jpeg',
]);

const STATUS_STYLE: Record<string, { label: string; dot: string; text: string }> = {
  DELIVERED: {
    label: 'Delivered',
    dot: 'bg-emerald-500',
    text: 'text-emerald-700 dark:text-emerald-400',
  },
  SENT: {
    label: 'Sent',
    dot: 'bg-sky-500',
    text: 'text-sky-700 dark:text-sky-400',
  },
  ACCEPTED: {
    label: 'Accepted by provider',
    dot: 'bg-blue-500',
    text: 'text-blue-700 dark:text-blue-400',
  },
  DELAYED: {
    label: 'Delayed',
    dot: 'bg-amber-500',
    text: 'text-amber-700 dark:text-amber-400',
  },
  QUEUED: {
    label: 'Queued',
    dot: 'bg-slate-400',
    text: 'text-slate-600 dark:text-slate-400',
  },
  PROCESSING: {
    label: 'Processing',
    dot: 'bg-slate-400',
    text: 'text-slate-600 dark:text-slate-400',
  },
  FAILED: {
    label: 'Failed',
    dot: 'bg-red-500',
    text: 'text-red-700 dark:text-red-400',
  },
  BOUNCED: {
    label: 'Bounced',
    dot: 'bg-rose-600',
    text: 'text-rose-700 dark:text-rose-400',
  },
  COMPLAINED: {
    label: 'Complained',
    dot: 'bg-[#B91C1C]',
    text: 'text-[#B91C1C] dark:text-red-400',
  },
  SUPPRESSED: {
    label: 'Suppressed',
    dot: 'bg-orange-500',
    text: 'text-orange-700 dark:text-orange-400',
  },
  SKIPPED_NO_EMAIL: {
    label: 'No Email',
    dot: 'bg-slate-300',
    text: 'text-slate-500 dark:text-slate-400',
  },
  DEFERRED_QUOTA: {
    label: 'Deferred (Quota)',
    dot: 'bg-amber-600',
    text: 'text-amber-700 dark:text-amber-400',
  },
  RATE_LIMITED: {
    label: 'Rate Limited',
    dot: 'bg-orange-600',
    text: 'text-orange-700 dark:text-orange-400',
  },
};

const formatDateShort = (iso?: string | null) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-NG', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const AdminNotifications: React.FC = () => {
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('overview');
  const [loadingAudienceData, setLoadingAudienceData] = useState(true);

  // Audience lookups + Broadcast history
  const [staffList, setStaffList] = useState<any[]>([]);
  const [studentList, setStudentList] = useState<any[]>([]);
  const [parentList, setParentList] = useState<any[]>([]);
  const [schoolList, setSchoolList] = useState<any[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);

  // Templates & automated defaults state
  const [templates, setTemplates] = useState<EmailTemplateDefinition[]>(SYSTEM_EMAIL_TEMPLATES);
  const [templateDefaults, setTemplateDefaults] = useState<Record<string, string>>({});
  const [eventSlots, setEventSlots] = useState<AutomatedEmailEventSlot[]>(
    AUTOMATED_EMAIL_EVENT_SLOTS
  );
  const [templatesLoading, setTemplatesLoading] = useState(false);

  // Overview analytics state
  const [analyticsRange, setAnalyticsRange] = useState<'7d' | '30d' | '90d' | 'all'>('30d');
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [analytics, setAnalytics] = useState<EmailAnalyticsData | null>(null);

  // Composer state
  const [recipientType, setRecipientType] = useState<string>('all');
  const [selectedSchoolId, setSelectedSchoolId] = useState<string>('');
  const [specificId, setSpecificId] = useState<string>('');
  const [priority, setPriority] = useState<NotificationPriority>('normal');
  const [category, setCategory] = useState<NotificationCategory>('broadcast');
  const [deliveryChannel, setDeliveryChannel] = useState<'portal_and_email' | 'portal_only'>(
    'portal_only'
  );
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('general_announcement');
  const [layoutVariant, setLayoutVariant] = useState<EmailLayoutVariant>('newsletter_feature');
  const [eyebrow, setEyebrow] = useState<string>('STUDIO ANNOUNCEMENT');
  const [title, setTitle] = useState<string>('');
  const [previewText, setPreviewText] = useState<string>('');
  const [greeting, setGreeting] = useState<string>('Dear {{recipientName}},');
  const [message, setMessage] = useState<string>('');
  const [heroImageUrl, setHeroImageUrl] = useState<string>(
    SYSTEM_EMAIL_TEMPLATES.find((t) => t.id === 'general_announcement')?.heroImageUrl || ''
  );
  const [heroImageAlt, setHeroImageAlt] = useState<string>('Jaystarbliss Studios');
  const [accentColor, setAccentColor] = useState<string>('#B91C1C');
  const [link, setLink] = useState<string>('/portal');
  const [linkText, setLinkText] = useState<string>('Open Jaystarbliss Portal');
  const [footerNote, setFooterNote] = useState<string>(
    'You are receiving this announcement from Jaystarbliss Studios Administration.'
  );
  const [attachments, setAttachments] = useState<AttachmentDraft[]>([]);
  const [mediaModalOpen, setMediaModalOpen] = useState(false);
  const [showHistory, setShowHistory] = useState(false);

  // Dispatch flow state
  const [estimating, setEstimating] = useState(false);
  const [sending, setSending] = useState(false);
  const [pendingEstimate, setPendingEstimate] = useState<AudienceEstimate | null>(null);
  const [lastDispatchSummary, setLastDispatchSummary] = useState<DispatchSummary | null>(null);

  // Delivery Centre state
  const [deliveriesLoading, setDeliveriesLoading] = useState(false);
  const [deliveries, setDeliveries] = useState<EmailDeliveryRecord[]>([]);
  const [deliverySummary, setDeliverySummary] = useState<DeliverySummaryCounts>({
    total: 0,
    queued: 0,
    accepted: 0,
    sent: 0,
    delivered: 0,
    delayed: 0,
    failed: 0,
    bounced: 0,
    complained: 0,
    suppressed: 0,
    skippedNoEmail: 0,
  });
  const [deliveryStatusFilter, setDeliveryStatusFilter] = useState<string>('ALL');
  const [deliveryCategoryFilter, setDeliveryCategoryFilter] = useState<string>('ALL');
  const [deliveryRoleFilter, setDeliveryRoleFilter] = useState<string>('ALL');
  const [deliverySearch, setDeliverySearch] = useState<string>('');
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [selectedDelivery, setSelectedDelivery] = useState<EmailDeliveryRecord | null>(null);

  // Test email modal state
  const [testModalOpen, setTestModalOpen] = useState(false);
  const [testEmailTarget, setTestEmailTarget] = useState<string>('');
  const [testTemplateId, setTestTemplateId] = useState<string>('');
  const [sendingTestEmail, setSendingTestEmail] = useState(false);

  // Quota & Operations state
  const [quotaLoading, setQuotaLoading] = useState(false);
  const [quotaSaving, setQuotaSaving] = useState(false);
  const [quotaOverview, setQuotaOverview] = useState<EmailQuotaOverviewData | null>(null);
  const [quotaMonthlyInput, setQuotaMonthlyInput] = useState<string>('');
  const [quotaDailyInput, setQuotaDailyInput] = useState<string>('');
  const [quotaPlanName, setQuotaPlanName] = useState<string>('');
  const [quotaPlanVerified, setQuotaPlanVerified] = useState<boolean>(false);
  const [quotaWarnInput, setQuotaWarnInput] = useState<string>('70, 85, 95');
  const [quotaDeferP4, setQuotaDeferP4] = useState<number>(85);
  const [quotaDeferP3, setQuotaDeferP3] = useState<number>(90);
  const [quotaDeferP2, setQuotaDeferP2] = useState<number>(95);
  const [quotaSuspendOptional, setQuotaSuspendOptional] = useState<boolean>(false);
  const [quotaAlertEmailsInput, setQuotaAlertEmailsInput] = useState<string>('');

  const callDispatchApi = useCallback(async (payload: Record<string, unknown>) => {
    const user = auth.currentUser;
    if (!user) throw new Error('Administrator session expired. Please sign in again.');
    const token = await user.getIdToken();
    const res = await fetch('/.netlify/functions/admin-notifications-dispatch', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...getDatabaseHeaders(),
      },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error || `Request failed (${res.status})`);
    }
    return data;
  }, []);

  const fetchAudienceAndHistory = useCallback(async () => {
    setLoadingAudienceData(true);
    try {
      const staffSnap = await getDocs(
        query(
          collection(db, 'users'),
          where('role', 'in', ['staff', 'tutor', 'STAFF', 'TUTOR', 'instructor', 'INSTRUCTOR']),
          limit(200)
        )
      ).catch(() => ({ docs: [] }));
      setStaffList(staffSnap.docs.map((d) => ({ id: d.id, ...d.data() })));

      const [studSnap, indivSnap] = await Promise.all([
        getDocs(query(collection(db, 'students'), limit(400))).catch(() => ({ docs: [] })),
        getDocs(query(collection(db, 'individualStudents'), limit(400))).catch(() => ({
          docs: [],
        })),
      ]);
      const combinedStudents = new Map<string, any>();
      studSnap.docs.forEach((d) => combinedStudents.set(d.id, { id: d.id, ...d.data() }));
      indivSnap.docs.forEach((d) => combinedStudents.set(d.id, { id: d.id, ...d.data() }));
      setStudentList(Array.from(combinedStudents.values()));

      const [parentSnap, parentUsersSnap] = await Promise.all([
        getDocs(query(collection(db, 'parents'), limit(300))).catch(() => ({ docs: [] })),
        getDocs(query(collection(db, 'users'), where('role', 'in', ['parent', 'PARENT']), limit(300))).catch(
          () => ({ docs: [] })
        ),
      ]);
      const combinedParents = new Map<string, any>();
      parentSnap.docs.forEach((d) => combinedParents.set(d.id, { id: d.id, ...d.data() }));
      parentUsersSnap.docs.forEach((d) => combinedParents.set(d.id, { id: d.id, ...d.data() }));
      setParentList(Array.from(combinedParents.values()));

      const schoolSnap = await getDocs(query(collection(db, 'schools'), limit(200))).catch(() => ({
        docs: [],
      }));
      setSchoolList(schoolSnap.docs.map((d) => ({ id: d.id, ...d.data() })));

      const notifSnap = await getDocs(
        query(collection(db, 'notifications'), orderBy('timestamp', 'desc'), limit(100))
      ).catch(() => getDocs(query(collection(db, 'notifications'), limit(100))));

      const list = notifSnap.docs
        .map((d) => ({ id: d.id, ...d.data() } as AppNotification))
        .filter((n) => {
          const anyN = n as any;
          const senderRole = String(anyN.senderRole || '').toLowerCase();
          return (
            Boolean(anyN.dispatchId) ||
            Boolean(anyN.senderEmail) ||
            senderRole === 'super admin office' ||
            senderRole === 'administrator' ||
            String(anyN.senderName || '') === 'Jaystar Administration'
          );
        });
      list.sort((a, b) => {
        const timeA =
          (a.timestamp?.toMillis ? a.timestamp.toMillis() : new Date(a.timestamp || 0).getTime()) ||
          0;
        const timeB =
          (b.timestamp?.toMillis ? b.timestamp.toMillis() : new Date(b.timestamp || 0).getTime()) ||
          0;
        return timeB - timeA;
      });
      setNotifications(list);
    } catch (err) {
      console.error(err);
    } finally {
      setLoadingAudienceData(false);
    }
  }, []);

  const fetchTemplates = useCallback(async () => {
    setTemplatesLoading(true);
    try {
      const data = await callDispatchApi({ action: 'list_templates' });
      if (Array.isArray(data.templates)) setTemplates(data.templates);
      if (data.defaults) setTemplateDefaults(data.defaults);
      if (Array.isArray(data.eventSlots)) setEventSlots(data.eventSlots);
    } catch (err: any) {
      console.error(err);
    } finally {
      setTemplatesLoading(false);
    }
  }, [callDispatchApi]);

  const fetchAnalytics = useCallback(async () => {
    setAnalyticsLoading(true);
    try {
      const data = await callDispatchApi({
        action: 'get_email_analytics',
        range: analyticsRange,
      });
      if (data.totals) setAnalytics(data as EmailAnalyticsData);
    } catch (err: any) {
      console.error(err);
      toast.error(err?.message || 'Could not load email analytics.');
    } finally {
      setAnalyticsLoading(false);
    }
  }, [analyticsRange, callDispatchApi, toast]);

  const fetchEmailDeliveries = useCallback(async () => {
    setDeliveriesLoading(true);
    try {
      const data = await callDispatchApi({
        action: 'list_email_deliveries',
        statusFilter: deliveryStatusFilter,
        categoryFilter: deliveryCategoryFilter,
        roleFilter: deliveryRoleFilter,
        search: deliverySearch.trim(),
        limit: 120,
      });
      setDeliveries(Array.isArray(data.deliveries) ? data.deliveries : []);
      if (data.summary) setDeliverySummary(data.summary);
    } catch (err: any) {
      console.error(err);
      toast.error(err?.message || 'Failed to load email delivery logs.');
    } finally {
      setDeliveriesLoading(false);
    }
  }, [
    callDispatchApi,
    deliveryCategoryFilter,
    deliveryRoleFilter,
    deliverySearch,
    deliveryStatusFilter,
    toast,
  ]);

  const fetchQuotaOverview = useCallback(async () => {
    setQuotaLoading(true);
    try {
      const data = (await callDispatchApi({
        action: 'get_email_quota_overview',
      })) as EmailQuotaOverviewData;
      setQuotaOverview(data);
      if (data.config) {
        setQuotaMonthlyInput(
          data.config.monthlyLimit !== null && data.config.monthlyLimit !== undefined
            ? String(data.config.monthlyLimit)
            : ''
        );
        setQuotaDailyInput(
          data.config.dailyLimit !== null && data.config.dailyLimit !== undefined
            ? String(data.config.dailyLimit)
            : ''
        );
        setQuotaPlanName(data.config.providerPlanName || '');
        setQuotaPlanVerified(Boolean(data.config.providerPlanVerified));
        setQuotaWarnInput((data.config.warningThresholds || [70, 85, 95]).join(', '));
        setQuotaDeferP4(Number(data.config.autoDeferAtPercent?.p4 ?? 85));
        setQuotaDeferP3(Number(data.config.autoDeferAtPercent?.p3 ?? 90));
        setQuotaDeferP2(Number(data.config.autoDeferAtPercent?.p2 ?? 95));
        setQuotaSuspendOptional(Boolean(data.config.suspendOptionalEmails));
        setQuotaAlertEmailsInput((data.config.adminAlertEmails || []).join(', '));
      }
    } catch (err: any) {
      console.error(err);
      toast.error(err?.message || 'Could not load email quota overview.');
    } finally {
      setQuotaLoading(false);
    }
  }, [callDispatchApi, toast]);

  const handleSaveQuotaConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setQuotaSaving(true);
    try {
      const warningThresholds = quotaWarnInput
        .split(',')
        .map((v) => Math.round(Number(v.trim())))
        .filter((n) => Number.isFinite(n) && n >= 10 && n <= 100);
      const adminAlertEmails = quotaAlertEmailsInput
        .split(',')
        .map((v) => v.trim().toLowerCase())
        .filter(Boolean);

      await callDispatchApi({
        action: 'save_email_quota_config',
        config: {
          monthlyLimit: quotaMonthlyInput.trim() === '' ? null : Number(quotaMonthlyInput),
          dailyLimit: quotaDailyInput.trim() === '' ? null : Number(quotaDailyInput),
          providerPlanName: quotaPlanName.trim(),
          providerPlanVerified: quotaPlanVerified,
          warningThresholds: warningThresholds.length > 0 ? warningThresholds : [70, 85, 95],
          autoDeferAtPercent: {
            p4: quotaDeferP4,
            p3: quotaDeferP3,
            p2: quotaDeferP2,
          },
          suspendOptionalEmails: quotaSuspendOptional,
          adminAlertEmails,
        },
      });
      toast.success('Email quota policy saved.');
      await fetchQuotaOverview();
    } catch (err: any) {
      toast.error(err?.message || 'Could not save quota policy.');
    } finally {
      setQuotaSaving(false);
    }
  };

  useEffect(() => {
    void fetchAudienceAndHistory();
    void fetchTemplates();
    if (auth.currentUser?.email) {
      setTestEmailTarget(auth.currentUser.email);
    }
  }, [fetchAudienceAndHistory, fetchTemplates]);

  useEffect(() => {
    if (activeTab === 'overview') void fetchAnalytics();
    if (activeTab === 'quota') void fetchQuotaOverview();
    if (activeTab === 'deliveries') void fetchEmailDeliveries();
    if (activeTab === 'templates') void fetchTemplates();
  }, [activeTab, fetchAnalytics, fetchQuotaOverview, fetchEmailDeliveries, fetchTemplates]);

  const publishedTemplates = useMemo(
    () => templates.filter((t) => t.status === 'PUBLISHED'),
    [templates]
  );

  const applyTemplateToComposer = useCallback((tpl: EmailTemplateDefinition) => {
    setSelectedTemplateId(tpl.id);
    setLayoutVariant(tpl.layoutVariant);
    setEyebrow(tpl.eyebrow || 'JAYSTARBLISS STUDIOS');
    setAccentColor(tpl.accentColor || '#B91C1C');
    setHeroImageUrl(tpl.heroImageUrl || '');
    setHeroImageAlt(tpl.heroImageAlt || tpl.name);
    setGreeting(tpl.greeting || 'Dear {{recipientName}},');
    setFooterNote(tpl.footerNote || 'Sent by Jaystarbliss Studios Administration.');
    if (tpl.ctaText) setLinkText(tpl.ctaText);
    if (tpl.ctaUrl) setLink(tpl.ctaUrl);
    if (!title.trim()) setTitle(tpl.heading);
    if (!previewText.trim()) setPreviewText(tpl.previewText || '');
    if (!message.trim()) setMessage((tpl.bodyParagraphs || []).join('\n\n'));
  }, [message, previewText, title]);

  const handleUseTemplateFromStudio = (tpl: EmailTemplateDefinition) => {
    setSelectedTemplateId(tpl.id);
    setLayoutVariant(tpl.layoutVariant);
    setEyebrow(tpl.eyebrow || 'JAYSTARBLISS STUDIOS');
    setAccentColor(tpl.accentColor || '#B91C1C');
    setHeroImageUrl(tpl.heroImageUrl || '');
    setHeroImageAlt(tpl.heroImageAlt || tpl.name);
    setTitle(tpl.heading);
    setPreviewText(tpl.previewText || '');
    setGreeting(tpl.greeting || 'Dear {{recipientName}},');
    setMessage((tpl.bodyParagraphs || []).join('\n\n'));
    setLinkText(tpl.ctaText || 'Open Jaystarbliss Portal');
    setLink(tpl.ctaUrl || '/portal');
    setFooterNote(tpl.footerNote || 'Sent by Jaystarbliss Studios Administration.');
    setActiveTab('compose');
    toast.success(`Loaded "${tpl.name}" into Compose.`);
  };

  const handleAddAttachment = (file: File | null) => {
    if (!file) return;
    if (attachments.length >= 3) {
      toast.error('A maximum of 3 attachments can be included per email.');
      return;
    }
    if (!ALLOWED_ATTACHMENT_TYPES.has(file.type)) {
      toast.error('Only PDF, CSV, PNG, and JPEG attachments are supported.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error('Each attachment must be 5 MB or smaller.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      setAttachments((prev) => [
        ...prev,
        {
          filename: file.name,
          content: base64,
          contentType: file.type,
          sizeBytes: file.size,
        },
      ]);
    };
    reader.readAsDataURL(file);
  };

  const validateComposeForm = (): boolean => {
    if (!title.trim() || !message.trim()) {
      toast.error('Please enter both a subject/title and message body.');
      return false;
    }
    if ((recipientType === 'school' || recipientType === 'school_students') && !selectedSchoolId) {
      toast.error('Please select a target school.');
      return false;
    }
    if (
      ['specific_parent', 'specific_student', 'specific_staff'].includes(recipientType) &&
      !specificId
    ) {
      toast.error('Please select a specific recipient.');
      return false;
    }
    return true;
  };

  const executeDispatch = async () => {
    setSending(true);
    setPendingEstimate(null);
    try {
      const targetId =
        recipientType === 'school' || recipientType === 'school_students'
          ? selectedSchoolId
          : specificId;

      const data = await callDispatchApi({
        action: 'dispatch_notification',
        recipientType,
        targetId,
        schoolId:
          recipientType === 'school' || recipientType === 'school_students' ? selectedSchoolId : '',
        title: title.trim(),
        message: message.trim(),
        priority,
        category,
        type: category,
        deliveryChannel,
        link: link.trim(),
        linkText: linkText.trim(),
        templateId: selectedTemplateId || undefined,
        layoutVariant,
        eyebrow: eyebrow.trim() || undefined,
        previewText: previewText.trim() || undefined,
        greeting: greeting.trim() || undefined,
        heroImageUrl: heroImageUrl.trim() || undefined,
        heroImageAlt: heroImageAlt.trim() || undefined,
        accentColor,
        footerNote: footerNote.trim() || undefined,
        attachments:
          deliveryChannel === 'portal_and_email' && attachments.length > 0
            ? attachments.map((a) => ({
                filename: a.filename,
                content: a.content,
                contentType: a.contentType,
              }))
            : undefined,
      });

      const summary: DispatchSummary = {
        dispatchId: data.dispatchId,
        notificationId: data.notificationId,
        audienceLabel: data.audienceLabel,
        deliveryChannel: data.deliveryChannel,
        totalRecipients: Number(data.totalRecipients || 0),
        portalNotificationsCreated: Number(data.portalNotificationsCreated || 0),
        emailsAttempted: Number(data.emailsAttempted || 0),
        emailsAccepted: Number(data.emailsAccepted || 0),
        emailsFailed: Number(data.emailsFailed || 0),
        emailsSkippedNoEmail: Number(data.emailsSkippedNoEmail || 0),
        emailsSkippedOptOut: Number(data.emailsSkippedOptOut || 0),
        emailsSuppressed: Number(data.emailsSuppressed || 0),
        failures: Array.isArray(data.failures) ? data.failures : [],
      };
      setLastDispatchSummary(summary);

      if (deliveryChannel === 'portal_only') {
        toast.success(`Portal notification saved for ${summary.audienceLabel}.`);
      } else if (summary.emailsAccepted > 0 && summary.emailsFailed === 0) {
        toast.success(
          `Portal notice created & ${summary.emailsAccepted} email${summary.emailsAccepted === 1 ? '' : 's'} accepted by Resend.`
        );
      } else if (summary.emailsAccepted > 0) {
        toast.success(
          `${summary.emailsAccepted} accepted by Resend; ${summary.emailsFailed} failed. Review Delivery Centre.`
        );
      } else {
        toast.error(
          `Portal notice saved, but no emails were accepted (${summary.emailsFailed} failed, ${summary.emailsSkippedNoEmail} without email).`
        );
      }

      setTitle('');
      setMessage('');
      setAttachments([]);
      void fetchAudienceAndHistory();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to dispatch notification.');
    } finally {
      setSending(false);
    }
  };

  const handleComposeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateComposeForm()) return;

    if (MULTI_RECIPIENT_TYPES.has(recipientType)) {
      setEstimating(true);
      try {
        const targetId =
          recipientType === 'school' || recipientType === 'school_students'
            ? selectedSchoolId
            : specificId;
        const estimate = await callDispatchApi({
          action: 'estimate_audience',
          recipientType,
          targetId,
          schoolId:
            recipientType === 'school' || recipientType === 'school_students'
              ? selectedSchoolId
              : '',
          category,
          type: category,
          deliveryChannel,
        });
        setPendingEstimate(estimate as AudienceEstimate);
      } catch (err: any) {
        toast.error(err?.message || 'Could not calculate recipient audience.');
      } finally {
        setEstimating(false);
      }
      return;
    }

    await executeDispatch();
  };

  const handleRetryDelivery = async (deliveryId: string) => {
    setRetryingId(deliveryId);
    try {
      const res = await callDispatchApi({
        action: 'retry_email_delivery',
        deliveryId,
      });
      toast.success(
        `Retry accepted by Resend (Message ID: ${res.resendMessageId || res.deliveryId}).`
      );
      await fetchEmailDeliveries();
      if (selectedDelivery?.deliveryId === deliveryId) {
        setSelectedDelivery(null);
      }
    } catch (err: any) {
      toast.error(err?.message || 'Retry failed.');
    } finally {
      setRetryingId(null);
    }
  };

  const handleSendTestEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setSendingTestEmail(true);
    try {
      const res = await callDispatchApi({
        action: 'send_test_email',
        to: testEmailTarget.trim(),
        templateId: testTemplateId || undefined,
      });
      toast.success(res.message || 'Test email accepted by Resend.');
      setTestModalOpen(false);
      if (activeTab === 'deliveries') void fetchEmailDeliveries();
    } catch (err: any) {
      toast.error(err?.message || 'Test email failed.');
    } finally {
      setSendingTestEmail(false);
    }
  };

  const handleDeleteBroadcast = async (id: string) => {
    try {
      await deleteDoc(doc(db, 'notifications', id));
      setNotifications((prev) => prev.filter((n) => n.id !== id));
      toast.success('Broadcast record removed from history.');
    } catch {
      toast.error('Failed to delete broadcast record.');
    }
  };

  const composePreviewParagraphs = useMemo(() => {
    const lines = message
      .split(/\n+/)
      .map((l) => l.trim())
      .filter(Boolean);
    return lines.length > 0
      ? lines
      : ['Your message body will appear here in real time as you type.'];
  }, [message]);

  const overviewAcceptedTotal = analytics
    ? analytics.totals.accepted +
      analytics.totals.sent +
      analytics.totals.delivered +
      analytics.totals.delayed
    : 0;
  const overviewAttentionTotal = analytics
    ? analytics.totals.failed + analytics.totals.bounced + analytics.totals.complained
    : 0;
  const overviewSkippedTotal = analytics
    ? analytics.totals.suppressed + analytics.totals.skippedNoEmail
    : 0;
  const maxDailyCount = useMemo(() => {
    if (!analytics?.dailySeries?.length) return 1;
    return Math.max(
      1,
      ...analytics.dailySeries.map((d) => d.accepted + d.failed)
    );
  }, [analytics]);

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-8">
      <CommunicationsSupportWorkspaceNav />
      {/* Page Header — Calm, Minimalist */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
            Notifications &amp; Email Centre
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
            Manage transactional templates, automated defaults, studio broadcasts, and Resend delivery analytics.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setTestModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            <ShieldCheck className="w-3.5 h-3.5 text-slate-500" />
            Send Test Email
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('compose')}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium hover:opacity-90 transition-opacity"
          >
            <Send className="w-3.5 h-3.5" />
            New Broadcast
          </button>
        </div>
      </div>

      {/* Primary Top Navigation — Clean Hairline Tabs */}
      <div className="flex items-center gap-1 border-b border-slate-200 dark:border-slate-800 overflow-x-auto">
        {[
          { id: 'overview' as WorkspaceTab, label: 'Overview', icon: BarChart3 },
          { id: 'quota' as WorkspaceTab, label: 'Quota & Operations', icon: Gauge },
          { id: 'compose' as WorkspaceTab, label: 'Compose', icon: Send },
          { id: 'templates' as WorkspaceTab, label: 'Templates & Defaults', icon: Layers },
          { id: 'deliveries' as WorkspaceTab, label: 'Delivery Centre', icon: Mail },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 px-4 py-3 text-xs sm:text-sm font-medium border-b-2 whitespace-nowrap transition-colors ${
                active
                  ? 'border-red-600 text-slate-900 dark:text-white'
                  : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <Icon className="w-4 h-4" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* =================================================================== */}
      {/* TAB 1: OVERVIEW & EMAIL DELIVERY ANALYTICS                          */}
      {/* =================================================================== */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          {/* Date Range Filter */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Live delivery metrics sourced from server-verified <span className="font-medium text-slate-700 dark:text-slate-300">emailDeliveries</span> and Resend webhooks.
            </div>
            <div className="flex items-center gap-2">
              <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-0.5">
                {(['7d', '30d', '90d', 'all'] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setAnalyticsRange(r)}
                    className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                      analyticsRange === r
                        ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {r === 'all' ? 'All Time' : `Last ${r}`}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => void fetchAnalytics()}
                disabled={analyticsLoading}
                className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-white"
                title="Refresh analytics"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${analyticsLoading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {analyticsLoading && !analytics ? (
            <div className="py-20 flex items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin" />
              Loading email analytics...
            </div>
          ) : (
            <>
              {/* Clean Divided KPI Metric Strip (Zero Nested Cards) */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 grid grid-cols-2 lg:grid-cols-5 divide-y lg:divide-y-0 lg:divide-x divide-slate-100 dark:divide-slate-800/80">
                <div className="p-5">
                  <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Accepted by Resend
                  </div>
                  <div className="text-2xl font-semibold text-slate-900 dark:text-white mt-1.5 tabular-nums">
                    {overviewAcceptedTotal}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    Out of {analytics?.totals.total ?? 0} total attempts
                  </div>
                </div>

                <div className="p-5">
                  <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Confirmed Delivered
                  </div>
                  <div className="text-2xl font-semibold text-emerald-700 dark:text-emerald-400 mt-1.5 tabular-nums">
                    {analytics?.totals.delivered ?? 0}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    Verified via Resend webhook
                  </div>
                </div>

                <div className="p-5">
                  <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Needs Attention
                  </div>
                  <div className="text-2xl font-semibold text-red-600 dark:text-red-400 mt-1.5 tabular-nums">
                    {overviewAttentionTotal}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    {analytics?.totals.failed ?? 0} failed · {analytics?.totals.bounced ?? 0} bounced
                  </div>
                </div>

                <div className="p-5">
                  <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Suppressed / Skipped
                  </div>
                  <div className="text-2xl font-semibold text-slate-800 dark:text-slate-200 mt-1.5 tabular-nums">
                    {overviewSkippedTotal}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    {analytics?.totals.retriedCount ?? 0} retried deliveries
                  </div>
                </div>

                <div className="p-5 col-span-2 lg:col-span-1">
                  <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Opens &amp; Clicks
                  </div>
                  {analytics?.totals.openTrackingObserved || analytics?.totals.clickTrackingObserved ? (
                    <>
                      <div className="text-2xl font-semibold text-slate-900 dark:text-white mt-1.5 tabular-nums">
                        {analytics.totals.openedCount}{' '}
                        <span className="text-sm font-normal text-slate-400">
                          / {analytics.totals.clickedCount} clicks
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                        Approximate (mail privacy proxies)
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="text-sm font-medium text-slate-700 dark:text-slate-300 mt-2">
                        Awaiting webhook events
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                        Shown when Resend open/click events arrive
                      </div>
                    </>
                  )}
                </div>
              </div>

              {/* Daily Delivery Volume Trend */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-5 space-y-4">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Daily Delivery Activity
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Accepted vs confirmed delivered vs failed emails across the selected timeframe.
                    </p>
                  </div>
                  <div className="flex items-center gap-4 text-[11px] text-slate-500">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-slate-800 dark:bg-slate-300" />
                      Accepted
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-emerald-500" />
                      Delivered
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-red-500" />
                      Failed
                    </span>
                  </div>
                </div>

                {analytics?.dailySeries && analytics.dailySeries.length > 0 ? (
                  <div className="h-40 flex items-end gap-1.5 pt-4 overflow-x-auto">
                    {analytics.dailySeries.map((day) => {
                      const accH = Math.max(4, Math.round((day.accepted / maxDailyCount) * 116));
                      const delH = day.delivered > 0 ? Math.max(4, Math.round((day.delivered / maxDailyCount) * 116)) : 0;
                      const failH = day.failed > 0 ? Math.max(4, Math.round((day.failed / maxDailyCount) * 116)) : 0;
                      return (
                        <div
                          key={day.date}
                          className="flex-1 min-w-[20px] flex flex-col items-center gap-1.5 group"
                          title={`${day.date}: ${day.accepted} accepted, ${day.delivered} delivered, ${day.failed} failed`}
                        >
                          <div className="w-full max-w-[22px] flex items-end justify-center gap-0.5 h-[120px]">
                            <div
                              style={{ height: `${accH}px` }}
                              className="w-2 rounded-t-xs bg-slate-800 dark:bg-slate-300 opacity-85"
                            />
                            {delH > 0 && (
                              <div
                                style={{ height: `${delH}px` }}
                                className="w-2 rounded-t-xs bg-emerald-500"
                              />
                            )}
                            {failH > 0 && (
                              <div
                                style={{ height: `${failH}px` }}
                                className="w-2 rounded-t-xs bg-red-500"
                              />
                            )}
                          </div>
                          <span className="text-[10px] text-slate-400 tabular-nums">
                            {day.date.slice(5)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="py-10 text-center text-xs text-slate-500">
                    No email deliveries recorded in this date range yet.
                  </div>
                )}
              </div>

              {/* Clean Grouped Breakdown Lists (Category, Template, Failure Reasons) */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                {/* By Category */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800/80 text-xs font-semibold text-slate-900 dark:text-white">
                    Volume by Category
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {(analytics?.byCategory || []).length === 0 ? (
                      <div className="p-5 text-xs text-slate-500">No category data yet.</div>
                    ) : (
                      analytics!.byCategory.map((row) => (
                        <div
                          key={row.category}
                          className="flex items-center justify-between px-5 py-3 text-xs"
                        >
                          <span className="font-medium text-slate-700 dark:text-slate-300 capitalize">
                            {row.category.replace(/_/g, ' ')}
                          </span>
                          <div className="flex items-center gap-3 tabular-nums text-slate-500">
                            <span>{row.total} total</span>
                            <span className="text-emerald-700 dark:text-emerald-400">
                              {row.delivered} del
                            </span>
                            {row.failed + row.bounced > 0 && (
                              <span className="text-red-600 dark:text-red-400">
                                {row.failed + row.bounced} err
                              </span>
                            )}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* By Template */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800/80 text-xs font-semibold text-slate-900 dark:text-white">
                    Top Templates Sent
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {(analytics?.byTemplate || []).length === 0 ? (
                      <div className="p-5 text-xs text-slate-500">No template usage recorded yet.</div>
                    ) : (
                      analytics!.byTemplate.slice(0, 6).map((row) => (
                        <div
                          key={row.templateKey}
                          className="flex items-center justify-between gap-3 px-5 py-3 text-xs"
                        >
                          <span className="font-medium text-slate-700 dark:text-slate-300 truncate">
                            {row.templateName}
                          </span>
                          <span className="text-slate-500 tabular-nums shrink-0">
                            {row.total} sent
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* Top Failure / Bounce Diagnostics */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800/80 text-xs font-semibold text-slate-900 dark:text-white">
                    Recent Failure &amp; Bounce Reasons
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {(analytics?.failureReasons || []).length === 0 ? (
                      <div className="p-5 text-xs text-emerald-700 dark:text-emerald-400 flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                        No delivery failures or bounces in this period.
                      </div>
                    ) : (
                      analytics!.failureReasons.map((item, idx) => (
                        <div
                          key={idx}
                          className="flex items-start justify-between gap-3 px-5 py-3 text-xs"
                        >
                          <span className="text-slate-600 dark:text-slate-400 line-clamp-2">
                            {item.reason}
                          </span>
                          <span className="font-semibold text-red-600 dark:text-red-400 tabular-nums shrink-0">
                            {item.count}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 2: COMPOSE BROADCAST & LIVE PREVIEW                             */}
      {/* =================================================================== */}
      {activeTab === 'compose' && (
        <div className="space-y-6">
          {/* Last Dispatch Summary Strip */}
          {lastDispatchSummary && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="text-xs font-semibold text-slate-900 dark:text-white">
                  Broadcast Dispatched — {lastDispatchSummary.audienceLabel}
                </div>
                <div className="text-xs text-slate-600 dark:text-slate-400">
                  Portal notice saved · {lastDispatchSummary.emailsAccepted} accepted by Resend ·{' '}
                  {lastDispatchSummary.emailsFailed} failed ·{' '}
                  {lastDispatchSummary.emailsSkippedNoEmail} without email
                </div>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => setActiveTab('deliveries')}
                  className="text-xs font-medium text-red-600 dark:text-red-400 hover:underline"
                >
                  Inspect Delivery Log
                </button>
                <button
                  type="button"
                  onClick={() => setLastDispatchSummary(null)}
                  className="text-slate-400 hover:text-slate-700"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
            {/* Left Guided Form */}
            <form
              onSubmit={handleComposeSubmit}
              className="xl:col-span-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 divide-y divide-slate-100 dark:divide-slate-800/80"
            >
              {/* Section 1: Audience & Channel */}
              <div className="p-5 space-y-4">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  1 · Audience &amp; Delivery Channel
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Recipient Audience
                    </label>
                    <select
                      value={recipientType}
                      onChange={(e) => {
                        setRecipientType(e.target.value);
                        setSelectedSchoolId('');
                        setSpecificId('');
                      }}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    >
                      <option value="all">Everyone (All Active Portal Users)</option>
                      <option value="all_parents">All Parents &amp; Guardians</option>
                      <option value="all_students">All Students</option>
                      <option value="all_staff">All Staff &amp; Tutors</option>
                      <option value="all_schools">All Partner Schools</option>
                      <option value="school">Specific Partner School (Admin)</option>
                      <option value="school_students">Students of Specific School</option>
                      <option value="specific_parent">Specific Parent</option>
                      <option value="specific_student">Specific Student</option>
                      <option value="specific_staff">Specific Staff / Tutor</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Delivery Channel
                    </label>
                    <select
                      value={deliveryChannel}
                      onChange={(e) =>
                        setDeliveryChannel(e.target.value as 'portal_and_email' | 'portal_only')
                      }
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    >
                      <option value="portal_and_email">Portal Notification + Branded Email</option>
                      <option value="portal_only">In-App Portal Notification Only</option>
                    </select>
                  </div>
                </div>

                {(recipientType === 'school' || recipientType === 'school_students') && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Select Partner School
                    </label>
                    <select
                      value={selectedSchoolId}
                      onChange={(e) => setSelectedSchoolId(e.target.value)}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    >
                      <option value="">Choose school...</option>
                      {schoolList.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name || s.schoolName || s.id}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {recipientType === 'specific_parent' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Select Parent / Guardian
                    </label>
                    <select
                      value={specificId}
                      onChange={(e) => setSpecificId(e.target.value)}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    >
                      <option value="">Choose parent...</option>
                      {parentList.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.fullName || p.name || p.email || p.id}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {recipientType === 'specific_student' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Select Student
                    </label>
                    <select
                      value={specificId}
                      onChange={(e) => setSpecificId(e.target.value)}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    >
                      <option value="">Choose student...</option>
                      {studentList.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.fullName || s.studentName || s.name || s.email || s.id}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {recipientType === 'specific_staff' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Select Staff / Tutor
                    </label>
                    <select
                      value={specificId}
                      onChange={(e) => setSpecificId(e.target.value)}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    >
                      <option value="">Choose staff member...</option>
                      {staffList.map((st) => (
                        <option key={st.id} value={st.id}>
                          {st.fullName || st.name || st.email || st.id}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Category
                    </label>
                    <select
                      value={category}
                      onChange={(e) => setCategory(e.target.value as NotificationCategory)}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    >
                      <option value="broadcast">General Announcement</option>
                      <option value="academic">Academic &amp; Classes</option>
                      <option value="billing">Billing &amp; Payments</option>
                      <option value="admission">Admissions &amp; Onboarding</option>
                      <option value="system">System Notice</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Priority
                    </label>
                    <select
                      value={priority}
                      onChange={(e) => setPriority(e.target.value as NotificationPriority)}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    >
                      <option value="normal">Normal</option>
                      <option value="high">High (Important)</option>
                      <option value="urgent">Urgent</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Section 2: Template & Visual Header (Email) */}
              {deliveryChannel === 'portal_and_email' && (
                <div className="p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      2 · Email Template &amp; Visual Header
                    </div>
                    <button
                      type="button"
                      onClick={() => setMediaModalOpen(true)}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-red-600 dark:text-red-400 hover:underline"
                    >
                      <ImageIcon className="w-3.5 h-3.5" />
                      {heroImageUrl ? 'Change Header Photo' : 'Insert Header Photo'}
                    </button>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Starting Email Template
                    </label>
                    <select
                      value={selectedTemplateId}
                      onChange={(e) => {
                        const found = publishedTemplates.find((t) => t.id === e.target.value);
                        if (found) applyTemplateToComposer(found);
                      }}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    >
                      {publishedTemplates.map((tpl) => (
                        <option key={tpl.id} value={tpl.id}>
                          {tpl.name} ({tpl.categoryLabel})
                        </option>
                      ))}
                    </select>
                  </div>

                  {heroImageUrl && (
                    <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 dark:border-slate-800 p-2 bg-slate-50/70 dark:bg-slate-900/40">
                      <div className="flex items-center gap-3 min-w-0">
                        <img
                          src={heroImageUrl}
                          alt={heroImageAlt}
                          className="w-20 h-12 rounded-md object-cover shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                            {heroImageAlt || 'Selected email header visual'}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            Responsive 1200px email header
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setHeroImageUrl('')}
                        className="p-1.5 text-slate-400 hover:text-red-600"
                        title="Remove header image"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Section 3: Message Content & Optional Attachment */}
              <div className="p-5 space-y-4">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  {deliveryChannel === 'portal_and_email' ? '3 · Message Content' : '2 · Message Content'}
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Subject / Notification Title
                  </label>
                  <input
                    type="text"
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. New Term Schedule & Robotics Lab Opening"
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Message Body
                  </label>
                  <textarea
                    rows={6}
                    required
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder="Write a clear, concise message for your recipients..."
                    className="w-full px-3 py-2 text-xs leading-relaxed rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Action Button Label
                    </label>
                    <input
                      type="text"
                      value={linkText}
                      onChange={(e) => setLinkText(e.target.value)}
                      placeholder="Open Jaystarbliss Portal"
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Action Destination Page
                    </label>
                    <SiteRouteSelect
                      value={link}
                      onChange={setLink}
                      allowEmpty
                      allowCustom
                      emptyLabel="— No action button link —"
                      className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>

                {/* Safe Attachments (Email only) */}
                {deliveryChannel === 'portal_and_email' && (
                  <div className="space-y-2 pt-1">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                        Attachments <span className="text-slate-400 font-normal">(PDF, CSV, PNG, JPG · max 5 MB)</span>
                      </span>
                      <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:text-red-600 cursor-pointer">
                        <Paperclip className="w-3.5 h-3.5" />
                        Attach File
                        <input
                          type="file"
                          accept=".pdf,.csv,.png,.jpg,.jpeg"
                          className="hidden"
                          onChange={(e) => {
                            handleAddAttachment(e.target.files?.[0] || null);
                            e.target.value = '';
                          }}
                        />
                      </label>
                    </div>
                    {attachments.length > 0 && (
                      <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800">
                        {attachments.map((att, idx) => (
                          <div
                            key={`${att.filename}-${idx}`}
                            className="flex items-center justify-between px-3 py-2 text-xs"
                          >
                            <span className="truncate text-slate-700 dark:text-slate-300">
                              {att.filename}{' '}
                              <span className="text-slate-400">
                                ({Math.max(1, Math.round(att.sizeBytes / 1024))} KB)
                              </span>
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setAttachments((prev) => prev.filter((_, i) => i !== idx))
                              }
                              className="text-slate-400 hover:text-red-600"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                <div className="pt-2 flex items-center justify-end gap-3">
                  <button
                    type="submit"
                    disabled={sending || estimating}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium hover:opacity-90 disabled:opacity-50"
                  >
                    {sending || estimating ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Send className="w-3.5 h-3.5" />
                    )}
                    {estimating
                      ? 'Calculating Audience...'
                      : sending
                      ? 'Dispatching...'
                      : MULTI_RECIPIENT_TYPES.has(recipientType)
                      ? 'Review Audience & Send'
                      : 'Send Notification'}
                  </button>
                </div>
              </div>
            </form>

            {/* Right Live Email Preview */}
            <div className="xl:col-span-6 xl:sticky xl:top-6">
              <EmailPreviewFrame
                subject={title.trim() || 'Jaystarbliss Studios Announcement'}
                compact
                input={{
                  layoutVariant,
                  eyebrow: eyebrow.trim() || 'STUDIO ANNOUNCEMENT',
                  priority,
                  title: title.trim() || 'Your Announcement Title',
                  previewText: previewText.trim() || composePreviewParagraphs[0]?.slice(0, 120),
                  greeting: greeting.replace('{{recipientName}}', 'Adaeze Okonkwo'),
                  messageLines: composePreviewParagraphs,
                  heroImageUrl: heroImageUrl || undefined,
                  heroImageAlt: heroImageAlt || undefined,
                  accentColor,
                  cta: linkText.trim()
                    ? { text: linkText.trim(), url: link.trim() || '/portal' }
                    : undefined,
                  footerNote: footerNote.trim() || undefined,
                }}
              />
            </div>
          </div>

          {/* Collapsible Recent Broadcast History */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden">
            <button
              type="button"
              onClick={() => setShowHistory((v) => !v)}
              className="w-full flex items-center justify-between px-5 py-3.5 text-left hover:bg-slate-50/70 dark:hover:bg-slate-900/40 transition-colors"
            >
              <div>
                <div className="text-xs font-semibold text-slate-900 dark:text-white">
                  Recent Broadcast History ({notifications.length})
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Previously dispatched administrative portal announcements
                </div>
              </div>
              <ChevronRight
                className={`w-4 h-4 text-slate-400 transition-transform ${
                  showHistory ? 'rotate-90' : ''
                }`}
              />
            </button>

            {showHistory && (
              <div className="border-t border-slate-100 dark:divide-slate-800/80 divide-y divide-slate-100 dark:divide-slate-800/80">
                {loadingAudienceData ? (
                  <div className="p-6 text-xs text-slate-500">Loading broadcast history...</div>
                ) : notifications.length === 0 ? (
                  <div className="p-6 text-xs text-slate-500">No broadcasts sent yet.</div>
                ) : (
                  notifications.slice(0, 20).map((item) => {
                    const summary = (item as any).emailDispatchSummary;
                    const createdIso = item.timestamp?.toDate
                      ? item.timestamp.toDate().toISOString()
                      : typeof item.timestamp === 'string'
                      ? item.timestamp
                      : null;
                    return (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-4 px-5 py-3.5 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-medium text-slate-900 dark:text-white truncate">
                            {item.title}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-2 flex-wrap">
                            <span>{(item as any).targetName || item.recipientType || 'Audience'}</span>
                            <span>·</span>
                            <span>{formatDateShort(createdIso)}</span>
                            {summary && (
                              <>
                                <span>·</span>
                                <span>
                                  {summary.emailsAccepted ?? 0} email accepted
                                  {summary.emailsFailed ? `, ${summary.emailsFailed} failed` : ''}
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleDeleteBroadcast(item.id)}
                          className="p-1.5 text-slate-400 hover:text-red-600 transition-colors"
                          title="Delete broadcast history record"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 3: TEMPLATES & AUTOMATED EMAIL DEFAULTS                         */}
      {/* =================================================================== */}
      {activeTab === 'templates' && (
        <EmailTemplateStudio
          templates={templates}
          defaults={templateDefaults}
          eventSlots={eventSlots}
          loading={templatesLoading}
          onRefresh={fetchTemplates}
          onCallAction={(action, payload) => callDispatchApi({ action, ...(payload || {}) })}
          onUseInCompose={handleUseTemplateFromStudio}
          onNotify={(type, msg) => (type === 'success' ? toast.success(msg) : toast.error(msg))}
        />
      )}

      {/* =================================================================== */}
      {/* TAB 4: EMAIL DELIVERY CENTRE                                        */}
      {/* =================================================================== */}
      {activeTab === 'deliveries' && (
        <div className="space-y-5">
          {/* Compact Inline Summary + Filters */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex items-center gap-2 flex-wrap">
              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={deliverySearch}
                  onChange={(e) => setDeliverySearch(e.target.value)}
                  placeholder="Search email, subject, ID..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                />
              </div>

              <select
                value={deliveryStatusFilter}
                onChange={(e) => setDeliveryStatusFilter(e.target.value)}
                className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200"
              >
                <option value="ALL">All Statuses ({deliverySummary.total})</option>
                <option value="DELIVERED">Delivered ({deliverySummary.delivered})</option>
                <option value="ACCEPTED_OR_SENT">
                  Accepted / Sent ({deliverySummary.accepted + deliverySummary.sent})
                </option>
                <option value="FAILED">Failed ({deliverySummary.failed})</option>
                <option value="DEFERRED_QUOTA">Deferred (Quota)</option>
                <option value="RATE_LIMITED">Rate Limited</option>
                <option value="BOUNCED">Bounced ({deliverySummary.bounced})</option>
                <option value="COMPLAINED">Complained ({deliverySummary.complained})</option>
                <option value="SUPPRESSED">Suppressed ({deliverySummary.suppressed})</option>
                <option value="SKIPPED_NO_EMAIL">No Email ({deliverySummary.skippedNoEmail})</option>
              </select>

              <select
                value={deliveryCategoryFilter}
                onChange={(e) => setDeliveryCategoryFilter(e.target.value)}
                className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200"
              >
                <option value="ALL">All Categories</option>
                <option value="admission">Admissions &amp; Onboarding</option>
                <option value="billing">Billing &amp; Payments</option>
                <option value="academic">Academic &amp; Reports</option>
                <option value="general">Announcements &amp; Test</option>
                <option value="security">Security</option>
              </select>

              <select
                value={deliveryRoleFilter}
                onChange={(e) => setDeliveryRoleFilter(e.target.value)}
                className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200"
              >
                <option value="ALL">All Roles</option>
                <option value="parent">Parent</option>
                <option value="student">Student</option>
                <option value="school">School</option>
                <option value="staff">Staff / Tutor</option>
                <option value="admin">Admin</option>
              </select>
            </div>

            <button
              type="button"
              onClick={() => void fetchEmailDeliveries()}
              disabled={deliveriesLoading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-900 self-start"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${deliveriesLoading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>

          {/* Clean Dense Delivery Table */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <th className="px-4 py-3">Recipient</th>
                    <th className="px-4 py-3">Subject &amp; Template</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Attempts</th>
                    <th className="px-4 py-3">Time</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                  {deliveriesLoading ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-12 text-center text-slate-500">
                        <span className="inline-flex items-center gap-2">
                          <Loader2 className="w-4 h-4 animate-spin" />
                          Loading delivery records...
                        </span>
                      </td>
                    </tr>
                  ) : deliveries.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-12 text-center text-slate-500">
                        No email delivery records match your filters.
                      </td>
                    </tr>
                  ) : (
                    deliveries.map((rec) => {
                      const st = STATUS_STYLE[rec.status] || {
                        label: rec.status,
                        dot: 'bg-slate-400',
                        text: 'text-slate-600',
                      };
                      return (
                        <tr
                          key={rec.deliveryId}
                          onClick={() => setSelectedDelivery(rec)}
                          className="hover:bg-slate-50/70 dark:hover:bg-slate-900/40 cursor-pointer transition-colors"
                        >
                          <td className="px-4 py-3">
                            <div className="font-medium text-slate-900 dark:text-white">
                              {rec.recipientEmail || 'Missing email'}
                            </div>
                            <div className="text-[11px] text-slate-500 capitalize">
                              {rec.recipientRole || 'user'} · {rec.category.replace(/_/g, ' ')}
                            </div>
                          </td>
                          <td className="px-4 py-3 max-w-xs">
                            <div className="text-slate-800 dark:text-slate-200 truncate font-medium">
                              {rec.subject}
                            </div>
                            <div className="text-[11px] text-slate-500 truncate flex items-center gap-2">
                              <span>{rec.templateName || rec.templateKey || 'Transactional'}</span>
                              {rec.attachmentCount > 0 && (
                                <span className="inline-flex items-center gap-0.5 text-slate-600 dark:text-slate-400">
                                  <Paperclip className="w-3 h-3" />
                                  {rec.attachmentCount}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <span className={`inline-flex items-center gap-1.5 font-medium ${st.text}`}>
                              <span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />
                              {st.label}
                            </span>
                            {rec.openCount > 0 && (
                              <div className="text-[10px] text-slate-400 mt-0.5">
                                {rec.openCount} open{rec.openCount === 1 ? '' : 's'}
                                {rec.clickCount > 0 ? ` · ${rec.clickCount} click` : ''}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 tabular-nums text-slate-600 dark:text-slate-400">
                            {rec.attemptCount}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap text-slate-500 tabular-nums">
                            {formatDateShort(rec.lastAttemptAt || rec.createdAt)}
                          </td>
                          <td
                            className="px-4 py-3 text-right whitespace-nowrap"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {rec.canRetry ? (
                              <button
                                type="button"
                                disabled={retryingId === rec.deliveryId}
                                onClick={() => void handleRetryDelivery(rec.deliveryId)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                              >
                                <RotateCcw
                                  className={`w-3 h-3 ${
                                    retryingId === rec.deliveryId ? 'animate-spin' : ''
                                  }`}
                                />
                                Retry
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setSelectedDelivery(rec)}
                                className="text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-white"
                              >
                                Inspect
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 2: RESEND QUOTA & EMAIL OPERATIONS                              */}
      {/* =================================================================== */}
      {activeTab === 'quota' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Resend Quota &amp; Priority Protection ({quotaOverview?.currentMonthKey || 'Current Month'})
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Protect password resets (P0) and payment/academic emails (P1) while throttling optional broadcasts near quota limits.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setDeliveryStatusFilter('DEFERRED_QUOTA');
                  setActiveTab('deliveries');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-900"
              >
                <Clock className="w-3.5 h-3.5 text-amber-600" />
                Review Deferred Queue
              </button>
              <button
                type="button"
                onClick={() => void fetchQuotaOverview()}
                disabled={quotaLoading}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-900"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${quotaLoading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>
          </div>

          {/* Honest Unverified Provider Plan Notice */}
          {quotaOverview && !quotaOverview.providerPlanVerified && (
            <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 p-4 flex items-start gap-3">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="text-xs text-amber-900 dark:text-amber-200 space-y-1">
                <p className="font-semibold">Unverified Resend Plan Allowance</p>
                <p className="text-amber-800/90 dark:text-amber-300/90">
                  Live Resend subscription limits are not assumed automatically. Enter the exact monthly and daily sending allowances from your Resend dashboard below and tick &ldquo;Confirmed in Resend Dashboard&rdquo; to activate threshold alerts and automatic deferral.
                </p>
              </div>
            </div>
          )}

          {/* Kill-Switch Active Banner */}
          {quotaOverview?.config?.suspendOptionalEmails && (
            <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30 p-4 flex items-start gap-3">
              <PauseCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
              <div className="text-xs text-red-900 dark:text-red-200">
                <span className="font-semibold">Optional Email Kill-Switch Active:</span> P3 and P4 optional emails and broadcasts are currently deferred (<span className="font-mono">DEFERRED_QUOTA</span>). P0 security and P1 payment/academic emails continue uninterrupted.
              </div>
            </div>
          )}

          {/* KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Sent This Month (UTC)</div>
              <div className="mt-1.5 flex items-baseline justify-between">
                <span className="text-2xl font-semibold text-slate-900 dark:text-white tabular-nums">
                  {quotaOverview?.monthlyUsed ?? 0}
                </span>
                <span className="text-xs text-slate-500 tabular-nums">
                  {quotaOverview?.config?.monthlyLimit
                    ? `/ ${quotaOverview.config.monthlyLimit.toLocaleString()}`
                    : 'No limit set'}
                </span>
              </div>
              {quotaOverview?.usagePercent !== null && quotaOverview?.usagePercent !== undefined && (
                <div className="mt-3">
                  <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${
                        quotaOverview.usagePercent >= 95
                          ? 'bg-red-600'
                          : quotaOverview.usagePercent >= 80
                          ? 'bg-amber-500'
                          : 'bg-emerald-500'
                      }`}
                      style={{ width: `${Math.min(100, quotaOverview.usagePercent)}%` }}
                    />
                  </div>
                  <div className="mt-1 flex justify-between text-[11px] text-slate-500 tabular-nums">
                    <span>{quotaOverview.usagePercent}% used</span>
                    <span>{quotaOverview.remainingAllowance?.toLocaleString() ?? 0} left</span>
                  </div>
                </div>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Sent Today (UTC)</div>
              <div className="mt-1.5 flex items-baseline justify-between">
                <span className="text-2xl font-semibold text-slate-900 dark:text-white tabular-nums">
                  {quotaOverview?.dailyUsed ?? 0}
                </span>
                <span className="text-xs text-slate-500 tabular-nums">
                  {quotaOverview?.config?.dailyLimit
                    ? `/ ${quotaOverview.config.dailyLimit.toLocaleString()}`
                    : 'No daily cap'}
                </span>
              </div>
              <div className="mt-2 text-[11px] text-slate-500">
                Date: {quotaOverview?.todayKey || '—'}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Next 7-Day Billing Forecast</div>
              <div className="mt-1.5 text-2xl font-semibold text-slate-900 dark:text-white tabular-nums">
                {quotaOverview?.upcoming7DayRemindersEstimate ?? 0}
              </div>
              <div className="mt-2 text-[11px] text-slate-500">
                Estimated scheduled billing due/grace emails
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Protected / Skipped This Month</div>
              <div className="mt-1.5 text-2xl font-semibold text-slate-900 dark:text-white tabular-nums">
                {(quotaOverview?.currentMonthUsage?.totalDeferredQuota ?? 0) +
                  (quotaOverview?.currentMonthUsage?.totalSuppressed ?? 0) +
                  (quotaOverview?.currentMonthUsage?.totalSkippedNoEmail ?? 0)}
              </div>
              <div className="mt-2 text-[11px] text-slate-500 tabular-nums">
                {quotaOverview?.currentMonthUsage?.totalDeferredQuota ?? 0} deferred ·{' '}
                {quotaOverview?.currentMonthUsage?.totalSuppressed ?? 0} suppressed ·{' '}
                {quotaOverview?.currentMonthUsage?.totalSkippedNoEmail ?? 0} skipped
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Left: Quota Policy Configuration Form */}
            <form
              onSubmit={handleSaveQuotaConfig}
              className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-5 space-y-5"
            >
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Quota Allowance &amp; Throttling Policy
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Stored securely in server-only <span className="font-mono">emailQuotaConfig/global</span>.
                  </p>
                </div>
                {quotaOverview?.config?.updatedAt && (
                  <span className="text-[11px] text-slate-400 tabular-nums">
                    Saved {formatDateShort(quotaOverview.config.updatedAt)}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Monthly Resend Allowance
                  </label>
                  <input
                    type="number"
                    min={1}
                    placeholder="e.g. 3000 or 50000"
                    value={quotaMonthlyInput}
                    onChange={(e) => setQuotaMonthlyInput(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Daily Sending Cap (Optional)
                  </label>
                  <input
                    type="number"
                    min={1}
                    placeholder="e.g. 100 (Free plan daily cap)"
                    value={quotaDailyInput}
                    onChange={(e) => setQuotaDailyInput(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Resend Plan Label
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Resend Free / Resend Pro"
                    value={quotaPlanName}
                    onChange={(e) => setQuotaPlanName(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                  />
                </div>
                <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300 pt-4 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={quotaPlanVerified}
                    onChange={(e) => setQuotaPlanVerified(e.target.checked)}
                    className="rounded border-slate-300 text-slate-900 focus:ring-slate-900"
                  />
                  <span>Confirmed against live Resend dashboard</span>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Auto-Defer P4 (%)
                  </label>
                  <input
                    type="number"
                    min={10}
                    max={100}
                    value={quotaDeferP4}
                    onChange={(e) => setQuotaDeferP4(Number(e.target.value))}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white tabular-nums"
                  />
                  <span className="text-[10px] text-slate-400">Broadcasts &amp; Marketing</span>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Auto-Defer P3 (%)
                  </label>
                  <input
                    type="number"
                    min={10}
                    max={100}
                    value={quotaDeferP3}
                    onChange={(e) => setQuotaDeferP3(Number(e.target.value))}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white tabular-nums"
                  />
                  <span className="text-[10px] text-slate-400">Optional Notices</span>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Auto-Defer P2 (%)
                  </label>
                  <input
                    type="number"
                    min={10}
                    max={100}
                    value={quotaDeferP2}
                    onChange={(e) => setQuotaDeferP2(Number(e.target.value))}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white tabular-nums"
                  />
                  <span className="text-[10px] text-slate-400">Operational Alerts</span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Warning Thresholds (%)
                  </label>
                  <input
                    type="text"
                    value={quotaWarnInput}
                    onChange={(e) => setQuotaWarnInput(e.target.value)}
                    placeholder="70, 85, 95"
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Admin Alert Emails (Comma-Separated)
                  </label>
                  <input
                    type="text"
                    value={quotaAlertEmailsInput}
                    onChange={(e) => setQuotaAlertEmailsInput(e.target.value)}
                    placeholder="admin@jaystarbliss-studios.name.ng"
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              {/* Manual Emergency Kill-Switch */}
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3.5 flex items-center justify-between gap-4">
                <div>
                  <div className="text-xs font-semibold text-slate-900 dark:text-white">
                    Suspend Optional Emails (P3 &amp; P4 Kill-Switch)
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Immediately pause bulk broadcasts and non-critical notices while keeping P0 password resets and P1 payments/reports active.
                  </div>
                </div>
                <label className="relative inline-flex items-center cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={quotaSuspendOptional}
                    onChange={(e) => setQuotaSuspendOptional(e.target.checked)}
                    className="sr-only peer"
                  />
                  <div className="w-10 h-5 bg-slate-300 dark:bg-slate-700 peer-checked:bg-red-600 rounded-full after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:after:translate-x-5" />
                </label>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={quotaSaving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium hover:opacity-90 disabled:opacity-50"
                >
                  {quotaSaving ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  Save Quota Policy
                </button>
              </div>
            </form>

            {/* Right: Priority Breakdown & Top Triggers */}
            <div className="lg:col-span-5 space-y-5">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-5 space-y-3">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Monthly Volume by Priority Tier
                </h3>
                <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {[
                    { code: 'P0', label: 'Critical Security (Password Reset / Auth)', protected: true },
                    { code: 'P1', label: 'Essential Billing, Restrictions & Reports', protected: true },
                    { code: 'P2', label: 'Operational Alerts & Welcome Emails', protected: false },
                    { code: 'P3', label: 'Optional Admin & Informational', protected: false },
                    { code: 'P4', label: 'Broadcasts & Marketing', protected: false },
                  ].map((tier) => (
                    <div key={tier.code} className="py-2.5 flex items-center justify-between gap-2">
                      <div>
                        <span className="font-mono font-semibold text-slate-900 dark:text-white mr-2">
                          {tier.code}
                        </span>
                        <span className="text-slate-600 dark:text-slate-300">{tier.label}</span>
                      </div>
                      <span className="font-semibold text-slate-900 dark:text-white tabular-nums">
                        {quotaOverview?.currentMonthUsage?.byPriority?.[tier.code] ?? 0}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-5 space-y-3">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Top Sending Triggers ({quotaOverview?.currentMonthKey || 'Month'})
                </h3>
                {quotaOverview?.topTriggers && quotaOverview.topTriggers.length > 0 ? (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                    {quotaOverview.topTriggers.map((t) => (
                      <div key={t.trigger} className="py-2 flex items-center justify-between gap-2">
                        <span className="font-mono text-slate-700 dark:text-slate-300 truncate">
                          {t.trigger}
                        </span>
                        <span className="font-semibold text-slate-900 dark:text-white tabular-nums">
                          {t.count}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">
                    No outbound email volume recorded yet for this month.
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* AUDIENCE CONFIRMATION MODAL                                         */}
      {/* =================================================================== */}
      {pendingEstimate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-6 space-y-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  Confirm Broadcast Audience
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {pendingEstimate.audienceLabel}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPendingEstimate(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 text-xs">
              <div className="flex justify-between px-4 py-2.5">
                <span className="text-slate-500">Matched portal recipients</span>
                <span className="font-semibold text-slate-900 dark:text-white tabular-nums">
                  {pendingEstimate.totalRecipients}
                </span>
              </div>
              <div className="flex justify-between px-4 py-2.5">
                <span className="text-slate-500">Deliverable email addresses</span>
                <span className="font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                  {pendingEstimate.deliverableEmailCount}
                </span>
              </div>
              <div className="flex justify-between px-4 py-2.5">
                <span className="text-slate-500">Skipped (no valid email)</span>
                <span className="text-slate-600 dark:text-slate-300 tabular-nums">
                  {pendingEstimate.skippedNoEmailCount}
                </span>
              </div>
              {pendingEstimate.optedOutOptionalCount > 0 && (
                <div className="flex justify-between px-4 py-2.5">
                  <span className="text-slate-500">Opted out of optional email</span>
                  <span className="text-slate-600 dark:text-slate-300 tabular-nums">
                    {pendingEstimate.optedOutOptionalCount}
                  </span>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingEstimate(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void executeDispatch()}
                disabled={sending}
                className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium hover:opacity-90"
              >
                Confirm &amp; Dispatch
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* DELIVERY DETAIL INSPECTION MODAL                                    */}
      {/* =================================================================== */}
      {selectedDelivery && (
        <div className="fixed inset-0 z-50 flex items-center justify-end bg-slate-950/50">
          <div className="w-full max-w-lg h-full bg-white dark:bg-slate-950 border-l border-slate-200 dark:border-slate-800 flex flex-col shadow-2xl">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Delivery Record Details
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">{selectedDelivery.recipientEmail}</p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedDelivery(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-5 text-xs">
              <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800">
                {[
                  ['Status', STATUS_STYLE[selectedDelivery.status]?.label || selectedDelivery.status],
                  ['Subject', selectedDelivery.subject],
                  ['Template', selectedDelivery.templateName || selectedDelivery.templateKey || '—'],
                  ['Category', selectedDelivery.category],
                  ['Recipient Role', selectedDelivery.recipientRole || '—'],
                  ['Resend Message ID', selectedDelivery.resendMessageId || '—'],
                  ['Attempts', String(selectedDelivery.attemptCount)],
                  ['Accepted At', formatDateShort(selectedDelivery.acceptedAt)],
                  ['Delivered At', formatDateShort(selectedDelivery.deliveredAt)],
                  [
                    'Engagement',
                    selectedDelivery.openCount || selectedDelivery.clickCount
                      ? `${selectedDelivery.openCount} opens · ${selectedDelivery.clickCount} clicks`
                      : 'No open/click events recorded',
                  ],
                  [
                    'Attachments',
                    selectedDelivery.attachmentNames?.length
                      ? selectedDelivery.attachmentNames.join(', ')
                      : 'None',
                  ],
                ].map(([label, value]) => (
                  <div key={label} className="flex justify-between gap-4 px-4 py-2.5">
                    <span className="text-slate-500 shrink-0">{label}</span>
                    <span className="text-slate-900 dark:text-slate-100 font-medium text-right break-all">
                      {value}
                    </span>
                  </div>
                ))}
              </div>

              {selectedDelivery.lastError && (
                <div className="rounded-xl border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/30 p-4 space-y-1">
                  <div className="font-semibold text-red-700 dark:text-red-300 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    Error / Diagnostic Detail
                  </div>
                  <p className="text-red-700 dark:text-red-300 break-words">
                    {selectedDelivery.lastError}
                  </p>
                </div>
              )}

              {selectedDelivery.retryBlockedReason && !selectedDelivery.canRetry && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 p-4 text-slate-600 dark:text-slate-400">
                  <div className="font-medium text-slate-800 dark:text-slate-200 mb-1 flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5" />
                    Retry Guard
                  </div>
                  {selectedDelivery.retryBlockedReason}
                </div>
              )}
            </div>

            <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
              {selectedDelivery.canRetry && (
                <button
                  type="button"
                  disabled={retryingId === selectedDelivery.deliveryId}
                  onClick={() => void handleRetryDelivery(selectedDelivery.deliveryId)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Retry Delivery
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedDelivery(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* TEST EMAIL MODAL                                                    */}
      {/* =================================================================== */}
      {testModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={handleSendTestEmail}
            className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  Send Verification Test Email
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Sends via Resend to your verified admin address or configured allowlist.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTestModalOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Recipient Email
              </label>
              <input
                type="email"
                required
                value={testEmailTarget}
                onChange={(e) => setTestEmailTarget(e.target.value)}
                placeholder="admin@jaystarblissstudios.com"
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Template to Preview (Optional)
              </label>
              <select
                value={testTemplateId}
                onChange={(e) => setTestTemplateId(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              >
                <option value="">System Verification Template</option>
                {templates.map((tpl) => (
                  <option key={tpl.id} value={tpl.id}>
                    {tpl.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setTestModalOpen(false)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={sendingTestEmail}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium hover:opacity-90 disabled:opacity-50"
              >
                {sendingTestEmail ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ExternalLink className="w-3.5 h-3.5" />
                )}
                {sendingTestEmail ? 'Sending...' : 'Send Test'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* PowerPoint-style Email Media Picker Modal */}
      <EmailMediaPickerModal
        isOpen={mediaModalOpen}
        onClose={() => setMediaModalOpen(false)}
        currentUrl={heroImageUrl}
        currentAlt={heroImageAlt}
        onSelect={(img) => {
          setHeroImageUrl(img.url);
          setHeroImageAlt(img.alt);
        }}
        onRemove={() => {
          setHeroImageUrl('');
          setHeroImageAlt('');
        }}
      />
    </div>
  );
};

export default AdminNotifications;
