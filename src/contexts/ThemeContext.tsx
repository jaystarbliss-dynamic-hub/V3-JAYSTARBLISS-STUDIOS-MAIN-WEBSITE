/* eslint-disable react-refresh/only-export-components */
import React, { createContext, useState, useEffect, useCallback, useMemo } from 'react';

export type Theme = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';
export type ThemeResolutionSource = 'manual' | 'seasonal' | 'device' | 'preview';

export const THEME_STORAGE_KEY = 'jaystarbliss_theme';
export const THEME_SOURCE_STORAGE_KEY = 'jaystarbliss_theme_source';
export const SEASONAL_DEFAULT_THEME_KEY = 'jaystarbliss_seasonal_default_theme';

export function resolveEffectiveThemeMode(params: {
  themePreference: Theme;
  systemIsDark: boolean;
  seasonalDefaultTheme: ResolvedTheme | null;
  previewThemeOverride?: ResolvedTheme | null;
}): { resolvedTheme: ResolvedTheme; activeThemeSource: ThemeResolutionSource } {
  if (params.previewThemeOverride === 'light' || params.previewThemeOverride === 'dark') {
    return {
      resolvedTheme: params.previewThemeOverride,
      activeThemeSource: 'preview',
    };
  }

  if (params.themePreference === 'light' || params.themePreference === 'dark') {
    return {
      resolvedTheme: params.themePreference,
      activeThemeSource: 'manual',
    };
  }

  if (params.seasonalDefaultTheme === 'light' || params.seasonalDefaultTheme === 'dark') {
    return {
      resolvedTheme: params.seasonalDefaultTheme,
      activeThemeSource: 'seasonal',
    };
  }

  return {
    resolvedTheme: params.systemIsDark ? 'dark' : 'light',
    activeThemeSource: 'device',
  };
}

export interface ThemeContextType {
  /** Active effective theme ('light' | 'dark') so all icons and toggles stay accurate even in Automatic mode */
  theme: Theme;
  /** Stored user preference ('system' = Automatic, 'light' = Light Mode, 'dark' = Dark Mode) */
  themePreference: Theme;
  resolvedTheme: ResolvedTheme;
  /** Explains what currently drives the resolved theme ('manual' | 'seasonal' | 'device' | 'preview') */
  activeThemeSource: ThemeResolutionSource;
  /** Active seasonal atmosphere's recommended theme when enabled, or null when inactive */
  seasonalDefaultTheme: ResolvedTheme | null;
  /** Human-readable name of the seasonal atmosphere providing seasonalDefaultTheme (e.g. "Christmas", "Winter") */
  seasonalThemeLabel: string | null;
  isDark: boolean;
  isHighContrast: boolean;
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
  toggleHighContrast: () => void;
  setHighContrast: (value: boolean) => void;
  /** Internal bridge called by AtmosphereProvider when active seasonal config changes */
  setSeasonalDefaultTheme: (theme: ResolvedTheme | null, label?: string | null) => void;
  /** Internal bridge called by AtmosphereProvider during Admin Live Preview (never mutates user preference) */
  setPreviewThemeOverride: (theme: ResolvedTheme | null) => void;
}

export const ThemeContext = createContext<ThemeContextType>({
  theme: 'light',
  themePreference: 'system',
  resolvedTheme: 'light',
  activeThemeSource: 'device',
  seasonalDefaultTheme: null,
  seasonalThemeLabel: null,
  isDark: false,
  isHighContrast: false,
  setTheme: () => {},
  toggleTheme: () => {},
  toggleHighContrast: () => {},
  setHighContrast: () => {},
  setSeasonalDefaultTheme: () => {},
  setPreviewThemeOverride: () => {},
});

export const useTheme = () => React.useContext(ThemeContext);

function readInitialThemePreference(): Theme {
  try {
    const source = localStorage.getItem(THEME_SOURCE_STORAGE_KEY);
    if (source === 'user') {
      const savedTheme = localStorage.getItem(THEME_STORAGE_KEY) || localStorage.getItem('theme');
      if (savedTheme === 'light' || savedTheme === 'dark' || savedTheme === 'system') {
        return savedTheme;
      }
    }
  } catch {
    // ignore storage access errors
  }
  return 'system';
}

function readCachedSeasonalDefaultTheme(): ResolvedTheme | null {
  try {
    const cached = localStorage.getItem(SEASONAL_DEFAULT_THEME_KEY);
    if (cached === 'light' || cached === 'dark') {
      return cached;
    }
  } catch {
    // ignore storage access errors
  }
  return null;
}

function persistUserThemePreference(nextTheme: Theme): void {
  try {
    localStorage.setItem(THEME_SOURCE_STORAGE_KEY, 'user');
    localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
    localStorage.setItem('theme', nextTheme);
  } catch {
    // ignore storage write errors
  }
}

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [themePreference, setThemePreference] = useState<Theme>(readInitialThemePreference);
  const [seasonalDefaultTheme, setSeasonalDefaultThemeState] = useState<ResolvedTheme | null>(
    readCachedSeasonalDefaultTheme
  );
  const [seasonalThemeLabel, setSeasonalThemeLabel] = useState<string | null>(null);
  const [previewThemeOverride, setPreviewThemeOverrideState] = useState<ResolvedTheme | null>(null);

  const [isHighContrast, setIsHighContrastState] = useState<boolean>(() => {
    try {
      const savedContrast = localStorage.getItem('jaystarbliss_high_contrast');
      return savedContrast === 'true';
    } catch {
      return false;
    }
  });

  const [systemIsDark, setSystemIsDark] = useState<boolean>(() => {
    if (typeof window !== 'undefined' && window.matchMedia) {
      return window.matchMedia('(prefers-color-scheme: dark)').matches;
    }
    return false;
  });

  // Listen live for OS / browser system theme changes
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');

    // Sync immediately in case system theme changed before hydration
    setSystemIsDark(mediaQuery.matches);

    const handleChange = (e: MediaQueryListEvent) => {
      setSystemIsDark(e.matches);
    };

    if (mediaQuery.addEventListener) {
      mediaQuery.addEventListener('change', handleChange);
      return () => mediaQuery.removeEventListener('change', handleChange);
    } else {
      // Fallback for older browsers
      mediaQuery.addListener(handleChange);
      return () => mediaQuery.removeListener(handleChange);
    }
  }, []);

  const { resolvedTheme, activeThemeSource } = useMemo(
    () =>
      resolveEffectiveThemeMode({
        themePreference,
        systemIsDark,
        seasonalDefaultTheme,
        previewThemeOverride,
      }),
    [themePreference, systemIsDark, seasonalDefaultTheme, previewThemeOverride]
  );

  const isDark = resolvedTheme === 'dark';

  // Apply dark mode class and attributes to DOM without overwriting user-override storage
  useEffect(() => {
    const root = document.documentElement;
    if (isDark) {
      root.classList.add('dark');
      root.style.colorScheme = 'dark';
    } else {
      root.classList.remove('dark');
      root.style.colorScheme = 'light';
    }
    root.setAttribute('data-theme-source', activeThemeSource);

    // Update meta theme-color tag if present
    let metaThemeColor = document.querySelector('meta[name="theme-color"]');
    if (!metaThemeColor) {
      metaThemeColor = document.createElement('meta');
      metaThemeColor.setAttribute('name', 'theme-color');
      document.head.appendChild(metaThemeColor);
    }
    metaThemeColor.setAttribute('content', isDark ? '#0f172a' : '#ffffff');
  }, [isDark, activeThemeSource]);

  // Apply high-contrast mode class and attribute
  useEffect(() => {
    try {
      localStorage.setItem('jaystarbliss_high_contrast', String(isHighContrast));
    } catch {
      // ignore storage write errors
    }

    const root = document.documentElement;
    if (isHighContrast) {
      root.classList.add('high-contrast');
      root.setAttribute('data-high-contrast', 'true');
    } else {
      root.classList.remove('high-contrast');
      root.removeAttribute('data-high-contrast');
    }
  }, [isHighContrast]);

  const setTheme = useCallback((newTheme: Theme) => {
    setThemePreference(newTheme);
    persistUserThemePreference(newTheme);
  }, []);

  const toggleTheme = useCallback(() => {
    const nextTheme: ResolvedTheme = isDark ? 'light' : 'dark';
    setThemePreference(nextTheme);
    persistUserThemePreference(nextTheme);
  }, [isDark]);

  const toggleHighContrast = useCallback(() => {
    setIsHighContrastState(prev => !prev);
  }, []);

  const setHighContrast = useCallback((value: boolean) => {
    setIsHighContrastState(value);
  }, []);

  const setSeasonalDefaultTheme = useCallback(
    (nextTheme: ResolvedTheme | null, label?: string | null) => {
      setSeasonalDefaultThemeState(nextTheme);
      setSeasonalThemeLabel(label ?? null);
      try {
        if (nextTheme === 'light' || nextTheme === 'dark') {
          localStorage.setItem(SEASONAL_DEFAULT_THEME_KEY, nextTheme);
        } else {
          localStorage.removeItem(SEASONAL_DEFAULT_THEME_KEY);
        }
      } catch {
        // ignore storage write errors
      }
    },
    []
  );

  const setPreviewThemeOverride = useCallback((nextTheme: ResolvedTheme | null) => {
    setPreviewThemeOverrideState(nextTheme);
  }, []);

  const contextValue = useMemo(
    () => ({
      theme: resolvedTheme,
      themePreference,
      resolvedTheme,
      activeThemeSource,
      seasonalDefaultTheme,
      seasonalThemeLabel,
      isDark,
      isHighContrast,
      setTheme,
      toggleTheme,
      toggleHighContrast,
      setHighContrast,
      setSeasonalDefaultTheme,
      setPreviewThemeOverride,
    }),
    [
      resolvedTheme,
      themePreference,
      activeThemeSource,
      seasonalDefaultTheme,
      seasonalThemeLabel,
      isDark,
      isHighContrast,
      setTheme,
      toggleTheme,
      toggleHighContrast,
      setHighContrast,
      setSeasonalDefaultTheme,
      setPreviewThemeOverride,
    ]
  );

  return (
    <ThemeContext.Provider value={contextValue}>
      {children}
    </ThemeContext.Provider>
  );
};



