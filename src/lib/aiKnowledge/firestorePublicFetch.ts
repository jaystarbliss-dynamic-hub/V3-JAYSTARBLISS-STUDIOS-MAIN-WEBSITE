const DEFAULT_FIREBASE_PROJECT_ID = 'jaystarbliss-studios';
const DEFAULT_FIREBASE_DATABASE_ID = '(default)';

/**
 * Strictly allowlisted public collections only. Private collections
 * (users, students, individualStudents, parents, tutors, invoices, etc.)
 * are NEVER listed or queried here.
 */
export type AllowlistedPublicCollection =
  | 'programs'
  | 'services'
  | 'faqs'
  | 'publicSettings';

function parseFirestoreValue(value: unknown): unknown {
  if (!value || typeof value !== 'object') return null;
  const obj = value as Record<string, unknown>;
  if ('stringValue' in obj) return obj.stringValue;
  if ('booleanValue' in obj) return Boolean(obj.booleanValue);
  if ('integerValue' in obj) {
    const n = Number(obj.integerValue);
    return Number.isFinite(n) ? n : null;
  }
  if ('doubleValue' in obj) {
    const n = Number(obj.doubleValue);
    return Number.isFinite(n) ? n : null;
  }
  if ('timestampValue' in obj) return obj.timestampValue;
  if ('nullValue' in obj) return null;
  if ('arrayValue' in obj) {
    const arrObj = obj.arrayValue as { values?: unknown[] } | undefined;
    const vals = Array.isArray(arrObj?.values) ? arrObj.values : [];
    return vals.map((item) => parseFirestoreValue(item));
  }
  if ('mapValue' in obj) {
    const mapObj = obj.mapValue as { fields?: Record<string, unknown> } | undefined;
    return parseFirestoreFields(mapObj?.fields || {});
  }
  return null;
}

export function parseFirestoreFields(
  fields: Record<string, unknown> = {}
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(fields)) {
    result[key] = parseFirestoreValue(val);
  }
  return result;
}

export interface FetchedRawPublicDoc {
  id: string;
  data: Record<string, unknown>;
}

/**
 * Fetches an entire allowlisted public Firestore collection via paginated REST reads
 * (no Admin SDK, no elevated privileges, no per-request runtime exposure).
 * Used ONLY during controlled build/publish snapshot generation.
 */
export async function fetchAllowlistedCollectionRest(
  collectionName: AllowlistedPublicCollection,
  options?: {
    projectId?: string;
    databaseId?: string;
    timeoutMs?: number;
    pageSize?: number;
  }
): Promise<{ ok: boolean; docs: FetchedRawPublicDoc[]; error?: string }> {
  const projectId = options?.projectId || DEFAULT_FIREBASE_PROJECT_ID;
  const databaseId = options?.databaseId || DEFAULT_FIREBASE_DATABASE_ID;
  const pageSize = Math.min(Math.max(20, options?.pageSize ?? 250), 300);
  const timeoutMs = options?.timeoutMs ?? 8000;
  const docs: FetchedRawPublicDoc[] = [];

  let nextPageToken = '';
  let pageCount = 0;

  try {
    do {
      const url = new URL(
        `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
          projectId
        )}/databases/${encodeURIComponent(databaseId)}/documents/${encodeURIComponent(collectionName)}`
      );
      url.searchParams.set('pageSize', String(pageSize));
      if (nextPageToken) {
        url.searchParams.set('pageToken', nextPageToken);
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const res = await fetch(url.toString(), {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (!res.ok) {
        return {
          ok: false,
          docs,
          error: `HTTP ${res.status} reading public collection ${collectionName}`,
        };
      }

      const json = (await res.json()) as {
        documents?: Array<{ name?: string; fields?: Record<string, unknown> }>;
        nextPageToken?: string;
      };

      for (const docItem of json.documents || []) {
        const docId = String(docItem.name || '').split('/').pop() || '';
        if (!docId) continue;
        docs.push({
          id: docId,
          data: parseFirestoreFields(docItem.fields || {}),
        });
      }

      nextPageToken = String(json.nextPageToken || '');
      pageCount += 1;
    } while (nextPageToken && pageCount < 25);

    return { ok: true, docs };
  } catch (err) {
    return {
      ok: false,
      docs,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
