import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

const RELOAD_STORAGE_KEY = 'jbs_chunk_reload_ts';
const RELOAD_COOLDOWN_MS = 15000;
let reloadTriggeredInWindow = false;

export function isDynamicImportError(error: unknown): boolean {
  const msg = String((error as any)?.message || error || '');
  return (
    msg.includes('Failed to fetch dynamically imported module') ||
    msg.includes('Importing a module script failed') ||
    msg.includes('error loading dynamically imported module') ||
    msg.includes('Loading chunk') ||
    msg.includes('Loading CSS chunk')
  );
}

export function triggerSingleReloadForChunkError(): boolean {
  if (typeof window === 'undefined' || reloadTriggeredInWindow) return false;
  try {
    const lastReload = Number(window.sessionStorage.getItem(RELOAD_STORAGE_KEY) || 0);
    if (Date.now() - lastReload > RELOAD_COOLDOWN_MS) {
      reloadTriggeredInWindow = true;
      window.sessionStorage.setItem(RELOAD_STORAGE_KEY, String(Date.now()));
      window.location.reload();
      return true;
    }
    return false;
  } catch {
    reloadTriggeredInWindow = true;
    window.location.reload();
    return true;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function lazyWithRetry<T extends ComponentType<any>>(
  importer: () => Promise<{ default: T }>,
  retries = 2,
  retryDelayMs = 450
): LazyExoticComponent<T> {
  return lazy(async () => {
    let lastError: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        return await importer();
      } catch (err) {
        lastError = err;
        if (!isDynamicImportError(err)) {
          throw err;
        }
        if (attempt < retries) {
          await sleep(retryDelayMs * (attempt + 1));
        }
      }
    }

    if (triggerSingleReloadForChunkError()) {
      // Wait briefly for the browser to unload; if reload is blocked in a preview iframe,
      // reject instead of trapping the app on an infinite loading spinner.
      await sleep(2500);
    }
    throw lastError;
  });
}
