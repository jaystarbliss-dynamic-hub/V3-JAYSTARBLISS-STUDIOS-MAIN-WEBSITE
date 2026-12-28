export type PublicKnowledgeVersion = string;

export type PublicAvailabilityStatus =
  | 'ACTIVE'
  | 'UPCOMING'
  | 'PAUSED'
  | 'COMPLETED'
  | 'UNCONFIRMED';

export type HelpCategoryId =
  | 'navigation'
  | 'registration-accounts'
  | 'dashboards'
  | 'enrolment'
  | 'features'
  | 'payments-billing'
  | 'troubleshooting'
  | 'policies-support';

export interface PublicContactChannel {
  label: string;
  channelType: 'email' | 'phone' | 'whatsapp' | 'web' | 'address';
  value: string;
  href: string;
  purpose: string;
}

export interface PublicOrganisationInfo {
  name: string;
  brandTagline: string;
  canonicalUrl: string;
  headquarters: string;
  summary: string;
  mission: string;
  vision: string;
  educationalAreas: string[];
  servicesOverview: string[];
  contactChannels: PublicContactChannel[];
  socialLinks: Array<{ platform: string; url: string }>;
  officialPolicies: Array<{ title: string; url: string; summary: string }>;
  aiAttributionRules: string[];
}

export type PublicProgrammeRecordType =
  | 'STANDALONE_PROGRAMME'
  | 'LEARNING_TRACK_CONTAINER'
  | 'CURRICULUM_PATHWAY'
  | 'SCHOOL_DELIVERY_TIER';

export interface PublicProgrammeRecord {
  id: string;
  title: string;
  slug: string;
  recordType: PublicProgrammeRecordType;
  category: string;
  categoryKey: string;
  track: string;
  level: string;
  stage: number | null;
  hierarchyPath: string;
  nodeType: 'CONTAINER' | 'ENROLLABLE' | 'HYBRID';
  isEnrollable: boolean;
  shortDescription: string;
  detailedDescription: string;
  skillsTaught: string[];
  learningOutcomes: string[];
  intendedAgeRange: string;
  schoolClassLevel: string;
  prerequisites: string[];
  duration: string;
  sessionFrequency: string;
  deliveryFormat: string;
  deliveryOptions: string[];
  publicFee: {
    paymentRequirement: 'FREE' | 'PAID' | 'UNSPECIFIED';
    amount: number | null;
    currency: string;
    billingType: 'ONE_TIME' | 'RECURRING' | 'UNSPECIFIED';
    billingInterval: string | null;
    setupFee: number | null;
    feeLabel: string;
    cadenceLabel: string;
    complimentaryTrialActive: boolean;
    complimentarySummary: string | null;
  };
  schedule: string;
  location: string;
  registrationRequirements: string[];
  registrationUrl: string;
  canonicalUrl: string;
  availabilityStatus: PublicAvailabilityStatus;
  applicationsOpen: boolean;
  faqs: Array<{ question: string; answer: string }>;
  updatedAt: string;
  sourceType: 'FIRESTORE_PROGRAM' | 'ECOSYSTEM_TRACK' | 'SCHOOL_DELIVERY_TIER';
}

export interface PublicServiceRecord {
  id: string;
  title: string;
  slug: string;
  shortDescription: string;
  detailedDescription: string;
  deliverables: string[];
  idealFor: string;
  canonicalUrl: string;
  inquiryUrl: string;
  updatedAt: string;
}

export interface PublicFaqItem {
  id: string;
  question: string;
  answer: string;
  category: string;
  slug: string;
  relatedUrls: string[];
  canonicalUrl: string;
  updatedAt: string;
}

export interface TroubleshootingStructure {
  problemTitle: string;
  problemDescription: string;
  userSymptoms: string[];
  applicableRoles: string[];
  whereItOccurs: string;
  possibleCauses: string[];
  requirementsToSatisfy: string[];
  stepByStepResolution: string[];
  expectedOutcome: string;
  alternativeResolution: string;
  whenAdminRequired: string;
  officialSupportRoute: string;
}

export interface HelpArticleRecord {
  id: string;
  slug: string;
  title: string;
  category: HelpCategoryId;
  categoryLabel: string;
  summary: string;
  applicableRoles: string[];
  steps: string[];
  bodyParagraphs: string[];
  troubleshooting?: TroubleshootingStructure;
  relatedUrls: Array<{ label: string; url: string }>;
  relatedArticleSlugs: string[];
  canonicalUrl: string;
  publicationStatus: 'PUBLISHED';
  updatedAt: string;
}

export interface ProgrammeReconciliationReport {
  generatedAt: string;
  totalPublicProgramsDiscovered: number;
  totalEnrollablePrograms: number;
  totalCategoryRoots: number;
  totalLearningTracks: number;
  totalPublishedToKnowledgeBase: number;
  liveFirestoreProgramCount: number;
  ecosystemPathwayCount: number;
  curriculumPathwayCount: number;
  schoolDeliveryTierCount: number;
  recordTypeBreakdown: Record<PublicProgrammeRecordType, number>;
  omittedRecords: Array<{
    id: string;
    title: string;
    reason: 'DRAFT_STATUS' | 'ARCHIVED_RECORD' | 'UNPUBLISHED_FLAG' | 'INVALID_SCHEMA';
  }>;
  categoriesRepresented: string[];
}

export interface StaticSearchDocument {
  id: string;
  kind: 'programme' | 'service' | 'faq' | 'help' | 'troubleshooting';
  title: string;
  category: string;
  url: string;
  canonicalUrl: string;
  summary: string;
  keywords: string;
  roles: string[];
  availabilityStatus?: PublicAvailabilityStatus;
  updatedAt: string;
}

export interface PublicKnowledgeManifest {
  knowledgeVersion: string;
  generatedAt: string;
  canonicalDomain: string;
  architecture: 'STATIC_CDN_FIRST';
  netlifyFunctionsUsedForRetrieval: 0;
  runtimeFirestoreReadsForRetrieval: 0;
  reconciliation: ProgrammeReconciliationReport;
  resources: Array<{
    path: string;
    contentType: string;
    description: string;
  }>;
}

export interface PublicKnowledgeSnapshot {
  version: string;
  generatedAt: string;
  canonicalDomain: string;
  organisation: PublicOrganisationInfo;
  reconciliation: ProgrammeReconciliationReport;
  programmes: PublicProgrammeRecord[];
  services: PublicServiceRecord[];
  faqs: PublicFaqItem[];
  helpArticles: HelpArticleRecord[];
  searchIndex: StaticSearchDocument[];
}
