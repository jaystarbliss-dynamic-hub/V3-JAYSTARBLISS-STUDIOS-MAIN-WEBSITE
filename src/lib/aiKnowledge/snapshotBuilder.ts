import { LEARNING_SCHOOLS, SCHOOL_DELIVERY_TIERS } from '../../data/learningEcosystem.ts';
import {
  OFFICIAL_ORGANISATION_INFO,
  buildOfficialFaqs,
  buildOfficialHelpArticles,
} from './officialRegistry.ts';
import {
  CANONICAL_DOMAIN,
  isRecordPubliclyVisible,
  projectPublicProgramme,
  projectPublicService,
  slugifyPublic,
  stripHtmlToPlainText,
} from './sanitize.ts';
import { buildStaticSearchIndex } from './search.ts';
import type {
  ProgrammeReconciliationReport,
  PublicFaqItem,
  PublicKnowledgeSnapshot,
  PublicProgrammeRecord,
  PublicServiceRecord,
} from './types.ts';
import type { FetchedRawPublicDoc } from './firestorePublicFetch.ts';

function buildEcosystemPathwayProgrammes(
  existingSlugs: Set<string>,
  updatedIso: string
): PublicProgrammeRecord[] {
  const out: PublicProgrammeRecord[] = [];

  for (const school of LEARNING_SCHOOLS) {
    const schoolCategoryKey =
      school.id === 'tech-programming' || school.id === 'digital-literacy'
        ? 'technology'
        : school.id === 'creative-design'
        ? 'design-graphics'
        : school.id === 'music-performing-arts'
        ? 'music'
        : school.id === 'academic-excellence'
        ? 'academics'
        : school.slug;

    for (const pathway of school.pathways) {
      const slug = `track-${school.slug}-${pathway.id}`;
      if (existingSlugs.has(slug.toLowerCase())) continue;

      const skills = Array.from(
        new Set(pathway.levels.flatMap((lvl) => lvl.topics || []))
      ).slice(0, 24);
      const outcomes = pathway.levels
        .map((lvl) => `${lvl.level}: ${lvl.title}${lvl.outcome ? ` — ${lvl.outcome}` : ''}`)
        .slice(0, 20);
      const levelList = pathway.levels.map((l) => `${l.level} (${l.title})`).join(' -> ');

      out.push({
        id: `ecosystem-${school.id}-${pathway.id}`,
        title: `${school.name}: ${pathway.title}`,
        slug,
        recordType: 'CURRICULUM_PATHWAY',
        category: school.name,
        categoryKey: schoolCategoryKey,
        track: pathway.title,
        level: levelList || 'Progressive Multi-Level Track',
        stage: null,
        hierarchyPath: `${school.name} > ${pathway.title}`,
        nodeType: 'HYBRID',
        isEnrollable: true,
        shortDescription: stripHtmlToPlainText(pathway.description, 400),
        detailedDescription: `${stripHtmlToPlainText(pathway.description, 900)} Levels covered: ${levelList}. Stages framework spans Discover, Build, Apply, Create, and Master.`,
        skillsTaught: skills,
        learningOutcomes: outcomes,
        intendedAgeRange: stripHtmlToPlainText(pathway.ageRange, 120) || 'All Ages',
        schoolClassLevel: stripHtmlToPlainText(pathway.ageRange, 120) || 'All Ages',
        prerequisites: ['Matched to learner age and diagnostic starting level during admission'],
        duration: 'Multi-level progressive track (termly or modular progression)',
        sessionFrequency: '1–3 sessions weekly (Public Group, Private Mentorship, or School Cohort)',
        deliveryFormat: 'Live Interactive Online & Physical Lagos / Partner School Options',
        deliveryOptions: ['Public Group Cohort', '1-on-1 Private Mentorship', 'Partner School Cohort'],
        publicFee: {
          paymentRequirement: 'UNSPECIFIED',
          amount: null,
          currency: 'NGN',
          billingType: 'UNSPECIFIED',
          billingInterval: null,
          setupFee: null,
          feeLabel: 'See specific course page or request admissions quote',
          cadenceLabel: 'Varies by chosen stage and delivery mode (Group, 1-on-1, or School)',
          complimentaryTrialActive: false,
          complimentarySummary: null,
        },
        schedule: 'Flexible weekday afternoons, evenings, and Saturday cohorts',
        location: 'Live Interactive Online & Lagos, Nigeria HQ',
        registrationRequirements: [
          'Select this academy track on /programs or /register and complete learner placement.',
        ],
        registrationUrl: `${CANONICAL_DOMAIN}/register`,
        canonicalUrl: `${CANONICAL_DOMAIN}/programs?school=${encodeURIComponent(school.slug)}#school-hub`,
        availabilityStatus: 'ACTIVE',
        applicationsOpen: true,
        faqs: [],
        updatedAt: updatedIso,
        sourceType: 'ECOSYSTEM_TRACK',
      });
    }
  }

  for (const tier of SCHOOL_DELIVERY_TIERS) {
    out.push({
      id: `school-tier-${tier.id}`,
      title: `Partner School Delivery — ${tier.name} (${tier.badge})`,
      slug: `school-partnership-${tier.id}`,
      recordType: 'SCHOOL_DELIVERY_TIER',
      category: 'School Partnerships',
      categoryKey: 'school-partnerships',
      track: 'Institutional School Coding & Tech Integration',
      level: `Tier ${tier.tier}`,
      stage: tier.tier,
      hierarchyPath: `School Partnerships > ${tier.name}`,
      nodeType: 'ENROLLABLE',
      isEnrollable: true,
      shortDescription: stripHtmlToPlainText(tier.description, 400),
      detailedDescription: `${tier.description} Ideal for: ${tier.idealFor.join('; ')}. Sample structure: ${tier.sampleSchedule.structure}.`,
      skillsTaught: tier.idealFor,
      learningOutcomes: tier.features,
      intendedAgeRange: 'Primary & Secondary Grades 1–12',
      schoolClassLevel: 'Primary 1–6 & Secondary JSS1–SSS3',
      prerequisites: ['Accredited partner school application submitted by authorised school staff'],
      duration: 'Academic Term / Year Partnership',
      sessionFrequency: `${tier.frequency} · ${tier.duration}`,
      deliveryFormat: 'On-Site Certified Instructor Deployment or Live Interactive School Lab',
      deliveryOptions: ['Partner School Cohort'],
      publicFee: {
        paymentRequirement: 'UNSPECIFIED',
        amount: null,
        currency: 'NGN',
        billingType: 'RECURRING',
        billingInterval: 'quarterly',
        setupFee: null,
        feeLabel: 'Custom Institutional Partnership Proposal',
        cadenceLabel: 'Termly school partnership agreement',
        complimentaryTrialActive: false,
        complimentarySummary: null,
      },
      schedule: `${tier.sampleSchedule.days.join(', ')} (${tier.sampleSchedule.structure})`,
      location: 'On-site Partner School Premises or Online Lab',
      registrationRequirements: [
        'Submit institutional application at https://jaystarblissstudios.com/school-partnership',
      ],
      registrationUrl: `${CANONICAL_DOMAIN}/school-partnership`,
      canonicalUrl: `${CANONICAL_DOMAIN}/school-partnership`,
      availabilityStatus: 'ACTIVE',
      applicationsOpen: true,
      faqs: [],
      updatedAt: updatedIso,
      sourceType: 'SCHOOL_DELIVERY_TIER',
    });
  }

  return out;
}

const DEFAULT_FALLBACK_SERVICES: PublicServiceRecord[] = [
  {
    id: 'svc-web-engineering',
    title: 'Web Applications & Digital Platform Engineering',
    slug: 'web-applications-and-digital-platforms',
    shortDescription:
      'Custom websites, interactive web platforms, and full-stack software built for growing businesses and institutions.',
    detailedDescription:
      'End-to-end architecture, UI implementation, database modelling, and deployment for marketing sites, SaaS tools, and custom operational portals.',
    deliverables: [
      'Responsive modern web applications',
      'Secure authentication and role-scoped portals',
      'Cloud database integration and API workflows',
    ],
    idealFor: 'Startups, SMEs, and educational organisations',
    canonicalUrl: `${CANONICAL_DOMAIN}/services`,
    inquiryUrl: `${CANONICAL_DOMAIN}/project-request`,
    updatedAt: '',
  },
  {
    id: 'svc-school-systems',
    title: 'School Portals & Coding Lab Integration',
    slug: 'school-portals-and-coding-labs',
    shortDescription:
      'Complete digital curriculum integration, coding clubs, examination tooling, and school administration portals.',
    detailedDescription:
      'Equips partner schools with structured coding, digital literacy, creative arts, and music curricula alongside attendance, examination, and parent reporting portals.',
    deliverables: [
      'Foundation, Development, and Intensive instructional tiers',
      'Certified instructor deployment',
      'School Admin Portal (/portal/school) access',
    ],
    idealFor: 'Primary and Secondary Schools',
    canonicalUrl: `${CANONICAL_DOMAIN}/school-partnership`,
    inquiryUrl: `${CANONICAL_DOMAIN}/school-partnership`,
    updatedAt: '',
  },
  {
    id: 'svc-brand-uiux',
    title: 'Brand Identity, Graphic Design & UI/UX Systems',
    slug: 'brand-identity-and-ui-ux-design',
    shortDescription:
      'Cohesive visual identity systems, marketing collateral, product interfaces, and design guidelines.',
    detailedDescription:
      'Human-centred digital interfaces, typography systems, brand identity kits, and digital/print creative deliverables tailored for clarity and trust.',
    deliverables: [
      'Logo and brand style guidelines',
      'Figma web/mobile UI prototypes',
      'Campaign graphics and presentation decks',
    ],
    idealFor: 'Businesses, founders, creators, and institutions',
    canonicalUrl: `${CANONICAL_DOMAIN}/services`,
    inquiryUrl: `${CANONICAL_DOMAIN}/project-request`,
    updatedAt: '',
  },
];

export interface BuildSnapshotInputs {
  rawPrograms: FetchedRawPublicDoc[];
  rawServices?: FetchedRawPublicDoc[];
  rawFaqs?: FetchedRawPublicDoc[];
  rawGlobalSettings?: Record<string, unknown> | null;
  generatedAtIso?: string;
  version?: string;
  nowMs?: number;
}

export function buildPublicKnowledgeSnapshot(
  inputs: BuildSnapshotInputs
): PublicKnowledgeSnapshot {
  const generatedAt = inputs.generatedAtIso || new Date().toISOString();
  const nowMs = inputs.nowMs ?? Date.parse(generatedAt);
  const version = inputs.version || `jbs-kb-${generatedAt.slice(0, 10)}`;

  // 1. Project live Firestore programmes strictly via allowlist
  const rawProgramMap = new Map<string, Record<string, unknown>>();
  for (const item of inputs.rawPrograms) {
    rawProgramMap.set(item.id, item.data);
  }

  const omittedRecords: ProgrammeReconciliationReport['omittedRecords'] = [];
  const firestoreProgrammes: PublicProgrammeRecord[] = [];
  const seenProgramSlugs = new Set<string>();

  for (const item of inputs.rawPrograms) {
    const visibility = isRecordPubliclyVisible(item.data);
    if (!visibility.visible) {
      omittedRecords.push({
        id: item.id,
        title: '[omitted unpublished record]',
        reason: visibility.omitReason || 'UNPUBLISHED_FLAG',
      });
      continue;
    }
    const projected = projectPublicProgramme(
      item.id,
      item.data,
      rawProgramMap,
      generatedAt,
      nowMs
    );
    if (!projected) {
      omittedRecords.push({
        id: item.id,
        title: '[omitted invalid record]',
        reason: 'INVALID_SCHEMA',
      });
      continue;
    }
    firestoreProgrammes.push(projected);
    seenProgramSlugs.add(projected.slug.toLowerCase());
  }

  // Deterministic ordering for reproducible builds
  firestoreProgrammes.sort((a, b) => a.hierarchyPath.localeCompare(b.hierarchyPath));

  // 2. Append structured ecosystem pathways & school tiers
  const ecosystemProgrammes = buildEcosystemPathwayProgrammes(seenProgramSlugs, generatedAt);
  const allProgrammes = [...firestoreProgrammes, ...ecosystemProgrammes];

  // 3. Project published services (fallback to curated defaults only if zero live records supplied)
  const projectedServices: PublicServiceRecord[] = [];
  for (const svc of inputs.rawServices || []) {
    const projected = projectPublicService(svc.id, svc.data, generatedAt);
    if (projected) projectedServices.push(projected);
  }
  const services =
    projectedServices.length > 0
      ? projectedServices.sort((a, b) => a.title.localeCompare(b.title))
      : DEFAULT_FALLBACK_SERVICES.map((s) => ({ ...s, updatedAt: generatedAt }));

  // 4. Merge base FAQs with any published Firestore FAQs (deduplicated by question)
  const baseFaqs = buildOfficialFaqs(generatedAt);
  const faqByQuestion = new Map<string, PublicFaqItem>(
    baseFaqs.map((f) => [f.question.trim().toLowerCase(), f])
  );
  for (const rawFaq of inputs.rawFaqs || []) {
    if (!isRecordPubliclyVisible(rawFaq.data).visible) continue;
    const question = stripHtmlToPlainText(rawFaq.data.question || rawFaq.data.title, 220);
    const answer = stripHtmlToPlainText(rawFaq.data.answer || rawFaq.data.description, 1000);
    if (!question || !answer) continue;
    const key = question.toLowerCase();
    if (!faqByQuestion.has(key)) {
      const slug = `faq-${slugifyPublic(question).slice(0, 60) || rawFaq.id}`;
      faqByQuestion.set(key, {
        id: `faq-db-${rawFaq.id}`,
        question,
        answer,
        category: stripHtmlToPlainText(rawFaq.data.category || 'General', 80),
        slug,
        relatedUrls: [`${CANONICAL_DOMAIN}/faq`],
        canonicalUrl: `${CANONICAL_DOMAIN}/faq#${encodeURIComponent(slug)}`,
        updatedAt: generatedAt,
      });
    }
  }
  const faqs = Array.from(faqByQuestion.values());

  // 5. Merge safe public contact overrides if global settings provided (only explicitly allowlisted fields!)
  const org = {
    ...OFFICIAL_ORGANISATION_INFO,
    contactChannels: OFFICIAL_ORGANISATION_INFO.contactChannels.map((ch) => ({ ...ch })),
  };
  const gs = inputs.rawGlobalSettings;
  if (gs && typeof gs === 'object') {
    const publicEmail = stripHtmlToPlainText(gs.supportEmail || gs.contactEmail, 120);
    if (publicEmail && publicEmail.includes('@') && !publicEmail.includes('name.ng')) {
      const ch = org.contactChannels.find((c) => c.label === 'General & Support Email');
      if (ch) {
        ch.value = publicEmail;
        ch.href = `mailto:${publicEmail}`;
      }
    }
  }

  // 6. Help articles & structured troubleshooting playbooks
  const helpArticles = buildOfficialHelpArticles(generatedAt);

  // 7. Reconciliation report
  const categoriesSet = new Set(allProgrammes.map((p) => p.category));
  const tracksSet = new Set(allProgrammes.map((p) => `${p.category}::${p.track}`));
  const recordTypeBreakdown = {
    STANDALONE_PROGRAMME: allProgrammes.filter((p) => p.recordType === 'STANDALONE_PROGRAMME').length,
    LEARNING_TRACK_CONTAINER: allProgrammes.filter((p) => p.recordType === 'LEARNING_TRACK_CONTAINER').length,
    CURRICULUM_PATHWAY: allProgrammes.filter((p) => p.recordType === 'CURRICULUM_PATHWAY').length,
    SCHOOL_DELIVERY_TIER: allProgrammes.filter((p) => p.recordType === 'SCHOOL_DELIVERY_TIER').length,
  };
  const reconciliation: ProgrammeReconciliationReport = {
    generatedAt,
    totalPublicProgramsDiscovered:
      firestoreProgrammes.length + ecosystemProgrammes.length,
    totalEnrollablePrograms: allProgrammes.filter((p) => p.isEnrollable).length,
    totalCategoryRoots: categoriesSet.size,
    totalLearningTracks: tracksSet.size,
    totalPublishedToKnowledgeBase: allProgrammes.length,
    liveFirestoreProgramCount: firestoreProgrammes.length,
    ecosystemPathwayCount: ecosystemProgrammes.length,
    curriculumPathwayCount: recordTypeBreakdown.CURRICULUM_PATHWAY,
    schoolDeliveryTierCount: recordTypeBreakdown.SCHOOL_DELIVERY_TIER,
    recordTypeBreakdown,
    omittedRecords,
    categoriesRepresented: Array.from(categoriesSet).sort(),
  };

  // 8. Static search index
  const searchIndex = buildStaticSearchIndex({
    programmes: allProgrammes,
    services,
    faqs,
    helpArticles,
  });

  return {
    version,
    generatedAt,
    canonicalDomain: CANONICAL_DOMAIN,
    organisation: org,
    reconciliation,
    programmes: allProgrammes,
    services,
    faqs,
    helpArticles,
    searchIndex,
  };
}
