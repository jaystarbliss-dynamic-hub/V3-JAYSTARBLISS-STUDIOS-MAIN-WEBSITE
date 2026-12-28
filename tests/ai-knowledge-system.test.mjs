import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { buildPublicKnowledgeSnapshot } from '../src/lib/aiKnowledge/snapshotBuilder.ts';
import { buildAllStaticKnowledgeArtifacts } from '../src/lib/aiKnowledge/publishArtifacts.ts';
import { searchStaticDocuments } from '../src/lib/aiKnowledge/search.ts';
import { containsForbiddenKeyRecursive } from '../src/lib/aiKnowledge/sanitize.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function createMockProgramsWithCanaries() {
  const nowMs = Date.parse('2026-12-28T12:00:00.000Z');
  return {
    nowMs,
    rawPrograms: [
      {
        id: 'prog-root-tech',
        data: {
          title: 'Technology Programme',
          slug: 'technology-programme',
          status: 'PUBLISHED',
          isPrimaryRoot: true,
          nodeType: 'HYBRID',
          isEnrollable: true,
          primaryRootKey: 'technology',
          shortDescription: 'Foundational coding, web, and robotics academy.',
          pricingConfig: {
            paymentRequirement: 'PAID',
            amount: 35000,
            currency: 'NGN',
            billingType: 'ONE_TIME',
          },
          // Private / forbidden fields that must NEVER leak
          tutorAssignments: { t1: 'canary_secret_98412_private' },
          assignedTutorIds: ['uid_tutor_1'],
          paystackPlanCode: 'PLN_canary_secret_98412_private',
          adminNotes: 'Internal canary note canary_service_notes_881',
          passwordHash: 'sha256_canary_secret_98412_private',
        },
      },
      {
        id: 'prog-python-upcoming',
        data: {
          title: 'Applied Python Cohort',
          slug: 'applied-python-cohort',
          status: 'PUBLISHED',
          nodeType: 'ENROLLABLE',
          isEnrollable: true,
          primaryRootKey: 'technology',
          parentProgramId: 'prog-root-tech',
          sessionStartAt: '2027-02-01',
          shortDescription: 'Live interactive Python bootcamp for teens and adults.',
          pricingConfig: {
            paymentRequirement: 'PAID',
            amount: 45000,
            currency: 'NGN',
            billingType: 'RECURRING',
            billingInterval: 'monthly',
          },
        },
      },
      {
        id: 'prog-paused-robotics',
        data: {
          title: 'Hardware Robotics Workshop',
          slug: 'hardware-robotics-workshop',
          status: 'PUBLISHED',
          isPaused: true,
          nodeType: 'ENROLLABLE',
          isEnrollable: true,
          primaryRootKey: 'technology',
          shortDescription: 'Hands-on microcontroller cohort currently paused between terms.',
          pricingConfig: { paymentRequirement: 'FREE', amount: 0, currency: 'NGN' },
        },
      },
      {
        id: 'prog-completed-camp',
        data: {
          title: 'Summer 2025 Coding Camp',
          slug: 'summer-2025-coding-camp',
          status: 'PUBLISHED',
          manuallyCompleted: true,
          sessionEndAt: '2025-08-30',
          nodeType: 'ENROLLABLE',
          isEnrollable: true,
          primaryRootKey: 'technology',
          shortDescription: 'Concluded summer holiday coding intensive.',
        },
      },
      {
        id: 'prog-draft-canary',
        data: {
          title: 'Unpublished Draft Course canary_draft_only_77211',
          slug: 'unpublished-draft-canary',
          status: 'DRAFT',
          nodeType: 'ENROLLABLE',
          shortDescription: 'Should never appear publicly: canary_draft_only_77211',
        },
      },
      {
        id: 'prog-archived-canary',
        data: {
          title: 'Archived Private Bootcamp',
          slug: 'archived-private-bootcamp',
          status: 'PUBLISHED',
          isArchived: true,
          nodeType: 'ENROLLABLE',
          shortDescription: 'Should never appear publicly: canary_archived_only_3391',
        },
      },
    ],
  };
}

test('Programme reconciliation counts, availability rules, and fee projection', () => {
  const { rawPrograms, nowMs } = createMockProgramsWithCanaries();
  const snapshot = buildPublicKnowledgeSnapshot({
    rawPrograms,
    generatedAtIso: '2026-12-28T12:00:00.000Z',
    nowMs,
  });

  // 4 visible published Firestore records + 23 ecosystem pathways/tiers = 27
  assert.equal(snapshot.reconciliation.liveFirestoreProgramCount, 4);
  assert.equal(snapshot.reconciliation.omittedRecords.length, 2);
  assert.equal(
    snapshot.reconciliation.omittedRecords.some((o) => o.reason === 'DRAFT_STATUS'),
    true
  );
  assert.equal(
    snapshot.reconciliation.omittedRecords.some((o) => o.reason === 'ARCHIVED_RECORD'),
    true
  );

  const upcoming = snapshot.programmes.find((p) => p.id === 'prog-python-upcoming');
  assert.ok(upcoming);
  assert.equal(upcoming.availabilityStatus, 'UPCOMING');
  assert.equal(upcoming.applicationsOpen, true);
  assert.equal(upcoming.publicFee.currency, 'NGN');
  assert.equal(upcoming.publicFee.amount, 45000);
  assert.equal(upcoming.publicFee.billingType, 'RECURRING');
  assert.match(upcoming.publicFee.feeLabel, /45,000/);

  const paused = snapshot.programmes.find((p) => p.id === 'prog-paused-robotics');
  assert.ok(paused);
  assert.equal(paused.availabilityStatus, 'PAUSED');
  assert.equal(paused.applicationsOpen, false);
  assert.equal(paused.publicFee.paymentRequirement, 'FREE');

  const completed = snapshot.programmes.find((p) => p.id === 'prog-completed-camp');
  assert.ok(completed);
  assert.equal(completed.availabilityStatus, 'COMPLETED');
  assert.equal(completed.applicationsOpen, false);
});

test('Security & canary isolation: zero private fields, drafts, or PII leak into static outputs', () => {
  const { rawPrograms, nowMs } = createMockProgramsWithCanaries();
  const snapshot = buildPublicKnowledgeSnapshot({
    rawPrograms,
    rawServices: [
      {
        id: 'svc-draft-secret',
        data: {
          title: 'Secret Internal Service',
          status: 'DRAFT',
          shortDescription: 'canary_service_notes_881',
        },
      },
    ],
    rawFaqs: [
      {
        id: 'faq-draft',
        data: {
          question: 'Draft Question canary_draft_only_77211?',
          answer: 'Hidden answer',
          status: 'DRAFT',
        },
      },
    ],
    generatedAtIso: '2026-12-28T12:00:00.000Z',
    nowMs,
  });

  const { files } = buildAllStaticKnowledgeArtifacts(snapshot, {
    extraForbiddenStrings: [
      'canary_secret_98412_private',
      'canary_draft_only_77211',
      'canary_archived_only_3391',
      'canary_service_notes_881',
      'uid_tutor_1',
    ],
  });

  assert.equal(containsForbiddenKeyRecursive(snapshot), null);
  assert.ok(files.length >= 20);

  for (const f of files) {
    assert.equal(f.content.includes('jaystarbliss-studios.name.ng'), false);
    assert.equal(f.content.includes('canary_secret_98412_private'), false);
    assert.equal(f.content.includes('canary_draft_only_77211'), false);
  }
});

test('All 10 canonical user and AI search queries return grounded help/programme matches', () => {
  const { rawPrograms, nowMs } = createMockProgramsWithCanaries();
  const snapshot = buildPublicKnowledgeSnapshot({
    rawPrograms,
    generatedAtIso: '2026-12-28T12:00:00.000Z',
    nowMs,
  });

  const queryAssertions = [
    ['What is Jaystarbliss Studios?', (hits) => hits.length > 0],
    [
      'What programmes are currently available?',
      (hits) => hits.some((h) => h.doc.kind === 'programme' || h.doc.url.includes('enrolment')),
    ],
    [
      'Show me all the learning tracks.',
      (hits) => hits.some((h) => h.doc.kind === 'programme' || h.doc.kind === 'faq'),
    ],
    ['How do I register?', (hits) => hits.some((h) => h.doc.url.includes('how-to-register'))],
    [
      'How do I access my student dashboard?',
      (hits) =>
        hits.some(
          (h) =>
            h.doc.url.includes('dashboard-guides') ||
            h.doc.url.includes('cannot-find-dashboard')
        ),
    ],
    [
      'How do I access my parent dashboard?',
      (hits) =>
        hits.some(
          (h) =>
            h.doc.url.includes('dashboard-guides') ||
            h.doc.url.includes('cannot-find-dashboard')
        ),
    ],
    [
      'What should I do if my email already exists?',
      (hits) => hits.some((h) => h.doc.url.includes('email-already-exists')),
    ],
    [
      'What happens if I cannot log in?',
      (hits) => hits.some((h) => h.doc.url.includes('cannot-log-in')),
    ],
    [
      'How can I find the right programme?',
      (hits) =>
        hits.some(
          (h) =>
            h.doc.url.includes('programme-enrolment') ||
            h.doc.kind === 'programme' ||
            h.doc.url.includes('website-navigation')
        ),
    ],
    [
      'How do I resolve a failed registration?',
      (hits) =>
        hits.some(
          (h) =>
            h.doc.url.includes('registration-form-not-submitting') ||
            h.doc.url.includes('how-to-register')
        ),
    ],
  ];

  for (const [query, predicate] of queryAssertions) {
    const matches = searchStaticDocuments(snapshot.searchIndex, query, { limit: 10 });
    assert.equal(
      predicate(matches),
      true,
      `Expected relevant match for query "${query}", got: ${matches
        .slice(0, 3)
        .map((m) => m.doc.url)
        .join(', ')}`
    );
  }
});

test('Generated static public/ CDN files pass structure, zero-cost & canonical checks', () => {
  const requiredFiles = [
    'public/llms.txt',
    'public/llms-full.txt',
    'public/openapi.json',
    'public/sitemap.xml',
    'public/ai/index.html',
    'public/ai/manifest.json',
    'public/ai/programmes.json',
    'public/ai/programmes/index.json',
    'public/ai/faq.json',
    'public/ai/search-index.json',
    'public/ai/openapi.json',
    'public/ai/sitemap.xml',
    'public/ai/knowledge/organisation.md',
    'public/ai/knowledge/services.md',
    'public/ai/knowledge/programmes.md',
    'public/ai/knowledge/registration.md',
    'public/ai/knowledge/dashboards.md',
    'public/ai/knowledge/troubleshooting.md',
    'public/ai/knowledge/policies.md',
    'public/ai/knowledge/help-center.md',
  ];

  for (const rel of requiredFiles) {
    const full = path.join(ROOT_DIR, rel);
    assert.equal(fs.existsSync(full), true, `Missing generated static file: ${rel}`);
    const content = fs.readFileSync(full, 'utf8');
    assert.ok(content.trim().length > 50, `Expected non-empty content in ${rel}`);
    assert.equal(
      content.includes('jaystarbliss-studios.name.ng'),
      false,
      `Legacy domain leaked into ${rel}`
    );
  }

  const manifest = JSON.parse(
    fs.readFileSync(path.join(ROOT_DIR, 'public/ai/manifest.json'), 'utf8')
  );
  assert.equal(manifest.architecture, 'STATIC_CDN_FIRST');
  assert.equal(manifest.netlifyFunctionsUsedForRetrieval, 0);
  assert.equal(manifest.runtimeFirestoreReadsForRetrieval, 0);
  assert.equal(manifest.canonicalDomain, 'https://jaystarblissstudios.com');

  const openApi = JSON.parse(
    fs.readFileSync(path.join(ROOT_DIR, 'public/ai/openapi.json'), 'utf8')
  );
  assert.equal(openApi.openapi, '3.1.0');
  assert.equal(openApi.servers[0].url, 'https://jaystarblissstudios.com');
  assert.ok(openApi.paths['/ai/programmes.json']);
  assert.ok(openApi.paths['/llms.txt']);

  const mainSitemap = fs.readFileSync(path.join(ROOT_DIR, 'public/sitemap.xml'), 'utf8');
  assert.equal(mainSitemap.includes('/admin'), false);
  assert.equal(mainSitemap.includes('/portal'), false);
  assert.equal(mainSitemap.includes('/register'), false);
  assert.equal(mainSitemap.includes('https://jaystarblissstudios.com/help'), true);
});

test('Audit regression: corrupted legacy slug falls back to Firestore doc ID, search URLs match real routes, recordType is explicit, and npm run build does not call Firebase', () => {
  const snapshot = buildPublicKnowledgeSnapshot({
    rawPrograms: [
      {
        id: 'P2pGcx4mpwFDSrTtjFEv',
        data: {
          title: 'Python Programming',
          slug: 'https://jaystarbliss-studios.name.ng/pages/auth/login',
          status: 'PUBLISHED',
          nodeType: 'ENROLLABLE',
          isEnrollable: true,
          primaryRootKey: 'technology',
          pricingConfig: { paymentRequirement: 'PAID', amount: 150000, currency: 'NGN' },
        },
      },
      {
        id: 'fjDDhKLQp7OjD1RSUniX',
        data: {
          title: 'Full-Stack Developer',
          slug: 'https://jaystarbliss-studios.name.ng/pages/auth/login',
          status: 'PUBLISHED',
          nodeType: 'CONTAINER',
          isEnrollable: false,
          primaryRootKey: 'technology',
        },
      },
    ],
    generatedAtIso: '2026-12-28T12:00:00.000Z',
  });

  const py = snapshot.programmes.find((p) => p.id === 'P2pGcx4mpwFDSrTtjFEv');
  assert.ok(py);
  assert.equal(py.slug, 'P2pGcx4mpwFDSrTtjFEv');
  assert.equal(py.canonicalUrl, 'https://jaystarblissstudios.com/programs/P2pGcx4mpwFDSrTtjFEv');
  assert.equal(py.recordType, 'STANDALONE_PROGRAMME');

  const container = snapshot.programmes.find((p) => p.id === 'fjDDhKLQp7OjD1RSUniX');
  assert.ok(container);
  assert.equal(container.slug, 'fjDDhKLQp7OjD1RSUniX');
  assert.equal(container.recordType, 'LEARNING_TRACK_CONTAINER');
  assert.equal(container.applicationsOpen, false);

  const pathwaySearch = snapshot.searchIndex.find((d) => d.id.startsWith('prog:ecosystem-'));
  assert.ok(pathwaySearch);
  assert.equal(pathwaySearch.url.startsWith('/programs?school='), true);
  assert.equal(pathwaySearch.url.includes('/programs/track-'), false);

  const tierSearch = snapshot.searchIndex.find((d) => d.id.startsWith('prog:school-tier-'));
  assert.ok(tierSearch);
  assert.equal(tierSearch.url, '/school-partnership');

  const tiers = snapshot.programmes.filter((p) => p.recordType === 'SCHOOL_DELIVERY_TIER');
  assert.equal(tiers.length, 3);
  assert.equal(tiers.every((t) => t.sourceType === 'SCHOOL_DELIVERY_TIER'), true);

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts.build.includes('generate-ai-knowledge'), false);
});

