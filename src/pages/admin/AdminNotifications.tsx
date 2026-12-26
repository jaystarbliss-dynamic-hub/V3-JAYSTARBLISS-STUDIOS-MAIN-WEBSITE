import React, { useState, useEffect, useCallback } from 'react';
import {
  collection, getDocs, deleteDoc, doc,
  limit, query, where, orderBy
} from 'firebase/firestore';
import { db, auth } from '../../lib/firebase';
import { useToast } from '../../contexts/ToastContext';
import {
  Bell, Send, Trash2, Clock, Mail,
  CheckCheck, ShieldAlert, ExternalLink, RefreshCw,
  RotateCcw, CheckCircle2, AlertTriangle, XCircle,
  Search, ShieldCheck, X
} from 'lucide-react';
import type { AppNotification, NotificationPriority, NotificationCategory } from '../../types/notifications';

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
  lastError: string | null;
  notificationId: string | null;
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

const MULTI_RECIPIENT_TYPES = new Set([
  'all',
  'all_students',
  'all_parents',
  'all_staff',
  'all_schools',
  'school',
  'school_students',
]);

const STATUS_BADGE_MAP: Record<string, { label: string; className: string }> = {
  DELIVERED: {
    label: 'Delivered',
    className: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800',
  },
  SENT: {
    label: 'Sent (Provider)',
    className: 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800',
  },
  ACCEPTED: {
    label: 'Accepted by Resend',
    className: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800',
  },
  DELAYED: {
    label: 'Delayed',
    className: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800',
  },
  QUEUED: {
    label: 'Queued',
    className: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-zinc-900 dark:text-zinc-300 dark:border-zinc-700',
  },
  PROCESSING: {
    label: 'Processing',
    className: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-zinc-900 dark:text-zinc-300 dark:border-zinc-700',
  },
  FAILED: {
    label: 'Failed',
    className: 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-800',
  },
  BOUNCED: {
    label: 'Bounced',
    className: 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800',
  },
  COMPLAINED: {
    label: 'Complained',
    className: 'bg-fuchsia-50 text-fuchsia-800 border-fuchsia-200 dark:bg-fuchsia-950/40 dark:text-fuchsia-300 dark:border-fuchsia-800',
  },
  SUPPRESSED: {
    label: 'Suppressed',
    className: 'bg-orange-50 text-orange-800 border-orange-200 dark:bg-orange-950/40 dark:text-orange-300 dark:border-orange-800',
  },
  SKIPPED_NO_EMAIL: {
    label: 'No Email',
    className: 'bg-zinc-100 text-zinc-600 border-zinc-200 dark:bg-zinc-900 dark:text-zinc-400 dark:border-zinc-700',
  },
};

const AdminNotifications: React.FC = () => {
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState<'composer' | 'deliveries'>('composer');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);

  // Composer Form State
  const [recipientType, setRecipientType] = useState<string>('all');
  const [selectedSchoolId, setSelectedSchoolId] = useState<string>('');
  const [specificId, setSpecificId] = useState<string>('');
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [priority, setPriority] = useState<NotificationPriority>('normal');
  const [category, setCategory] = useState<NotificationCategory>('broadcast');
  const [deliveryChannel, setDeliveryChannel] = useState<'portal_and_email' | 'portal_only'>('portal_and_email');
  const [link, setLink] = useState('');
  const [linkText, setLinkText] = useState('');

  // Broadcast Confirmation Modal & Dispatch Result State
  const [estimating, setEstimating] = useState(false);
  const [pendingEstimate, setPendingEstimate] = useState<AudienceEstimate | null>(null);
  const [lastDispatchSummary, setLastDispatchSummary] = useState<DispatchSummary | null>(null);

  // Dropdown lists
  const [staffList, setStaffList] = useState<any[]>([]);
  const [studentList, setStudentList] = useState<any[]>([]);
  const [parentList, setParentList] = useState<any[]>([]);
  const [schoolList, setSchoolList] = useState<any[]>([]);

  // Sent notifications list
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [historyFilter, setHistoryFilter] = useState<string>('all');

  // Email Delivery Centre State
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
  const [deliverySearch, setDeliverySearch] = useState<string>('');
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [testEmailTarget, setTestEmailTarget] = useState<string>('');
  const [sendingTestEmail, setSendingTestEmail] = useState(false);

  const callDispatchApi = useCallback(async (payload: Record<string, unknown>) => {
    const user = auth.currentUser;
    if (!user) throw new Error('Administrator session expired. Please sign in again.');
    const token = await user.getIdToken();
    const res = await fetch('/.netlify/functions/admin-notifications-dispatch', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error || `Request failed (${res.status})`);
    }
    return data;
  }, []);

  const fetchNotificationData = useCallback(async () => {
    setLoading(true);
    try {
      const staffSnap = await getDocs(
        query(collection(db, 'users'), where('role', 'in', ['staff', 'tutor', 'STAFF', 'TUTOR', 'instructor', 'INSTRUCTOR']), limit(200))
      ).catch(() => ({ docs: [] }));
      setStaffList(staffSnap.docs.map(d => ({ id: d.id, ...d.data() })));

      const [studSnap, indivSnap] = await Promise.all([
        getDocs(query(collection(db, 'students'), limit(400))).catch(() => ({ docs: [] })),
        getDocs(query(collection(db, 'individualStudents'), limit(400))).catch(() => ({ docs: [] }))
      ]);
      const combinedStudents = new Map<string, any>();
      studSnap.docs.forEach(d => combinedStudents.set(d.id, { id: d.id, ...d.data() }));
      indivSnap.docs.forEach(d => combinedStudents.set(d.id, { id: d.id, ...d.data() }));
      setStudentList(Array.from(combinedStudents.values()));

      const [parentSnap, parentUsersSnap] = await Promise.all([
        getDocs(query(collection(db, 'parents'), limit(300))).catch(() => ({ docs: [] })),
        getDocs(query(collection(db, 'users'), where('role', 'in', ['parent', 'PARENT']), limit(300))).catch(() => ({ docs: [] }))
      ]);
      const combinedParents = new Map<string, any>();
      parentSnap.docs.forEach(d => combinedParents.set(d.id, { id: d.id, ...d.data() }));
      parentUsersSnap.docs.forEach(d => combinedParents.set(d.id, { id: d.id, ...d.data() }));
      setParentList(Array.from(combinedParents.values()));

      const schoolSnap = await getDocs(query(collection(db, 'schools'), limit(200))).catch(() => ({ docs: [] }));
      setSchoolList(schoolSnap.docs.map(d => ({ id: d.id, ...d.data() })));

      const notifSnap = await getDocs(query(collection(db, 'notifications'), orderBy('timestamp', 'desc'), limit(150)))
        .catch(() => getDocs(query(collection(db, 'notifications'), limit(150))));
      const list = notifSnap.docs
        .map(d => ({ id: d.id, ...d.data() } as AppNotification))
        .filter(n => {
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
        const timeA = (a.timestamp?.toMillis ? a.timestamp.toMillis() : new Date(a.timestamp || 0).getTime()) || 0;
        const timeB = (b.timestamp?.toMillis ? b.timestamp.toMillis() : new Date(b.timestamp || 0).getTime()) || 0;
        return timeB - timeA;
      });
      setNotifications(list);
    } catch (err: any) {
      console.error(err);
      toast.error('Failed to load notification system records.');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  const fetchEmailDeliveries = useCallback(async () => {
    setDeliveriesLoading(true);
    try {
      const data = await callDispatchApi({
        action: 'list_email_deliveries',
        statusFilter: deliveryStatusFilter,
        categoryFilter: deliveryCategoryFilter,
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
  }, [callDispatchApi, deliveryCategoryFilter, deliverySearch, deliveryStatusFilter, toast]);

  useEffect(() => {
    fetchNotificationData();
    if (auth.currentUser?.email) {
      setTestEmailTarget(auth.currentUser.email);
    }
  }, [fetchNotificationData]);

  useEffect(() => {
    if (activeTab === 'deliveries') {
      fetchEmailDeliveries();
    }
  }, [activeTab, fetchEmailDeliveries]);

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
        schoolId: recipientType === 'school' || recipientType === 'school_students' ? selectedSchoolId : '',
        title: title.trim(),
        message: message.trim(),
        priority,
        category,
        type: category,
        deliveryChannel,
        link: link.trim(),
        linkText: linkText.trim(),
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

      if (summary.deliveryChannel === 'portal_only') {
        toast.success(`Portal notice posted to ${summary.audienceLabel} (Portal Only — no emails sent).`);
      } else if (summary.emailsFailed > 0 || summary.emailsSuppressed > 0) {
        toast.info(
          `Portal notice posted. Emails accepted by Resend: ${summary.emailsAccepted}; Failed: ${summary.emailsFailed}; Suppressed: ${summary.emailsSuppressed}.`
        );
      } else if (summary.emailsAccepted > 0) {
        toast.success(
          `Portal notice posted and ${summary.emailsAccepted} email${summary.emailsAccepted === 1 ? '' : 's'} accepted by Resend.`
        );
      } else {
        toast.info(
          `Portal notice posted. No deliverable emails were sent (${summary.emailsSkippedNoEmail} missing email, ${summary.emailsSkippedOptOut} opted out).`
        );
      }

      setTitle('');
      setMessage('');
      setLink('');
      setLinkText('');
      setPriority('normal');
      setCategory('broadcast');
      setRecipientType('all');
      setSelectedSchoolId('');
      setSpecificId('');
      fetchNotificationData();
    } catch (err: any) {
      toast.error('Error dispatching notification: ' + (err?.message || 'Unknown error'));
    } finally {
      setSending(false);
    }
  };

  const handleBroadcastSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !message.trim()) {
      toast.error('Please enter a notification headline and message body.');
      return;
    }

    if ((recipientType === 'specific_staff' || recipientType === 'specific_student' || recipientType === 'specific_parent') && !specificId) {
      toast.error('Please select the specific targeted user.');
      return;
    }

    if ((recipientType === 'school' || recipientType === 'school_students') && !selectedSchoolId) {
      toast.error('Please select the partner school.');
      return;
    }

    // Require explicit audience preview confirmation for multi-recipient audiences
    if (MULTI_RECIPIENT_TYPES.has(recipientType)) {
      setEstimating(true);
      try {
        const estimate = await callDispatchApi({
          action: 'estimate_audience',
          recipientType,
          targetId: selectedSchoolId || specificId,
          schoolId: selectedSchoolId,
          category,
          deliveryChannel,
        });
        setPendingEstimate({
          audienceLabel: estimate.audienceLabel,
          totalRecipients: Number(estimate.totalRecipients || 0),
          deliverableEmailCount: Number(estimate.deliverableEmailCount || 0),
          skippedNoEmailCount: Number(estimate.skippedNoEmailCount || 0),
          optedOutOptionalCount: Number(estimate.optedOutOptionalCount || 0),
          deliveryChannel: estimate.deliveryChannel,
          category: estimate.category,
        });
      } catch (err: any) {
        toast.error(err?.message || 'Could not calculate audience size before broadcast.');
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
      const data = await callDispatchApi({
        action: 'retry_email_delivery',
        deliveryId,
      });
      if (data.accepted) {
        toast.success(`Retry accepted by Resend (ID: ${data.resendMessageId || deliveryId}).`);
      } else {
        toast.error(data.error || 'Retry attempt was not accepted.');
      }
      await fetchEmailDeliveries();
    } catch (err: any) {
      toast.error(err?.message || 'Retry failed.');
      await fetchEmailDeliveries();
    } finally {
      setRetryingId(null);
    }
  };

  const handleSendTestEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = testEmailTarget.trim();
    if (!target) {
      toast.error('Enter an approved administrator email address.');
      return;
    }
    setSendingTestEmail(true);
    try {
      const data = await callDispatchApi({
        action: 'send_test_email',
        to: target,
      });
      toast.success(data.message || `Test email accepted by Resend for ${target}.`);
      await fetchEmailDeliveries();
    } catch (err: any) {
      toast.error(err?.message || 'Test email failed.');
    } finally {
      setSendingTestEmail(false);
    }
  };

  const handleDeleteNotification = async (id: string) => {
    if (!window.confirm('Delete this broadcast from history?')) return;
    try {
      await deleteDoc(doc(db, 'notifications', id));
      toast.success('Notification removed.');
      fetchNotificationData();
    } catch (err: any) {
      toast.error('Failed to delete notification: ' + err.message);
    }
  };

  const getRecipientLabel = (n: AppNotification) => {
    const id = n.recipientId || n.recipientType;
    const targetRole = String(n.targetRole || '').trim().toLowerCase();
    if (id === 'super_admins' || n.recipientType === 'super_admins' || targetRole === 'super_admin' || targetRole === 'superadmin') {
      return 'Super Admin Only';
    }
    if (id === 'all_admins' || n.recipientType === 'all_admins' || targetRole === 'admin') {
      return 'Platform Admins Only';
    }
    if (id === 'all' || n.recipientType === 'all') return 'Everyone (Universal)';
    if (id === 'all_staff' || n.recipientType === 'all_staff') return 'All Faculty & Staff';
    if (id === 'all_students' || n.recipientType === 'all_students') return 'All Students';
    if (id === 'all_parents' || n.recipientType === 'all_parents') return 'All Parents';
    if (id === 'all_schools' || n.recipientType === 'all_schools') return 'All Partner Schools';

    if (n.recipientType === 'school_students' || String(id).startsWith('school_students_')) {
      return `Students of ${n.schoolName || 'School'}`;
    }
    if (n.recipientType === 'school' || schoolList.some(s => s.id === id)) {
      const sch = schoolList.find(s => s.id === id);
      return `School: ${n.schoolName || sch?.name || id}`;
    }

    if (n.targetName) return n.targetName;

    const staffObj = staffList.find(s => s.id === id || s.uid === id);
    if (staffObj) return `Staff: ${staffObj.name || staffObj.email}`;

    const studObj = studentList.find(s => s.id === id || s.uid === id);
    if (studObj) return `Student: ${studObj.fullName || studObj.username}`;

    const parObj = parentList.find(s => s.id === id || s.uid === id);
    if (parObj) return `Parent: ${parObj.fullName || parObj.email}`;

    return `Target: ${id}`;
  };

  const filteredHistory = notifications.filter(n => {
    const targetRole = String(n.targetRole || '').trim().toLowerCase();
    const isAdminOnly =
      n.recipientType === 'all_admins' ||
      n.recipientId === 'all_admins' ||
      n.recipientType === 'super_admins' ||
      n.recipientId === 'super_admins' ||
      targetRole === 'admin' ||
      targetRole === 'super_admin' ||
      targetRole === 'superadmin';
    if (historyFilter === 'all') return true;
    if (historyFilter === 'urgent') return n.priority === 'urgent' || n.priority === 'high';
    if (historyFilter === 'broadcast') return !isAdminOnly && (n.recipientType === 'all' || n.recipientId === 'all');
    if (historyFilter === 'schools') return n.recipientType === 'school' || n.recipientType === 'school_students' || n.recipientType === 'all_schools';
    if (historyFilter === 'students') return n.recipientType === 'all_students' || n.recipientType === 'specific_student';
    if (historyFilter === 'parents') return n.recipientType === 'all_parents' || n.recipientType === 'specific_parent';
    return true;
  });

  const formatTimestamp = (iso: string | null | undefined) => {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime()) || d.getTime() === 0) return '—';
    return d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  };

  return (
    <div className="space-y-6">
      {/* Top Integrated Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 dark:border-zinc-800 pb-4">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('composer')}
            className={`px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2 transition-all cursor-pointer ${
              activeTab === 'composer'
                ? 'bg-[#B91C1C] text-white shadow-xs'
                : 'bg-slate-100 dark:bg-[#18181B] text-slate-700 dark:text-zinc-300 hover:bg-slate-200 dark:hover:bg-zinc-800'
            }`}
          >
            <Bell size={14} />
            <span>Broadcasts &amp; Notices</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('deliveries')}
            className={`px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2 transition-all cursor-pointer ${
              activeTab === 'deliveries'
                ? 'bg-[#14284B] text-white shadow-xs'
                : 'bg-slate-100 dark:bg-[#18181B] text-slate-700 dark:text-zinc-300 hover:bg-slate-200 dark:hover:bg-zinc-800'
            }`}
          >
            <Mail size={14} />
            <span>Email Delivery Centre</span>
            {deliverySummary.failed + deliverySummary.bounced + deliverySummary.complained > 0 && (
              <span className="ml-1 px-1.5 py-0.5 rounded-md text-[10px] font-mono bg-red-600 text-white">
                {deliverySummary.failed + deliverySummary.bounced + deliverySummary.complained}
              </span>
            )}
          </button>
        </div>

        <p className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">
          Server-verified portal notices &amp; individual Resend transactional email delivery
        </p>
      </div>

      {/* Audience Confirmation Modal */}
      {pendingEstimate && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-[#111114] rounded-2xl border border-slate-200 dark:border-zinc-800 shadow-2xl p-6 space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-black text-slate-900 dark:text-white">
                  Confirm Audience Dispatch
                </h3>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                  Review server-verified recipient counts before sending.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPendingEstimate(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-zinc-200 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-[#09090B] border border-slate-200 dark:border-zinc-800 p-4 space-y-2.5 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-500 dark:text-zinc-400">Target Audience</span>
                <span className="font-bold text-slate-900 dark:text-white">{pendingEstimate.audienceLabel}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 dark:text-zinc-400">Delivery Channel</span>
                <span className="font-bold text-slate-900 dark:text-white">
                  {pendingEstimate.deliveryChannel === 'portal_only' ? 'Portal Only' : 'Portal + Individual Emails'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 dark:text-zinc-400">Active Portal Recipients</span>
                <span className="font-mono font-bold text-slate-900 dark:text-white">{pendingEstimate.totalRecipients}</span>
              </div>
              {pendingEstimate.deliveryChannel === 'portal_and_email' && (
                <>
                  <div className="flex justify-between">
                    <span className="text-slate-500 dark:text-zinc-400">Deliverable Email Addresses</span>
                    <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">
                      {pendingEstimate.deliverableEmailCount}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500 dark:text-zinc-400">Missing / Synthetic Emails</span>
                    <span className="font-mono font-semibold text-slate-600 dark:text-zinc-400">
                      {pendingEstimate.skippedNoEmailCount}
                    </span>
                  </div>
                  {pendingEstimate.optedOutOptionalCount > 0 && (
                    <div className="flex justify-between">
                      <span className="text-slate-500 dark:text-zinc-400">Opted Out (Optional Notice)</span>
                      <span className="font-mono font-semibold text-amber-600 dark:text-amber-400">
                        {pendingEstimate.optedOutOptionalCount}
                      </span>
                    </div>
                  )}
                </>
              )}
            </div>

            {pendingEstimate.totalRecipients === 0 && (
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300">
                No active recipients were matched for this audience.
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPendingEstimate(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-slate-100 dark:bg-zinc-900 text-slate-700 dark:text-zinc-300 hover:bg-slate-200 dark:hover:bg-zinc-800 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={sending || pendingEstimate.totalRecipients === 0}
                onClick={executeDispatch}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-[#B91C1C] hover:bg-red-800 text-white disabled:opacity-50 flex items-center gap-1.5 cursor-pointer"
              >
                <Send size={13} />
                <span>{sending ? 'Dispatching...' : 'Confirm & Dispatch'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 1: BROADCAST COMPOSER & HISTORY */}
      {activeTab === 'composer' && (
        <div className="space-y-6">
          {/* Accurate Per-Channel Dispatch Summary Banner */}
          {lastDispatchSummary && (
            <div className="bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 rounded-2xl p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-black text-slate-900 dark:text-white flex items-center gap-2">
                    <CheckCircle2 size={16} className="text-emerald-600" />
                    Latest Dispatch Summary — {lastDispatchSummary.audienceLabel}
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-zinc-400 mt-0.5">
                    Note: &ldquo;Accepted by Resend&rdquo; means the provider accepted the email for delivery; final inbox confirmation updates in Email Delivery Centre via Resend webhooks.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveTab('deliveries')}
                    className="px-3 py-1.5 rounded-lg text-[11px] font-bold bg-slate-100 dark:bg-zinc-900 text-slate-700 dark:text-zinc-200 hover:bg-slate-200 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    Open Delivery Centre
                  </button>
                  <button
                    type="button"
                    onClick={() => setLastDispatchSummary(null)}
                    className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    <X size={15} />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 text-center">
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#09090B] border border-slate-200/80 dark:border-zinc-800">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Portal Notices</div>
                  <div className="text-base font-black font-mono text-slate-900 dark:text-white">
                    {lastDispatchSummary.portalNotificationsCreated}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/70 dark:border-blue-900">
                  <div className="text-[10px] font-bold uppercase text-blue-700 dark:text-blue-300">Accepted</div>
                  <div className="text-base font-black font-mono text-blue-800 dark:text-blue-200">
                    {lastDispatchSummary.emailsAccepted}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-red-50/70 dark:bg-red-950/30 border border-red-200/70 dark:border-red-900">
                  <div className="text-[10px] font-bold uppercase text-red-700 dark:text-red-300">Failed</div>
                  <div className="text-base font-black font-mono text-red-800 dark:text-red-200">
                    {lastDispatchSummary.emailsFailed}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-orange-50/70 dark:bg-orange-950/30 border border-orange-200/70 dark:border-orange-900">
                  <div className="text-[10px] font-bold uppercase text-orange-700 dark:text-orange-300">Suppressed</div>
                  <div className="text-base font-black font-mono text-orange-800 dark:text-orange-200">
                    {lastDispatchSummary.emailsSuppressed}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#09090B] border border-slate-200/80 dark:border-zinc-800">
                  <div className="text-[10px] font-bold uppercase text-slate-500">No Email</div>
                  <div className="text-base font-black font-mono text-slate-700 dark:text-zinc-300">
                    {lastDispatchSummary.emailsSkippedNoEmail}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#09090B] border border-slate-200/80 dark:border-zinc-800">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Opted Out</div>
                  <div className="text-base font-black font-mono text-slate-700 dark:text-zinc-300">
                    {lastDispatchSummary.emailsSkippedOptOut}
                  </div>
                </div>
              </div>

              {lastDispatchSummary.failures.length > 0 && (
                <div className="rounded-xl bg-red-50/60 dark:bg-red-950/20 border border-red-200 dark:border-red-900/60 p-3 space-y-1.5">
                  <div className="text-[11px] font-bold text-red-800 dark:text-red-300">
                    Email Delivery Exceptions ({lastDispatchSummary.failures.length})
                  </div>
                  <ul className="space-y-1 text-[11px] text-red-700 dark:text-red-300">
                    {lastDispatchSummary.failures.map((f, idx) => (
                      <li key={idx} className="font-mono">
                        {f.recipientName} ({f.recipientEmail || 'no-email'}) — [{f.status}] {f.error}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
            {/* Broadcast Form (5 cols) */}
            <div className="lg:col-span-5 bg-white dark:bg-[#111114] p-6 rounded-2xl border border-slate-200 dark:border-zinc-800 shadow-xs space-y-5">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-zinc-800">
                <h2 className="text-lg font-black text-slate-900 dark:text-white flex items-center gap-2">
                  <Send size={18} className="text-[#B91C1C]" />
                  Dispatch Notification
                </h2>
                <span className="text-[11px] font-bold text-[#B91C1C] dark:text-red-400">
                  Server-Verified
                </span>
              </div>

              <form onSubmit={handleBroadcastSubmit} className="space-y-4">
                {/* Target Audience */}
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-zinc-400 mb-1.5">
                    Recipient Audience *
                  </label>
                  <select
                    value={recipientType}
                    onChange={(e) => {
                      setRecipientType(e.target.value);
                      setSelectedSchoolId('');
                      setSpecificId('');
                    }}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-zinc-800 bg-white dark:bg-[#09090B] text-slate-900 dark:text-white text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-[#B91C1C]"
                  >
                    <optgroup label="Global & Broad Groups">
                      <option value="all">Everyone (All Active Users &amp; Portals)</option>
                      <option value="all_students">All Enrolled Students</option>
                      <option value="all_parents">All Registered Parents</option>
                      <option value="all_staff">All Faculty, Tutors &amp; Mentors</option>
                      <option value="all_schools">All Partner School Administrations</option>
                    </optgroup>

                    <optgroup label="Institutional / School-Specific">
                      <option value="school">Specific School Administration</option>
                      <option value="school_students">Students under Specific School</option>
                    </optgroup>

                    <optgroup label="Targeted Individuals">
                      <option value="specific_student">Specific Student</option>
                      <option value="specific_parent">Specific Parent / Guardian</option>
                      <option value="specific_staff">Specific Faculty Member / Tutor</option>
                    </optgroup>
                  </select>
                </div>

                {/* Delivery Channel Selector */}
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-zinc-400 mb-1.5">
                    Delivery Channel *
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setDeliveryChannel('portal_and_email')}
                      className={`px-3 py-2.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                        deliveryChannel === 'portal_and_email'
                          ? 'border-[#B91C1C] bg-red-50/70 dark:bg-red-950/30 text-[#B91C1C] dark:text-red-300'
                          : 'border-slate-300 dark:border-zinc-800 bg-white dark:bg-[#09090B] text-slate-600 dark:text-zinc-400'
                      }`}
                    >
                      <Mail size={13} />
                      <span>Portal + Email</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeliveryChannel('portal_only')}
                      className={`px-3 py-2.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                        deliveryChannel === 'portal_only'
                          ? 'border-[#14284B] bg-slate-100 dark:bg-zinc-800 text-[#14284B] dark:text-white'
                          : 'border-slate-300 dark:border-zinc-800 bg-white dark:bg-[#09090B] text-slate-600 dark:text-zinc-400'
                      }`}
                    >
                      <Bell size={13} />
                      <span>Portal Only</span>
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-zinc-400 mt-1">
                    {deliveryChannel === 'portal_and_email'
                      ? 'Sends individual Resend emails per recipient (never CC/BCC) alongside the portal alert.'
                      : 'Creates an in-app portal notification only; no emails will be dispatched.'}
                  </p>
                </div>

                {/* School Selector */}
                {(recipientType === 'school' || recipientType === 'school_students') && (
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-zinc-400 mb-1.5">
                      Select Partner School *
                    </label>
                    <select
                      required
                      value={selectedSchoolId}
                      onChange={(e) => setSelectedSchoolId(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-zinc-800 bg-white dark:bg-[#09090B] text-slate-900 dark:text-white text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-[#B91C1C]"
                    >
                      <option value="">-- Choose Partner School --</option>
                      {schoolList.map(s => (
                        <option key={s.id} value={s.id}>
                          {s.name || s.schoolName || s.id}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Staff Selector */}
                {recipientType === 'specific_staff' && (
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-zinc-400 mb-1.5">
                      Select Faculty / Staff Member *
                    </label>
                    <select
                      required
                      value={specificId}
                      onChange={(e) => setSpecificId(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-zinc-800 bg-white dark:bg-[#09090B] text-slate-900 dark:text-white text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-[#B91C1C]"
                    >
                      <option value="">-- Choose Staff Member --</option>
                      {staffList.map(s => (
                        <option key={s.id} value={s.id}>
                          {s.name || s.displayName || s.email} ({s.role || 'Staff'})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Student Selector */}
                {recipientType === 'specific_student' && (
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-zinc-400 mb-1.5">
                      Select Student *
                    </label>
                    <select
                      required
                      value={specificId}
                      onChange={(e) => setSpecificId(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-zinc-800 bg-white dark:bg-[#09090B] text-slate-900 dark:text-white text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-[#B91C1C]"
                    >
                      <option value="">-- Choose Student --</option>
                      {studentList.map(s => (
                        <option key={s.id} value={s.id}>
                          {s.fullName || s.studentName || s.username} (@{s.username || s.id})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Parent Selector */}
                {recipientType === 'specific_parent' && (
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-zinc-400 mb-1.5">
                      Select Parent *
                    </label>
                    <select
                      required
                      value={specificId}
                      onChange={(e) => setSpecificId(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-zinc-800 bg-white dark:bg-[#09090B] text-slate-900 dark:text-white text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-[#B91C1C]"
                    >
                      <option value="">-- Choose Parent --</option>
                      {parentList.map(p => (
                        <option key={p.id} value={p.id}>
                          {p.fullName || p.name || p.email} ({p.email || p.phone || 'Parent'})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Priority & Category Grid */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-zinc-400 mb-1.5">
                      Priority
                    </label>
                    <select
                      value={priority}
                      onChange={(e) => setPriority(e.target.value as NotificationPriority)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-zinc-800 bg-white dark:bg-[#09090B] text-slate-900 dark:text-white text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-[#B91C1C]"
                    >
                      <option value="normal">Normal</option>
                      <option value="high">High Priority</option>
                      <option value="urgent">Urgent Alert</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-zinc-400 mb-1.5">
                      Category
                    </label>
                    <select
                      value={category}
                      onChange={(e) => setCategory(e.target.value as NotificationCategory)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-zinc-800 bg-white dark:bg-[#09090B] text-slate-900 dark:text-white text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-[#B91C1C]"
                    >
                      <option value="broadcast">Broadcast</option>
                      <option value="academic">Academic &amp; Class</option>
                      <option value="billing">Billing &amp; Finance</option>
                      <option value="exam">Assessment &amp; Quiz</option>
                      <option value="system">System Alert</option>
                    </select>
                  </div>
                </div>

                {/* Headline */}
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-zinc-400 mb-1.5">
                    Headline / Subject *
                  </label>
                  <input
                    type="text"
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. Schedule Update: Robotics & Coding Hackathon"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-zinc-800 bg-white dark:bg-[#09090B] text-slate-900 dark:text-white text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-[#B91C1C]"
                  />
                </div>

                {/* Message */}
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-zinc-400 mb-1.5">
                    Broadcast Body *
                  </label>
                  <textarea
                    rows={4}
                    required
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder="Write your message..."
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-zinc-800 bg-white dark:bg-[#09090B] text-slate-900 dark:text-white text-xs font-medium focus:outline-none focus:ring-2 focus:ring-[#B91C1C] leading-relaxed"
                  />
                </div>

                {/* Optional Action Link */}
                <div className="grid grid-cols-2 gap-3 pt-1 border-t border-slate-100 dark:border-zinc-800">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 dark:text-zinc-400 mb-1">
                      Action Link (Optional)
                    </label>
                    <input
                      type="text"
                      value={link}
                      onChange={(e) => setLink(e.target.value)}
                      placeholder="e.g. /portal/student/calendar"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-zinc-800 bg-white dark:bg-[#09090B] text-slate-900 dark:text-white text-xs focus:outline-none focus:ring-2 focus:ring-[#B91C1C]"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 dark:text-zinc-400 mb-1">
                      Button Text (Optional)
                    </label>
                    <input
                      type="text"
                      value={linkText}
                      onChange={(e) => setLinkText(e.target.value)}
                      placeholder="e.g. View Schedule"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-zinc-800 bg-white dark:bg-[#09090B] text-slate-900 dark:text-white text-xs focus:outline-none focus:ring-2 focus:ring-[#B91C1C]"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={sending || estimating}
                  className="w-full py-3.5 bg-[#B91C1C] hover:bg-red-800 text-white font-bold text-xs rounded-xl transition-all flex items-center justify-center gap-2 shadow-sm disabled:opacity-50 cursor-pointer"
                >
                  <Send size={15} />
                  <span>
                    {estimating
                      ? 'Calculating Audience...'
                      : sending
                      ? 'Dispatching...'
                      : MULTI_RECIPIENT_TYPES.has(recipientType)
                      ? 'Preview Audience & Dispatch'
                      : 'Transmit Notification'}
                  </span>
                </button>
              </form>
            </div>

            {/* Sent History & Audit (7 cols) */}
            <div className="lg:col-span-7 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-lg font-black text-slate-900 dark:text-white flex items-center gap-2">
                  <span>Broadcast Dispatch History</span>
                  <span className="text-xs text-slate-500 dark:text-zinc-400 font-mono tabular-nums">
                    ({notifications.length})
                  </span>
                </h2>

                <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                  {[
                    { id: 'all', label: 'All' },
                    { id: 'urgent', label: 'Urgent' },
                    { id: 'broadcast', label: 'Global' },
                    { id: 'schools', label: 'Schools' },
                    { id: 'students', label: 'Students' },
                    { id: 'parents', label: 'Parents' }
                  ].map(f => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setHistoryFilter(f.id)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                        historyFilter === f.id
                          ? 'bg-[#B91C1C] text-white'
                          : 'bg-slate-100 dark:bg-[#18181B] text-slate-600 dark:text-zinc-400 hover:bg-slate-200 dark:hover:bg-zinc-800'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              {loading ? (
                <div className="py-16 text-center text-slate-400 dark:text-zinc-500 font-mono text-xs">
                  Loading broadcast audit logs...
                </div>
              ) : filteredHistory.length === 0 ? (
                <div className="p-12 text-center bg-white dark:bg-[#111114] rounded-2xl border border-slate-200 dark:border-zinc-800 text-slate-400 dark:text-zinc-500 text-xs">
                  No notifications matching current filter.
                </div>
              ) : (
                <div className="space-y-3 max-h-[700px] overflow-y-auto pr-1">
                  {filteredHistory.map((n) => {
                    const readCount = Array.isArray(n.readBy) ? n.readBy.length : (n.read ? 1 : 0);
                    const emailSummary = (n as any).emailDispatchSummary;
                    return (
                      <div
                        key={n.id}
                        className="p-5 rounded-2xl bg-white dark:bg-[#111114] border border-slate-200/80 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700 transition-all flex items-start justify-between gap-4 group"
                      >
                        <div className="space-y-2 flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-bold">
                            <span className="text-[#14284B] dark:text-zinc-200 uppercase tracking-wider text-[10px]">
                              {getRecipientLabel(n)}
                            </span>

                            {n.priority === 'urgent' && (
                              <>
                                <span className="text-slate-300 dark:text-zinc-700">·</span>
                                <span className="text-[#B91C1C] dark:text-red-400 uppercase text-[10px] inline-flex items-center gap-1">
                                  <ShieldAlert size={11} /> Urgent
                                </span>
                              </>
                            )}

                            <span className="text-slate-300 dark:text-zinc-700">·</span>
                            <span className="text-slate-600 dark:text-zinc-400 inline-flex items-center gap-1 tabular-nums">
                              <CheckCheck size={12} />
                              <span>Read by {readCount} user{readCount === 1 ? '' : 's'}</span>
                            </span>

                            {emailSummary && (
                              <>
                                <span className="text-slate-300 dark:text-zinc-700">·</span>
                                <span className="text-blue-700 dark:text-blue-400 inline-flex items-center gap-1 tabular-nums">
                                  <Mail size={11} />
                                  {emailSummary.deliveryChannel === 'portal_only'
                                    ? 'Portal Only'
                                    : `${emailSummary.emailsAccepted || 0} accepted${emailSummary.emailsFailed ? `, ${emailSummary.emailsFailed} failed` : ''}`}
                                </span>
                              </>
                            )}

                            <span className="text-xs text-slate-400 dark:text-zinc-500 font-mono flex items-center gap-1 ml-auto tabular-nums">
                              <Clock size={11} />
                              {n.timestamp?.toDate ? n.timestamp.toDate().toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Recent'}
                            </span>
                          </div>

                          <h3 className="font-bold text-sm text-slate-900 dark:text-white leading-snug">
                            {n.title}
                          </h3>

                          <p className="text-xs text-slate-600 dark:text-zinc-400 leading-relaxed whitespace-pre-wrap">
                            {n.message}
                          </p>

                          {n.link && (
                            <div className="text-[11px] text-[#B91C1C] dark:text-red-400 font-semibold flex items-center gap-1 pt-1">
                              <ExternalLink size={12} />
                              <span>Link: {n.linkText || n.link} ({n.link})</span>
                            </div>
                          )}
                        </div>

                        <button
                          onClick={() => handleDeleteNotification(n.id)}
                          className="text-slate-400 hover:text-[#B91C1C] dark:hover:text-red-400 transition-colors p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-zinc-900 shrink-0 opacity-80 group-hover:opacity-100 cursor-pointer"
                          title="Delete Notification"
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: INTEGRATED EMAIL DELIVERY CENTRE */}
      {activeTab === 'deliveries' && (
        <div className="space-y-6">
          {/* KPI Summary Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <div className="p-4 rounded-2xl bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">Tracked Total</div>
              <div className="text-2xl font-black font-mono text-slate-900 dark:text-white mt-1 tabular-nums">{deliverySummary.total}</div>
            </div>
            <div className="p-4 rounded-2xl bg-white dark:bg-[#111114] border border-emerald-200/80 dark:border-emerald-900/60">
              <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">Delivered</div>
              <div className="text-2xl font-black font-mono text-emerald-700 dark:text-emerald-300 mt-1 tabular-nums">{deliverySummary.delivered}</div>
            </div>
            <div className="p-4 rounded-2xl bg-white dark:bg-[#111114] border border-blue-200/80 dark:border-blue-900/60">
              <div className="text-[11px] font-bold uppercase tracking-wider text-blue-700 dark:text-blue-400">Accepted / Sent</div>
              <div className="text-2xl font-black font-mono text-blue-700 dark:text-blue-300 mt-1 tabular-nums">
                {deliverySummary.accepted + deliverySummary.sent}
              </div>
            </div>
            <div className="p-4 rounded-2xl bg-white dark:bg-[#111114] border border-amber-200/80 dark:border-amber-900/60">
              <div className="text-[11px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400">Delayed / Queued</div>
              <div className="text-2xl font-black font-mono text-amber-700 dark:text-amber-300 mt-1 tabular-nums">
                {deliverySummary.delayed + deliverySummary.queued}
              </div>
            </div>
            <div className="p-4 rounded-2xl bg-white dark:bg-[#111114] border border-red-200/80 dark:border-red-900/60">
              <div className="text-[11px] font-bold uppercase tracking-wider text-red-700 dark:text-red-400">Failed</div>
              <div className="text-2xl font-black font-mono text-red-700 dark:text-red-300 mt-1 tabular-nums">{deliverySummary.failed}</div>
            </div>
            <div className="p-4 rounded-2xl bg-white dark:bg-[#111114] border border-rose-200/80 dark:border-rose-900/60">
              <div className="text-[11px] font-bold uppercase tracking-wider text-rose-700 dark:text-rose-400">Bounced / Spam</div>
              <div className="text-2xl font-black font-mono text-rose-700 dark:text-rose-300 mt-1 tabular-nums">
                {deliverySummary.bounced + deliverySummary.complained + deliverySummary.suppressed}
              </div>
            </div>
          </div>

          {/* Secure Admin Test Email Bar */}
          <form
            onSubmit={handleSendTestEmail}
            className="p-4 rounded-2xl bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="p-2 rounded-xl bg-[#14284B]/10 dark:bg-zinc-800 text-[#14284B] dark:text-zinc-200">
                <ShieldCheck size={16} />
              </div>
              <div>
                <div className="text-xs font-black text-slate-900 dark:text-white">
                  Send Controlled Resend Verification Email
                </div>
                <div className="text-[11px] text-slate-500 dark:text-zinc-400">
                  Restricted to your verified admin email, support email, or EMAIL_TEST_ALLOWLIST.
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2 flex-1 sm:flex-initial max-w-md w-full sm:w-auto">
              <input
                type="email"
                value={testEmailTarget}
                onChange={(e) => setTestEmailTarget(e.target.value)}
                placeholder="admin@jaystarblissstudios.com"
                className="flex-1 min-w-[200px] px-3 py-2 rounded-xl border border-slate-300 dark:border-zinc-800 bg-white dark:bg-[#09090B] text-slate-900 dark:text-white text-xs font-medium focus:outline-none focus:ring-2 focus:ring-[#14284B]"
              />
              <button
                type="submit"
                disabled={sendingTestEmail}
                className="px-4 py-2 rounded-xl bg-[#14284B] hover:bg-slate-800 text-white text-xs font-bold shrink-0 disabled:opacity-50 cursor-pointer"
              >
                {sendingTestEmail ? 'Sending...' : 'Send Test Email'}
              </button>
            </div>
          </form>

          {/* Filters & Search */}
          <div className="bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { id: 'ALL', label: 'All Statuses' },
                  { id: 'DELIVERED', label: 'Delivered' },
                  { id: 'ACCEPTED_OR_SENT', label: 'Accepted / Sent' },
                  { id: 'FAILED', label: 'Failed' },
                  { id: 'BOUNCED', label: 'Bounced' },
                  { id: 'COMPLAINED', label: 'Complained' },
                  { id: 'SUPPRESSED', label: 'Suppressed' },
                ].map(item => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setDeliveryStatusFilter(item.id)}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                      deliveryStatusFilter === item.id
                        ? 'bg-[#B91C1C] text-white'
                        : 'bg-slate-100 dark:bg-zinc-900 text-slate-600 dark:text-zinc-400 hover:bg-slate-200 dark:hover:bg-zinc-800'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <select
                  value={deliveryCategoryFilter}
                  onChange={(e) => setDeliveryCategoryFilter(e.target.value)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-zinc-800 bg-white dark:bg-[#09090B] text-slate-800 dark:text-zinc-200 text-xs font-semibold"
                >
                  <option value="ALL">All Categories</option>
                  <option value="billing">Billing &amp; Payments</option>
                  <option value="admission">Admissions &amp; Schools</option>
                  <option value="academic">Academic</option>
                  <option value="general">General / Broadcast</option>
                  <option value="account_security">Account Security</option>
                </select>

                <div className="relative">
                  <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={deliverySearch}
                    onChange={(e) => setDeliverySearch(e.target.value)}
                    placeholder="Search email, subject, ID..."
                    className="pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 dark:border-zinc-800 bg-white dark:bg-[#09090B] text-slate-900 dark:text-white text-xs w-48"
                  />
                </div>

                <button
                  type="button"
                  onClick={fetchEmailDeliveries}
                  disabled={deliveriesLoading}
                  className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-zinc-900 hover:bg-slate-200 dark:hover:bg-zinc-800 text-slate-700 dark:text-zinc-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw size={13} className={deliveriesLoading ? 'animate-spin' : ''} />
                  <span>Refresh</span>
                </button>
              </div>
            </div>

            {/* Delivery Audit Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-zinc-800 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                    <th className="py-2.5 pr-3">Recipient</th>
                    <th className="py-2.5 px-3">Subject &amp; Category</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3">Attempts / Provider ID</th>
                    <th className="py-2.5 px-3">Last Update</th>
                    <th className="py-2.5 pl-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80 text-xs">
                  {deliveriesLoading ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-slate-400 font-mono text-xs">
                        Loading transactional email delivery records...
                      </td>
                    </tr>
                  ) : deliveries.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-slate-400 text-xs">
                        No email delivery records match the current filter.
                      </td>
                    </tr>
                  ) : (
                    deliveries.map((item) => {
                      const badge = STATUS_BADGE_MAP[item.status] || {
                        label: item.status,
                        className: 'bg-slate-100 text-slate-700 border-slate-200',
                      };
                      return (
                        <tr key={item.deliveryId} className="hover:bg-slate-50/70 dark:hover:bg-zinc-900/40">
                          <td className="py-3 pr-3 align-top">
                            <div className="font-semibold text-slate-900 dark:text-white break-all">
                              {item.recipientEmail || '—'}
                            </div>
                            <div className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-zinc-400 mt-0.5">
                              {item.recipientRole || 'user'}
                            </div>
                          </td>
                          <td className="py-3 px-3 align-top max-w-xs">
                            <div className="font-semibold text-slate-900 dark:text-white line-clamp-2">
                              {item.subject || '(No subject)'}
                            </div>
                            <div className="text-[10px] text-slate-500 dark:text-zinc-400 mt-0.5 font-mono">
                              {item.category}
                            </div>
                            {item.lastError && (
                              <div className="text-[11px] text-red-600 dark:text-red-400 mt-1 flex items-start gap-1">
                                <AlertTriangle size={12} className="shrink-0 mt-0.5" />
                                <span className="line-clamp-2">{item.lastError}</span>
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-3 align-top whitespace-nowrap">
                            <span className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-bold ${badge.className}`}>
                              {badge.label}
                            </span>
                            {item.deliveredAt && (
                              <div className="text-[10px] text-emerald-700 dark:text-emerald-400 mt-1 font-mono">
                                Confirmed {formatTimestamp(item.deliveredAt)}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-3 align-top font-mono text-[11px] text-slate-600 dark:text-zinc-400">
                            <div>Attempts: {item.attemptCount}</div>
                            <div className="text-[10px] text-slate-400 truncate max-w-[160px]" title={item.resendMessageId || ''}>
                              {item.resendMessageId ? `ID: ${item.resendMessageId}` : 'No Resend ID'}
                            </div>
                          </td>
                          <td className="py-3 px-3 align-top font-mono text-[11px] text-slate-500 dark:text-zinc-400 whitespace-nowrap">
                            {formatTimestamp(item.lastAttemptAt || item.createdAt)}
                          </td>
                          <td className="py-3 pl-3 align-top text-right whitespace-nowrap">
                            {item.canRetry ? (
                              <button
                                type="button"
                                disabled={retryingId === item.deliveryId}
                                onClick={() => handleRetryDelivery(item.deliveryId)}
                                className="px-2.5 py-1.5 rounded-lg bg-[#B91C1C] hover:bg-red-800 text-white text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                              >
                                <RotateCcw size={12} className={retryingId === item.deliveryId ? 'animate-spin' : ''} />
                                <span>{retryingId === item.deliveryId ? 'Retrying...' : 'Retry'}</span>
                              </button>
                            ) : (
                              <span
                                className="inline-flex items-center gap-1 text-[10px] text-slate-400 dark:text-zinc-500"
                                title={item.retryBlockedReason || 'Not eligible for retry'}
                              >
                                <XCircle size={12} />
                                <span>No Retry</span>
                              </span>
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
    </div>
  );
};

export default AdminNotifications;
