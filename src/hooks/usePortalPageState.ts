import { useCallback, useEffect, useRef, useState } from 'react';
import {
  clearPortalPageState,
  getPortalPageState,
  setPortalPageState,
} from '../lib/portalDataCache';

/**
 * Persists UI state (selected tab, filters, expanded card, active child/school, search query)
 * across portal route unmounts in a user- and role-isolated session store.
 *
 * Hydrates synchronously on mount so returning to a page restores previous UI state
 * immediately with zero flicker or reset.
 */
export function usePortalPageState<T>(
  routeKey: string,
  initialState: T | (() => T),
  roleHint?: string
): [T, (updater: T | ((prev: T) => T)) => void, () => void] {
  const resolveInitial = (): T =>
    typeof initialState === 'function' ? (initialState as () => T)() : initialState;

  const [state, setStateInternal] = useState<T>(() => {
    const restored = getPortalPageState<T>(routeKey, roleHint);
    if (restored !== null && restored !== undefined) {
      // If both restored and initial are plain objects, merge so newly added fields still get defaults
      const base = resolveInitial();
      if (
        base &&
        typeof base === 'object' &&
        !Array.isArray(base) &&
        typeof restored === 'object' &&
        !Array.isArray(restored)
      ) {
        return { ...(base as Record<string, any>), ...(restored as Record<string, any>) } as T;
      }
      return restored;
    }
    return resolveInitial();
  });

  const routeKeyRef = useRef(routeKey);
  const roleHintRef = useRef(roleHint);
  routeKeyRef.current = routeKey;
  roleHintRef.current = roleHint;

  const setState = useCallback((updater: T | ((prev: T) => T)) => {
    setStateInternal((prev) => {
      const next =
        typeof updater === 'function'
          ? (updater as (current: T) => T)(prev)
          : updater;
      setPortalPageState(routeKeyRef.current, next, roleHintRef.current);
      return next;
    });
  }, []);

  const resetState = useCallback(() => {
    clearPortalPageState(routeKeyRef.current, roleHintRef.current);
    setStateInternal(resolveInitial());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return [state, setState, resetState];
}

/**
 * Preserves and restores scroll position for a portal route when navigating back and forth.
 */
export function usePortalScrollRestoration(
  routeKey: string,
  roleHint?: string
): void {
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const scrollKey = `scroll::${routeKey}`;
    const saved = getPortalPageState<{ y?: number }>(scrollKey, roleHint);
    if (saved && typeof saved.y === 'number' && saved.y > 0) {
      const raf = window.requestAnimationFrame(() => {
        window.scrollTo({ top: saved.y, behavior: 'auto' });
      });
      return () => window.cancelAnimationFrame(raf);
    }
    return undefined;
  }, [routeKey, roleHint]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const scrollKey = `scroll::${routeKey}`;
    let timer: number | null = null;
    const handleScroll = () => {
      if (timer !== null) return;
      timer = window.setTimeout(() => {
        timer = null;
        setPortalPageState(scrollKey, { y: window.scrollY }, roleHint);
      }, 200);
    };
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', handleScroll);
      if (timer !== null) window.clearTimeout(timer);
      setPortalPageState(scrollKey, { y: window.scrollY }, roleHint);
    };
  }, [routeKey, roleHint]);
}
