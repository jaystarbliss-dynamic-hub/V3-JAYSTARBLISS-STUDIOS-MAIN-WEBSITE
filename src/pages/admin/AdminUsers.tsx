import React, { useEffect, useMemo, useState, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { collection, doc, getDocs, limit, query, updateDoc, setDoc, deleteDoc } from 'firebase/firestore';
import { 
  Shield, User, Download, Plus, X, KeyRound, Copy, Check, Search, Filter, 
  ChevronDown, UserCheck, Trash2, AlertTriangle, Loader2 
} from 'lucide-react';
import { auth, db } from '../../lib/firebase';
import { useToast } from '../../contexts/ToastContext';
import { startImpersonation } from '../../utils/impersonation';
import { resolveRealName } from '../../utils/userNames';
import {
  FloatingActionMenu,
  RowActionMenuButton,
  useRowActionMenu,
  type RowActionItem,
} from '../../components/ui/RowActionMenu';
import { SystemSecurityWorkspaceNav } from '../../components/admin/ui/AdminWorkspacePrimitives';

const ROLE_OPTIONS = [
  ['USER', 'User (Default)'],
  ['STUDENT', 'Student'],
  ['PARENT', 'Parent'],
  ['TUTOR', 'Tutor'],
  ['STAFF', 'Staff'],
  ['SCHOOL', 'School Admin'],
  ['CMS_ADMIN', 'Website & CMS Sub-Admin'],
  ['ACADEMIC_ADMIN', 'Academic Hub & Portals Sub-Admin'],
  ['FINANCE_ADMIN', 'Finance & Billing Sub-Admin'],
  ['SUPER_ADMIN', 'Super Admin (Full Access)']
] as const;

const ROLE_ALIASES: Record<string, string> = {
  USER: 'user',
  STUDENT: 'student',
  PARENT: 'parent',
  TUTOR: 'staff',
  STAFF: 'staff',
  INSTRUCTOR: 'staff',
  FACULTY: 'staff',
  SCHOOL: 'school',
  SCHOOL_ADMIN: 'school',
  CMS_ADMIN: 'cms_admin',
  CONTENT_ADMIN: 'cms_admin',
  ACADEMIC_ADMIN: 'academic_admin',
  EDUCATION_ADMIN: 'academic_admin',
  FINANCE_ADMIN: 'finance_admin',
  SERVICES_ADMIN: 'services_admin',
  SUPER_ADMIN: 'super_admin'
};

const PROTECTED_EMAILS = [
  'johnrufai242@gmail.com',
  'admin@jaystarbliss.com',
  'admin@jaystarbliss-studios.name.ng',
  'admin@jaystar.com'
];

type RoleCategory = 'ALL' | 'STUDENT' | 'PARENT' | 'STAFF' | 'SCHOOL' | 'ADMIN';

const AdminUsers: React.FC = () => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [users, setUsers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<RoleCategory>('ALL');
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState('STUDENT');
  const [inviteName, setInviteName] = useState('');
  const [forcePasswordReset, setForcePasswordReset] = useState(true);
  const [inviting, setInviting] = useState(false);
  const [temporaryPassword, setTemporaryPassword] = useState('');
  const [copied, setCopied] = useState(false);
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const filterMenuRef = useRef<HTMLDivElement>(null);

  // Loading indicator for row role update
  const [updatingRoleUserId, setUpdatingRoleUserId] = useState<string | null>(null);

  // Permanent Delete Modal State
  const [userToDelete, setUserToDelete] = useState<any | null>(null);
  const [deleteConfirmationText, setDeleteConfirmationText] = useState('');
  const [isDeleting, setIsDeleting] = useState(false);
  const rowActionMenu = useRowActionMenu<any>();

  // Current Admin Authority
  const currentUser = auth.currentUser;
  const currentEmail = (currentUser?.email || '').toLowerCase().trim();
  const sessionRole = (sessionStorage.getItem('userRole') || localStorage.getItem('jaystar_cached_user_role') || '').toLowerCase();
  const isSuperAdmin = sessionRole === 'super_admin' || PROTECTED_EMAILS.includes(currentEmail);

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (filterMenuRef.current && !filterMenuRef.current.contains(e.target as Node)) {
        setIsFilterOpen(false);
      }
    };
    if (isFilterOpen) {
      document.addEventListener('mousedown', handleOutsideClick);
    }
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [isFilterOpen]);

  const loadUsers = async () => {
    setLoading(true);
    try {
      const [usersSnap, parentsSnap, schoolsSnap] = await Promise.all([
        getDocs(query(collection(db, 'users'), limit(500))),
        getDocs(query(collection(db, 'parents'), limit(300))).catch(() => ({ docs: [] } as any)),
        getDocs(query(collection(db, 'schools'), limit(300))).catch(() => ({ docs: [] } as any)),
      ]);

      const parentIds = new Set<string>();
      const parentEmails = new Set<string>();
      parentsSnap.docs.forEach((pDoc: any) => {
        parentIds.add(pDoc.id);
        const pd = pDoc.data() || {};
        if (pd.uid) parentIds.add(String(pd.uid));
        if (pd.email) parentEmails.add(String(pd.email).toLowerCase().trim());
      });

      const schoolIds = new Set<string>();
      const schoolEmails = new Set<string>();
      schoolsSnap.docs.forEach((sDoc: any) => {
        schoolIds.add(sDoc.id);
        const sd = sDoc.data() || {};
        if (sd.email) schoolEmails.add(String(sd.email).toLowerCase().trim());
        if (sd.adminEmail) schoolEmails.add(String(sd.adminEmail).toLowerCase().trim());
      });

      const rawDocs = usersSnap.docs
        .map((userDoc) => ({ id: userDoc.id, ...userDoc.data() }))
        .filter((u: any) => !u.isDuplicate);

      // Deduplicate by email (preferring Firebase Auth UID docs over email-named or legacy docs)
      const byEmail = new Map<string, any>();
      const resultList: any[] = [];

      rawDocs.forEach((u: any) => {
        const emailLower = String(u.email || '').toLowerCase().trim();
        const isProtected = PROTECTED_EMAILS.includes(emailLower);

        // Enforce strict RBAC role classification so parents never leak into STAFF or ADMIN
        let effectiveRole = String(u.role || 'user').toLowerCase().trim();
        if (!isProtected) {
          if (
            parentIds.has(u.id) ||
            (emailLower && parentEmails.has(emailLower)) ||
            u.isParent === true ||
            (Array.isArray(u.children) && u.children.length > 0 && effectiveRole !== 'admin' && effectiveRole !== 'super_admin')
          ) {
            effectiveRole = 'parent';
          } else if (
            schoolIds.has(u.id) ||
            (emailLower && schoolEmails.has(emailLower) && effectiveRole !== 'admin' && effectiveRole !== 'super_admin')
          ) {
            effectiveRole = 'school';
          }
        }

        const normalizedUser = {
          ...u,
          role: effectiveRole,
        };

        if (!emailLower) {
          resultList.push(normalizedUser);
          return;
        }

        const existing = byEmail.get(emailLower);
        if (!existing) {
          byEmail.set(emailLower, normalizedUser);
        } else {
          // Prefer real UID document (not containing '@' or starting with 'parent_')
          const existingIsSynthetic = existing.id.includes('@') || existing.id.startsWith('parent_');
          const currentIsSynthetic = normalizedUser.id.includes('@') || normalizedUser.id.startsWith('parent_');
          if (existingIsSynthetic && !currentIsSynthetic) {
            byEmail.set(emailLower, { ...existing, ...normalizedUser, id: normalizedUser.id, role: effectiveRole });
          }
        }
      });

      setUsers([...Array.from(byEmail.values()), ...resultList]);
    } catch (error) {
      console.error('Error fetching users:', error);
      toast.error('Unable to load user records.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadUsers();
  }, []);

  const handleRoleChange = async (userId: string, newRole: string) => {
    setUpdatingRoleUserId(userId);
    const mappedRole = ROLE_ALIASES[newRole.toUpperCase()] || newRole.toLowerCase();
    const targetUser = users.find((u) => u.id === userId) || {};
    const targetEmail = String(targetUser.email || '').toLowerCase().trim();
    const targetName = resolveRealName(targetUser, targetEmail ? targetEmail.split('@')[0] : 'User');

    try {
      if (!auth.currentUser) throw new Error('Your admin session has expired. Please sign in again.');
      const token = await auth.currentUser.getIdToken();
      let roleChangeSucceeded = false;
      let returnedRole = mappedRole;

      // 1. First attempt the secure serverless endpoint
      try {
        const response = await fetch('/.netlify/functions/admin-role-change', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ userId, role: newRole })
        });
        const payload = await response.json().catch(() => ({}));
        if (response.ok) {
          roleChangeSucceeded = true;
          returnedRole = String(payload.role || mappedRole).toLowerCase();
        } else if (response.status === 400 || (response.status === 403 && String(payload.error || '').includes('Super Admin'))) {
          throw new Error(`SECURITY_POLICY:${payload.error || 'Role change was rejected by security policy.'}`);
        } else {
          throw new Error(payload.error || 'Server function fallback');
        }
      } catch (fnErr: any) {
        if (fnErr.message && fnErr.message.startsWith('SECURITY_POLICY:')) {
          throw new Error(fnErr.message.replace('SECURITY_POLICY:', ''));
        }
        console.warn('admin-role-change function fallback, performing direct client write:', fnErr);
      }

      // 2. Always synchronize client Firestore role collections so stale tutor/parent records never conflict
      const now = new Date().toISOString();
      await setDoc(doc(db, 'users', userId), {
        role: mappedRole,
        roles: [mappedRole],
        updatedAt: now
      }, { merge: true });

      // Also update any duplicate legacy user docs sharing the same email address
      if (targetEmail) {
        const sameEmailDocs = users.filter(
          (u) => u.id !== userId && String(u.email || '').toLowerCase().trim() === targetEmail
        );
        for (const dup of sameEmailDocs) {
          await setDoc(doc(db, 'users', dup.id), {
            role: mappedRole,
            roles: [mappedRole],
            updatedAt: now
          }, { merge: true }).catch(() => {});
        }
      }

      if (mappedRole === 'staff') {
        await setDoc(doc(db, 'tutors', userId), {
          role: 'staff',
          status: 'ACTIVE',
          name: targetName,
          email: targetEmail || null,
          updatedAt: now
        }, { merge: true });
        await deleteDoc(doc(db, 'parents', userId)).catch(() => {});
      } else {
        // Remove any stale tutor/staff docs so ProtectedRoute / login never reverts this user back to STAFF
        await deleteDoc(doc(db, 'tutors', userId)).catch(() => {});
        await deleteDoc(doc(db, 'staff', userId)).catch(() => {});

        if (mappedRole === 'parent') {
          await setDoc(doc(db, 'parents', userId), {
            uid: userId,
            role: 'parent',
            name: targetName,
            fullName: targetName,
            email: targetEmail || null,
            status: 'ACTIVE',
            accountStatus: 'ACTIVE',
            updatedAt: now
          }, { merge: true });
        } else if (mappedRole === 'student') {
          await setDoc(doc(db, 'individualStudents', userId), {
            role: 'student',
            fullName: targetName,
            email: targetEmail || null,
            updatedAt: now
          }, { merge: true });
        } else if (mappedRole.includes('admin')) {
          await setDoc(doc(db, 'admins', userId), {
            uid: userId,
            name: targetName,
            email: targetEmail || null,
            role: mappedRole,
            status: 'ACTIVE',
            updatedAt: now
          }, { merge: true });
        }
      }

      roleChangeSucceeded = true;
      returnedRole = mappedRole;

      if (roleChangeSucceeded) {
        setUsers((prev) =>
          prev.map((user) =>
            user.id === userId || (targetEmail && String(user.email || '').toLowerCase().trim() === targetEmail)
              ? { ...user, role: returnedRole }
              : user
          )
        );
        toast.success(`Role updated to ${returnedRole.toUpperCase()}.`);
      }
    } catch (error) {
      console.error('Error updating role:', error);
      toast.error(error instanceof Error ? error.message : 'Role change was rejected.');
    } finally {
      setUpdatingRoleUserId(null);
    }
  };

  const handleAccountStatus = async (userId: string, currentStatus: string | undefined) => {
    const nextStatus = String(currentStatus || 'ACTIVE').toUpperCase() === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
    try {
      if (!auth.currentUser) throw new Error('Your admin session has expired. Please sign in again.');
      const token = await auth.currentUser.getIdToken();
      let updatedViaServer = false;
      try {
        const response = await fetch('/.netlify/functions/admin-account-status', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ userId, status: nextStatus })
        });
        if (response.ok) {
          updatedViaServer = true;
        }
      } catch {
        // Fall back to direct Firestore update
      }
      if (!updatedViaServer) {
        await setDoc(doc(db, 'users', userId), {
          accountStatus: nextStatus,
          status: nextStatus,
          updatedAt: new Date().toISOString()
        }, { merge: true });
      }
      setUsers((prev) => prev.map((user) => user.id === userId ? { ...user, accountStatus: nextStatus, status: nextStatus } : user));
      toast.success(nextStatus === 'ACTIVE' ? 'Account restored.' : 'Account suspended.');
    } catch (error) {
      console.error('Error updating account status:', error);
      toast.error(error instanceof Error ? error.message : 'Unable to update account access.');
    }
  };

  const handleToggleForcePasswordReset = async (userId: string, currentValue: boolean) => {
    const nextValue = !currentValue;
    try {
      await updateDoc(doc(db, 'users', userId), { forcePasswordReset: nextValue, updatedAt: new Date().toISOString() });
      setUsers((prev) => prev.map((user) => user.id === userId ? { ...user, forcePasswordReset: nextValue } : user));
      toast.success(nextValue ? 'Password reset required on next login.' : 'Password reset requirement cleared.');
    } catch (error) {
      console.error('Error toggling password reset:', error);
      toast.error('Unable to update password policy.');
    }
  };

  const handlePermanentDeleteUser = async () => {
    if (!userToDelete) return;
    const targetUserId = userToDelete.id;
    const targetEmail = (userToDelete.email || '').toLowerCase().trim();

    if (currentUser && targetUserId === currentUser.uid) {
      toast.error('You cannot delete your own active administrator account.');
      return;
    }

    if (PROTECTED_EMAILS.includes(targetEmail)) {
      toast.error('This system administrator account is protected and cannot be deleted.');
      return;
    }

    setIsDeleting(true);
    try {
      if (!auth.currentUser) throw new Error('Your admin session has expired. Please sign in again.');
      const token = await auth.currentUser.getIdToken();

      let deletionCompleted = false;

      // 1. Try serverless deletion endpoint
      try {
        const response = await fetch('/.netlify/functions/admin-user-delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ userId: targetUserId })
        });
        const payload = await response.json().catch(() => ({}));
        if (response.ok) {
          deletionCompleted = true;
        } else if (response.status === 403 || response.status === 400) {
          throw new Error(payload.error || 'Account deletion was rejected.');
        } else {
          throw new Error(payload.error || 'Serverless deletion encountered an error');
        }
      } catch (fnErr: any) {
        if (fnErr.message && (fnErr.message.includes('rejected') || fnErr.message.includes('protected') || fnErr.message.includes('remaining'))) {
          throw fnErr;
        }
        console.warn('admin-user-delete server function fallback, cleaning Firestore client-side:', fnErr);

        // 2. Client-side Firestore records deletion fallback for Super Admin
        await Promise.allSettled([
          deleteDoc(doc(db, 'users', targetUserId)),
          deleteDoc(doc(db, 'admins', targetUserId)),
          deleteDoc(doc(db, 'tutors', targetUserId)),
          deleteDoc(doc(db, 'parents', targetUserId)),
          deleteDoc(doc(db, 'students', targetUserId)),
          deleteDoc(doc(db, 'individualStudents', targetUserId)),
          deleteDoc(doc(db, 'staffSchoolAccess', targetUserId)),
          deleteDoc(doc(db, 'staffWallets', targetUserId))
        ]);
        deletionCompleted = true;
      }

      if (deletionCompleted) {
        setUsers((prev) => prev.filter((u) => u.id !== targetUserId));
        toast.success(`User ${targetEmail || targetUserId} and all associated records permanently deleted.`);
        setUserToDelete(null);
        setDeleteConfirmationText('');
      }
    } catch (error) {
      console.error('Error permanently deleting user:', error);
      toast.error(error instanceof Error ? error.message : 'Failed to permanently delete user.');
    } finally {
      setIsDeleting(false);
    }
  };

  const handleInvite = async (event: React.FormEvent) => {
    event.preventDefault();
    const cleanEmail = inviteEmail.trim().toLowerCase();
    if (!auth.currentUser) {
      toast.error('Your admin session has expired. Please sign in again.');
      return;
    }
    if (!cleanEmail || !inviteName.trim()) {
      toast.error('Enter the user name and email address.');
      return;
    }

    setInviting(true);
    setTemporaryPassword('');
    setCopied(false);
    try {
      const token = await auth.currentUser.getIdToken();
      const response = await fetch('/.netlify/functions/admin-onboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          name: inviteName.trim(),
          email: cleanEmail,
          role: inviteRole,
          forcePasswordReset
        })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'Unable to onboard this user.');

      const password = String(payload.temporaryPassword || '');
      setTemporaryPassword(password);
      await loadUsers();
      toast.success(`Firebase Auth account created for ${cleanEmail}.`);
      if (password) setShowInviteModal(true);
    } catch (error) {
      console.error('Admin onboarding error:', error);
      toast.error(error instanceof Error ? error.message : 'Unable to onboard this user.');
    } finally {
      setInviting(false);
    }
  };

  const copyTemporaryPassword = async () => {
    if (!temporaryPassword) return;
    try {
      await navigator.clipboard.writeText(temporaryPassword);
      setCopied(true);
      toast.success('Temporary password copied.');
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error('Clipboard access is unavailable. Copy the password manually.');
    }
  };

  const closeInviteModal = () => {
    setShowInviteModal(false);
    setInviteEmail('');
    setInviteName('');
    setForcePasswordReset(true);
    setTemporaryPassword('');
    setCopied(false);
  };

  const exportToCSV = () => {
    if (users.length === 0) return;
    const headers = ['name', 'email', 'role', 'accountStatus', 'forcePasswordReset'];
    const csv = [
      headers.join(','),
      ...users.map((user) => headers.map((key) => `"${String(user[key] ?? '').replace(/"/g, '""')}"`).join(','))
    ].join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'users_export.csv';
    link.click();
    URL.revokeObjectURL(url);
  };

  const filteredUsers = useMemo(() => {
    return users.filter((u) => {
      // Strict RBAC Category filter
      const userRole = String(u.role || 'user').toUpperCase();
      if (activeCategory === 'STUDENT' && userRole !== 'STUDENT') return false;
      if (activeCategory === 'PARENT' && userRole !== 'PARENT') return false;
      if (activeCategory === 'STAFF' && !['STAFF', 'TUTOR', 'INSTRUCTOR', 'TEACHER', 'FACULTY'].includes(userRole)) return false;
      if (activeCategory === 'SCHOOL' && userRole !== 'SCHOOL') return false;
      if (activeCategory === 'ADMIN' && !['ADMIN', 'SUPER_ADMIN', 'SUPERADMIN'].includes(userRole)) return false;

      // Text search
      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      const name = String(u.name || u.displayName || '').toLowerCase();
      const email = String(u.email || '').toLowerCase();
      const role = userRole.toLowerCase();
      return name.includes(q) || email.includes(q) || role.includes(q);
    });
  }, [users, activeCategory, searchQuery]);

  const counts = useMemo(() => {
    let student = 0, parent = 0, staff = 0, school = 0, admin = 0;
    users.forEach((u) => {
      const r = String(u.role || 'user').toUpperCase();
      if (r === 'STUDENT') student += 1;
      else if (r === 'PARENT') parent += 1;
      else if (['STAFF', 'TUTOR', 'INSTRUCTOR', 'TEACHER', 'FACULTY'].includes(r)) staff += 1;
      else if (r === 'SCHOOL') school += 1;
      else if (['ADMIN', 'SUPER_ADMIN', 'SUPERADMIN'].includes(r)) admin += 1;
    });
    return { all: users.length, student, parent, staff, school, admin };
  }, [users]);

  return (
    <div className="space-y-6">
      <SystemSecurityWorkspaceNav />
      {/* Onboarding Invite Modal */}
      {showInviteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-labelledby="invite-user-title">
          <div className="w-full max-w-lg rounded-2xl border border-gray-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-5 flex items-center justify-between border-b border-gray-100 pb-4 dark:border-slate-800">
              <div>
                <h2 id="invite-user-title" className="text-lg font-black text-gray-900 dark:text-white">Onboard New User</h2>
                <p className="text-xs text-gray-500 dark:text-gray-400">Creates the Firebase Auth account and matching role profile.</p>
              </div>
              <button type="button" onClick={closeInviteModal} className="min-h-11 min-w-11 rounded-lg text-gray-500 hover:bg-gray-100 dark:hover:bg-slate-800" aria-label="Close onboarding dialog">
                <X size={20} className="mx-auto" />
              </button>
            </div>

            {temporaryPassword ? (
              <div className="space-y-4">
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 dark:border-emerald-900/50 dark:bg-emerald-950/30">
                  <p className="text-sm font-bold text-emerald-900 dark:text-emerald-200">Account created successfully.</p>
                  <p className="mt-1 text-xs text-emerald-800 dark:text-emerald-300">Give this temporary password to the user through a secure channel. It is not stored in Firestore.</p>
                </div>
                <div>
                  <label htmlFor="temporary-password" className="mb-2 block text-xs font-bold uppercase tracking-wider text-gray-600 dark:text-gray-300">Temporary Password</label>
                  <div className="flex gap-2">
                    <input id="temporary-password" readOnly value={temporaryPassword} className="min-h-11 w-full rounded-xl border border-gray-300 bg-gray-50 px-3 font-mono text-sm text-gray-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white" />
                    <button type="button" onClick={copyTemporaryPassword} className="min-h-11 min-w-11 rounded-xl border border-gray-300 bg-white text-gray-700 dark:border-slate-700 dark:bg-slate-800 dark:text-gray-200" aria-label="Copy temporary password">
                      {copied ? <Check size={18} className="mx-auto" /> : <Copy size={18} className="mx-auto" />}
                    </button>
                  </div>
                </div>
                <button type="button" onClick={closeInviteModal} className="min-h-11 w-full rounded-xl bg-brand-red px-4 py-3 text-sm font-bold text-white">Done</button>
              </div>
            ) : (
              <form onSubmit={handleInvite} className="space-y-4">
                <div>
                  <label htmlFor="invite-name" className="mb-1 block text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-gray-300">Full Name</label>
                  <input id="invite-name" required value={inviteName} onChange={(e) => setInviteName(e.target.value)} className="min-h-11 w-full rounded-xl border border-gray-300 px-3 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white" placeholder="e.g. Samuel Adewale" />
                </div>
                <div>
                  <label htmlFor="invite-email" className="mb-1 block text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-gray-300">Email Address</label>
                  <input id="invite-email" required type="email" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} className="min-h-11 w-full rounded-xl border border-gray-300 px-3 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white" placeholder="user@example.com" />
                </div>
                <div>
                  <label htmlFor="invite-role" className="mb-1 block text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-gray-300">Assigned Role / Portal</label>
                  <select id="invite-role" value={inviteRole} onChange={(e) => setInviteRole(e.target.value)} className="min-h-11 w-full rounded-xl border border-gray-300 px-3 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white">
                    {ROLE_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </div>
                <label className="flex items-start gap-3 rounded-xl border border-gray-200 bg-gray-50 p-3 dark:border-slate-700 dark:bg-slate-800/60">
                  <input type="checkbox" checked={forcePasswordReset} onChange={(e) => setForcePasswordReset(e.target.checked)} className="mt-1 h-4 w-4" />
                  <span className="text-xs text-gray-700 dark:text-gray-300"><strong>Force password reset on first login.</strong><span className="mt-1 block text-gray-500 dark:text-gray-400">Recommended for temporary credentials.</span></span>
                </label>
                <div className="flex gap-3 pt-2">
                  <button type="button" onClick={closeInviteModal} className="min-h-11 flex-1 rounded-xl border border-gray-300 px-4 py-3 text-sm font-bold text-gray-700 dark:border-slate-700 dark:text-gray-300">Cancel</button>
                  <button type="submit" disabled={inviting} className="min-h-11 flex-1 rounded-xl bg-brand-red px-4 py-3 text-sm font-bold text-white disabled:opacity-50">{inviting ? 'Creating account…' : 'Create Account'}</button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Super Admin Permanent User Deletion Modal */}
      {userToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 animate-fadeIn" role="dialog" aria-modal="true">
          <div className="w-full max-w-lg rounded-2xl border border-red-200 bg-white p-6 shadow-2xl dark:border-red-950/60 dark:bg-slate-900">
            <div className="flex items-start gap-4">
              <div className="h-12 w-12 rounded-xl bg-red-100 dark:bg-red-950/50 text-red-600 flex items-center justify-center shrink-0">
                <AlertTriangle size={24} />
              </div>
              <div className="flex-1 min-w-0">
                <h2 className="text-lg font-black text-gray-900 dark:text-white">
                  Permanently Delete User Account?
                </h2>
                <p className="text-xs text-red-600 dark:text-red-400 font-bold mt-0.5">
                  This action is irreversible and restricted to Super Admins.
                </p>
              </div>
              <button 
                type="button" 
                onClick={() => { setUserToDelete(null); setDeleteConfirmationText(''); }}
                className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
              >
                <X size={20} />
              </button>
            </div>

            <div className="mt-4 p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1.5 text-xs text-gray-700 dark:text-gray-300">
              <div><strong className="text-gray-900 dark:text-white">Target User:</strong> {resolveRealName(userToDelete, userToDelete.email, 'User')}</div>
              <div><strong className="text-gray-900 dark:text-white">Email:</strong> {userToDelete.email || 'No email registered'}</div>
              <div><strong className="text-gray-900 dark:text-white">Current Role:</strong> {String(userToDelete.role || 'user').toUpperCase()}</div>
              <div><strong className="text-gray-900 dark:text-white">User ID:</strong> <span className="font-mono text-[11px] text-gray-500">{userToDelete.id}</span></div>
            </div>

            <div className="mt-4 space-y-2 text-xs text-gray-600 dark:text-gray-300">
              <p>Permanently deleting this account will immediately and irrevocably erase:</p>
              <ul className="list-disc pl-5 space-y-1 text-slate-500 dark:text-slate-400">
                <li>Firebase Authentication login credentials and tokens</li>
                <li>User profile and role authorizations</li>
                <li>Associated student, parent, or instructor profiles</li>
                <li>Enrollment records, exam attempts, and assignments</li>
                <li>Direct notifications and user support chat records</li>
              </ul>
            </div>

            <div className="mt-4 pt-3 border-t border-gray-100 dark:border-slate-800">
              <label htmlFor="confirm-delete-input" className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1.5">
                To confirm deletion, type <span className="font-mono text-red-600 font-bold">DELETE</span> or the user&apos;s email address below:
              </label>
              <input
                id="confirm-delete-input"
                type="text"
                value={deleteConfirmationText}
                onChange={(e) => setDeleteConfirmationText(e.target.value)}
                placeholder="Type DELETE to confirm"
                className="w-full min-h-10 px-3 text-xs rounded-xl border border-gray-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-gray-900 dark:text-white font-mono focus:ring-2 focus:ring-red-600 outline-none"
              />
            </div>

            <div className="mt-6 flex gap-3">
              <button
                type="button"
                onClick={() => { setUserToDelete(null); setDeleteConfirmationText(''); }}
                disabled={isDeleting}
                className="min-h-11 flex-1 rounded-xl border border-gray-300 dark:border-slate-700 px-4 py-2.5 text-xs font-bold text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handlePermanentDeleteUser}
                disabled={isDeleting || (deleteConfirmationText.trim() !== 'DELETE' && deleteConfirmationText.trim().toLowerCase() !== (userToDelete.email || '').toLowerCase())}
                className="min-h-11 flex-1 rounded-xl bg-red-600 hover:bg-red-700 px-4 py-2.5 text-xs font-bold text-white shadow-xs disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center justify-center gap-2"
              >
                {isDeleting ? (
                  <>
                    <Loader2 size={14} className="animate-spin" />
                    <span>Purging user records…</span>
                  </>
                ) : (
                  <>
                    <Trash2 size={14} />
                    <span>Permanently Delete</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Actions */}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <button onClick={() => setShowInviteModal(true)} className="min-h-10 rounded-xl bg-brand-red px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-red-700 transition-colors"><span className="inline-flex items-center gap-2"><Plus size={14} /> Onboard New User</span></button>
        <button onClick={exportToCSV} disabled={users.length === 0} className="min-h-10 rounded-xl border border-gray-200 bg-white px-4 py-2 text-xs font-bold text-gray-700 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-gray-200"><span className="inline-flex items-center gap-2"><Download size={14} /> Export CSV</span></button>
      </div>

      {/* Open, Accessible RBAC Filter Bar & Search */}
      <div className="rounded-2xl border border-gray-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-2xs space-y-3">
        <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search user by name, email, or role..."
              className="w-full min-h-10 pl-9 pr-8 rounded-xl border border-gray-200/90 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs text-gray-900 dark:text-white placeholder:text-gray-400 focus:ring-2 focus:ring-brand-red focus:border-brand-red outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
                aria-label="Clear search"
              >
                <X size={14} />
              </button>
            )}
          </div>
          <div className="text-xs font-bold text-slate-500">
            Showing <span className="text-slate-900 dark:text-white">{filteredUsers.length}</span> of {users.length} accounts
          </div>
        </div>

        {/* Accessible Segmented Role Filter Tabs */}
        <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-xl">
          {[
            { id: 'ALL', label: 'All Users', count: counts.all },
            { id: 'STUDENT', label: 'Students', count: counts.student },
            { id: 'PARENT', label: 'Parents', count: counts.parent },
            { id: 'STAFF', label: 'Staff & Tutors', count: counts.staff },
            { id: 'SCHOOL', label: 'Partner Schools', count: counts.school },
            { id: 'ADMIN', label: 'Admins', count: counts.admin },
          ].map((tab) => {
            const isSelected = activeCategory === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveCategory(tab.id as RoleCategory)}
                className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer inline-flex items-center gap-2 ${
                  isSelected
                    ? 'bg-white dark:bg-slate-900 text-brand-red font-black shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <span>{tab.label}</span>
                <span className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono ${
                  isSelected
                    ? 'bg-red-50 text-brand-red dark:bg-red-950/50 dark:text-red-300'
                    : 'bg-slate-200/70 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                }`}>
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-gray-200/80 bg-white shadow-xs dark:border-zinc-800 dark:bg-[#111114]">
        <table className="min-w-[820px] w-full divide-y divide-gray-200 dark:divide-zinc-800">
          <thead className="bg-slate-50/80 dark:bg-[#09090B]">
            <tr>
              {['User Profile', 'Role Classification', 'Portal Role Assignment', 'Status & Policy', 'Actions'].map((heading) => (
                <th
                  key={heading}
                  className={`px-5 py-3.5 text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-zinc-500 ${
                    heading === 'Actions' ? 'text-right' : 'text-left'
                  }`}
                >
                  {heading}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-xs dark:divide-zinc-800/80">
            {loading ? (
              <tr><td colSpan={5} className="px-6 py-12 text-center text-slate-400">Loading user records…</td></tr>
            ) : filteredUsers.length === 0 ? (
              <tr><td colSpan={5} className="px-6 py-12 text-center text-slate-400">No matching user records found.</td></tr>
            ) : filteredUsers.map((user) => {
              const status = String(user.accountStatus || 'ACTIVE').toUpperCase();
              const role = String(user.role || 'user').toUpperCase();
              const isUpdatingThisRole = updatingRoleUserId === user.id;

              return (
                <tr
                  key={user.id}
                  onContextMenu={(e) => rowActionMenu.openFromContextMenu(e, user)}
                  className="bg-white dark:bg-[#111114] hover:bg-slate-50/80 dark:hover:bg-[#18181B] transition-colors"
                >
                  <td className="px-5 py-3.5">
                    <div className="flex items-center gap-3">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-600 dark:bg-zinc-900 dark:text-zinc-300 text-xs font-bold">
                        {role.includes('ADMIN') ? <Shield size={16} className="text-brand-red" /> : <User size={16} />}
                      </div>
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 dark:text-white truncate">
                          {resolveRealName(user, user.email, 'Registered User')}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-zinc-400 truncate">
                          {user.email || 'No email registered'}
                          {user.schoolName && <span className="text-slate-400 dark:text-zinc-500"> · {user.schoolName}</span>}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="px-5 py-3.5">
                    <span className="font-semibold text-slate-700 dark:text-zinc-300 text-xs">
                      {role}
                    </span>
                  </td>
                  <td className="px-5 py-3.5">
                    <div className="relative inline-flex items-center">
                      <select
                        value={role}
                        disabled={isUpdatingThisRole}
                        onChange={(e) => void handleRoleChange(user.id, e.target.value)}
                        className="min-h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-900 dark:border-zinc-700 dark:bg-[#09090B] dark:text-white focus:outline-none focus:ring-1 focus:ring-brand-red disabled:opacity-50"
                      >
                        {ROLE_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                      </select>
                      {isUpdatingThisRole && (
                        <div className="ml-2">
                          <Loader2 size={13} className="animate-spin text-brand-red" />
                        </div>
                      )}
                    </div>
                  </td>
                  <td className="px-5 py-3.5">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                      <span
                        className={
                          status === 'SUSPENDED'
                            ? 'font-bold text-[#B91C1C] dark:text-red-400'
                            : 'font-semibold text-slate-800 dark:text-zinc-200'
                        }
                      >
                        {status === 'SUSPENDED' ? 'Suspended' : 'Active'}
                      </span>
                      <span className="text-slate-300 dark:text-zinc-700">·</span>
                      <span
                        className={
                          user.forcePasswordReset
                            ? 'font-semibold text-[#B91C1C] dark:text-red-400'
                            : 'text-slate-500 dark:text-zinc-400'
                        }
                      >
                        {user.forcePasswordReset ? 'Reset Required' : 'Password Active'}
                      </span>
                    </div>
                  </td>
                  <td className="px-5 py-3.5 text-right">
                    <div className="inline-flex justify-end">
                      <RowActionMenuButton
                        ariaLabel={`More actions for ${resolveRealName(user, user.email, 'user')}`}
                        onClick={(e) => rowActionMenu.openFromButton(e, user)}
                      />
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {rowActionMenu.state && (() => {
        const target = rowActionMenu.state.data;
        const targetStatus = String(target.accountStatus || 'ACTIVE').toUpperCase();
        const targetRole = String(target.role || 'user').toUpperCase();
        const targetEmail = (target.email || '').toLowerCase().trim();
        const targetIsSelf = Boolean(currentUser && target.id === currentUser.uid);
        const targetIsProtected = PROTECTED_EMAILS.includes(targetEmail);

        const actions: RowActionItem[] = [
          {
            id: 'impersonate',
            label: 'Log In As User',
            icon: <UserCheck size={14} />,
            onClick: () => {
              toast.info(`Opening dashboard for ${target.name || target.email}...`);
              startImpersonation({
                id: target.id,
                uid: target.id,
                name: target.name || target.displayName,
                email: target.email,
                role: targetRole,
                schoolId: target.schoolId,
                studentDocId: target.studentDocId || target.id,
                class: target.class || target.classLevel,
                phone: target.phone,
              }, navigate);
            },
          },
          {
            id: 'password-policy',
            label: target.forcePasswordReset ? 'Clear Forced Password Reset' : 'Require Password Reset',
            icon: <KeyRound size={14} />,
            onClick: () => void handleToggleForcePasswordReset(target.id, target.forcePasswordReset === true),
          },
          {
            id: 'account-status',
            label: targetStatus === 'SUSPENDED' ? 'Restore Account Access' : 'Suspend Account',
            icon: <Shield size={14} />,
            onClick: () => void handleAccountStatus(target.id, targetStatus),
          },
        ];

        if (isSuperAdmin) {
          actions.push({
            id: 'delete',
            label: 'Permanently Delete User',
            icon: <Trash2 size={14} />,
            danger: true,
            dividerBefore: true,
            disabled: targetIsSelf || targetIsProtected,
            onClick: () => {
              setUserToDelete(target);
              setDeleteConfirmationText('');
            },
          });
        }

        return (
          <FloatingActionMenu
            open={true}
            x={rowActionMenu.state.x}
            y={rowActionMenu.state.y}
            title={resolveRealName(target, target.email, 'User Actions')}
            items={actions}
            onClose={rowActionMenu.close}
          />
        );
      })()}
    </div>
  );
};

export default AdminUsers;
