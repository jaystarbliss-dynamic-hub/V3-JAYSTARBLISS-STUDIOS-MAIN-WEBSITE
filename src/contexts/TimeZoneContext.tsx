/* eslint-disable react-refresh/only-export-components */
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { addDoc, collection, deleteField, doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { useAuth } from './AuthContext';
import { getEffectiveAuth } from '../utils/impersonation';
import { invalidatePublicSettingsCache } from '../lib/publicSettingsClient';
import {
  ORG_DEFAULT_TIME_ZONE,
  detectBrowserTimeZone,
  getTimeZoneAbbreviation,
  isValidIanaTimeZone,
  resolveEffectiveTimeZone,
  type TimeZoneSource,
} from '../../api/_lib/timezone-core';

export interface TimeZoneContextValue {
  effectiveTimeZone: string;
  effectiveTimeZoneAbbr: string;
  source: TimeZoneSource;
  canUserOverride: boolean;
  policyNotice: string | null;
  browserTimeZone: string | null;
  orgDefaultTimeZone: string;
  userSavedTimeZone: string | null;
  adminAssignedTimeZone: string | null;
  adminEnforcedTimeZone: string | null;
  loading: boolean;
  saving: boolean;
  saveUserTimeZone: (timeZone: string) => Promise<{ ok: boolean; error?: string }>;
  clearUserTimeZone: () => Promise<{ ok: boolean; error?: string }>;
  saveOrgDefaultTimeZone: (timeZone: string) => Promise<{ ok: boolean; error?: string }>;
  refreshTimeZone: () => Promise<void>;
}

const LOCAL_TZ_CACHE_KEY = 'jdi_viewer_timezone_cache_v1';

function readCachedUserTimeZone(uid: string | null): string | null {
  if (!uid) return null;
  try {
    const raw = localStorage.getItem(`${LOCAL_TZ_CACHE_KEY}:${uid}`);
    return raw && isValidIanaTimeZone(raw) ? raw : null;
  } catch {
    return null;
  }
}

function writeCachedUserTimeZone(uid: string | null, tz: string | null): void {
  if (!uid) return;
  try {
    if (tz && isValidIanaTimeZone(tz)) {
      localStorage.setItem(`${LOCAL_TZ_CACHE_KEY}:${uid}`, tz);
    } else {
      localStorage.removeItem(`${LOCAL_TZ_CACHE_KEY}:${uid}`);
    }
  } catch {
    // Ignore storage quota errors
  }
}

const TimeZoneContext = createContext<TimeZoneContextValue | undefined>(undefined);

export const TimeZoneProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { firebaseUser } = useAuth();
  const browserTimeZone = useMemo(() => detectBrowserTimeZone(), []);
  const effectiveAuth = getEffectiveAuth();
  const targetUid = effectiveAuth.isMasquerading
    ? effectiveAuth.effectiveUid
    : firebaseUser?.uid || effectiveAuth.effectiveUid || null;

  const [orgDefaultTimeZone, setOrgDefaultTimeZone] = useState<string>(ORG_DEFAULT_TIME_ZONE);
  const [userSavedTimeZone, setUserSavedTimeZone] = useState<string | null>(() =>
    readCachedUserTimeZone(targetUid)
  );
  const [adminAssignedTimeZone, setAdminAssignedTimeZone] = useState<string | null>(null);
  const [adminEnforcedTimeZone, setAdminEnforcedTimeZone] = useState<string | null>(null);
  const [studentDocId, setStudentDocId] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);

  const loadTimeZoneState = useCallback(async () => {
    setLoading(true);
    try {
      // 1. Read public org default scheduling time zone (always readable by every role)
      let orgTz = ORG_DEFAULT_TIME_ZONE;
      try {
        const publicGlobalSnap = await getDoc(doc(db, 'publicSettings', 'global'));
        if (publicGlobalSnap.exists()) {
          const candidate = publicGlobalSnap.data()?.defaultSchedulingTimeZone;
          if (isValidIanaTimeZone(candidate)) {
            orgTz = String(candidate).trim();
          }
        }
      } catch {
        // Fallback to Africa/Lagos
      }
      setOrgDefaultTimeZone(orgTz);

      if (!targetUid) {
        setUserSavedTimeZone(null);
        setAdminAssignedTimeZone(null);
        setAdminEnforcedTimeZone(null);
        setStudentDocId(null);
        return;
      }

      // 2. Read authoritative user document
      let savedTz: string | null = readCachedUserTimeZone(targetUid);
      let assignedTz: string | null = null;
      let enforcedTz: string | null = null;
      let linkedStudentId: string | null = null;

      try {
        const userSnap = await getDoc(doc(db, 'users', targetUid));
        if (userSnap.exists()) {
          const data = userSnap.data() || {};
          savedTz = isValidIanaTimeZone(data.timeZone) ? String(data.timeZone).trim() : null;
          assignedTz = isValidIanaTimeZone(data.adminAssignedTimeZone)
            ? String(data.adminAssignedTimeZone).trim()
            : null;
          enforcedTz = isValidIanaTimeZone(data.adminEnforcedTimeZone)
            ? String(data.adminEnforcedTimeZone).trim()
            : null;
          linkedStudentId = String(data.studentDocId || data.individualStudentId || '').trim() || null;
        }
      } catch {
        // Keep cached value on transient network errors
      }

      // 3. Fallback to student doc for admin-assigned defaults if set on student profile
      if (!assignedTz || !enforcedTz || !savedTz) {
        const candidateStudentIds = Array.from(
          new Set([linkedStudentId, targetUid].filter((id): id is string => Boolean(id)))
        );
        for (const sid of candidateStudentIds) {
          try {
            const studSnap = await getDoc(doc(db, 'individualStudents', sid));
            if (studSnap.exists()) {
              const sData = studSnap.data() || {};
              if (!savedTz && isValidIanaTimeZone(sData.timeZone)) {
                savedTz = String(sData.timeZone).trim();
              }
              if (!assignedTz && isValidIanaTimeZone(sData.adminAssignedTimeZone)) {
                assignedTz = String(sData.adminAssignedTimeZone).trim();
              }
              if (!enforcedTz && isValidIanaTimeZone(sData.adminEnforcedTimeZone)) {
                enforcedTz = String(sData.adminEnforcedTimeZone).trim();
              }
              linkedStudentId = linkedStudentId || sid;
              break;
            }
          } catch {
            // Non-fatal
          }
        }
      }

      setUserSavedTimeZone(savedTz);
      setAdminAssignedTimeZone(assignedTz);
      setAdminEnforcedTimeZone(enforcedTz);
      setStudentDocId(linkedStudentId);
      writeCachedUserTimeZone(targetUid, savedTz);
    } finally {
      setLoading(false);
    }
  }, [targetUid]);

  useEffect(() => {
    void loadTimeZoneState();
  }, [loadTimeZoneState]);

  const resolved = useMemo(
    () =>
      resolveEffectiveTimeZone({
        adminEnforcedTimeZone,
        userTimeZone: userSavedTimeZone,
        adminAssignedTimeZone,
        browserTimeZone,
        orgDefaultTimeZone,
      }),
    [
      adminEnforcedTimeZone,
      userSavedTimeZone,
      adminAssignedTimeZone,
      browserTimeZone,
      orgDefaultTimeZone,
    ]
  );

  const effectiveTimeZoneAbbr = useMemo(
    () => getTimeZoneAbbreviation(new Date(), resolved.timeZone),
    [resolved.timeZone]
  );

  const saveUserTimeZone = useCallback(
    async (timeZone: string): Promise<{ ok: boolean; error?: string }> => {
      const normalized = String(timeZone || '').trim();
      if (!isValidIanaTimeZone(normalized)) {
        return {
          ok: false,
          error: 'Please select a valid IANA time zone (for example, Africa/Lagos or Europe/London).',
        };
      }
      if (!resolved.canUserOverride) {
        return {
          ok: false,
          error:
            resolved.policyNotice ||
            'Your time zone is managed by an administrator policy and cannot be overridden.',
        };
      }
      if (!targetUid) {
        return { ok: false, error: 'You must be signed in to save your time zone preference.' };
      }

      setSaving(true);
      try {
        await setDoc(
          doc(db, 'users', targetUid),
          {
            timeZone: normalized,
            timeZoneUpdatedAt: serverTimestamp(),
          },
          { merge: true }
        );

        if (studentDocId) {
          await setDoc(
            doc(db, 'individualStudents', studentDocId),
            {
              timeZone: normalized,
              timeZoneUpdatedAt: serverTimestamp(),
            },
            { merge: true }
          ).catch(() => {});
        }

        setUserSavedTimeZone(normalized);
        writeCachedUserTimeZone(targetUid, normalized);
        return { ok: true };
      } catch (err: any) {
        return {
          ok: false,
          error: err?.message || 'Unable to save your time zone preference right now.',
        };
      } finally {
        setSaving(false);
      }
    },
    [targetUid, studentDocId, resolved.canUserOverride, resolved.policyNotice]
  );

  const clearUserTimeZone = useCallback(async (): Promise<{ ok: boolean; error?: string }> => {
    if (!targetUid) {
      return { ok: false, error: 'You must be signed in to reset your time zone preference.' };
    }
    setSaving(true);
    try {
      await setDoc(
        doc(db, 'users', targetUid),
        {
          timeZone: deleteField(),
          timeZoneUpdatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      if (studentDocId) {
        await setDoc(
          doc(db, 'individualStudents', studentDocId),
          {
            timeZone: deleteField(),
            timeZoneUpdatedAt: serverTimestamp(),
          },
          { merge: true }
        ).catch(() => {});
      }
      setUserSavedTimeZone(null);
      writeCachedUserTimeZone(targetUid, null);
      return { ok: true };
    } catch (err: any) {
      return {
        ok: false,
        error: err?.message || 'Unable to reset your time zone preference right now.',
      };
    } finally {
      setSaving(false);
    }
  }, [targetUid, studentDocId]);

  const saveOrgDefaultTimeZone = useCallback(
    async (timeZone: string): Promise<{ ok: boolean; error?: string }> => {
      const normalized = String(timeZone || '').trim();
      if (!isValidIanaTimeZone(normalized)) {
        return {
          ok: false,
          error: 'Please select a valid IANA time zone for the organisation default.',
        };
      }
      setSaving(true);
      try {
        await Promise.all([
          setDoc(
            doc(db, 'settings', 'global'),
            {
              defaultSchedulingTimeZone: normalized,
              defaultSchedulingTimeZoneUpdatedAt: serverTimestamp(),
              defaultSchedulingTimeZoneUpdatedBy: firebaseUser?.uid || 'admin',
            },
            { merge: true }
          ),
          setDoc(
            doc(db, 'publicSettings', 'global'),
            {
              defaultSchedulingTimeZone: normalized,
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          ),
        ]);

        invalidatePublicSettingsCache();
        setOrgDefaultTimeZone(normalized);

        await addDoc(collection(db, 'adminAuditLogs'), {
          action: 'ORG_DEFAULT_TIMEZONE_UPDATED',
          actorUid: firebaseUser?.uid || 'admin',
          actorEmail: firebaseUser?.email || '',
          previousDefaultTimeZone: orgDefaultTimeZone,
          newDefaultTimeZone: normalized,
          timestamp: serverTimestamp(),
        }).catch(() => {});

        return { ok: true };
      } catch (err: any) {
        return {
          ok: false,
          error: err?.message || 'Unable to save organisation default time zone.',
        };
      } finally {
        setSaving(false);
      }
    },
    [firebaseUser?.uid, firebaseUser?.email, orgDefaultTimeZone]
  );

  const value = useMemo<TimeZoneContextValue>(
    () => ({
      effectiveTimeZone: resolved.timeZone,
      effectiveTimeZoneAbbr,
      source: resolved.source,
      canUserOverride: resolved.canUserOverride,
      policyNotice: resolved.policyNotice ?? null,
      browserTimeZone,
      orgDefaultTimeZone,
      userSavedTimeZone,
      adminAssignedTimeZone,
      adminEnforcedTimeZone,
      loading,
      saving,
      saveUserTimeZone,
      clearUserTimeZone,
      saveOrgDefaultTimeZone,
      refreshTimeZone: loadTimeZoneState,
    }),
    [
      resolved.timeZone,
      resolved.source,
      resolved.canUserOverride,
      resolved.policyNotice,
      effectiveTimeZoneAbbr,
      browserTimeZone,
      orgDefaultTimeZone,
      userSavedTimeZone,
      adminAssignedTimeZone,
      adminEnforcedTimeZone,
      loading,
      saving,
      saveUserTimeZone,
      clearUserTimeZone,
      saveOrgDefaultTimeZone,
      loadTimeZoneState,
    ]
  );

  return <TimeZoneContext.Provider value={value}>{children}</TimeZoneContext.Provider>;
};

export function useTimeZone(): TimeZoneContextValue {
  const ctx = useContext(TimeZoneContext);
  if (ctx) return ctx;
  const fallbackBrowser = detectBrowserTimeZone();
  const fallbackResolved = resolveEffectiveTimeZone({
    browserTimeZone: fallbackBrowser,
    orgDefaultTimeZone: ORG_DEFAULT_TIME_ZONE,
  });
  return {
    effectiveTimeZone: fallbackResolved.timeZone,
    effectiveTimeZoneAbbr: getTimeZoneAbbreviation(new Date(), fallbackResolved.timeZone),
    source: fallbackResolved.source,
    canUserOverride: true,
    policyNotice: null,
    browserTimeZone: fallbackBrowser,
    orgDefaultTimeZone: ORG_DEFAULT_TIME_ZONE,
    userSavedTimeZone: null,
    adminAssignedTimeZone: null,
    adminEnforcedTimeZone: null,
    loading: false,
    saving: false,
    saveUserTimeZone: async () => ({ ok: false, error: 'TimeZoneProvider not mounted.' }),
    clearUserTimeZone: async () => ({ ok: false, error: 'TimeZoneProvider not mounted.' }),
    saveOrgDefaultTimeZone: async () => ({ ok: false, error: 'TimeZoneProvider not mounted.' }),
    refreshTimeZone: async () => {},
  };
}
