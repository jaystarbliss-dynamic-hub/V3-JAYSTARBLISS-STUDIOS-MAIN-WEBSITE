import { CANONICAL_DOMAIN } from './sanitize.ts';
import type {
  HelpArticleRecord,
  PublicFaqItem,
  PublicProgrammeRecord,
  PublicServiceRecord,
  StaticSearchDocument,
} from './types.ts';

function toRelativeSitePath(canonicalUrl: string, fallbackPath: string): string {
  const raw = String(canonicalUrl || '').trim();
  if (raw.startsWith(CANONICAL_DOMAIN)) {
    const rel = raw.slice(CANONICAL_DOMAIN.length);
    return rel.startsWith('/') ? rel : `/${rel}`;
  }
  return fallbackPath;
}

function tokenize(text: string): string[] {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

export function buildStaticSearchIndex(params: {
  programmes: PublicProgrammeRecord[];
  services: PublicServiceRecord[];
  faqs: PublicFaqItem[];
  helpArticles: HelpArticleRecord[];
}): StaticSearchDocument[] {
  const docs: StaticSearchDocument[] = [];

  for (const p of params.programmes) {
    docs.push({
      id: `prog:${p.id}`,
      kind: 'programme',
      title: p.title,
      category: p.category,
      url: toRelativeSitePath(p.canonicalUrl, `/programs/${encodeURIComponent(p.slug)}`),
      canonicalUrl: p.canonicalUrl,
      summary: `${p.shortDescription} (${p.availabilityStatus} · ${p.publicFee.feeLabel})`,
      keywords: [
        p.title,
        p.recordType,
        p.category,
        p.track,
        p.level,
        p.hierarchyPath,
        p.intendedAgeRange,
        p.deliveryFormat,
        ...p.skillsTaught,
        ...p.learningOutcomes,
      ]
        .join(' ')
        .slice(0, 600),
      roles: ['Visitor', 'Parent', 'Student', 'School'],
      availabilityStatus: p.availabilityStatus,
      updatedAt: p.updatedAt,
    });
  }

  for (const s of params.services) {
    docs.push({
      id: `svc:${s.id}`,
      kind: 'service',
      title: s.title,
      category: 'Digital Services',
      url: toRelativeSitePath(s.canonicalUrl, `/services/${encodeURIComponent(s.slug)}`),
      canonicalUrl: s.canonicalUrl,
      summary: s.shortDescription,
      keywords: [s.title, s.shortDescription, s.idealFor, ...s.deliverables]
        .join(' ')
        .slice(0, 500),
      roles: ['Visitor', 'Business', 'School'],
      updatedAt: s.updatedAt,
    });
  }

  for (const f of params.faqs) {
    docs.push({
      id: `faq:${f.id}`,
      kind: 'faq',
      title: f.question,
      category: f.category,
      url: f.id.startsWith('faq-db-')
        ? toRelativeSitePath(f.canonicalUrl, '/faq')
        : `/help/${encodeURIComponent(f.slug)}`,
      canonicalUrl: f.canonicalUrl,
      summary: f.answer,
      keywords: `${f.question} ${f.category} ${f.answer}`.slice(0, 500),
      roles: ['All'],
      updatedAt: f.updatedAt,
    });
  }

  for (const article of params.helpArticles) {
    const isTroubleshooting = Boolean(article.troubleshooting);
    docs.push({
      id: `help:${article.slug}`,
      kind: isTroubleshooting ? 'troubleshooting' : 'help',
      title: article.title,
      category: article.categoryLabel,
      url: `/help/${article.slug}`,
      canonicalUrl: article.canonicalUrl,
      summary: article.summary,
      keywords: [
        article.title,
        article.categoryLabel,
        article.summary,
        ...article.applicableRoles,
        ...(article.troubleshooting?.userSymptoms || []),
        ...(article.troubleshooting?.possibleCauses || []),
        ...article.steps.slice(0, 4),
      ]
        .join(' ')
        .slice(0, 650),
      roles: article.applicableRoles,
      updatedAt: article.updatedAt,
    });
  }

  return docs;
}

export interface SearchMatch {
  doc: StaticSearchDocument;
  score: number;
}

export function searchStaticDocuments(
  docs: StaticSearchDocument[],
  rawQuery: string,
  options?: {
    kind?: StaticSearchDocument['kind'] | 'all';
    category?: string;
    limit?: number;
  }
): SearchMatch[] {
  const safeQuery = String(rawQuery || '').trim().slice(0, 200);
  const terms = tokenize(safeQuery);
  const maxResults = Math.min(Math.max(1, options?.limit ?? 24), 100);
  const kindFilter = options?.kind && options.kind !== 'all' ? options.kind : null;
  const catFilter = options?.category ? options.category.toLowerCase() : null;

  const filtered = docs.filter((d) => {
    if (kindFilter && d.kind !== kindFilter) return false;
    if (catFilter && catFilter !== 'all' && d.category.toLowerCase() !== catFilter) return false;
    return true;
  });

  if (terms.length === 0) {
    return filtered.slice(0, maxResults).map((doc) => ({ doc, score: 1 }));
  }

  const normalizedQuery = safeQuery.toLowerCase();
  const scored: SearchMatch[] = [];

  for (const doc of filtered) {
    const titleLower = doc.title.toLowerCase();
    const summaryLower = doc.summary.toLowerCase();
    const keywordsLower = doc.keywords.toLowerCase();
    const catLower = doc.category.toLowerCase();
    let score = 0;

    if (titleLower.includes(normalizedQuery)) score += 35;
    if (summaryLower.includes(normalizedQuery)) score += 16;

    for (const term of terms) {
      if (titleLower.includes(term)) score += 12;
      if (catLower.includes(term)) score += 7;
      if (summaryLower.includes(term)) score += 5;
      if (keywordsLower.includes(term)) score += 4;
    }

    if (score > 0) {
      scored.push({ doc, score });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.doc.title.localeCompare(b.doc.title);
  });

  return scored.slice(0, maxResults);
}
