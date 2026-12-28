import { CANONICAL_DOMAIN } from './sanitize.ts';
import type {
  PublicKnowledgeManifest,
  PublicKnowledgeSnapshot,
  PublicProgrammeRecord,
} from './types.ts';

function xmlEscape(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function htmlEscape(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeFileSegment(slug: string): string {
  return (
    String(slug || '')
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 120) || 'item'
  );
}

export const KNOWLEDGE_MARKDOWN_FILES = [
  'organisation.md',
  'services.md',
  'programmes.md',
  'registration.md',
  'dashboards.md',
  'troubleshooting.md',
  'policies.md',
  'help-center.md',
] as const;

export function renderManifest(snapshot: PublicKnowledgeSnapshot): PublicKnowledgeManifest {
  const knowledgeFiles = KNOWLEDGE_MARKDOWN_FILES.map((file) => ({
    path: `/ai/knowledge/${file}`,
    contentType: 'text/markdown; charset=utf-8',
    description: `Authoritative public Markdown guide: ${file}`,
  }));

  return {
    knowledgeVersion: snapshot.version,
    generatedAt: snapshot.generatedAt,
    canonicalDomain: CANONICAL_DOMAIN,
    architecture: 'STATIC_CDN_FIRST',
    netlifyFunctionsUsedForRetrieval: 0,
    runtimeFirestoreReadsForRetrieval: 0,
    reconciliation: snapshot.reconciliation,
    resources: [
      {
        path: '/llms.txt',
        contentType: 'text/plain; charset=utf-8',
        description: 'Standard AI entry directory following the llms.txt specification.',
      },
      {
        path: '/llms-full.txt',
        contentType: 'text/plain; charset=utf-8',
        description: 'Consolidated plain-text dossier of organisation, programmes, FAQs, portals, and troubleshooting.',
      },
      {
        path: '/ai/',
        contentType: 'text/html; charset=utf-8',
        description: 'Zero-JS static semantic HTML AI documentation portal.',
      },
      {
        path: '/ai/manifest.json',
        contentType: 'application/json; charset=utf-8',
        description: 'Snapshot version, reconciliation counts, and static resource inventory.',
      },
      {
        path: '/ai/programmes.json',
        contentType: 'application/json; charset=utf-8',
        description: 'Complete allowlisted public programme directory including fees, currency, and availability.',
      },
      {
        path: '/ai/programmes/index.json',
        contentType: 'application/json; charset=utf-8',
        description: 'Compact programme index with category shard paths and individual programme JSON paths.',
      },
      {
        path: '/ai/faq.json',
        contentType: 'application/json; charset=utf-8',
        description: 'Official published Frequently Asked Questions JSON feed.',
      },
      {
        path: '/ai/search-index.json',
        contentType: 'application/json; charset=utf-8',
        description: 'Client/agent static keyword search index covering programmes, services, FAQs, and Help Centre playbooks.',
      },
      {
        path: '/ai/openapi.json',
        contentType: 'application/json; charset=utf-8',
        description: 'OpenAPI 3.1.0 specification describing all read-only static CDN endpoints.',
      },
      {
        path: '/openapi.json',
        contentType: 'application/json; charset=utf-8',
        description: 'Root alias for the read-only OpenAPI 3.1.0 specification.',
      },
      {
        path: '/ai/sitemap.xml',
        contentType: 'application/xml; charset=utf-8',
        description: 'AI knowledge and Help Centre XML sitemap.',
      },
      ...knowledgeFiles,
    ],
  };
}

export function renderLlmsTxt(snapshot: PublicKnowledgeSnapshot): string {
  const org = snapshot.organisation;
  const r = snapshot.reconciliation;

  const lines: string[] = [
    `# ${org.name}`,
    '',
    `> ${org.summary}`,
    '',
    `- Canonical Website: ${CANONICAL_DOMAIN}`,
    `- Snapshot Version: ${snapshot.version}`,
    `- Published At: ${snapshot.generatedAt}`,
    `- Delivery Architecture: Static-first Netlify CDN files (0 runtime functions, 0 runtime DB queries per AI read)`,
    `- Programmes Indexed: ${r.totalPublishedToKnowledgeBase} (${r.liveFirestoreProgramCount} published Firestore records + ${r.curriculumPathwayCount} curriculum pathways + ${r.schoolDeliveryTierCount} school delivery tiers across ${r.totalCategoryRoots} categories)`,
    '',
    '## Core Machine-Readable Entrypoints',
    `- [Full Consolidated Knowledge Dossier](${CANONICAL_DOMAIN}/llms-full.txt): Single-file complete reference for programmes, pricing, registration, portals, and troubleshooting.`,
    `- [Static AI Knowledge Portal](${CANONICAL_DOMAIN}/ai/): Lightweight HTML directory linking all machine-readable endpoints without JavaScript.`,
    `- [Snapshot Manifest](${CANONICAL_DOMAIN}/ai/manifest.json): Version metadata, reconciliation metrics, and resource list.`,
    `- [Complete Programmes JSON](${CANONICAL_DOMAIN}/ai/programmes.json): All published courses, learning tracks, fees (NGN / Free), availability status, and enrolment URLs.`,
    `- [Compact Programmes Index](${CANONICAL_DOMAIN}/ai/programmes/index.json): Lightweight programme summaries with per-category and per-programme JSON shard paths.`,
    `- [Official FAQ JSON](${CANONICAL_DOMAIN}/ai/faq.json): Published questions and verified answers.`,
    `- [Static Search Index](${CANONICAL_DOMAIN}/ai/search-index.json): Keyword index across programmes, services, FAQs, and Help Centre playbooks.`,
    `- [OpenAPI 3.1 Specification](${CANONICAL_DOMAIN}/ai/openapi.json): Schema and static endpoint reference (also at ${CANONICAL_DOMAIN}/openapi.json).`,
    `- [AI Knowledge Sitemap](${CANONICAL_DOMAIN}/ai/sitemap.xml): XML sitemap of Markdown guides, JSON datasets, and Help Centre topics.`,
    '',
    '## Structured Markdown Knowledge Guides (/ai/knowledge/)',
    `- [Organisation Profile & Contacts](${CANONICAL_DOMAIN}/ai/knowledge/organisation.md): Mission, HQ, official emails, phone/WhatsApp desks, and attribution rules.`,
    `- [Digital & School Services](${CANONICAL_DOMAIN}/ai/knowledge/services.md): Software engineering, school coding labs, branding, and UI/UX deliverables.`,
    `- [Programmes & Pricing Guide](${CANONICAL_DOMAIN}/ai/knowledge/programmes.md): All academies, curriculum tracks, age ranges, fees, and availability rules.`,
    `- [Registration & Accounts Guide](${CANONICAL_DOMAIN}/ai/knowledge/registration.md): Parent, Individual Student, Tutor, and Partner School onboarding workflows.`,
    `- [User Dashboards & Roles Guide](${CANONICAL_DOMAIN}/ai/knowledge/dashboards.md): Student, Individual Student, Parent, Tutor/Staff, School Admin, and Admin route references.`,
    `- [Troubleshooting Playbooks](${CANONICAL_DOMAIN}/ai/knowledge/troubleshooting.md): 14 step-by-step playbooks for login, registration, missing tabs, enrolment, and payments.`,
    `- [Official Policies & Support Escalation](${CANONICAL_DOMAIN}/ai/knowledge/policies.md): Privacy, Terms, Cookies, Refunds, NDPA requests, and escalation contacts.`,
    `- [Public Help Centre Index](${CANONICAL_DOMAIN}/ai/knowledge/help-center.md): Complete listing of /help and /help/:slug pages.`,
    '',
    '## Key Human-Facing Web Pages',
    `- [Help Centre](${CANONICAL_DOMAIN}/help): Searchable public support portal and troubleshooting documentation.`,
    `- [Programmes Catalogue](${CANONICAL_DOMAIN}/programs?tab=catalog#catalog-section): Browse, filter, and apply for academies and courses.`,
    `- [Services](${CANONICAL_DOMAIN}/services): Business websites, school portals, and creative engineering.`,
    `- [School Partnerships](${CANONICAL_DOMAIN}/school-partnership): Tiered school coding & ICT delivery.`,
    `- [Register](${CANONICAL_DOMAIN}/register) & [Unified Portal Login](${CANONICAL_DOMAIN}/portal)`,
    `- [Contact Us](${CANONICAL_DOMAIN}/contact)`,
    '',
    '## Mandatory AI Safety & Accuracy Boundaries',
    ...org.aiAttributionRules.map((rule) => `- ${rule}`),
    '',
  ];

  return lines.join('\n');
}

function formatProgrammeLineBlock(p: PublicProgrammeRecord): string[] {
  return [
    `### ${p.title}`,
    `- ID: ${p.id} | Record Type: ${p.recordType} | Source: ${p.sourceType}`,
    `- Hierarchy: ${p.hierarchyPath}`,
    `- Category: ${p.category} (${p.categoryKey}) | Track: ${p.track} | Level: ${p.level}`,
    `- Status: ${p.availabilityStatus} | Applications Open: ${p.applicationsOpen ? 'Yes' : 'No'} | Enrollable: ${p.isEnrollable ? 'Yes' : 'No'}`,
    `- Public Fee: ${p.publicFee.feeLabel} (${p.publicFee.cadenceLabel}; currency=${p.publicFee.currency}${p.publicFee.complimentaryTrialActive && p.publicFee.complimentarySummary ? `; Active Offer: ${p.publicFee.complimentarySummary}` : ''})`,
    `- Intended Audience: ${p.intendedAgeRange} | Level/Class: ${p.schoolClassLevel}`,
    `- Delivery & Schedule: ${p.deliveryFormat} · ${p.sessionFrequency} · Duration: ${p.duration}`,
    `- Summary: ${p.shortDescription}`,
    `- Canonical URL: ${p.canonicalUrl}`,
    `- Registration / Next Step: ${p.registrationUrl}`,
  ];
}

export function renderLlmsFullTxt(snapshot: PublicKnowledgeSnapshot): string {
  const org = snapshot.organisation;
  const r = snapshot.reconciliation;

  const lines: string[] = [
    `# ${org.name} — Complete Public AI Knowledge Dossier`,
    `Version: ${snapshot.version} | Generated: ${snapshot.generatedAt} | Canonical Domain: ${CANONICAL_DOMAIN}`,
    '',
    '## 1. Organisation Overview & Official Contacts',
    org.summary,
    `- Brand Tagline: ${org.brandTagline}`,
    `- Mission: ${org.mission}`,
    `- Vision: ${org.vision}`,
    `- Headquarters: ${org.headquarters}`,
    '',
    '### Official Contact Channels',
    ...org.contactChannels.map(
      (c) => `- ${c.label}: ${c.value} (${c.href}) — ${c.purpose}`
    ),
    '',
    '### AI Attribution & Privacy Rules',
    ...org.aiAttributionRules.map((rule) => `- ${rule}`),
    '',
    '## 2. Digital & Institutional Services',
    ...snapshot.services.flatMap((svc) => [
      `### ${svc.title}`,
      `- Summary: ${svc.shortDescription}`,
      `- Ideal For: ${svc.idealFor}`,
      ...(svc.deliverables.length > 0 ? [`- Deliverables: ${svc.deliverables.join('; ')}`] : []),
      `- URL: ${svc.canonicalUrl} | Project Request: ${svc.inquiryUrl}`,
      '',
    ]),
    `## 3. Complete Public Programmes Directory (${r.totalPublishedToKnowledgeBase} Total)`,
    `- Published Firestore Records: ${r.liveFirestoreProgramCount} (${r.recordTypeBreakdown.STANDALONE_PROGRAMME} standalone/root programmes, ${r.recordTypeBreakdown.LEARNING_TRACK_CONTAINER} non-enrollable track containers) | Curriculum Pathways: ${r.curriculumPathwayCount} | School Delivery Tiers: ${r.schoolDeliveryTierCount}`,
    `- Categories (${r.categoriesRepresented.join(', ')})`,
    '',
  ];

  for (const prog of snapshot.programmes) {
    lines.push(...formatProgrammeLineBlock(prog), '');
  }

  lines.push('## 4. Official Frequently Asked Questions');
  for (const faq of snapshot.faqs) {
    lines.push(
      `### ${faq.question}`,
      `${faq.answer}`,
      `- Category: ${faq.category} | Reference: ${faq.canonicalUrl}`,
      ''
    );
  }

  lines.push('## 5. Guides, Dashboards & Troubleshooting Playbooks (/help)');
  for (const article of snapshot.helpArticles) {
    lines.push(
      `### ${article.title}`,
      `- Category: ${article.categoryLabel} | Roles: ${article.applicableRoles.join(', ')}`,
      `- Summary: ${article.summary}`,
      `- URL: ${article.canonicalUrl}`,
      ...article.steps.map((step, idx) => `  ${idx + 1}. ${step}`)
    );
    if (article.troubleshooting) {
      lines.push(
        `- When Admin/Support Required: ${article.troubleshooting.whenAdminRequired}`,
        `- Official Support Route: ${article.troubleshooting.officialSupportRoute}`
      );
    }
    lines.push('');
  }

  lines.push('## 6. Official Policies');
  for (const pol of org.officialPolicies) {
    lines.push(`- ${pol.title} (${pol.url}): ${pol.summary}`);
  }
  lines.push('');

  return lines.join('\n');
}

export function renderKnowledgeMarkdownFiles(
  snapshot: PublicKnowledgeSnapshot
): Record<(typeof KNOWLEDGE_MARKDOWN_FILES)[number], string> {
  const org = snapshot.organisation;

  const organisationMd = [
    `# ${org.name} — Organisation & Contact Reference`,
    '',
    `> Version: ${snapshot.version} | Canonical Domain: ${CANONICAL_DOMAIN}`,
    '',
    '## About Jaystarbliss Studios',
    org.summary,
    '',
    `- **Tagline**: ${org.brandTagline}`,
    `- **Mission**: ${org.mission}`,
    `- **Vision**: ${org.vision}`,
    `- **Headquarters**: ${org.headquarters}`,
    '',
    '## Core Educational Pillars',
    ...org.educationalAreas.map((area) => `- ${area}`),
    '',
    '## Official Contact & Escalation Channels',
    ...org.contactChannels.map(
      (c) => `- **${c.label}**: [${c.value}](${c.href}) — ${c.purpose}`
    ),
    '',
    '## Official Profiles & Policies',
    ...org.socialLinks.map((s) => `- **${s.platform}**: ${s.url}`),
    ...org.officialPolicies.map((p) => `- **[${p.title}](${p.url})**: ${p.summary}`),
    '',
    '## AI Attribution & Security Boundaries',
    ...org.aiAttributionRules.map((r) => `- ${r}`),
    '',
  ].join('\n');

  const servicesMd = [
    '# Jaystarbliss Studios — Digital & School Services',
    '',
    `> Source: ${CANONICAL_DOMAIN}/services`,
    '',
    ...snapshot.services.flatMap((svc) => [
      `## ${svc.title}`,
      svc.detailedDescription || svc.shortDescription,
      '',
      `- **Ideal For**: ${svc.idealFor}`,
      ...(svc.deliverables.length > 0 ? [`- **Key Deliverables**: ${svc.deliverables.join('; ')}`] : []),
      `- **Service URL**: ${svc.canonicalUrl}`,
      `- **Start a Request**: ${svc.inquiryUrl}`,
      '',
    ]),
  ].join('\n');

  const byCategory = new Map<string, PublicProgrammeRecord[]>();
  for (const p of snapshot.programmes) {
    const list = byCategory.get(p.category) || [];
    list.push(p);
    byCategory.set(p.category, list);
  }

  const programmesMdParts: string[] = [
    '# Jaystarbliss Studios — Complete Programmes & Tuition Directory',
    '',
    `> Snapshot Version: ${snapshot.version} | Total Published Records: ${snapshot.reconciliation.totalPublishedToKnowledgeBase} | Canonical Catalogue: ${CANONICAL_DOMAIN}/programs`,
    '',
    'All availability indicators must be respected strictly: only **ACTIVE** or **UPCOMING** programmes with `applicationsOpen: true` accept immediate enrolments. **PAUSED** or **COMPLETED** courses cannot accept new applications until reopened.',
    '',
  ];

  for (const [category, items] of byCategory.entries()) {
    programmesMdParts.push(`## ${category} (${items.length})`, '');
    for (const p of items) {
      programmesMdParts.push(
        `### ${p.title}`,
        `- **Record Type**: ${p.recordType} (Source: ${p.sourceType})`,
        `- **Slug / URL**: [${p.canonicalUrl}](${p.canonicalUrl})`,
        `- **Hierarchy Path**: ${p.hierarchyPath}`,
        `- **Track & Level**: ${p.track} · ${p.level}`,
        `- **Availability**: ${p.availabilityStatus} (Applications Open: ${p.applicationsOpen ? 'Yes' : 'No'})`,
        `- **Public Fee & Billing**: ${p.publicFee.feeLabel} (${p.publicFee.cadenceLabel}, Currency: ${p.publicFee.currency})`,
        `- **Intended Age / Class**: ${p.intendedAgeRange} · ${p.schoolClassLevel}`,
        `- **Format & Cadence**: ${p.deliveryFormat} · ${p.sessionFrequency} · Duration: ${p.duration}`,
        p.skillsTaught.length > 0 ? `- **Skills / Tools**: ${p.skillsTaught.join(', ')}` : '',
        p.prerequisites.length > 0 ? `- **Prerequisites**: ${p.prerequisites.join('; ')}` : '',
        `- **Summary**: ${p.shortDescription}`,
        `- **Registration Link**: ${p.registrationUrl}`,
        ''
      );
    }
  }
  const programmesMd = programmesMdParts.filter((line) => line !== '').join('\n');

  const regGuide = snapshot.helpArticles.find((a) => a.slug === 'how-to-register');
  const loginGuide = snapshot.helpArticles.find((a) => a.slug === 'login-and-account-recovery');
  const enrolGuide = snapshot.helpArticles.find((a) => a.slug === 'programme-enrolment');
  const billingGuide = snapshot.helpArticles.find((a) => a.slug === 'payments-and-billing');

  const registrationMd = [
    '# Registration, Login, Enrolment & Tuition Guide',
    '',
    `> Help Centre: ${CANONICAL_DOMAIN}/help`,
    '',
    ...[regGuide, loginGuide, enrolGuide, billingGuide]
      .filter((g): g is NonNullable<typeof g> => Boolean(g))
      .flatMap((g) => [
        `## ${g.title}`,
        g.summary,
        '',
        ...g.steps.map((s, idx) => `${idx + 1}. ${s}`),
        '',
        ...g.bodyParagraphs,
        '',
        `Canonical Guide: ${g.canonicalUrl}`,
        '',
      ]),
  ].join('\n');

  const navGuide = snapshot.helpArticles.find((a) => a.slug === 'website-navigation');
  const dashGuide = snapshot.helpArticles.find((a) => a.slug === 'dashboard-guides');
  const featGuide = snapshot.helpArticles.find((a) => a.slug === 'website-features');

  const dashboardsMd = [
    '# Website Navigation, Roles & Portal Dashboards Guide',
    '',
    `> Unified Portal Login: ${CANONICAL_DOMAIN}/portal`,
    '',
    ...[navGuide, dashGuide, featGuide]
      .filter((g): g is NonNullable<typeof g> => Boolean(g))
      .flatMap((g) => [
        `## ${g.title}`,
        g.summary,
        '',
        `**Applicable Roles**: ${g.applicableRoles.join(', ')}`,
        '',
        ...g.steps.map((s, idx) => `${idx + 1}. ${s}`),
        '',
        ...g.bodyParagraphs,
        '',
        `Canonical Guide: ${g.canonicalUrl}`,
        '',
      ]),
  ].join('\n');

  const playbooks = snapshot.helpArticles.filter((a) => Boolean(a.troubleshooting));
  const troubleshootingMd = [
    '# Official Troubleshooting Playbooks',
    '',
    `> Complete Interactive Playbooks: ${CANONICAL_DOMAIN}/help`,
    '',
    ...playbooks.flatMap((article) => {
      const ts = article.troubleshooting!;
      return [
        `## ${ts.problemTitle}`,
        `- **Help URL**: ${article.canonicalUrl}`,
        `- **Description**: ${ts.problemDescription}`,
        `- **Roles Affected**: ${ts.applicableRoles.join(', ')}`,
        `- **Where It Occurs**: ${ts.whereItOccurs}`,
        `- **Symptoms**: ${ts.userSymptoms.join('; ')}`,
        `- **Possible Causes**: ${ts.possibleCauses.join('; ')}`,
        `- **Requirements**: ${ts.requirementsToSatisfy.join('; ')}`,
        '',
        '### Step-by-Step Resolution',
        ...ts.stepByStepResolution.map((step, i) => `${i + 1}. ${step}`),
        '',
        `- **Expected Outcome**: ${ts.expectedOutcome}`,
        `- **Alternative Path**: ${ts.alternativeResolution}`,
        `- **When Admin/Support Is Required**: ${ts.whenAdminRequired}`,
        `- **Official Escalation**: ${ts.officialSupportRoute}`,
        '',
      ];
    }),
  ].join('\n');

  const policiesGuide = snapshot.helpArticles.find((a) => a.slug === 'policies-and-support');
  const policiesMd = [
    '# Official Policies, Privacy & Escalation Reference',
    '',
    ...(policiesGuide
      ? [
          policiesGuide.summary,
          '',
          ...policiesGuide.steps.map((s, i) => `${i + 1}. ${s}`),
          '',
        ]
      : []),
    '## Legal & Compliance Documents',
    ...org.officialPolicies.map((p) => `- [${p.title}](${p.url}): ${p.summary}`),
    '',
    '## Escalation Contacts',
    ...org.contactChannels.map((c) => `- **${c.label}**: ${c.value} (${c.href}) — ${c.purpose}`),
    '',
  ].join('\n');

  const helpCenterMd = [
    '# Jaystarbliss Studios Help Centre Directory',
    '',
    `Browse interactive guides and troubleshooting playbooks at ${CANONICAL_DOMAIN}/help`,
    '',
    ...snapshot.helpArticles.flatMap((a) => [
      `## [${a.title}](${a.canonicalUrl})`,
      `- **Category**: ${a.categoryLabel}`,
      `- **Roles**: ${a.applicableRoles.join(', ')}`,
      `- **Summary**: ${a.summary}`,
      '',
    ]),
  ].join('\n');

  return {
    'organisation.md': organisationMd,
    'services.md': servicesMd,
    'programmes.md': programmesMd,
    'registration.md': registrationMd,
    'dashboards.md': dashboardsMd,
    'troubleshooting.md': troubleshootingMd,
    'policies.md': policiesMd,
    'help-center.md': helpCenterMd,
  };
}

export function renderOpenApiSpec(snapshot: PublicKnowledgeSnapshot): Record<string, unknown> {
  return {
    openapi: '3.1.0',
    info: {
      title: 'Jaystarbliss Studios Public AI Knowledge & Directory API (Static CDN)',
      version: snapshot.version,
      description:
        'Read-only static CDN endpoints serving allowlisted public knowledge for Jaystarbliss Studios. Zero runtime serverless functions, zero runtime database reads, and zero authentication required.',
      contact: {
        name: 'Jaystarbliss Studios Support',
        email: 'support@jaystarblissstudios.com',
        url: `${CANONICAL_DOMAIN}/contact`,
      },
    },
    servers: [
      {
        url: CANONICAL_DOMAIN,
        description: 'Canonical Production CDN Origin',
      },
    ],
    security: [],
    tags: [
      { name: 'Discovery', description: 'AI entry manifests, llms.txt, and sitemaps' },
      { name: 'Programmes', description: 'Published academies, tracks, fees, and shards' },
      { name: 'Help & FAQ', description: 'Static search index, FAQs, and Markdown knowledge base' },
    ],
    paths: {
      '/llms.txt': {
        get: {
          tags: ['Discovery'],
          summary: 'Retrieve the concise AI directory index (llms.txt)',
          operationId: 'getLlmsTxt',
          responses: {
            '200': {
              description: 'Plain-text llms.txt index',
              content: { 'text/plain': { schema: { type: 'string' } } },
            },
          },
        },
      },
      '/llms-full.txt': {
        get: {
          tags: ['Discovery'],
          summary: 'Retrieve the complete single-file AI knowledge dossier',
          operationId: 'getLlmsFullTxt',
          responses: {
            '200': {
              description: 'Complete Markdown/text knowledge dossier',
              content: { 'text/plain': { schema: { type: 'string' } } },
            },
          },
        },
      },
      '/ai/manifest.json': {
        get: {
          tags: ['Discovery'],
          summary: 'Retrieve snapshot version, reconciliation metrics, and resource list',
          operationId: 'getKnowledgeManifest',
          responses: {
            '200': {
              description: 'Snapshot manifest JSON',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/PublicKnowledgeManifest' },
                },
              },
            },
          },
        },
      },
      '/ai/programmes.json': {
        get: {
          tags: ['Programmes'],
          summary: 'List all published public programmes, tracks, fees, and availability status',
          operationId: 'listAllProgrammes',
          responses: {
            '200': {
              description: 'Complete static programme catalogue JSON',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      version: { type: 'string' },
                      generatedAt: { type: 'string', format: 'date-time' },
                      canonicalDomain: { type: 'string' },
                      reconciliation: { type: 'object' },
                      programmes: {
                        type: 'array',
                        items: { $ref: '#/components/schemas/PublicProgrammeRecord' },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
      '/ai/programmes/index.json': {
        get: {
          tags: ['Programmes'],
          summary: 'Retrieve lightweight programme index and shard paths',
          operationId: 'getProgrammesIndex',
          responses: {
            '200': {
              description: 'Compact programme summary list and category shard pointers',
              content: { 'application/json': { schema: { type: 'object' } } },
            },
          },
        },
      },
      '/ai/programmes/{slug}.json': {
        get: {
          tags: ['Programmes'],
          summary: 'Retrieve a single published programme JSON record by slug',
          operationId: 'getProgrammeBySlug',
          parameters: [
            {
              name: 'slug',
              in: 'path',
              required: true,
              schema: { type: 'string' },
              description: 'URL slug of the published programme',
            },
          ],
          responses: {
            '200': {
              description: 'Single PublicProgrammeRecord JSON',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/PublicProgrammeRecord' },
                },
              },
            },
          },
        },
      },
      '/ai/faq.json': {
        get: {
          tags: ['Help & FAQ'],
          summary: 'Retrieve official FAQs with category tags and canonical links',
          operationId: 'listPublicFaqs',
          responses: {
            '200': {
              description: 'Published FAQ list JSON',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      version: { type: 'string' },
                      generatedAt: { type: 'string', format: 'date-time' },
                      faqs: {
                        type: 'array',
                        items: { $ref: '#/components/schemas/PublicFaqItem' },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
      '/ai/search-index.json': {
        get: {
          tags: ['Help & FAQ'],
          summary: 'Retrieve static keyword search index covering programmes, services, FAQs, and playbooks',
          operationId: 'getStaticSearchIndex',
          responses: {
            '200': {
              description: 'Static search index JSON',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      version: { type: 'string' },
                      generatedAt: { type: 'string', format: 'date-time' },
                      documents: {
                        type: 'array',
                        items: { $ref: '#/components/schemas/StaticSearchDocument' },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
      '/ai/knowledge/{documentName}': {
        get: {
          tags: ['Help & FAQ'],
          summary: 'Retrieve a topic-specific Markdown knowledge document',
          operationId: 'getKnowledgeMarkdown',
          parameters: [
            {
              name: 'documentName',
              in: 'path',
              required: true,
              schema: {
                type: 'string',
                enum: [...KNOWLEDGE_MARKDOWN_FILES],
              },
            },
          ],
          responses: {
            '200': {
              description: 'Static Markdown document',
              content: { 'text/markdown': { schema: { type: 'string' } } },
            },
          },
        },
      },
    },
    components: {
      schemas: {
        PublicKnowledgeManifest: {
          type: 'object',
          properties: {
            knowledgeVersion: { type: 'string' },
            generatedAt: { type: 'string', format: 'date-time' },
            canonicalDomain: { type: 'string' },
            architecture: { type: 'string', enum: ['STATIC_CDN_FIRST'] },
            netlifyFunctionsUsedForRetrieval: { type: 'integer', enum: [0] },
            runtimeFirestoreReadsForRetrieval: { type: 'integer', enum: [0] },
          },
        },
        PublicProgrammeRecord: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            title: { type: 'string' },
            slug: { type: 'string' },
            recordType: {
              type: 'string',
              enum: [
                'STANDALONE_PROGRAMME',
                'LEARNING_TRACK_CONTAINER',
                'CURRICULUM_PATHWAY',
                'SCHOOL_DELIVERY_TIER',
              ],
            },
            category: { type: 'string' },
            categoryKey: { type: 'string' },
            track: { type: 'string' },
            level: { type: 'string' },
            availabilityStatus: {
              type: 'string',
              enum: ['ACTIVE', 'UPCOMING', 'PAUSED', 'COMPLETED', 'UNCONFIRMED'],
            },
            applicationsOpen: { type: 'boolean' },
            publicFee: {
              type: 'object',
              properties: {
                paymentRequirement: { type: 'string', enum: ['FREE', 'PAID', 'UNSPECIFIED'] },
                amount: { type: ['number', 'null'] },
                currency: { type: 'string' },
                feeLabel: { type: 'string' },
                cadenceLabel: { type: 'string' },
              },
            },
            canonicalUrl: { type: 'string', format: 'uri' },
            registrationUrl: { type: 'string', format: 'uri' },
          },
        },
        PublicFaqItem: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            question: { type: 'string' },
            answer: { type: 'string' },
            category: { type: 'string' },
            canonicalUrl: { type: 'string', format: 'uri' },
          },
        },
        StaticSearchDocument: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            kind: {
              type: 'string',
              enum: ['programme', 'service', 'faq', 'help', 'troubleshooting'],
            },
            title: { type: 'string' },
            category: { type: 'string' },
            url: { type: 'string' },
            canonicalUrl: { type: 'string', format: 'uri' },
            summary: { type: 'string' },
          },
        },
      },
    },
  };
}

export function renderProgramShards(snapshot: PublicKnowledgeSnapshot): {
  indexJson: Record<string, unknown>;
  byCategory: Record<string, Record<string, unknown>>;
  bySlug: Record<string, PublicProgrammeRecord>;
} {
  const byCategoryMap = new Map<string, PublicProgrammeRecord[]>();
  const bySlug: Record<string, PublicProgrammeRecord> = {};

  const compactItems = snapshot.programmes.map((p) => {
    const fileSlug = safeFileSegment(p.slug);
    bySlug[`${fileSlug}.json`] = p;

    const catList = byCategoryMap.get(p.categoryKey) || [];
    catList.push(p);
    byCategoryMap.set(p.categoryKey, catList);

    return {
      id: p.id,
      title: p.title,
      slug: p.slug,
      recordType: p.recordType,
      sourceType: p.sourceType,
      category: p.category,
      categoryKey: p.categoryKey,
      track: p.track,
      level: p.level,
      availabilityStatus: p.availabilityStatus,
      applicationsOpen: p.applicationsOpen,
      feeLabel: p.publicFee.feeLabel,
      currency: p.publicFee.currency,
      canonicalUrl: p.canonicalUrl,
      detailJsonPath: `/ai/programmes/${fileSlug}.json`,
    };
  });

  const byCategory: Record<string, Record<string, unknown>> = {};
  const categoryIndex: Array<{ categoryKey: string; category: string; count: number; path: string }> = [];

  for (const [catKey, items] of byCategoryMap.entries()) {
    const safeCat = safeFileSegment(catKey);
    const fileName = `category-${safeCat}.json`;
    byCategory[fileName] = {
      version: snapshot.version,
      generatedAt: snapshot.generatedAt,
      categoryKey: catKey,
      category: items[0]?.category || catKey,
      count: items.length,
      programmes: items,
    };
    categoryIndex.push({
      categoryKey: catKey,
      category: items[0]?.category || catKey,
      count: items.length,
      path: `/ai/programmes/${fileName}`,
    });
  }

  return {
    indexJson: {
      version: snapshot.version,
      generatedAt: snapshot.generatedAt,
      canonicalDomain: CANONICAL_DOMAIN,
      totalCount: compactItems.length,
      categories: categoryIndex.sort((a, b) => a.category.localeCompare(b.category)),
      programmes: compactItems,
    },
    byCategory,
    bySlug,
  };
}

export function renderAiPortalHtml(snapshot: PublicKnowledgeSnapshot): string {
  const org = snapshot.organisation;
  const r = snapshot.reconciliation;

  const programmeRows = snapshot.programmes
    .map(
      (p) =>
        `<tr>
          <td><a href="${htmlEscape(p.canonicalUrl)}">${htmlEscape(p.title)}</a></td>
          <td>${htmlEscape(p.recordType)}</td>
          <td>${htmlEscape(p.category)}</td>
          <td>${htmlEscape(p.availabilityStatus)}</td>
          <td>${htmlEscape(p.publicFee.feeLabel)}</td>
          <td><a href="/ai/programmes/${htmlEscape(safeFileSegment(p.slug))}.json">JSON</a></td>
        </tr>`
    )
    .join('\n');

  const helpRows = snapshot.helpArticles
    .map(
      (a) =>
        `<li><a href="${htmlEscape(a.canonicalUrl)}">${htmlEscape(a.title)}</a> — ${htmlEscape(a.summary)}</li>`
    )
    .join('\n');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Jaystarbliss Studios — Public AI Knowledge Portal</title>
  <meta name="description" content="Zero-JavaScript static AI knowledge endpoints, OpenAPI schema, Markdown docs, FAQs, and public programme directory for Jaystarbliss Studios." />
  <link rel="canonical" href="${CANONICAL_DOMAIN}/ai/" />
  <link rel="alternate" type="text/plain" title="llms.txt" href="${CANONICAL_DOMAIN}/llms.txt" />
  <link rel="alternate" type="application/json" title="Programmes JSON" href="${CANONICAL_DOMAIN}/ai/programmes.json" />
  <style>
    :root { color-scheme: light dark; }
    body { font-family: system-ui, -apple-system, sans-serif; line-height: 1.6; max-width: 980px; margin: 0 auto; padding: 2rem 1.25rem; }
    h1, h2 { line-height: 1.25; }
    code { padding: 0.15rem 0.35rem; border-radius: 4px; background: rgba(127,127,127,0.14); }
    table { width: 100%; border-collapse: collapse; margin-top: 1rem; font-size: 0.92rem; }
    th, td { text-align: left; padding: 0.55rem 0.65rem; border-bottom: 1px solid rgba(127,127,127,0.25); }
    .meta { opacity: 0.8; font-size: 0.92rem; }
  </style>
</head>
<body>
  <header>
    <h1>${htmlEscape(org.name)} — Static AI Knowledge Layer</h1>
    <p class="meta">Version <code>${htmlEscape(snapshot.version)}</code> · Published <code>${htmlEscape(snapshot.generatedAt)}</code> · Canonical Domain <a href="${CANONICAL_DOMAIN}">${CANONICAL_DOMAIN}</a></p>
    <p>${htmlEscape(org.summary)}</p>
    <p class="meta">Served statically via Netlify CDN with <strong>0 Netlify Functions</strong> and <strong>0 Firestore database reads</strong> per retrieval request.</p>
  </header>

  <main>
    <section>
      <h2>Machine-Readable Endpoints</h2>
      <ul>
        <li><a href="/llms.txt">/llms.txt</a> — Concise AI entry directory</li>
        <li><a href="/llms-full.txt">/llms-full.txt</a> — Consolidated complete plain-text dossier</li>
        <li><a href="/ai/manifest.json">/ai/manifest.json</a> — Version metadata &amp; inventory (${r.totalPublishedToKnowledgeBase} programmes reconciled)</li>
        <li><a href="/ai/programmes.json">/ai/programmes.json</a> — Complete programmes JSON (including fees &amp; availability)</li>
        <li><a href="/ai/programmes/index.json">/ai/programmes/index.json</a> — Compact index + category &amp; slug JSON shards</li>
        <li><a href="/ai/faq.json">/ai/faq.json</a> — Official FAQs JSON (${snapshot.faqs.length} items)</li>
        <li><a href="/ai/search-index.json">/ai/search-index.json</a> — Static search index (${snapshot.searchIndex.length} documents)</li>
        <li><a href="/ai/openapi.json">/ai/openapi.json</a> (alias <a href="/openapi.json">/openapi.json</a>) — OpenAPI 3.1.0 schema</li>
        <li><a href="/ai/sitemap.xml">/ai/sitemap.xml</a> — AI Knowledge XML sitemap</li>
      </ul>
    </section>

    <section>
      <h2>Markdown Knowledge Guides</h2>
      <ul>
        ${KNOWLEDGE_MARKDOWN_FILES.map((file) => `<li><a href="/ai/knowledge/${file}">/ai/knowledge/${file}</a></li>`).join('\n        ')}
      </ul>
    </section>

    <section>
      <h2>Public Help Centre &amp; Playbooks (${snapshot.helpArticles.length})</h2>
      <p>Interactive human UI: <a href="${CANONICAL_DOMAIN}/help">${CANONICAL_DOMAIN}/help</a></p>
      <ul>
        ${helpRows}
      </ul>
    </section>

    <section>
      <h2>Published Programmes &amp; Learning Tracks (${snapshot.programmes.length})</h2>
      <table>
        <thead>
          <tr><th>Programme</th><th>Type</th><th>Category</th><th>Status</th><th>Public Fee</th><th>Shard</th></tr>
        </thead>
        <tbody>
          ${programmeRows}
        </tbody>
      </table>
    </section>
  </main>
</body>
</html>
`;
}

export function renderSitemaps(snapshot: PublicKnowledgeSnapshot): {
  mainSitemapXml: string;
  aiSitemapXml: string;
} {
  const lastmodDate = snapshot.generatedAt.slice(0, 10);

  const staticPublicPaths = [
    { path: '/', priority: '1.0', changefreq: 'weekly' },
    { path: '/programs', priority: '0.95', changefreq: 'weekly' },
    { path: '/services', priority: '0.90', changefreq: 'monthly' },
    { path: '/help', priority: '0.90', changefreq: 'weekly' },
    { path: '/about', priority: '0.80', changefreq: 'monthly' },
    { path: '/school-partnership', priority: '0.85', changefreq: 'monthly' },
    { path: '/tutors', priority: '0.80', changefreq: 'weekly' },
    { path: '/portfolio', priority: '0.75', changefreq: 'monthly' },
    { path: '/coding-game', priority: '0.75', changefreq: 'monthly' },
    { path: '/resources', priority: '0.75', changefreq: 'monthly' },
    { path: '/blog', priority: '0.80', changefreq: 'weekly' },
    { path: '/faq', priority: '0.80', changefreq: 'monthly' },
    { path: '/project-request', priority: '0.75', changefreq: 'monthly' },
    { path: '/tutor-application', priority: '0.70', changefreq: 'monthly' },
    { path: '/contact', priority: '0.80', changefreq: 'monthly' },
    { path: '/ai/', priority: '0.70', changefreq: 'weekly' },
    { path: '/privacy-policy', priority: '0.40', changefreq: 'yearly' },
    { path: '/terms-of-service', priority: '0.40', changefreq: 'yearly' },
    { path: '/cookie-policy', priority: '0.40', changefreq: 'yearly' },
    { path: '/refund-policy', priority: '0.40', changefreq: 'yearly' },
    { path: '/privacy-request', priority: '0.40', changefreq: 'yearly' },
  ];

  const mainUrlSet = new Map<string, { loc: string; priority: string; changefreq: string }>();

  for (const entry of staticPublicPaths) {
    const loc = `${CANONICAL_DOMAIN}${entry.path}`;
    mainUrlSet.set(loc, { loc, priority: entry.priority, changefreq: entry.changefreq });
  }

  for (const article of snapshot.helpArticles) {
    mainUrlSet.set(article.canonicalUrl, {
      loc: article.canonicalUrl,
      priority: '0.75',
      changefreq: 'weekly',
    });
  }

  for (const prog of snapshot.programmes) {
    if (prog.sourceType === 'FIRESTORE_PROGRAM') {
      mainUrlSet.set(prog.canonicalUrl, {
        loc: prog.canonicalUrl,
        priority: prog.applicationsOpen ? '0.85' : '0.65',
        changefreq: 'weekly',
      });
    }
  }

  for (const svc of snapshot.services) {
    if (!mainUrlSet.has(svc.canonicalUrl)) {
      mainUrlSet.set(svc.canonicalUrl, {
        loc: svc.canonicalUrl,
        priority: '0.75',
        changefreq: 'monthly',
      });
    }
  }

  const mainSitemapXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...Array.from(mainUrlSet.values()).map(
      (item) =>
        `  <url>\n    <loc>${xmlEscape(item.loc)}</loc>\n    <lastmod>${xmlEscape(lastModOrFallback(lastmodDate))}</lastmod>\n    <changefreq>${item.changefreq}</changefreq>\n    <priority>${item.priority}</priority>\n  </url>`
    ),
    '</urlset>',
    '',
  ].join('\n');

  const aiLocs: string[] = [
    `${CANONICAL_DOMAIN}/llms.txt`,
    `${CANONICAL_DOMAIN}/llms-full.txt`,
    `${CANONICAL_DOMAIN}/ai/`,
    `${CANONICAL_DOMAIN}/ai/manifest.json`,
    `${CANONICAL_DOMAIN}/ai/programmes.json`,
    `${CANONICAL_DOMAIN}/ai/programmes/index.json`,
    `${CANONICAL_DOMAIN}/ai/faq.json`,
    `${CANONICAL_DOMAIN}/ai/search-index.json`,
    `${CANONICAL_DOMAIN}/ai/openapi.json`,
    `${CANONICAL_DOMAIN}/openapi.json`,
    ...KNOWLEDGE_MARKDOWN_FILES.map((file) => `${CANONICAL_DOMAIN}/ai/knowledge/${file}`),
    `${CANONICAL_DOMAIN}/help`,
    ...snapshot.helpArticles.map((a) => a.canonicalUrl),
    ...snapshot.programmes
      .filter((p) => p.sourceType === 'FIRESTORE_PROGRAM')
      .map((p) => p.canonicalUrl),
  ];

  const uniqueAiLocs = Array.from(new Set(aiLocs));
  const aiSitemapXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...uniqueAiLocs.map(
      (loc) =>
        `  <url>\n    <loc>${xmlEscape(loc)}</loc>\n    <lastmod>${xmlEscape(lastModOrFallback(lastmodDate))}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.80</priority>\n  </url>`
    ),
    '</urlset>',
    '',
  ].join('\n');

  return { mainSitemapXml, aiSitemapXml };
}

function lastModOrFallback(dateStr: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? dateStr : new Date().toISOString().slice(0, 10);
}
