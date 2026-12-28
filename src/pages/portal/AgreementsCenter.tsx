import React, { useEffect, useMemo, useState } from 'react';
import {
  FileText,
  Plus,
  Download,
  History,
  CheckCircle2,
  MessageSquare,
  Calendar,
  Building2,
  UserCheck,
  Users,
  Search,
  Edit3,
  Eye,
  Clock,
  ShieldCheck,
  ExternalLink,
  ArrowLeft,
  X,
  Folder,
} from 'lucide-react';
import { auth, db } from '../../lib/firebase';
import { generateAgreementPdf } from '../../lib/pdf/agreementPdfGenerator';
import {
  collection,
  doc,
  getDocs,
  limit,
  setDoc,
  addDoc,
  query,
  where,
  serverTimestamp,
} from 'firebase/firestore';
import { useToast } from '../../contexts/ToastContext';
import { TableSkeleton } from '../../components/ui/Skeleton';
import {
  AGREEMENT_CATEGORIES,
  AGREEMENT_STATUSES,
  type AgreementCategory,
  type AgreementStatus,
  canAccessAgreement,
  createAgreementVersionSnapshot,
  resolvePartnerSchoolName,
} from '../../lib/classes';
import { formatAgreementCategoryLabel } from '../../lib/portalRoutes';
import {
  sanitizeDocumentHtml,
  type OfficialDocumentCategory,
} from '../../lib/documents/documentTemplates';
import { exportStudioDocumentAsPdf } from '../../lib/documents/documentExporter';
import { DocumentStudio } from '../../components/documents/DocumentStudio';
import {
  DocumentCreationWizard,
  type DocumentFolderRecord,
  type DocumentWizardCompletionPayload,
} from '../../components/documents/DocumentCreationWizard';
import { AdmissionsWorkspaceNav } from '../../components/admin/ui/AdminWorkspacePrimitives';

interface AgreementsCenterProps {
  role?: 'admin' | 'staff' | 'parent' | 'school' | 'student';
}

interface AgreementVersion {
  versionNumber: number;
  title: string;
  category: AgreementCategory;
  status: AgreementStatus;
  contentHtml: string;
  effectiveDate?: string;
  expiryDate?: string;
  attachmentUrl?: string;
  summary?: string;
  createdAt: string;
  createdBy?: string;
  createdByName?: string;
}

interface AgreementSignatureRecord {
  signatureId?: string;
  agreementId: string;
  studentFirebaseUid?: string;
  signerUid: string;
  signerName: string;
  signerEmail: string;
  signerRole?: string;
  versionNumber: number;
  documentTitle: string;
  signedContentHtmlSnapshot?: string;
  termsAccepted: boolean;
  signedAtIso: string;
  immutable?: boolean;
}

interface AgreementRecord {
  id: string;
  title: string;
  category: AgreementCategory;
  status: AgreementStatus;
  recipientType: 'SCHOOL' | 'TUTOR' | 'PARENT' | 'STUDENT';
  recipientId: string;
  recipientSchoolId?: string;
  recipientName: string;
  contentHtml: string;
  effectiveDate?: string;
  expiryDate?: string;
  attachmentUrl?: string;
  folderId?: string;
  folderName?: string;
  recipientNotes?: string;
  acknowledgedAt?: string;
  acknowledgedByName?: string;
  signatureRecord?: AgreementSignatureRecord;
  signedSnapshots?: AgreementSignatureRecord[];
  currentVersion?: number;
  versions?: AgreementVersion[];
  auditLog?: Array<{
    action: string;
    actorName?: string;
    actorRole?: string;
    note?: string;
    timestamp: string;
  }>;
  createdAt?: string;
  updatedAt?: string;
}

interface RecipientOption {
  id: string;
  schoolId?: string;
  name: string;
  type: 'SCHOOL' | 'TUTOR' | 'PARENT' | 'STUDENT';
  subtitle: string;
}

const CATEGORY_TABS: Array<{ id: 'ALL' | AgreementCategory; label: string }> = [
  { id: 'ALL', label: 'All documents' },
  { id: 'PROPOSAL', label: 'Proposals' },
  { id: 'COMMUNICATION', label: 'Communiqués' },
  { id: 'CONTRACT', label: 'Contracts / Agreements' },
];

const toStudioCategory = (cat: AgreementCategory): OfficialDocumentCategory =>
  cat === 'COMMUNICATION' ? 'COMMUNIQUE' : cat === 'PROPOSAL' ? 'PROPOSAL' : 'CONTRACT';

const fromStudioCategory = (cat: OfficialDocumentCategory): AgreementCategory =>
  cat === 'COMMUNIQUE' ? 'COMMUNICATION' : cat === 'PROPOSAL' ? 'PROPOSAL' : 'CONTRACT';

function stripHtmlForPdf(raw: string): string {
  return String(raw || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<\/li>/gi, '\n')
    .replace(/<li>/gi, '• ')
    .replace(/<\/h[1-6]>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function statusBadgeStyle(status: string): string {
  const s = String(status || '').toUpperCase();
  if (s === 'ACTIVE' || s === 'SIGNED' || s === 'AGREED') {
    return 'text-[#1E293B] dark:text-white font-bold';
  }
  if (s === 'SHARED' || s === 'UNDER_DISCUSSION') {
    return 'text-slate-600 dark:text-slate-300 font-semibold';
  }
  if (s === 'REVISION_REQUESTED' || s === 'EXPIRED') {
    return 'text-[#B91C1C] dark:text-red-400 font-bold';
  }
  return 'text-slate-500 dark:text-slate-400 font-semibold';
}

const AgreementsCenter: React.FC<AgreementsCenterProps> = ({ role = 'staff' }) => {
  const { toast } = useToast();
  const isAdmin = role === 'admin';

  const [records, setRecords] = useState<AgreementRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeCategory, setActiveCategory] = useState<'ALL' | AgreementCategory>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  const [selectedAgreement, setSelectedAgreement] = useState<AgreementRecord | null>(null);
  const [selectedVersionNum, setSelectedVersionNum] = useState<number | null>(null);
  const [responseNote, setResponseNote] = useState('');
  const [responding, setResponding] = useState(false);

  // Formal Electronic Signature state (for students & contract signing)
  const [signConfirmed, setSignConfirmed] = useState(false);
  const [signerFullName, setSignerFullName] = useState('');
  const [declineReason, setDeclineReason] = useState('');
  const [showDeclineBox, setShowDeclineBox] = useState(false);

  // Admin authoring state
  const [wizardOpen, setWizardOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<AgreementCategory>('PROPOSAL');
  const [status, setStatus] = useState<AgreementStatus>('SHARED');
  const [recipientType, setRecipientType] = useState<'SCHOOL' | 'TUTOR' | 'PARENT' | 'STUDENT'>('SCHOOL');
  const [recipientId, setRecipientId] = useState('');
  const [effectiveDate, setEffectiveDate] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [attachmentUrl, setAttachmentUrl] = useState('');
  const [folderId, setFolderId] = useState('');
  const [folderName, setFolderName] = useState('');
  const [contentHtml, setContentHtml] = useState('');
  const [versionSummary, setVersionSummary] = useState('');
  const [saving, setSaving] = useState(false);

  const [folders, setFolders] = useState<DocumentFolderRecord[]>([]);
  const [folderFilter, setFolderFilter] = useState<string>('ALL');
  const [recipientOptions, setRecipientOptions] = useState<RecipientOption[]>([]);

  const actor = useMemo(() => {
    const uid = auth.currentUser?.uid || sessionStorage.getItem('userId') || '';
    const schoolId = sessionStorage.getItem('schoolId') || '';
    const name =
      sessionStorage.getItem('schoolName') ||
      sessionStorage.getItem('userName') ||
      auth.currentUser?.displayName ||
      auth.currentUser?.email ||
      'Portal User';
    const mappedRole =
      role === 'admin'
        ? 'SUPER_ADMIN'
        : role === 'school'
        ? 'SCHOOL'
        : role === 'parent'
        ? 'PARENT'
        : role === 'student'
        ? 'STUDENT'
        : 'TUTOR';
    return { uid, schoolId, name, role: mappedRole };
  }, [role]);

  const loadAgreements = async () => {
    setLoading(true);
    try {
      const token = await auth.currentUser?.getIdToken().catch(() => '');
      if (token) {
        const res = await fetch('/.netlify/functions/agreements', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data.records) && !data.fallback) {
            setRecords(data.records);
            setLoading(false);
            return;
          }
        }
      }
    } catch {
      // Fallback to strictly scoped Firestore query
    }

    try {
      const agreementsQuery =
        !isAdmin && actor.uid && role !== 'school'
          ? query(collection(db, 'agreements'), where('recipientId', '==', actor.uid))
          : collection(db, 'agreements');
      const snap = await getDocs(agreementsQuery);
      const list = snap.docs
        .map(d => ({ id: d.id, ...(d.data() as any) } as AgreementRecord))
        .filter(item => canAccessAgreement(item, actor))
        .sort((a, b) =>
          String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || ''))
        );
      setRecords(list);
    } catch {
      setRecords([]);
    } finally {
      setLoading(false);
    }
  };

  const loadRecipientsForAdmin = async () => {
    if (!isAdmin) return;
    try {
      const [schoolsSnap, usersSnap] = await Promise.all([
        getDocs(query(collection(db, 'schools'), limit(200))),
        getDocs(query(collection(db, 'users'), limit(300))),
      ]);

      const options: RecipientOption[] = [];
      const seenIds = new Set<string>();

      schoolsSnap.docs.forEach(d => {
        const data = d.data() as any;
        const name = resolvePartnerSchoolName(data.schoolName, data.name, data.institutionName);
        if (!name) return;
        const id = String(data.adminUid || d.id);
        seenIds.add(d.id);
        options.push({
          id,
          schoolId: d.id,
          name,
          type: 'SCHOOL',
          subtitle: `Partner School • ${data.email || d.id}`,
        });
      });

      usersSnap.docs.forEach(d => {
        const data = d.data() as any;
        const uRole = String(data.role || '').toUpperCase();
        const name = String(data.fullName || data.name || data.displayName || data.email || '').trim();
        if (!name) return;

        if (['TUTOR', 'STAFF', 'INSTRUCTOR', 'MNO_TUTOR'].includes(uRole)) {
          options.push({
            id: d.id,
            name,
            type: 'TUTOR',
            subtitle: `Tutor • ${data.email || d.id}`,
          });
        } else if (uRole === 'PARENT') {
          options.push({
            id: d.id,
            name,
            type: 'PARENT',
            subtitle: `Parent • ${data.email || d.id}`,
          });
        } else if (
          ['STUDENT', 'INDIVIDUAL_STUDENT', 'INDIVIDUALSTUDENT'].includes(uRole) &&
          (data.registrationType === 'individual' || data.onboardingManaged === true || data.isIndependent === true)
        ) {
          options.push({
            id: d.id,
            name,
            type: 'STUDENT',
            subtitle: `Individual Student • ${data.email || d.id}`,
          });
        } else if (['SCHOOL', 'SCHOOL_ADMIN'].includes(uRole) && !seenIds.has(data.schoolId || d.id)) {
          const sName = resolvePartnerSchoolName(data.schoolName, data.institutionName, name) || name;
          options.push({
            id: d.id,
            schoolId: String(data.schoolId || d.id),
            name: sName,
            type: 'SCHOOL',
            subtitle: `Partner School • ${data.email || d.id}`,
          });
        }
      });

      setRecipientOptions(options);
    } catch {
      // Ignore recipient load error in restricted mode
    }
  };

  const loadFolders = async () => {
    try {
      const snap = await getDocs(query(collection(db, 'documentFolders'), limit(100)));
      const list = snap.docs
        .map(d => ({ id: d.id, ...(d.data() as any) } as DocumentFolderRecord))
        .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
      setFolders(list);
    } catch {
      setFolders([]);
    }
  };

  useEffect(() => {
    void loadAgreements();
    void loadRecipientsForAdmin();
    void loadFolders();
  }, [role]);

  const filteredRecords = useMemo(() => {
    return records.filter(item => {
      if (activeCategory !== 'ALL' && item.category !== activeCategory) return false;
      if (statusFilter !== 'ALL' && item.status !== statusFilter) return false;
      if (folderFilter !== 'ALL') {
        if (folderFilter === 'UNFILED' && item.folderId) return false;
        if (folderFilter !== 'UNFILED' && item.folderId !== folderFilter) return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchTitle = String(item.title || '').toLowerCase().includes(q);
        const matchRecipient = String(item.recipientName || '').toLowerCase().includes(q);
        const matchContent = String(item.contentHtml || '').toLowerCase().includes(q);
        if (!matchTitle && !matchRecipient && !matchContent) return false;
      }
      return true;
    });
  }, [records, activeCategory, statusFilter, folderFilter, searchQuery]);

  const activeVersion = useMemo(() => {
    if (!selectedAgreement) return null;
    const versions = Array.isArray(selectedAgreement.versions) ? selectedAgreement.versions : [];
    if (selectedVersionNum !== null) {
      const found = versions.find(v => v.versionNumber === selectedVersionNum);
      if (found) return found;
    }
    if (versions.length > 0) {
      return versions[versions.length - 1];
    }
    return {
      versionNumber: 1,
      title: selectedAgreement.title,
      category: selectedAgreement.category,
      status: selectedAgreement.status,
      contentHtml: selectedAgreement.contentHtml,
      effectiveDate: selectedAgreement.effectiveDate,
      expiryDate: selectedAgreement.expiryDate,
      attachmentUrl: selectedAgreement.attachmentUrl,
      summary: 'Initial version',
      createdAt: selectedAgreement.updatedAt || selectedAgreement.createdAt || new Date().toISOString(),
    };
  }, [selectedAgreement, selectedVersionNum]);

  const handleDownloadPdf = (agreement: AgreementRecord, versionOverride?: AgreementVersion | null) => {
    const ver = versionOverride || activeVersion;
    const rawHtml = ver?.contentHtml || agreement.contentHtml || '';
    const hasRichMarkup = /<(h[1-3]|table|ul|ol|p|strong|blockquote)\b/i.test(rawHtml);
    if (hasRichMarkup) {
      void exportStudioDocumentAsPdf({
        id: agreement.id,
        title: String(ver?.title || agreement.title || 'Institutional Agreement'),
        category: toStudioCategory((ver?.category || agreement.category || 'CONTRACT') as AgreementCategory),
        status: String(ver?.status || agreement.status || 'SHARED'),
        recipientName: agreement.recipientName,
        schoolName: agreement.recipientType === 'SCHOOL' ? agreement.recipientName : undefined,
        versionNumber: ver?.versionNumber || 1,
        effectiveDate: ver?.effectiveDate || agreement.effectiveDate,
        expiryDate: ver?.expiryDate || agreement.expiryDate,
        contentHtml: rawHtml,
      });
      return;
    }
    void generateAgreementPdf({
      id: agreement.id,
      title: String(ver?.title || agreement.title || 'Institutional Agreement'),
      category: String(ver?.category || agreement.category || 'AGREEMENT'),
      status: String(ver?.status || agreement.status || 'SHARED'),
      recipientType: agreement.recipientType,
      recipientName: agreement.recipientName,
      recipientSchoolName: agreement.recipientType === 'SCHOOL' ? agreement.recipientName : undefined,
      versionNumber: ver?.versionNumber || 1,
      effectiveDate: ver?.effectiveDate || agreement.effectiveDate,
      expiryDate: ver?.expiryDate || agreement.expiryDate,
      contentHtml: rawHtml,
      acknowledgedAt: agreement.acknowledgedAt,
      acknowledgedByName: agreement.acknowledgedByName,
    });
  };

  const openCreateWizard = () => {
    setEditingId(null);
    setWizardOpen(true);
    setEditorOpen(false);
  };

  const handleWizardFolderCreate = async (folderPayload: {
    name: string;
    description: string;
    parentFolderId: string | null;
    visibility: 'ADMIN_ONLY' | 'ALL_RECIPIENTS' | 'SCHOOLS' | 'STAFF';
  }) => {
    const nowIso = new Date().toISOString();
    const docRef = await addDoc(collection(db, 'documentFolders'), {
      name: folderPayload.name,
      description: folderPayload.description,
      parentFolderId: folderPayload.parentFolderId,
      visibility: folderPayload.visibility,
      createdBy: actor.uid,
      createdByName: actor.name,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    await loadFolders();
    setFolderFilter(docRef.id);
    setWizardOpen(false);
    toast.success(`Folder "${folderPayload.name}" created.`);
  };

  const handleWizardCompleteDocument = (payload: DocumentWizardCompletionPayload) => {
    setEditingId(null);
    setTitle(payload.title);
    setCategory(payload.category);
    setStatus(payload.status);
    setRecipientType(payload.recipientType);
    setRecipientId(payload.recipientId);
    setFolderId(payload.folderId);
    setFolderName(payload.folderName);
    setEffectiveDate(payload.effectiveDate);
    setExpiryDate(payload.expiryDate);
    setAttachmentUrl(payload.attachmentUrl);
    setVersionSummary(payload.versionSummary);
    setContentHtml(payload.contentHtml);
    setWizardOpen(false);
    setEditorOpen(true);
  };

  const openEditModal = (rec: AgreementRecord) => {
    setEditingId(rec.id);
    setTitle(rec.title);
    setCategory(rec.category);
    setStatus(rec.status);
    setRecipientType(rec.recipientType);
    setRecipientId(rec.recipientId || rec.recipientSchoolId || '');
    setFolderId(rec.folderId || '');
    setFolderName(rec.folderName || '');
    setEffectiveDate(rec.effectiveDate || '');
    setExpiryDate(rec.expiryDate || '');
    setAttachmentUrl(rec.attachmentUrl || '');
    setContentHtml(rec.contentHtml || '');
    setVersionSummary(`Updated to ${rec.status}`);
    setWizardOpen(false);
    setEditorOpen(true);
  };

  const handleSaveAgreement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      toast.error('Enter an agreement title.');
      return;
    }
    if (!recipientId.trim()) {
      toast.error('Select a recipient.');
      return;
    }

    const matchedOption = recipientOptions.find(
      o => o.id === recipientId || (o.schoolId && o.schoolId === recipientId)
    );
    const resolvedRecipientName = matchedOption?.name || recipientId;
    const resolvedSchoolId =
      recipientType === 'SCHOOL' ? matchedOption?.schoolId || recipientId : '';

    setSaving(true);
    try {
      const payload = {
        id: editingId || undefined,
        title: title.trim(),
        category,
        status,
        recipientType,
        recipientId: matchedOption?.id || recipientId,
        recipientSchoolId: resolvedSchoolId,
        recipientName: resolvedRecipientName,
        contentHtml: contentHtml.trim(),
        effectiveDate,
        expiryDate,
        attachmentUrl: attachmentUrl.trim(),
        folderId: folderId || '',
        folderName: folderName || '',
        versionSummary: versionSummary.trim() || `Saved as ${status}`,
        createNewVersion: true,
      };

      const token = await auth.currentUser?.getIdToken().catch(() => '');
      let savedViaApi = false;
      if (token) {
        const res = await fetch('/.netlify/functions/agreements', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(payload),
        });
        if (res.ok) {
          const data = await res.json();
          if (data.agreement) {
            savedViaApi = true;
          }
        }
      }

      if (!savedViaApi) {
        const existingRec = records.find(r => r.id === editingId);
        const nowIso = new Date().toISOString();
        const existingVersions = Array.isArray(existingRec?.versions) ? existingRec!.versions! : [];
        const snapshot = createAgreementVersionSnapshot(
          { ...existingRec, ...payload },
          { uid: actor.uid, name: actor.name }
        );
        const docRef = editingId
          ? doc(db, 'agreements', editingId)
          : doc(collection(db, 'agreements'));

        const firestorePayload = {
          title: payload.title,
          category: payload.category,
          status: payload.status,
          recipientType: payload.recipientType,
          recipientId: payload.recipientId,
          recipientSchoolId: payload.recipientSchoolId,
          recipientName: payload.recipientName,
          contentHtml: payload.contentHtml,
          effectiveDate: payload.effectiveDate,
          expiryDate: payload.expiryDate,
          attachmentUrl: payload.attachmentUrl,
          folderId: payload.folderId,
          folderName: payload.folderName,
          versions: [...existingVersions, snapshot],
          currentVersion: existingVersions.length + 1,
          auditLog: [
            ...(Array.isArray(existingRec?.auditLog) ? existingRec!.auditLog! : []),
            {
              action: editingId ? `UPDATED_${status}` : `CREATED_${status}`,
              actorName: actor.name,
              actorRole: actor.role,
              note: payload.versionSummary,
              timestamp: nowIso,
            },
          ],
          createdAt: existingRec?.createdAt || nowIso,
          updatedAt: nowIso,
        };

        await setDoc(docRef, firestorePayload, { merge: true });

        if (status !== 'DRAFT' && payload.recipientId) {
          await addDoc(collection(db, 'notifications'), {
            recipientId: payload.recipientId,
            type: 'agreement_published',
            title: `New ${category.toLowerCase()}: ${payload.title}`,
            message: `An official ${category.toLowerCase()} has been shared with you in the Agreements Centre.`,
            link:
              recipientType === 'SCHOOL'
                ? '/portal/school/agreements'
                : recipientType === 'PARENT'
                ? '/portal/parent/agreements'
                : recipientType === 'STUDENT'
                ? '/portal/student/agreements'
                : '/portal/staff/agreements',
            actionPath:
              recipientType === 'SCHOOL'
                ? '/portal/school/agreements'
                : recipientType === 'PARENT'
                ? '/portal/parent/agreements'
                : recipientType === 'STUDENT'
                ? '/portal/student/agreements'
                : '/portal/staff/agreements',
            timestamp: serverTimestamp(),
            createdAt: serverTimestamp(),
            read: false,
          }).catch(() => undefined);
        }
      }

      toast.success(editingId ? 'Agreement updated with new version snapshot.' : 'Agreement published.');
      setEditorOpen(false);
      await loadAgreements();
    } catch (err: any) {
      toast.error(err?.message || 'Unable to save agreement.');
    } finally {
      setSaving(false);
    }
  };

  const handleRecipientAction = async (
    agreement: AgreementRecord,
    nextStatus: 'UNDER_DISCUSSION' | 'REVISION_REQUESTED' | 'AGREED' | 'SIGNED'
  ) => {
    setResponding(true);
    try {
      const token = await auth.currentUser?.getIdToken().catch(() => '');
      let updatedRecord: AgreementRecord | null = null;

      if (token) {
        const res = await fetch('/.netlify/functions/agreements', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            action: 'RECIPIENT_RESPONSE',
            id: agreement.id,
            status: nextStatus,
            note: responseNote.trim(),
          }),
        });
        if (res.ok) {
          const data = await res.json();
          if (data.agreement) updatedRecord = data.agreement;
        }
      }

      if (!updatedRecord) {
        const nowIso = new Date().toISOString();
        const auditEntry = {
          action: `RECIPIENT_${nextStatus}`,
          actorName: actor.name,
          actorRole: actor.role,
          note: responseNote.trim(),
          timestamp: nowIso,
        };
        const updateData: Record<string, any> = {
          status: nextStatus,
          recipientNotes: responseNote.trim() || agreement.recipientNotes || '',
          updatedAt: nowIso,
          auditLog: [...(Array.isArray(agreement.auditLog) ? agreement.auditLog : []), auditEntry],
        };
        if (nextStatus === 'AGREED' || nextStatus === 'SIGNED') {
          updateData.acknowledgedAt = nowIso;
          updateData.acknowledgedBy = actor.uid;
          updateData.acknowledgedByName = actor.name;
        }
        await setDoc(doc(db, 'agreements', agreement.id), updateData, { merge: true });
        updatedRecord = { ...agreement, ...updateData };
      }

      toast.success(
        nextStatus === 'AGREED' || nextStatus === 'SIGNED'
          ? 'Agreement formally acknowledged and recorded.'
          : 'Your response has been recorded on this agreement.'
      );
      setResponseNote('');
      setSelectedAgreement(updatedRecord);
      await loadAgreements();
    } catch (err: any) {
      toast.error(err?.message || 'Unable to submit response.');
    } finally {
      setResponding(false);
    }
  };

  const handleElectronicSign = async (agreement: AgreementRecord) => {
    if (!signConfirmed) {
      toast.error('Please tick the confirmation box to confirm you have reviewed the agreement.');
      return;
    }
    if (signerFullName.trim().length < 2) {
      toast.error('Please enter your full legal name to electronically sign this agreement.');
      return;
    }

    setResponding(true);
    try {
      const token = await auth.currentUser?.getIdToken().catch(() => '');
      if (!token) {
        throw new Error('Your session expired. Please sign in again to sign this agreement.');
      }
      const res = await fetch('/.netlify/functions/agreements', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          action: 'SIGN_AGREEMENT',
          id: agreement.id,
          signerName: signerFullName.trim(),
          termsAccepted: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Unable to record your electronic signature.');
      }
      toast.success('Agreement signed electronically and archived.');
      setSignConfirmed(false);
      setSignerFullName('');
      if (data.agreement) {
        setSelectedAgreement(data.agreement);
      }
      await loadAgreements();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to sign agreement.');
    } finally {
      setResponding(false);
    }
  };

  const handleDeclineAgreement = async (agreement: AgreementRecord) => {
    setResponding(true);
    try {
      const token = await auth.currentUser?.getIdToken().catch(() => '');
      if (!token) {
        throw new Error('Your session expired. Please sign in again.');
      }
      const res = await fetch('/.netlify/functions/agreements', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          action: 'DECLINE_AGREEMENT',
          id: agreement.id,
          note: declineReason.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Unable to decline agreement.');
      }
      toast.info('Your decision to decline this agreement has been recorded.');
      setDeclineReason('');
      setShowDeclineBox(false);
      if (data.agreement) {
        setSelectedAgreement(data.agreement);
      }
      await loadAgreements();
    } catch (err: any) {
      toast.error(err?.message || 'Unable to decline agreement.');
    } finally {
      setResponding(false);
    }
  };

  const filteredRecipientOptions = useMemo(() => {
    return recipientOptions.filter(o => o.type === recipientType);
  }, [recipientOptions, recipientType]);

  // Guided Multi-Step Creation Wizard (Document or Folder)
  if (isAdmin && wizardOpen) {
    return (
      <div className="space-y-5 pb-12">
        <DocumentCreationWizard
          folders={folders}
          recipientOptions={recipientOptions}
          defaultCategory={activeCategory === 'ALL' ? 'PROPOSAL' : activeCategory}
          authorName={
            auth.currentUser?.displayName ||
            auth.currentUser?.email ||
            'Jaystarbliss Administration'
          }
          onCancel={() => setWizardOpen(false)}
          onCreateFolder={handleWizardFolderCreate}
          onCompleteDocumentSetup={handleWizardCompleteDocument}
        />
      </div>
    );
  }

  // Full-Page Standalone Document Studio View (No Modal)
  if (isAdmin && editorOpen) {
    return (
      <div className="space-y-5 pb-12">
        <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 rounded-2xl px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setEditorOpen(false)}
              className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-slate-50 dark:hover:bg-zinc-800 text-xs font-bold text-slate-700 dark:text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft size={14} />
              Back to Agreements &amp; Documents
            </button>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                {editingId
                  ? 'Update Official Document (Creates Immutable Version)'
                  : 'Official Document Studio — Communiqué, Proposal or Agreement'}
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                Full-page A4 document workspace with official Jaystarbliss letterhead, watermark, and PDF export.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setEditorOpen(false)}
              className="px-4 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 text-xs text-slate-600 dark:text-slate-300 font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={(e) => void handleSaveAgreement(e as unknown as React.FormEvent)}
              className="px-4 py-2 rounded-xl bg-[#B91C1C] hover:bg-red-800 text-xs text-white font-bold cursor-pointer disabled:opacity-50"
            >
              {saving ? 'Saving Version…' : editingId ? 'Publish New Version' : 'Publish Official Document'}
            </button>
          </div>
        </div>

        <form onSubmit={handleSaveAgreement} className="space-y-4">
          <DocumentStudio
            documentId={editingId || undefined}
            title={title}
            onTitleChange={setTitle}
            contentHtml={contentHtml}
            onContentChange={setContentHtml}
            category={toStudioCategory(category)}
            allowedCategories={['COMMUNIQUE', 'PROPOSAL', 'CONTRACT']}
            onCategoryChange={(next) => setCategory(fromStudioCategory(next))}
            statusLabel={status}
            isBusy={saving}
            authorName={
              auth.currentUser?.displayName ||
              auth.currentUser?.email ||
              'Jaystarbliss Administration'
            }
            recipientName={
              filteredRecipientOptions.find(o => o.id === recipientId)?.name ||
              (recipientType === 'SCHOOL' ? 'Partner School' : recipientType)
            }
            effectiveDate={effectiveDate}
            expiryDate={expiryDate}
            onPrimarySubmit={async (html) => {
              setContentHtml(html);
              await handleSaveAgreement({ preventDefault: () => undefined } as React.FormEvent);
            }}
            primarySubmitLabel={
              editingId ? 'Publish New Version' : 'Publish Official Document'
            }
            headerSlot={
              <div className="space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Assign Category
                    </label>
                    <select
                      value={category}
                      onChange={e => setCategory(e.target.value as AgreementCategory)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                    >
                      {AGREEMENT_CATEGORIES.map(c => (
                        <option key={c} value={c}>
                          {formatAgreementCategoryLabel(c)}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Lifecycle Status
                    </label>
                    <select
                      value={status}
                      onChange={e => setStatus(e.target.value as AgreementStatus)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                    >
                      {AGREEMENT_STATUSES.map(s => (
                        <option key={s} value={s}>
                          {s.replace(/_/g, ' ')}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Recipient Type
                    </label>
                    <select
                      value={recipientType}
                      onChange={e => {
                        setRecipientType(e.target.value as 'SCHOOL' | 'TUTOR' | 'PARENT' | 'STUDENT');
                        setRecipientId('');
                      }}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                    >
                      <option value="SCHOOL">Partner School</option>
                      <option value="TUTOR">Tutor / Staff</option>
                      <option value="PARENT">Parent / Family</option>
                      <option value="STUDENT">Individual Student</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Select Authorised Recipient
                    </label>
                    {filteredRecipientOptions.length > 0 ? (
                      <select
                        value={recipientId}
                        onChange={e => setRecipientId(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                      >
                        <option value="">-- Choose {recipientType.toLowerCase()} --</option>
                        {filteredRecipientOptions.map(o => (
                          <option key={o.id} value={o.id}>
                            {o.name} ({o.subtitle})
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        value={recipientId}
                        onChange={e => setRecipientId(e.target.value)}
                        placeholder="Enter recipient ID or school ID"
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                      />
                    )}
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Version Change Summary
                    </label>
                    <input
                      type="text"
                      value={versionSummary}
                      onChange={e => setVersionSummary(e.target.value)}
                      placeholder="e.g., Added Term 2 schedule clauses and updated tuition split"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Effective / Start Date
                    </label>
                    <input
                      type="date"
                      value={effectiveDate}
                      onChange={e => setEffectiveDate(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Expiry / End Date
                    </label>
                    <input
                      type="date"
                      value={expiryDate}
                      onChange={e => setExpiryDate(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Supporting File URL (Optional)
                    </label>
                    <input
                      type="url"
                      value={attachmentUrl}
                      onChange={e => setAttachmentUrl(e.target.value)}
                      placeholder="https://..."
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                    />
                  </div>
                </div>
              </div>
            }
          />
        </form>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {isAdmin && <AdmissionsWorkspaceNav />}
      {/* Top Action & Filter Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div>
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {isAdmin
              ? 'Author, version, and manage proposals, official communiqués, and active contracts for partner schools, tutors, and families.'
              : 'Review official proposals, institutional communiqués, and active agreements applicable to your account.'}
          </p>
        </div>
        {isAdmin && (
          <button
            type="button"
            onClick={openCreateWizard}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#B91C1C] hover:bg-red-800 text-white text-xs font-bold transition-colors shrink-0 cursor-pointer"
          >
            <Plus size={15} /> Create Document or Folder
          </button>
        )}
      </div>

      {folders.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setFolderFilter('ALL')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              folderFilter === 'ALL'
                ? 'bg-[#0C2340] dark:bg-[#B91C1C] text-white'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <Folder size={13} /> All Folders
          </button>
          {folders.map((folder) => (
            <button
              key={folder.id}
              type="button"
              onClick={() => setFolderFilter(folder.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                folderFilter === folder.id
                  ? 'bg-[#0C2340] dark:bg-[#B91C1C] text-white'
                  : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Folder size={13} /> {folder.name}
            </button>
          ))}
        </div>
      )}

      {/* Clean Programs-page style horizontal category tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800">
        <div
          role="tablist"
          aria-label="Agreement categories"
          className="flex items-center gap-6 overflow-x-auto no-scrollbar touch-pan-x"
        >
          {CATEGORY_TABS.map(tab => {
            const active = activeCategory === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                aria-selected={active}
                type="button"
                onClick={() => setActiveCategory(tab.id)}
                className={`relative pb-3 text-xs sm:text-sm font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? 'text-[#14284B] dark:text-white'
                    : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {tab.label}
                {active && (
                  <span className="absolute inset-x-0 bottom-0 h-0.5 bg-[#B91C1C] rounded-full" />
                )}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 pb-2 sm:pb-0">
          <div className="relative flex-1 sm:w-56">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search title or recipient..."
              className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#1E293B] dark:focus:ring-slate-400"
            />
          </div>
          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={e => setStatusFilter(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-700 dark:text-slate-200"
          >
            <option value="ALL">All statuses</option>
            {AGREEMENT_STATUSES.map(s => (
              <option key={s} value={s}>
                {s.replace(/_/g, ' ')}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Main Content Split: List Table + Document Reader */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left column: Agreements List */}
        <div className={selectedAgreement ? 'lg:col-span-5' : 'lg:col-span-12'}>
          {loading ? (
            <TableSkeleton rows={4} columns={3} />
          ) : filteredRecords.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center">
              <FileText className="w-8 h-8 text-slate-400 mx-auto mb-2" />
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                {role === 'student'
                  ? 'No agreements or documents have been sent to you yet'
                  : 'No agreements or proposals found'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-md mx-auto">
                {isAdmin
                  ? 'Use "Create Communiqué, Proposal or Agreement" above to publish a communiqué, proposal, or contract.'
                  : role === 'student'
                  ? 'Once Jaystarbliss Studios reviews your application and sends your programme proposal, contract, or agreement, it will appear here for your review and electronic signature.'
                  : 'When Jaystarbliss shares a proposal, official communiqué, or contract with your account, it will appear here.'}
              </p>
            </div>
          ) : (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl divide-y divide-slate-200 dark:divide-slate-800 overflow-hidden">
              {filteredRecords.map(rec => {
                const isSelected = selectedAgreement?.id === rec.id;
                const vCount = Array.isArray(rec.versions) ? rec.versions.length : rec.currentVersion || 1;
                return (
                  <div
                    key={rec.id}
                    onClick={() => {
                      setSelectedAgreement(rec);
                      setSelectedVersionNum(null);
                    }}
                    className={`p-4 transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-slate-100/90 dark:bg-slate-800/70'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
                          <span className="font-bold uppercase tracking-wider text-[#B91C1C] dark:text-red-400">
                            {formatAgreementCategoryLabel(rec.category)}
                          </span>
                          <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
                          <span className={statusBadgeStyle(rec.status)}>
                            {rec.status.replace(/_/g, ' ')}
                          </span>
                          <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
                          <span className="font-mono text-slate-400 tabular-nums">v{vCount}</span>
                        </div>
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white mt-1 truncate">
                          {rec.title}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                          Recipient: <span className="font-medium text-slate-700 dark:text-slate-300">{rec.recipientName || rec.recipientId}</span> ({rec.recipientType})
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0" onClick={e => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => handleDownloadPdf(rec)}
                          title="Download PDF"
                          className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <Download size={15} />
                        </button>
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => openEditModal(rec)}
                            title="Edit / Publish New Version"
                            className="p-1.5 rounded-lg text-slate-500 hover:text-[#1E293B] dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            <Edit3 size={15} />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-4 mt-2.5 text-[11px] text-slate-500 dark:text-slate-400 flex-wrap">
                      {rec.effectiveDate && (
                        <span className="inline-flex items-center gap-1">
                          <Calendar size={12} /> Effective: {rec.effectiveDate}
                        </span>
                      )}
                      {rec.expiryDate && (
                        <span className="inline-flex items-center gap-1">
                          <Clock size={12} /> Expires: {rec.expiryDate}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right column: Document Reader & Version History */}
        {selectedAgreement && (
          <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
              <div>
                <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
                  <span className="font-bold uppercase tracking-wider text-[#B91C1C] dark:text-red-400">
                    {formatAgreementCategoryLabel(activeVersion?.category || selectedAgreement.category)}
                  </span>
                  <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
                  <span className={statusBadgeStyle(activeVersion?.status || selectedAgreement.status)}>
                    {(activeVersion?.status || selectedAgreement.status).replace(/_/g, ' ')}
                  </span>
                </div>
                <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white mt-1">
                  {activeVersion?.title || selectedAgreement.title}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Recipient: <strong className="text-slate-700 dark:text-slate-200">{selectedAgreement.recipientName}</strong> • Effective:{' '}
                  {activeVersion?.effectiveDate || selectedAgreement.effectiveDate || 'Upon publication'}
                  {(activeVersion?.expiryDate || selectedAgreement.expiryDate)
                    ? ` → ${activeVersion?.expiryDate || selectedAgreement.expiryDate}`
                    : ''}
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleDownloadPdf(selectedAgreement, activeVersion)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-200 text-white dark:text-slate-900 text-xs font-bold cursor-pointer"
                >
                  <Download size={14} /> Download PDF
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedAgreement(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                  aria-label="Close document reader"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            {/* Immutable Version Selector */}
            {Array.isArray(selectedAgreement.versions) && selectedAgreement.versions.length > 1 && (
              <div className="flex items-center justify-between gap-2 bg-slate-50 dark:bg-slate-800/60 px-3.5 py-2.5 rounded-xl border border-slate-200/80 dark:border-slate-700">
                <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <History size={14} className="text-[#1E293B] dark:text-slate-300" />
                  <span className="font-semibold">Immutable Version History:</span>
                </div>
                <select
                  aria-label="Select agreement version"
                  value={activeVersion?.versionNumber || selectedAgreement.versions.length}
                  onChange={e => setSelectedVersionNum(Number(e.target.value))}
                  className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-100"
                >
                  {selectedAgreement.versions.map(v => (
                    <option key={v.versionNumber} value={v.versionNumber}>
                      Version {v.versionNumber} ({v.status}) — {new Date(v.createdAt).toLocaleDateString()}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Authoritative Agreement Body */}
            {/<(h[1-3]|p|table|ul|ol|div|strong|em|blockquote)\b/i.test(
              activeVersion?.contentHtml || selectedAgreement.contentHtml || ''
            ) ? (
              <div
                className="bg-white dark:bg-slate-950/60 border border-slate-200/90 dark:border-slate-800 rounded-xl p-5 sm:p-6 text-xs sm:text-sm text-slate-800 dark:text-slate-200 leading-relaxed [&_h1]:text-lg [&_h1]:font-extrabold [&_h1]:mb-2 [&_h2]:text-sm [&_h2]:font-bold [&_h2]:text-[#991B1B] [&_h2]:dark:text-red-400 [&_h2]:border-b [&_h2]:border-slate-200 [&_h2]:dark:border-slate-800 [&_h2]:pb-1 [&_h2]:mt-4 [&_h2]:mb-2 [&_p]:mb-2.5 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:mb-2.5 [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:mb-2.5 [&_table]:w-full [&_table]:border-collapse [&_table]:my-3 [&_th]:border [&_th]:border-slate-300 [&_th]:dark:border-slate-700 [&_th]:bg-slate-100 [&_th]:dark:bg-slate-900 [&_th]:px-2.5 [&_th]:py-1.5 [&_th]:text-left [&_td]:border [&_td]:border-slate-300 [&_td]:dark:border-slate-700 [&_td]:px-2.5 [&_td]:py-1.5"
                dangerouslySetInnerHTML={{
                  __html: sanitizeDocumentHtml(
                    activeVersion?.contentHtml || selectedAgreement.contentHtml || ''
                  ),
                }}
              />
            ) : (
              <div className="prose prose-sm dark:prose-invert max-w-none bg-slate-50/60 dark:bg-slate-950/50 border border-slate-200/80 dark:border-slate-800 rounded-xl p-4 sm:p-5 text-xs sm:text-sm text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                {stripHtmlForPdf(activeVersion?.contentHtml || selectedAgreement.contentHtml) ||
                  'No text content recorded for this version.'}
              </div>
            )}

            {activeVersion?.attachmentUrl && (
              <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-200">
                  Supporting Attachment Included
                </span>
                <a
                  href={activeVersion.attachmentUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-bold text-[#B91C1C] dark:text-red-400 hover:underline"
                >
                  Open Attachment <ExternalLink size={13} />
                </a>
              </div>
            )}

            {/* Immutable Signed Record Banner */}
            {(selectedAgreement.signatureRecord || selectedAgreement.status === 'SIGNED') && (
              <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/70 dark:bg-emerald-950/30 p-4 space-y-1.5 text-xs">
                <div className="flex items-center gap-2 text-emerald-800 dark:text-emerald-300 font-bold">
                  <ShieldCheck size={16} />
                  <span>Electronically Signed &amp; Archived</span>
                </div>
                <p className="text-emerald-900/90 dark:text-emerald-200">
                  Signed by{' '}
                  <strong>
                    {selectedAgreement.signatureRecord?.signerName ||
                      selectedAgreement.acknowledgedByName ||
                      selectedAgreement.recipientName}
                  </strong>
                  {selectedAgreement.signatureRecord?.signerEmail
                    ? ` (${selectedAgreement.signatureRecord.signerEmail})`
                    : ''}{' '}
                  on{' '}
                  <strong>
                    {new Date(
                      selectedAgreement.signatureRecord?.signedAtIso ||
                        selectedAgreement.acknowledgedAt ||
                        selectedAgreement.updatedAt ||
                        Date.now()
                    ).toLocaleString()}
                  </strong>
                  {selectedAgreement.signatureRecord?.versionNumber
                    ? ` · Version ${selectedAgreement.signatureRecord.versionNumber}`
                    : ''}
                  .
                </p>
                <p className="text-[11px] text-emerald-700 dark:text-emerald-400">
                  This signature record and the exact document version signed are permanently preserved for audit verification.
                </p>
              </div>
            )}

            {/* Formal Student Electronic Signature Box */}
            {role === 'student' && selectedAgreement.status !== 'SIGNED' && (
              <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-3.5">
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                    <ShieldCheck size={14} className="text-brand-red" />
                    Electronic Signature Required
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    Review the full document above carefully. Opening or downloading this document does not automatically sign it. Complete the confirmation below to electronically sign.
                  </p>
                </div>

                <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-950/40 cursor-pointer text-xs text-slate-700 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={signConfirmed}
                    onChange={(e) => setSignConfirmed(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-red focus:ring-brand-red"
                  />
                  <span>
                    I confirm that I have read, understood, and agree to the terms of{' '}
                    <strong>{activeVersion?.title || selectedAgreement.title}</strong> (Version{' '}
                    {activeVersion?.versionNumber || selectedAgreement.currentVersion || 1}).
                  </span>
                </label>

                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                    Type Your Full Legal Name as Electronic Signature *
                  </label>
                  <input
                    type="text"
                    value={signerFullName}
                    onChange={(e) => setSignerFullName(e.target.value)}
                    placeholder={`e.g. ${selectedAgreement.recipientName || actor.name}`}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-semibold text-slate-900 dark:text-white focus:outline-none focus:border-brand-red"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    disabled={responding || !signConfirmed || signerFullName.trim().length < 2}
                    onClick={() => void handleElectronicSign(selectedAgreement)}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shadow-xs"
                  >
                    <CheckCircle2 size={14} />
                    {responding ? 'Recording Signature…' : 'Sign Agreement Electronically'}
                  </button>

                  {selectedAgreement.status !== 'DECLINED' && (
                    <button
                      type="button"
                      disabled={responding}
                      onClick={() => setShowDeclineBox((v) => !v)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      Decline Agreement
                    </button>
                  )}
                </div>

                {showDeclineBox && (
                  <div className="p-3.5 rounded-xl border border-red-200 dark:border-red-900/50 bg-red-50/40 dark:bg-red-950/20 space-y-2">
                    <label className="block text-[11px] font-bold text-red-700 dark:text-red-300">
                      Reason for declining (optional)
                    </label>
                    <textarea
                      rows={2}
                      value={declineReason}
                      onChange={(e) => setDeclineReason(e.target.value)}
                      placeholder="Share any questions or requested changes with Jaystarbliss Studios..."
                      className="w-full px-3 py-2 rounded-xl border border-red-200 dark:border-red-800 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-100"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={responding}
                        onClick={() => void handleDeclineAgreement(selectedAgreement)}
                        className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                      >
                        Confirm Decline
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowDeclineBox(false)}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Recipient Formal Acknowledgement & Discussion Box (School / Parent / Staff) */}
            {!isAdmin && role !== 'student' && (
              <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Recipient Acknowledgement & Discussion
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Opening or downloading this document does not automatically mark it as accepted. Use the controls below to record discussion notes or formally acknowledge the terms.
                </p>
                <textarea
                  rows={2}
                  value={responseNote}
                  onChange={e => setResponseNote(e.target.value)}
                  placeholder="Optional discussion note, clarification, or revision request..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-100"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={responding}
                    onClick={() => handleRecipientAction(selectedAgreement, 'AGREED')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1E293B] hover:bg-[#0F172A] dark:bg-[#B91C1C] dark:hover:bg-[#991B1B] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    <CheckCircle2 size={14} /> Acknowledge & Agree
                  </button>
                  <button
                    type="button"
                    disabled={responding}
                    onClick={() => handleRecipientAction(selectedAgreement, 'UNDER_DISCUSSION')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-50"
                  >
                    <MessageSquare size={14} /> Mark Under Discussion
                  </button>
                  <button
                    type="button"
                    disabled={responding}
                    onClick={() => handleRecipientAction(selectedAgreement, 'REVISION_REQUESTED')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#B91C1C]/40 dark:border-red-900/60 text-[#B91C1C] dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    Request Revision
                  </button>
                </div>
              </div>
            )}

            {/* Audit Trail */}
            {Array.isArray(selectedAgreement.auditLog) && selectedAgreement.auditLog.length > 0 && (
              <div className="border-t border-slate-200 dark:border-slate-800 pt-4">
                <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                  Audit & Lifecycle History
                </h4>
                <div className="space-y-1.5 max-h-40 overflow-y-auto text-[11px] text-slate-600 dark:text-slate-400">
                  {selectedAgreement.auditLog.map((entry, idx) => (
                    <div key={idx} className="flex items-start justify-between gap-2 py-1 border-b border-slate-100 dark:border-slate-800/60 last:border-0">
                      <span>
                        <strong className="text-slate-800 dark:text-slate-200">{entry.action.replace(/_/g, ' ')}</strong> by {entry.actorName || 'User'}
                        {entry.note ? ` — "${entry.note}"` : ''}
                      </span>
                      <span className="text-slate-400 shrink-0">
                        {new Date(entry.timestamp).toLocaleDateString()}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default AgreementsCenter;
