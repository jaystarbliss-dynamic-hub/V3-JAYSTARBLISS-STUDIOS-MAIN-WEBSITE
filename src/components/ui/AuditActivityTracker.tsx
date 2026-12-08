import { useEffect, useRef } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { auth, db } from '../../lib/firebase';

const AUDIT_SESSION_PREFIX = 'jaystar_audit_session_';
const ACTION_COOLDOWN_MS = 2500;

const record = async (payload: Record<string, unknown>) => {
  try {
    if (!auth.currentUser) return;
    const uid = auth.currentUser.uid;
    const email = auth.currentUser.email || '';
    const role =
      (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('userRole')) ||
      (typeof localStorage !== 'undefined' && localStorage.getItem('jaystar_cached_user_role')) ||
      'user';
    await addDoc(collection(db, 'activityLogs'), {
      ...payload,
      actorId: uid,
      userId: uid,
      userEmail: email,
      userType: role,
      role,
      createdAt: serverTimestamp(),
      timestamp: new Date().toISOString(),
    }).catch(() => {});
  } catch {
    // Silent catch for audit telemetry
  }
};

const safeTargetText = (target: Element | null) => {
  if (!target) return '';
  const element = target.closest(
    '[data-audit],button,a,[role="button"],input[type="submit"],input[type="button"]'
  ) as HTMLElement | null;
  return String(
    element?.getAttribute('aria-label') ||
      element?.getAttribute('title') ||
      element?.textContent ||
      ''
  )
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
};

/**
 * Low-write security & business audit tracker.
 *
 * Writes to `activityLogs` ONLY for high-value events:
 *   1. Authenticated login session start (deduplicated once per browser session per UID)
 *   2. Explicit `data-audit="..."` security/business action controls
 *   3. Meaningful form submissions (with short deduplication cooldown)
 *
 * Ordinary UI button clicks and route transitions do NOT write to Firestore.
 */
const AuditActivityTracker = () => {
  const activeUidRef = useRef<string>('');
  const recentActionMapRef = useRef<Map<string, number>>(new Map());

  const shouldRecordAction = (actionKey: string): boolean => {
    const now = Date.now();
    const lastAt = recentActionMapRef.current.get(actionKey) || 0;
    if (now - lastAt < ACTION_COOLDOWN_MS) return false;
    recentActionMapRef.current.set(actionKey, now);
    // Keep map compact
    if (recentActionMapRef.current.size > 40) {
      const oldestKey = recentActionMapRef.current.keys().next().value;
      if (oldestKey) recentActionMapRef.current.delete(oldestKey);
    }
    return true;
  };

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (!user) {
        activeUidRef.current = '';
        return;
      }
      if (activeUidRef.current === user.uid) return;
      activeUidRef.current = user.uid;

      const sessionKey = `${AUDIT_SESSION_PREFIX}${user.uid}`;
      try {
        if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem(sessionKey) === '1') {
          return;
        }
        if (typeof sessionStorage !== 'undefined') {
          sessionStorage.setItem(sessionKey, '1');
        }
      } catch {
        // Ignore storage errors
      }

      try {
        await record({
          type: 'login_session',
          action: 'LOGIN_SESSION_ACTIVE',
          message: 'Authenticated portal session active.',
          route: window.location.pathname,
          details: { sessionStartedAt: new Date().toISOString() },
        });
      } catch (error) {
        console.debug('Audit session bootstrap failed:', error);
      }
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    const handleClick = (event: MouseEvent) => {
      if (!activeUidRef.current) return;
      const target = event.target as Element | null;
      // Only log explicitly opted-in business/security audit actions (`data-audit`)
      const auditedElement = target?.closest('[data-audit]') as HTMLElement | null;
      if (!auditedElement) return;
      const auditAction = auditedElement.dataset.audit?.trim();
      if (!auditAction) return;
      const label = safeTargetText(auditedElement);
      const dedupeKey = `click:${auditAction}:${window.location.pathname}`;
      if (!shouldRecordAction(dedupeKey)) return;

      void record({
        type: 'ui_action',
        action: auditAction,
        message: label || auditAction,
        route: window.location.pathname,
        details: {
          target: auditedElement.tagName.toLowerCase(),
          label,
          href:
            auditedElement instanceof HTMLAnchorElement
              ? auditedElement.getAttribute('href') || ''
              : '',
          id: auditedElement.id || '',
        },
      });
    };

    const handleSubmit = (event: SubmitEvent) => {
      if (!activeUidRef.current) return;
      const form = event.target as HTMLFormElement | null;
      if (!form) return;
      // Skip purely client-side search/filter forms
      const roleAttr = (form.getAttribute('role') || '').toLowerCase();
      if (roleAttr === 'search' || form.dataset.noAudit === 'true') return;

      const formName =
        form.getAttribute('name') ||
        form.id ||
        form.getAttribute('aria-label') ||
        'portal_form';
      const dedupeKey = `submit:${formName}:${window.location.pathname}`;
      if (!shouldRecordAction(dedupeKey)) return;

      void record({
        type: 'form_submit',
        action: 'FORM_SUBMITTED',
        message: `Submitted ${formName}`,
        route: window.location.pathname,
        details: { form: formName },
      });
    };

    document.addEventListener('click', handleClick, true);
    document.addEventListener('submit', handleSubmit, true);
    return () => {
      document.removeEventListener('click', handleClick, true);
      document.removeEventListener('submit', handleSubmit, true);
    };
  }, []);

  return null;
};

export default AuditActivityTracker;
