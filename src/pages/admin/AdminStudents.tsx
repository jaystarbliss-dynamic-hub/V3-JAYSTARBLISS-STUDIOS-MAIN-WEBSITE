import React, { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { 
  collection, deleteDoc, doc, getDocs, setDoc, addDoc, updateDoc, 
  serverTimestamp, query, limit, arrayUnion 
} from 'firebase/firestore';
import { db, auth, getStandbyFirestore } from '../../lib/firebase';
import { useToast } from '../../contexts/ToastContext';
import { startImpersonation } from '../../utils/impersonation';
import { 
  Users, UserPlus, Search, KeyRound, Copy, CheckCircle2, 
  Trash2, Send, RefreshCw, ShieldCheck, X, School, 
  GraduationCap, UserCheck, Download, FileText, Link as LinkIcon,
  Filter, ChevronDown, Plus, Settings, ChevronRight, Edit2, Save
} from 'lucide-react';
import { generateBulkCredentialsByGradePdf } from '../../lib/pdf/accessPassPdfGenerator';
import { resolveRealName, formatTutorDropdownLabel } from '../../utils/userNames';
import {
  CANONICAL_CLASSES,
  INDEPENDENT_STUDENT_EDUCATION_LEVELS,
  formatNormalizedClassDisplay,
  isIndependentEducationLevel,
  normalizeClassName,
  resolveStudentEducationStage,
} from '../../lib/classes';
import { migrateAllFirestoreClasses } from '../../lib/classMigration';
import { checkUsernameAvailability, claimGlobalUsername, normalizeUsername } from '../../lib/usernameRegistry';
import {
  buildStudentAccessIndexEntry,
  invalidateStudentAccessIndexHashes,
  syncStudentAccessIndexEntryAcrossDbs,
  syncStudentsBatchToAccessIndexDetailed,
} from '../../lib/studentAccessIndex';
import ProgramHierarchySelector from '../../components/admin/ProgramHierarchySelector';
import {
  type ProgramRecord,
  type ProgramDeliveryOption,
  fetchAllProgramsMap,
  getProgramBreadcrumbs,
} from '../../lib/programHierarchy';
import {
  extractStudentSelectedProgramIds,
  resolveEnrolmentScope,
  saveStudentPathwayConfiguration,
  submitPriorLearningRecognition,
} from '../../lib/learningPathwayEngine';
import { buildResourceCreatorMetadata } from '../../lib/resourcePermissions';
import {
  FloatingActionMenu,
  RowActionMenuButton,
  useRowActionMenu,
  type RowActionItem,
} from '../../components/ui/RowActionMenu';
import { StudentCodingLabAccessPanel } from '../../components/admin/StudentCodingLabAccessPanel';
import { StudentProgrammePaymentsPanel } from '../../components/admin/StudentProgrammePaymentsPanel';
import { AdminStudentFamilyLinkCard } from '../../components/admin/AdminFamilyLinkingPanel';
import { pickLatestStudentCodingLabOverride, type StudentCodingLabAccessOverride } from '../../lib/codingLabAccessOverride';
import { triggerEntitlementRefresh } from '../../contexts/SubscriptionEntitlementContext';
import { billingPost } from '../../lib/billing';

export interface AssignedStudentTutor {
  tutorId: string;
  tutorName: string;
  tutorEmail?: string;
  role?: string;
  trackOrSubject?: string;
}

export interface UnifiedStudent {
  id: string;
  docSource: 'individualStudents' | 'students' | 'users';
  studentsDocId?: string;
  individualStudentDocId?: string;
  fullName: string;
  username: string;
  email: string;
  class: string;
  grade: string;
  track: string;
  subjects: string;
  schoolId: string;
  schoolName: string;
  parentId: string;
  parentName: string;
  parentEmail: string;
  parentPhone: string;
  tutorId: string;
  tutorName: string;
  tutorEmail: string;
  assignedTutors?: AssignedStudentTutor[];
  accountStatus: string;
  accessCode: string;
  accessCodeHash?: string;
  portalAccessEnabled: boolean;
  studentType: 'personal' | 'parent' | 'school';
  createdAt?: any;
  firebaseUid?: string;
  selectedProgramIds?: string[];
  assignedProgramIds?: string[];
  optionalProgramIds?: string[];
  pathwayStatus?: string;
  deliveryType?: ProgramDeliveryOption;
  agreedFee?: number;
  codingLabAccessOverride?: StudentCodingLabAccessOverride | null;
}

interface Dispatch {
  id: string;
  collectionName: string;
  kind: 'resource' | 'link';
  studentId?: string;
  title?: string;
  description?: string;
  url?: string;
  fileUrl?: string;
  timestamp?: any;
}

interface Credentials {
  username: string;
  accessCode: string;
  portal: string;
  fullName: string;
  email?: string;
}


const AdminStudents: React.FC = () => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const isSuperAdmin =
    ['super_admin', 'superadmin'].includes(String(sessionStorage.getItem('userRole') || '').toLowerCase()) ||
    String(auth.currentUser?.email || sessionStorage.getItem('userEmail') || '').toLowerCase() === 'johnrufai242@gmail.com';
  
  // Data State
  const [students, setStudents] = useState<UnifiedStudent[]>([]);
  const [schools, setSchools] = useState<{ id: string; name: string; rawData?: Record<string, any> }[]>([]);
  const [tutors, setTutors] = useState<{ id: string; name: string; email: string; aliasIds?: string[] }[]>([]);
  const [parents, setParents] = useState<{ id: string; name: string; email: string; phone?: string }[]>([]);
  const [dispatches, setDispatches] = useState<Dispatch[]>([]);
  const [confirmDeleteDispatchKey, setConfirmDeleteDispatchKey] = useState<string | null>(null);
  const [deletingDispatchKey, setDeletingDispatchKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Filters & Search
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'personal' | 'parent' | 'school'>('all');
  const [schoolFilter, setSchoolFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [tutorFilter, setTutorFilter] = useState('all');
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
  const [selectedSchoolView, setSelectedSchoolView] = useState<string | null>(null);
  const filterMenuRef = useRef<HTMLDivElement>(null);
  const toolsMenuRef = useRef<HTMLDivElement>(null);
  const rowActionMenu = useRowActionMenu<UnifiedStudent>();

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (filterMenuRef.current && !filterMenuRef.current.contains(e.target as Node)) {
        setIsFilterOpen(false);
      }
      if (toolsMenuRef.current && !toolsMenuRef.current.contains(e.target as Node)) {
        setToolsMenuOpen(false);
      }
    };
    if (isFilterOpen || toolsMenuOpen) {
      document.addEventListener('mousedown', handleOutsideClick);
    }
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [isFilterOpen, toolsMenuOpen]);

  // Modals & Drawers
  const [showCreate, setShowCreate] = useState(false);
  const [managingStudent, setManagingStudent] = useState<UnifiedStudent | null>(null);
  const [manageModalTab, setManageModalTab] = useState<'overview' | 'academics' | 'family' | 'coding-lab' | 'payments'>('overview');
  const [inspectedStudent, setInspectedStudent] = useState<UnifiedStudent | null>(null);
  const [showResourceModal, setShowResourceModal] = useState(false);
  const [showSchoolExplorer, setShowSchoolExplorer] = useState(false);
  const [credentials, setCredentials] = useState<Credentials | null>(null);

  useEffect(() => {
    setManageModalTab('overview');
    setEditingAccessCode(false);
    setAccessCodeDraft('');
  }, [managingStudent?.id]);
  const [assigningTutorStudent, setAssigningTutorStudent] = useState<UnifiedStudent | null>(null);
  const [selectedTutorsList, setSelectedTutorsList] = useState<AssignedStudentTutor[]>([]);
  const [newMentorDraft, setNewMentorDraft] = useState({
    tutorId: '',
    role: 'Lead Mentor',
    trackOrSubject: ''
  });

  const [programsMap, setProgramsMap] = useState<Map<string, ProgramRecord>>(new Map());
  const [editingPathwayIds, setEditingPathwayIds] = useState<string[]>([]);
  const [editingOptionalIds, setEditingOptionalIds] = useState<string[]>([]);
  const [editingPriorIds, setEditingPriorIds] = useState<string[]>([]);
  const [editingDeliveryType, setEditingDeliveryType] = useState<ProgramDeliveryOption>('PUBLIC_GROUP');
  const [savingPathway, setSavingPathway] = useState(false);
  const [editingAccessCode, setEditingAccessCode] = useState(false);
  const [accessCodeDraft, setAccessCodeDraft] = useState('');
  const [savingAccessCode, setSavingAccessCode] = useState(false);
  const [editingNameStudent, setEditingNameStudent] = useState<UnifiedStudent | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [savingStudentName, setSavingStudentName] = useState(false);

  const openEditNameModal = (student: UnifiedStudent) => {
    setEditingNameStudent(student);
    setNameDraft(student.fullName || '');
  };

  const handleSaveStudentName = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingNameStudent) return;
    const cleanName = nameDraft.trim().replace(/\s+/g, ' ');
    if (cleanName.length < 2) {
      toast.error('Please enter a valid student full name (at least 2 characters).');
      return;
    }

    setSavingStudentName(true);
    try {
      let syncedViaServer = false;
      try {
        await billingPost('admin-student-update', {
          studentId: editingNameStudent.id,
          fullName: cleanName,
          sourceCollection: editingNameStudent.docSource,
        });
        syncedViaServer = true;
      } catch (serverErr: any) {
        // Fallback to direct Firestore update if serverless function is unreachable in local dev
        const msg = String(serverErr?.message || '');
        if (/401|403|400/.test(msg)) {
          throw serverErr;
        }
        const nowIso = new Date().toISOString();
        const payload = { fullName: cleanName, name: cleanName, studentName: cleanName, updatedAt: nowIso };
        await Promise.all([
          updateDoc(doc(db, 'students', editingNameStudent.id), payload).catch(() => undefined),
          updateDoc(doc(db, 'individualStudents', editingNameStudent.id), payload).catch(() => undefined),
          updateDoc(doc(db, 'users', editingNameStudent.id), payload).catch(() => undefined),
        ]);
      }

      const applyLocalName = (item: UnifiedStudent): UnifiedStudent =>
        item.id === editingNameStudent.id ? { ...item, fullName: cleanName } : item;

      setStudents((prev) => prev.map(applyLocalName));
      setManagingStudent((prev) => (prev ? applyLocalName(prev) : null));
      setInspectedStudent((prev) => (prev ? applyLocalName(prev) : null));
      setEditingNameStudent(null);
      setNameDraft('');
      toast.success(
        syncedViaServer
          ? `Student name updated to "${cleanName}" across all linked records.`
          : `Student name updated to "${cleanName}".`
      );
    } catch (err: any) {
      toast.error(err?.message || 'Could not update student name. Please try again.');
    } finally {
      setSavingStudentName(false);
    }
  };

  // Forms — no hardcoded generic fallback tracks
  const [form, setForm] = useState({
    studentType: 'personal' as 'personal' | 'parent' | 'school',
    fullName: '',
    username: '',
    email: '',
    className: 'Grade 1',
    track: '',
    subjects: '',
    selectedProgramIds: [] as string[],
    optionalProgramIds: [] as string[],
    priorRecognisedProgramIds: [] as string[],
    deliveryType: 'PUBLIC_GROUP' as ProgramDeliveryOption,
    agreedFee: 35000,
    schoolId: '',
    parentId: '',
    tutorId: '',
    accessCode: ''
  });

  const [resourceForm, setResourceForm] = useState({
    studentId: '',
    type: 'resource' as 'resource' | 'link',
    title: '',
    url: '',
    description: ''
  });
  const [sendingResource, setSendingResource] = useState(false);

  // Get Auth Token for backend helper calls
  const getAuthToken = useCallback(async () => {
    const user = auth.currentUser;
    if (!user) throw new Error('Your administrator session has expired.');
    return await user.getIdToken();
  }, []);

  // Main Unified Student Data Loader - Authoritative direct Firestore query
  const loadAllData = useCallback(async (forceIndexSync = false) => {
    setLoading(true);
    try {
      void migrateAllFirestoreClasses().catch(() => undefined);
      // 1. Fetch from Firestore collections directly
      const [
        studentsSnap,
        individualStudentsSnap,
        usersSnap,
        schoolsSnap,
        parentsSnap,
        tutorsSnap,
        staffSnap,
        resSnap,
        linkSnap,
        progMap
      ] = await Promise.all([
        getDocs(query(collection(db, 'students'), limit(600))).catch((err) => { console.warn('Fetch students collection error:', err); return { docs: [] }; }),
        getDocs(query(collection(db, 'individualStudents'), limit(600))).catch((err) => { console.warn('Fetch individualStudents collection error:', err); return { docs: [] }; }),
        getDocs(query(collection(db, 'users'), limit(600))).catch((err) => { console.warn('Fetch users collection error:', err); return { docs: [] }; }),
        getDocs(query(collection(db, 'schools'), limit(250))).catch(() => ({ docs: [] })),
        getDocs(query(collection(db, 'parents'), limit(250))).catch(() => ({ docs: [] })),
        getDocs(query(collection(db, 'tutors'), limit(200))).catch(() => ({ docs: [] })),
        getDocs(query(collection(db, 'staff'), limit(200))).catch(() => ({ docs: [] })),
        getDocs(query(collection(db, 'personalResources'), limit(200))).catch(() => ({ docs: [] })),
        getDocs(query(collection(db, 'personalLinks'), limit(200))).catch(() => ({ docs: [] })),
        fetchAllProgramsMap().catch(() => new Map<string, ProgramRecord>()),
      ]);
      setProgramsMap(progMap);

      const schoolMap = new Map<string, string>();
      const loadedSchools: { id: string; name: string; rawData?: Record<string, any> }[] = [];
      schoolsSnap.docs.forEach((d: any) => {
        const data = d.data();
        const name = data.name || data.schoolName || d.id;
        schoolMap.set(d.id, name);
        if (!loadedSchools.some(s => s.id === d.id)) {
          loadedSchools.push({ id: d.id, name, rawData: { id: d.id, ...data } });
        }
      });
      setSchools(loadedSchools);

      const tutorMap = new Map<string, { id: string; name: string; email: string; aliasIds: string[] }>();
      const registerTutor = (
        canonicalId: string,
        name: string,
        emailRaw: string,
        extraAliases: string[] = [],
        preferCanonical = false
      ) => {
        const emailLower = (emailRaw || '').toLowerCase().trim();
        const existing =
          tutorMap.get(canonicalId) ||
          (emailLower ? tutorMap.get(emailLower) : undefined) ||
          extraAliases.map((a) => tutorMap.get(a)).find(Boolean);
        const mergedAliases = Array.from(
          new Set(
            [
              canonicalId,
              ...(existing?.aliasIds || []),
              ...(existing?.id ? [existing.id] : []),
              ...extraAliases,
            ]
              .map((v) => String(v || '').trim())
              .filter(Boolean)
          )
        );
        const resolvedId = preferCanonical || !existing ? canonicalId : existing.id;
        const resolvedName =
          (existing?.name && existing.name !== 'Instructor' && !preferCanonical ? existing.name : name) ||
          existing?.name ||
          name ||
          'Instructor';
        const resolvedEmail = emailRaw || existing?.email || '';
        const tObj = {
          id: resolvedId,
          name: resolvedName,
          email: resolvedEmail,
          aliasIds: mergedAliases,
        };
        mergedAliases.forEach((alias) => tutorMap.set(alias, tObj));
        if (emailLower) tutorMap.set(emailLower, tObj);
      };

      const loadedParents: { id: string; name: string; email: string; phone?: string }[] = [];
      const parentMap = new Map<string, { id: string; name: string; email: string; phone?: string }>();

      // Load canonical Firebase Auth UIDs from `users` first so tutorId always resolves to the instructor's real Auth UID
      usersSnap.docs.forEach((d: any) => {
        const u = d.data();
        const role = String(u.role || '').toUpperCase();
        const email = (u.email || '').toLowerCase().trim();
        const resolvedName = resolveRealName(u, email, role === 'PARENT' ? 'Parent' : 'Instructor');

        if (['STAFF', 'TUTOR', 'INSTRUCTOR', 'TEACHER', 'FACULTY'].includes(role)) {
          const extras = [u.staffId, u.tutorId, ...(Array.isArray(u.aliasIds) ? u.aliasIds : [])]
            .map((v: any) => String(v || '').trim())
            .filter(Boolean);
          registerTutor(d.id, resolvedName, u.email || '', extras, true);
        }
        if (['PARENT', 'GUARDIAN'].includes(role)) {
          const pObj = { id: d.id, name: resolvedName, email: u.email || '', phone: u.phone || u.phoneNumber };
          loadedParents.push(pObj);
          parentMap.set(d.id, pObj);
          if (email) parentMap.set(email, pObj);
        }
      });

      // Merge alias doc IDs from `tutors` collection
      tutorsSnap.docs?.forEach((d: any) => {
        const data = d.data();
        const email = (data.email || '').toLowerCase().trim();
        const resolvedName = resolveRealName(data, email, 'Instructor');
        const linkedUid = String(data.uid || data.userId || data.canonicalUid || '').trim();
        const extras = [d.id, linkedUid, ...(Array.isArray(data.aliasIds) ? data.aliasIds : [])]
          .map((v: any) => String(v || '').trim())
          .filter(Boolean);
        registerTutor(linkedUid || d.id, resolvedName, data.email || '', extras, Boolean(linkedUid));
      });

      // Merge alias doc IDs from `staff` collection
      staffSnap.docs?.forEach((d: any) => {
        const data = d.data();
        const email = (data.email || '').toLowerCase().trim();
        const resolvedName = resolveRealName(data, email, 'Instructor');
        const linkedUid = String(data.uid || data.userId || data.canonicalUid || '').trim();
        const extras = [d.id, linkedUid, ...(Array.isArray(data.aliasIds) ? data.aliasIds : [])]
          .map((v: any) => String(v || '').trim())
          .filter(Boolean);
        registerTutor(linkedUid || d.id, resolvedName, data.email || '', extras, Boolean(linkedUid));
      });

      parentsSnap.docs.forEach((d: any) => {
        const p = d.data();
        const email = (p.email || '').toLowerCase().trim();
        const canonicalParentId = String(p.uid || p.userId || d.id).trim();
        const existing = parentMap.get(canonicalParentId) || (email ? parentMap.get(email) : undefined);
        const resolvedName = resolveRealName(p, email, existing?.name || 'Parent');
        const resolvedEmail = p.email || existing?.email || '';
        const resolvedPhone = p.phone || p.phoneNumber || existing?.phone;
        if (!existing) {
          const pObj = { id: canonicalParentId, name: resolvedName, email: resolvedEmail, phone: resolvedPhone };
          loadedParents.push(pObj);
          parentMap.set(canonicalParentId, pObj);
          if (email) parentMap.set(email, pObj);
        } else {
          parentMap.set(d.id, existing);
          if (email) parentMap.set(email, existing);
        }
      });

      // Deduplicate tutors by canonical ID and sort alphabetically by Real Name
      const uniqueTutors = Array.from(
        new Map(Array.from(tutorMap.values()).map((t) => [t.id, t])).values()
      ).sort((a, b) => a.name.localeCompare(b.name));

      setTutors(uniqueTutors);
      setParents(loadedParents);

      const mergedDispatches: Dispatch[] = [];
      resSnap.docs.forEach((item: any) => mergedDispatches.push({ id: item.id, collectionName: 'personalResources', kind: 'resource', ...item.data() }));
      linkSnap.docs.forEach((item: any) => mergedDispatches.push({ id: item.id, collectionName: 'personalLinks', kind: 'link', ...item.data() }));
      mergedDispatches.sort((a, b) => (b.timestamp?.toDate?.() || 0) - (a.timestamp?.toDate?.() || 0));
      setDispatches(mergedDispatches);

      // Aggregate all student records
      const studentMap = new Map<string, UnifiedStudent>();

      const normalizeStudent = (d: any, defaultSource: 'individualStudents' | 'students' | 'users'): UnifiedStudent => {
        const data = d.data ? d.data() : d;
        const id = d.id || data.id || `student_${Math.random().toString(36).slice(2, 8)}`;
        const schoolId = data.schoolId || data.school_id || '';
        const parentId = data.parentId || data.parentUid || data.parent_id || '';
        const tutorId = data.tutorId || data.assignedTutorId || data.assignedStaffId || data.staffId || '';

        const sName = data.schoolName || (schoolId ? schoolMap.get(schoolId) : '') || '';
        const pObj = parentId ? parentMap.get(parentId) : undefined;
        const pName = data.parentName || data.guardianName || pObj?.name || '';
        const pEmail = data.parentEmail || data.guardianEmail || pObj?.email || '';
        const pPhone = data.parentPhone || data.guardianPhone || data.phone || pObj?.phone || '';
        const tObj = tutorId ? tutorMap.get(tutorId) : undefined;
        const tName = data.tutorName || data.assignedTutorName || data.staffName || tObj?.name || '';
        const tEmail = data.tutorEmail || tObj?.email || '';

        let studentType: 'personal' | 'parent' | 'school' = 'personal';
        if (data.studentType === 'school' || schoolId) {
          studentType = 'school';
        } else if (data.studentType === 'parent' || parentId || pName || pEmail) {
          studentType = 'parent';
        } else if (data.studentType === 'personal') {
          studentType = 'personal';
        }

        const subjectsStr = Array.isArray(data.subjects)
          ? data.subjects.join(', ')
          : (data.subjects || data.track || data.course || '');

        const canonicalClass = formatNormalizedClassDisplay(
          data.class || data.className || data.grade || data.classLevel || data.studentAge,
          'Grade 1'
        );

        return {
          id,
          docSource: defaultSource,
          fullName: data.fullName || data.studentName || data.name || data.displayName || 'Student',
          username: data.username || data.studentUsername || (data.email ? data.email.split('@')[0] : `student_${id.slice(-4)}`),
          email: data.email || data.studentEmail || '',
          class: canonicalClass,
          grade: canonicalClass,
          track: data.track || data.learningTrack || data.program || data.course || '',
          subjects: subjectsStr,
          schoolId,
          schoolName: sName,
          parentId,
          parentName: pName,
          parentEmail: pEmail,
          parentPhone: pPhone,
          tutorId,
          tutorName: tName,
          tutorEmail: tEmail,
          assignedTutors: Array.isArray(data.assignedTutors) ? data.assignedTutors : (tutorId ? [{ tutorId, tutorName: tName, tutorEmail: tEmail }] : []),
          accountStatus: String(data.accountStatus || data.status || 'ACTIVE').toUpperCase(),
          accessCode: data.accessCode || data.passcode || data.code || '',
          accessCodeHash: data.accessCodeHash,
          portalAccessEnabled: data.portalAccessEnabled !== false && data.status !== 'SUSPENDED' && data.accountStatus !== 'SUSPENDED',
          studentType,
          createdAt: data.createdAt || data.timestamp || null,
          firebaseUid: data.firebaseUid || data.userId || (defaultSource === 'users' ? id : undefined),
          selectedProgramIds: Array.from(
            new Set(
              [
                ...(Array.isArray(data.selectedProgramIds) ? data.selectedProgramIds : []),
                ...(Array.isArray(data.assignedTrackIds) ? data.assignedTrackIds : []),
                ...(Array.isArray(data.assignedProgramIds) ? data.assignedProgramIds : []),
                ...(Array.isArray(data.enrolledProgramIds) ? data.enrolledProgramIds : []),
                data.programId,
                data.assignedProgramId,
                data.approvedProgramId,
              ]
                .map((x: unknown) => String(x || '').trim())
                .filter(Boolean)
            )
          ),
          assignedProgramIds: Array.isArray(data.assignedProgramIds) ? data.assignedProgramIds : Array.isArray(data.assignedTrackIds) ? data.assignedTrackIds : [],
          optionalProgramIds: Array.isArray(data.optionalProgramIds) ? data.optionalProgramIds : [],
          pathwayStatus: data.pathwayStatus || ((Array.isArray(data.selectedProgramIds) && data.selectedProgramIds.length > 0) || (Array.isArray(data.assignedTrackIds) && data.assignedTrackIds.length > 0) || data.programId || data.assignedProgramId ? 'CONFIGURED' : 'PENDING_PROGRAMME_CONFIRMATION'),
          deliveryType: data.deliveryType || 'PUBLIC_GROUP',
          agreedFee: typeof data.agreedFee === 'number' ? data.agreedFee : undefined,
          codingLabAccessOverride: data.codingLabAccessOverride || null,
        };
      };

      const normStr = (v: unknown) => String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');
      const findMatchingStudentKey = (candidate: UnifiedStudent, rawDocId: string, rawData: any): string | null => {
        if (studentMap.has(rawDocId)) return rawDocId;
        const sDocId = String(rawData?.studentDocId || rawData?.studentId || '').trim();
        if (sDocId && studentMap.has(sDocId)) return sDocId;

        const cUid = String(candidate.firebaseUid || rawData?.firebaseUid || rawData?.userId || '').trim();
        const cUname = normStr(rawData?.username || rawData?.studentUsername || '');
        const cEmail = normStr(candidate.email);
        const cName = normStr(rawData?.fullName || rawData?.studentName || rawData?.name || rawData?.displayName || '');
        const cSchool = normStr(candidate.schoolId);

        for (const [key, s] of studentMap.entries()) {
          if (cUid && (s.firebaseUid === cUid || key === cUid)) return key;
          if (sDocId && s.id === sDocId) return key;
          if (cUname && normStr(s.username) === cUname) return key;
          if (cEmail && normStr(s.email) === cEmail) return key;
          if (cName && cName !== 'student' && normStr(s.fullName) === cName) {
            if (!cSchool || !normStr(s.schoolId) || normStr(s.schoolId) === cSchool) {
              return key;
            }
          }
        }
        return null;
      };

      // 1. Process `students` collection
      studentsSnap.docs.forEach((d: any) => {
        const raw = d.data() || {};
        const hasIdentity = Boolean(raw.fullName || raw.studentName || raw.name || raw.username);
        if (!hasIdentity) return;
        const student: UnifiedStudent = { ...normalizeStudent(d, 'students'), studentsDocId: d.id };
        const existingKey = findMatchingStudentKey(student, d.id, raw);
        if (existingKey) {
          const prev = studentMap.get(existingKey)!;
          studentMap.set(existingKey, {
            ...student,
            ...prev,
            id: existingKey,
            studentsDocId: prev.studentsDocId || d.id,
            firebaseUid: prev.firebaseUid || student.firebaseUid,
            accessCode: prev.accessCode || student.accessCode,
          });
        } else {
          studentMap.set(d.id, student);
        }
      });

      // 2. Process `individualStudents` collection
      individualStudentsSnap.docs.forEach((d: any) => {
        const raw = d.data() || {};
        const hasIdentity = Boolean(raw.fullName || raw.studentName || raw.name || raw.username);
        if (!hasIdentity) return;
        const student: UnifiedStudent = { ...normalizeStudent(d, 'individualStudents'), individualStudentDocId: d.id };
        const existingKey = findMatchingStudentKey(student, d.id, raw);
        if (existingKey) {
          const prev = studentMap.get(existingKey)!;
          const mergedAssignedTutors =
            (Array.isArray(student.assignedTutors) && student.assignedTutors.length > 0
              ? student.assignedTutors
              : prev.assignedTutors) || [];
          studentMap.set(existingKey, {
            ...prev,
            ...student,
            id: existingKey,
            docSource: prev.docSource,
            studentsDocId: prev.studentsDocId,
            individualStudentDocId: d.id,
            tutorId: student.tutorId || prev.tutorId,
            tutorName: student.tutorName || prev.tutorName,
            tutorEmail: student.tutorEmail || prev.tutorEmail,
            assignedTutors: mergedAssignedTutors,
            firebaseUid: student.firebaseUid || prev.firebaseUid,
            accessCode: student.accessCode || prev.accessCode,
            email: student.email || prev.email,
            codingLabAccessOverride: pickLatestStudentCodingLabOverride(
              prev.codingLabAccessOverride,
              student.codingLabAccessOverride
            ),
            selectedProgramIds: Array.from(
              new Set([...(prev.selectedProgramIds || []), ...(student.selectedProgramIds || [])].filter(Boolean))
            ),
            assignedProgramIds: Array.from(
              new Set([...(prev.assignedProgramIds || []), ...(student.assignedProgramIds || [])].filter(Boolean))
            ),
          });
        } else {
          studentMap.set(d.id, student);
        }
      });

      // 3. Process `users` collection for student roles
      usersSnap.docs.forEach((d: any) => {
        const u = d.data() || {};
        const role = String(u.role || '').toUpperCase();
        if (role === 'STUDENT' || role === 'CADET' || u.isStudent || u.studentProfile) {
          const student = normalizeStudent(d, 'users');
          const existingKey = findMatchingStudentKey(student, d.id, u);
          if (existingKey) {
            const prev = studentMap.get(existingKey)!;
            studentMap.set(existingKey, {
              ...prev,
              firebaseUid: d.id,
              email: prev.email || student.email,
              schoolId: prev.schoolId || student.schoolId,
              schoolName: prev.schoolName || student.schoolName,
              codingLabAccessOverride: pickLatestStudentCodingLabOverride(
                prev.codingLabAccessOverride,
                student.codingLabAccessOverride
              ),
              selectedProgramIds: Array.from(
                new Set([...(prev.selectedProgramIds || []), ...(student.selectedProgramIds || [])].filter(Boolean))
              ),
              assignedProgramIds: Array.from(
                new Set([...(prev.assignedProgramIds || []), ...(student.assignedProgramIds || [])].filter(Boolean))
              ),
            });
          } else if (u.fullName || u.studentName || u.name || u.username) {
            studentMap.set(d.id, student);
          }
        }
      });

      // 4. Process parent enrolled children if present (only when not already represented in studentMap)
      parentsSnap.docs.forEach((d: any) => {
        const p = d.data() || {};
        if (Array.isArray(p.children)) {
          p.children.forEach((child: any, idx: number) => {
            const childName = String(child.name || child.fullName || '').trim();
            if (!childName) return;
            const childId = child.id || `${d.id}_child_${idx}`;
            const draftChild: UnifiedStudent = {
              id: childId,
              docSource: 'students',
              fullName: childName,
              username: child.username || (child.email ? child.email.split('@')[0] : `child_${idx + 1}`),
              email: child.email || '',
              class: formatNormalizedClassDisplay(child.class || child.grade, 'Grade 1'),
              grade: formatNormalizedClassDisplay(child.grade || child.class, 'Grade 1'),
              track: child.track || child.program || '',
              subjects: Array.isArray(child.subjects) ? child.subjects.join(', ') : (child.subjects || 'Coding, Mathematics'),
              schoolId: child.schoolId || '',
              schoolName: child.schoolName || '',
              parentId: d.id,
              parentName: p.name || p.fullName || '',
              parentEmail: p.email || '',
              parentPhone: p.phone || '',
              tutorId: child.tutorId || '',
              tutorName: child.tutorName || '',
              tutorEmail: child.tutorEmail || '',
              accountStatus: 'ACTIVE',
              accessCode: child.accessCode || '',
              portalAccessEnabled: true,
              studentType: 'parent',
              createdAt: child.createdAt || p.createdAt || null
            };
            const existingKey = findMatchingStudentKey(draftChild, childId, child);
            if (existingKey) {
              const prev = studentMap.get(existingKey)!;
              studentMap.set(existingKey, {
                ...prev,
                parentId: prev.parentId || d.id,
                parentName: prev.parentName || p.name || p.fullName || '',
                parentEmail: prev.parentEmail || p.email || '',
                parentPhone: prev.parentPhone || p.phone || '',
              });
            } else {
              studentMap.set(childId, draftChild);
            }
          });
        }
      });

      const aggregatedList = Array.from(studentMap.values());
      aggregatedList.sort((a, b) => {
        const timeA = a.createdAt?.toDate ? a.createdAt.toDate().getTime() : (a.createdAt ? new Date(a.createdAt).getTime() : 0);
        const timeB = b.createdAt?.toDate ? b.createdAt.toDate().getTime() : (b.createdAt ? new Date(b.createdAt).getTime() : 0);
        if (timeA !== timeB) return timeB - timeA;
        return a.fullName.localeCompare(b.fullName);
      });

      setStudents(aggregatedList);

      // Activate student access codes in the zero-PII SHA-256 login directory (once per session by default)
      if (aggregatedList.length > 0 && auth.currentUser) {
        const indexBatch = aggregatedList.map((st) => ({
          id: st.studentsDocId || st.individualStudentDocId || st.id,
          data: {
            username: st.username,
            fullName: st.fullName,
            email: st.email,
            schoolId: st.schoolId,
            parentId: st.parentId,
            isIndependent: st.studentType === 'personal',
            accessCode: st.accessCode,
            accessCodeHash: st.accessCodeHash,
            portalAccessEnabled: st.portalAccessEnabled,
            accountStatus: st.accountStatus,
          },
        }));
        void syncStudentsBatchToAccessIndexDetailed(db, indexBatch, {
          force: forceIndexSync,
          standbyDb: getStandbyFirestore(),
        }).then((res) => {
          if (forceIndexSync) {
            if (res.permissionDenied) {
              toast.error('Access directory sync was denied by Firestore rules. Please deploy firestore.rules.');
            } else if (res.synced > 0) {
              toast.success(`Activated ${res.synced} student access code${res.synced === 1 ? '' : 's'} in the login directory.`);
            } else {
              toast.success('Student directory and access codes are up to date.');
            }
          }
        });
      }
    } catch (error) {
      console.error('Unified student operations load error:', error);
      toast.error(error instanceof Error ? error.message : 'Unable to synchronize student directory.');
      setStudents([]);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadAllData();
  }, [loadAllData]);

  const schoolGroups = useMemo(() => {
    const map = new Map<string, { id: string; name: string; students: UnifiedStudent[] }>();
    schools.forEach(s => map.set(s.id, { id: s.id, name: s.name, students: [] }));
    students.filter(s => s.studentType === 'school' && s.schoolId).forEach(s => {
      const existing = map.get(s.schoolId);
      if (existing) existing.students.push(s);
      else map.set(s.schoolId, { id: s.schoolId, name: s.schoolName || s.schoolId, students: [s] });
    });
    return Array.from(map.values()).filter(s => s.students.length > 0).sort((a,b) => a.name.localeCompare(b.name));
  }, [schools, students]);

  const privateStudents = useMemo(() => students.filter(s => s.studentType === 'personal' || s.studentType === 'parent'), [students]);

  // Multi-Criteria Filtering
  const filteredStudents = useMemo(() => {
    return students.filter(student => {
      // Type Filter
      if (typeFilter !== 'all' && student.studentType !== typeFilter) {
        return false;
      }

      // School Filter
      if (schoolFilter !== 'all') {
        if (student.schoolId !== schoolFilter) return false;
      }

      // Status Filter
      if (statusFilter !== 'all') {
        const isSuspended = ['SUSPENDED', 'BANNED', 'DISABLED'].includes(student.accountStatus.toUpperCase());
        if (statusFilter === 'active' && isSuspended) return false;
        if (statusFilter === 'suspended' && !isSuspended) return false;
      }

      // Tutor Filter
      if (tutorFilter !== 'all') {
        if (tutorFilter === 'unassigned' && student.tutorId) return false;
        if (tutorFilter === 'assigned' && !student.tutorId) return false;
        if (tutorFilter !== 'assigned' && tutorFilter !== 'unassigned' && student.tutorId !== tutorFilter) return false;
      }

      // Search Query
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const matches = [
          student.fullName,
          student.username,
          student.email,
          student.class,
          student.grade,
          student.track,
          student.schoolName,
          student.parentName,
          student.parentEmail,
          student.tutorName,
          student.subjects
        ].some(val => String(val || '').toLowerCase().includes(q));
        if (!matches) return false;
      }

      return true;
    });
  }, [students, typeFilter, schoolFilter, statusFilter, tutorFilter, search]);

  // Statistics Counts
  const stats = useMemo(() => {
    return {
      total: students.length,
      personal: students.filter(s => s.studentType === 'personal').length,
      parent: students.filter(s => s.studentType === 'parent').length,
      school: students.filter(s => s.studentType === 'school').length,
      active: students.filter(s => !['SUSPENDED', 'BANNED', 'DISABLED'].includes(s.accountStatus.toUpperCase())).length
    };
  }, [students]);

  // Action: Create / Onboard Student
  const handleCreateStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.fullName.trim() || !form.username.trim()) {
      toast.error('Student full name and username are required.');
      return;
    }

    setSaving(true);
    try {
      const subjectsArray = form.subjects.split(',').map(s => s.trim()).filter(Boolean);
      const cleanUsername = normalizeUsername(form.username);
      if (cleanUsername.length < 3 || cleanUsername.length > 30) {
        toast.error('Username must be between 3 and 30 characters.');
        setSaving(false);
        return;
      }

      // Enforce global username uniqueness across the entire portal
      const usernameCheck = await checkUsernameAvailability(cleanUsername);
      if (!usernameCheck.available) {
        toast.error(usernameCheck.reason || `The username "${cleanUsername}" is already taken. Please pick another username.`);
        setSaving(false);
        return;
      }

      const generatedCode = form.accessCode.trim().toUpperCase() || `CADET-${Math.random().toString(36).substring(2, 6).toUpperCase()}-${Math.floor(100 + Math.random() * 900)}`;

      // 1. Try server backend endpoint if available
      try {
        const idToken = await getAuthToken();
        const resp = await fetch('/api/admin-student-onboard', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
          body: JSON.stringify({
            fullName: form.fullName.trim(),
            username: cleanUsername,
            email: form.email.trim() || undefined,
            class: resolveStudentEducationStage(form.className, {
              isIndependent: form.studentType === 'personal',
              fallback: form.studentType === 'personal' ? 'University / Undergraduate' : 'Grade 1',
            }),
            track: form.track.trim() || '',
            subjects: subjectsArray,
            schoolId: form.studentType === 'school' ? form.schoolId : undefined,
            parentId: form.studentType === 'parent' ? form.parentId : undefined,
            tutorId: form.tutorId || undefined,
            accessCode: generatedCode
          })
        });

        if (resp.ok) {
          const result = await resp.json();
          await claimGlobalUsername(cleanUsername, {
            uid: result.student?.id || cleanUsername,
            docId: result.student?.id || cleanUsername,
            role: 'STUDENT',
            email: form.email.trim().toLowerCase(),
            name: form.fullName.trim(),
          });
          setCredentials({
            fullName: result.student.fullName,
            username: result.credentials.username,
            accessCode: result.credentials.accessCode,
            portal: result.credentials.portal || '/portal/student',
            email: form.email.trim()
          });
          toast.success('Student onboarded with official portal access pack!');
          setShowCreate(false);
          resetForm();
          await loadAllData();
          return;
        }
      } catch (backendErr) {
        console.warn('Backend student onboard fallback to Firestore client write:', backendErr);
      }

      // 2. Client-side Firestore creation
      const studentDocRef = doc(collection(db, 'individualStudents'));
      const now = new Date();
      const schoolObj = schools.find(s => s.id === form.schoolId);
      const parentObj = parents.find(p => p.id === form.parentId);
      const tutorObj = tutors.find(t => t.id === form.tutorId);

      let accessCodeHash = '';
      try {
        const msgBuffer = new TextEncoder().encode(generatedCode.toUpperCase());
        const hashBuffer = await crypto.subtle.digest('SHA-256', msgBuffer);
        accessCodeHash = Array.from(new Uint8Array(hashBuffer)).map(b => b.toString(16).padStart(2, '0')).join('');
      } catch {
        accessCodeHash = generatedCode.toLowerCase();
      }

      const canonicalStudentClass = resolveStudentEducationStage(form.className, {
        isIndependent: form.studentType === 'personal',
        fallback: form.studentType === 'personal' ? 'University / Undergraduate' : 'Grade 1',
      });
      const scope = resolveEnrolmentScope(form.selectedProgramIds, programsMap, {
        optionalProgramIds: form.optionalProgramIds,
      });
      const selectedTitles = scope.selectedNodes.map((n) => n.title);
      const assignedUnitIds = scope.assignedLearningUnits.map((u) => u.id);
      const assignedUnitTitles = scope.assignedLearningUnits.map((u) => u.title);
      const rootIds = scope.enrolledRootPrograms.map((r) => r.id);
      const hasExplicitPathway =
        scope.selectedNodes.length > 0 || Boolean(form.track.trim());
      const pathwayStatus = hasExplicitPathway
        ? 'CONFIGURED'
        : 'PENDING_PROGRAMME_CONFIRMATION';
      const resolvedTrackLabel =
        selectedTitles.length > 0
          ? selectedTitles.join(', ')
          : form.track.trim() || 'Pending Programme Confirmation';
      const resolvedSubjects =
        subjectsArray.length > 0
          ? subjectsArray
          : assignedUnitTitles.slice(0, 10);

      const payload = {
        fullName: form.fullName.trim(),
        studentName: form.fullName.trim(),
        username: cleanUsername,
        email: form.email.trim() || null,
        class: canonicalStudentClass,
        grade: canonicalStudentClass,
        track: resolvedTrackLabel,
        pathwayStatus,
        selectedProgramIds: scope.selectedNodes.map((n) => n.id),
        assignedProgramIds: assignedUnitIds,
        assignedTrackIds: scope.selectedNodes.map((n) => n.id),
        enrolledRootProgramIds: rootIds,
        enrolledSeriesIds: scope.enrolledSeriesIds,
        optionalProgramIds: form.optionalProgramIds,
        enrolledPrograms: selectedTitles,
        programId: scope.selectedNodes[0]?.id || null,
        programName: selectedTitles[0] || null,
        deliveryType: form.deliveryType,
        agreedFee: form.agreedFee,
        subjects: resolvedSubjects,
        schoolId: form.studentType === 'school' ? form.schoolId : null,
        schoolName: form.studentType === 'school' ? (schoolObj?.name || form.schoolId) : null,
        parentId: form.studentType === 'parent' ? form.parentId : null,
        parentUid: form.studentType === 'parent' ? form.parentId : null,
        parentUserId: form.studentType === 'parent' ? form.parentId : null,
        guardianId: form.studentType === 'parent' ? form.parentId : null,
        parentName: form.studentType === 'parent' ? (parentObj?.name || null) : null,
        guardianName: form.studentType === 'parent' ? (parentObj?.name || null) : null,
        parentEmail: form.studentType === 'parent' ? (parentObj?.email ? parentObj.email.toLowerCase().trim() : null) : null,
        guardianEmail: form.studentType === 'parent' ? (parentObj?.email ? parentObj.email.toLowerCase().trim() : null) : null,
        managedByParent: form.studentType === 'parent',
        parentCanMonitor: form.studentType === 'parent',
        parentCanPayOutsideServices: form.studentType === 'parent',
        unlinkedFromParent: false,
        isIndependent: form.studentType === 'personal',
        registrationType: form.studentType === 'parent' ? 'parent' : form.studentType === 'school' ? 'school' : 'individual',
        tutorId: form.tutorId || null,
        tutorName: tutorObj?.name || null,
        tutorEmail: tutorObj?.email ? tutorObj.email.toLowerCase().trim() : null,
        assignedTutorId: form.tutorId || null,
        assignedStaffId: form.tutorId || null,
        staffId: form.tutorId || null,
        instructorId: form.tutorId || null,
        assignedTutorIds: form.tutorId
          ? Array.from(new Set([form.tutorId, ...(tutorObj?.aliasIds || [])].filter(Boolean)))
          : [],
        assignedTutorEmails: tutorObj?.email ? [tutorObj.email.toLowerCase().trim()] : [],
        assignedTutors: form.tutorId && tutorObj
          ? [{
              tutorId: form.tutorId,
              tutorName: tutorObj.name,
              tutorEmail: tutorObj.email.toLowerCase().trim(),
              role: 'Lead Mentor',
              trackOrSubject: resolvedTrackLabel,
            }]
          : [],
        accessCode: generatedCode,
        passcode: generatedCode,
        code: generatedCode,
        accessCodeHash,
        portalAccessEnabled: true,
        accountStatus: 'ACTIVE',
        status: 'ACTIVE',
        source: form.studentType === 'school' ? 'school_onboarding' : form.studentType === 'parent' ? 'parent_enrollment' : 'admin_direct',
        createdAt: now,
        updatedAt: now
      };

      const standbyDb = getStandbyFirestore();
      const userDocPayload = {
        uid: studentDocRef.id,
        studentDocId: studentDocRef.id,
        name: form.fullName.trim(),
        fullName: form.fullName.trim(),
        username: cleanUsername,
        role: 'STUDENT',
        pathwayStatus,
        selectedProgramIds: scope.selectedNodes.map((n) => n.id),
        assignedProgramIds: assignedUnitIds,
        assignedTrackIds: scope.selectedNodes.map((n) => n.id),
        enrolledRootProgramIds: rootIds,
        enrolledSeriesIds: scope.enrolledSeriesIds,
        optionalProgramIds: form.optionalProgramIds,
        enrolledPrograms: selectedTitles,
        deliveryType: form.deliveryType,
        schoolId: form.studentType === 'school' ? form.schoolId : null,
        schoolName: form.studentType === 'school' ? (schoolObj?.name || form.schoolId) : null,
        parentId: form.studentType === 'parent' ? form.parentId : null,
        parentUid: form.studentType === 'parent' ? form.parentId : null,
        parentUserId: form.studentType === 'parent' ? form.parentId : null,
        guardianId: form.studentType === 'parent' ? form.parentId : null,
        parentEmail: form.studentType === 'parent' ? (parentObj?.email ? parentObj.email.toLowerCase().trim() : null) : null,
        guardianEmail: form.studentType === 'parent' ? (parentObj?.email ? parentObj.email.toLowerCase().trim() : null) : null,
        unlinkedFromParent: false,
        isIndependent: form.studentType === 'personal',
        registrationType: form.studentType === 'parent' ? 'parent' : form.studentType === 'school' ? 'school' : 'individual',
        class: canonicalStudentClass,
        grade: canonicalStudentClass,
        accessCode: generatedCode,
        accessCodeHash,
        portalAccessEnabled: true,
        accountStatus: 'ACTIVE',
        status: 'ACTIVE',
        createdAt: now,
        updatedAt: now
      };
      const writes: Promise<any>[] = [
        setDoc(studentDocRef, payload, { merge: true }),
        setDoc(doc(db, 'students', studentDocRef.id), payload, { merge: true }),
        setDoc(doc(db, 'users', studentDocRef.id), userDocPayload, { merge: true }),
        setDoc(doc(standbyDb, 'individualStudents', studentDocRef.id), payload, { merge: true }).catch(() => null),
        setDoc(doc(standbyDb, 'students', studentDocRef.id), payload, { merge: true }).catch(() => null),
        setDoc(doc(standbyDb, 'users', studentDocRef.id), userDocPayload, { merge: true }).catch(() => null),
        claimGlobalUsername(cleanUsername, {
          uid: studentDocRef.id,
          docId: studentDocRef.id,
          role: 'STUDENT',
          email: form.email.trim().toLowerCase(),
          name: form.fullName.trim(),
        }),
        syncStudentAccessIndexEntryAcrossDbs(db, standbyDb, studentDocRef.id, payload),
      ];
      if (form.studentType === 'parent' && form.parentId) {
        const parentArrayPatch = {
          children: arrayUnion(studentDocRef.id),
          linkedStudentIds: arrayUnion(studentDocRef.id),
          linkedStudentUids: arrayUnion(studentDocRef.id),
          studentIds: arrayUnion(studentDocRef.id),
          updatedAt: now,
        };
        writes.push(
          setDoc(doc(db, 'parents', form.parentId), parentArrayPatch, { merge: true }),
          setDoc(doc(db, 'users', form.parentId), parentArrayPatch, { merge: true }),
          setDoc(doc(standbyDb, 'parents', form.parentId), parentArrayPatch, { merge: true }).catch(() => null),
          setDoc(doc(standbyDb, 'users', form.parentId), parentArrayPatch, { merge: true }).catch(() => null)
        );
      }
      await Promise.all(writes);

      // Record any Prior-Learning Recognitions verified during onboarding
      if (form.priorRecognisedProgramIds.length > 0) {
        const actorUid = auth.currentUser?.uid || 'admin';
        const actorName = auth.currentUser?.displayName || auth.currentUser?.email || 'Administrator';
        for (const priorId of form.priorRecognisedProgramIds) {
          const prog = programsMap.get(priorId);
          if (prog) {
            await submitPriorLearningRecognition({
              studentId: studentDocRef.id,
              studentName: form.fullName.trim(),
              program: prog,
              programsMap,
              recognitionType: 'PRIOR_COMPLETION',
              evidenceReference: 'Verified during administrator student onboarding',
              verificationNotes: 'Approved by administrator during initial pathway configuration.',
              actorUid,
              actorName,
              actorRole: 'ADMIN',
              approveImmediately: true,
            }).catch(() => null);
          }
        }
      }

      setCredentials({
        fullName: form.fullName.trim(),
        username: cleanUsername,
        accessCode: generatedCode,
        portal: '/portal/student',
        email: form.email.trim()
      });

      toast.success(`Student "${form.fullName}" added successfully.`);
      setShowCreate(false);
      resetForm();
      await loadAllData();
    } catch (err: any) {
      console.error(err);
      toast.error('Failed to create student: ' + (err.message || 'Unknown error'));
    } finally {
      setSaving(false);
    }
  };

  const resetForm = () => {
    setForm({
      studentType: 'personal',
      fullName: '',
      username: '',
      email: '',
      className: 'Grade 1',
      track: '',
      subjects: '',
      selectedProgramIds: [],
      optionalProgramIds: [],
      priorRecognisedProgramIds: [],
      deliveryType: 'PUBLIC_GROUP',
      agreedFee: 35000,
      schoolId: '',
      parentId: '',
      tutorId: '',
      accessCode: ''
    });
  };

  // Action: Issue / Re-issue or Set Custom Access Code
  const issueCredentials = async (student: UnifiedStudent, customCode?: string, showPackModal = true) => {
    const trimmedCustom = String(customCode || '').trim().toUpperCase();
    if (customCode !== undefined && trimmedCustom.length < 4) {
      toast.error('Access code must be at least 4 characters long.');
      return;
    }

    setSaving(true);
    setSavingAccessCode(true);
    try {
      const nextCode =
        trimmedCustom ||
        `CADET-${Math.random().toString(36).substring(2, 6).toUpperCase()}-${Math.floor(100 + Math.random() * 900)}`;

      let accessCodeHash = '';
      try {
        const msgBuffer = new TextEncoder().encode(nextCode.toUpperCase());
        const hashBuffer = await crypto.subtle.digest('SHA-256', msgBuffer);
        accessCodeHash = Array.from(new Uint8Array(hashBuffer)).map(b => b.toString(16).padStart(2, '0')).join('');
      } catch {
        accessCodeHash = nextCode.toLowerCase();
      }

      const updatePayload = {
        accessCode: nextCode,
        passcode: nextCode,
        code: nextCode,
        accessCodeHash,
        portalAccessEnabled: true,
        accountStatus: 'ACTIVE',
        status: 'ACTIVE',
        credentialIssuedAt: new Date().toISOString(),
        updatedAt: serverTimestamp()
      };

      // Update ONLY the student's existing authoritative record(s) to avoid phantom docs and quota waste
      const writeOps: Promise<unknown>[] = [];
      const standbyDb = getStandbyFirestore();
      const targetStdId = student.studentsDocId || (student.docSource === 'students' ? student.id : '');
      const targetIndId = student.individualStudentDocId || (student.docSource === 'individualStudents' ? student.id : '');

      if (targetStdId) {
        writeOps.push(setDoc(doc(db, 'students', targetStdId), updatePayload, { merge: true }));
        if (standbyDb && standbyDb !== db) {
          writeOps.push(setDoc(doc(standbyDb, 'students', targetStdId), updatePayload, { merge: true }).catch(() => null));
        }
      }
      if (targetIndId) {
        writeOps.push(setDoc(doc(db, 'individualStudents', targetIndId), updatePayload, { merge: true }));
        if (standbyDb && standbyDb !== db) {
          writeOps.push(setDoc(doc(standbyDb, 'individualStudents', targetIndId), updatePayload, { merge: true }).catch(() => null));
        }
      }
      if (!targetStdId && !targetIndId) {
        const fallbackColl = student.studentType === 'personal' ? 'individualStudents' : 'students';
        writeOps.push(setDoc(doc(db, fallbackColl, student.id), updatePayload, { merge: true }));
        if (standbyDb && standbyDb !== db) {
          writeOps.push(setDoc(doc(standbyDb, fallbackColl, student.id), updatePayload, { merge: true }).catch(() => null));
        }
      }
      if (student.firebaseUid) {
        writeOps.push(setDoc(doc(db, 'users', student.firebaseUid), updatePayload, { merge: true }).catch(() => null));
        if (standbyDb && standbyDb !== db) {
          writeOps.push(setDoc(doc(standbyDb, 'users', student.firebaseUid), updatePayload, { merge: true }).catch(() => null));
        }
      }

      const indexDocId = targetStdId || targetIndId || student.id;
      const indexPayload = {
        ...updatePayload,
        username: student.username,
        fullName: student.fullName,
        email: student.email,
        schoolId: student.schoolId,
        parentId: student.parentId,
        isIndependent: student.studentType === 'personal',
      };
      const builtNextIndex = await buildStudentAccessIndexEntry(indexDocId, indexPayload);
      const keepHashes = builtNextIndex?.codeHashes || [];

      if (student.accessCode || student.accessCodeHash) {
        const prevIndexData = {
          id: indexDocId,
          username: student.username,
          fullName: student.fullName,
          email: student.email,
          schoolId: student.schoolId,
          parentId: student.parentId,
          isIndependent: student.studentType === 'personal',
          accessCode: student.accessCode,
          accessCodeHash: student.accessCodeHash,
        };
        writeOps.push(invalidateStudentAccessIndexHashes(db, prevIndexData, keepHashes).catch(() => 0));
        if (standbyDb && standbyDb !== db) {
          writeOps.push(invalidateStudentAccessIndexHashes(standbyDb, prevIndexData, keepHashes).catch(() => 0));
        }
      }

      writeOps.push(
        syncStudentAccessIndexEntryAcrossDbs(db, standbyDb, indexDocId, indexPayload)
      );

      await Promise.all(writeOps);

      // Update local state immediately (no expensive full 9-collection reload needed)
      const applyLocalCode = (item: UnifiedStudent): UnifiedStudent =>
        item.id === student.id
          ? {
              ...item,
              accessCode: nextCode,
              accessCodeHash,
              portalAccessEnabled: true,
              accountStatus: 'ACTIVE',
            }
          : item;

      setStudents((prev) => prev.map(applyLocalCode));
      setManagingStudent((prev) => (prev ? applyLocalCode(prev) : null));
      setInspectedStudent((prev) => (prev ? applyLocalCode(prev) : null));
      setEditingAccessCode(false);
      setAccessCodeDraft('');

      if (showPackModal) {
        setCredentials({
          fullName: student.fullName,
          username: student.username,
          accessCode: nextCode,
          portal: '/portal',
          email: student.email
        });
      }

      toast.success(
        trimmedCustom
          ? `Access code updated to ${nextCode} for ${student.fullName}.`
          : `New Access Pack (${nextCode}) generated for ${student.fullName}!`
      );
    } catch (err: any) {
      toast.error('Could not update access code: ' + (err?.message || 'Please try again.'));
    } finally {
      setSaving(false);
      setSavingAccessCode(false);
    }
  };

  // Action: Open Assign Mentor Modal
  const openAssignMentorModal = (student: UnifiedStudent) => {
    setAssigningTutorStudent(student);
    if (Array.isArray(student.assignedTutors) && student.assignedTutors.length > 0) {
      setSelectedTutorsList(student.assignedTutors);
    } else if (student.tutorId) {
      setSelectedTutorsList([{
        tutorId: student.tutorId,
        tutorName: student.tutorName || 'Assigned Mentor',
        tutorEmail: student.tutorEmail || '',
        role: 'Lead Mentor',
        trackOrSubject: student.track || 'General'
      }]);
    } else {
      setSelectedTutorsList([]);
    }
    setNewMentorDraft({ tutorId: '', role: 'Lead Mentor', trackOrSubject: student.track || '' });
  };

  // Helper: Add mentor to list
  const handleAddMentorToStudent = () => {
    if (!newMentorDraft.tutorId) {
      toast.error('Please select a faculty mentor to add.');
      return;
    }
    const foundTutor = tutors.find(t => t.id === newMentorDraft.tutorId);
    if (!foundTutor) return;

    if (selectedTutorsList.some(item => item.tutorId === newMentorDraft.tutorId)) {
      toast.error('This mentor is already in the assigned list.');
      return;
    }

    const newMentorEntry: AssignedStudentTutor = {
      tutorId: foundTutor.id,
      tutorName: foundTutor.name,
      tutorEmail: foundTutor.email,
      role: newMentorDraft.role || 'Lead Mentor',
      trackOrSubject: newMentorDraft.trackOrSubject || assigningTutorStudent?.track || ''
    };

    setSelectedTutorsList([...selectedTutorsList, newMentorEntry]);
    setNewMentorDraft({ tutorId: '', role: 'Lead Mentor', trackOrSubject: '' });
  };

  // Helper: Remove mentor from list
  const handleRemoveMentorFromStudent = (tutorId: string) => {
    setSelectedTutorsList(selectedTutorsList.filter(item => item.tutorId !== tutorId));
  };

  // Action: Save Multi-Tutor Mentorship Assignment
  const handleAssignTutor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assigningTutorStudent) return;
    setSaving(true);
    try {
      // Auto-include any mentor currently selected in the dropdown even if admin clicked Save directly
      let finalTutorsList = [...selectedTutorsList];
      if (newMentorDraft.tutorId) {
        const draftTutor = tutors.find(
          (t) => t.id === newMentorDraft.tutorId || t.aliasIds?.includes(newMentorDraft.tutorId)
        );
        if (draftTutor && !finalTutorsList.some((item) => item.tutorId === draftTutor.id)) {
          finalTutorsList.push({
            tutorId: draftTutor.id,
            tutorName: draftTutor.name,
            tutorEmail: draftTutor.email,
            role: newMentorDraft.role || 'Lead Mentor',
            trackOrSubject: newMentorDraft.trackOrSubject || assigningTutorStudent.track || '',
          });
        }
      }

      // Normalize every mentor entry to canonical Auth UID and collect all alias IDs + lowercase emails
      const allTutorIds = new Set<string>();
      const allTutorEmails = new Set<string>();
      finalTutorsList = finalTutorsList.map((entry) => {
        const matchedTutor = tutors.find(
          (t) =>
            t.id === entry.tutorId ||
            t.aliasIds?.includes(entry.tutorId) ||
            (entry.tutorEmail && t.email.toLowerCase() === entry.tutorEmail.toLowerCase())
        );
        const canonicalId = matchedTutor?.id || entry.tutorId;
        const resolvedEmail = (matchedTutor?.email || entry.tutorEmail || '').trim().toLowerCase();
        if (canonicalId) allTutorIds.add(canonicalId);
        if (entry.tutorId) allTutorIds.add(entry.tutorId);
        matchedTutor?.aliasIds?.forEach((a) => {
          if (a) allTutorIds.add(a);
        });
        if (resolvedEmail) allTutorEmails.add(resolvedEmail);
        return {
          ...entry,
          tutorId: canonicalId,
          tutorName: matchedTutor?.name || entry.tutorName,
          tutorEmail: resolvedEmail,
        };
      });

      const primaryTutor = finalTutorsList[0] || null;
      const tId = primaryTutor ? primaryTutor.tutorId : null;
      const tName = primaryTutor ? primaryTutor.tutorName : null;
      const tEmail = primaryTutor ? (primaryTutor.tutorEmail ? primaryTutor.tutorEmail.toLowerCase().trim() : null) : null;

      const assignmentPayload = {
        assignedTutors: finalTutorsList,
        assignedTutorIds: Array.from(allTutorIds),
        assignedTutorEmails: Array.from(allTutorEmails),
        tutorId: tId,
        tutorName: tName,
        tutorEmail: tEmail,
        assignedTutorId: tId,
        assignedStaffId: tId,
        staffId: tId,
        instructorId: tId,
        updatedAt: serverTimestamp(),
      };

      const writes: Promise<unknown>[] = [];
      if (assigningTutorStudent.studentsDocId) {
        writes.push(
          setDoc(doc(db, 'students', assigningTutorStudent.studentsDocId), assignmentPayload, { merge: true })
        );
      }
      if (assigningTutorStudent.individualStudentDocId) {
        writes.push(
          setDoc(
            doc(db, 'individualStudents', assigningTutorStudent.individualStudentDocId),
            assignmentPayload,
            { merge: true }
          )
        );
      }
      // If the student originated only from `users` or a non-canonical record, ensure an `individualStudents` doc exists
      if (!assigningTutorStudent.studentsDocId && !assigningTutorStudent.individualStudentDocId) {
        const targetCol = assigningTutorStudent.docSource === 'students' ? 'students' : 'individualStudents';
        writes.push(
          setDoc(
            doc(db, targetCol, assigningTutorStudent.id),
            {
              fullName: assigningTutorStudent.fullName,
              studentName: assigningTutorStudent.fullName,
              username: assigningTutorStudent.username || '',
              email: assigningTutorStudent.email || '',
              class: assigningTutorStudent.class || 'Grade 1',
              grade: assigningTutorStudent.grade || assigningTutorStudent.class || 'Grade 1',
              schoolId: assigningTutorStudent.schoolId || null,
              schoolName: assigningTutorStudent.schoolName || null,
              parentId: assigningTutorStudent.parentId || null,
              firebaseUid: assigningTutorStudent.firebaseUid || null,
              ...assignmentPayload,
            },
            { merge: true }
          )
        );
      }

      // Also update user doc if UID exists
      if (assigningTutorStudent.firebaseUid) {
        writes.push(
          updateDoc(doc(db, 'users', assigningTutorStudent.firebaseUid), assignmentPayload).catch(() => undefined)
        );
      }

      await Promise.all(writes);

      toast.success(
        finalTutorsList.length > 0
          ? `Assigned ${finalTutorsList.length} mentor(s) to ${assigningTutorStudent.fullName}.`
          : `Unassigned mentors from ${assigningTutorStudent.fullName}.`
      );
      setAssigningTutorStudent(null);
      setSelectedTutorsList([]);
      setNewMentorDraft({ tutorId: '', role: 'Lead Mentor', trackOrSubject: '' });
      await loadAllData();
    } catch (err: any) {
      toast.error('Failed to assign mentors: ' + err.message);
    } finally {
      setSaving(false);
    }
  };

  // Action: Toggle Status (Active / Suspended)
  const toggleStudentStatus = async (student: UnifiedStudent) => {
    const isSuspended = ['SUSPENDED', 'BANNED', 'DISABLED'].includes(student.accountStatus.toUpperCase());
    const nextStatus = isSuspended ? 'ACTIVE' : 'SUSPENDED';

    if (!window.confirm(`Are you sure you want to change ${student.fullName}'s status to ${nextStatus}?`)) return;

    try {
      const collectionTarget = student.docSource === 'students' ? 'students' : 'individualStudents';
      await updateDoc(doc(db, collectionTarget, student.id), {
        accountStatus: nextStatus,
        status: nextStatus,
        portalAccessEnabled: nextStatus === 'ACTIVE',
        updatedAt: serverTimestamp()
      });

      if (student.firebaseUid) {
        await updateDoc(doc(db, 'users', student.firebaseUid), {
          accountStatus: nextStatus,
          status: nextStatus,
          portalAccessEnabled: nextStatus === 'ACTIVE',
          updatedAt: serverTimestamp()
        }).catch(() => undefined);
      }

      toast.success(`Account status updated to ${nextStatus}.`);
      await loadAllData();
    } catch (err: any) {
      toast.error('Failed to update status: ' + err.message);
    }
  };

  // Action: Delete Student
  const deleteStudent = async (student: UnifiedStudent) => {
    if (!window.confirm(`Permanently delete ${student.fullName}? This action cannot be undone.`)) return;
    setSaving(true);
    try {
      const collectionTarget = student.docSource === 'students' ? 'students' : 'individualStudents';
      await deleteDoc(doc(db, collectionTarget, student.id));

      if (student.firebaseUid) {
        await deleteDoc(doc(db, 'users', student.firebaseUid)).catch(() => undefined);
      }

      // Cleanup linked dispatches
      const linked = dispatches.filter(item => item.studentId === student.id);
      await Promise.all(linked.map(item => deleteDoc(doc(db, item.collectionName, item.id)).catch(() => undefined)));

      toast.success(`Student record removed.`);
      await loadAllData();
    } catch (err: any) {
      toast.error('Failed to delete student: ' + err.message);
    } finally {
      setSaving(false);
    }
  };

  // Action: Send Personal Resource / Link
  const handleSendResource = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resourceForm.studentId || !resourceForm.title.trim() || !resourceForm.url.trim()) {
      toast.error('Please select a student and enter a title and URL.');
      return;
    }

    setSendingResource(true);
    try {
      const selectedStudent = students.find(s => s.id === resourceForm.studentId);
      const collectionName = resourceForm.type === 'link' ? 'personalLinks' : 'personalResources';
      const payload: any = {
        studentId: resourceForm.studentId,
        studentName: selectedStudent?.fullName || 'Student',
        title: resourceForm.title.trim(),
        description: resourceForm.description.trim(),
        ...buildResourceCreatorMetadata({
          uid: auth.currentUser?.uid,
          email: auth.currentUser?.email,
          name: auth.currentUser?.displayName || 'Administrator',
          role: 'admin',
        }),
        timestamp: serverTimestamp(),
        createdAt: serverTimestamp()
      };

      if (resourceForm.type === 'link') {
        payload.url = resourceForm.url.trim();
        payload.platform = 'Live Link / Classroom';
      } else {
        payload.fileUrl = resourceForm.url.trim();
        payload.url = resourceForm.url.trim();
      }

      await addDoc(collection(db, collectionName), payload);
      toast.success(`Dispatched ${resourceForm.type} to ${selectedStudent?.fullName || 'student'}!`);
      setResourceForm({ studentId: '', type: 'resource', title: '', url: '', description: '' });
      setShowResourceModal(false);
      await loadAllData();
    } catch (err: any) {
      toast.error('Failed to send resource: ' + err.message);
    } finally {
      setSendingResource(false);
    }
  };

  // Action: Delete dispatched personal resource/link immediately
  const handleDeleteDispatch = async (item: Dispatch) => {
    const key = `${item.collectionName}:${item.id}`;
    setDeletingDispatchKey(key);
    try {
      await deleteDoc(doc(db, item.collectionName, item.id));
      setDispatches((prev) =>
        prev.filter((d) => !(d.id === item.id && d.collectionName === item.collectionName))
      );
      setConfirmDeleteDispatchKey(null);
      toast.success(`Deleted "${item.title || 'resource'}" permanently.`);
    } catch (err: any) {
      toast.error('Failed to delete dispatch: ' + (err?.message || 'Permission denied'));
    } finally {
      setDeletingDispatchKey(null);
    }
  };

  // Action: Export Roster & Credentials to CSV
  const exportToCSV = () => {
    if (filteredStudents.length === 0) {
      toast.error('No student records to export.');
      return;
    }

    const headers = ['Full Name', 'Class', 'Programme', 'Username', 'Access Code', 'Email', 'Category', 'School', 'Parent Name', 'Parent Email', 'Assigned Mentor', 'Status', 'Portal URL'];
    const rows = filteredStudents.map(s => [
      `"${(s.fullName || '').replace(/"/g, '""')}"`,
      `"${(s.class || 'Grade 1').replace(/"/g, '""')}"`,
      `"${(s.track || 'Pending Programme Confirmation').replace(/"/g, '""')}"`,
      `"${(s.username || '').replace(/"/g, '""')}"`,
      `"${((s as any).accessCode || (s as any).passcode || (s as any).code || '').replace(/"/g, '""')}"`,
      `"${(s.email || '').replace(/"/g, '""')}"`,
      `"${(s.studentType || '').toUpperCase()}"`,
      `"${(s.schoolName || s.schoolId || 'None').replace(/"/g, '""')}"`,
      `"${(s.parentName || 'None').replace(/"/g, '""')}"`,
      `"${(s.parentEmail || 'None').replace(/"/g, '""')}"`,
      `"${(s.tutorName || 'Unassigned').replace(/"/g, '""')}"`,
      `"${s.accountStatus || 'ACTIVE'}"`,
      `"${window.location.origin}/portal"`
    ]);

    const csvText = [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
    const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `jaystarbliss_student_credentials_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    toast.success('Student credentials & roster exported to CSV successfully.');
  };

  // Action: Export Roster & Credentials to Multi-Page Grade-Separated PDF
  const exportToPDF = async () => {
    if (filteredStudents.length === 0) {
      toast.error('No student records to export.');
      return;
    }
    const distinctSchools = Array.from(
      new Set(
        filteredStudents
          .map((s) => String(s.schoolName || '').trim())
          .filter((n) => n && n.toLowerCase() !== 'none')
      )
    );
    const singleSchoolName = distinctSchools.length === 1 ? distinctSchools[0] : '';
    const singleSchoolId =
      distinctSchools.length === 1
        ? filteredStudents.find((s) => s.schoolName === singleSchoolName)?.schoolId || ''
        : '';

    try {
      await generateBulkCredentialsByGradePdf({
        schoolId: singleSchoolId,
        schoolName: singleSchoolName,
        portalUrl: `${window.location.origin}/portal`,
        students: filteredStudents.map((s) => ({
          studentId: s.id,
          studentName: s.fullName || 'Student',
          className: formatNormalizedClassDisplay(s.class || 'Grade 1', 'Grade 1'),
          programName: s.track || 'Digital Literacy',
          username: s.username || s.id,
          accessCode: String((s as any).accessCode || (s as any).passcode || (s as any).code || ''),
          schoolId: s.schoolId || singleSchoolId,
          schoolName: s.schoolName || singleSchoolName,
          enrolmentType: s.studentType === 'school' ? undefined : 'private',
          parentName: s.parentName,
          status: s.accountStatus || 'ACTIVE',
        })),
      });
      toast.success('Official Grade-by-Grade Student Credentials PDF exported.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to export credentials PDF.');
    }
  };

  const copyToClipboard = async (text: string, label: string) => {
    await navigator.clipboard.writeText(text);
    toast.success(`${label} copied to clipboard!`);
  };

  return (
    <div className="space-y-5">
      {/* Page Header & Grouped Action Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 rounded-2xl border border-slate-200/90 bg-white px-5 py-4 shadow-2xs dark:border-zinc-800 dark:bg-[#111114]">
        <div className="min-w-0">
          <h1 className="text-lg sm:text-xl font-black tracking-tight text-slate-900 dark:text-white">
            Students &amp; Scholars
          </h1>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-zinc-400">
            Manage scholar profiles, portal credentials, mentor assignments, and learning pathways.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Grouped Tools & Export Dropdown */}
          <div className="relative" ref={toolsMenuRef}>
            <button
              type="button"
              onClick={() => setToolsMenuOpen(prev => !prev)}
              aria-expanded={toolsMenuOpen}
              className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-bold text-slate-700 hover:bg-slate-50 transition-colors dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
            >
              <span>Tools &amp; Export</span>
              <ChevronDown size={14} className={`transition-transform ${toolsMenuOpen ? 'rotate-180' : ''}`} />
            </button>

            {toolsMenuOpen && (
              <div className="absolute right-0 mt-2 w-60 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xl z-40 dark:border-zinc-800 dark:bg-[#141418]">
                <p className="px-3 pt-1.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
                  Workspace
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setToolsMenuOpen(false);
                    void loadAllData(true);
                  }}
                  className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:text-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  <RefreshCw size={14} className={loading ? 'animate-spin text-[#B91C1C]' : 'text-slate-400'} />
                  <span>Sync Directory &amp; Access Codes</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setToolsMenuOpen(false);
                    setShowSchoolExplorer(prev => !prev);
                  }}
                  className="w-full flex items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:text-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2.5">
                    <School size={14} className="text-slate-400" />
                    <span>{showSchoolExplorer ? 'Hide Partner Schools' : 'Partner Schools'}</span>
                  </span>
                  <span className="text-[11px] font-mono text-slate-400">{schoolGroups.length}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setToolsMenuOpen(false);
                    setShowResourceModal(true);
                  }}
                  className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:text-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  <Send size={14} className="text-slate-400" />
                  <span>Dispatch Resource</span>
                </button>

                <div className="my-1.5 border-t border-slate-100 dark:border-zinc-800" />

                <p className="px-3 pt-1 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
                  Export Data
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setToolsMenuOpen(false);
                    exportToCSV();
                  }}
                  className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:text-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  <Download size={14} className="text-slate-400" />
                  <span>Export Roster (CSV)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setToolsMenuOpen(false);
                    void exportToPDF();
                  }}
                  className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:text-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  <FileText size={14} className="text-slate-400" />
                  <span>Export Credentials (PDF)</span>
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-[#B91C1C] px-4 text-xs font-bold text-white shadow-xs hover:bg-[#991B1B] transition-colors cursor-pointer"
          >
            <UserPlus size={14} aria-hidden="true" />
            <span>Add Scholar</span>
          </button>
        </div>
      </div>

      {/* Unified Brand KPI Filter Strip */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {[
          {
            key: 'all',
            label: 'All Scholars',
            value: stats.total,
            active: typeFilter === 'all' && statusFilter === 'all',
            onClick: () => { setTypeFilter('all'); setStatusFilter('all'); },
            colSpan: '',
          },
          {
            key: 'school',
            label: 'School Affiliated',
            value: stats.school,
            active: typeFilter === 'school',
            onClick: () => setTypeFilter(typeFilter === 'school' ? 'all' : 'school'),
            colSpan: '',
          },
          {
            key: 'parent',
            label: 'Parent Enrolled',
            value: stats.parent,
            active: typeFilter === 'parent',
            onClick: () => setTypeFilter(typeFilter === 'parent' ? 'all' : 'parent'),
            colSpan: '',
          },
          {
            key: 'personal',
            label: 'Personal / Direct',
            value: stats.personal,
            active: typeFilter === 'personal',
            onClick: () => setTypeFilter(typeFilter === 'personal' ? 'all' : 'personal'),
            colSpan: '',
          },
          {
            key: 'active',
            label: 'Active Accounts',
            value: stats.active,
            active: statusFilter === 'active',
            onClick: () => setStatusFilter(statusFilter === 'active' ? 'all' : 'active'),
            colSpan: 'col-span-2 md:col-span-1',
          },
        ].map((metric) => (
          <button
            key={metric.key}
            type="button"
            onClick={metric.onClick}
            className={`${metric.colSpan} text-left rounded-2xl border p-4 transition-all cursor-pointer ${
              metric.active
                ? metric.key === 'active'
                  ? 'border-[#B91C1C] bg-[#B91C1C] text-white shadow-xs'
                  : 'border-[#0F172A] bg-[#0F172A] text-white shadow-xs dark:border-white dark:bg-white dark:text-[#0F172A]'
                : 'border-slate-200/90 bg-white hover:border-slate-300 dark:border-zinc-800 dark:bg-[#111114] dark:hover:border-zinc-700'
            }`}
          >
            <p className={`text-[11px] font-semibold ${
              metric.active
                ? metric.key === 'active'
                  ? 'text-red-100'
                  : 'text-slate-300 dark:text-slate-600'
                : 'text-slate-500 dark:text-zinc-400'
            }`}>
              {metric.label}
            </p>
            <p className={`mt-1 text-2xl font-black tabular-nums ${
              metric.active ? '' : 'text-slate-900 dark:text-white'
            }`}>
              {metric.value}
            </p>
          </button>
        ))}
      </div>

      {/* On-Demand Partner School Explorer Drawer */}
      {showSchoolExplorer && (
        <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-2xs dark:border-zinc-800 dark:bg-[#111114] animate-fadeIn">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
            <div>
              <h2 className="text-sm font-black text-slate-900 dark:text-white">Partner Schools &amp; Cohorts</h2>
              <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">Select a partner school to filter the scholar roster.</p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSelectedSchoolView(selectedSchoolView === "__private__" ? null : "__private__")}
                className={`min-h-9 rounded-xl border px-3 text-xs font-bold transition-colors cursor-pointer ${
                  selectedSchoolView === "__private__"
                    ? 'border-[#0F172A] bg-[#0F172A] text-white dark:border-white dark:bg-white dark:text-[#0F172A]'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200'
                }`}
              >
                {selectedSchoolView === "__private__" ? "Close Private List" : `Private Scholars (${privateStudents.length})`}
              </button>
              <button
                type="button"
                onClick={() => setShowSchoolExplorer(false)}
                className="min-h-9 rounded-xl border border-slate-200 dark:border-zinc-700 px-3 text-xs font-bold text-slate-600 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-800 cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
          {selectedSchoolView === "__private__" ? (
            <div className="rounded-xl border border-slate-200 dark:border-zinc-800 overflow-hidden max-h-72 overflow-y-auto">
              <div className="px-4 py-2.5 bg-slate-50 dark:bg-zinc-900 text-xs font-bold text-slate-700 dark:text-zinc-200 border-b border-slate-200 dark:border-zinc-800">
                Private Scholars · Parent-Enrolled &amp; Direct
              </div>
              {privateStudents.length === 0 ? (
                <div className="p-5 text-xs text-slate-500">No private students found.</div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-zinc-800">
                  {privateStudents.map(s => (
                    <button
                      type="button"
                      key={s.id}
                      onClick={() => { setInspectedStudent(s); setSelectedSchoolView(null); }}
                      className="w-full text-left px-4 py-2.5 hover:bg-slate-50 dark:hover:bg-zinc-800/50 flex items-center justify-between gap-3 cursor-pointer"
                    >
                      <span>
                        <span className="block text-xs font-bold text-slate-900 dark:text-white">{s.fullName}</span>
                        <span className="block text-[11px] text-slate-500 dark:text-zinc-400">{s.studentType === "parent" ? "Parent-registered" : "Personal"} · {s.class}</span>
                      </span>
                      <ChevronRight size={14} className="text-slate-400" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {schoolGroups.map(s => {
                const isSelected = schoolFilter === s.id;
                return (
                  <button
                    type="button"
                    key={s.id}
                    onClick={() => {
                      setSchoolFilter(isSelected ? 'all' : s.id);
                      setTypeFilter(isSelected ? 'all' : 'school');
                    }}
                    className={`text-left rounded-xl border p-3.5 transition-all cursor-pointer ${
                      isSelected
                        ? 'border-[#B91C1C] bg-red-50/40 dark:bg-red-950/20'
                        : 'border-slate-200 dark:border-zinc-800 hover:border-slate-300 dark:hover:border-zinc-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 dark:text-white truncate">{s.name}</p>
                        <p className="text-[11px] text-slate-500 dark:text-zinc-400 mt-0.5 tabular-nums">{s.students.length} scholars</p>
                      </div>
                      <span className={`text-[11px] font-bold ${
                        isSelected ? 'text-[#B91C1C]' : 'text-slate-400 dark:text-zinc-500'
                      }`}>
                        {isSelected ? 'Active' : 'Select'}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Segmented Scope Bar + Inline Filters & Search */}
      <div className="rounded-2xl border border-slate-200/90 bg-white p-3.5 shadow-2xs dark:border-zinc-800 dark:bg-[#111114] space-y-3">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-2.5">
          {/* Segmented Category Control */}
          <div className="inline-flex flex-wrap items-center gap-1 rounded-xl bg-slate-100 p-1 dark:bg-zinc-900">
            {[
              { id: 'all', label: 'All', count: stats.total },
              { id: 'school', label: 'School', count: stats.school },
              { id: 'parent', label: 'Parent', count: stats.parent },
              { id: 'personal', label: 'Personal', count: stats.personal },
            ].map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setTypeFilter(tab.id as any)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition-all whitespace-nowrap cursor-pointer ${
                  typeFilter === tab.id
                    ? 'bg-white text-slate-900 shadow-2xs dark:bg-zinc-800 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-white'
                }`}
              >
                <span>{tab.label}</span>
                <span className={`text-[11px] font-mono tabular-nums ${
                  typeFilter === tab.id ? 'text-[#B91C1C] dark:text-red-400' : 'text-slate-400 dark:text-zinc-500'
                }`}>
                  {tab.count}
                </span>
              </button>
            ))}
          </div>

          {/* Inline Partner School & Mentor Dropdowns */}
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={schoolFilter}
              onChange={e => setSchoolFilter(e.target.value)}
              aria-label="Filter by Partner School"
              className="min-h-9 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 focus:border-[#B91C1C] focus:outline-none dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 cursor-pointer"
            >
              <option value="all">All Schools &amp; Direct</option>
              {schools.map(s => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>

            <select
              value={tutorFilter}
              onChange={e => setTutorFilter(e.target.value)}
              aria-label="Filter by Assigned Mentor"
              className="min-h-9 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 focus:border-[#B91C1C] focus:outline-none dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 cursor-pointer"
            >
              <option value="all">All Mentors</option>
              <option value="assigned">Assigned to Mentor</option>
              <option value="unassigned">Unassigned Only</option>
              {tutors.map(t => (
                <option key={t.id} value={t.id}>Mentor: {t.name}</option>
              ))}
            </select>

            {(typeFilter !== 'all' || schoolFilter !== 'all' || tutorFilter !== 'all' || statusFilter !== 'all' || search) && (
              <button
                type="button"
                onClick={() => {
                  setTypeFilter('all');
                  setSchoolFilter('all');
                  setTutorFilter('all');
                  setStatusFilter('all');
                  setSearch('');
                }}
                className="min-h-9 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-bold text-[#B91C1C] hover:bg-red-50/50 dark:border-zinc-700 dark:hover:bg-red-950/20 cursor-pointer"
              >
                Reset
              </button>
            )}
          </div>
        </div>

        {/* Search Input Row */}
        <div className="relative">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" size={15} aria-hidden="true" />
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search scholar by name, @username, access code, school, guardian, or class..."
            className="w-full min-h-10 pl-9 pr-9 rounded-xl border border-slate-200 bg-slate-50/50 text-xs font-medium text-slate-900 placeholder-slate-400 focus:border-[#B91C1C] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#B91C1C]/15 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-white dark:focus:bg-zinc-900"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-zinc-200"
              aria-label="Clear search"
            >
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      {/* MASTER-DETAIL SPLIT WORKSPACE: Left Directory Table + Right Docked Scholar Inspector */}
      <div className={`grid grid-cols-1 gap-5 items-start ${inspectedStudent ? 'xl:grid-cols-[minmax(0,1fr)_380px]' : ''}`}>
        {/* Left: Main Student Directory Roster */}
        <section className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-2xs dark:border-zinc-800 dark:bg-[#111114]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-4 dark:border-zinc-800">
            <div>
              <h2 className="text-sm font-black text-slate-900 dark:text-white">Scholar Directory</h2>
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                Showing {filteredStudents.length} of {students.length} scholars · Select a row to inspect or manage.
              </p>
            </div>
            <span className="text-xs font-bold tabular-nums text-slate-500 dark:text-zinc-400">
              {filteredStudents.length} shown
            </span>
          </div>

          {loading ? (
            <div className="flex flex-col items-center justify-center p-16 text-center">
              <RefreshCw className="h-7 w-7 animate-spin text-[#B91C1C]" />
              <p className="mt-3 text-sm font-bold text-slate-700 dark:text-zinc-300">Loading student directory...</p>
            </div>
          ) : filteredStudents.length === 0 ? (
            <div className="p-16 text-center">
              <Users className="mx-auto h-11 w-11 text-slate-300 dark:text-zinc-600" aria-hidden="true" />
              <p className="mt-3 text-sm font-black text-slate-800 dark:text-zinc-200">No scholars match your filters</p>
              <p className="mt-1 text-xs text-slate-500 dark:text-zinc-400">Try clearing filters or onboarding a new scholar.</p>
              <button
                type="button"
                onClick={() => {
                  setTypeFilter('all');
                  setSchoolFilter('all');
                  setStatusFilter('all');
                  setTutorFilter('all');
                  setSearch('');
                }}
                className="mt-4 inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-[#B91C1C] hover:bg-red-50/60 dark:border-zinc-700 dark:hover:bg-zinc-800 cursor-pointer"
              >
                Reset All Filters
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-zinc-800/80">
              {filteredStudents.map(student => {
                const isSuspended = ['SUSPENDED', 'BANNED', 'DISABLED'].includes(student.accountStatus.toUpperCase());
                const isInspected = inspectedStudent?.id === student.id;
                const mentorCount = Array.isArray(student.assignedTutors) && student.assignedTutors.length > 0
                  ? student.assignedTutors.length
                  : student.tutorName ? 1 : 0;
                const primaryMentorName = Array.isArray(student.assignedTutors) && student.assignedTutors.length > 0
                  ? student.assignedTutors[0].tutorName
                  : student.tutorName;

                return (
                  <div
                    key={student.id}
                    onClick={() => setInspectedStudent(student)}
                    onContextMenu={(e) => rowActionMenu.openFromContextMenu(e, student)}
                    className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 px-5 py-3.5 transition-colors cursor-pointer ${
                      isInspected
                        ? 'bg-red-50/40 dark:bg-red-950/15 ring-1 ring-inset ring-[#B91C1C]/25'
                        : 'hover:bg-slate-50/80 dark:hover:bg-zinc-900/60'
                    }`}
                  >
                    {/* Left: Avatar & Core Summary Info */}
                    <div className="flex min-w-0 items-start sm:items-center gap-3.5">
                      <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-xs font-black text-white transition-colors ${
                        isInspected ? 'bg-[#B91C1C]' : 'bg-[#0F172A] dark:bg-zinc-800'
                      }`}>
                        {(student.fullName || 'S').charAt(0).toUpperCase()}
                      </div>

                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <p className="truncate text-sm font-black text-slate-900 dark:text-white">
                            {student.fullName}
                          </p>
                          <span className="text-slate-300 dark:text-zinc-700">·</span>

                          {/* Category Text (Unboxed) */}
                          {student.studentType === 'school' ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#14284B] dark:text-zinc-300">
                              <School size={11} />
                              {student.schoolName || 'School Student'}
                            </span>
                          ) : student.studentType === 'parent' ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-600 dark:text-zinc-300">
                              <Users size={11} />
                              Parent: {student.parentName || 'Enrolled'}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-600 dark:text-zinc-300">
                              <UserCheck size={11} />
                              Personal Learner
                            </span>
                          )}

                          <span className="text-slate-300 dark:text-zinc-700">·</span>

                          {/* Mentor Text */}
                          {mentorCount > 0 ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 dark:text-zinc-400">
                              <GraduationCap size={11} />
                              {primaryMentorName}{mentorCount > 1 ? ` +${mentorCount - 1}` : ''}
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openAssignMentorModal(student);
                              }}
                              className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-500 hover:text-brand-red dark:text-zinc-400 dark:hover:text-red-400 cursor-pointer"
                            >
                              + Assign Mentor
                            </button>
                          )}

                          {/* Status Indicator (Unboxed) */}
                          {isSuspended && (
                            <>
                              <span className="text-slate-300 dark:text-zinc-700">·</span>
                              <span className="text-[11px] font-black uppercase tracking-wider text-[#B91C1C] dark:text-red-400">
                                Suspended
                              </span>
                            </>
                          )}
                        </div>

                        {/* Core Identifiers & Inline Credentials */}
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500 dark:text-zinc-400">
                          <span className="font-mono font-bold text-slate-700 dark:text-zinc-300">@{student.username}</span>
                          {student.accessCode && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                copyToClipboard(student.accessCode, `${student.fullName}'s Access Code`);
                              }}
                              className="inline-flex items-center gap-1 font-mono text-[11px] font-bold text-slate-700 hover:text-brand-red dark:text-zinc-300 dark:hover:text-red-400 cursor-pointer"
                              title="Click to copy Access Code"
                            >
                              <KeyRound size={11} />
                              {student.accessCode}
                              <Copy size={10} />
                            </button>
                          )}
                          {student.class && (
                            <span>· Class: <strong className="text-slate-700 dark:text-zinc-200">{student.class}</strong></span>
                          )}
                          {student.track && (
                            <span className="hidden md:inline">· Track: <strong className="text-slate-700 dark:text-zinc-200">{student.track}</strong></span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Right: Three-Dot More Actions Menu */}
                    <div className="shrink-0 flex items-center justify-end" onClick={(e) => e.stopPropagation()}>
                      <RowActionMenuButton
                        ariaLabel={`More actions for ${student.fullName}`}
                        onClick={(e) => rowActionMenu.openFromButton(e, student)}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {rowActionMenu.state && (() => {
          const target = rowActionMenu.state.data;
          const targetSuspended = ['SUSPENDED', 'BANNED', 'DISABLED'].includes(target.accountStatus.toUpperCase());
          const targetInspected = inspectedStudent?.id === target.id;

          const menuItems: RowActionItem[] = [
            {
              id: 'inspect',
              label: targetInspected ? 'Close 360° Inspector' : 'Open 360° Inspector',
              icon: <ChevronRight size={14} />,
              onClick: () => setInspectedStudent(targetInspected ? null : target),
            },
            {
              id: 'impersonate',
              label: 'Log In As Student',
              icon: <UserCheck size={14} />,
              onClick: () => {
                toast.info(`Directly viewing student dashboard for ${target.fullName}...`);
                startImpersonation({
                  id: target.id,
                  uid: target.firebaseUid || target.id,
                  name: target.fullName,
                  email: target.email || target.parentEmail,
                  role: 'STUDENT',
                  schoolId: target.schoolId,
                  schoolName: target.schoolName,
                  studentDocId: target.id,
                  class: target.class || target.grade,
                  classLevel: target.class || target.grade,
                  phone: target.parentPhone,
                }, navigate);
              },
            },
            {
              id: 'edit-name',
              label: 'Edit Student Name',
              icon: <Edit2 size={14} />,
              onClick: () => openEditNameModal(target),
            },
            {
              id: 'settings',
              label: 'Full Settings & Pathways',
              icon: <Settings size={14} />,
              onClick: () => setManagingStudent(target),
            },
            {
              id: 'assign-mentor',
              label: 'Assign Faculty Mentor',
              icon: <GraduationCap size={14} />,
              onClick: () => openAssignMentorModal(target),
            },
            {
              id: 'credentials',
              label: 'Issue / Rotate Access Code',
              icon: <KeyRound size={14} />,
              onClick: () => void issueCredentials(target),
            },
            {
              id: 'status',
              label: targetSuspended ? 'Reactivate Student' : 'Suspend Student',
              icon: <ShieldCheck size={14} />,
              dividerBefore: true,
              onClick: () => void toggleStudentStatus(target),
            },
            {
              id: 'delete',
              label: 'Delete Student Record',
              icon: <Trash2 size={14} />,
              danger: true,
              confirmLabel: 'Confirm permanent delete?',
              onClick: () => void deleteStudent(target),
            },
          ];

          return (
            <FloatingActionMenu
              open={true}
              x={rowActionMenu.state.x}
              y={rowActionMenu.state.y}
              title={target.fullName}
              items={menuItems}
              onClose={rowActionMenu.close}
            />
          );
        })()}

        {/* Right: Docked Scholar Inspector Drawer */}
        {inspectedStudent && (
          <aside className="xl:sticky xl:top-20 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-[#111114] space-y-4 animate-fadeIn">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 dark:border-zinc-800 pb-3.5">
              <div className="flex items-center gap-3 min-w-0">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0F172A] dark:bg-zinc-800 text-sm font-black text-white">
                  {(inspectedStudent.fullName || 'S').charAt(0).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold text-slate-400 dark:text-zinc-500">Scholar Inspector</p>
                  <h3 className="text-sm font-black text-slate-900 dark:text-white truncate">{inspectedStudent.fullName}</h3>
                  <p className="text-xs font-mono text-slate-500 dark:text-zinc-400 truncate">@{inspectedStudent.username}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setInspectedStudent(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
                title="Close Inspector"
              >
                <X size={16} />
              </button>
            </div>

            {/* Credentials Section */}
            <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 dark:border-zinc-800 dark:bg-zinc-900/50 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-slate-600 dark:text-zinc-300">
                  Portal Credentials
                </span>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => issueCredentials(inspectedStudent)}
                  className="text-[11px] font-bold text-[#B91C1C] hover:underline cursor-pointer"
                >
                  Rotate Code
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => copyToClipboard(inspectedStudent.username, 'Username')}
                  className="flex items-center justify-between rounded-lg bg-white dark:bg-[#111114] px-2.5 py-2 border border-slate-200/80 dark:border-zinc-800 text-left hover:border-slate-300 cursor-pointer"
                >
                  <div className="min-w-0">
                    <span className="block text-[10px] font-semibold text-slate-400">Username</span>
                    <span className="block font-mono text-xs font-bold text-slate-900 dark:text-white truncate">@{inspectedStudent.username}</span>
                  </div>
                  <Copy size={12} className="text-slate-400 shrink-0" />
                </button>
                <button
                  type="button"
                  onClick={() => inspectedStudent.accessCode && copyToClipboard(inspectedStudent.accessCode, 'Access Code')}
                  className="flex items-center justify-between rounded-lg bg-white dark:bg-[#111114] px-2.5 py-2 border border-slate-200/80 dark:border-zinc-800 text-left hover:border-slate-300 cursor-pointer"
                >
                  <div className="min-w-0">
                    <span className="block text-[10px] font-semibold text-slate-400">Access Code</span>
                    <span className="block font-mono text-xs font-bold text-[#B91C1C] dark:text-red-400 truncate">{inspectedStudent.accessCode || 'Not Set'}</span>
                  </div>
                  <Copy size={12} className="text-slate-400 shrink-0" />
                </button>
              </div>
            </div>

            {/* Quick Class & Affiliation Metadata */}
            <div className="space-y-2 text-xs">
              <div className="flex items-center justify-between rounded-xl border border-slate-200/80 bg-slate-50/50 px-3 py-2 dark:border-zinc-800 dark:bg-zinc-900/40">
                <span className="font-semibold text-slate-500 dark:text-zinc-400">Class / Grade</span>
                <select
                  value={resolveStudentEducationStage(inspectedStudent.class, {
                    isIndependent:
                      inspectedStudent.studentType === 'personal' ||
                      isIndependentEducationLevel(inspectedStudent.class),
                    fallback: 'Grade 1',
                  })}
                  onChange={async (e) => {
                    const isIndep =
                      inspectedStudent.studentType === 'personal' ||
                      isIndependentEducationLevel(e.target.value);
                    const nextClass = resolveStudentEducationStage(e.target.value, {
                      isIndependent: isIndep,
                      fallback: 'Grade 1',
                    });
                    setInspectedStudent(prev => prev ? { ...prev, class: nextClass, grade: nextClass } : null);
                    setStudents(prev => prev.map(s => s.id === inspectedStudent.id ? { ...s, class: nextClass, grade: nextClass } : s));
                    try {
                      await Promise.all([
                        updateDoc(doc(db, 'students', inspectedStudent.id), { class: nextClass, grade: nextClass, ...(isIndep ? { educationLevel: nextClass } : {}) }).catch(() => undefined),
                        updateDoc(doc(db, 'individualStudents', inspectedStudent.id), { class: nextClass, grade: nextClass, ...(isIndep ? { educationLevel: nextClass } : {}) }).catch(() => undefined),
                        updateDoc(doc(db, 'users', inspectedStudent.id), { class: nextClass, grade: nextClass, ...(isIndep ? { educationLevel: nextClass } : {}) }).catch(() => undefined),
                      ]);
                      toast.success(`Updated class to ${nextClass}`);
                    } catch {
                      toast.error('Failed to update class');
                    }
                  }}
                  className="rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 py-1 text-xs font-bold text-slate-900 dark:text-white focus:border-[#B91C1C] focus:outline-none"
                >
                  {(inspectedStudent.studentType === 'personal' || isIndependentEducationLevel(inspectedStudent.class)) && (
                    <optgroup label="Adult / Independent Stages">
                      {INDEPENDENT_STUDENT_EDUCATION_LEVELS.map(cls => (
                        <option key={cls} value={cls}>{cls}</option>
                      ))}
                    </optgroup>
                  )}
                  <optgroup label="Standard Classes">
                    {CANONICAL_CLASSES.map(cls => (
                      <option key={cls} value={cls}>{cls}</option>
                    ))}
                  </optgroup>
                </select>
              </div>

              <div className="rounded-xl border border-slate-200/80 bg-slate-50/50 px-3 py-2.5 dark:border-zinc-800 dark:bg-zinc-900/40">
                <span className="block text-[10px] font-semibold text-slate-400">Enrolment &amp; Guardian</span>
                <p className="mt-0.5 font-bold text-slate-900 dark:text-white">
                  {inspectedStudent.schoolName
                    ? `School: ${inspectedStudent.schoolName}`
                    : inspectedStudent.parentName
                      ? `Parent: ${inspectedStudent.parentName}`
                      : 'Personal / Direct Student'}
                </p>
                {(inspectedStudent.parentEmail || inspectedStudent.email) && (
                  <p className="text-[11px] text-slate-500 dark:text-zinc-400 truncate mt-0.5">
                    {inspectedStudent.parentEmail || inspectedStudent.email}
                  </p>
                )}
              </div>
            </div>

            {/* Assigned Mentors Section */}
            <div className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3.5 dark:border-zinc-800 dark:bg-zinc-900/40 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-slate-600 dark:text-zinc-300">
                  Assigned Mentors
                </span>
                <button
                  type="button"
                  onClick={() => openAssignMentorModal(inspectedStudent)}
                  className="text-[11px] font-bold text-[#B91C1C] hover:underline cursor-pointer"
                >
                  Manage
                </button>
              </div>
              {Array.isArray(inspectedStudent.assignedTutors) && inspectedStudent.assignedTutors.length > 0 ? (
                <div className="space-y-1.5">
                  {inspectedStudent.assignedTutors.map((tm, idx) => (
                    <div key={idx} className="flex items-center justify-between rounded-lg bg-white dark:bg-[#111114] px-2.5 py-1.5 border border-slate-200/80 dark:border-zinc-800 text-xs">
                      <span className="font-bold text-slate-900 dark:text-white truncate">{tm.tutorName}</span>
                      <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">{tm.role || 'Mentor'}</span>
                    </div>
                  ))}
                </div>
              ) : inspectedStudent.tutorName ? (
                <div className="flex items-center justify-between rounded-lg bg-white dark:bg-[#111114] px-2.5 py-1.5 border border-slate-200/80 dark:border-zinc-800 text-xs">
                  <span className="font-bold text-slate-900 dark:text-white truncate">{inspectedStudent.tutorName}</span>
                  <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">Lead Mentor</span>
                </div>
              ) : (
                <p className="text-[11px] text-slate-500 dark:text-zinc-400">No mentor assigned yet.</p>
              )}
            </div>

            {/* Quick Inspector Actions */}
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setResourceForm(prev => ({ ...prev, studentId: inspectedStudent.id }));
                  setShowResourceModal(true);
                }}
                className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
              >
                <Send size={13} />
                <span>Resource</span>
              </button>
              <button
                type="button"
                onClick={() => setManagingStudent(inspectedStudent)}
                className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl bg-[#0F172A] px-3 text-xs font-bold text-white hover:bg-[#1E293B] dark:bg-white dark:text-[#0F172A] dark:hover:bg-slate-200 cursor-pointer"
              >
                <Settings size={13} />
                <span>Manage Scholar</span>
              </button>
            </div>
          </aside>
        )}
      </div>

      {/* Compact Recent Dispatches Strip */}
      {dispatches.length > 0 && (
        <section className="pro-surface rounded-2xl border border-slate-200/80 p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900/80">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-xs font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Recent Learning Resource Dispatches ({dispatches.length})
            </h2>
            <button
              type="button"
              onClick={() => setShowResourceModal(true)}
              className="text-xs font-bold text-brand-red hover:underline cursor-pointer"
            >
              + Dispatch New Resource
            </button>
          </div>
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-3">
            {dispatches.slice(0, 6).map((item, idx) => {
              const targetStudent = students.find(s => s.id === item.studentId);
              const dispatchKey = `${item.collectionName}:${item.id}`;
              const isConfirming = confirmDeleteDispatchKey === dispatchKey;
              const isDeleting = deletingDispatchKey === dispatchKey;
              return (
                <div
                  key={`${item.collectionName}-${item.id}-${idx}`}
                  className="flex items-center justify-between gap-2.5 rounded-xl border border-slate-100 bg-slate-50/60 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-950/50"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="rounded bg-brand-red/10 px-1.5 py-0.5 text-[9px] font-black uppercase text-brand-red">
                        {item.kind}
                      </span>
                      <p className="text-xs font-black text-slate-900 dark:text-white truncate">
                        {item.title || 'Untitled'}
                      </p>
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-500 truncate">
                      To: <strong>{targetStudent?.fullName || 'Student'}</strong>
                    </p>
                  </div>
                  <div className="shrink-0 flex items-center gap-1.5">
                    <a
                      href={item.url || item.fileUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg bg-white dark:bg-slate-900 px-2.5 py-1.5 text-[11px] font-bold text-brand-red border border-slate-200 dark:border-slate-800 hover:border-brand-red"
                    >
                      <LinkIcon size={11} />
                      Open
                    </a>
                    {isConfirming ? (
                      <>
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => handleDeleteDispatch(item)}
                          className="inline-flex items-center rounded-lg bg-brand-red px-2 py-1.5 text-[10px] font-bold text-white hover:bg-red-700 cursor-pointer disabled:opacity-50"
                        >
                          {isDeleting ? '...' : 'Confirm'}
                        </button>
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => setConfirmDeleteDispatchKey(null)}
                          className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 px-2 py-1.5 text-[10px] font-bold text-slate-500 hover:text-slate-800 dark:hover:text-white cursor-pointer"
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteDispatchKey(dispatchKey)}
                        className="inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-1.5 text-slate-400 hover:text-brand-red hover:border-brand-red transition-colors cursor-pointer"
                        title="Delete dispatch"
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* MODAL: Send Personal Learning Resource */}
      {showResourceModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-xl rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900 md:p-8">
            <div className="mb-5 flex items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-red/10 text-brand-red dark:bg-brand-red/20">
                  <Send size={18} aria-hidden="true" />
                </div>
                <div>
                  <h2 className="text-lg font-black text-slate-900 dark:text-white">Dispatch Personal Learning Resource</h2>
                  <p className="text-xs text-slate-500">
                    Deliver an interactive class link, lesson sheet, or coding challenge directly to a scholar.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowResourceModal(false)}
                className="rounded-xl p-2 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSendResource} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                    Target Scholar <span className="text-brand-red">*</span>
                  </label>
                  <select
                    value={resourceForm.studentId}
                    onChange={e => setResourceForm(prev => ({ ...prev, studentId: e.target.value }))}
                    className="w-full rounded-xl border border-slate-200/80 bg-white px-3.5 py-2.5 text-xs font-medium text-slate-900 focus:border-brand-red focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-white"
                    required
                  >
                    <option value="">-- Choose from {students.length} scholars --</option>
                    {students.map(student => (
                      <option key={student.id} value={student.id}>
                        {student.fullName} (@{student.username})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                    Dispatch Format
                  </label>
                  <select
                    value={resourceForm.type}
                    onChange={e => setResourceForm(prev => ({ ...prev, type: e.target.value as 'resource' | 'link' }))}
                    className="w-full rounded-xl border border-slate-200/80 bg-white px-3.5 py-2.5 text-xs font-medium text-slate-900 focus:border-brand-red focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-white"
                  >
                    <option value="resource">File / Curriculum Document (PDF, Slides)</option>
                    <option value="link">Live Classroom / Platform URL (Meet, Scratch)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                  Resource Title <span className="text-brand-red">*</span>
                </label>
                <input
                  type="text"
                  value={resourceForm.title}
                  onChange={e => setResourceForm(prev => ({ ...prev, title: e.target.value }))}
                  placeholder="e.g. Python Loops Workshop Guide or Google Meet workspace"
                  className="w-full rounded-xl border border-slate-200/80 bg-white px-3.5 py-2.5 text-xs font-medium text-slate-900 focus:border-brand-red focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-white"
                  required
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                  URL Link <span className="text-brand-red">*</span>
                </label>
                <input
                  type="url"
                  value={resourceForm.url}
                  onChange={e => setResourceForm(prev => ({ ...prev, url: e.target.value }))}
                  placeholder="https://drive.google.com/... or https://meet.google.com/..."
                  className="w-full rounded-xl border border-slate-200/80 bg-white px-3.5 py-2.5 text-xs font-medium text-slate-900 focus:border-brand-red focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-white"
                  required
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                  Optional Instructions or Notes
                </label>
                <input
                  type="text"
                  value={resourceForm.description}
                  onChange={e => setResourceForm(prev => ({ ...prev, description: e.target.value }))}
                  placeholder="e.g. Review exercises 1 through 4 before our Thursday live session."
                  className="w-full rounded-xl border border-slate-200/80 bg-white px-3.5 py-2.5 text-xs font-medium text-slate-900 focus:border-brand-red focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-white"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowResourceModal(false)}
                  className="min-h-10 rounded-xl border border-slate-200 px-4 text-xs font-bold text-slate-700 dark:border-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={sendingResource}
                  className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-brand-red px-5 text-xs font-bold text-white shadow-md shadow-brand-red/20 hover:bg-red-700 disabled:opacity-50"
                >
                  {sendingResource ? 'Dispatching...' : 'Dispatch to Scholar'}
                  <Send size={14} aria-hidden="true" />
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: Onboard New Student / Student */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm">
          <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900 md:p-8">
            <div className="mb-6 flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-black text-slate-900 dark:text-white">Add New Scholar</h2>
                <p className="text-xs text-slate-500 dark:text-zinc-400">
                  Onboard a scholar with portal credentials and programme assignment.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="rounded-xl p-2 text-slate-400 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCreateStudent} className="space-y-4">
              {/* Category Selector */}
              <div>
                <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-zinc-300">
                  Student Category
                </label>
                <div className="grid grid-cols-3 gap-2 rounded-xl bg-slate-100 p-1 dark:bg-zinc-900">
                  {[
                    { id: 'personal', label: 'Personal / Direct' },
                    { id: 'parent', label: 'Parent Enrolled' },
                    { id: 'school', label: 'School Student' },
                  ].map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setForm(prev => ({ ...prev, studentType: cat.id as 'personal' | 'parent' | 'school' }))}
                      className={`rounded-lg py-2 px-2 text-center text-xs font-bold transition-all cursor-pointer ${
                        form.studentType === cat.id
                          ? 'bg-[#0F172A] text-white shadow-2xs dark:bg-white dark:text-[#0F172A]'
                          : 'text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-white'
                      }`}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Basic Details */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                    Full Name <span className="text-brand-red">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={form.fullName}
                    onChange={e => {
                      const val = e.target.value;
                      setForm(prev => ({
                        ...prev,
                        fullName: val,
                        username: prev.username || val.toLowerCase().replace(/[^a-z0-9]/g, '')
                      }));
                    }}
                    placeholder="e.g. David Johnson"
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-medium text-slate-900 focus:border-brand-red focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                    Student Username <span className="text-brand-red">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={form.username}
                    onChange={e => setForm(prev => ({ ...prev, username: e.target.value.toLowerCase().replace(/\s+/g, '') }))}
                    placeholder="e.g. david.johnson"
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-medium text-slate-900 focus:border-brand-red focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                    Email Address (Optional)
                  </label>
                  <input
                    type="email"
                    value={form.email}
                    onChange={e => setForm(prev => ({ ...prev, email: e.target.value }))}
                    placeholder="student@example.com"
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-medium text-slate-900 focus:border-brand-red focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                    {form.studentType === 'personal' ? 'Educational Stage / Level' : 'Class / Grade Level'}
                  </label>
                  <select
                    value={resolveStudentEducationStage(form.className, {
                      isIndependent: form.studentType === 'personal',
                      fallback: form.studentType === 'personal' ? 'University / Undergraduate' : 'Grade 1',
                    })}
                    onChange={e => setForm(prev => ({ ...prev, className: e.target.value }))}
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-medium text-slate-900 focus:border-brand-red focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  >
                    {form.studentType === 'personal'
                      ? INDEPENDENT_STUDENT_EDUCATION_LEVELS.map(cls => (
                          <option key={cls} value={cls}>{cls}</option>
                        ))
                      : CANONICAL_CLASSES.map(cls => (
                          <option key={cls} value={cls}>{cls}</option>
                        ))}
                  </select>
                </div>
              </div>

              {/* School or Parent Linker */}
              {form.studentType === 'school' && (
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                    Select Affiliated School <span className="text-brand-red">*</span>
                  </label>
                  <select
                    required
                    value={form.schoolId}
                    onChange={e => setForm(prev => ({ ...prev, schoolId: e.target.value }))}
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-medium text-slate-900 focus:border-brand-red focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  >
                    <option value="">-- Choose School --</option>
                    {schools.map(s => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                </div>
              )}

              {form.studentType === 'parent' && (
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                    Link to Parent Account
                  </label>
                  <select
                    value={form.parentId}
                    onChange={e => setForm(prev => ({ ...prev, parentId: e.target.value }))}
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-medium text-slate-900 focus:border-brand-red focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  >
                    <option value="">-- Select Parent or Leave Blank --</option>
                    {parents.map(p => (
                      <option key={p.id} value={p.id}>{p.name} ({p.email})</option>
                    ))}
                  </select>
                </div>
              )}

              {/* Mentor Assignment */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                    Assign Faculty Mentor / Tutor (Optional)
                  </label>
                  <select
                    value={form.tutorId}
                    onChange={e => setForm(prev => ({ ...prev, tutorId: e.target.value }))}
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-medium text-slate-900 focus:border-brand-red focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  >
                    <option value="">-- Unassigned (Assign Later) --</option>
                    {tutors.map(t => (
                      <option key={t.id} value={t.id}>{t.name} ({t.email})</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                    Custom Access Code (Optional)
                  </label>
                  <input
                    type="text"
                    value={form.accessCode}
                    onChange={e => setForm(prev => ({ ...prev, accessCode: e.target.value.toUpperCase() }))}
                    placeholder="Leave blank to auto-generate"
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-medium text-slate-900 focus:border-brand-red focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white font-mono uppercase"
                  />
                </div>
              </div>

              {/* Recursive Programme Hierarchy Selector */}
              <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800">
                <ProgramHierarchySelector
                  programsMap={programsMap}
                  selectedProgramIds={form.selectedProgramIds}
                  onChangeSelectedProgramIds={(ids) =>
                    setForm((prev) => ({ ...prev, selectedProgramIds: ids }))
                  }
                  optionalProgramIds={form.optionalProgramIds}
                  onChangeOptionalProgramIds={(ids) =>
                    setForm((prev) => ({ ...prev, optionalProgramIds: ids }))
                  }
                  priorRecognisedProgramIds={form.priorRecognisedProgramIds}
                  onChangePriorRecognisedProgramIds={(ids) =>
                    setForm((prev) => ({ ...prev, priorRecognisedProgramIds: ids }))
                  }
                  deliveryType={form.deliveryType}
                  onChangeDeliveryType={(delivery, suggestedAmount) =>
                    setForm((prev) => ({
                      ...prev,
                      deliveryType: delivery,
                      agreedFee: suggestedAmount > 0 ? suggestedAmount : prev.agreedFee,
                    }))
                  }
                  allowOptionalToggle={true}
                  allowPriorLearningToggle={true}
                  compact={true}
                />
              </div>

              <div className="flex gap-3 pt-4 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="min-h-11 flex-1 rounded-xl border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-11 flex-1 rounded-xl bg-brand-red text-xs font-bold text-white shadow-md shadow-brand-red/20 hover:bg-red-700 disabled:opacity-50"
                >
                  {saving ? 'Creating Student...' : 'Onboard Student'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: Manage Scholar Workspace (Clean Tabbed Layout) */}
      {managingStudent && (() => {
        const isSuspended = ['SUSPENDED', 'BANNED', 'DISABLED'].includes(managingStudent.accountStatus.toUpperCase());
        const affiliationLabel = managingStudent.studentType === 'school'
          ? (managingStudent.schoolName || 'School Student')
          : managingStudent.studentType === 'parent'
            ? `Parent: ${managingStudent.parentName || 'Enrolled'}`
            : 'Personal / Direct';
        const mentorCount = Array.isArray(managingStudent.assignedTutors) && managingStudent.assignedTutors.length > 0
          ? managingStudent.assignedTutors.length
          : managingStudent.tutorName ? 1 : 0;

        const tabs: { id: 'overview' | 'academics' | 'family' | 'coding-lab' | 'payments'; label: string }[] = [
          { id: 'overview', label: 'Overview & Access' },
          { id: 'academics', label: `Mentors & Pathway (${mentorCount})` },
          { id: 'family', label: managingStudent.parentId ? 'Family (Linked)' : 'Family / Parent' },
          ...(isSuperAdmin
            ? [
                { id: 'coding-lab' as const, label: 'Coding Lab' },
                { id: 'payments' as const, label: 'Payments' },
              ]
            : []),
        ];

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm">
            <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-[#111114]">
              {/* Sticky Header */}
              <div className="flex items-start justify-between gap-4 border-b border-slate-200/80 px-6 py-5 dark:border-zinc-800">
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#0F172A] dark:bg-zinc-800 text-base font-black text-white">
                    {(managingStudent.fullName || 'S').charAt(0).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-base sm:text-lg font-black text-slate-900 dark:text-white truncate">
                      {managingStudent.fullName}
                    </h2>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-zinc-400">
                      <span className="font-mono font-semibold text-slate-700 dark:text-zinc-300">@{managingStudent.username}</span>
                      <span>·</span>
                      <span>{affiliationLabel}</span>
                      <span>·</span>
                      <span className={`font-bold ${isSuspended ? 'text-[#B91C1C] dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
                        {managingStudent.accountStatus}
                      </span>
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setManagingStudent(null)}
                  className="rounded-xl p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-zinc-800 dark:hover:text-white cursor-pointer"
                  title="Close settings"
                >
                  <X size={18} />
                </button>
              </div>

              {/* Clean Segmented Tab Rail */}
              <div className="border-b border-slate-200/80 bg-slate-50/70 px-6 py-2.5 dark:border-zinc-800 dark:bg-zinc-950/50 overflow-x-auto no-scrollbar">
                <div className="inline-flex items-center gap-1 rounded-xl bg-slate-200/60 p-1 dark:bg-zinc-900">
                  {tabs.map((tab) => {
                    const active = manageModalTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setManageModalTab(tab.id)}
                        className={`rounded-lg px-3.5 py-1.5 text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                          active
                            ? 'bg-white text-slate-900 shadow-2xs dark:bg-zinc-800 dark:text-white'
                            : 'text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-white'
                        }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Scrollable Tab Body */}
              <div className="flex-1 overflow-y-auto p-6 space-y-6">
                {manageModalTab === 'overview' && (
                  <>
                    {/* Profile & Credentials Grid */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      {/* Student Full Name (Editable) */}
                      <div className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-4 dark:border-zinc-800 dark:bg-zinc-900/40 sm:col-span-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-slate-500 dark:text-zinc-400">
                            Student Full Name
                          </span>
                          <button
                            type="button"
                            onClick={() => openEditNameModal(managingStudent)}
                            className="text-[11px] font-bold text-slate-700 dark:text-zinc-200 hover:border-[#B91C1C] hover:text-[#B91C1C] px-2.5 py-1 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Edit2 size={11} /> Edit Name
                          </button>
                        </div>
                        <p className="mt-1 text-sm font-bold text-slate-900 dark:text-white truncate">
                          {managingStudent.fullName}
                        </p>
                      </div>

                      {/* Email */}
                      <div className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-4 dark:border-zinc-800 dark:bg-zinc-900/40">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-semibold text-slate-500 dark:text-zinc-400">Email Address</span>
                          {managingStudent.email && (
                            <button
                              type="button"
                              onClick={() => copyToClipboard(managingStudent.email, 'Email')}
                              className="text-slate-400 hover:text-[#B91C1C] p-1 rounded-md cursor-pointer"
                              title="Copy email"
                            >
                              <Copy size={13} />
                            </button>
                          )}
                        </div>
                        <p className="mt-1 text-xs font-bold text-slate-900 dark:text-white truncate">
                          {managingStudent.email || <span className="text-slate-400 font-normal">No email registered</span>}
                        </p>
                      </div>

                      {/* Class & Track */}
                      <div className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-4 dark:border-zinc-800 dark:bg-zinc-900/40">
                        <span className="text-[11px] font-semibold text-slate-500 dark:text-zinc-400">Class / Education Stage</span>
                        <div className="mt-1.5 flex items-center gap-2">
                          <select
                            value={resolveStudentEducationStage(managingStudent.class, {
                              isIndependent:
                                managingStudent.studentType === 'personal' ||
                                isIndependentEducationLevel(managingStudent.class),
                              fallback: 'Grade 1',
                            })}
                            onChange={async (e) => {
                              const isIndep =
                                managingStudent.studentType === 'personal' ||
                                isIndependentEducationLevel(e.target.value);
                              const nextClass = resolveStudentEducationStage(e.target.value, {
                                isIndependent: isIndep,
                                fallback: 'Grade 1',
                              });
                              setManagingStudent(prev => prev ? { ...prev, class: nextClass, grade: nextClass } : null);
                              setStudents(prev => prev.map(s => s.id === managingStudent.id ? { ...s, class: nextClass, grade: nextClass } : s));
                              try {
                                await Promise.all([
                                  updateDoc(doc(db, 'students', managingStudent.id), { class: nextClass, grade: nextClass, ...(isIndep ? { educationLevel: nextClass } : {}) }).catch(() => undefined),
                                  updateDoc(doc(db, 'individualStudents', managingStudent.id), { class: nextClass, grade: nextClass, ...(isIndep ? { educationLevel: nextClass } : {}) }).catch(() => undefined),
                                  updateDoc(doc(db, 'users', managingStudent.id), { class: nextClass, grade: nextClass, ...(isIndep ? { educationLevel: nextClass } : {}) }).catch(() => undefined),
                                ]);
                                toast.success(`Updated class to ${nextClass}`);
                              } catch {
                                toast.error('Failed to update class');
                              }
                            }}
                            className="rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2.5 py-1 text-xs font-bold text-slate-900 dark:text-white focus:outline-none focus:border-[#B91C1C]"
                          >
                            {(managingStudent.studentType === 'personal' || isIndependentEducationLevel(managingStudent.class)) && (
                              <optgroup label="Adult / Independent Stages">
                                {INDEPENDENT_STUDENT_EDUCATION_LEVELS.map(cls => (
                                  <option key={cls} value={cls}>{cls}</option>
                                ))}
                              </optgroup>
                            )}
                            <optgroup label="Standard Classes">
                              {CANONICAL_CLASSES.map(cls => (
                                <option key={cls} value={cls}>{cls}</option>
                              ))}
                            </optgroup>
                          </select>
                          <span className="text-xs font-medium text-slate-600 dark:text-zinc-300 truncate">
                            · {managingStudent.track || 'Pending Programme'}
                          </span>
                        </div>
                      </div>

                      {/* School / Parent Info */}
                      <div className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-4 dark:border-zinc-800 dark:bg-zinc-900/40">
                        <span className="text-[11px] font-semibold text-slate-500 dark:text-zinc-400">Affiliation &amp; Guardian</span>
                        <p className="mt-1 text-xs font-bold text-slate-900 dark:text-white truncate">
                          {managingStudent.schoolName
                            ? `School: ${managingStudent.schoolName}`
                            : managingStudent.parentName
                              ? `Parent: ${managingStudent.parentName} (${managingStudent.parentEmail || managingStudent.parentPhone || 'No contact'})`
                              : 'Personal Direct Enrollment'}
                        </p>
                      </div>

                      {/* Portal Access Code */}
                      <div className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-4 dark:border-zinc-800 dark:bg-zinc-900/40 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-slate-500 dark:text-zinc-400">Portal Access Code</span>
                          <div className="flex items-center gap-1.5">
                            {managingStudent.accessCode && !editingAccessCode && (
                              <button
                                type="button"
                                onClick={() => copyToClipboard(managingStudent.accessCode, 'Access Code')}
                                className="text-slate-400 hover:text-[#B91C1C] p-1 rounded-md cursor-pointer"
                                title="Copy access code"
                              >
                                <Copy size={13} />
                              </button>
                            )}
                            {!editingAccessCode && (
                              <>
                                <button
                                  type="button"
                                  disabled={savingAccessCode}
                                  onClick={() => {
                                    setAccessCodeDraft(managingStudent.accessCode || '');
                                    setEditingAccessCode(true);
                                  }}
                                  className="text-[11px] font-bold text-slate-700 dark:text-zinc-200 hover:border-[#B91C1C] hover:text-[#B91C1C] px-2 py-0.5 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 inline-flex items-center gap-1 cursor-pointer"
                                  title="Edit access code"
                                >
                                  <Edit2 size={11} /> Edit
                                </button>
                                <button
                                  type="button"
                                  disabled={savingAccessCode}
                                  onClick={() => void issueCredentials(managingStudent, undefined, false)}
                                  className="text-[11px] font-bold text-slate-700 dark:text-zinc-200 hover:border-[#B91C1C] hover:text-[#B91C1C] px-2 py-0.5 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                  title="Generate new random access code"
                                >
                                  <RefreshCw size={11} className={savingAccessCode ? 'animate-spin' : ''} /> Generate
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                        {editingAccessCode ? (
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={accessCodeDraft}
                              onChange={(e) => setAccessCodeDraft(e.target.value.toUpperCase())}
                              placeholder="e.g. CADET-AB12-345"
                              className="flex-1 min-w-0 rounded-lg border border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2.5 py-1.5 font-mono text-xs font-bold text-slate-900 dark:text-white uppercase focus:border-[#B91C1C] focus:outline-none"
                            />
                            <button
                              type="button"
                              disabled={savingAccessCode || accessCodeDraft.trim().length < 4}
                              onClick={() => void issueCredentials(managingStudent, accessCodeDraft, false)}
                              className="px-2.5 py-1.5 rounded-lg bg-[#B91C1C] hover:bg-[#991B1B] disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Save size={12} /> Save
                            </button>
                            <button
                              type="button"
                              disabled={savingAccessCode}
                              onClick={() => {
                                setEditingAccessCode(false);
                                setAccessCodeDraft('');
                              }}
                              className="p-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 text-slate-500 hover:text-slate-800 dark:hover:text-white cursor-pointer"
                              title="Cancel"
                            >
                              <X size={12} />
                            </button>
                          </div>
                        ) : (
                          <p className="font-mono text-xs font-bold text-[#B91C1C] dark:text-red-400 truncate">
                            {managingStudent.accessCode || <span className="text-slate-400 font-sans font-normal">Not set — click Edit or Generate</span>}
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Unified Account Operations */}
                    <div className="space-y-3">
                      <h3 className="text-xs font-bold text-slate-900 dark:text-white">Quick Actions</h3>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            const targetId = managingStudent.id;
                            setManagingStudent(null);
                            setResourceForm(prev => ({ ...prev, studentId: targetId }));
                            setShowResourceModal(true);
                          }}
                          className="flex items-center gap-3 p-3.5 rounded-xl border border-slate-200 bg-white hover:border-[#B91C1C] text-left transition-colors dark:border-zinc-800 dark:bg-zinc-900/50 dark:hover:border-[#B91C1C] cursor-pointer"
                        >
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700 dark:bg-zinc-800 dark:text-zinc-200">
                            <Send size={15} />
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-slate-900 dark:text-white">Send Resource</p>
                            <p className="text-[11px] text-slate-500 dark:text-zinc-400 truncate">Dispatch link, meeting, or material</p>
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            const target = managingStudent;
                            setManagingStudent(null);
                            openAssignMentorModal(target);
                          }}
                          className="flex items-center gap-3 p-3.5 rounded-xl border border-slate-200 bg-white hover:border-[#B91C1C] text-left transition-colors dark:border-zinc-800 dark:bg-zinc-900/50 dark:hover:border-[#B91C1C] cursor-pointer"
                        >
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700 dark:bg-zinc-800 dark:text-zinc-200">
                            <UserCheck size={15} />
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-slate-900 dark:text-white">Manage Mentors</p>
                            <p className="text-[11px] text-slate-500 dark:text-zinc-400 truncate">Assign lead coach or instructors</p>
                          </div>
                        </button>

                        <button
                          type="button"
                          disabled={saving}
                          onClick={async () => {
                            const target = managingStudent;
                            setManagingStudent(null);
                            await issueCredentials(target);
                          }}
                          className="flex items-center gap-3 p-3.5 rounded-xl border border-slate-200 bg-white hover:border-[#B91C1C] text-left transition-colors dark:border-zinc-800 dark:bg-zinc-900/50 dark:hover:border-[#B91C1C] cursor-pointer disabled:opacity-50"
                        >
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700 dark:bg-zinc-800 dark:text-zinc-200">
                            <KeyRound size={15} />
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-slate-900 dark:text-white">Issue Access Pack</p>
                            <p className="text-[11px] text-slate-500 dark:text-zinc-400 truncate">Generate and copy login passcode</p>
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={async () => {
                            const target = managingStudent;
                            setManagingStudent(null);
                            await toggleStudentStatus(target);
                          }}
                          className="flex items-center gap-3 p-3.5 rounded-xl border border-slate-200 bg-white hover:border-[#B91C1C] text-left transition-colors dark:border-zinc-800 dark:bg-zinc-900/50 dark:hover:border-[#B91C1C] cursor-pointer"
                        >
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700 dark:bg-zinc-800 dark:text-zinc-200">
                            <ShieldCheck size={15} />
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-slate-900 dark:text-white">
                              {isSuspended ? 'Reactivate Student' : 'Suspend Student'}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                              {isSuspended ? 'Restore portal access' : 'Pause portal access'}
                            </p>
                          </div>
                        </button>
                      </div>
                    </div>

                    {/* Danger Zone */}
                    <div className="pt-2 border-t border-slate-100 dark:border-zinc-800">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={async () => {
                          const target = managingStudent;
                          setManagingStudent(null);
                          await deleteStudent(target);
                        }}
                        className="w-full flex items-center justify-between p-3.5 rounded-xl border border-red-200/80 bg-red-50/40 hover:bg-red-50 text-[#B91C1C] dark:border-red-900/40 dark:bg-red-950/20 dark:hover:bg-red-950/35 dark:text-red-400 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <div className="flex items-center gap-2.5">
                          <Trash2 size={15} />
                          <div className="text-left">
                            <p className="text-xs font-bold">Delete Student Record</p>
                            <p className="text-[11px] text-red-700/75 dark:text-red-400/80">Permanently remove scholar record and dispatches</p>
                          </div>
                        </div>
                        <span className="text-xs font-bold">Delete</span>
                      </button>
                    </div>
                  </>
                )}

                {manageModalTab === 'academics' && (
                  <>
                    {/* Assigned Mentors Section */}
                    <div className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-4 dark:border-zinc-800 dark:bg-zinc-900/40 space-y-3">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <UserCheck size={15} className="text-slate-700 dark:text-zinc-300" />
                          <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                            Assigned Mentors ({mentorCount})
                          </h3>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const target = managingStudent;
                            setManagingStudent(null);
                            openAssignMentorModal(target);
                          }}
                          className="text-xs font-bold text-[#B91C1C] hover:underline inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Plus size={13} />
                          <span>Manage Mentors</span>
                        </button>
                      </div>

                      {Array.isArray(managingStudent.assignedTutors) && managingStudent.assignedTutors.length > 0 ? (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {managingStudent.assignedTutors.map((tm, idx) => (
                            <div key={idx} className="flex items-center gap-2.5 p-2.5 rounded-xl bg-white dark:bg-[#111114] border border-slate-200/80 dark:border-zinc-800">
                              <div className="h-8 w-8 rounded-lg bg-[#0F172A] dark:bg-zinc-800 text-white flex items-center justify-center font-bold text-xs shrink-0">
                                {tm.tutorName.charAt(0)}
                              </div>
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                                  {tm.tutorName}
                                </p>
                                <p className="text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                                  {tm.role || 'Mentor'}{tm.trackOrSubject ? ` · ${tm.trackOrSubject}` : ''}
                                </p>
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : managingStudent.tutorName ? (
                        <div className="flex items-center gap-2.5 p-2.5 rounded-xl bg-white dark:bg-[#111114] border border-slate-200/80 dark:border-zinc-800">
                          <div className="h-8 w-8 rounded-lg bg-[#0F172A] dark:bg-zinc-800 text-white flex items-center justify-center font-bold text-xs shrink-0">
                            {managingStudent.tutorName.charAt(0)}
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                              {managingStudent.tutorName}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                              Lead Mentor
                            </p>
                          </div>
                        </div>
                      ) : (
                        <p className="text-xs text-slate-500 dark:text-zinc-400">
                          No mentors assigned yet. Click Manage Mentors above to assign faculty.
                        </p>
                      )}
                    </div>

                    {/* Recursive Programme Pathway & Prior-Learning Recognition */}
                    <div className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-4 dark:border-zinc-800 dark:bg-zinc-900/40 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                            Programme Pathway &amp; Prior-Learning Recognition
                          </h3>
                          <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                            Assign programmes or sub-programmes and mark verified prior-learning credits.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const ext = extractStudentSelectedProgramIds(managingStudent, programsMap);
                            setEditingPathwayIds(ext.selectedProgramIds);
                            setEditingOptionalIds(ext.optionalProgramIds);
                            setEditingDeliveryType(managingStudent.deliveryType || 'PUBLIC_GROUP');
                          }}
                          className="text-xs font-bold text-[#B91C1C] hover:underline cursor-pointer"
                        >
                          Load Current Selection
                        </button>
                      </div>

                      <ProgramHierarchySelector
                        programsMap={programsMap}
                        selectedProgramIds={
                          editingPathwayIds.length > 0
                            ? editingPathwayIds
                            : extractStudentSelectedProgramIds(managingStudent, programsMap).selectedProgramIds
                        }
                        onChangeSelectedProgramIds={setEditingPathwayIds}
                        optionalProgramIds={editingOptionalIds}
                        onChangeOptionalProgramIds={setEditingOptionalIds}
                        priorRecognisedProgramIds={editingPriorIds}
                        onChangePriorRecognisedProgramIds={setEditingPriorIds}
                        deliveryType={editingDeliveryType}
                        onChangeDeliveryType={(deliv) => setEditingDeliveryType(deliv)}
                        allowOptionalToggle={true}
                        allowPriorLearningToggle={true}
                        compact={true}
                      />

                      <div className="flex justify-end pt-1">
                        <button
                          type="button"
                          disabled={savingPathway}
                          onClick={async () => {
                            setSavingPathway(true);
                            try {
                              const scope = await saveStudentPathwayConfiguration({
                                studentId: managingStudent.id,
                                studentUid: managingStudent.firebaseUid,
                                selectedProgramIds: editingPathwayIds,
                                optionalProgramIds: editingOptionalIds,
                                deliveryType: editingDeliveryType,
                                programsMap,
                              });
                              const actorUid = auth.currentUser?.uid || 'admin';
                              const actorName =
                                auth.currentUser?.displayName || auth.currentUser?.email || 'Administrator';
                              for (const pid of editingPriorIds) {
                                const prog = programsMap.get(pid);
                                if (prog) {
                                  await submitPriorLearningRecognition({
                                    studentId: managingStudent.id,
                                    studentName: managingStudent.fullName,
                                    program: prog,
                                    programsMap,
                                    recognitionType: 'PRIOR_COMPLETION',
                                    evidenceReference: 'Verified by administrator in Student Pathway Inspector',
                                    verificationNotes: 'Prior-learning recognition approved.',
                                    actorUid,
                                    actorName,
                                    actorRole: 'ADMIN',
                                    approveImmediately: true,
                                  });
                                }
                              }
                              const nextTrackLabel =
                                scope.selectedNodes.length > 0
                                  ? scope.selectedNodes.map((n) => n.title).join(', ')
                                  : 'Pending Programme Confirmation';
                              setManagingStudent((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      track: nextTrackLabel,
                                      selectedProgramIds: editingPathwayIds,
                                      optionalProgramIds: editingOptionalIds,
                                      deliveryType: editingDeliveryType,
                                    }
                                  : null
                              );
                              toast.success('Updated student programme pathway & prior-learning credits.');
                              await loadAllData();
                            } catch (err: any) {
                              toast.error(err?.message || 'Failed to update student pathway');
                            } finally {
                              setSavingPathway(false);
                            }
                          }}
                          className="px-4 py-2 rounded-xl bg-[#B91C1C] text-white text-xs font-bold hover:bg-[#991B1B] disabled:opacity-50 cursor-pointer"
                        >
                          {savingPathway ? 'Saving Pathway...' : 'Save Pathway & Credits'}
                        </button>
                      </div>
                    </div>
                  </>
                )}

                {manageModalTab === 'family' && (
                  <AdminStudentFamilyLinkCard
                    student={{
                      id: managingStudent.id,
                      docSource: managingStudent.docSource,
                      studentsDocId: managingStudent.studentsDocId,
                      individualStudentDocId: managingStudent.individualStudentDocId,
                      firebaseUid: managingStudent.firebaseUid,
                      fullName: managingStudent.fullName,
                      email: managingStudent.email,
                      username: managingStudent.username,
                      className: managingStudent.class,
                      programName: managingStudent.track,
                      schoolId: managingStudent.schoolId,
                      schoolName: managingStudent.schoolName,
                      parentId: managingStudent.parentId,
                      parentUid: managingStudent.parentId,
                      parentName: managingStudent.parentName,
                      parentEmail: managingStudent.parentEmail,
                      parentPhone: managingStudent.parentPhone,
                      studentType: managingStudent.studentType,
                    }}
                    onLinkUpdated={(nextParent) => {
                      setManagingStudent((prev) => {
                        if (!prev) return null;
                        const isSchool = prev.studentType === 'school' || Boolean(prev.schoolId);
                        return {
                          ...prev,
                          parentId: nextParent?.uid || '',
                          parentName: nextParent?.fullName || '',
                          parentEmail: nextParent?.email || '',
                          parentPhone: nextParent?.phone || '',
                          studentType: isSchool ? 'school' : nextParent ? 'parent' : 'personal',
                        };
                      });
                      void loadAllData();
                    }}
                  />
                )}

                {manageModalTab === 'coding-lab' && isSuperAdmin && (() => {
                  const candidateIds = Array.from(
                    new Set([
                      ...(managingStudent.selectedProgramIds || []),
                      ...(managingStudent.assignedProgramIds || []),
                    ].filter(Boolean))
                  );
                  const trackTitles = String(managingStudent.track || '')
                    .split(/[,;]+/)
                    .map((s) => s.trim().toLowerCase())
                    .filter(Boolean);
                  const assignedProgrammeHasCodingLab =
                    candidateIds.some((pid) => Boolean(programsMap.get(pid)?.hasCodingLab)) ||
                    Array.from(programsMap.values()).some(
                      (p) => trackTitles.includes(String(p.title || '').trim().toLowerCase()) && Boolean(p.hasCodingLab)
                    );
                  return (
                    <StudentCodingLabAccessPanel
                      student={{
                        id: managingStudent.id,
                        firebaseUid: managingStudent.firebaseUid,
                        email: managingStudent.email,
                        studentsDocId: managingStudent.studentsDocId,
                        individualStudentDocId: managingStudent.individualStudentDocId,
                        docSource: managingStudent.docSource,
                        fullName: managingStudent.fullName,
                        studentType: managingStudent.studentType,
                        schoolId: managingStudent.schoolId,
                        schoolName: managingStudent.schoolName,
                        accountStatus: managingStudent.accountStatus,
                        class: managingStudent.class,
                        programId: managingStudent.selectedProgramIds?.[0],
                        selectedProgramIds: managingStudent.selectedProgramIds,
                        assignedProgramIds: managingStudent.assignedProgramIds,
                        assignedProgrammeHasCodingLab,
                        codingLabAccessOverride: managingStudent.codingLabAccessOverride || null,
                      }}
                      schoolDoc={
                        managingStudent.schoolId
                          ? schools.find((sc) => sc.id === managingStudent.schoolId)?.rawData || null
                          : null
                      }
                      onOverrideUpdated={(nextOverride) => {
                        setManagingStudent((prev) =>
                          prev ? { ...prev, codingLabAccessOverride: nextOverride } : null
                        );
                        setStudents((prev) =>
                          prev.map((st) =>
                            st.id === managingStudent.id
                              ? { ...st, codingLabAccessOverride: nextOverride }
                              : st
                          )
                        );
                        triggerEntitlementRefresh();
                      }}
                    />
                  );
                })()}

                {manageModalTab === 'payments' && isSuperAdmin && (
                  <StudentProgrammePaymentsPanel
                    student={{
                      id: managingStudent.id,
                      firebaseUid: managingStudent.firebaseUid,
                      studentsDocId: managingStudent.studentsDocId,
                      individualStudentDocId: managingStudent.individualStudentDocId,
                      fullName: managingStudent.fullName,
                      email: managingStudent.email,
                      schoolId: managingStudent.schoolId,
                      schoolName: managingStudent.schoolName,
                    }}
                  />
                )}
              </div>

              {/* Sticky Footer */}
              <div className="border-t border-slate-200/80 bg-slate-50/50 px-6 py-3.5 dark:border-zinc-800 dark:bg-zinc-950/40 flex justify-end">
                <button
                  type="button"
                  onClick={() => setManagingStudent(null)}
                  className="min-h-9 px-5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* MODAL: Assign Tutor */}
      {assigningTutorStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-4 flex items-start justify-between">
              <div>
                <h2 className="text-base font-black text-slate-900 dark:text-white">
                  Assign Faculty Mentors &amp; Instructors
                </h2>
                <p className="text-xs text-slate-500">
                  Assign one or multiple dedicated mentors for {assigningTutorStudent.fullName}.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAssigningTutorStudent(null)}
                className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleAssignTutor} className="space-y-4">
              {/* Assigned Mentors List */}
              <div>
                <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                  Assigned Mentors ({selectedTutorsList.length})
                </label>
                {selectedTutorsList.length === 0 ? (
                  <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-950/60 border border-dashed border-slate-200 dark:border-slate-800 text-center text-xs text-slate-400">
                    No faculty mentors assigned yet. Add one below.
                  </div>
                ) : (
                  <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                    {selectedTutorsList.map((tm) => (
                      <div key={tm.tutorId} className="flex items-center justify-between p-3 rounded-2xl bg-slate-50 dark:bg-[#18181B] border border-slate-200 dark:border-zinc-800">
                        <div className="min-w-0">
                          <div className="text-xs font-black text-slate-900 dark:text-white flex items-center gap-2">
                            <span>{tm.tutorName}</span>
                            <span className="text-[11px] font-semibold text-slate-500 dark:text-zinc-400">
                              · {tm.role || 'Lead Mentor'}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {tm.tutorEmail} {tm.trackOrSubject ? `• ${tm.trackOrSubject}` : ''}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveMentorFromStudent(tm.tutorId)}
                          className="p-1.5 rounded-xl text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40 text-xs font-bold"
                          title="Remove this mentor"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Add a Mentor to the Student */}
              <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-3">
                <div className="text-[11px] font-black uppercase text-slate-500 dark:text-slate-400">
                  + Add Faculty Mentor
                </div>
                <div className="space-y-2">
                  <select
                    value={newMentorDraft.tutorId}
                    onChange={e => setNewMentorDraft(prev => ({ ...prev, tutorId: e.target.value }))}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-900 focus:border-brand-red focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  >
                    <option value="">-- Select Instructor / Mentor --</option>
                    {tutors.map(t => (
                      <option key={t.id} value={t.id}>{t.name} ({t.email})</option>
                    ))}
                  </select>

                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={newMentorDraft.role}
                      onChange={e => setNewMentorDraft(prev => ({ ...prev, role: e.target.value }))}
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-900 focus:border-brand-red focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    >
                      <option value="Lead Mentor">Lead Mentor</option>
                      <option value="Hardware & Electronics Instructor">Hardware & Electronics Instructor</option>
                      <option value="Coding Coach">Coding Coach</option>
                      <option value="Mathematics Specialist">Mathematics Specialist</option>
                      <option value="AI &amp; Data Guide">AI &amp; Data Guide</option>
                      <option value="Project Advisor">Project Advisor</option>
                    </select>

                    <input
                      type="text"
                      value={newMentorDraft.trackOrSubject}
                      onChange={e => setNewMentorDraft(prev => ({ ...prev, trackOrSubject: e.target.value }))}
                      placeholder="Subject / Track focus"
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-900 focus:border-brand-red focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={handleAddMentorToStudent}
                    className="w-full min-h-9 px-3 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-black dark:hover:bg-slate-700 text-white text-xs font-bold transition-colors flex items-center justify-center gap-1.5"
                  >
                    <Plus size={13} />
                    <span>Attach Mentor to Roster</span>
                  </button>
                </div>
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAssigningTutorStudent(null)}
                  className="min-h-10 flex-1 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 dark:border-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-10 flex-1 rounded-xl bg-brand-red text-xs font-bold text-white hover:bg-red-700 disabled:opacity-50"
                >
                  {saving ? 'Updating...' : `Save All (${selectedTutorsList.length}) Assignments`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: One-Time Access Pack */}
      {credentials && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900 md:p-8">
            <div className="space-y-5">
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 dark:border-emerald-900/40 dark:bg-emerald-950/20">
                <div className="flex items-start gap-3">
                  <CheckCircle2 className="mt-0.5 text-emerald-600 shrink-0" size={20} aria-hidden="true" />
                  <div>
                    <p className="text-sm font-black text-emerald-900 dark:text-emerald-200">
                      Access Pack for {credentials.fullName}
                    </p>
                    <p className="mt-1 text-xs text-emerald-800 dark:text-emerald-300">
                      Copy these credentials and deliver them securely to the student or parent.
                    </p>
                  </div>
                </div>
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Student Username</p>
                    <p className="mt-0.5 truncate font-mono text-sm font-black text-slate-900 dark:text-white">
                      {credentials.username}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyToClipboard(credentials.username, 'Username')}
                    className="rounded-lg p-2 text-slate-500 hover:bg-white hover:text-brand-red dark:hover:bg-slate-800"
                    title="Copy username"
                  >
                    <Copy size={15} />
                  </button>
                </div>

                <div className="flex items-center justify-between gap-3 rounded-xl border border-[#B91C1C]/30 bg-red-50/30 p-3 dark:border-red-900/50 dark:bg-red-950/15">
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400">Student Access Code</p>
                    <p className="mt-0.5 truncate font-mono text-sm font-black text-[#B91C1C] dark:text-red-400">
                      {credentials.accessCode}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyToClipboard(credentials.accessCode, 'Access Code')}
                    className="rounded-lg p-2 text-slate-500 hover:bg-white hover:text-[#B91C1C] dark:hover:bg-zinc-800 cursor-pointer"
                    title="Copy access code"
                  >
                    <Copy size={15} />
                  </button>
                </div>

                <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Portal Login Path</p>
                    <p className="mt-0.5 truncate font-mono text-xs font-bold text-slate-700 dark:text-slate-300">
                      /portal (Select Student Tab)
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyToClipboard(`${window.location.origin}/portal`, 'Portal URL')}
                    className="rounded-lg p-2 text-slate-500 hover:bg-white hover:text-brand-red dark:hover:bg-slate-800"
                    title="Copy portal URL"
                  >
                    <Copy size={15} />
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setCredentials(null)}
                className="min-h-11 w-full rounded-xl bg-brand-red text-xs font-bold text-white shadow-md shadow-brand-red/20 hover:bg-red-700"
              >
                Done &amp; Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Student Name Modal */}
      {editingNameStudent && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/65 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-student-name-title"
        >
          <form
            onSubmit={handleSaveStudentName}
            className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] shadow-2xl overflow-hidden"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-zinc-800">
              <div>
                <h2 id="edit-student-name-title" className="text-sm font-bold text-slate-900 dark:text-white">
                  Edit Student Name
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                  Syncs across student, parent, school, billing, and examination records.
                </p>
              </div>
              <button
                type="button"
                disabled={savingStudentName}
                onClick={() => setEditingNameStudent(null)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                aria-label="Close edit name dialog"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="admin-edit-student-fullname"
                  className="block text-xs font-semibold text-slate-700 dark:text-zinc-300"
                >
                  Corrected Full Name *
                </label>
                <input
                  id="admin-edit-student-fullname"
                  type="text"
                  required
                  minLength={2}
                  maxLength={120}
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  disabled={savingStudentName}
                  placeholder="Enter student full name"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-zinc-700 bg-white dark:bg-[#09090B] text-sm font-semibold text-slate-900 dark:text-white focus:border-[#B91C1C] outline-none"
                />
                {editingNameStudent.username && (
                  <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                    Account ID: <span className="font-mono">@{editingNameStudent.username}</span> (unchanged)
                  </p>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-zinc-800">
                <button
                  type="button"
                  disabled={savingStudentName}
                  onClick={() => setEditingNameStudent(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 text-xs font-semibold text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingStudentName || nameDraft.trim().length < 2}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#B91C1C] hover:bg-red-800 text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
                >
                  <Save size={13} />
                  <span>{savingStudentName ? 'Saving…' : 'Save Name'}</span>
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

export default AdminStudents;
