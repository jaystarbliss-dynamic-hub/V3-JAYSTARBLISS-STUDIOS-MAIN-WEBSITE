import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { 
  collection, query, where, orderBy, limit, 
  doc, getDoc, updateDoc, getDocs, Timestamp 
} from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { onAuthStateChanged, type User } from 'firebase/auth';
import type { AppNotification, NotificationFilter } from '../types/notifications';
import { useToast } from './ToastContext';
import {
  isNotificationRelevantForUser,
  normalizeNotificationRole,
} from '../lib/notificationAudience';

function sanitizeNotificationSenderName(raw?: unknown): string {
  const cleaned = String(raw ?? '')
    .replace(/jaystar\s*central/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return cleaned;
}

interface NotificationContextType {
  notifications: AppNotification[];
  unreadCount: number;
  loading: boolean;
  isDrawerOpen: boolean;
  selectedNotification: AppNotification | null;
  activeFilter: NotificationFilter;
  searchQuery: string;
  setActiveFilter: (filter: NotificationFilter) => void;
  setSearchQuery: (query: string) => void;
  openDrawer: (notificationOrId?: AppNotification | string) => void;
  closeDrawer: () => void;
  selectNotification: (notification: AppNotification | null) => void;
  markAsRead: (id: string, e?: React.MouseEvent) => Promise<void>;
  markAsUnread: (id: string, e?: React.MouseEvent) => Promise<void>;
  markAllAsRead: () => Promise<void>;
  isNotificationRead: (notification: AppNotification) => boolean;
  refreshNotifications: () => Promise<void>;
}

const NotificationContext = createContext<NotificationContextType | undefined>(undefined);

export const NotificationProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { toast } = useToast();
  const [currentUser, setCurrentUser] = useState<User | null>(auth.currentUser);
  const [userRole, setUserRole] = useState<string>('');
  const [schoolId, setSchoolId] = useState<string>('');
  const [studentDocId, setStudentDocId] = useState<string>('');
  
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [selectedNotification, setSelectedNotification] = useState<AppNotification | null>(null);
  const [activeFilter, setActiveFilter] = useState<NotificationFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Local storage read state keyed strictly by user UID
  const [localReadIds, setLocalReadIds] = useState<Set<string>>(new Set());

  // Watch Auth State and Session Role
  useEffect(() => {
    let authSequence = 0;
    const unsub = onAuthStateChanged(auth, async (user) => {
      const sequence = ++authSequence;
      setCurrentUser(user);
      setNotifications([]);
      setLoading(true);
      setSelectedNotification(null);
      if (user) {
        setUserRole('');
        setSchoolId('');
        setStudentDocId('');
        const cachedRole = String(sessionStorage.getItem('userRole') || '').trim().toLowerCase();
        const cachedSchoolId = String(sessionStorage.getItem('schoolId') || sessionStorage.getItem('schoolDocId') || '');
        const cachedStudentId = String(sessionStorage.getItem('studentDocId') || '');

        if (cachedRole) {
          setUserRole(['school_admin', 'schooladmin'].includes(cachedRole) ? 'school' : cachedRole);
          setSchoolId(cachedSchoolId);
          setStudentDocId(cachedStudentId);
        } else {
          try {
            const profile = await getDoc(doc(db, 'users', user.uid));
            if (sequence !== authSequence) return;
            const data = profile.exists() ? profile.data() : {};
            const profileRole = String(data.role || '').trim().toLowerCase();
            const normalizedRole = ['school_admin', 'schooladmin'].includes(profileRole) ? 'school' : profileRole;
            const resolvedSchoolId = String(data.schoolId || data.school_id || cachedSchoolId);
            const resolvedStudentId = String(data.studentDocId || data.studentId || cachedStudentId);
            setUserRole(normalizedRole);
            setSchoolId(resolvedSchoolId);
            setStudentDocId(resolvedStudentId);
          } catch {
            if (sequence !== authSequence) return;
            setUserRole(cachedRole);
            setSchoolId(cachedSchoolId);
            setStudentDocId(cachedStudentId);
          }
        }

        try {
          const stored = localStorage.getItem(`jaystar_notif_read_${user.uid}`);
          setLocalReadIds(stored ? new Set(JSON.parse(stored)) : new Set());
        } catch {
          setLocalReadIds(new Set());
        }
      } else {
        setUserRole('');
        setSchoolId('');
        setStudentDocId('');
        setNotifications([]);
        setLocalReadIds(new Set());
        setLoading(false);
      }
    });

    return () => unsub();
  }, []);

  // Save to user-scoped local storage
  const saveLocalReadState = useCallback((uid: string, newSet: Set<string>) => {
    setLocalReadIds(newSet);
    try {
      localStorage.setItem(`jaystar_notif_read_${uid}`, JSON.stringify(Array.from(newSet)));
    } catch (e) {
      console.warn('Could not save read notifications to localStorage:', e);
    }
  }, []);

  // Check if a notification is considered read
  const isNotificationRead = useCallback((notification: AppNotification): boolean => {
    if (!currentUser) return false;
    const uid = currentUser.uid;

    // 1. Direct match on local memory/storage
    if (localReadIds.has(notification.id)) return true;

    // 2. Firestore readBy array includes user's UID
    if (Array.isArray(notification.readBy) && notification.readBy.includes(uid)) {
      return true;
    }

    // 3. Direct targeted 1-to-1 notification with read === true
    if (notification.recipientId === uid && notification.read === true) {
      return true;
    }

    return false;
  }, [currentUser, localReadIds]);

  // Quota-friendly notification loader (uses 5-minute sessionStorage cache instead of 7 concurrent onSnapshot streams)
  useEffect(() => {
    if (!currentUser) {
      setNotifications([]);
      setLoading(false);
      return;
    }

    let cancelled = false;
    const uid = currentUser.uid;
    const email = currentUser.email?.toLowerCase() || '';
    const role = normalizeNotificationRole(userRole);
    const currentSchoolId = schoolId;
    const currentStudentDocId = studentDocId;
    const isAdmin = ['super_admin', 'superadmin', 'admin', 'content_admin', 'education_admin', 'services_admin', 'marketing_admin', 'support_admin'].includes(role);
    const isStaff = ['staff', 'tutor', 'instructor', 'faculty', 'teacher'].includes(role);

    const CACHE_KEY = `jaystar_notif_cache_v3_${uid}_${role || 'user'}`;
    const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

    try {
      const cachedRaw = sessionStorage.getItem(CACHE_KEY);
      if (cachedRaw) {
        const parsed = JSON.parse(cachedRaw);
        if (parsed && Array.isArray(parsed.items) && Date.now() - Number(parsed.ts || 0) < CACHE_TTL_MS) {
          setNotifications(
            parsed.items.map((item: AppNotification) => ({
              ...item,
              senderName: sanitizeNotificationSenderName(item.senderName),
            }))
          );
          setLoading(false);
          return;
        }
      }
    } catch {
      // Ignore cache read issues
    }

    setLoading(true);
    const notificationMap = new Map<string, AppNotification>();

    const updateFromDocs = (docs: any[]) => {
      docs.forEach(docSnap => {
        const data = docSnap.data();
        const notif: AppNotification = {
          id: docSnap.ref.parent.id === "jdiNotifications" ? "jdi:" + docSnap.id : docSnap.id,
          title: data.title || 'System Notification',
          message: data.message || '',
          type: data.type || 'broadcast',
          priority: data.priority || 'normal',
          recipientType: data.recipientType || (data.recipientId === 'all' ? 'all' : undefined),
          recipientId: data.recipientId || data.recipientUid || uid,
          schoolId: data.schoolId,
          schoolName: data.schoolName,
          targetRole: data.targetRole,
          targetName: data.targetName,
          targetEmail: data.targetEmail,
          targetUid: data.targetUid,
          link: data.link || data.actionUrl,
          linkText: data.linkText || data.actionText,
          read: data.isRead === true || data.read,
          readBy: Array.isArray(data.readBy) ? data.readBy : (data.isRead === true ? [uid] : []),
          timestamp:
            data.timestamp instanceof Timestamp
              ? data.timestamp.toMillis()
              : data.createdAt instanceof Timestamp
              ? data.createdAt.toMillis()
              : data.timestamp || data.createdAt || Date.now(),
          createdAt: data.createdAt,
          senderName: sanitizeNotificationSenderName(data.senderName),
          senderRole: data.senderRole || 'Administration'
        };

        const isRelevant = isNotificationRelevantForUser(notif, {
          uid,
          email,
          role,
          schoolId: currentSchoolId,
          studentDocId: currentStudentDocId,
        });

        if (isRelevant) {
          notificationMap.set(notif.id, notif);
        }
      });

      const sortedList = Array.from(notificationMap.values()).sort((a, b) => {
        const timeA = a.timestamp instanceof Timestamp ? a.timestamp.toMillis() : new Date(a.timestamp || 0).getTime() || 0;
        const timeB = b.timestamp instanceof Timestamp ? b.timestamp.toMillis() : new Date(b.timestamp || 0).getTime() || 0;
        return timeB - timeA;
      });

      if (!cancelled) {
        setNotifications(sortedList);
        setLoading(false);
        try {
          sessionStorage.setItem(CACHE_KEY, JSON.stringify({ ts: Date.now(), items: sortedList }));
        } catch {
          // Ignore storage quota
        }
      }
    };

    const loadOnce = async () => {
      try {
        if (isAdmin) {
          const [adminSnap, jdiSnap] = await Promise.allSettled([
            getDocs(query(collection(db, 'notifications'), orderBy('timestamp', 'desc'), limit(60))),
            getDocs(query(collection(db, 'jdiNotifications'), where('recipientUid', '==', uid), limit(40))),
          ]);
          const allDocs: any[] = [];
          if (adminSnap.status === 'fulfilled') allDocs.push(...adminSnap.value.docs);
          if (jdiSnap.status === 'fulfilled') allDocs.push(...jdiSnap.value.docs);
          updateFromDocs(allDocs);
        } else {
          const queryList = [
            query(collection(db, 'notifications'), where('recipientId', '==', uid), limit(25)),
            query(collection(db, 'notifications'), where('targetUid', '==', uid), limit(25)),
            query(collection(db, 'jdiNotifications'), where('recipientUid', '==', uid), limit(30)),
            query(collection(db, 'notifications'), where('recipientType', '==', 'all'), where('targetRole', '==', 'all'), limit(20)),
          ];
          if (isStaff) {
            queryList.push(query(collection(db, 'notifications'), where('recipientType', '==', 'all_staff'), limit(20)));
          } else if (role === 'student') {
            queryList.push(query(collection(db, 'notifications'), where('recipientType', '==', 'all_students'), limit(20)));
            if (currentStudentDocId && currentStudentDocId !== uid) {
              queryList.push(query(collection(db, 'notifications'), where('recipientId', '==', currentStudentDocId), limit(25)));
            }
          } else if (role === 'parent') {
            queryList.push(query(collection(db, 'notifications'), where('recipientType', '==', 'all_parents'), limit(20)));
          } else if (role === 'school') {
            queryList.push(query(collection(db, 'notifications'), where('recipientType', '==', 'all_schools'), limit(20)));
            if (currentSchoolId) {
              queryList.push(query(collection(db, 'notifications'), where('recipientId', '==', currentSchoolId), limit(25)));
              queryList.push(query(collection(db, 'notifications'), where('recipientId', '==', `school_${currentSchoolId}`), limit(25)));
              queryList.push(query(collection(db, 'notifications'), where('schoolId', '==', currentSchoolId), limit(25)));
            }
          }
          const snaps = await Promise.allSettled(queryList.map(q => getDocs(q)));
          const allDocs: any[] = [];
          snaps.forEach(res => {
            if (res.status === 'fulfilled') allDocs.push(...res.value.docs);
          });
          updateFromDocs(allDocs);
        }
      } catch {
        if (!cancelled) setLoading(false);
      }
    };

    void loadOnce();

    return () => {
      cancelled = true;
    };
  }, [currentUser, userRole, schoolId, studentDocId]);

  // Unread Count
  const unreadCount = useMemo(() => {
    return notifications.filter(n => !isNotificationRead(n)).length;
  }, [notifications, isNotificationRead]);

  // Mark a single notification as read
  const markAsRead = useCallback(async (id: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (!currentUser) return;
    const uid = currentUser.uid;

    // 1. Instant optimistic local update
    const nextSet = new Set(localReadIds);
    nextSet.add(id);
    saveLocalReadState(uid, nextSet);

    // Update in-memory state
    setNotifications(prev => prev.map(item => {
      if (item.id === id) {
        const readBy = Array.isArray(item.readBy) ? item.readBy : [];
        return {
          ...item,
          read: true,
          readBy: readBy.includes(uid) ? readBy : [...readBy, uid]
        };
      }
      return item;
    }));

    if (selectedNotification && selectedNotification.id === id) {
      setSelectedNotification(prev => prev ? { ...prev, read: true, readBy: [...(prev.readBy || []), uid] } : null);
    }

    // Admins may inspect the global feed, but only the actual JDI recipient
    // can persist read state. General notifications use UID-scoped local state
    // so one viewer cannot change the shared document for everyone.
    const selectedItem = notifications.find(item => item.id === id);
    if (!id.startsWith("jdi:") || selectedItem?.recipientId !== uid) return;

    try {
      await updateDoc(doc(db, "jdiNotifications", id.slice(4)), { isRead: true, readAt: Timestamp.now() });
    } catch (err: any) {
      console.warn('JDI notification read-state update note:', err.message);
    }
  }, [currentUser, localReadIds, saveLocalReadState, selectedNotification, notifications]);

  // Mark a single notification as unread
  const markAsUnread = useCallback(async (id: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (!currentUser) return;
    const uid = currentUser.uid;

    // 1. Instant optimistic local update
    const nextSet = new Set(localReadIds);
    nextSet.delete(id);
    saveLocalReadState(uid, nextSet);

    // Update in-memory state
    setNotifications(prev => prev.map(item => {
      if (item.id === id) {
        const readBy = (item.readBy || []).filter(u => u !== uid);
        return {
          ...item,
          read: false,
          readBy
        };
      }
      return item;
    }));

    if (selectedNotification && selectedNotification.id === id) {
      setSelectedNotification(prev => prev ? { ...prev, read: false, readBy: (prev.readBy || []).filter(u => u !== uid) } : null);
    }

    // General notification read state is local to this UID. Only the JDI
    // recipient may persist changes to its private notification document.
    const selectedItem = notifications.find(item => item.id === id);
    if (!id.startsWith('jdi:') || selectedItem?.recipientId !== uid) {
      toast.info('Marked as unread');
      return;
    }

    try {
      await updateDoc(doc(db, 'jdiNotifications', id.slice(4)), { isRead: false, readAt: null });
      toast.info('Marked as unread');
    } catch (err: any) {
      console.warn('JDI notification unread-state update note:', err.message);
    }
  }, [currentUser, localReadIds, saveLocalReadState, selectedNotification, toast, notifications]);

  // Mark all currently visible notifications as read
  const markAllAsRead = useCallback(async () => {
    if (!currentUser || notifications.length === 0) return;
    const uid = currentUser.uid;

    // 1. Instant optimistic update
    const nextSet = new Set(localReadIds);
    notifications.forEach(n => nextSet.add(n.id));
    saveLocalReadState(uid, nextSet);

    setNotifications(prev => prev.map(item => ({
      ...item,
      read: true,
      readBy: Array.isArray(item.readBy) && item.readBy.includes(uid) ? item.readBy : [...(item.readBy || []), uid]
    })));

    toast.success('All notifications marked as read.');

    // 2. Batch Firestore updates asynchronously
    try {
      await Promise.allSettled(
        notifications
          .filter(n => n.id.startsWith('jdi:') && n.recipientId === uid)
          .map(n => updateDoc(doc(db, 'jdiNotifications', n.id.slice(4)), { isRead: true, readAt: Timestamp.now() }))
      );
    } catch (err) {
      console.warn('Batch mark all read note:', err);
    }
  }, [currentUser, notifications, localReadIds, saveLocalReadState, toast]);

  const lastNotifRefreshRef = useRef<number>(0);

  const refreshNotifications = useCallback(async () => {
    if (!currentUser) return;
    lastNotifRefreshRef.current = Date.now();
    // Refresh only recipient-scoped records. Broad collection reads here would
    // bypass the audience filtering used by the live listeners.
    try {
      const uid = currentUser.uid;
      const email = currentUser.email?.toLowerCase() || '';
      const role = normalizeNotificationRole(userRole);
      const currentSchoolId = schoolId;
      const currentStudentDocId = studentDocId;
      const isAdmin = ['super_admin', 'superadmin', 'admin', 'content_admin', 'education_admin', 'services_admin', 'marketing_admin', 'support_admin'].includes(role);
      const isStaff = ['staff', 'tutor', 'instructor', 'faculty', 'teacher'].includes(role);
      const queries = isAdmin
        ? [
            getDocs(query(collection(db, 'notifications'), orderBy('timestamp', 'desc'), limit(100))),
            getDocs(query(collection(db, 'jdiNotifications'), orderBy('createdAt', 'desc'), limit(100))),
          ]
        : [
            getDocs(query(collection(db, 'notifications'), where('recipientId', '==', uid), limit(50))),
            getDocs(query(collection(db, 'jdiNotifications'), where('recipientUid', '==', uid), limit(50))),
            getDocs(query(collection(db, 'notifications'), where('targetUid', '==', uid), limit(50))),
            getDocs(query(collection(db, 'notifications'), where('recipientType', '==', 'all'), where('targetRole', '==', 'all'), limit(30))),
            ...(isStaff
              ? [getDocs(query(collection(db, 'notifications'), where('recipientType', '==', 'all_staff'), limit(30)))]
              : []),
            ...(role === 'student'
              ? [
                  getDocs(query(collection(db, 'notifications'), where('recipientType', '==', 'all_students'), limit(30))),
                  ...(currentStudentDocId && currentStudentDocId !== uid
                    ? [getDocs(query(collection(db, 'notifications'), where('recipientId', '==', currentStudentDocId), limit(50)))]
                    : []),
                ]
              : []),
            ...(role === 'parent'
              ? [getDocs(query(collection(db, 'notifications'), where('recipientType', '==', 'all_parents'), limit(30)))]
              : []),
            ...(role === 'school'
              ? [
                  getDocs(query(collection(db, 'notifications'), where('recipientType', '==', 'all_schools'), limit(30))),
                  ...(currentSchoolId
                    ? [
                        getDocs(query(collection(db, 'notifications'), where('recipientId', '==', currentSchoolId), limit(50))),
                        getDocs(query(collection(db, 'notifications'), where('recipientId', '==', `school_${currentSchoolId}`), limit(50))),
                        getDocs(query(collection(db, 'notifications'), where('schoolId', '==', currentSchoolId), limit(50))),
                      ]
                    : []),
                ]
              : []),
          ];

      const settled = await Promise.allSettled(queries);
      const toNotification = (d: any, isJdi = false): AppNotification => {
        const data = d.data();
        return {
          id: isJdi ? `jdi:${d.id}` : d.id,
          title: data.title || 'System Notification',
          message: data.message || '',
          type: data.type || 'system',
          priority: data.priority || 'normal',
          recipientType: data.recipientType || (data.recipientId === 'all' ? 'all' : undefined),
          recipientId: data.recipientId || data.recipientUid || uid,
          schoolId: data.schoolId,
          schoolName: data.schoolName,
          targetRole: data.targetRole,
          targetName: data.targetName,
          targetEmail: data.targetEmail,
          targetUid: data.targetUid,
          link: data.link || data.actionUrl,
          linkText: data.linkText || data.actionText,
          read: data.isRead === true || data.read === true,
          readBy: Array.isArray(data.readBy) ? data.readBy : [],
          timestamp:
            data.timestamp instanceof Timestamp
              ? data.timestamp.toMillis()
              : data.createdAt instanceof Timestamp
              ? data.createdAt.toMillis()
              : data.timestamp || data.createdAt || Date.now(),
          createdAt: data.createdAt,
          senderName: sanitizeNotificationSenderName(data.senderName),
          senderRole: data.senderRole || 'Administration'
        };
      };
      const anyFulfilled = settled.some((res) => res.status === 'fulfilled');
      const byId = new Map<string, AppNotification>();
      settled.forEach((res) => {
        if (res.status !== 'fulfilled' || !res.value) return;
        res.value.docs.forEach((d) => {
          const isJdi = d.ref.parent.id === 'jdiNotifications';
          const candidate = toNotification(d, isJdi);
          if (
            isNotificationRelevantForUser(candidate, {
              uid,
              email,
              role,
              schoolId: currentSchoolId,
              studentDocId: currentStudentDocId,
            })
          ) {
            byId.set(candidate.id, candidate);
          }
        });
      });

      if (anyFulfilled) {
        const sorted = Array.from(byId.values()).sort((a, b) => {
          const time = (value: any) =>
            value instanceof Timestamp
              ? value.toMillis()
              : value && typeof value === 'object' && typeof value.seconds === 'number'
              ? value.seconds * 1000
              : new Date(value || 0).getTime() || 0;
          return time(b.timestamp) - time(a.timestamp);
        });
        setNotifications(sorted);
        try {
          const CACHE_KEY = `jaystar_notif_cache_v3_${uid}_${role || 'user'}`;
          sessionStorage.setItem(CACHE_KEY, JSON.stringify({ ts: Date.now(), items: sorted }));
        } catch {
          // Ignore storage quota
        }
      }
    } catch (e) {
      console.warn('Refresh notifications note:', e);
    } finally {
      setLoading(false);
    }
  }, [currentUser, userRole, schoolId, studentDocId]);

  // Open Drawer and optionally pick a notification — refresh only when inbox data is older than 60s
  const openDrawer = useCallback((notificationOrId?: AppNotification | string) => {
    setIsDrawerOpen(true);
    if (notificationOrId && typeof notificationOrId === 'object') {
      setSelectedNotification(notificationOrId);
      void markAsRead(notificationOrId.id);
    } else if (typeof notificationOrId === 'string' && notificationOrId.trim()) {
      const found = notifications.find(n => n.id === notificationOrId);
      if (found) {
        setSelectedNotification(found);
        void markAsRead(found.id);
      }
    } else {
      // Explicitly opening the full inbox starts on the inbox list (especially important on mobile)
      setSelectedNotification(null);
    }
    if (Date.now() - lastNotifRefreshRef.current > 60_000) {
      void refreshNotifications();
    }
  }, [notifications, markAsRead, refreshNotifications]);

  const closeDrawer = useCallback(() => {
    setIsDrawerOpen(false);
  }, []);

  const selectNotification = useCallback((notification: AppNotification | null) => {
    setSelectedNotification(notification);
    if (notification) {
      markAsRead(notification.id);
    }
  }, [markAsRead]);

  const handleSetActiveFilter = useCallback((filter: NotificationFilter) => {
    setActiveFilter(filter);
  }, []);

  const handleSetSearchQuery = useCallback((query: string) => {
    setSearchQuery(query);
  }, []);

  const contextValue = useMemo(() => ({
    notifications,
    unreadCount,
    loading,
    isDrawerOpen,
    selectedNotification,
    activeFilter,
    searchQuery,
    setActiveFilter: handleSetActiveFilter,
    setSearchQuery: handleSetSearchQuery,
    openDrawer,
    closeDrawer,
    selectNotification,
    markAsRead,
    markAsUnread,
    markAllAsRead,
    isNotificationRead,
    refreshNotifications
  }), [
    notifications,
    unreadCount,
    loading,
    isDrawerOpen,
    selectedNotification,
    activeFilter,
    searchQuery,
    handleSetActiveFilter,
    handleSetSearchQuery,
    openDrawer,
    closeDrawer,
    selectNotification,
    markAsRead,
    markAsUnread,
    markAllAsRead,
    isNotificationRead,
    refreshNotifications
  ]);

  return (
    <NotificationContext.Provider value={contextValue}>
      {children}
    </NotificationContext.Provider>
  );
};

export const useNotifications = (): NotificationContextType => {
  const context = useContext(NotificationContext);
  if (!context) {
    throw new Error('useNotifications must be used within a NotificationProvider');
  }
  return context;
};
