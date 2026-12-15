import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  applyCookieConsentGating,
  COOKIE_CONSENT_STORAGE_KEY,
  COOKIE_PREFERENCES_OPEN_EVENT,
  type CookieCategory,
  type CookieConsentPreferences,
  DEFAULT_COOKIE_PREFERENCES,
  hasOptionalCookieConsent,
  readCookieConsent,
  recordLegalConsent,
  writeCookieConsent,
} from '../lib/legalConsent';

interface CookieConsentContextValue {
  preferences: CookieConsentPreferences;
  hasDecided: boolean;
  isModalOpen: boolean;
  openPreferences: () => void;
  closePreferences: () => void;
  acceptAll: () => void;
  rejectOptional: () => void;
  savePreferences: (next: { preferences?: boolean; analytics: boolean; marketing: boolean }) => void;
  hasConsent: (category: Exclude<CookieCategory, 'necessary'>) => boolean;
}

const CookieConsentContext = createContext<CookieConsentContextValue | undefined>(undefined);

export const CookieConsentProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [storedPrefs, setStoredPrefs] = useState<CookieConsentPreferences | null>(() =>
    readCookieConsent()
  );
  const [isModalOpen, setIsModalOpen] = useState(false);

  useEffect(() => {
    applyCookieConsentGating(storedPrefs);
  }, [storedPrefs]);

  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key === COOKIE_CONSENT_STORAGE_KEY) {
        setStoredPrefs(readCookieConsent());
      }
    };
    const handleOpenRequest = () => {
      setIsModalOpen(true);
    };
    window.addEventListener('storage', handleStorage);
    window.addEventListener(COOKIE_PREFERENCES_OPEN_EVENT, handleOpenRequest);
    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener(COOKIE_PREFERENCES_OPEN_EVENT, handleOpenRequest);
    };
  }, []);

  const persistChoice = useCallback(
    (next: { preferences?: boolean; analytics: boolean; marketing: boolean }) => {
      const saved = writeCookieConsent({
        preferences: Boolean(next.preferences),
        analytics: Boolean(next.analytics),
        marketing: Boolean(next.marketing),
      });
      setStoredPrefs(saved);
      applyCookieConsentGating(saved);
      setIsModalOpen(false);
      // Fire-and-forget audit record for optional consent state
      void recordLegalConsent({
        consentContext: 'cookie_preferences',
        acceptedDocuments: ['cookie_policy', 'privacy_policy'],
        optionalConsents: {
          preferencesCookies: saved.preferences,
          analyticsCookies: saved.analytics,
          marketingCookies: saved.marketing,
        },
      });
    },
    []
  );

  const acceptAll = useCallback(() => {
    persistChoice({ preferences: true, analytics: true, marketing: true });
  }, [persistChoice]);

  const rejectOptional = useCallback(() => {
    persistChoice({ preferences: false, analytics: false, marketing: false });
  }, [persistChoice]);

  const savePreferences = useCallback(
    (next: { preferences?: boolean; analytics: boolean; marketing: boolean }) => {
      persistChoice({
        preferences: Boolean(next.preferences),
        analytics: Boolean(next.analytics),
        marketing: Boolean(next.marketing),
      });
    },
    [persistChoice]
  );

  const openPreferences = useCallback(() => setIsModalOpen(true), []);
  const closePreferences = useCallback(() => setIsModalOpen(false), []);

  const hasConsent = useCallback(
    (category: Exclude<CookieCategory, 'necessary'>) =>
      hasOptionalCookieConsent(storedPrefs, category),
    [storedPrefs]
  );

  const value = useMemo<CookieConsentContextValue>(
    () => ({
      preferences: storedPrefs || DEFAULT_COOKIE_PREFERENCES,
      hasDecided: Boolean(storedPrefs?.decidedAt),
      isModalOpen,
      openPreferences,
      closePreferences,
      acceptAll,
      rejectOptional,
      savePreferences,
      hasConsent,
    }),
    [
      storedPrefs,
      isModalOpen,
      openPreferences,
      closePreferences,
      acceptAll,
      rejectOptional,
      savePreferences,
      hasConsent,
    ]
  );

  return <CookieConsentContext.Provider value={value}>{children}</CookieConsentContext.Provider>;
};

export function useCookieConsent(): CookieConsentContextValue {
  const ctx = useContext(CookieConsentContext);
  if (!ctx) {
    throw new Error('useCookieConsent must be used within CookieConsentProvider');
  }
  return ctx;
}
