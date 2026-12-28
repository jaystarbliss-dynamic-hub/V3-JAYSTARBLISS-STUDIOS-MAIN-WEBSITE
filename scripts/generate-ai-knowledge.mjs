import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  fetchAllowlistedCollectionRest,
  parseFirestoreFields,
} from '../src/lib/aiKnowledge/firestorePublicFetch.ts';
import { buildPublicKnowledgeSnapshot } from '../src/lib/aiKnowledge/snapshotBuilder.ts';
import { buildAllStaticKnowledgeArtifacts } from '../src/lib/aiKnowledge/publishArtifacts.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const STAGING_DIR = path.join(ROOT_DIR, '.ai-knowledge-staging');

async function fetchPublicGlobalSettings(projectId = 'jaystarbliss-studios', databaseId = '(default)') {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        projectId
      )}/databases/${encodeURIComponent(databaseId)}/documents/publicSettings/global`,
      { method: 'GET', headers: { Accept: 'application/json' }, signal: controller.signal }
    );
    clearTimeout(timer);
    if (!res.ok) return null;
    const json = await res.json();
    return json?.fields ? parseFirestoreFields(json.fields) : null;
  } catch {
    return null;
  }
}

function cleanDirSync(dirPath) {
  if (fs.existsSync(dirPath)) {
    fs.rmSync(dirPath, { recursive: true, force: true });
  }
}

function ensureParentDir(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const skipRemote = args.has('--skip-remote');

  let rawPrograms = [];
  let rawServices = [];
  let rawFaqs = [];
  let rawGlobalSettings = null;
  let remoteFetchFailed = false;

  if (!skipRemote) {
    const [programsRes, servicesRes, faqsRes, settingsObj] = await Promise.all([
      fetchAllowlistedCollectionRest('programs', { timeoutMs: 6500 }),
      fetchAllowlistedCollectionRest('services', { timeoutMs: 6500 }),
      fetchAllowlistedCollectionRest('faqs', { timeoutMs: 6500 }),
      fetchPublicGlobalSettings(),
    ]);

    if (programsRes.ok) {
      rawPrograms = programsRes.docs;
    } else {
      remoteFetchFailed = true;
      console.warn(`[ai-knowledge] Public Firestore programs fetch skipped/fallback: ${programsRes.error}`);
    }
    if (servicesRes.ok) {
      rawServices = servicesRes.docs;
    }
    if (faqsRes.ok) {
      rawFaqs = faqsRes.docs;
    }
    rawGlobalSettings = settingsObj;
  }

  // Last-known-good protection: if live REST failed transiently AND a previously validated
  // snapshot already contains live FIRESTORE_PROGRAM entries on disk, retain them rather
  // than dropping live programmes cleanly!
  const existingProgrammesPath = path.join(PUBLIC_DIR, 'ai', 'programmes.json');
  if (remoteFetchFailed && fs.existsSync(existingProgrammesPath)) {
    try {
      const prev = JSON.parse(fs.readFileSync(existingProgrammesPath, 'utf8'));
      const prevFirestoreCount = prev?.reconciliation?.liveFirestoreProgramCount ?? 0;
      if (prevFirestoreCount > 0) {
        console.warn(
          `[ai-knowledge] Preserving existing validated static snapshot (${prevFirestoreCount} live programmes) because remote fetch failed.`
        );
        return;
      }
    } catch {
      // Ignore corrupt prior snapshot and regenerate cleanly below
    }
  }

  const snapshot = buildPublicKnowledgeSnapshot({
    rawPrograms,
    rawServices,
    rawFaqs,
    rawGlobalSettings,
  });

  const { files, totalBytes } = buildAllStaticKnowledgeArtifacts(snapshot);

  // Stage and validate all files on disk first before mutating public/
  cleanDirSync(STAGING_DIR);
  try {
    for (const file of files) {
      const target = path.join(STAGING_DIR, file.relativePath);
      ensureParentDir(target);
      fs.writeFileSync(target, file.content, 'utf8');
    }

    // Re-read & verify critical staged files
    JSON.parse(fs.readFileSync(path.join(STAGING_DIR, 'ai/manifest.json'), 'utf8'));
    JSON.parse(fs.readFileSync(path.join(STAGING_DIR, 'ai/programmes.json'), 'utf8'));
    JSON.parse(fs.readFileSync(path.join(STAGING_DIR, 'ai/faq.json'), 'utf8'));
    JSON.parse(fs.readFileSync(path.join(STAGING_DIR, 'ai/search-index.json'), 'utf8'));
    JSON.parse(fs.readFileSync(path.join(STAGING_DIR, 'ai/openapi.json'), 'utf8'));

    // Replace public/ai cleanly so obsolete/archived shards never linger
    cleanDirSync(path.join(PUBLIC_DIR, 'ai'));
    fs.mkdirSync(path.join(PUBLIC_DIR, 'ai'), { recursive: true });

    for (const file of files) {
      const stagedPath = path.join(STAGING_DIR, file.relativePath);
      const finalPath = path.join(PUBLIC_DIR, file.relativePath);
      ensureParentDir(finalPath);
      fs.copyFileSync(stagedPath, finalPath);
    }
  } finally {
    cleanDirSync(STAGING_DIR);
  }

  const r = snapshot.reconciliation;
  console.log(
    `[ai-knowledge] Generated ${files.length} static CDN artifacts (${(totalBytes / 1024).toFixed(
      1
    )} KB) · version=${snapshot.version} · programmes=${r.totalPublishedToKnowledgeBase} (live=${
      r.liveFirestoreProgramCount
    }, ecosystem=${r.ecosystemPathwayCount}) · omitted=${r.omittedRecords.length}`
  );
}

main().catch((err) => {
  console.error('[ai-knowledge] Static generation failed:', err);
  process.exitCode = 1;
});
