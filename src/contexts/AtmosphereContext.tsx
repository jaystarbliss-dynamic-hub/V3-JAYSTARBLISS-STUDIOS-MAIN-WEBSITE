import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_ATMOSPHERE_CONFIG,
  getActiveAtmosphereThemeLabel,
  resolveEffectiveAtmosphere,
  type AtmosphereConfig,
  type AtmosphereDeviceTier,
  type ResolvedAtmosphereState,
} from '../../api/_lib/atmosphere';
import {
  getInitialAtmosphereConfig,
  subscribeAtmosphereConfig,
} from '../services/atmosphereService';
import { useTheme } from './ThemeContext';

const USER_REDUCED_MOTION_KEY = 'jdi_atmosphere_user_reduced_motion_v1';

export interface AtmosphereContextValue {
  config: AtmosphereConfig;
  previewConfig: AtmosphereConfig | null;
  effectiveConfig: AtmosphereConfig;
  resolved: ResolvedAtmosphereState;
  isLivePreview: boolean;
  deviceTier: AtmosphereDeviceTier;
  osReducedMotion: boolean;
  userReducedMotion: boolean;
  effectiveReducedMotion: boolean;
  setPreviewConfig: (cfg: AtmosphereConfig | null) => void;
  setUserReducedMotion: (val: boolean) => void;
}

const AtmosphereContext = createContext<AtmosphereContextValue | null>(null);

function detectDeviceTier(): AtmosphereDeviceTier {
  if (typeof navigator === 'undefined') return 'medium';
  const cores = Number((navigator as any).hardwareConcurrency || 4);
  const mem = Number((navigator as any).deviceMemory || 4);
  const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
  if (cores <= 2 || mem <= 2) return 'low';
  if (isMobile || cores <= 4 || mem <= 4) return 'medium';
  return 'high';
}

export const AtmosphereProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { setSeasonalDefaultTheme, setPreviewThemeOverride } = useTheme();
  const [config, setConfig] = useState<AtmosphereConfig>(() => getInitialAtmosphereConfig());
  const [previewConfig, setPreviewConfigState] = useState<AtmosphereConfig | null>(null);
  const [nowTick, setNowTick] = useState<number>(() => Date.now());
  const [deviceTier] = useState<AtmosphereDeviceTier>(() => detectDeviceTier());

  const [osReducedMotion, setOsReducedMotion] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
      : false
  );

  const [userReducedMotion, setUserReducedMotionState] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.localStorage.getItem(USER_REDUCED_MOTION_KEY) === '1';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const unsub = subscribeAtmosphereConfig((next) => {
      setConfig(next || DEFAULT_ATMOSPHERE_CONFIG);
    });
    return () => unsub();
  }, []);

  // Re-evaluate time-based schedules every 60 seconds
  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!mq) return;
    const onChange = () => setOsReducedMotion(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  const setUserReducedMotion = useCallback((val: boolean) => {
    setUserReducedMotionState(val);
    try {
      window.localStorage.setItem(USER_REDUCED_MOTION_KEY, val ? '1' : '0');
    } catch {
      // Ignore storage errors
    }
  }, []);

  const setPreviewConfig = useCallback((cfg: AtmosphereConfig | null) => {
    setPreviewConfigState(cfg);
  }, []);

  const effectiveConfig = previewConfig || config;
  const isLivePreview = Boolean(previewConfig);

  const liveResolved = useMemo(
    () => resolveEffectiveAtmosphere(config, new Date(nowTick)),
    [config, nowTick]
  );

  const resolved = useMemo(
    () => (previewConfig ? resolveEffectiveAtmosphere(previewConfig, new Date(nowTick)) : liveResolved),
    [previewConfig, liveResolved, nowTick]
  );

  // Sync live seasonal recommended appearance into ThemeContext (applies ONLY when user is in Automatic mode)
  useEffect(() => {
    const nextDefault =
      liveResolved.active && (liveResolved.recommendedAppearance === 'light' || liveResolved.recommendedAppearance === 'dark')
        ? liveResolved.recommendedAppearance
        : null;
    const label = nextDefault ? getActiveAtmosphereThemeLabel(liveResolved) : null;
    setSeasonalDefaultTheme(nextDefault, label);
  }, [liveResolved, setSeasonalDefaultTheme]);

  // During Admin Live Preview, temporarily preview the draft's recommended appearance without altering saved preference
  useEffect(() => {
    if (!isLivePreview) {
      setPreviewThemeOverride(null);
      return;
    }
    const previewDefault =
      resolved.active && (resolved.recommendedAppearance === 'light' || resolved.recommendedAppearance === 'dark')
        ? resolved.recommendedAppearance
        : null;
    setPreviewThemeOverride(previewDefault);
    return () => {
      setPreviewThemeOverride(null);
    };
  }, [isLivePreview, resolved, setPreviewThemeOverride]);

  const value = useMemo<AtmosphereContextValue>(
    () => ({
      config,
      previewConfig,
      effectiveConfig,
      resolved,
      isLivePreview,
      deviceTier,
      osReducedMotion,
      userReducedMotion,
      effectiveReducedMotion: osReducedMotion || userReducedMotion,
      setPreviewConfig,
      setUserReducedMotion,
    }),
    [
      config,
      previewConfig,
      effectiveConfig,
      resolved,
      isLivePreview,
      deviceTier,
      osReducedMotion,
      userReducedMotion,
      setPreviewConfig,
      setUserReducedMotion,
    ]
  );

  return <AtmosphereContext.Provider value={value}>{children}</AtmosphereContext.Provider>;
};

export function useAtmosphere(): AtmosphereContextValue {
  const ctx = useContext(AtmosphereContext);
  if (!ctx) {
    return {
      config: DEFAULT_ATMOSPHERE_CONFIG,
      previewConfig: null,
      effectiveConfig: DEFAULT_ATMOSPHERE_CONFIG,
      resolved: resolveEffectiveAtmosphere(DEFAULT_ATMOSPHERE_CONFIG),
      isLivePreview: false,
      deviceTier: 'medium',
      osReducedMotion: false,
      userReducedMotion: false,
      effectiveReducedMotion: false,
      setPreviewConfig: () => {},
      setUserReducedMotion: () => {},
    };
  }
  return ctx;
}
