import React, { useState, useEffect, useMemo } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { db, auth } from '../../lib/firebase';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  addDoc,
  setDoc,
  updateDoc,
  serverTimestamp,
  query,
  where,
  limit,
} from 'firebase/firestore';
import { updateProfile } from 'firebase/auth';
import {
  Users,
  FileText,
  Video,
  Clock,
  CheckCircle2,
  ShieldCheck,
  ArrowRight,
  School,
  CreditCard,
  Calendar,
  ClipboardCheck,
  ExternalLink,
  BookOpenCheck,
  Search,
  GraduationCap,
  KeyRound,
  Flag,
  ClipboardList,
  RefreshCw,
  UserRound,
  BarChart3,
  TrendingUp,
  Filter,
  Camera,
  Upload,
  Loader2,
  ImagePlus,
  Code2,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  Legend,
} from 'recharts';
import SEO from '../../components/ui/SEO';
import { useToast } from '../../contexts/ToastContext';
import { getEffectiveAuth } from '../../utils/impersonation';
import { normalizeClassName } from '../../lib/classes';
import {
  fetchAcademicStudentsFallback,
  fetchAcademicSchoolsFallback,
  resolveTutorAssignedContext,
  type AcademicStudentRecord,
} from '../../lib/academicFallback';
import {
  getLagosNowParts,
  getMondayDateKey,
  isScheduleVisibleToNonAdmin,
  normalizeScheduleWithAuthoritativeStatus,
  resolveAuthoritativeScheduleStatus,
} from '../../lib/scheduleEngine';
import { useTimeZone } from '../../contexts/TimeZoneContext';
import PortalHeroBanner, {
  PORTAL_BANNER_BTN_GLASS,
  PORTAL_BANNER_BTN_LIGHT,
  PORTAL_BANNER_BTN_PRIMARY,
} from '../../components/portal/PortalHeroBanner';
import { Bar3DShape } from '../../components/charts/Bar3DShape';
import { uploadImageToCloudinary } from '../../lib/cloudinary';
import { isValidTutorPhotoUrl } from '../../lib/tutorDirectory';
import { resolveTeacherCodingStudioAccess } from '../../services/codingLab/CodingLabGameService';
import {
  PORTAL_CACHE_TTL,
  deduplicatePendingRequest,
  getPortalCache,
  invalidatePortalCache,
  setPortalCache,
} from '../../lib/portalDataCache';
import {
  usePortalPageState,
  usePortalScrollRestoration,
} from '../../hooks/usePortalPageState';

type ScopeMode = 'OVERALL' | 'SCHOOL' | 'PRIVATE';

export interface StaffDashboardProps {
  viewMode?: 'overview' | 'students';
}

const StaffDashboard: React.FC<StaffDashboardProps> = ({ viewMode }) => {
  const { toast } = useToast();
  const { effectiveTimeZone } = useTimeZone();
  const location = useLocation();
  const isStudentsDirectoryRoute = viewMode
    ? viewMode === 'students'
    : location.pathname.endsWith('/students');
  const isEmbeddedStudentsView = viewMode === 'students';

  const [resources, setResources] = useState<any[]>([]);
  const [students, setStudents] = useState<AcademicStudentRecord[]>([]);
  const [assignedSchools, setAssignedSchools] = useState<Array<{ id: string; name: string; code?: string }>>([]);
  const [schedules, setSchedules] = useState<any[]>([]);
  const [attendanceRecords, setAttendanceRecords] = useState<any[]>([]);

  // Persistent structured scope & roster filters preserved across route navigation
  const [staffUiState, setStaffUiState] = usePortalPageState<{
    scopeMode: ScopeMode;
    selectedSchoolId: string;
    selectedPrivateStudentId: string;
    rosterCategory: 'ALL' | 'SCHOOL' | 'PRIVATE';
    selectedClassFilter: string;
    rosterSearch: string;
  }>(
    isStudentsDirectoryRoute ? 'staff_students_ui' : 'staff_dashboard_ui',
    {
      scopeMode: 'OVERALL',
      selectedSchoolId: '',
      selectedPrivateStudentId: 'ALL_PRIVATE',
      rosterCategory: 'ALL',
      selectedClassFilter: 'ALL',
      rosterSearch: '',
    },
    'staff'
  );
  const scopeMode = staffUiState.scopeMode;
  const selectedSchoolId = staffUiState.selectedSchoolId;
  const selectedPrivateStudentId = staffUiState.selectedPrivateStudentId;
  const rosterCategory = staffUiState.rosterCategory;
  const selectedClassFilter = staffUiState.selectedClassFilter;
  const rosterSearch = staffUiState.rosterSearch;

  const setScopeMode = (v: ScopeMode) => setStaffUiState((prev) => ({ ...prev, scopeMode: v }));
  const setSelectedSchoolId = (v: string) => setStaffUiState((prev) => ({ ...prev, selectedSchoolId: v }));
  const setSelectedPrivateStudentId = (v: string) =>
    setStaffUiState((prev) => ({ ...prev, selectedPrivateStudentId: v }));
  const setRosterCategory = (v: 'ALL' | 'SCHOOL' | 'PRIVATE') =>
    setStaffUiState((prev) => ({ ...prev, rosterCategory: v }));
  const setSelectedClassFilter = (v: string) =>
    setStaffUiState((prev) => ({ ...prev, selectedClassFilter: v }));
  const setRosterSearch = (v: string) => setStaffUiState((prev) => ({ ...prev, rosterSearch: v }));

  const [loading, setLoading] = useState(true);

  usePortalScrollRestoration(
    isStudentsDirectoryRoute ? 'staff_students_route' : 'staff_dashboard_route',
    'staff'
  );

  // Modals state
  const [showLinkModal, setShowLinkModal] = useState(false);
  const [targetStudentId, setTargetStudentId] = useState('');
  const [broadcastTargetType, setBroadcastTargetType] = useState<'STUDENT' | 'SCHOOL'>('STUDENT');
  const [targetSchoolId, setTargetSchoolId] = useState('');
  const [linkTitle, setLinkTitle] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [linkPlatform, setLinkPlatform] = useState('Google Meet');
  const [meetingTime, setMeetingTime] = useState('');
  const [submittingLink, setSubmittingLink] = useState(false);
  const [successMsg, setSuccessMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Post-approval tutor portrait photo onboarding state
  const [tutorPhotoChecked, setTutorPhotoChecked] = useState(false);
  const [tutorPhotoUrl, setTutorPhotoUrl] = useState('');
  const [tutorApprovedForOnboarding, setTutorApprovedForOnboarding] = useState(false);
  const [tutorDocExists, setTutorDocExists] = useState(false);
  const [tutorPublicProfileStatus, setTutorPublicProfileStatus] = useState('PENDING_REVIEW');
  const [tutorApprovalFlags, setTutorApprovalFlags] = useState<{ approvalStatus?: string; verified?: boolean }>({});
  const [uploadingTutorPhoto, setUploadingTutorPhoto] = useState(false);
  const [hasCodingStudioAccess, setHasCodingStudioAccess] = useState(false);

  const fetchStaffData = async (forceRefresh = false) => {
    type StaffDashboardSnapshot = {
      students: AcademicStudentRecord[];
      assignedSchools: Array<{ id: string; name: string; code?: string }>;
      resources: any[];
      schedules: any[];
      attendanceRecords: any[];
      tutorDocExists: boolean;
      tutorPhotoUrl: string;
      tutorApprovedForOnboarding: boolean;
      tutorPublicProfileStatus: string;
      tutorApprovalFlags: { approvalStatus?: string; verified?: boolean };
      hasCodingStudioAccess: boolean;
    };

    const applySnapshot = (snap: StaffDashboardSnapshot) => {
      setStudents(snap.students || []);
      setAssignedSchools(snap.assignedSchools || []);
      if ((snap.assignedSchools || []).length > 0 && !selectedSchoolId) {
        setSelectedSchoolId(snap.assignedSchools[0].id);
      }
      setResources(snap.resources || []);
      setSchedules(snap.schedules || []);
      setAttendanceRecords(snap.attendanceRecords || []);
      setTutorDocExists(Boolean(snap.tutorDocExists));
      setTutorPhotoUrl(snap.tutorPhotoUrl || '');
      setTutorApprovedForOnboarding(Boolean(snap.tutorApprovedForOnboarding));
      setTutorPublicProfileStatus(snap.tutorPublicProfileStatus || 'PENDING_REVIEW');
      setTutorApprovalFlags(snap.tutorApprovalFlags || {});
      setHasCodingStudioAccess(Boolean(snap.hasCodingStudioAccess));
      setTutorPhotoChecked(true);
    };

    if (!forceRefresh) {
      const cached = getPortalCache<StaffDashboardSnapshot>(
        'staff_dashboard_snapshot',
        'staff',
        PORTAL_CACHE_TTL.DASHBOARD_FRESH_MS,
        { allowStale: true, staleMaxAgeMs: PORTAL_CACHE_TTL.DASHBOARD_STALE_MS }
      );
      if (cached?.data) {
        applySnapshot(cached.data);
        setLoading(false);
        if (cached.isFresh) {
          return;
        }
      } else {
        setLoading(true);
      }
    } else {
      invalidatePortalCache('staff_dashboard_snapshot', 'staff');
      setLoading(true);
    }

    setErrorMsg('');
    try {
      const effective = getEffectiveAuth();
      const currentUser = auth.currentUser;
      if (!currentUser && !effective.isMasquerading) return;

      const freshSnapshot = await deduplicatePendingRequest<StaffDashboardSnapshot>(
        forceRefresh ? `staff_dashboard_manual_${Date.now()}` : 'staff_dashboard_snapshot',
        async () => {
          // 1. Fetch Assigned Students, Assigned Schools, Tutor Profile & Tutor Alias Context concurrently
          const targetUid = effective.effectiveUid || currentUser?.uid || '';
          const [loadedStudents, loadedSchools, tutorCtx, tutorDocSnap, userDocSnap] = await Promise.all([
            fetchAcademicStudentsFallback({ forceRefresh }).catch(() => []),
            fetchAcademicSchoolsFallback().catch(() => []),
            resolveTutorAssignedContext().catch(() => null),
            targetUid ? getDoc(doc(db, 'tutors', targetUid)).catch(() => null) : Promise.resolve(null),
            targetUid && (!effective.isMasquerading || targetUid !== currentUser?.uid)
              ? getDoc(doc(db, 'users', targetUid)).catch(() => null)
              : Promise.resolve(null),
          ]);

          const tData = tutorDocSnap?.exists() ? (tutorDocSnap.data() as any) : null;
          const uData = userDocSnap?.exists() ? (userDocSnap.data() as any) : null;
          const candidatePhotos = [
            tData?.photoURL,
            tData?.avatarUrl,
            uData?.photoURL,
            uData?.avatarUrl,
            !effective.isMasquerading ? currentUser?.photoURL : '',
          ];
          const validPhoto = candidatePhotos.find((candidate) => isValidTutorPhotoUrl(candidate)) || '';
          const tAppStatus = String(tData?.approvalStatus || '').trim().toLowerCase();
          const uAppStatus = String(uData?.approvalStatus || '').trim().toLowerCase();
          const tStatus = String(tData?.status || '').trim().toUpperCase();
          const isPendingOrRejected =
            tAppStatus === 'pending' ||
            tAppStatus === 'rejected' ||
            uAppStatus === 'pending' ||
            uAppStatus === 'rejected' ||
            tStatus === 'PENDING' ||
            tStatus === 'REJECTED';
          const isApprovedTutor =
            !isPendingOrRejected &&
            (tAppStatus === 'approved' ||
              tData?.verified === true ||
              uAppStatus === 'approved' ||
              tStatus === 'ACTIVE' ||
              String(uData?.role || '').toLowerCase() === 'staff');

          const assignedSchoolIdsList = Array.from(new Set(loadedSchools.map((s) => s.id).filter(Boolean)));
          const assignedStudentIdsList = Array.from(new Set(loadedStudents.map((s) => s.id).filter(Boolean)));

          // 2. Fetch Curriculum Resources (bounded & scoped by assigned schools)
          let uniqueResources: any[] = [];
          try {
            const schoolResQueries =
              assignedSchoolIdsList.length > 0 && !tutorCtx?.isAdmin
                ? [
                    getDocs(
                      query(
                        collection(db, 'schoolResources'),
                        where('schoolId', 'in', assignedSchoolIdsList.slice(0, 10)),
                        limit(100)
                      )
                    ).catch(() => ({ docs: [] })),
                  ]
                : [getDocs(query(collection(db, 'schoolResources'), limit(100))).catch(() => ({ docs: [] }))];

            const [staffResSnap, generalResSnap, ...schoolResSnaps] = await Promise.all([
              getDocs(query(collection(db, 'staffGeneralResources'), limit(100))).catch(() => ({ docs: [] })),
              getDocs(query(collection(db, 'resources'), limit(100))).catch(() => ({ docs: [] })),
              ...schoolResQueries,
            ]);
            const combined = [
              ...staffResSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
              ...generalResSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
              ...schoolResSnaps.flatMap((snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
            ];
            uniqueResources = Array.from(new Map(combined.map((item) => [item.id, item])).values());
          } catch (e) {
            console.warn('staffGeneralResources error:', e);
          }

          // 3. Fetch Tutor Class Schedules & Attendance Records (strictly scoped & bounded)
          let tutorSchedules: any[] = [];
          let scopedAttendance: any[] = [];
          try {
            let loadedSchedules: any[] = [];
            let apiSucceeded = false;
            if (currentUser && !effective.isMasquerading) {
              const token = await currentUser.getIdToken();
              const res = await fetch(
                `/.netlify/functions/class-schedules?viewerTimeZone=${encodeURIComponent(effectiveTimeZone)}`,
                {
                  headers: { Authorization: `Bearer ${token}` },
                }
              ).catch(() => null);
              if (res?.ok) {
                const data = await res.json().catch(() => ({}));
                if (Array.isArray(data.schedules)) {
                  loadedSchedules = data.schedules;
                  apiSucceeded = true;
                }
              }
            }

            const aliasIds =
              tutorCtx?.aliasTutorIds || new Set([effective.effectiveUid || currentUser?.uid || '']);
            const aliasIdsList = Array.from(aliasIds).filter(Boolean);
            const tutorEmailLower = (tutorCtx?.email || '').toLowerCase();
            const tutorNameLower = (tutorCtx?.name || '').toLowerCase();
            const assignedSchoolIdSet = new Set(assignedSchoolIdsList);
            const assignedStudentIdSet = new Set(assignedStudentIdsList);

            if (!apiSucceeded) {
              const schedQueries: Promise<any>[] = [];
              if (tutorCtx?.isAdmin) {
                schedQueries.push(
                  getDocs(query(collection(db, 'classSchedules'), limit(150))).catch(() => ({ docs: [] }))
                );
              } else {
                if (aliasIdsList.length > 0) {
                  schedQueries.push(
                    getDocs(
                      query(collection(db, 'classSchedules'), where('tutorId', 'in', aliasIdsList.slice(0, 10)), limit(120))
                    ).catch(() => ({ docs: [] }))
                  );
                }
                if (assignedSchoolIdsList.length > 0) {
                  schedQueries.push(
                    getDocs(
                      query(collection(db, 'classSchedules'), where('schoolId', 'in', assignedSchoolIdsList.slice(0, 10)), limit(120))
                    ).catch(() => ({ docs: [] }))
                  );
                }
                if (assignedStudentIdsList.length > 0) {
                  schedQueries.push(
                    getDocs(
                      query(collection(db, 'classSchedules'), where('studentId', 'in', assignedStudentIdsList.slice(0, 10)), limit(80))
                    ).catch(() => ({ docs: [] }))
                  );
                }
              }
              const schedSnaps = await Promise.all(schedQueries);
              const schedMap = new Map<string, any>();
              schedSnaps.forEach((snap) => {
                snap?.docs?.forEach((d: any) => schedMap.set(d.id, { id: d.id, ...d.data() }));
              });
              loadedSchedules = Array.from(schedMap.values());
            }

            const lagosNow = getLagosNowParts();
            tutorSchedules = loadedSchedules
              .filter((s: any) => {
                if (!isScheduleVisibleToNonAdmin(s)) return false;
                if (tutorCtx?.isAdmin) return true;
                const sTutorId = String(s.tutorId || '').trim();
                const sTutorEmail = String(s.tutorEmail || '').trim().toLowerCase();
                const sTutorName = String(s.tutorName || '').trim().toLowerCase();
                const sSchoolId = String(s.schoolId || '').trim();
                const sStudentId = String(s.studentId || '').trim();
                return (
                  (sTutorId && aliasIds.has(sTutorId)) ||
                  (tutorEmailLower && sTutorEmail === tutorEmailLower) ||
                  (tutorNameLower && sTutorName === tutorNameLower) ||
                  (sSchoolId && assignedSchoolIdSet.has(sSchoolId)) ||
                  (sStudentId && assignedStudentIdSet.has(sStudentId))
                );
              })
              .map((s: any) => normalizeScheduleWithAuthoritativeStatus(s, lagosNow, effectiveTimeZone));

            // Fetch Attendance Records strictly scoped to assigned schools & private students (eliminates full-collection scan)
            const attQueries: Promise<any>[] = [];
            if (assignedSchoolIdsList.length > 0) {
              for (let i = 0; i < assignedSchoolIdsList.length; i += 10) {
                attQueries.push(
                  getDocs(
                    query(
                      collection(db, 'attendance'),
                      where('schoolId', 'in', assignedSchoolIdsList.slice(i, i + 10)),
                      limit(150)
                    )
                  ).catch(() => ({ docs: [] }))
                );
              }
            }
            const privateStudentIds = loadedStudents
              .filter((s) => s.assignmentCategory === 'private')
              .map((s) => s.id)
              .filter(Boolean);
            for (let i = 0; i < privateStudentIds.length; i += 10) {
              attQueries.push(
                getDocs(
                  query(
                    collection(db, 'attendance'),
                    where('studentId', 'in', privateStudentIds.slice(i, i + 10)),
                    limit(120)
                  )
                ).catch(() => ({ docs: [] }))
              );
            }
            const attSnaps = await Promise.all(attQueries);
            const attMap = new Map<string, any>();
            attSnaps.forEach((snap) => {
              snap?.docs?.forEach((d: any) => {
                const rec = { id: d.id, ...d.data() };
                const recStudentId = String(rec.studentId || '').trim();
                const recSchoolId = String(rec.schoolId || '').trim();
                if (
                  (recStudentId && assignedStudentIdSet.has(recStudentId)) ||
                  (recSchoolId && assignedSchoolIdSet.has(recSchoolId))
                ) {
                  attMap.set(d.id, rec);
                }
              });
            });
            scopedAttendance = Array.from(attMap.values());
          } catch (e) {
            console.warn('Tutor schedules/attendance fetch failed:', e);
          }

          const payload: StaffDashboardSnapshot = {
            students: loadedStudents,
            assignedSchools: loadedSchools,
            resources: uniqueResources,
            schedules: tutorSchedules,
            attendanceRecords: scopedAttendance,
            tutorDocExists: Boolean(tutorDocSnap?.exists()),
            tutorPhotoUrl: validPhoto ? String(validPhoto) : '',
            tutorApprovedForOnboarding: Boolean(isApprovedTutor && !effective.isMasquerading),
            tutorPublicProfileStatus: String(tData?.publicProfileStatus || 'PENDING_REVIEW'),
            tutorApprovalFlags: {
              approvalStatus: tData?.approvalStatus,
              verified: tData?.verified === true,
            },
            hasCodingStudioAccess: resolveTeacherCodingStudioAccess({
              userDoc: uData,
              tutorDoc: tData,
            }),
          };

          setPortalCache('staff_dashboard_snapshot', payload, {
            roleHint: 'staff',
            storage: 'session',
            tags: ['staff_dashboard', 'students', 'schedules'],
          });
          return payload;
        },
        'staff'
      );

      applySnapshot(freshSnapshot);
    } catch (err) {
      console.error('Error loading staff dashboard:', err);
      setErrorMsg('Some workspace data could not be loaded. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchStaffData();
  }, []);

  useEffect(() => {
    const onPhotoSynced = (event: Event) => {
      const detail = (event as CustomEvent<{ photoURL?: string }>).detail;
      if (detail?.photoURL && isValidTutorPhotoUrl(detail.photoURL)) {
        setTutorPhotoUrl(detail.photoURL);
      }
    };
    window.addEventListener('jaystar-profile-photo-updated', onPhotoSynced);
    return () => window.removeEventListener('jaystar-profile-photo-updated', onPhotoSynced);
  }, []);

  const handlePostApprovalPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast.error('Please upload a valid image file (JPG, PNG, or WEBP).');
      e.target.value = '';
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error('Profile photograph must be smaller than 5 MB.');
      e.target.value = '';
      return;
    }
    const currentUser = auth.currentUser;
    if (!currentUser) {
      toast.error('Your session could not be verified. Please refresh and try again.');
      e.target.value = '';
      return;
    }

    setUploadingTutorPhoto(true);
    try {
      const uploaded = await uploadImageToCloudinary(file, 'jaystarbliss/tutors');
      const secureUrl = uploaded.secureUrl || uploaded.url;
      if (!isValidTutorPhotoUrl(secureUrl)) {
        throw new Error('Uploaded photograph URL is invalid. Please try another image.');
      }

      await updateProfile(currentUser, { photoURL: secureUrl }).catch(() => undefined);

      await setDoc(
        doc(db, 'users', currentUser.uid),
        { photoURL: secureUrl, updatedAt: serverTimestamp() },
        { merge: true }
      );

      const canPublishPublicDirectory =
        tutorDocExists &&
        tutorApprovalFlags.approvalStatus === 'approved' &&
        tutorApprovalFlags.verified === true &&
        tutorPublicProfileStatus === 'PENDING_REVIEW';

      if (tutorDocExists) {
        await updateDoc(doc(db, 'tutors', currentUser.uid), {
          photoURL: secureUrl,
          ...(canPublishPublicDirectory ? { publicProfileStatus: 'PUBLISHED' } : {}),
          profilePhotoUploadedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(
          doc(db, 'tutors', currentUser.uid),
          {
            uid: currentUser.uid,
            photoURL: secureUrl,
            publicProfileStatus: 'PENDING_REVIEW',
            profilePhotoUploadedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }

      setTutorPhotoUrl(secureUrl);
      if (canPublishPublicDirectory) {
        setTutorPublicProfileStatus('PUBLISHED');
      }
      setSuccessMsg(
        canPublishPublicDirectory
          ? 'Your tutor portrait is saved and your public faculty card is now eligible for Find a Tutor.'
          : 'Your tutor portrait has been saved to your faculty profile.'
      );
      invalidatePortalCache('staff_dashboard_snapshot', 'staff');
      invalidatePortalCache('portal_layout_profile', 'staff');
      toast.success('Profile photograph saved! Your tutor portal avatar is now updated.');
      window.dispatchEvent(
        new CustomEvent('jaystar-profile-photo-updated', { detail: { photoURL: secureUrl } })
      );
    } catch (err: any) {
      console.error('Post-approval tutor photo upload failed:', err);
      toast.error(err?.message || 'Unable to upload portrait photograph. Please try again.');
    } finally {
      setUploadingTutorPhoto(false);
      e.target.value = '';
    }
  };

  const schoolAssignedStudents = useMemo(
    () => students.filter((s) => s.assignmentCategory === 'school'),
    [students]
  );

  const privateAssignedStudents = useMemo(
    () => students.filter((s) => s.assignmentCategory === 'private'),
    [students]
  );

  // Scoped students according to the structured Scope Filter
  const scopedStudents = useMemo(() => {
    if (scopeMode === 'OVERALL') return students;
    if (scopeMode === 'SCHOOL') {
      if (!selectedSchoolId) return schoolAssignedStudents;
      return students.filter((s) => String(s.schoolId || '') === selectedSchoolId);
    }
    // PRIVATE mode
    if (selectedPrivateStudentId && selectedPrivateStudentId !== 'ALL_PRIVATE') {
      return privateAssignedStudents.filter((s) => s.id === selectedPrivateStudentId);
    }
    return privateAssignedStudents;
  }, [students, schoolAssignedStudents, privateAssignedStudents, scopeMode, selectedSchoolId, selectedPrivateStudentId]);

  // Scoped schedules according to the structured Scope Filter
  const scopedSchedules = useMemo(() => {
    return schedules.filter((s) => {
      if (scopeMode === 'OVERALL') return true;
      if (scopeMode === 'SCHOOL') {
        if (!selectedSchoolId) return Boolean(s.schoolId);
        return String(s.schoolId || '') === selectedSchoolId;
      }
      // PRIVATE mode
      const isPrivateSched =
        !s.schoolId ||
        ['INDIVIDUAL', 'PRIVATE', 'STUDENT', 'PARENT'].includes(
          String(s.targetType || '').toUpperCase()
        );
      if (!isPrivateSched) return false;
      if (selectedPrivateStudentId && selectedPrivateStudentId !== 'ALL_PRIVATE') {
        return String(s.studentId || '') === selectedPrivateStudentId;
      }
      return true;
    });
  }, [schedules, scopeMode, selectedSchoolId, selectedPrivateStudentId]);

  const scopedClasses = useMemo(() => {
    const set = new Set<string>();
    scopedStudents.forEach((s) => {
      const c = normalizeClassName(s.class || s.grade || '');
      if (c) set.add(c);
    });
    return Array.from(set).sort();
  }, [scopedStudents]);

  // Compute Authoritative Lessons & Explicit Attendance Analytics for Recharts
  const dashboardAnalytics = useMemo(() => {
    const lagosNow = getLagosNowParts();
    const scopedStudentIdSet = new Set(scopedStudents.map((s) => s.id));

    // 1. Lessons summary counts using Africa/Lagos authoritative statuses
    let completedLessons = 0;
    let scheduledUpcoming = 0;
    let absentOrMissed = 0;
    let rescheduledCount = 0;

    scopedSchedules.forEach((s) => {
      const st = resolveAuthoritativeScheduleStatus(s as Record<string, unknown>, lagosNow).status;
      if (st === 'COMPLETED' || st === 'ATTENDED') {
        completedLessons++;
      } else if (st === 'ABSENT' || st === 'CANCELLED' || st === 'NOT_COMPLETED') {
        absentOrMissed++;
      } else if (st === 'RESCHEDULED') {
        rescheduledCount++;
      } else {
        scheduledUpcoming++;
      }
    });

    // 2. Explicit Attendance Rate Calculation (derived strictly from recorded attendance entries—never fabricated from schedule statuses)
    const filteredAttRecords = attendanceRecords.filter((rec) => {
      if (scopeMode === 'OVERALL') return true;
      if (scopeMode === 'SCHOOL') {
        if (selectedSchoolId && String(rec.schoolId || '') === selectedSchoolId) return true;
        return scopedStudentIdSet.has(String(rec.studentId || ''));
      }
      return scopedStudentIdSet.has(String(rec.studentId || ''));
    });

    let attendedUnits = 0;
    let totalTrackedUnits = 0;

    filteredAttRecords.forEach((rec) => {
      const st = String(rec.status || 'PRESENT').toUpperCase();
      totalTrackedUnits++;
      if (['PRESENT', 'LATE', 'ATTENDED'].includes(st)) {
        attendedUnits++;
      }
    });

    const averageAttendanceRate: number | null =
      totalTrackedUnits > 0 ? Math.round((attendedUnits / totalTrackedUnits) * 100) : null;

    // 3. Weekly Lessons Taken & Attendance Trend (Recharts series in Africa/Lagos)
    const weekBuckets = new Map<
      string,
      { label: string; lessonsTaken: number; scheduled: number; attended: number; totalTrack: number }
    >();

    const allDates = [
      ...scopedSchedules.map((s) => String(s.date || '').slice(0, 10)),
      ...filteredAttRecords.map((a) => String(a.date || '').slice(0, 10)),
    ]
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
      .sort();

    if (allDates.length > 0) {
      allDates.forEach((dateStr) => {
        const weekKey = getMondayDateKey(dateStr);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(weekKey)) return;
        if (!weekBuckets.has(weekKey)) {
          const dt = new Date(`${weekKey}T12:00:00Z`);
          const shortLabel = dt.toLocaleDateString('en-NG', {
            day: 'numeric',
            month: 'short',
            timeZone: 'Africa/Lagos',
          });
          weekBuckets.set(weekKey, {
            label: shortLabel,
            lessonsTaken: 0,
            scheduled: 0,
            attended: 0,
            totalTrack: 0,
          });
        }
      });

      scopedSchedules.forEach((s) => {
        const dateStr = String(s.date || '').slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return;
        const weekKey = getMondayDateKey(dateStr);
        const bucket = weekBuckets.get(weekKey);
        if (!bucket) return;
        const st = resolveAuthoritativeScheduleStatus(s as Record<string, unknown>, lagosNow).status;
        if (st === 'COMPLETED' || st === 'ATTENDED') {
          bucket.lessonsTaken += 1;
        } else if (st === 'SCHEDULED' || st === 'ONGOING') {
          bucket.scheduled += 1;
        }
      });

      filteredAttRecords.forEach((rec) => {
        const dateStr = String(rec.date || '').slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return;
        const weekKey = getMondayDateKey(dateStr);
        const bucket = weekBuckets.get(weekKey);
        if (!bucket) return;
        bucket.totalTrack += 1;
        if (['PRESENT', 'LATE', 'ATTENDED'].includes(String(rec.status || '').toUpperCase())) {
          bucket.attended += 1;
        }
      });
    }

    const weeklySeries = Array.from(weekBuckets.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-6)
      .map(([, b]) => ({
        period: b.label,
        lessonsTaken: b.lessonsTaken,
        scheduled: b.scheduled,
        attendanceRate:
          b.totalTrack > 0 ? Math.round((b.attended / b.totalTrack) * 100) : null,
      }));

    return {
      completedLessons,
      scheduledUpcoming,
      absentOrMissed,
      rescheduledCount,
      averageAttendanceRate,
      weeklySeries,
    };
  }, [scopedSchedules, scopedStudents, attendanceRecords, scopeMode, selectedSchoolId]);

  // Filtered students for the Available & Assigned Learners Directory (on /portal/staff/students)
  const filteredRosterStudents = useMemo(() => {
    return scopedStudents.filter((s) => {
      if (rosterCategory === 'SCHOOL' && s.assignmentCategory !== 'school') return false;
      if (rosterCategory === 'PRIVATE' && s.assignmentCategory !== 'private') return false;

      if (selectedClassFilter !== 'ALL') {
        const sClass = normalizeClassName(s.class || s.grade || '');
        if (sClass !== selectedClassFilter) return false;
      }

      if (rosterSearch.trim()) {
        const q = rosterSearch.toLowerCase().trim();
        const hay = [
          s.fullName,
          s.username,
          s.class,
          s.plan,
          s.schoolName,
          s.parentName,
          s.email,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [scopedStudents, rosterCategory, selectedClassFilter, rosterSearch]);

  // Upcoming class reminders sorted by actual Africa/Lagos session date & startTime
  const upcomingReminders = useMemo(() => {
    const lagosNow = getLagosNowParts();
    return scopedSchedules
      .map((s) => {
        const resolved = resolveAuthoritativeScheduleStatus(s as Record<string, unknown>, lagosNow);
        return { ...s, status: resolved.status };
      })
      .filter((s) => Boolean(s.date) && (s.status === 'SCHEDULED' || s.status === 'ONGOING'))
      .sort(
        (a, b) =>
          String(a.date || '').localeCompare(String(b.date || '')) ||
          String(a.startTime || '').localeCompare(String(b.startTime || '')) ||
          String(a.id || '').localeCompare(String(b.id || ''))
      )
      .slice(0, 6);
  }, [scopedSchedules]);

  const activeScopeLabel = useMemo(() => {
    if (scopeMode === 'OVERALL') return 'Overall (All Assigned Cohorts)';
    if (scopeMode === 'SCHOOL') {
      const sch = assignedSchools.find((s) => s.id === selectedSchoolId);
      return sch ? sch.name : 'Assigned Partner Schools';
    }
    if (selectedPrivateStudentId && selectedPrivateStudentId !== 'ALL_PRIVATE') {
      const st = privateAssignedStudents.find((s) => s.id === selectedPrivateStudentId);
      return st ? `Private Learner: ${st.fullName}` : 'Private Learner';
    }
    return 'All Private Learners';
  }, [scopeMode, selectedSchoolId, selectedPrivateStudentId, assignedSchools, privateAssignedStudents]);

  const handlePostLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (
      (!targetStudentId && broadcastTargetType === 'STUDENT') ||
      (!targetSchoolId && broadcastTargetType === 'SCHOOL') ||
      !linkUrl
    ) {
      toast.error(
        `Please select a ${
          broadcastTargetType === 'SCHOOL' ? 'school' : 'student'
        } and provide a valid URL.`
      );
      return;
    }
    setSubmittingLink(true);
    try {
      const user = auth.currentUser;
      const effective = getEffectiveAuth();
      const staffUid = effective.effectiveUid || user?.uid;
      const targetStudent = students.find((s) => s.id === targetStudentId);
      const targetSchool = assignedSchools.find((s) => s.id === targetSchoolId);

      await addDoc(collection(db, 'personalLinks'), {
        title: linkTitle || `${linkPlatform} Class Session`,
        url: linkUrl,
        platform: linkPlatform,
        meetingTime:
          meetingTime ||
          new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        targetType: broadcastTargetType,
        studentId: broadcastTargetType === 'STUDENT' ? targetStudentId : '',
        studentName:
          broadcastTargetType === 'STUDENT'
            ? targetStudent?.fullName || targetStudent?.studentName || 'Student'
            : '',
        schoolId: broadcastTargetType === 'SCHOOL' ? targetSchoolId : '',
        schoolName: broadcastTargetType === 'SCHOOL' ? targetSchool?.name || 'School' : '',
        tutorId: staffUid,
        tutorName: effective.effectiveName || user?.displayName || 'Faculty Member',
        createdByUid: staffUid || '',
        uploadedByUid: staffUid || '',
        createdByEmail: (effective.effectiveEmail || user?.email || '').toLowerCase(),
        createdByName: effective.effectiveName || user?.displayName || 'Faculty Member',
        createdByRole: 'staff',
        createdAt: serverTimestamp(),
      });

      toast.success('Live class link broadcast to student portal!');
      setShowLinkModal(false);
      setLinkTitle('');
      setLinkUrl('');
      setMeetingTime('');
      setTargetStudentId('');
      setTargetSchoolId('');
      setBroadcastTargetType('STUDENT');
    } catch (err) {
      console.error('Post link error:', err);
      toast.error('Failed to post live class link.');
    } finally {
      setSubmittingLink(false);
    }
  };

  const effectiveAuth = getEffectiveAuth();
  const tutorDisplayName =
    effectiveAuth.effectiveName ||
    sessionStorage.getItem('userName') ||
    auth.currentUser?.displayName ||
    'Tutor';

  return (
    <div className="dashboard-interface space-y-6">
      <SEO
        title={
          isStudentsDirectoryRoute
            ? 'Assigned Learners Directory | Jaystarbliss Studios'
            : 'Faculty Workspace Overview | Jaystarbliss Studios'
        }
        description="Access teaching analytics, attendance rates, assigned learners, and class schedules."
        noindex={true}
      />

      {!isEmbeddedStudentsView && (
        <PortalHeroBanner
          role="staff"
          title={tutorDisplayName}
          actions={
            <>
              <button
                type="button"
                onClick={() => void fetchStaffData()}
                className={PORTAL_BANNER_BTN_GLASS}
              >
                <RefreshCw size={12} className={loading ? 'animate-spin' : ''} /> Refresh
              </button>
              {!isStudentsDirectoryRoute ? (
                <Link
                  to="/portal/staff/students"
                  className={PORTAL_BANNER_BTN_PRIMARY}
                >
                  <Users size={13} /> Teaching &amp; Learners ({students.length})
                </Link>
              ) : (
                <Link
                  to="/portal/staff"
                  className={PORTAL_BANNER_BTN_PRIMARY}
                >
                  <BarChart3 size={13} /> Analytics
                </Link>
              )}
              <Link
                to="/portal/staff/classes"
                className={PORTAL_BANNER_BTN_LIGHT}
              >
                <Calendar size={13} className="text-[#14284B]" /> Classes &amp; Schedule
              </Link>
              <Link
                to="/portal/staff/assessments"
                className={PORTAL_BANNER_BTN_LIGHT}
              >
                <BookOpenCheck size={13} className="text-[#B91C1C]" /> Assessments
              </Link>
              <Link
                to="/coding-lab"
                className={PORTAL_BANNER_BTN_LIGHT}
              >
                <Code2 size={13} className="text-sky-600" /> Coding Lab
              </Link>
              {hasCodingStudioAccess && (
                <Link
                  to="/portal/staff/coding-lab"
                  className={PORTAL_BANNER_BTN_LIGHT}
                >
                  <Code2 size={13} className="text-emerald-600" /> Coding Studio
                </Link>
              )}
            </>
          }
        />
      )}

      {tutorPhotoChecked && tutorApprovedForOnboarding && !isValidTutorPhotoUrl(tutorPhotoUrl) && (
        <section
          aria-label="Complete tutor portrait onboarding"
          className="rounded-2xl border-2 border-[#B91C1C]/35 bg-gradient-to-br from-rose-50 via-white to-amber-50/40 dark:from-[#1b1114] dark:via-slate-900 dark:to-slate-900 p-5 sm:p-6 shadow-sm"
        >
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-start gap-4">
              <div className="w-12 h-12 rounded-2xl bg-[#B91C1C] text-white flex items-center justify-center shrink-0 shadow-xs">
                <Camera size={22} />
              </div>
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#B91C1C]/10 text-[#B91C1C] dark:text-red-400 text-[10px] font-black uppercase tracking-wider">
                    Action Required • Post-Approval Onboarding
                  </span>
                </div>
                <h2 className="text-base sm:text-lg font-black text-slate-900 dark:text-white tracking-tight">
                  Upload Your Faculty Portrait Photograph
                </h2>
                <p className="text-xs sm:text-[13px] text-slate-600 dark:text-slate-300 leading-relaxed max-w-2xl">
                  Your tutor account is approved! Upload a clear head-and-shoulders portrait (JPG, PNG, or WebP, max 5 MB) to complete your portal identity and make your faculty card ready for <strong className="font-bold text-slate-900 dark:text-white">Find a Tutor</strong>.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <label className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#B91C1C] hover:bg-red-800 text-white text-xs font-bold shadow-xs transition-colors cursor-pointer">
                {uploadingTutorPhoto ? (
                  <>
                    <Loader2 size={15} className="animate-spin" />
                    <span>Uploading Portrait...</span>
                  </>
                ) : (
                  <>
                    <Upload size={15} />
                    <span>Upload Portrait Photo</span>
                  </>
                )}
                <input
                  type="file"
                  accept="image/*"
                  onChange={handlePostApprovalPhotoUpload}
                  disabled={uploadingTutorPhoto}
                  className="sr-only"
                />
              </label>
              <Link
                to="/portal/staff/profile"
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold transition-colors"
              >
                <ImagePlus size={14} />
                <span>Manage in My Profile</span>
              </Link>
            </div>
          </div>
        </section>
      )}

      {successMsg && (
        <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-xs flex items-center gap-3">
          <CheckCircle2 size={18} className="text-[#1E293B] dark:text-slate-200 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div className="p-4 rounded-2xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-red-700 dark:text-red-300 text-xs flex items-center gap-3">
          <ShieldCheck size={18} className="text-[#B91C1C] shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* TEACHING SCOPE & COHORT FILTER BAR */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="inline-flex flex-wrap items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
              <button
                type="button"
                onClick={() => {
                  setScopeMode('OVERALL');
                  setRosterCategory('ALL');
                }}
                className={`px-3.5 py-2 rounded-lg text-xs font-black transition-all cursor-pointer whitespace-nowrap flex items-center gap-1.5 tabular-nums ${
                  scopeMode === 'OVERALL'
                    ? 'bg-[#B91C1C] text-white shadow-2xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Users size={13} />
                <span>Overall ({students.length})</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setScopeMode('SCHOOL');
                  setRosterCategory('SCHOOL');
                  if (!selectedSchoolId && assignedSchools.length > 0) {
                    setSelectedSchoolId(assignedSchools[0].id);
                  }
                }}
                className={`px-3.5 py-2 rounded-lg text-xs font-black transition-all cursor-pointer whitespace-nowrap flex items-center gap-1.5 tabular-nums ${
                  scopeMode === 'SCHOOL'
                    ? 'bg-[#1E293B] text-white shadow-2xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <School size={13} />
                <span>Partner Schools ({assignedSchools.length})</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setScopeMode('PRIVATE');
                  setRosterCategory('PRIVATE');
                }}
                className={`px-3.5 py-2 rounded-lg text-xs font-black transition-all cursor-pointer whitespace-nowrap flex items-center gap-1.5 tabular-nums ${
                  scopeMode === 'PRIVATE'
                    ? 'bg-[#1E293B] text-white shadow-2xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <UserRound size={13} />
                <span>Private Learners ({privateAssignedStudents.length})</span>
              </button>
            </div>

            {scopeMode === 'SCHOOL' && assignedSchools.length > 0 && (
              <select
                value={selectedSchoolId}
                onChange={(e) => setSelectedSchoolId(e.target.value)}
                aria-label="Select Assigned Partner School"
                className="h-9 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-xs font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1E293B]/30"
              >
                {assignedSchools.map((sch) => {
                  const count = students.filter((s) => String(s.schoolId || '') === sch.id).length;
                  return (
                    <option key={sch.id} value={sch.id}>
                      {sch.name} ({count} learners)
                    </option>
                  );
                })}
              </select>
            )}

            {scopeMode === 'PRIVATE' && privateAssignedStudents.length > 0 && (
              <select
                value={selectedPrivateStudentId}
                onChange={(e) => setSelectedPrivateStudentId(e.target.value)}
                aria-label="Select Assigned Private Learner"
                className="h-9 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-xs font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1E293B]/30"
              >
                <option value="ALL_PRIVATE">
                  All Private Learners ({privateAssignedStudents.length})
                </option>
                {privateAssignedStudents.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.fullName} ({st.class || 'Private'})
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="flex items-center gap-3">
            <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              Active scope: <span className="text-slate-900 dark:text-white font-bold">{activeScopeLabel}</span>
            </p>
            {isEmbeddedStudentsView && (
              <button
                type="button"
                onClick={() => void fetchStaffData()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer"
              >
                <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
                <span>Refresh</span>
              </button>
            )}
          </div>
        </div>

        {scopeMode === 'SCHOOL' && assignedSchools.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-2.5 border-t border-slate-100 dark:border-slate-800">
            {assignedSchools.map((sch) => {
              const active = selectedSchoolId === sch.id;
              const count = students.filter((s) => String(s.schoolId || '') === sch.id).length;
              return (
                <button
                  key={sch.id}
                  type="button"
                  onClick={() => setSelectedSchoolId(sch.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer inline-flex items-center gap-1.5 border tabular-nums ${
                    active
                      ? 'bg-[#1E293B] text-white border-[#1E293B]'
                      : 'bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-400'
                  }`}
                >
                  <School size={12} />
                  <span>{sch.name}</span>
                  <span className="text-[11px] opacity-80">({count})</span>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* ===================================================================== */}
      {/* VIEW 1: MAIN TUTOR ANALYTICS DASHBOARD (/portal/staff)                */}
      {/* ===================================================================== */}
      {!isStudentsDirectoryRoute && (
        <>
          {/* Divided Institutional Metrics Strip */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800">
            <div className="p-5 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Learners in Scope
                </p>
                <p className="text-2xl font-black text-slate-900 dark:text-white font-mono tabular-nums mt-1">
                  {loading ? '...' : scopedStudents.length}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-1">
                  {activeScopeLabel}
                </p>
              </div>
              <Users size={18} className="text-[#1E293B] dark:text-slate-300 shrink-0 mt-0.5" />
            </div>

            <div className="p-5 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Lessons Delivered
                </p>
                <p className="text-2xl font-black text-slate-900 dark:text-white font-mono tabular-nums mt-1">
                  {loading ? '...' : dashboardAnalytics.completedLessons}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-1 tabular-nums">
                  {dashboardAnalytics.scheduledUpcoming} upcoming scheduled
                </p>
              </div>
              <CheckCircle2 size={18} className="text-[#B91C1C] shrink-0 mt-0.5" />
            </div>

            <div className="p-5 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Recorded Attendance Rate
                </p>
                <p className="text-2xl font-black text-slate-900 dark:text-white font-mono tabular-nums mt-1">
                  {loading
                    ? '...'
                    : dashboardAnalytics.averageAttendanceRate !== null
                    ? `${dashboardAnalytics.averageAttendanceRate}%`
                    : '—'}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-1">
                  {dashboardAnalytics.averageAttendanceRate !== null
                    ? activeScopeLabel
                    : 'No attendance records yet'}
                </p>
              </div>
              <TrendingUp size={18} className="text-[#1E293B] dark:text-slate-300 shrink-0 mt-0.5" />
            </div>

            <div className="p-5 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Curriculum Library
                </p>
                <p className="text-2xl font-black text-slate-900 dark:text-white font-mono tabular-nums mt-1">
                  {loading ? '...' : resources.length}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-1 tabular-nums">
                  {assignedSchools.length} schools · {privateAssignedStudents.length} private
                </p>
              </div>
              <FileText size={18} className="text-slate-500 shrink-0 mt-0.5" />
            </div>
          </section>

          {/* RECHARTS ANALYTICS SECTION: Lessons Delivered & Recorded Attendance Trend */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Chart 1: Analysis of Lessons Taken So Far */}
            <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
                <div>
                  <h3 className="text-base font-black text-slate-900 dark:text-white flex items-center gap-2">
                    <BarChart3 size={18} className="text-[#B91C1C] shrink-0" />
                    <span>Lessons Delivered vs. Scheduled</span>
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Weekly session pacing for {activeScopeLabel}
                  </p>
                </div>
                <div className="flex items-center gap-3 text-xs font-bold tabular-nums">
                  <span className="text-slate-900 dark:text-slate-200">
                    {dashboardAnalytics.completedLessons} Delivered
                  </span>
                  <span className="text-slate-300 dark:text-slate-700">·</span>
                  <span className="text-[#B91C1C]">
                    {dashboardAnalytics.scheduledUpcoming} Upcoming
                  </span>
                </div>
              </div>

              <div className="h-64 w-full">
                {dashboardAnalytics.weeklySeries.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-xl p-6">
                    <BarChart3 size={24} className="text-slate-300 dark:text-slate-600 mb-2" />
                    <p className="text-xs font-bold text-slate-700 dark:text-slate-300">
                      No session timeline data recorded for this scope yet
                    </p>
                    <p className="text-[11px] text-slate-500 mt-1">
                      Scheduled or completed lessons with dates will appear here automatically.
                    </p>
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={dashboardAnalytics.weeklySeries}
                      margin={{ top: 14, right: 16, left: -16, bottom: 0 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.25} vertical={false} />
                      <XAxis
                        dataKey="period"
                        tick={{ fontSize: 11, fill: '#64748b', fontWeight: 600 }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        allowDecimals={false}
                        tick={{ fontSize: 11, fill: '#64748b', fontWeight: 600 }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <RechartsTooltip
                        contentStyle={{
                          borderRadius: '10px',
                          border: '1px solid #27272A',
                          backgroundColor: '#111114',
                          color: '#F8FAFC',
                          fontSize: '12px',
                          fontWeight: 700,
                        }}
                      />
                      <Legend wrapperStyle={{ fontSize: '12px', fontWeight: 700 }} />
                      <Bar
                        dataKey="lessonsTaken"
                        name="Lessons Delivered"
                        fill="#1E293B"
                        shape={<Bar3DShape />}
                      />
                      <Bar
                        dataKey="scheduled"
                        name="Scheduled Upcoming"
                        fill="#B91C1C"
                        shape={<Bar3DShape />}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>
            </section>

            {/* Chart 2: Filterable Attendance Rate Analysis */}
            <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
                <div>
                  <h3 className="text-base font-black text-slate-900 dark:text-white flex items-center gap-2">
                    <TrendingUp size={18} className="text-[#1E293B] dark:text-slate-300 shrink-0" />
                    <span>Recorded Attendance Trend</span>
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Filter attendance rate by Overall, Partner School, or Private Learner
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <Filter size={13} className="text-slate-400" />
                  <select
                    value={
                      scopeMode === 'OVERALL'
                        ? 'OVERALL'
                        : scopeMode === 'SCHOOL'
                        ? `SCHOOL:${selectedSchoolId}`
                        : `PRIVATE:${selectedPrivateStudentId}`
                    }
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === 'OVERALL') {
                        setScopeMode('OVERALL');
                      } else if (val.startsWith('SCHOOL:')) {
                        setScopeMode('SCHOOL');
                        setSelectedSchoolId(val.replace('SCHOOL:', ''));
                      } else if (val.startsWith('PRIVATE:')) {
                        setScopeMode('PRIVATE');
                        setSelectedPrivateStudentId(val.replace('PRIVATE:', ''));
                      }
                    }}
                    aria-label="Filter Attendance Rate View"
                    className="h-8 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 text-xs font-bold text-slate-800 dark:text-white"
                  >
                    <option value="OVERALL">Overall Attendance Rate</option>
                    {assignedSchools.length > 0 && (
                      <optgroup label="Partner Schools">
                        {assignedSchools.map((sch) => (
                          <option key={sch.id} value={`SCHOOL:${sch.id}`}>
                            School: {sch.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {privateAssignedStudents.length > 0 && (
                      <optgroup label="Private Learners">
                        <option value="PRIVATE:ALL_PRIVATE">All Private Learners</option>
                        {privateAssignedStudents.map((st) => (
                          <option key={st.id} value={`PRIVATE:${st.id}`}>
                            Private: {st.fullName}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </div>
              </div>

              <div className="h-64 w-full">
                {!dashboardAnalytics.weeklySeries.some((w) => w.attendanceRate !== null) ? (
                  <div className="h-full flex flex-col items-center justify-center text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-xl p-6">
                    <TrendingUp size={24} className="text-slate-300 dark:text-slate-600 mb-2" />
                    <p className="text-xs font-bold text-slate-700 dark:text-slate-300">
                      No attendance logs recorded yet for this scope
                    </p>
                    <p className="text-[11px] text-slate-500 mt-1">
                      Submit session attendance in the timetable to plot real attendance percentages.
                    </p>
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart
                      data={dashboardAnalytics.weeklySeries}
                      margin={{ top: 10, right: 12, left: -16, bottom: 0 }}
                    >
                      <defs>
                        <linearGradient id="attendanceNavyGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#1E293B" stopOpacity={0.28} />
                          <stop offset="95%" stopColor="#1E293B" stopOpacity={0.02} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.25} vertical={false} />
                      <XAxis
                        dataKey="period"
                        tick={{ fontSize: 11, fill: '#64748b', fontWeight: 600 }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        domain={[0, 100]}
                        tickFormatter={(v) => `${v}%`}
                        tick={{ fontSize: 11, fill: '#64748b', fontWeight: 600 }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <RechartsTooltip
                        formatter={(value: any) => [value !== null && value !== undefined ? `${value}%` : '—', 'Attendance Rate']}
                        contentStyle={{
                          borderRadius: '10px',
                          border: '1px solid #cbd5e1',
                          fontSize: '12px',
                          fontWeight: 700,
                        }}
                      />
                      <Area
                        type="monotone"
                        dataKey="attendanceRate"
                        name="Attendance Rate (%)"
                        stroke="#1E293B"
                        strokeWidth={2.5}
                        connectNulls
                        fillOpacity={1}
                        fill="url(#attendanceNavyGrad)"
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                )}
              </div>
            </section>
          </div>

          {/* UPCOMING CLASS REMINDERS SECTION */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-black text-slate-900 dark:text-white flex items-center gap-2">
                  <Calendar size={18} className="text-[#B91C1C] shrink-0" />
                  Upcoming Class Reminders
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Next scheduled sessions across your authorised schools and private learners.
                </p>
              </div>
              <Link
                to="/portal/staff/classes"
                className="text-xs font-bold text-[#1E293B] dark:text-slate-200 hover:text-[#B91C1C] inline-flex items-center gap-1"
              >
                Open Full Timetable &amp; Attendance <ArrowRight size={13} />
              </Link>
            </div>

            {upcomingReminders.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
                No upcoming scheduled sessions found for the selected scope.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {upcomingReminders.map((rem) => {
                  const todayStr = new Date().toISOString().slice(0, 10);
                  const isToday = rem.date === todayStr;
                  const delivery = String(
                    rem.deliveryMode || (rem.meetingLink ? 'Online' : 'In Person')
                  );
                  const schoolLabel =
                    rem.schoolName ||
                    assignedSchools.find((s) => s.id === rem.schoolId)?.name ||
                    (rem.studentName ? `Private Learner: ${rem.studentName}` : 'Partner School');
                  return (
                    <div
                      key={rem.id}
                      className="py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span
                            className={`font-black uppercase tracking-wider text-[11px] ${
                              isToday ? 'text-[#B91C1C]' : 'text-[#1E293B] dark:text-slate-200'
                            }`}
                          >
                            {isToday ? 'Happening Today' : rem.status || 'Scheduled'}
                          </span>
                          <span className="text-slate-300 dark:text-slate-700">·</span>
                          <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                            {delivery}
                          </span>
                          <span className="text-slate-300 dark:text-slate-700">·</span>
                          <h4 className="font-bold text-sm text-slate-900 dark:text-white truncate">
                            {rem.title || rem.programName || 'Class Session'}
                          </h4>
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          <strong className="text-slate-700 dark:text-slate-200">{schoolLabel}</strong> ·{' '}
                          {rem.programName || 'Academic Programme'}
                          {rem.classLevel ? ` · ${rem.classLevel}` : ''}
                        </p>
                        <p className="text-xs text-slate-500 flex items-center gap-1.5 font-mono tabular-nums">
                          <Clock size={12} className="text-slate-400" />
                          <span>
                            {rem.date} · {rem.startTime || '—'} – {rem.endTime || '—'}
                          </span>
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {rem.meetingLink && (
                          <a
                            href={rem.meetingLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 rounded-xl bg-[#B91C1C] hover:bg-red-800 px-3 py-2 text-xs font-bold text-white"
                          >
                            <ExternalLink size={13} /> Join Room
                          </a>
                        )}
                        <Link
                          to="/portal/staff/classes"
                          className="inline-flex items-center gap-1.5 rounded-xl bg-[#1E293B] hover:bg-slate-800 text-white px-3.5 py-2 text-xs font-bold"
                        >
                          <ClipboardCheck size={13} /> Take Attendance
                        </Link>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Faculty Workspace Operations Strip */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="rounded-2xl p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col justify-between hover:border-[#B91C1C]/40 transition-colors">
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-[#B91C1C]">
                  <Video size={18} />
                  <h3 className="font-black text-slate-900 dark:text-white text-sm">
                    Class Schedules &amp; Teaching Roster
                  </h3>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Open combined daily timetables, submit batch session attendance with Mark All Present, and publish live room links.
                </p>
              </div>

              <div className="mt-5 pt-3.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                <Link
                  to="/portal/staff/classes"
                  className="inline-flex items-center gap-1.5 text-xs font-black text-[#B91C1C] hover:underline"
                >
                  <span>Open Class Schedules</span>
                  <ArrowRight size={14} />
                </Link>
                <button
                  type="button"
                  onClick={() => setShowLinkModal(true)}
                  className="px-3 py-1.5 rounded-xl bg-[#B91C1C] hover:bg-red-800 text-xs font-bold text-white inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Video size={13} />
                  <span>Broadcast Link</span>
                </button>
              </div>
            </div>

            <div className="rounded-2xl p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col justify-between hover:border-slate-400 dark:hover:border-slate-600 transition-colors">
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-[#1E293B] dark:text-slate-200">
                  <ClipboardCheck size={18} />
                  <h3 className="font-black text-slate-900 dark:text-white text-sm">
                    Assessments &amp; Milestones
                  </h3>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Author native examinations, tests, activities, and assignments, release results, and update learner milestone roadmaps.
                </p>
              </div>

              <div className="mt-5 pt-3.5 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-3">
                <Link
                  to="/portal/staff/assessments"
                  className="inline-flex items-center gap-1.5 text-xs font-black text-[#1E293B] dark:text-white hover:text-[#B91C1C]"
                >
                  <span>Assessments</span>
                  <ArrowRight size={13} />
                </Link>
                <span className="text-slate-300 dark:text-slate-700">·</span>
                <Link
                  to="/portal/staff/milestones"
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 dark:text-slate-300 hover:text-[#B91C1C]"
                >
                  <span>Milestones</span>
                </Link>
              </div>
            </div>

            <div className="rounded-2xl p-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col justify-between hover:border-slate-400 dark:hover:border-slate-600 transition-colors">
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-[#1E293B] dark:text-slate-200">
                  <CreditCard size={18} />
                  <h3 className="font-black text-slate-900 dark:text-white text-sm">
                    Billing Center &amp; Payouts
                  </h3>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Manage your account wallet, submit withdrawal requests, and inspect verified teaching settlement history.
                </p>
              </div>

              <div className="mt-5 pt-3.5 border-t border-slate-100 dark:border-slate-800">
                <Link
                  to="/portal/staff/payments"
                  className="inline-flex items-center gap-1.5 text-xs font-black text-[#1E293B] dark:text-white hover:text-[#B91C1C]"
                >
                  <span>Open Billing Center</span>
                  <ArrowRight size={14} />
                </Link>
              </div>
            </div>
          </div>
        </>
      )}

      {/* ===================================================================== */}
      {/* VIEW 2: DEDICATED ASSIGNED LEARNERS DIRECTORY (/portal/staff/students)*/}
      {/* ===================================================================== */}
      {isStudentsDirectoryRoute && (
        <section
          id="assigned-learners-roster"
          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5"
        >
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-4">
            <div>
              <h3 className="text-base sm:text-lg font-black text-slate-900 dark:text-white flex items-center gap-2">
                <GraduationCap size={20} className="text-[#B91C1C] shrink-0" />
                <span>Assigned Learners Directory</span>
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Separated cleanly across Partner School Cohorts and Private / Parent-Enrolled Learners.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
              <button
                type="button"
                onClick={() => setRosterCategory('ALL')}
                className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap tabular-nums ${
                  rosterCategory === 'ALL'
                    ? 'bg-[#B91C1C] text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                All Available ({scopedStudents.length})
              </button>
              <button
                type="button"
                onClick={() => setRosterCategory('SCHOOL')}
                className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5 tabular-nums ${
                  rosterCategory === 'SCHOOL'
                    ? 'bg-[#1E293B] text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <School size={13} />
                <span>
                  School Cohorts ({scopedStudents.filter((s) => s.assignmentCategory === 'school').length})
                </span>
              </button>
              <button
                type="button"
                onClick={() => setRosterCategory('PRIVATE')}
                className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5 tabular-nums ${
                  rosterCategory === 'PRIVATE'
                    ? 'bg-[#1E293B] text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <UserRound size={13} />
                <span>
                  Private Learners ({scopedStudents.filter((s) => s.assignmentCategory === 'private').length})
                </span>
              </button>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
            <div className="relative flex-1">
              <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={rosterSearch}
                onChange={(e) => setRosterSearch(e.target.value)}
                placeholder="Search learner by name, @username, class, school, or parent..."
                className="w-full min-h-10 pl-10 pr-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#1E293B]/30"
              />
            </div>

            {scopedClasses.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedClassFilter('ALL')}
                  className={`min-h-9 px-3 rounded-xl text-xs font-bold whitespace-nowrap transition cursor-pointer ${
                    selectedClassFilter === 'ALL'
                      ? 'bg-[#1E293B] text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  All Classes
                </button>
                {scopedClasses.map((cls) => (
                  <button
                    key={cls}
                    type="button"
                    onClick={() => setSelectedClassFilter(cls)}
                    className={`min-h-9 px-3 rounded-xl text-xs font-bold whitespace-nowrap transition cursor-pointer ${
                      selectedClassFilter === cls
                        ? 'bg-[#B91C1C] text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                    }`}
                  >
                    {cls}
                  </button>
                ))}
              </div>
            )}
          </div>

          {loading ? (
            <div className="py-12 text-center text-xs text-slate-500">
              Loading assigned learners and school rosters…
            </div>
          ) : filteredRosterStudents.length === 0 ? (
            <div className="py-10 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-2xl space-y-2">
              <Users size={28} className="mx-auto text-slate-300 dark:text-slate-600" />
              <p className="text-sm font-bold text-slate-800 dark:text-slate-200">
                No learners match the current filter
              </p>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Try switching between Overall, Partner Schools, and Private Learners above or clearing your search query.
              </p>
            </div>
          ) : (
            <div className="overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
              {filteredRosterStudents.map((student) => {
                const isSchool = student.assignmentCategory === 'school';
                return (
                  <div
                    key={student.id}
                    className="p-4 sm:px-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-white dark:bg-slate-900 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <div className="flex items-start sm:items-center gap-3.5 min-w-0">
                      <div
                        className={`w-10 h-10 rounded-full flex items-center justify-center font-black text-sm shrink-0 ${
                          isSchool
                            ? 'bg-[#1E293B] text-white'
                            : 'bg-[#B91C1C]/10 text-[#B91C1C] border border-[#B91C1C]/20'
                        }`}
                      >
                        {(student.fullName || 'S').charAt(0).toUpperCase()}
                      </div>

                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            to={`/portal/staff/students/${student.id}`}
                            className="font-black text-sm text-slate-900 dark:text-white hover:text-[#B91C1C] transition-colors truncate"
                          >
                            {student.fullName}
                          </Link>
                          <span className="text-slate-300 dark:text-slate-700">·</span>
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 dark:text-slate-300">
                            {isSchool ? (
                              <>
                                <School size={12} className="text-[#1E293B] dark:text-slate-300" />
                                <span>School Cohort · {student.schoolName || 'Partner School'}</span>
                              </>
                            ) : (
                              <>
                                <UserRound size={12} className="text-[#B91C1C]" />
                                <span>
                                  Private Learner
                                  {student.parentName ? ` · Parent: ${student.parentName}` : ''}
                                </span>
                              </>
                            )}
                          </span>
                          <span className="text-slate-300 dark:text-slate-700">·</span>
                          <span className="text-xs font-bold text-slate-600 dark:text-slate-300">
                            {student.class || 'Grade 1'}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                          <span className="font-mono">@{student.username || student.id}</span>
                          {student.plan && <span>· Track: {student.plan}</span>}
                          {student.accessCode && (
                            <span className="font-mono text-[#1E293B] dark:text-slate-200 font-semibold">
                              · Code: {student.accessCode}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <Link
                        to={`/portal/staff/students/${student.id}`}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[#B91C1C] hover:bg-red-800 text-white px-3.5 py-2 text-xs font-bold whitespace-nowrap transition-colors"
                      >
                        <span>Open Profile</span>
                        <ArrowRight size={13} />
                      </Link>
                      <Link
                        to={`/portal/staff/students/${student.id}#assessments`}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[#1E293B] hover:bg-slate-800 text-white px-3 py-2 text-xs font-bold whitespace-nowrap transition-colors"
                      >
                        <ClipboardList size={13} />
                        <span>Assessments</span>
                      </Link>
                      <Link
                        to={`/portal/staff/milestones?studentId=${encodeURIComponent(student.id)}`}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-[#1E293B] px-3 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 whitespace-nowrap transition-colors"
                      >
                        <Flag size={13} className="text-[#1E293B] dark:text-slate-300" />
                        <span>Milestones</span>
                      </Link>
                      <Link
                        to="/portal/staff/credentials"
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-[#B91C1C]/50 px-3 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 whitespace-nowrap transition-colors"
                        title="Manage Student Access Passcode"
                      >
                        <KeyRound size={13} className="text-[#B91C1C]" />
                        <span>Access</span>
                      </Link>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Broadcast Live Class Link Modal */}
      {showLinkModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 animate-fadeIn">
          <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-lg w-full p-6 border border-slate-200 dark:border-slate-800 shadow-2xl">
            <h3 className="text-base font-black text-slate-900 dark:text-white mb-1">
              Post Live Class Link
            </h3>
            <p className="text-xs text-slate-500 mb-4">
              Broadcast a Google Meet, Zoom, or Scratch link directly to the student or school portal.
            </p>
            <form onSubmit={handlePostLink} className="space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setBroadcastTargetType('STUDENT')}
                  className={`min-h-10 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                    broadcastTargetType === 'STUDENT'
                      ? 'bg-[#B91C1C] text-white border-[#B91C1C]'
                      : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  Individual Learner
                </button>
                <button
                  type="button"
                  onClick={() => setBroadcastTargetType('SCHOOL')}
                  className={`min-h-10 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                    broadcastTargetType === 'SCHOOL'
                      ? 'bg-[#1E293B] text-white border-[#1E293B]'
                      : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  Partner School
                </button>
              </div>
              {broadcastTargetType === 'STUDENT' ? (
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1.5">
                    Select Assigned Learner
                  </label>
                  <select
                    required
                    value={targetStudentId}
                    onChange={(e) => setTargetStudentId(e.target.value)}
                    className="w-full min-h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-xs outline-hidden"
                  >
                    <option value="">-- Choose Learner --</option>
                    {privateAssignedStudents.length > 0 && (
                      <optgroup label="Private / Parent Learners">
                        {privateAssignedStudents.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.fullName} ({s.class || 'Private'})
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {schoolAssignedStudents.length > 0 && (
                      <optgroup label="School-Assigned Students">
                        {schoolAssignedStudents.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.fullName} ({s.schoolName} · {s.class})
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </div>
              ) : (
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    Select Assigned School
                  </label>
                  <select
                    required
                    value={targetSchoolId}
                    onChange={(e) => setTargetSchoolId(e.target.value)}
                    className="w-full min-h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-xs outline-hidden"
                  >
                    <option value="">-- Choose School --</option>
                    {assignedSchools.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  Session Title
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Python Loops & Conditionals Lab"
                  value={linkTitle}
                  onChange={(e) => setLinkTitle(e.target.value)}
                  className="w-full min-h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-xs outline-hidden"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    Platform
                  </label>
                  <select
                    value={linkPlatform}
                    onChange={(e) => setLinkPlatform(e.target.value)}
                    className="w-full min-h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-xs outline-hidden"
                  >
                    <option value="Google Meet">Google Meet</option>
                    <option value="Zoom">Zoom</option>
                    <option value="Microsoft Teams">MS Teams</option>
                    <option value="Scratch Classroom">Scratch Studio</option>
                    <option value="Code.org">Code.org</option>
                  </select>
                </div>
                <div>
                  <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    Scheduled Time
                  </label>
                  <input
                    type="time"
                    value={meetingTime}
                    onChange={(e) => setMeetingTime(e.target.value)}
                    className="w-full min-h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-xs outline-hidden"
                  />
                </div>
              </div>

              <div>
                <label className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  Meeting / Classroom URL
                </label>
                <input
                  type="url"
                  required
                  placeholder="https://meet.google.com/xyz-abcd-efg"
                  value={linkUrl}
                  onChange={(e) => setLinkUrl(e.target.value)}
                  className="w-full min-h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-xs outline-hidden"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => setShowLinkModal(false)}
                  className="min-h-11 px-4 rounded-xl border border-slate-200 dark:border-slate-700 font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-all cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingLink}
                  className="min-h-11 px-5 rounded-xl bg-brand-red hover:bg-red-700 font-bold text-white flex items-center gap-2 shadow-xs transition-all disabled:opacity-50 cursor-pointer"
                >
                  {submittingLink ? 'Publishing...' : 'Broadcast to Portal'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default StaffDashboard;
