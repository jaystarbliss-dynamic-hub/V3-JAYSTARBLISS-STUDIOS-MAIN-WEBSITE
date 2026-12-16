import type { AppNotification } from '../types/notifications';

/**
 * Notification types that represent internal administrative / operational events
 * (registrations, tutor applications, client inquiries, school onboarding, ecosystem
 * identity-link approvals) and must NEVER be exposed to non-admin roles as broadcasts.
 */
export const ADMIN_ONLY_NOTIFICATION_TYPES = new Set<string>([
  'registration',
  'tutor_application',
  'client_inquiry',
  'support_ticket',
  'new_school_partnership',
  'school_onboarded',
  'student_request',
  'enrollment_request',
  'programme_application',
  'build_buds_identity_link',
  'build_buds_identity_link_request',
  'ecosystem_sync_alert',
  'ecosystem_admin_alert',
  'exam_deadline_summary',
]);

export interface NotificationViewerContext {
  uid: string;
  email?: string;
  role: string;
  schoolId?: string;
  studentDocId?: string;
}

const ADMIN_ROLES = new Set([
  'super_admin',
  'superadmin',
  'admin',
  'content_admin',
  'education_admin',
  'services_admin',
  'marketing_admin',
  'support_admin',
]);

const SUPER_ADMIN_ROLES = new Set(['super_admin', 'superadmin']);
const STAFF_ROLES = new Set(['staff', 'tutor', 'instructor', 'faculty', 'teacher']);

export function normalizeNotificationRole(raw?: string | null): string {
  const r = String(raw || '').trim().toLowerCase();
  if (r === 'school_admin' || r === 'schooladmin' || r === 'institution') return 'school';
  return r;
}

export function isAdminNotificationAudience(notif: Partial<AppNotification>): boolean {
  const recipientId = String(notif.recipientId || '').trim().toLowerCase();
  const recipientType = String(notif.recipientType || '').trim().toLowerCase();
  const targetRole = String(notif.targetRole || '').trim().toLowerCase();
  if (recipientId === 'all_admins' || recipientType === 'all_admins') return true;
  if (targetRole === 'admin' || targetRole === 'super_admin' || targetRole === 'superadmin') return true;
  return false;
}

export function isSuperAdminOnlyNotification(notif: Partial<AppNotification>): boolean {
  const targetRole = String(notif.targetRole || '').trim().toLowerCase();
  const recipientId = String(notif.recipientId || '').trim().toLowerCase();
  const recipientType = String(notif.recipientType || '').trim().toLowerCase();
  return (
    targetRole === 'super_admin' ||
    targetRole === 'superadmin' ||
    recipientId === 'super_admins' ||
    recipientType === 'super_admins'
  );
}

export function isAdminOnlyNotificationType(type?: string | null): boolean {
  const normalized = String(type || '').trim().toLowerCase();
  return normalized ? ADMIN_ONLY_NOTIFICATION_TYPES.has(normalized) : false;
}

export function resolveBroadcastAudienceLabel(notif: Partial<AppNotification>): string {
  if (isSuperAdminOnlyNotification(notif)) return 'Super Admin Only';
  if (isAdminNotificationAudience(notif) || isAdminOnlyNotificationType(notif.type)) {
    return 'Admin Only';
  }
  const recipientId = String(notif.recipientId || '').trim().toLowerCase();
  const recipientType = String(notif.recipientType || '').trim().toLowerCase();
  const targetRole = String(notif.targetRole || '').trim().toLowerCase();

  if (recipientId === 'all_staff' || recipientType === 'all_staff' || targetRole === 'staff' || targetRole === 'tutor') {
    return 'Staff & Tutors';
  }
  if (recipientId === 'all_students' || recipientType === 'all_students' || targetRole === 'student') {
    return 'Students';
  }
  if (recipientId === 'all_parents' || recipientType === 'all_parents' || targetRole === 'parent') {
    return 'Parents';
  }
  if (recipientId === 'all_schools' || recipientType === 'all_schools' || targetRole === 'school') {
    return 'Partner Schools';
  }
  if ((recipientId === 'all' || recipientType === 'all') && targetRole === 'all') {
    return 'All Portal Users';
  }
  return 'Direct Recipient';
}

/**
 * Strictly determines whether a notification document belongs in the given viewer's inbox.
 * Enforces zero-leakage between platform admins, tutors/staff, schools, parents, and students.
 */
export function isNotificationRelevantForUser(
  notif: AppNotification,
  viewer: NotificationViewerContext
): boolean {
  const uid = String(viewer.uid || '').trim();
  if (!uid) return false;

  const email = String(viewer.email || '').trim().toLowerCase();
  const role = normalizeNotificationRole(viewer.role);
  const isAdmin = ADMIN_ROLES.has(role);
  const isSuperAdmin = SUPER_ADMIN_ROLES.has(role);
  const isStaff = STAFF_ROLES.has(role);
  const currentSchoolId = String(viewer.schoolId || '').trim();
  const currentStudentDocId = String(viewer.studentDocId || '').trim();

  const recipientId = String(notif.recipientId || '').trim();
  const recipientIdLower = recipientId.toLowerCase();
  const recipientType = String(notif.recipientType || '').trim().toLowerCase();
  const targetRole = String(notif.targetRole || '').trim().toLowerCase();
  const notifType = String(notif.type || '').trim().toLowerCase();
  const targetUid = String(notif.targetUid || '').trim();
  const targetEmail = String(notif.targetEmail || '').trim().toLowerCase();

  // 1. JDI private notifications are strictly UID-bound
  if (notif.id.startsWith('jdi:')) {
    return recipientId === uid || targetUid === uid;
  }

  // 2. Super-admin-only notifications never appear to non-super-admins
  if (isSuperAdminOnlyNotification(notif)) {
    return isSuperAdmin;
  }

  // 3. Admin-targeted alerts (new tutor applications, school onboarding, inquiries, etc.)
  // must NEVER appear in non-admin (tutor/student/parent/school) inboxes.
  if (isAdminNotificationAudience(notif)) {
    return isAdmin;
  }

  // 4. Direct 1-to-1 targeted notifications
  if (recipientId === uid || targetUid === uid) {
    return true;
  }
  if (targetEmail && email && targetEmail === email) {
    return true;
  }

  // 5. Block legacy/malformed admin-only operational events from leaking as broadcasts
  // (e.g., older Firestore docs created with recipientId: 'all' and missing/broad targetRole)
  if (!isAdmin && ADMIN_ONLY_NOTIFICATION_TYPES.has(notifType)) {
    // Only allow school-scoped copies explicitly sent to a partner school admin
    if (
      role === 'school' &&
      currentSchoolId &&
      targetRole === 'school' &&
      (recipientId === `school_${currentSchoolId}` ||
        recipientId === currentSchoolId ||
        (recipientType === 'school_admin' && notif.schoolId === currentSchoolId))
    ) {
      return true;
    }
    return false;
  }

  // 6. Universal / role-filtered broadcasts (`recipientId === 'all'` or `recipientType === 'all'`)
  // Missing/empty targetRole is NOT a universal broadcast — require explicit targetRole!
  if (recipientIdLower === 'all' || recipientType === 'all') {
    if (!targetRole) {
      return isAdmin;
    }
    if (targetRole === 'all') {
      return true;
    }
    if (targetRole === 'staff' || targetRole === 'tutor' || targetRole === 'instructor') {
      return isStaff || isAdmin;
    }
    if (targetRole === 'student') {
      return role === 'student' || isAdmin;
    }
    if (targetRole === 'parent') {
      return role === 'parent' || isAdmin;
    }
    if (targetRole === 'school') {
      return role === 'school' || isAdmin;
    }
    return targetRole === role;
  }

  // 7. Role-bucket broadcasts
  if (recipientIdLower === 'all_staff' || recipientType === 'all_staff') {
    return isStaff || isAdmin;
  }
  if (recipientIdLower === 'all_students' || recipientType === 'all_students') {
    return role === 'student' || isAdmin;
  }
  if (recipientIdLower === 'all_parents' || recipientType === 'all_parents') {
    return role === 'parent' || isAdmin;
  }
  if (recipientIdLower === 'all_schools' || recipientType === 'all_schools') {
    return role === 'school' || isAdmin;
  }

  // 8. Role-specific entity matches (never leak school-wide notices to tutors)
  if (role === 'student') {
    if (currentStudentDocId && recipientId === currentStudentDocId) return true;
    if (
      currentSchoolId &&
      (recipientId === `school_students_${currentSchoolId}` ||
        (notif.schoolId === currentSchoolId && recipientType === 'school_students'))
    ) {
      return true;
    }
  } else if (role === 'school' && currentSchoolId) {
    if (
      recipientId === currentSchoolId ||
      recipientId === `school_${currentSchoolId}` ||
      (notif.schoolId === currentSchoolId &&
        ['school', 'school_admin'].includes(recipientType || targetRole))
    ) {
      return true;
    }
  }

  // Platform admins can see general operational notifications inside the admin feed
  if (isAdmin) {
    return false;
  }

  return false;
}
