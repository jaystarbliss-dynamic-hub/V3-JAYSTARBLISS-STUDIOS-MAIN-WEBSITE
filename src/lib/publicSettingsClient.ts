import { doc, getDoc } from 'firebase/firestore';
import { db } from './firebase';
import { cachedRead, invalidateReadCache } from './firestoreReadCache';

const DEFAULT_PUBLIC_SETTINGS_TTL_MS = 15 * 60 * 1000; // 15 minutes per browser session

/**
 * Deduplicated, session-cached reader for `publicSettings/{docId}`.
 * Prevents Footer, FloatingWhatsApp, Contact, Legal pages, Support, Cloudinary,
 * and EdClub banners from issuing repeated Firestore reads on every page load.
 */
export async function fetchCachedPublicSetting<T extends Record<string, any> = Record<string, any>>(
  docId: string,
  ttlMs: number = DEFAULT_PUBLIC_SETTINGS_TTL_MS
): Promise<T | null> {
  const cleanId = String(docId || '').trim();
  if (!cleanId) return null;

  return cachedRead<T | null>(
    `public_setting:${cleanId}`,
    ttlMs,
    async () => {
      try {
        const snap = await getDoc(doc(db, 'publicSettings', cleanId));
        return snap.exists() ? (snap.data() as T) : null;
      } catch {
        return null;
      }
    },
    {
      // Cache both existing docs and confirmed missing docs for the TTL window
      // (a short cache avoids hammering 404 lookups across routes).
      shouldCache: () => true,
    }
  );
}

export function invalidatePublicSettingsCache(docId?: string): void {
  if (docId) {
    invalidateReadCache(`public_setting:${docId}`);
  } else {
    invalidateReadCache('public_setting:');
  }
}
