import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_ATMOSPHERE_CONFIG,
  resolveEffectiveAtmosphere,
  type AtmosphereConfig,
  type AtmosphereDeviceTier,
  type ResolvedAtmosphereState,
} from '../../api/_lib/atmosphere';
import {
  getUserAtmosphereReducedMotion,
  readCachedAtmosphereConfig,
  setUserAtmosphereReducedMotion,
  subscribeAtmosphereConfig,
} from '../services/atmosphereService';

interface AtmosphereContextValue {
  /** Authoritative persisted global configuration from Firestore */
  liveConfig: AtmosphereConfig;
  /** Temporary admin preview config (never affects other visitors until activated) */
  previewConfig: AtmosphereConfig | null;
  /** Config currently rendered (preview if active, otherwise liveConfig) */
  activeConfig: AtmosphereConfig;
  /** Resolved effective season + event taking schedules & manual overrides into account */
  resolved: ResolvedAtmosphereState;
  isPreviewActive: boolean;
  osReducedMotion: boolean;
  userReducedMotion: boolean;
  effectiveReducedMotion: boolean;
  deviceTier: AtmosphereDeviceTier;
  setPreviewConfig: (config: AtmosphereConfig | null) => void;
  setLiveConfigLocal: (config: AtmosphereConfig) => void;
  toggleUserReducedMotion: () => void;
}

const AtmosphereContext = createContext<AtmosphereContextValue | null>(null);

function detectDeviceTier(): AtmosphereDeviceTier {
  if (typeof window === 'undefined') return 'medium';
  const cores = typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 4;
  const mem = typeof navigator !== 'undefined' && 'deviceMemory' in navigator ? Number((navigator as { deviceMemory?: number }).deviceMemory || 4) : 4;
  const isSmallScreen = window.innerWidth < 640;

  if (cores <= 2 || mem <= 2 || (isSmallScreen && cores <= 4)) return 'low';
  if (cores <= 4 || mem <= 4 || isSmallScreen) return 'medium';
  return 'high';
}

export const AtmosphereProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [liveConfig, setLiveConfig] = useState<AtmosphereConfig>(() => readCachedAtmosphereConfig());
  const [previewConfig, setPreviewConfig] = useState<AtmosphereConfig | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [userReducedMotion, setUserReducedMotion] = useState<boolean>(() =>
    getUserAtmosphereReducedMotion()
  );
  const [osReducedMotion, setOsReducedMotion] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });
  const [deviceTier, setDeviceTier] = useState<AtmosphereDeviceTier>(() => detectDeviceTier());

  // Subscribe to live Firestore configuration updates
  useEffect(() => {
    const unsubscribe = subscribeAtmosphereConfig((cfg) => {
      setLiveConfig(cfg);
    });
    return () => unsubscribe();
  }, []);

  // Re-evaluate schedules once per minute so scheduled seasons/events activate & expire automatically
  useEffect(() => {
    const activeCfg = previewConfig || liveConfig;
    if (!activeCfg.scheduleEnabled || activeCfg.schedules.length === 0) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 60000);
    return () => window.clearInterval(timer);
  }, [liveConfig, previewConfig]);

  // Listen to OS prefers-reduced-motion changes
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => setOsReducedMotion(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Re-evaluate device tier gently on resize (e.g. responsive breakpoint changes)
  useEffect(() => {
    const onResize = () => setDeviceTier(detectDeviceTier());
    window.addEventListener('resize', onResize, { passive: true });
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const toggleUserReducedMotion = useCallback(() => {
    setUserReducedMotion((prev) => {
      const next = !prev;
      setUserAtmosphereReducedMotion(next);
      return next;
    });
  }, []);

  const activeConfig = previewConfig || liveConfig;
  const resolved = useMemo(
    () => resolveEffectiveAtmosphere(activeConfig, nowMs),
    [activeConfig, nowMs]
  );

  const effectiveReducedMotion =
    osReducedMotion || userReducedMotion || activeConfig.reducedMotionDefault;

  const value = useMemo<AtmosphereContextValue>(
    () => ({
      liveConfig,
      previewConfig,
      activeConfig,
      resolved,
      isPreviewActive: previewConfig !== null,
      osReducedMotion,
      userReducedMotion,
      effectiveReducedMotion,
      deviceTier,
      setPreviewConfig,
      setLiveConfigLocal: setLiveConfig,
      toggleUserReducedMotion,
    }),
    [
      liveConfig,
      previewConfig,
      activeConfig,
      resolved,
      osReducedMotion,
      userReducedMotion,
      effectiveReducedMotion,
      deviceTier,
      toggleUserReducedMotion,
    ]
  );

  return <AtmosphereContext.Provider value={value}>{children}</AtmosphereContext.Provider>;
};

export function useAtmosphere(): AtmosphereContextValue {
  const ctx = useContext(AtmosphereContext);
  if (!ctx) {
    const fallbackResolved = resolveEffectiveAtmosphere(DEFAULT_ATMOSPHERE_CONFIG);
    return {
      liveConfig: DEFAULT_ATMOSPHERE_CONFIG,
      previewConfig: null,
      activeConfig: DEFAULT_ATMOSPHERE_CONFIG,
      resolved: fallbackResolved,
      isPreviewActive: false,
      osReducedMotion: false,
      userReducedMotion: false,
      effectiveReducedMotion: false,
      deviceTier: 'medium',
      setPreviewConfig: () => {},
      setLiveConfigLocal: () => {},
      toggleUserReducedMotion: () => {},
    };
  }
  return ctx;
}
