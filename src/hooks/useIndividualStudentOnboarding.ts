import { useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { getEffectiveAuth } from '../utils/impersonation';
import {
  type IndividualStudentOnboardingState,
  resolveIndividualOnboardingState,
} from '../lib/individualOnboarding';

export interface StudentOnboardingNotification {
  id: string;
  title: string;
  message: string;
  type?: string;
  read?: boolean;
  actionPath?: string;
  createdAt?: any;
}

export interface UseIndividualStudentOnboardingResult {
  loading: boolean;
  state: IndividualStudentOnboardingState;
  agreements: Array<Record<string, any>>;
  enrollments: Array<Record<string, any>>;
  notifications: StudentOnboardingNotification[];
  userDoc: Record<string, any> | null;
}

export function useIndividualStudentOnboarding(
  enabled = true
): UseIndividualStudentOnboardingResult {
  const [authReady, setAuthReady] = useState<boolean>(() => Boolean(auth.currentUser));
  const [uid, setUid] = useState<string>(() => {
    const eff = getEffectiveAuth();
    return eff.effectiveUid || auth.currentUser?.uid || '';
  });
  const [emailVerified, setEmailVerified] = useState<boolean>(
    () => Boolean(auth.currentUser?.emailVerified)
  );

  const [userLoaded, setUserLoaded] = useState<boolean>(false);
  const [userDoc, setUserDoc] = useState<Record<string, any> | null>(null);
  const [studentDoc, setStudentDoc] = useState<Record<string, any> | null>(null);
  const [requestDoc, setRequestDoc] = useState<Record<string, any> | null>(null);
  const [agreements, setAgreements] = useState<Array<Record<string, any>>>([]);
  const [enrollments, setEnrollments] = useState<Array<Record<string, any>>>([]);
  const [notifications, setNotifications] = useState<StudentOnboardingNotification[]>([]);

  useEffect(() => {
    if (!enabled) {
      setAuthReady(true);
      setUserLoaded(true);
      return;
    }
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      const eff = getEffectiveAuth();
      const resolvedUid = eff.isMasquerading ? eff.effectiveUid : fbUser?.uid || '';
      setUid(resolvedUid);
      setEmailVerified(Boolean(fbUser?.emailVerified));
      setAuthReady(true);
      if (!resolvedUid) {
        setUserDoc(null);
        setStudentDoc(null);
        setRequestDoc(null);
        setAgreements([]);
        setEnrollments([]);
        setNotifications([]);
        setUserLoaded(true);
      }
    });
    return () => unsub();
  }, [enabled]);

  // Subscribe to users/{uid}
  useEffect(() => {
    if (!enabled || !uid) return;
    setUserLoaded(false);
    const unsub = onSnapshot(
      doc(db, 'users', uid),
      (snap) => {
        setUserDoc(snap.exists() ? ({ id: snap.id, ...snap.data() } as Record<string, any>) : null);
        setUserLoaded(true);
      },
      () => {
        setUserLoaded(true);
      }
    );
    return () => unsub();
  }, [enabled, uid]);

  const studentDocId = String(userDoc?.studentDocId || uid || '').trim();
  const studentRequestId = String(userDoc?.studentRequestId || studentDoc?.studentRequestId || '').trim();

  // Subscribe to individualStudents/{studentDocId}
  useEffect(() => {
    if (!enabled || !studentDocId) return;
    const unsub = onSnapshot(
      doc(db, 'individualStudents', studentDocId),
      (snap) => {
        setStudentDoc(snap.exists() ? ({ id: snap.id, ...snap.data() } as Record<string, any>) : null);
      },
      () => undefined
    );
    return () => unsub();
  }, [enabled, studentDocId]);

  // Subscribe to student_requests/{studentRequestId}
  useEffect(() => {
    if (!enabled || !studentRequestId) {
      setRequestDoc(null);
      return;
    }
    const unsub = onSnapshot(
      doc(db, 'student_requests', studentRequestId),
      (snap) => {
        setRequestDoc(snap.exists() ? ({ id: snap.id, ...snap.data() } as Record<string, any>) : null);
      },
      () => undefined
    );
    return () => unsub();
  }, [enabled, studentRequestId]);

  // Subscribe to student's agreements (strictly isolated to recipientId == uid)
  useEffect(() => {
    if (!enabled || !uid) return;
    const q = query(collection(db, 'agreements'), where('recipientId', '==', uid), limit(50));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const docs = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Record<string, any>) }))
          .filter((a: Record<string, any>) => {
            const st = String(a.status || '').toUpperCase();
            return st !== 'DRAFT' && st !== 'ARCHIVED';
          });
        setAgreements(docs);
      },
      () => undefined
    );
    return () => unsub();
  }, [enabled, uid]);

  // Subscribe to student's programme_enrollments
  useEffect(() => {
    if (!enabled || !uid) return;
    const q = query(collection(db, 'programme_enrollments'), where('studentUid', '==', uid), limit(30));
    const unsub = onSnapshot(
      q,
      (snap) => {
        setEnrollments(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, any>) })));
      },
      () => undefined
    );
    return () => unsub();
  }, [enabled, uid]);

  // Subscribe to student's notifications
  useEffect(() => {
    if (!enabled || !uid) return;
    const q = query(collection(db, 'notifications'), where('recipientId', '==', uid), limit(25));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const items: StudentOnboardingNotification[] = snap.docs
          .map((d) => {
            const data = d.data() as Record<string, any>;
            return {
              id: d.id,
              title: String(data.title || 'Update'),
              message: String(data.message || ''),
              type: data.type ? String(data.type) : undefined,
              read: Boolean(data.read),
              actionPath: data.actionPath ? String(data.actionPath) : undefined,
              createdAt: data.createdAt,
            };
          })
          .sort((a, b) => {
            const ta = a.createdAt?.toMillis?.() || (a.createdAt ? new Date(a.createdAt).getTime() : 0);
            const tb = b.createdAt?.toMillis?.() || (b.createdAt ? new Date(b.createdAt).getTime() : 0);
            return tb - ta;
          });
        setNotifications(items);
      },
      () => undefined
    );
    return () => unsub();
  }, [enabled, uid]);

  const state = useMemo(
    () =>
      resolveIndividualOnboardingState({
        uid,
        userDoc,
        studentDoc,
        requestDoc,
        agreements,
        enrollments,
        emailVerified,
      }),
    [uid, userDoc, studentDoc, requestDoc, agreements, enrollments, emailVerified]
  );

  const loading = enabled && (!authReady || (Boolean(uid) && !userLoaded));

  return {
    loading,
    state,
    agreements,
    enrollments,
    notifications,
    userDoc,
  };
}
