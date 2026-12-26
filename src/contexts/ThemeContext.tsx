/* eslint-disable react-refresh/only-export-components */
import React, { createContext, useState, useEffect, useCallback, useMemo } from 'react';

export type Theme = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'jaystarbliss_theme';
export const THEME_SOURCE_STORAGE_KEY = 'jaystarbliss_theme_source';

export interface ThemeContextType {
  /** Active effective theme ('light' | 'dark') so all icons and toggles stay accurate even in system mode */
  theme: Theme;
  /** Stored preference ('system' until the user explicitly selects a theme) */
  themePreference: Theme;
  resolvedTheme: ResolvedTheme;
  isDark: boolean;
  isHighContrast: boolean;
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
  toggleHighContrast: () => void;
  setHighContrast: (value: boolean) => void;
}

export const ThemeContext = createContext<ThemeContextType>({
  theme: 'light',
  themePreference: 'system',
  resolvedTheme: 'light',
  isDark: false,
  isHighContrast: false,
  setTheme: () => {},
  toggleTheme: () => {},
  toggleHighContrast: () => {},
  setHighContrast: () => {},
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

  const resolvedTheme: ResolvedTheme = useMemo(() => {
    if (themePreference === 'system') {
      return systemIsDark ? 'dark' : 'light';
    }
    return themePreference;
  }, [themePreference, systemIsDark]);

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

    // Update meta theme-color tag if present
    let metaThemeColor = document.querySelector('meta[name="theme-color"]');
    if (!metaThemeColor) {
      metaThemeColor = document.createElement('meta');
      metaThemeColor.setAttribute('name', 'theme-color');
      document.head.appendChild(metaThemeColor);
    }
    metaThemeColor.setAttribute('content', isDark ? '#0f172a' : '#ffffff');
  }, [isDark]);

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

  const contextValue = useMemo(() => ({
    theme: resolvedTheme,
    themePreference,
    resolvedTheme,
    isDark,
    isHighContrast,
    setTheme,
    toggleTheme,
    toggleHighContrast,
    setHighContrast
  }), [resolvedTheme, themePreference, isDark, isHighContrast, setTheme, toggleTheme, toggleHighContrast, setHighContrast]);

  return (
    <ThemeContext.Provider value={contextValue}>
      {children}
    </ThemeContext.Provider>
  );
};


