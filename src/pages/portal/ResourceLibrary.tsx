import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { 
  BookOpen, Search, Download, Bookmark, 
  Eye, CheckCircle2, Copy, Printer, 
  X, Terminal, Loader2, Zap, Users,
  Plus, Check, School, GraduationCap,
  FileText, ExternalLink, HelpCircle, Layers,
  ChevronRight, AlertCircle, Calendar, Mail, Trash2
} from 'lucide-react';
import { collection, getDocs, getDoc, doc, setDoc, addDoc, deleteDoc, limit, query, where, serverTimestamp } from 'firebase/firestore';
import { auth, db } from '../../lib/firebase';
import { useToast } from '../../contexts/ToastContext';
import SEO from '../../components/ui/SEO';
import { ResourceListView } from '../../components/portal/ResourceListView';
import {
  ResourceClassCheckboxDropdown,
  STANDARD_RESOURCE_CLASSES,
  normalizeResourceAssignedClasses,
} from '../../components/portal/ResourceClassCheckboxDropdown';
import { normalizeClassName } from '../../lib/classes';
import { triggerResourceNotification } from '../../utils/resourceTracking';
import { fetchAcademicStudentsFallback, fetchAcademicSchoolsFallback } from '../../lib/academicFallback';
import {
  buildResourceCreatorMetadata,
  canDeleteResource,
  isAdminRole,
  isStaffRole,
} from '../../lib/resourcePermissions';
import {
  fetchAllProgramsMap,
  PRIMARY_PROGRAM_ROOTS,
  KNOWN_SUB_PROGRAMMES,
} from '../../lib/programHierarchy';

export interface ResourceDocument {
  id: string;
  title: string;
  category: 'student' | 'school' | 'both' | 'staff' | 'all';
  subject: string;
  programId?: string;
  programName?: string;
  assignedProgramId?: string;
  assignedProgramName?: string;
  isGeneralResource?: boolean;
  classLevel: string;
  docType:
    | 'PDF'
    | 'Document'
    | 'Image'
    | 'Video'
    | 'External Link'
    | 'Lesson Note'
    | 'Syllabus'
    | 'Practical Worksheet'
    | 'Cheatsheet'
    | 'Past Exam';
  description: string;
  fileUrl?: string;
  fileSize?: string;
  downloadCount?: number;
  term?: string;
  author?: string;
  assignedClasses?: string[];
  classInstructions?: string;
  schoolId?: string;
  schoolName?: string;
  isClassAssigned?: boolean;
  content?: {
    overview: string;
    learningObjectives: string[];
    keyConcepts: { heading: string; detail: string; codeSnippet?: string }[];
    practiceExercises: string[];
    furtherReading?: string;
  };
  tags?: string[];
  dateAdded?: string;
  isFeatured?: boolean;
  _collection?: string;
  sourceLabel?: string;
  createdByUid?: string;
  uploadedByUid?: string;
  createdByEmail?: string;
  uploadedByEmail?: string;
  createdByName?: string;
  createdByRole?: string;
  assignedBy?: string;
  tutorId?: string;
  staffId?: string;
  studentId?: string;
  studentName?: string;
}

interface ResourceLibraryProps {
  role?: 'student' | 'school' | 'staff' | 'parent' | 'all';
}

const STANDARD_SCHOOL_CLASSES = STANDARD_RESOURCE_CLASSES;

const DOC_TYPES = [
  'All Types',
  'Lesson Note',
  'PDF',
  'Document',
  'Image',
  'Video',
  'External Link',
  'Syllabus',
  'Practical Worksheet',
  'Cheatsheet',
  'Past Exam'
];

// Helper to check if student class matches assigned classes or classLevel
const checkClassMatch = (targetClass: string, assignedClasses?: string[], classLevel?: string): boolean => {
  if (!targetClass) return true;
  const normalizedTarget = normalizeClassName(targetClass) || targetClass.trim();
  const normalizedAssigned = normalizeResourceAssignedClasses(assignedClasses, classLevel);
  if (normalizedAssigned.includes('All Classes')) {
    return true;
  }
  return normalizedAssigned.some(
    (c) => c.toLowerCase() === normalizedTarget.toLowerCase()
  );
};

const getDocTypeStyle = (type?: string) => {
  switch (type) {
    case 'Past Exam':
    case 'Syllabus':
      return 'text-[#B91C1C] dark:text-red-400';
    default:
      return 'text-[#1E293B] dark:text-slate-300';
  }
};

export const ResourceLibrary: React.FC<ResourceLibraryProps> = ({ role = 'all' }) => {
  const { toast } = useToast();
  const [resources, setResources] = useState<ResourceDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [canManageCurriculum, setCanManageCurriculum] = useState(false);
  const [isCurrentUserAdmin, setIsCurrentUserAdmin] = useState(false);
  const [currentUserRole, setCurrentUserRole] = useState<string>(role);
  const [currentUserName, setCurrentUserName] = useState<string>('');
  const [deleteTarget, setDeleteTarget] = useState<ResourceDocument | null>(null);
  const [deletingResource, setDeletingResource] = useState(false);

  useEffect(() => {
    let active = true;
    const resolveCurriculumPermission = async () => {
      if (!auth.currentUser) {
        if (active) {
          setCanManageCurriculum(false);
          setIsCurrentUserAdmin(false);
          setCurrentUserRole(role);
        }
        return;
      }
      try {
        const uid = auth.currentUser.uid;
        const [userSnap, adminSnap, tokenResult] = await Promise.all([
          getDoc(doc(db, 'users', uid)).catch(() => null),
          getDoc(doc(db, 'admins', uid)).catch(() => null),
          auth.currentUser.getIdTokenResult().catch(() => null),
        ]);
        const userData = userSnap?.data() || {};
        const userRole = String(userData.role || role || '').toLowerCase();
        const isTutor = isStaffRole(userRole) || role === 'staff';
        const isAdmin =
          Boolean(adminSnap?.exists()) ||
          isAdminRole(userRole) ||
          Boolean(tokenResult?.claims?.super_admin) ||
          Boolean(tokenResult?.claims?.admin) ||
          Boolean(tokenResult?.claims?.isAdmin);

        if (active) {
          setIsCurrentUserAdmin(isAdmin);
          setCurrentUserRole(isAdmin ? 'admin' : userRole || role);
          setCurrentUserName(
            String(
              userData.fullName ||
                userData.name ||
                auth.currentUser.displayName ||
                auth.currentUser.email ||
                'Portal Educator'
            )
          );
          setCanManageCurriculum(isAdmin || (role === 'staff' && isTutor));
        }
      } catch (error) {
        console.warn('Curriculum upload permission check failed:', error);
        if (active) {
          setCanManageCurriculum(role === 'staff');
          setIsCurrentUserAdmin(false);
        }
      }
    };
    void resolveCurriculumPermission();
    return () => { active = false; };
  }, [role]);

  // Student Session Context
  const [studentInfo, setStudentInfo] = useState<{
    docId: string;
    studentClass: string;
    schoolId: string;
    schoolName: string;
    programId?: string;
    programName?: string;
    hasResources?: boolean;
  }>({
    docId: sessionStorage.getItem('studentDocId') || '',
    studentClass: sessionStorage.getItem('studentClass') || '',
    schoolId: sessionStorage.getItem('schoolId') || '',
    schoolName: sessionStorage.getItem('schoolName') || '',
    programId: sessionStorage.getItem('studentProgramId') || '',
    programName: sessionStorage.getItem('studentProgramName') || '',
    hasResources: true
  });

  // School Session Context
  const schoolId = sessionStorage.getItem('schoolId') || '';
  const schoolName = sessionStorage.getItem('schoolName') || 'Institutional Partner';

  // Bookmarks
  const [bookmarkedIds, setBookmarkedIds] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('jaystarbliss_bookmarked_resources');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  // Active Document Reader Modal
  const [previewDoc, setPreviewDoc] = useState<ResourceDocument | null>(null);

  // Class Assignment Modal State
  const [assignModalDoc, setAssignModalDoc] = useState<ResourceDocument | null>(null);
  const [assignSelectedClasses, setAssignSelectedClasses] = useState<string[]>([]);
  const [assignInstructions, setAssignInstructions] = useState('');
  const [savingAssignment, setSavingAssignment] = useState(false);

  // New Resource Upload Modal State (for tutors, school admins & super admins)
  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);
  const [authorisedSchools, setAuthorisedSchools] = useState<{ id: string; name: string }[]>([]);
  const [registeredPrograms, setRegisteredPrograms] = useState<
    { id: string; title: string; isSubProgram?: boolean }[]
  >([]);
  const [privateLearners, setPrivateLearners] = useState<{
    id: string;
    name: string;
    class: string;
    isPrivate?: boolean;
    schoolName?: string;
    parentName?: string;
  }[]>([]);
  const [learnerTab, setLearnerTab] = useState<'all' | 'school' | 'private'>('all');
  const [uploadForm, setUploadForm] = useState({
    title: '',
    programId: 'all',
    programName: 'All Programmes (Universal)',
    subject: 'All Programmes (Universal)',
    docType: 'Lesson Note' as ResourceDocument['docType'],
    classLevel: 'All Classes',
    assignedClasses: ['All Classes'],
    audienceMode: 'SCHOOL_CLASS' as 'GENERAL' | 'SCHOOL_CLASS' | 'PRIVATE_LEARNERS',
    targetSchoolId: '',
    targetStudentIds: [] as string[],
    description: '',
    fileUrl: '',
    classInstructions: ''
  });
  const [uploadSubmitting, setUploadSubmitting] = useState(false);

  // Load registered programs & sub-programs, authorised schools, and assigned learners for tutors/staff/schools
  useEffect(() => {
    let mounted = true;
    const loadTargets = async () => {
      try {
        const [progMap, fallbackSchools, fallbackStudents] = await Promise.all([
          fetchAllProgramsMap().catch(() => new Map()),
          role === 'staff' || role === 'school'
            ? fetchAcademicSchoolsFallback().catch(() => [])
            : Promise.resolve([]),
          role === 'staff' || role === 'school'
            ? fetchAcademicStudentsFallback({ scope: role === 'school' ? 'school' : 'tutor', schoolId }).catch(() => [])
            : Promise.resolve([]),
        ]);

        // Build unified registered programs + sub-programs catalog
        const progByTitle = new Map<string, { id: string; title: string; isSubProgram?: boolean }>();
        PRIMARY_PROGRAM_ROOTS.forEach((root) => {
          progByTitle.set(root.title.toLowerCase(), {
            id: root.slug || root.title,
            title: root.title,
            isSubProgram: false,
          });
        });
        KNOWN_SUB_PROGRAMMES.forEach((sub) => {
          progByTitle.set(sub.title.toLowerCase(), {
            id: sub.slug || sub.title,
            title: sub.title,
            isSubProgram: true,
          });
        });
        progMap.forEach((rec) => {
          const title = (rec.title || '').trim();
          if (!title) return;
          const key = title.toLowerCase();
          if (!progByTitle.has(key)) {
            progByTitle.set(key, {
              id: rec.id,
              title,
              isSubProgram: Boolean(rec.isSubProgram || rec.parentProgramId),
            });
          }
        });

        const mySchools = fallbackSchools
          .filter((s: any) => (role === 'school' ? s.id === schoolId : true))
          .map((s: any) => {
            if (Array.isArray(s.programs)) {
              s.programs.forEach((sp: any) => {
                const spName = String(sp?.name || sp?.title || '').trim();
                if (spName && !progByTitle.has(spName.toLowerCase())) {
                  progByTitle.set(spName.toLowerCase(), {
                    id: String(sp?.id || spName),
                    title: spName,
                    isSubProgram: false,
                  });
                }
              });
            }
            return { id: s.id, name: s.name || s.schoolName || 'Partner School' };
          });

        const sortedPrograms = Array.from(progByTitle.values()).sort((a, b) => {
          if (Boolean(a.isSubProgram) !== Boolean(b.isSubProgram)) {
            return a.isSubProgram ? 1 : -1;
          }
          return a.title.localeCompare(b.title);
        });

        const learners = fallbackStudents.map((sd: any) => {
          const isPriv = sd.assignmentCategory === 'private' || (!sd.schoolId && sd.assignmentCategory !== 'school');
          return {
            id: sd.id,
            name: sd.fullName || sd.studentName || sd.name || 'Assigned Learner',
            class: sd.class || sd.grade || 'General',
            isPrivate: isPriv,
            schoolName: sd.schoolName || '',
            parentName: sd.parentName || '',
          };
        });
        if (mounted) {
          setRegisteredPrograms(sortedPrograms);
          setAuthorisedSchools(mySchools);
          setPrivateLearners(learners);
          if (role === 'staff' && mySchools.length === 1) {
            setUploadForm((prev) => ({
              ...prev,
              targetSchoolId: prev.targetSchoolId || mySchools[0].id,
            }));
          }
        }
      } catch {
        // Ignore target lookup error
      }
    };
    void loadTargets();
    return () => {
      mounted = false;
    };
  }, [role, schoolId]);

  // Fetch Firestore resources dynamically
  const fetchFirestoreResources = useCallback(async () => {
    try {
      setLoading(true);
      const currentUid = auth.currentUser?.uid || '';
      const sDocId = sessionStorage.getItem('studentDocId') || '';
      const sClass = sessionStorage.getItem('studentClass') || '';
      const sSchoolId = sessionStorage.getItem('schoolId') || '';
      const sSchoolName = sessionStorage.getItem('schoolName') || '';

      setStudentInfo({
        docId: sDocId,
        studentClass: sClass,
        schoolId: sSchoolId,
        schoolName: sSchoolName
      });

      let dbItems: ResourceDocument[] = [];

      if (role === 'school') {
        const [resSnap, schoolResSnap] = await Promise.all([
          getDocs(query(collection(db, 'resources'), limit(150))).catch(() => ({ docs: [] } as any)),
          getDocs(query(collection(db, 'schoolResources'), limit(150))).catch(() => ({ docs: [] } as any))
        ]);

        const taggedList = [
          ...resSnap.docs.map((dDoc: any) => ({ dDoc, col: 'resources', label: 'General Resource' })),
          ...schoolResSnap.docs.map((dDoc: any) => ({ dDoc, col: 'schoolResources', label: 'School Resource' })),
        ];

        dbItems = taggedList
          .filter(({ dDoc, col }) => {
            if (col !== 'schoolResources') return true;
            const d = dDoc.data();
            const rSchoolId = d.assignedSchoolId || d.schoolId || '';
            if (!rSchoolId || rSchoolId === 'all') return true;
            return !sSchoolId || rSchoolId === sSchoolId;
          })
          .map(({ dDoc, col, label }) => {
            const d = dDoc.data();
            const isGeneral =
              col === 'resources' ||
              d.assignedSchoolId === 'all' ||
              d.schoolId === 'all' ||
              d.category === 'both';
            const resolvedProgName =
              d.assignedProgramName || d.programName || d.subject || d.subjectTrack || 'All Programmes (Universal)';
            return {
              id: dDoc.id,
              _collection: col,
              sourceLabel: isGeneral ? 'General Resource' : label,
              isGeneralResource: isGeneral,
              title: d.title || 'Curriculum Resource',
              category: (d.category as any) || 'school',
              subject: resolvedProgName,
              programId: d.assignedProgramId || d.programId || 'all',
              programName: resolvedProgName,
              assignedProgramId: d.assignedProgramId || d.programId || 'all',
              assignedProgramName: resolvedProgName,
              classLevel: d.classLevel || d.gradeLevel || 'All Classes',
              docType: (d.type as any) || (d.docType as any) || 'Lesson Note',
              description: d.description || 'Institutional lesson plan, worksheet or syllabus.',
              fileUrl: d.fileUrl || d.url || '',
              fileSize: d.fileSize || 'PDF Document',
              author: d.author || d.createdByName || d.instructor || 'Jaystarbliss Tutors',
              assignedClasses: Array.isArray(d.assignedClasses) ? d.assignedClasses : (d.targetClass ? [d.targetClass] : (d.class ? [d.class] : [])),
              classInstructions: d.classInstructions || d.instructions || '',
              schoolId: d.schoolId || sSchoolId,
              schoolName: isGeneral ? '' : (d.schoolName || sSchoolName),
              createdByUid: d.createdByUid || '',
              uploadedByUid: d.uploadedByUid || '',
              createdByEmail: d.createdByEmail || '',
              uploadedByEmail: d.uploadedByEmail || '',
              createdByName: d.createdByName || d.author || '',
              createdByRole: d.createdByRole || '',
              assignedBy: d.assignedBy || '',
              tutorId: d.tutorId || '',
              staffId: d.staffId || '',
              dateAdded: d.timestamp?.toDate ? d.timestamp.toDate().toISOString() : (d.assignedAt?.toDate ? d.assignedAt.toDate().toISOString() : (d.dateAdded || d.createdAt || '')),
              tags: d.tags || ['Curriculum Resource'],
              content: d.content
            };
          });
      } else if (role === 'staff') {
        const currentEmail = (auth.currentUser?.email || '').toLowerCase();
        const personalQueries: Promise<any>[] = [];
        if (currentUid) {
          personalQueries.push(
            getDocs(query(collection(db, 'personalResources'), where('createdByUid', '==', currentUid))).catch(() => ({ docs: [] })),
            getDocs(query(collection(db, 'personalResources'), where('tutorId', '==', currentUid))).catch(() => ({ docs: [] }))
          );
        }
        if (currentEmail) {
          personalQueries.push(
            getDocs(query(collection(db, 'personalResources'), where('assignedBy', '==', currentEmail))).catch(() => ({ docs: [] }))
          );
        }

        const [resSnap, staffSnap, schoolResSnap, ...personalSnaps] = await Promise.all([
          getDocs(query(collection(db, 'resources'), limit(150))).catch(() => ({ docs: [] } as any)),
          getDocs(query(collection(db, 'staffGeneralResources'), limit(150))).catch(() => ({ docs: [] } as any)),
          getDocs(query(collection(db, 'schoolResources'), limit(150))).catch(() => ({ docs: [] } as any)),
          ...personalQueries,
        ]);

        const staffMap = new Map<string, ResourceDocument>();
        const taggedEntries = [
          ...resSnap.docs.map((dDoc: any) => ({ dDoc, col: 'resources', label: 'General Resource' })),
          ...staffSnap.docs.map((dDoc: any) => ({ dDoc, col: 'staffGeneralResources', label: 'Staff Resource' })),
          ...schoolResSnap.docs.map((dDoc: any) => ({ dDoc, col: 'schoolResources', label: 'School Resource' })),
          ...personalSnaps.flatMap((snap: any) =>
            (snap?.docs || []).map((dDoc: any) => ({ dDoc, col: 'personalResources', label: 'Private Learner' }))
          ),
        ];

        taggedEntries.forEach(({ dDoc, col, label }) => {
          const compositeKey = `${col}:${dDoc.id}`;
          if (staffMap.has(compositeKey)) return;
          const d = dDoc.data();
          const isGeneral =
            col === 'resources' ||
            d.assignedSchoolId === 'all' ||
            d.schoolId === 'all' ||
            d.category === 'both';
          const resolvedProgName =
            d.assignedProgramName || d.programName || d.subject || d.subjectTrack || 'All Programmes (Universal)';
          staffMap.set(compositeKey, {
            id: dDoc.id,
            _collection: col,
            sourceLabel: isGeneral ? 'General Resource' : label,
            isGeneralResource: isGeneral,
            title: d.title || 'Teaching Resource',
            category: 'staff',
            subject: resolvedProgName,
            programId: d.assignedProgramId || d.programId || 'all',
            programName: resolvedProgName,
            assignedProgramId: d.assignedProgramId || d.programId || 'all',
            assignedProgramName: resolvedProgName,
            classLevel: d.classLevel || d.gradeLevel || 'All Classes',
            docType: (d.type as any) || (d.docType as any) || 'Lesson Note',
            description: d.description || 'Teaching material and curriculum resources.',
            fileUrl: d.fileUrl || d.url || '',
            fileSize: d.fileSize || 'Document',
            author: d.author || d.createdByName || d.instructor || 'Jaystarbliss Studios',
            assignedClasses: Array.isArray(d.assignedClasses) ? d.assignedClasses : (d.targetClass ? [d.targetClass] : []),
            classInstructions: d.classInstructions || '',
            schoolId: d.schoolId || '',
            schoolName: isGeneral ? '' : (d.schoolName || ''),
            studentId: d.studentId || '',
            studentName: d.studentName || '',
            createdByUid: d.createdByUid || '',
            uploadedByUid: d.uploadedByUid || '',
            createdByEmail: d.createdByEmail || '',
            uploadedByEmail: d.uploadedByEmail || '',
            createdByName: d.createdByName || d.author || '',
            createdByRole: d.createdByRole || '',
            assignedBy: d.assignedBy || '',
            tutorId: d.tutorId || '',
            staffId: d.staffId || '',
            dateAdded: d.timestamp?.toDate ? d.timestamp.toDate().toISOString() : (d.assignedAt?.toDate ? d.assignedAt.toDate().toISOString() : (d.dateAdded || d.createdAt || '')),
            tags: d.tags || ['Teaching Material'],
            content: d.content
          });
        });
        dbItems = Array.from(staffMap.values());
      } else if (role === 'student') {
        // Resolve student program, class, and permissions
        let studentProgramId = '';
        let studentProgramName = 'General Programme';
        let studentHasResources = true;
        let effectiveStudentClass = normalizeClassName(sClass) || sClass;
        let effectiveSchoolId = sSchoolId;
        let effectiveSchoolName = sSchoolName;

        const lookupDocId = sDocId || currentUid;
        if (lookupDocId) {
          try {
            const [sSnap, iSnap] = await Promise.all([
              getDoc(doc(db, 'students', lookupDocId)).catch(() => null),
              getDoc(doc(db, 'individualStudents', lookupDocId)).catch(() => null)
            ]);
            const sData = sSnap?.exists() ? sSnap.data() : (iSnap?.exists() ? iSnap.data() : null);
            if (sData) {
              studentProgramId = sData.programId || sData.assignedProgramId || '';
              studentProgramName = sData.programName || sData.program || sData.plan || sData.track || 'General Programme';
              const dbClass = normalizeClassName(sData.class || sData.classLevel || sData.grade || '') || String(sData.class || sData.classLevel || sData.grade || '').trim();
              if (dbClass) {
                effectiveStudentClass = dbClass;
                sessionStorage.setItem('studentClass', dbClass);
              }
              if (!effectiveSchoolId && sData.schoolId) {
                effectiveSchoolId = String(sData.schoolId);
                sessionStorage.setItem('schoolId', effectiveSchoolId);
              }
              if (!effectiveSchoolName && sData.schoolName) {
                effectiveSchoolName = String(sData.schoolName);
                sessionStorage.setItem('schoolName', effectiveSchoolName);
              }
            }
          } catch (e) {
            console.warn('Student record fetch notice:', e);
          }
        }

        // If school is present, resolve school programs
        if (effectiveSchoolId) {
          try {
            const schDoc = await getDoc(doc(db, 'schools', effectiveSchoolId));
            if (schDoc.exists()) {
              const schData = schDoc.data();
              const schPrograms: any[] = Array.isArray(schData.programs) ? schData.programs : [];
              if (schPrograms.length > 0) {
                let matched = schPrograms.find(p => p.id === studentProgramId || (p.name && p.name.toLowerCase() === studentProgramName.toLowerCase()));
                if (!matched) {
                  matched = schPrograms.find(p => p.isGeneralProgram) || schPrograms[0];
                }
                if (matched) {
                  studentProgramId = matched.id || studentProgramId;
                  studentProgramName = matched.name || studentProgramName;
                  studentHasResources = matched.hasResources !== false;
                }
              }
            }
          } catch (e) {
            console.warn('School lookup notice:', e);
          }
        }

        setStudentInfo(prev => ({
          ...prev,
          studentClass: effectiveStudentClass || prev.studentClass,
          schoolId: effectiveSchoolId || prev.schoolId,
          schoolName: effectiveSchoolName || prev.schoolName,
          programId: studentProgramId,
          programName: studentProgramName,
          hasResources: studentHasResources
        }));

        // Students can access:
        // 1. General curriculum resources uploaded to `resources`
        // 2. School resources uploaded for their affiliated school AND matching their class/grade
        // 3. Personal resources assigned specifically to this student
        const generalPromise = getDocs(query(collection(db, 'resources'), limit(150))).catch(() => ({ docs: [] }));
        const schoolPromise = effectiveSchoolId
          ? getDocs(query(collection(db, 'schoolResources'), where('schoolId', '==', effectiveSchoolId), limit(150))).catch(() =>
              getDocs(query(collection(db, 'schoolResources'), limit(150))).catch(() => ({ docs: [] }))
            )
          : getDocs(query(collection(db, 'schoolResources'), limit(150))).catch(() => ({ docs: [] }));

        const learnerIds = Array.from(new Set([sDocId, currentUid].filter(Boolean)));
        const personalPromises = learnerIds.map((id) =>
          getDocs(query(collection(db, 'personalResources'), where('studentId', '==', id))).catch(() => ({ docs: [] }))
        );

        const [generalRes, schoolRes, ...personalResList] = await Promise.all([
          generalPromise,
          schoolPromise,
          ...personalPromises,
        ]);

        const taggedFetchedDocs: Array<{ dDoc: any; col: string }> = [
          ...(generalRes?.docs || []).map((dDoc: any) => ({ dDoc, col: 'resources' })),
          ...(schoolRes?.docs || []).map((dDoc: any) => ({ dDoc, col: 'schoolResources' })),
          ...personalResList.flatMap((res: any) =>
            (res?.docs || []).map((dDoc: any) => ({ dDoc, col: 'personalResources' }))
          ),
        ];

        const seenMap = new Map<string, ResourceDocument>();

        taggedFetchedDocs.forEach(({ dDoc, col }) => {
          const d = dDoc.data();
          const docId = dDoc.id;
          const mapKey = `${col}:${docId}`;
          if (seenMap.has(mapKey)) return;

          const isGeneralResource =
            col === 'resources' ||
            d.assignedSchoolId === 'all' ||
            d.schoolId === 'all' ||
            d.category === 'both';

          if (col !== 'personalResources') {
            // Scope check 1: School scoping
            const rSchoolId = d.assignedSchoolId || d.schoolId || '';
            if (rSchoolId && rSchoolId !== 'all') {
              if (!effectiveSchoolId || rSchoolId !== effectiveSchoolId) {
                return; // Not for this student's school
              }
            } else if (col === 'schoolResources' && !isGeneralResource && !effectiveSchoolId) {
              return; // Private student should not see school-only resources
            }

            // Scope check 2: Programme scoping
            const rProgId = d.assignedProgramId || d.programId || '';
            const rProgName = d.assignedProgramName || d.programName || '';
            if (
              rProgId &&
              rProgId !== 'all' &&
              rProgName.toLowerCase() !== 'all programmes (universal)'
            ) {
              const matchesProgId = Boolean(studentProgramId && rProgId === studentProgramId);
              const matchesProgName = Boolean(
                studentProgramName &&
                  rProgName &&
                  (rProgName.toLowerCase() === studentProgramName.toLowerCase() ||
                    studentProgramName.toLowerCase().includes(rProgName.toLowerCase()) ||
                    rProgName.toLowerCase().includes(studentProgramName.toLowerCase()))
              );
              if (!matchesProgId && !matchesProgName) {
                return; // Exclude because student is on a different programme
              }
            }
          }

          const assignedClasses: string[] = Array.isArray(d.assignedClasses)
            ? d.assignedClasses
            : d.targetClass
            ? [d.targetClass]
            : d.class
            ? [d.class]
            : [];

          const isClassAssigned = effectiveStudentClass
            ? checkClassMatch(effectiveStudentClass, assignedClasses, d.classLevel || d.gradeLevel)
            : true;

          // Strict Class Scope Enforcement: If assigned to specific class(es) and this student is not in that class, exclude it!
          if (col !== 'personalResources' && !isClassAssigned) {
            return;
          }

          const resolvedProgName =
            d.assignedProgramName || d.programName || d.subject || d.subjectTrack || 'All Programmes (Universal)';

          seenMap.set(mapKey, {
            id: docId,
            _collection: col,
            sourceLabel: isGeneralResource
              ? 'General Resource'
              : col === 'personalResources'
              ? 'Personal Resource'
              : 'School Resource',
            isGeneralResource,
            title: d.title || 'Learning Resource',
            category: (d.category as any) || (d.schoolId ? 'school' : 'student'),
            subject: resolvedProgName,
            programId: d.assignedProgramId || d.programId || 'all',
            programName: resolvedProgName,
            assignedProgramId: d.assignedProgramId || d.programId || 'all',
            assignedProgramName: resolvedProgName,
            classLevel: d.classLevel || d.gradeLevel || 'All Classes',
            docType: (d.type as any) || (d.docType as any) || 'Lesson Note',
            description: d.description || 'Lesson materials, practical exercises and guides.',
            fileUrl: d.fileUrl || d.url || '',
            fileSize: d.fileSize || 'PDF Document',
            author: d.author || d.createdByName || d.instructor || 'Jaystarbliss Tutors',
            assignedClasses,
            classInstructions: d.classInstructions || d.instructions || '',
            schoolId: d.schoolId || '',
            schoolName: isGeneralResource ? '' : (d.schoolName || ''),
            isClassAssigned,
            dateAdded: d.timestamp?.toDate ? d.timestamp.toDate().toISOString() : (d.assignedAt?.toDate ? d.assignedAt.toDate().toISOString() : (d.dateAdded || d.createdAt || '')),
            tags: d.tags || ['Study Material'],
            content: d.content
          });
        });

        dbItems = Array.from(seenMap.values());
      } else {
        // Parent or general visitor
        let learnerIds = [sDocId, currentUid].filter(Boolean);
        let childClasses = new Set<string>();
        if (role === 'parent' && currentUid) {
          try {
            const childSnap = await getDocs(query(collection(db, 'individualStudents'), where('parentId', '==', currentUid)));
            learnerIds = [...new Set([...learnerIds, ...childSnap.docs.map(d => d.id)])];
            childSnap.docs.forEach((cd) => {
              const cData = cd.data();
              const normC = normalizeClassName(cData.class || cData.classLevel || cData.grade || '');
              if (normC) childClasses.add(normC);
            });
          } catch {}
        }

        const [resSnap, schoolResSnap, ...personalDocs] = await Promise.all([
          getDocs(query(collection(db, 'resources'), limit(150))).catch(() => ({ docs: [] })),
          getDocs(query(collection(db, 'schoolResources'), limit(150))).catch(() => ({ docs: [] })),
          ...learnerIds.map(id => getDocs(query(collection(db, 'personalResources'), where('studentId', '==', id), limit(100))).catch(() => ({ docs: [] })))
        ]);

        const taggedCombined = [
          ...resSnap.docs.map((dDoc: any) => ({ dDoc, col: 'resources' })),
          ...schoolResSnap.docs.map((dDoc: any) => ({ dDoc, col: 'schoolResources' })),
          ...personalDocs.flatMap((p: any) => (p.docs || []).map((dDoc: any) => ({ dDoc, col: 'personalResources' }))),
        ];
        const seenMap = new Map<string, ResourceDocument>();

        taggedCombined.forEach(({ dDoc, col }) => {
          const d = dDoc.data();
          const mapKey = `${col}:${dDoc.id}`;
          if (seenMap.has(mapKey)) return;

          const isGeneralResource =
            col === 'resources' ||
            d.assignedSchoolId === 'all' ||
            d.schoolId === 'all' ||
            d.category === 'both';

          const assignedClasses: string[] = Array.isArray(d.assignedClasses)
            ? d.assignedClasses
            : d.targetClass
            ? [d.targetClass]
            : [];

          if (col !== 'personalResources' && childClasses.size > 0) {
            const matchesAnyChildClass = Array.from(childClasses).some((cc) =>
              checkClassMatch(cc, assignedClasses, d.classLevel || d.gradeLevel)
            );
            if (!matchesAnyChildClass) return;
          }

          const resolvedProgName =
            d.assignedProgramName || d.programName || d.subject || d.subjectTrack || 'All Programmes (Universal)';

          seenMap.set(mapKey, {
            id: dDoc.id,
            _collection: col,
            sourceLabel: isGeneralResource
              ? 'General Resource'
              : col === 'personalResources'
              ? 'Personal Resource'
              : 'School Resource',
            isGeneralResource,
            title: d.title || 'Curriculum Resource',
            category: (d.category as any) || 'student',
            subject: resolvedProgName,
            programId: d.assignedProgramId || d.programId || 'all',
            programName: resolvedProgName,
            assignedProgramId: d.assignedProgramId || d.programId || 'all',
            assignedProgramName: resolvedProgName,
            classLevel: d.classLevel || d.gradeLevel || 'All Classes',
            docType: (d.type as any) || (d.docType as any) || 'Lesson Note',
            description: d.description || 'Reference notes, syllabus, or worksheet.',
            fileUrl: d.fileUrl || d.url || '',
            fileSize: d.fileSize || 'PDF Document',
            author: d.author || d.createdByName || d.instructor || 'Jaystarbliss Tutors',
            assignedClasses,
            classInstructions: d.classInstructions || '',
            schoolId: d.schoolId || '',
            schoolName: isGeneralResource ? '' : (d.schoolName || ''),
            dateAdded: d.timestamp?.toDate ? d.timestamp.toDate().toISOString() : (d.dateAdded || d.createdAt || ''),
            tags: d.tags || ['Study Material'],
            content: d.content
          });
        });

        dbItems = Array.from(seenMap.values());
      }

      setResources(dbItems);
    } catch (err) {
      console.warn('Could not fetch resources:', err);
      setResources([]);
    } finally {
      setLoading(false);
    }
  }, [role]);

  useEffect(() => {
    fetchFirestoreResources();
  }, [fetchFirestoreResources]);

  // Handle bookmark toggle
  const toggleBookmark = (id: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setBookmarkedIds(prev => {
      const updated = prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id];
      try {
        localStorage.setItem('jaystarbliss_bookmarked_resources', JSON.stringify(updated));
      } catch (err) {
        console.warn('Failed to save bookmark locally', err);
      }
      return updated;
    });
  };

  // Open Class Assignment Modal for a resource
  const handleOpenAssignModal = (docItem: ResourceDocument, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setAssignModalDoc(docItem);
    setAssignSelectedClasses(
      normalizeResourceAssignedClasses(docItem.assignedClasses, docItem.classLevel)
    );
    setAssignInstructions(docItem.classInstructions || '');
  };

  // Save Class Assignment to Firestore
  const handleSaveClassAssignment = async () => {
    if (role !== 'school' && !canManageCurriculum) {
      toast.error('Only school administrators, tutors, and the super admin can manage resource assignments.');
      return;
    }
    if (!assignModalDoc) return;
    const normalizedClasses = normalizeResourceAssignedClasses(assignSelectedClasses);
    if (normalizedClasses.length === 0) {
      toast.error('Please select at least one target class or choose "All Classes".');
      return;
    }

    setSavingAssignment(true);
    try {
      const fallbackTutorSchool = authorisedSchools[0];
      const activeSchoolId =
        assignModalDoc.schoolId && assignModalDoc.schoolId !== 'all'
          ? assignModalDoc.schoolId
          : schoolId || studentInfo.schoolId || fallbackTutorSchool?.id || 'default_school';
      const activeSchoolName =
        assignModalDoc.schoolName ||
        schoolName ||
        studentInfo.schoolName ||
        fallbackTutorSchool?.name ||
        'School Institution';
      const resolvedClassLevel = normalizedClasses.includes('All Classes')
        ? 'All Classes'
        : normalizedClasses.join(', ');

      // 1. Update in schoolResources collection
      const schoolResRef = doc(db, 'schoolResources', assignModalDoc.id);
      const resolvedProgramName =
        assignModalDoc.programName ||
        assignModalDoc.assignedProgramName ||
        assignModalDoc.subject ||
        'All Programmes (Universal)';
      const resolvedProgramId =
        assignModalDoc.programId || assignModalDoc.assignedProgramId || 'all';
      
      const payload = {
        title: assignModalDoc.title,
        description: assignModalDoc.description,
        fileUrl: assignModalDoc.fileUrl || '',
        subject: resolvedProgramName,
        programId: resolvedProgramId,
        programName: resolvedProgramName,
        assignedProgramId: resolvedProgramId,
        assignedProgramName: resolvedProgramName,
        docType: assignModalDoc.docType,
        category: 'school',
        schoolId: activeSchoolId,
        schoolName: activeSchoolName,
        classLevel: resolvedClassLevel,
        assignedClasses: normalizedClasses,
        classInstructions: assignInstructions.trim(),
        assignedAt: serverTimestamp(),
        assignedBy: auth.currentUser?.email || 'School Administrator'
      };

      await setDoc(schoolResRef, payload, { merge: true });

      // Automatically dispatch notification to assigned students & classes
      void triggerResourceNotification({
        title: assignModalDoc.title,
        description: assignInstructions.trim() || assignModalDoc.description,
        subject: resolvedProgramName,
        assignedClasses: normalizedClasses,
        docType: assignModalDoc.docType,
        schoolId: activeSchoolId,
        schoolName: activeSchoolName,
        uploaderName: auth.currentUser?.email || 'School Administrator',
        targetRole: 'student'
      });

      // Optimistically update local state
      setResources(prev => prev.map(item => {
        if (item.id === assignModalDoc.id) {
          return {
            ...item,
            classLevel: resolvedClassLevel,
            assignedClasses: normalizedClasses,
            classInstructions: assignInstructions.trim(),
            schoolId: activeSchoolId,
            schoolName: activeSchoolName
          };
        }
        return item;
      }));

      toast.success(`Lesson "${assignModalDoc.title}" successfully assigned to ${normalizedClasses.join(', ')}!`);
      setAssignModalDoc(null);
    } catch (err: any) {
      console.error('Error assigning classes:', err);
      toast.error('Failed to update class assignment: ' + (err?.message || 'Permission denied'));
    } finally {
      setSavingAssignment(false);
    }
  };

  // Upload New School or Tutor Resource
  const handleCreateSchoolResource = async (e: React.FormEvent) => {
    e.preventDefault();
    if (role !== 'school' && !canManageCurriculum) {
      toast.error('Only school administrators, tutors, and the super admin can upload learning resources.');
      return;
    }
    if (!uploadForm.title.trim()) {
      toast.error('Please enter a resource title.');
      return;
    }
    const requiresUrl = ['External Link', 'PDF', 'Document', 'Image', 'Video'].includes(uploadForm.docType);
    if (requiresUrl && !uploadForm.fileUrl.trim()) {
      toast.error(`Please provide a valid URL for this ${uploadForm.docType}.`);
      return;
    }
    if (uploadForm.audienceMode === 'PRIVATE_LEARNERS' && uploadForm.targetStudentIds.length === 0) {
      toast.error('Please select at least one private learner to receive this resource.');
      return;
    }

    const resolvedProgramId = uploadForm.programId || 'all';
    const resolvedProgramName =
      uploadForm.programName || uploadForm.subject || 'All Programmes (Universal)';

    setUploadSubmitting(true);
    try {
      const creatorMeta = buildResourceCreatorMetadata({
        uid: auth.currentUser?.uid,
        email: auth.currentUser?.email,
        name: currentUserName || auth.currentUser?.displayName || auth.currentUser?.email || 'Tutor',
        role: isCurrentUserAdmin ? 'admin' : currentUserRole || role,
      });

      const normalizedUploadClasses = normalizeResourceAssignedClasses(
        uploadForm.assignedClasses,
        uploadForm.classLevel
      );
      const resolvedUploadClassLevel = normalizedUploadClasses.includes('All Classes')
        ? 'All Classes'
        : normalizedUploadClasses.join(', ');

      if (uploadForm.audienceMode === 'GENERAL') {
        await addDoc(collection(db, 'resources'), {
          title: uploadForm.title.trim(),
          subject: resolvedProgramName,
          programId: resolvedProgramId,
          programName: resolvedProgramName,
          assignedProgramId: resolvedProgramId,
          assignedProgramName: resolvedProgramName,
          docType: uploadForm.docType,
          type: uploadForm.docType,
          classLevel: resolvedUploadClassLevel,
          assignedClasses: normalizedUploadClasses,
          description: uploadForm.description.trim() || 'General curriculum learning resource.',
          fileUrl: uploadForm.fileUrl.trim(),
          url: uploadForm.fileUrl.trim(),
          classInstructions: uploadForm.classInstructions.trim(),
          category: 'both',
          assignedSchoolId: 'all',
          schoolId: 'all',
          assignedSchoolName: 'All Schools (Universal)',
          isGeneralResource: true,
          sourceLabel: 'General Resource',
          tutorId: auth.currentUser?.uid || '',
          assignedBy: auth.currentUser?.email || 'Tutor',
          ...creatorMeta,
          timestamp: serverTimestamp(),
          assignedAt: serverTimestamp(),
        });
      } else if (uploadForm.audienceMode === 'PRIVATE_LEARNERS') {
        for (const studentId of uploadForm.targetStudentIds) {
          const learner = privateLearners.find((l) => l.id === studentId);
          await addDoc(collection(db, 'personalResources'), {
            studentId,
            studentName: learner?.name || 'Learner',
            title: uploadForm.title.trim(),
            subject: resolvedProgramName,
            programId: resolvedProgramId,
            programName: resolvedProgramName,
            assignedProgramId: resolvedProgramId,
            assignedProgramName: resolvedProgramName,
            docType: uploadForm.docType,
            type: uploadForm.docType,
            classLevel: 'Private Learner',
            description: uploadForm.description.trim() || 'Targeted learning material.',
            fileUrl: uploadForm.fileUrl.trim(),
            url: uploadForm.fileUrl.trim(),
            classInstructions: uploadForm.classInstructions.trim(),
            category: 'student',
            tutorId: auth.currentUser?.uid || '',
            assignedAt: serverTimestamp(),
            timestamp: serverTimestamp(),
            assignedBy: auth.currentUser?.email || 'Tutor',
            ...creatorMeta,
          });
        }
      } else {
        // SCHOOL_CLASS mode: resolve target school(s) cleanly so tutors never hit missing schoolId permission errors
        let targetSchoolsList: { id: string; name: string }[] = [];
        if (uploadForm.targetSchoolId) {
          const matchedSch = authorisedSchools.find((s) => s.id === uploadForm.targetSchoolId);
          targetSchoolsList = [
            {
              id: uploadForm.targetSchoolId,
              name: matchedSch?.name || schoolName || studentInfo.schoolName || 'Partner School',
            },
          ];
        } else if (role === 'staff' && authorisedSchools.length > 0) {
          // Tutor left dropdown on "All Authorised Schools" — publish to each assigned school
          targetSchoolsList = authorisedSchools;
        } else if (schoolId || studentInfo.schoolId) {
          targetSchoolsList = [
            {
              id: schoolId || studentInfo.schoolId,
              name: schoolName || studentInfo.schoolName || 'School Institution',
            },
          ];
        }

        if (targetSchoolsList.length === 0) {
          toast.error(
            'No assigned school found for your account. Please select "General Resource" or "Private Learner(s)", or contact an administrator.'
          );
          setUploadSubmitting(false);
          return;
        }

        for (const targetSch of targetSchoolsList) {
          const newDoc = {
            title: uploadForm.title.trim(),
            subject: resolvedProgramName,
            programId: resolvedProgramId,
            programName: resolvedProgramName,
            assignedProgramId: resolvedProgramId,
            assignedProgramName: resolvedProgramName,
            docType: uploadForm.docType,
            type: uploadForm.docType,
            classLevel: resolvedUploadClassLevel,
            assignedClasses: normalizedUploadClasses,
            description: uploadForm.description.trim() || 'School curriculum lesson material.',
            fileUrl: uploadForm.fileUrl.trim(),
            url: uploadForm.fileUrl.trim(),
            classInstructions: uploadForm.classInstructions.trim(),
            category: 'school',
            schoolId: targetSch.id,
            assignedSchoolId: targetSch.id,
            schoolName: targetSch.name,
            assignedSchoolName: targetSch.name,
            sourceLabel: 'School Resource',
            tutorId: auth.currentUser?.uid || '',
            assignedAt: serverTimestamp(),
            timestamp: serverTimestamp(),
            assignedBy: auth.currentUser?.email || 'Educator',
            ...creatorMeta,
          };

          await addDoc(collection(db, 'schoolResources'), newDoc);

          void triggerResourceNotification({
            title: uploadForm.title.trim(),
            description: uploadForm.description.trim() || uploadForm.classInstructions.trim(),
            subject: resolvedProgramName,
            classLevel: resolvedUploadClassLevel,
            assignedClasses: normalizedUploadClasses,
            docType: uploadForm.docType,
            schoolId: targetSch.id,
            schoolName: targetSch.name,
            uploaderName: auth.currentUser?.email || 'Educator',
            targetRole: 'student',
          });
        }
      }

      toast.success(`Resource "${uploadForm.title}" published & assigned successfully!`);
      setIsUploadModalOpen(false);
      setUploadForm({
        title: '',
        programId: 'all',
        programName: 'All Programmes (Universal)',
        subject: 'All Programmes (Universal)',
        docType: 'Lesson Note',
        classLevel: 'All Classes',
        assignedClasses: ['All Classes'],
        audienceMode: 'SCHOOL_CLASS',
        targetSchoolId: role === 'staff' && authorisedSchools.length === 1 ? authorisedSchools[0].id : '',
        targetStudentIds: [],
        description: '',
        fileUrl: '',
        classInstructions: '',
      });

      fetchFirestoreResources();
    } catch (err: any) {
      console.error(err);
      toast.error('Failed to publish resource: ' + (err?.message || 'Error occurred'));
    } finally {
      setUploadSubmitting(false);
    }
  };

  // Ownership-scoped delete check & execution
  const canDeleteLibraryItem = useCallback(
    (item: Record<string, any>) =>
      canDeleteResource({
        resource: item,
        currentUid: auth.currentUser?.uid,
        currentEmail: auth.currentUser?.email,
        currentRole: isCurrentUserAdmin ? 'admin' : currentUserRole || role,
        isAdmin: isCurrentUserAdmin,
        currentSchoolId: schoolId,
      }),
    [isCurrentUserAdmin, currentUserRole, role, schoolId]
  );

  const handleConfirmDeleteResource = async () => {
    if (!deleteTarget) return;
    if (!canDeleteLibraryItem(deleteTarget)) {
      toast.error('You can only delete resources that you uploaded.');
      setDeleteTarget(null);
      return;
    }

    setDeletingResource(true);
    try {
      const targetCollection = deleteTarget._collection || 'schoolResources';
      await deleteDoc(doc(db, targetCollection, deleteTarget.id));
      setResources((prev) =>
        prev.filter(
          (r) => !(r.id === deleteTarget.id && (r._collection || 'schoolResources') === targetCollection)
        )
      );
      toast.success(`Deleted "${deleteTarget.title}" permanently.`);
      setDeleteTarget(null);
    } catch (err: any) {
      console.error('Error deleting resource:', err);
      toast.error('Unable to delete resource: ' + (err?.message || 'Permission denied'));
    } finally {
      setDeletingResource(false);
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <SEO 
        title="Resource Library & Syllabi Hub | Jaystarbliss Studios" 
        description="Search, view and download lesson notes, curriculum syllabi, and coding worksheets for students and school educators."
        noindex={true}
      />

      {/* Compact Action & Status Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 sm:p-4 shadow-xs">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs font-bold text-slate-700 dark:text-slate-200">
          <div className="inline-flex items-center gap-2 tabular-nums">
            <BookOpen size={14} className="text-brand-red" />
            <span>Total Resources:</span>
            <span className="font-mono font-black text-brand-red">{resources.length}</span>
          </div>
          {role === 'student' && studentInfo.studentClass && (
            <div className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
              <span aria-hidden="true">·</span>
              <GraduationCap size={14} className="text-[#1E293B] dark:text-slate-300" />
              <span>Class: {studentInfo.studentClass}</span>
              {studentInfo.schoolName && <span className="opacity-80">· {studentInfo.schoolName}</span>}
            </div>
          )}
        </div>

        {(role === 'school' || canManageCurriculum) && (
          <button
            onClick={() => setIsUploadModalOpen(true)}
            className="px-4 py-2.5 bg-brand-red hover:bg-red-700 text-white rounded-xl font-bold text-xs flex items-center gap-2 shadow-xs transition-all cursor-pointer"
          >
            <Plus size={15} />
            <span>{role === 'school' ? 'Upload School Resource' : 'New Lesson Plan'}</span>
          </button>
        )}
      </div>

      {/* Main Results Container (List Format with Filters, Recency & Unread Indicators) */}
      {role === 'student' && studentInfo.hasResources === false ? (
        <div className="p-8 sm:p-12 rounded-3xl bg-slate-900/60 dark:bg-slate-950/80 border border-slate-800 text-center space-y-4">
          <div className="w-16 h-16 rounded-3xl bg-slate-800 text-slate-200 flex items-center justify-center mx-auto border border-slate-700">
            <BookOpen size={28} />
          </div>
          <h2 className="text-xl font-black text-slate-200">
            Resource Library Not Included in Current Track
          </h2>
          <p className="max-w-md mx-auto text-xs text-slate-400 leading-relaxed">
            Your enrolled program track (<strong>{studentInfo.programName || 'Enrolled Track'}</strong>) is configured without access to the general digital resource repository. 
          </p>
          <div className="inline-flex items-center gap-2 text-slate-300 text-xs font-bold">
            <span>Locked by Institutional Curriculum Settings</span>
          </div>
        </div>
      ) : loading ? (
        <div className="py-20 flex flex-col items-center justify-center text-center">
          <Loader2 className="animate-spin text-brand-red mb-3" size={32} />
          <p className="text-xs text-gray-500 font-medium">Syncing curriculum and school class assignments from Firestore...</p>
        </div>
      ) : (
        <ResourceListView
          resources={resources}
          role={isCurrentUserAdmin ? 'admin' : role}
          studentClass={studentInfo.studentClass}
          bookmarkedIds={bookmarkedIds}
          onBookmark={(resId, e) => toggleBookmark(resId, e)}
          onAssign={(res) => {
            const docItem = resources.find(r => r.id === res.id && r._collection === res._collection);
            if (docItem) handleOpenAssignModal(docItem);
          }}
          onPreview={(res) => {
            const docItem = resources.find(r => r.id === res.id && r._collection === res._collection);
            if (docItem) setPreviewDoc(docItem);
          }}
          onDelete={(res) => {
            const docItem = resources.find(r => r.id === res.id && r._collection === res._collection) || (res as ResourceDocument);
            if (canDeleteLibraryItem(docItem)) {
              setDeleteTarget(docItem);
            } else {
              toast.error('You can only delete resources that you sent.');
            }
          }}
          showAssignButton={role === 'school' || canManageCurriculum}
          showDeleteButton={role === 'staff' || role === 'school' || isCurrentUserAdmin}
          canDeleteItem={(res) => canDeleteLibraryItem(res)}
          emptyMessage="No curriculum resources found for your enrolled program track. Lessons and study notes uploaded by educators will appear here."
        />
      )}

      {/* ══ ASSIGN RESOURCE TO CLASS MODAL (FOR SCHOOL ADMINISTRATORS) ══ */}
      {assignModalDoc && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 sm:p-6 animate-in fade-in duration-200">
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-gray-200 dark:border-slate-800 w-full max-w-xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            
            {/* Header */}
            <div className="p-6 border-b border-gray-200 dark:border-slate-800 flex items-start justify-between gap-4">
              <div>
                <div className="inline-flex items-center gap-1.5 text-[#B91C1C] dark:text-red-400 text-[11px] font-black uppercase tracking-wider mb-1.5">
                  <Users size={12} />
                  <span>Institutional Class Delivery</span>
                </div>
                <h3 className="text-lg font-black text-gray-900 dark:text-white">
                  Assign Lesson Plan to Classes
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 truncate max-w-md">
                  {assignModalDoc.title}
                </p>
              </div>

              <button
                onClick={() => setAssignModalDoc(null)}
                className="p-2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 rounded-xl hover:bg-gray-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <X size={20} />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 overflow-y-auto space-y-5 flex-1 custom-scrollbar text-xs">
              
              {/* Resource Meta Box */}
              <div className="p-3.5 bg-slate-50 dark:bg-slate-950 rounded-2xl border border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between">
                <div>
                  <div className="text-[10px] font-bold uppercase text-slate-400">Programme</div>
                  <div className="text-xs font-bold text-slate-900 dark:text-white">
                    {assignModalDoc.programName || assignModalDoc.assignedProgramName || assignModalDoc.subject}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-bold uppercase text-slate-400">Doc Type</div>
                  <div className="text-xs font-bold text-slate-900 dark:text-white">{assignModalDoc.docType}</div>
                </div>
                <div>
                  <div className="text-[10px] font-bold uppercase text-slate-400">Current Grade(s)</div>
                  <div className="text-xs font-bold text-slate-900 dark:text-white">
                    {normalizeResourceAssignedClasses(
                      assignModalDoc.assignedClasses,
                      assignModalDoc.classLevel
                    ).join(', ')}
                  </div>
                </div>
              </div>

              {/* Class Selection Checkbox Dropdown */}
              <ResourceClassCheckboxDropdown
                label="Select Target Class(es)"
                selectedClasses={assignSelectedClasses}
                onChange={setAssignSelectedClasses}
                helperText="Click the dropdown above to check one or more grades (Grade 1 – Grade 12), or choose All Classes. Students registered under the checked grades will receive this resource."
              />

              {/* Class Instructions / Homework Note */}
              <div>
                <label className="block text-xs font-bold text-slate-900 dark:text-white mb-1.5">
                  Class Instructions &amp; Homework Note (Optional)
                </label>
                <textarea
                  rows={3}
                  value={assignInstructions}
                  onChange={(e) => setAssignInstructions(e.target.value)}
                  placeholder="e.g., Read Sections 1 & 2 and complete the Scratch coding assignment before Thursday's practical lab."
                  className="w-full p-3 bg-gray-50 dark:bg-slate-950 border border-gray-200 dark:border-slate-800 rounded-xl text-xs text-gray-900 dark:text-white placeholder-gray-400 outline-hidden focus:border-brand-red resize-none"
                />
              </div>
            </div>

            {/* Footer */}
            <div className="p-4 sm:p-6 border-t border-gray-200 dark:border-slate-800 bg-gray-50 dark:bg-slate-950 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setAssignModalDoc(null)}
                className="px-4 py-2.5 bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-xl text-xs font-bold text-gray-700 dark:text-gray-300 hover:bg-gray-100 transition-colors cursor-pointer"
              >
                Cancel
              </button>

              <button
                type="button"
                disabled={savingAssignment}
                onClick={handleSaveClassAssignment}
                className="px-5 py-2.5 bg-brand-red hover:bg-red-700 text-white rounded-xl text-xs font-bold transition-all shadow-md shadow-brand-red/20 flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {savingAssignment ? (
                  <>
                    <Loader2 size={15} className="animate-spin" />
                    <span>Saving Assignment...</span>
                  </>
                ) : (
                  <>
                    <Check size={15} />
                    <span>Confirm &amp; Assign to Classes</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ══ UPLOAD NEW SCHOOL RESOURCE MODAL ══ */}
      {isUploadModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 sm:p-6 animate-in fade-in duration-200">
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-gray-200 dark:border-slate-800 w-full max-w-lg shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="p-6 border-b border-gray-200 dark:border-slate-800 flex items-start justify-between gap-4">
              <div>
                <h3 className="text-lg font-black text-gray-900 dark:text-white">
                  Publish Institutional Lesson Plan
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Upload learning materials and assign them directly to your school classes.
                </p>
              </div>

              <button
                onClick={() => setIsUploadModalOpen(false)}
                className="p-2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 rounded-xl hover:bg-gray-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <X size={20} />
              </button>
            </div>

            <form onSubmit={handleCreateSchoolResource} className="p-6 overflow-y-auto space-y-4 flex-1 custom-scrollbar text-xs">
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Resource Title *</label>
                <input
                  required
                  type="text"
                  value={uploadForm.title}
                  onChange={e => setUploadForm(prev => ({ ...prev, title: e.target.value }))}
                  placeholder="e.g., Introduction to Python Loops & Data Types"
                  className="w-full px-3 py-2 bg-gray-50 dark:bg-slate-950 border border-gray-200 dark:border-slate-800 rounded-xl text-xs text-gray-900 dark:text-white outline-hidden focus:border-brand-red"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Programme / Sub-Programme</label>
                  <select
                    value={uploadForm.programId}
                    onChange={e => {
                      const selId = e.target.value;
                      if (selId === 'all') {
                        setUploadForm(prev => ({
                          ...prev,
                          programId: 'all',
                          programName: 'All Programmes (Universal)',
                          subject: 'All Programmes (Universal)',
                        }));
                      } else {
                        const found = registeredPrograms.find(p => p.id === selId || p.title === selId);
                        const resolvedTitle = found?.title || selId;
                        setUploadForm(prev => ({
                          ...prev,
                          programId: found?.id || selId,
                          programName: resolvedTitle,
                          subject: resolvedTitle,
                        }));
                      }
                    }}
                    className="w-full px-3 py-2 bg-gray-50 dark:bg-slate-950 border border-gray-200 dark:border-slate-800 rounded-xl text-xs text-gray-900 dark:text-white outline-hidden focus:border-brand-red"
                  >
                    <option value="all">All Programmes (Universal)</option>
                    {registeredPrograms.map(p => (
                      <option key={`${p.id}-${p.title}`} value={p.id}>
                        {p.title}{p.isSubProgram ? ' (Sub-Programme)' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Resource Type</label>
                  <select
                    value={uploadForm.docType}
                    onChange={e => setUploadForm(prev => ({ ...prev, docType: e.target.value as any }))}
                    className="w-full px-3 py-2 bg-gray-50 dark:bg-slate-950 border border-gray-200 dark:border-slate-800 rounded-xl text-xs text-gray-900 dark:text-white outline-hidden focus:border-brand-red"
                  >
                    {DOC_TYPES.filter(d => d !== 'All Types').map(d => <option key={d} value={d}>{d}</option>)}
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  {uploadForm.docType === 'External Link'
                    ? 'External Resource URL * (No file upload required)'
                    : uploadForm.docType === 'Image'
                    ? 'Image URL *'
                    : uploadForm.docType === 'Video'
                    ? 'Video / Stream URL *'
                    : uploadForm.docType === 'Lesson Note'
                    ? 'Optional Attachment / Reference URL'
                    : 'Document / PDF URL *'}
                </label>
                <input
                  required={uploadForm.docType !== 'Lesson Note'}
                  type="url"
                  value={uploadForm.fileUrl}
                  onChange={e => setUploadForm(prev => ({ ...prev, fileUrl: e.target.value }))}
                  placeholder="https://..."
                  className="w-full px-3 py-2 bg-gray-50 dark:bg-slate-950 border border-gray-200 dark:border-slate-800 rounded-xl text-xs text-gray-900 dark:text-white outline-hidden focus:border-brand-red font-mono"
                />
              </div>

              {/* Audience Targeting: General vs School/Class vs Private Learners */}
              {role === 'staff' && (
                <div className="space-y-2 pt-1">
                  <label className="block font-bold text-slate-700 dark:text-slate-300">
                    Authorised Target Audience
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => setUploadForm(prev => ({ ...prev, audienceMode: 'GENERAL' }))}
                      className={`py-2 px-2.5 rounded-xl border text-xs font-bold cursor-pointer ${
                        uploadForm.audienceMode === 'GENERAL'
                          ? 'bg-brand-red text-white border-brand-red'
                          : 'bg-gray-50 dark:bg-slate-950 border-gray-200 dark:border-slate-800'
                      }`}
                    >
                      General Resource
                    </button>
                    <button
                      type="button"
                      onClick={() => setUploadForm(prev => ({ ...prev, audienceMode: 'SCHOOL_CLASS' }))}
                      className={`py-2 px-2.5 rounded-xl border text-xs font-bold cursor-pointer ${
                        uploadForm.audienceMode === 'SCHOOL_CLASS'
                          ? 'bg-brand-red text-white border-brand-red'
                          : 'bg-gray-50 dark:bg-slate-950 border-gray-200 dark:border-slate-800'
                      }`}
                    >
                      School &amp; Class
                    </button>
                    <button
                      type="button"
                      onClick={() => setUploadForm(prev => ({ ...prev, audienceMode: 'PRIVATE_LEARNERS' }))}
                      className={`py-2 px-2.5 rounded-xl border text-xs font-bold cursor-pointer ${
                        uploadForm.audienceMode === 'PRIVATE_LEARNERS'
                          ? 'bg-brand-red text-white border-brand-red'
                          : 'bg-gray-50 dark:bg-slate-950 border-gray-200 dark:border-slate-800'
                      }`}
                    >
                      Private Learner(s)
                    </button>
                  </div>
                </div>
              )}

              {uploadForm.audienceMode === 'PRIVATE_LEARNERS' ? (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="block font-bold text-slate-700 dark:text-slate-300">
                      Available Assigned Learners ({uploadForm.targetStudentIds.length} selected)
                    </label>
                    <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setLearnerTab('all')}
                        className={`px-2.5 py-1 rounded-lg font-bold cursor-pointer ${
                          learnerTab === 'all'
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs'
                            : 'text-slate-500'
                        }`}
                      >
                        All ({privateLearners.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setLearnerTab('school')}
                        className={`px-2.5 py-1 rounded-lg font-bold cursor-pointer ${
                          learnerTab === 'school'
                            ? 'bg-white dark:bg-slate-900 text-[#1E293B] dark:text-white shadow-2xs'
                            : 'text-slate-500'
                        }`}
                      >
                        School ({privateLearners.filter(l => !l.isPrivate).length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setLearnerTab('private')}
                        className={`px-2.5 py-1 rounded-lg font-bold cursor-pointer ${
                          learnerTab === 'private'
                            ? 'bg-white dark:bg-slate-900 text-[#B91C1C] dark:text-red-400 shadow-2xs'
                            : 'text-slate-500'
                        }`}
                      >
                        Private ({privateLearners.filter(l => l.isPrivate).length})
                      </button>
                    </div>
                  </div>
                  {privateLearners.length === 0 ? (
                    <p className="text-[11px] text-slate-500">No learners assigned to your account.</p>
                  ) : (
                    <div className="max-h-56 overflow-y-auto divide-y divide-gray-100 dark:divide-slate-800 rounded-xl border border-gray-200 dark:border-slate-800 bg-white dark:bg-slate-950">
                      {privateLearners
                        .filter(lr => {
                          if (learnerTab === 'school') return !lr.isPrivate;
                          if (learnerTab === 'private') return Boolean(lr.isPrivate);
                          return true;
                        })
                        .map(lr => {
                          const selected = uploadForm.targetStudentIds.includes(lr.id);
                          return (
                            <button
                              key={lr.id}
                              type="button"
                              onClick={() =>
                                setUploadForm(prev => ({
                                  ...prev,
                                  targetStudentIds: selected
                                    ? prev.targetStudentIds.filter(id => id !== lr.id)
                                    : [...prev.targetStudentIds, lr.id],
                                }))
                              }
                              className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer ${
                                selected
                                  ? 'bg-slate-100 dark:bg-slate-800/80'
                                  : 'hover:bg-slate-50 dark:hover:bg-slate-900'
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-bold text-slate-900 dark:text-white truncate">{lr.name}</span>
                                  <span
                                    className={`text-[10px] font-bold uppercase ${
                                      lr.isPrivate
                                        ? 'text-[#B91C1C] dark:text-red-400'
                                        : 'text-slate-500 dark:text-slate-400'
                                    }`}
                                  >
                                    · {lr.isPrivate ? 'Private' : 'School'}
                                  </span>
                                </div>
                                <div className="text-[10px] text-slate-400 truncate">
                                  {lr.class}
                                  {lr.isPrivate && lr.parentName ? ` · Parent: ${lr.parentName}` : ''}
                                  {!lr.isPrivate && lr.schoolName ? ` · ${lr.schoolName}` : ''}
                                </div>
                              </div>
                              <span
                                className={`px-2 py-0.5 rounded-md text-[10px] font-bold shrink-0 ${
                                  selected
                                    ? 'bg-[#1E293B] text-white dark:bg-white dark:text-[#1E293B]'
                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                                }`}
                              >
                                {selected ? 'Selected' : 'Select'}
                              </span>
                            </button>
                          );
                        })}
                    </div>
                  )}
                </div>
              ) : uploadForm.audienceMode === 'GENERAL' ? (
                <ResourceClassCheckboxDropdown
                  label="Target Class(es)"
                  selectedClasses={uploadForm.assignedClasses}
                  onChange={(next) =>
                    setUploadForm((prev) => ({
                      ...prev,
                      assignedClasses: next,
                      classLevel: next.includes('All Classes') ? 'All Classes' : next.join(', '),
                    }))
                  }
                  helperText="Check one or more grades (Grade 1 – Grade 12) or leave on All Classes."
                />
              ) : (
                <div className="space-y-3">
                  {role === 'staff' && authorisedSchools.length > 0 && (
                    <div>
                      <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                        Authorised School
                      </label>
                      <select
                        value={uploadForm.targetSchoolId}
                        onChange={e => setUploadForm(prev => ({ ...prev, targetSchoolId: e.target.value }))}
                        className="w-full px-3 py-2 bg-gray-50 dark:bg-slate-950 border border-gray-200 dark:border-slate-800 rounded-xl text-xs text-gray-900 dark:text-white outline-hidden focus:border-brand-red"
                      >
                        <option value="">All Authorised Schools</option>
                        {authorisedSchools.map(s => (
                          <option key={s.id} value={s.id}>{s.name}</option>
                        ))}
                      </select>
                    </div>
                  )}
                  <ResourceClassCheckboxDropdown
                    label="Assign to Class(es)"
                    selectedClasses={uploadForm.assignedClasses}
                    onChange={(next) =>
                      setUploadForm((prev) => ({
                        ...prev,
                        assignedClasses: next,
                        classLevel: next.includes('All Classes') ? 'All Classes' : next.join(', '),
                      }))
                    }
                    helperText="Click to check one or more target grades (Grade 1 – Grade 12) or All Classes."
                  />
                </div>
              )}

              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Description / Lesson Summary</label>
                <textarea
                  rows={2}
                  value={uploadForm.description}
                  onChange={e => setUploadForm(prev => ({ ...prev, description: e.target.value }))}
                  placeholder="Brief summary of topics covered..."
                  className="w-full p-2.5 bg-gray-50 dark:bg-slate-950 border border-gray-200 dark:border-slate-800 rounded-xl text-xs text-gray-900 dark:text-white outline-hidden focus:border-brand-red resize-none"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Class Instructions (Optional)</label>
                <textarea
                  rows={2}
                  value={uploadForm.classInstructions}
                  onChange={e => setUploadForm(prev => ({ ...prev, classInstructions: e.target.value }))}
                  placeholder="Notes or prep instructions for students..."
                  className="w-full p-2.5 bg-gray-50 dark:bg-slate-950 border border-gray-200 dark:border-slate-800 rounded-xl text-xs text-gray-900 dark:text-white outline-hidden focus:border-brand-red resize-none"
                />
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={uploadSubmitting}
                  className="w-full py-2.5 bg-brand-red hover:bg-red-700 text-white font-bold rounded-xl text-xs flex items-center justify-center gap-2 shadow-md shadow-brand-red/20 cursor-pointer disabled:opacity-50"
                >
                  {uploadSubmitting ? <Loader2 size={16} className="animate-spin" /> : <Plus size={16} />}
                  <span>Publish &amp; Assign Resource</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ══ INTERACTIVE DOCUMENT READER MODAL ══ */}
      {previewDoc && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 sm:p-6 animate-in fade-in duration-200">
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-gray-200 dark:border-slate-800 w-full max-w-4xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
            {/* Modal Header */}
            <div className="p-6 border-b border-gray-200 dark:border-slate-800 flex items-start justify-between gap-4">
              <div>
                <div className="flex flex-wrap items-center gap-2 mb-1.5 text-xs font-bold">
                  <span className={`uppercase tracking-wider ${getDocTypeStyle(previewDoc.docType)}`}>
                    {previewDoc.docType}
                  </span>
                  <span className="text-slate-500">
                    · Assigned: {normalizeResourceAssignedClasses(previewDoc.assignedClasses, previewDoc.classLevel).join(', ')}
                  </span>
                </div>
                <h2 className="text-lg sm:text-xl font-black text-gray-900 dark:text-white">
                  {previewDoc.title}
                </h2>
              </div>

              <button
                onClick={() => setPreviewDoc(null)}
                className="p-2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 rounded-xl hover:bg-gray-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <X size={20} />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 overflow-y-auto space-y-6 flex-1 text-xs sm:text-sm custom-scrollbar">
              {previewDoc.classInstructions && (
                <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 space-y-1">
                  <div className="flex items-center gap-1.5 font-bold text-xs uppercase tracking-wider text-[#B91C1C] dark:text-red-400">
                    <BookOpen size={14} /> Class Instructions from School
                  </div>
                  <p className="text-xs leading-relaxed">{previewDoc.classInstructions}</p>
                </div>
              )}

              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-gray-400 mb-1.5">Overview</h4>
                <p className="text-gray-700 dark:text-gray-300 leading-relaxed">
                  {previewDoc.content?.overview || previewDoc.description}
                </p>
              </div>

              {previewDoc.content?.learningObjectives && previewDoc.content.learningObjectives.length > 0 && (
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-gray-400 mb-2">Key Objectives</h4>
                  <ul className="space-y-2">
                    {previewDoc.content.learningObjectives.map((obj, i) => (
                      <li key={i} className="flex items-start gap-2 text-gray-700 dark:text-gray-300">
                        <CheckCircle2 size={16} className="text-[#1E293B] dark:text-slate-300 shrink-0 mt-0.5" />
                        <span>{obj}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {previewDoc.content?.keyConcepts && previewDoc.content.keyConcepts.length > 0 && (
                <div className="space-y-4">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-gray-400">Core Curriculum Modules</h4>
                  {previewDoc.content.keyConcepts.map((concept, i) => (
                    <div key={i} className="p-4 bg-gray-50 dark:bg-slate-950 rounded-2xl border border-gray-200/80 dark:border-slate-800/80 space-y-2">
                      <h5 className="font-bold text-gray-900 dark:text-white">{concept.heading}</h5>
                      <p className="text-gray-600 dark:text-gray-400 text-xs leading-relaxed">{concept.detail}</p>
                      {concept.codeSnippet && (
                        <pre className="p-3 bg-slate-900 text-slate-100 rounded-xl font-mono text-[11px] overflow-x-auto">
                          {concept.codeSnippet}
                        </pre>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {previewDoc.content?.practiceExercises && previewDoc.content.practiceExercises.length > 0 && (
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-gray-400 mb-2">Hands-on Exercises</h4>
                  <div className="space-y-2">
                    {previewDoc.content.practiceExercises.map((ex, i) => (
                      <div key={i} className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-800">
                        <Terminal size={15} className="text-[#B91C1C] shrink-0 mt-0.5" />
                        <span className="text-xs">{ex}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="p-4 sm:p-6 border-t border-gray-200 dark:border-slate-800 bg-gray-50 dark:bg-slate-950 flex flex-col sm:flex-row items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs text-gray-500">
                <span>Programme: <strong className="text-gray-700 dark:text-gray-300">{previewDoc.programName || previewDoc.assignedProgramName || previewDoc.subject}</strong></span>
              </div>

              <div className="flex items-center gap-2 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="flex-1 sm:flex-none px-4 py-2.5 bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-xl text-xs font-bold text-gray-700 dark:text-gray-200 hover:bg-gray-100 transition-colors flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Printer size={14} /> Print Document
                </button>
                {previewDoc.fileUrl && (
                  <a
                    href={previewDoc.fileUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="flex-1 sm:flex-none px-4 py-2.5 bg-brand-red hover:bg-red-700 text-white rounded-xl text-xs font-bold transition-colors flex items-center justify-center gap-2"
                  >
                    <Download size={14} /> Download File
                  </a>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ══ DELETE RESOURCE CONFIRMATION MODAL ══ */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 w-full max-w-md shadow-2xl p-6 space-y-5">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-red-50 dark:bg-red-950/40 text-brand-red flex items-center justify-center shrink-0">
                <AlertCircle size={20} />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-base font-black text-slate-900 dark:text-white">
                  Delete Resource?
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                  Are you sure you want to permanently remove{' '}
                  <strong className="text-slate-900 dark:text-white">"{deleteTarget.title}"</strong>? It will immediately disappear from the library.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                disabled={deletingResource}
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingResource}
                onClick={handleConfirmDeleteResource}
                className="px-4 py-2 rounded-xl bg-brand-red hover:bg-red-700 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
              >
                {deletingResource ? (
                  <>
                    <Loader2 size={14} className="animate-spin" />
                    <span>Deleting...</span>
                  </>
                ) : (
                  <>
                    <Trash2 size={14} />
                    <span>Delete Permanently</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ResourceLibrary;
