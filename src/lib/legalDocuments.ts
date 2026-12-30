export const LEGAL_POLICY_VERSION = '2026.2';
export const LEGAL_EFFECTIVE_DATE = 'December 29, 2026';

export interface LegalIdentity {
  brandName: string;
  legalEntityName: string;
  registrationNumber: string;
  canonicalDomain: string;
  privacyEmail: string;
  supportEmail: string;
  dpoContactLabel: string;
  address: string;
  phonePrimary: string;
  phoneSecondary: string;
  ndpcPortalUrl: string;
  fccpcPortalUrl: string;
}

export const CANONICAL_LEGAL_IDENTITY: LegalIdentity = {
  brandName: 'Jaystarbliss Studios',
  legalEntityName: 'Jaystarbliss Studios',
  registrationNumber: 'Available on request via privacy@jaystarblissstudios.com',
  canonicalDomain: 'https://jaystarblissstudios.com',
  privacyEmail: 'privacy@jaystarblissstudios.com',
  supportEmail: 'support@jaystarblissstudios.com',
  dpoContactLabel: 'Data Protection & Privacy Desk (Jaystarbliss Studios)',
  address: 'Lagos, Nigeria',
  phonePrimary: '+234 913 651 8194',
  phoneSecondary: '+234 913 052 9010',
  ndpcPortalUrl: 'https://ndpc.gov.ng',
  fccpcPortalUrl: 'https://fccpc.gov.ng',
};

export function resolveLegalIdentity(settings?: Record<string, any> | null): LegalIdentity {
  if (!settings || typeof settings !== 'object') return CANONICAL_LEGAL_IDENTITY;
  const rawPrivacy = String(settings.privacyEmail || '').trim();
  const rawSupport = String(settings.supportEmail || '').trim();
  const rawEntity = String(settings.legalEntityName || settings.companyName || '').trim();
  const rawAddress = String(settings.legalAddress || settings.address || '').trim();
  const rawDpo = String(settings.dpoContactLabel || settings.dpoName || '').trim();
  const rawReg = String(settings.registrationNumber || settings.cacNumber || '').trim();
  const rawPhone1 = String(settings.contactPhone || '').trim();
  const rawPhone2 = String(settings.secondaryPhone || '').trim();

  return {
    ...CANONICAL_LEGAL_IDENTITY,
    legalEntityName: rawEntity || CANONICAL_LEGAL_IDENTITY.legalEntityName,
    address: rawAddress || CANONICAL_LEGAL_IDENTITY.address,
    privacyEmail:
      rawPrivacy && rawPrivacy.includes('@') ? rawPrivacy : CANONICAL_LEGAL_IDENTITY.privacyEmail,
    supportEmail:
      rawSupport && rawSupport.includes('@') ? rawSupport : CANONICAL_LEGAL_IDENTITY.supportEmail,
    dpoContactLabel: rawDpo || CANONICAL_LEGAL_IDENTITY.dpoContactLabel,
    registrationNumber: rawReg || CANONICAL_LEGAL_IDENTITY.registrationNumber,
    phonePrimary: rawPhone1 || CANONICAL_LEGAL_IDENTITY.phonePrimary,
    phoneSecondary: rawPhone2 || CANONICAL_LEGAL_IDENTITY.phoneSecondary,
  };
}

export interface LegalSection {
  id: string;
  number: string;
  title: string;
  paragraphs: string[];
  bullets?: string[];
  callout?: {
    title: string;
    body: string;
  };
}

export interface LegalTableRow {
  col1: string;
  col2: string;
  col3?: string;
  col4?: string;
}

export interface LegalSchedule {
  id: 'education' | 'parents' | 'schools' | 'tutors' | 'technology';
  label: string;
  title: string;
  summary: string;
  clauses: Array<{
    heading: string;
    body: string;
    points?: string[];
  }>;
}

export const THIRD_PARTY_PROCESSORS: LegalTableRow[] = [
  {
    col1: 'Google Firebase (Auth & Cloud Firestore)',
    col2: 'Data Processor',
    col3: 'Account authentication, role-scoped profiles, learning records, enrolments, and audit trails.',
    col4: 'Cloud infrastructure outside Nigeria protected under Google Cloud Data Processing Addendum and encryption in transit and at rest.',
  },
  {
    col1: 'Google Identity Services',
    col2: 'Independent Controller / Identity Provider',
    col3: 'Optional Google sign-in authentication tokens and verified email identity.',
    col4: 'Governed by Google Account terms and user-initiated OAuth sign-in.',
  },
  {
    col1: 'Paystack Payments Limited',
    col2: 'Independent Payment Controller / Processor',
    col3: 'Tuition checkout, card/bank verification, recurring subscription plans, invoices, and webhook reconciliation.',
    col4: 'PCI-DSS compliant payment processing in Nigeria and applicable international card networks.',
  },
  {
    col1: 'Netlify',
    col2: 'Data Processor',
    col3: 'Website hosting, CDN delivery, and server-side API functions (authentication, payment verification, compliance intake).',
    col4: 'Global edge and cloud infrastructure covered by Netlify DPA and TLS encryption.',
  },
  {
    col1: 'Cloudinary',
    col2: 'Data Processor',
    col3: 'Optimised hosting of approved tutor portraits, programme banners, and learning media assets.',
    col4: 'Cloud media infrastructure subject to contractual security and access controls.',
  },
  {
    col1: 'Resend',
    col2: 'Data Processor',
    col3: 'Transactional emails for admissions approvals, agreements, payment receipts, password resets, and privacy request confirmations.',
    col4: 'Cloud email delivery governed by contractual confidentiality and TLS transport security.',
  },
  {
    col1: 'WhatsApp (Meta)',
    col2: 'Independent Controller (External Channel)',
    col3: 'Optional customer support conversations initiated voluntarily by visitors or parents.',
    col4: 'Used only when you actively choose to message us on WhatsApp; governed by WhatsApp privacy terms.',
  },
];

export const DATA_RETENTION_SCHEDULE: LegalTableRow[] = [
  {
    col1: 'General Website Enquiries',
    col2: '12 months after final resolution',
    col3: 'Deleted or anonymised unless converted into an active service or legal matter.',
  },
  {
    col1: 'Unsuccessful Tutor & Staff Applications',
    col2: '12 months from recruitment decision',
    col3: 'Purged after 12 months unless the applicant grants separate opt-in permission to remain on our talent shortlist.',
  },
  {
    col1: 'Active Student & Parent Account Records',
    col2: 'Duration of enrolment plus 24 months',
    col3: 'Maintained while needed for instruction, learner support, guardian reporting, and certificate verification.',
  },
  {
    col1: 'Assessments, Examinations & Certificates',
    col2: '5 years after programme completion',
    col3: 'Retained to verify academic progress, transcripts, and issued certificates.',
  },
  {
    col1: 'Payments, Invoices & Tax Records',
    col2: '6 years from end of financial year',
    col3: 'Required under Nigerian financial, accounting, tax, and payment-dispute obligations.',
  },
  {
    col1: 'Technology & Creative Client Project Records',
    col2: 'Duration of engagement plus 6 years',
    col3: 'Retained for contractual accountability, intellectual property provenance, and support history.',
  },
  {
    col1: 'Newsletter & Marketing Subscriptions',
    col2: 'Until consent is withdrawn or 24 months of inactivity',
    col3: 'Immediately suppressed upon clicking Unsubscribe or submitting a consent-withdrawal request.',
  },
  {
    col1: 'Legal Consent Logs & Security Audit Trails',
    col2: '6 years from record creation',
    col3: 'Retained as verifiable accountability evidence under NDPA 2023 and GAID 2025.',
  },
  {
    col1: 'Encrypted System Backups',
    col2: 'Rolling 30–90 day expiry cycle',
    col3: 'Automatically overwritten in scheduled backup rotation after deletion from active systems.',
  },
];

export const COOKIE_STORAGE_INVENTORY: LegalTableRow[] = [
  {
    col1: 'Firebase Authentication & Session Tokens',
    col2: 'Strictly Necessary (Always Active)',
    col3: 'Keeps signed-in students, parents, tutors, schools, and administrators securely authenticated across portal pages.',
    col4: 'Session / Auth Token Lifetime',
  },
  {
    col1: 'Firestore Browser-Side Cache (IndexedDB)',
    col2: 'Strictly Necessary (Always Active)',
    col3: 'Caches authorised portal data locally in your browser to keep lessons and timetables responsive on unstable connections. Always sign out on shared or school lab devices to clear active sessions.',
    col4: 'Local device storage until sign-out or browser clear',
  },
  {
    col1: 'Privacy & Theme Preferences (localStorage)',
    col2: 'Strictly Necessary (Always Active)',
    col3: 'Stores your chosen cookie consent selections, light/dark display theme, and high-contrast accessibility preference.',
    col4: '12 months or until updated',
  },
  {
    col1: 'Analytics & Performance Telemetry',
    col2: 'Optional (Requires Affirmative Opt-In)',
    col3: 'Helps us understand aggregate page performance and programme discovery trends without selling personal data. Disabled until you explicitly opt in.',
    col4: 'Up to 12 months (only when consented)',
  },
  {
    col1: 'Marketing & Campaign Preferences',
    col2: 'Optional (Requires Affirmative Opt-In)',
    col3: 'Remembers campaign dismissal timing and measures interest in promotional banners. Disabled until you explicitly opt in.',
    col4: 'Up to 90 days (only when consented)',
  },
];

export function buildPrivacyPolicySections(identity: LegalIdentity): LegalSection[] {
  return [
    {
      id: 'introduction',
      number: '01',
      title: 'Introduction & Scope',
      paragraphs: [
        `${identity.legalEntityName} ("Jaystarbliss Studios", "we", "our", or "us") respects your privacy and is committed to protecting personal data in compliance with the Nigeria Data Protection Act 2023 ("NDPA"), the Nigeria Data Protection Commission ("NDPC") General Application and Implementation Directive 2025 ("GAID"), and applicable Nigerian consumer protection laws.`,
        `This Privacy Policy and Data Protection Notice explains how we collect, use, store, share, and safeguard personal information across our official website (${identity.canonicalDomain}), Student, Parent, School, and Tutor portals, programme enrolment and Paystack billing systems, school partnerships, tutor recruitment, and technology & creative client services.`,
      ],
    },
    {
      id: 'data-controller',
      number: '02',
      title: 'Data Controller & Privacy Contact',
      paragraphs: [
        `For our public website, individual learner and parent accounts, tutor recruitment, billing, and direct technology client engagements, ${identity.legalEntityName} acts as the Data Controller.`,
        `For institutional school partnerships where we process learner rosters and academic records strictly under a partner school's instructions, the partner school acts as the primary Data Controller and ${identity.legalEntityName} acts as a Data Processor for those instructional records while remaining an independent Data Controller for platform security, billing administration, and legal compliance.`,
      ],
      bullets: [
        `Organisation: ${identity.legalEntityName}`,
        `Canonical Website: ${identity.canonicalDomain}`,
        `Location: ${identity.address}`,
        `Privacy & Data Protection Contact: ${identity.privacyEmail} (${identity.dpoContactLabel})`,
        `General Support Contact: ${identity.supportEmail} · ${identity.phonePrimary}`,
        `Entity Registration Reference: ${identity.registrationNumber}`,
      ],
    },
    {
      id: 'information-we-collect',
      number: '03',
      title: 'Personal Information We Collect',
      paragraphs: [
        'We follow the principle of data minimisation and collect only personal data that is relevant and necessary for the specific service you use:',
      ],
      bullets: [
        'Parents & Guardians: full name, username, email address, telephone number, ward/child details, programme selections, billing records, and communication notes.',
        'Independent Students (18+): full name, date of birth and age verification, email address, phone number, academic level, target subjects, learning goals, and account credentials.',
        'Under-18 Learners (Registered by Parents or Partner Schools): learner name, class/grade level, assigned programmes, attendance, assignments, examination responses, coding lab submissions, and tutor progress reports.',
        'Tutors & Staff Applicants: full name, contact information, location, academic qualifications, teaching subjects, professional experience, expected remuneration, and CV or portfolio links.',
        'Partner Schools: institution name, administrator name and role, official email, phone number, street address and state, estimated learner count, selected programmes, and schedules.',
        'Technology & Creative Clients: contact name, organisation, email, phone number, project specifications, goals, timelines, budget range, and project deliverables.',
        'Website Visitors & Newsletter Subscribers: enquiry messages, verified marketing opt-in email address, and technical security metadata required to deliver the site safely.',
      ],
    },
    {
      id: 'how-we-collect',
      number: '04',
      title: 'How We Collect Information',
      paragraphs: [
        'We collect personal data directly when you register an account, apply for a programme, submit a contact, project, tutor, or school partnership form, sign an electronic agreement, make a payment through Paystack, or interact with tutors and support staff inside our portals.',
        'We also receive learner information indirectly from an authorised parent/guardian or partner school when they enrol a child or onboard a school roster, and we receive payment verification webhooks directly from Paystack.',
      ],
    },
    {
      id: 'why-we-use',
      number: '05',
      title: 'Why We Use Personal Information',
      paragraphs: [
        'We process personal information strictly for defined, legitimate operational purposes:',
      ],
      bullets: [
        'Creating, authenticating, and securing Student, Parent, School, Tutor, and Administrator portal accounts.',
        'Reviewing programme applications, issuing electronic agreements, delivering classes, grading assessments, and sharing progress reports with authorised parents or schools.',
        'Processing one-time tuition payments, recurring Paystack subscriptions, invoices, refunds, and tutor settlements.',
        'Evaluating tutor applications, verifying credentials, and managing staff assignments.',
        'Scoping, building, and delivering web, mobile, design, and consulting engagements for technology clients.',
        'Sending essential service notifications (admissions, agreements, billing reminders, security alerts) and—only where you have separately opted in—curriculum newsletters.',
        'Preventing unauthorised access, enforcing role-based security, and maintaining compliance audit records.',
      ],
    },
    {
      id: 'lawful-bases',
      number: '06',
      title: 'Lawful Bases for Processing (NDPA s.25)',
      paragraphs: [
        'We do not bundle every processing activity under a single forced consent checkbox. Each category of processing relies on an appropriate lawful basis under Section 25 of the NDPA 2023:',
      ],
      bullets: [
        'Contractual Necessity: Creating your account, delivering enrolled educational programmes, administering school partnerships, processing payments, and executing client technology projects.',
        'Legal Obligation: Retaining financial, tax, and payment reconciliation records, enforcing age verification, responding to lawful regulatory directives, and maintaining NDPA accountability records.',
        'Legitimate Interests: Securing our portals against unauthorised access, preventing fraud or exam cheating, maintaining system reliability, and defending legal claims—balanced carefully against your rights.',
        'Explicit Affirmative Consent: Sending optional marketing newsletters, enabling non-essential analytics or campaign cookies, and publishing any student photograph, video, testimonial, or project publicly. Consent is never pre-checked and may be withdrawn at any time.',
      ],
    },
    {
      id: 'children-and-guardians',
      number: '07',
      title: 'Children, Under-18 Learners & Parental Authority (NDPA s.31)',
      paragraphs: [
        'Protecting children and minors is a core operational priority at Jaystarbliss Studios. Independent self-registration is strictly restricted to learners aged 18 and above. Learners under 18 may only be registered by a verified parent, legal guardian, or authorised partner school.',
        'In accordance with Section 31 of the NDPA 2023 and the NDPC GAID 2025, we maintain an education-platform Data Privacy Impact Assessment (DPIA) posture covering learner identities, assessments, tutor access boundaries, and school data separation.',
      ],
      bullets: [
        'Guardian Verification: Parents registering under-18 learners attest to their parental or legal guardian authority during onboarding; partner schools warrant that appropriate parental notices and authorisations are in place before onboarding pupils.',
        'Strict Role-Scoped Access: A child’s profile, grades, and progress reports are accessible only to authorised administrators, assigned tutors, the child’s verified parent/guardian, or the child’s partner school (for school-sponsored tracks). Public unauthenticated database reads are prohibited.',
        'Parental Rights: Parents and legal guardians may request access to, correction of, or deletion of their child’s personal records at any time through our Data Privacy Request Center, subject to statutory educational and financial retention obligations.',
      ],
      callout: {
        title: 'Strict Opt-In Rule for Student Photos, Recordings & Public Showcases',
        body: 'Educational delivery is never conditional on publicity. We separate essential classroom administration from public promotion: live classes are not published publicly, and no student photograph, video recording, testimonial, or coding/creative project will be published on our public website or social media without separate, explicit opt-in consent from the adult learner or authorised parent/guardian. You may withdraw showcase permission at any time.',
      },
    },
    {
      id: 'education-records',
      number: '08',
      title: 'Education, Assessment & Coding Lab Records',
      paragraphs: [
        'Inside our learning portals, we process attendance logs, absence reason classifications, same-week recovery requests, Missed Class Bank entitlement ledgers, Complimentary Make-Up Month awards, lesson progress, assignments, timed CBT examination responses, Coding Lab assessment submissions, and tutor progress reports solely to deliver instruction, uphold academic integrity, and communicate learning outcomes to authorised parents, learners, assigned tutors, and partner schools.',
        'Where a school-enrolled student also applies for an optional self-funded programme, that personal billing and enrolment record—including any associated Missed Class Bank ledger—is kept strictly isolated from their school-sponsored records and school invoices. Access to attendance and make-up ledger records is strictly role-scoped to authorised administrators, assigned instructors, the verified learner, and their linked parent/guardian.',
      ],
    },
    {
      id: 'tutor-staff-applications',
      number: '09',
      title: 'Tutor & Staff Recruitment Information',
      paragraphs: [
        'Information submitted through the Tutor Application portal—including CVs, portfolio URLs, teaching credentials, location, and expected remuneration—is reviewed solely by authorised admissions and academic administrators to evaluate suitability and onboard approved educators.',
        'Approved tutor profiles appear in our public Find a Mentor directory only after administrative verification and with private contact details stripped from public views.',
      ],
    },
    {
      id: 'client-project-info',
      number: '10',
      title: 'Technology & Creative Client Project Information',
      paragraphs: [
        'When organisations or individuals submit a Project Request or engage Jaystarbliss Studios for software, mobile app, UI/UX, or creative services, we use project briefs, budgets, timelines, and technical credentials solely to scope, deliver, support, and invoice the engagement under contractual confidentiality.',
      ],
    },
    {
      id: 'payments-billing',
      number: '11',
      title: 'Payments, Billing & Paystack Reconciliation',
      paragraphs: [
        'All online payments and recurring programme subscriptions are processed securely through Paystack. Jaystarbliss Studios does not store raw payment card numbers or CVV codes on our servers.',
        'We retain server-verified payment references, invoice amounts, settlement timestamps, subscription status, and payer email addresses to reconcile tuition, activate paid enrolments, administer grace periods, handle cancellations or refunds, and comply with Nigerian accounting obligations.',
      ],
    },
    {
      id: 'third-party-providers',
      number: '12',
      title: 'Third-Party Service Providers & Subprocessors',
      paragraphs: [
        'We never sell personal data. We share personal information only with vetted infrastructure and payment providers necessary to operate our services safely, as detailed in our Subprocessor Register below.',
      ],
    },
    {
      id: 'international-transfers',
      number: '13',
      title: 'International Data Transfers (NDPA s.41)',
      paragraphs: [
        'Because we rely on global cloud infrastructure (such as Google Firebase, Netlify, Cloudinary, and Resend), certain personal data may be stored or processed outside Nigeria.',
        'Where personal data is transferred internationally, we ensure transfer safeguards in line with Section 41 of the NDPA 2023—including vendor Data Processing Agreements, encryption in transit (TLS) and at rest, strict role-based access controls, and documented transfer assessments.',
      ],
    },
    {
      id: 'security-breach',
      number: '14',
      title: 'Data Security & Breach Response',
      paragraphs: [
        'We implement technical and organisational safeguards including Firebase Authentication, strict role-scoped Firestore security rules preventing public reads of user and learner profiles, closed Firebase Storage rules, server-side HMAC-SHA512 webhook verification for Paystack, immutable consent and administrative audit logs, and least-privilege staff permissions.',
        'In the event of a personal data breach likely to pose a risk to individuals’ rights and freedoms, we maintain an incident-response procedure to contain the incident, assess impact, notify the Nigeria Data Protection Commission (NDPC) within 72 hours where required by Section 40 of the NDPA, and notify affected individuals promptly where high risk exists.',
      ],
    },
    {
      id: 'cookies-device-storage',
      number: '15',
      title: 'Cookies, Local Storage & Browser Caching',
      paragraphs: [
        'We use strictly necessary session tokens, local preference storage, and Firebase Firestore browser-side caching (IndexedDB) to keep authenticated portals functional and responsive. Non-essential analytics and marketing technologies remain disabled unless you affirmatively opt in via our Cookie Preferences Center.',
        'If you access a student, parent, school, or tutor portal on a shared computer or school lab device, always click Sign Out when finished so cached portal state is not left accessible to the next user. Full details appear in our Cookie & Tracking Notice.',
      ],
    },
    {
      id: 'data-retention',
      number: '16',
      title: 'Data Retention & Deletion Schedule',
      paragraphs: [
        'We retain personal data only for as long as necessary to fulfil the lawful purpose for which it was collected, meet statutory educational, financial, or tax requirements, or resolve disputes. When a retention period expires, records are securely deleted or irreversibly anonymised according to our documented Retention Schedule below.',
      ],
    },
    {
      id: 'individual-rights',
      number: '17',
      title: 'Your Data Protection Rights (NDPA ss.34–38)',
      paragraphs: [
        'Under the Nigeria Data Protection Act 2023, you (or your authorised parent/guardian for a minor) have the right to:',
      ],
      bullets: [
        'Access: Request confirmation of whether we process your personal data and obtain a copy.',
        'Rectification: Request correction of inaccurate or incomplete personal information.',
        'Erasure: Request deletion of personal data where it is no longer lawfully required, subject to statutory accounting or academic integrity exceptions.',
        'Restriction & Objection: Request that we restrict processing or object to processing based on legitimate interests or direct marketing.',
        'Data Portability: Request structured, commonly used electronic transfer of data you provided to us where technically feasible.',
        'Withdraw Consent: Withdraw any opt-in consent (such as newsletter marketing, optional cookies, or public student showcase permission) at any time without affecting the lawfulness of prior processing.',
      ],
    },
    {
      id: 'automated-processing',
      number: '18',
      title: 'Automated Processing & Grading',
      paragraphs: [
        'Our learning portals use automated scoring for objective multiple-choice examination questions and automated billing status checks (such as marking overdue invoices into grace period after verified non-payment).',
        'We do not use solely automated profiling to make irreversible admissions rejections or disciplinary exclusions. Programme applications, open-ended assessments, and access appeals are reviewed by human educators or administrators, and you may request human review of any automated portal decision via our Privacy Request Center.',
      ],
    },
    {
      id: 'complaints',
      number: '19',
      title: 'Privacy Complaints & Escalation to the NDPC',
      paragraphs: [
        `If you have any question, concern, or complaint about how Jaystarbliss Studios handles personal data, please submit a request through our Data Privacy Request Center (/privacy-request) or email ${identity.privacyEmail}. We acknowledge privacy requests promptly and aim to respond substantively within 14 to 30 days.`,
        `If you remain dissatisfied with our response, you have the statutory right to lodge a formal complaint with the Nigeria Data Protection Commission (NDPC) via ${identity.ndpcPortalUrl}.`,
      ],
    },
    {
      id: 'policy-changes',
      number: '20',
      title: 'Policy Versioning & Updates',
      paragraphs: [
        `This Privacy Policy is published as Version ${LEGAL_POLICY_VERSION} (effective ${LEGAL_EFFECTIVE_DATE}). Whenever we make material changes to our data practices or legal disclosures, we update the version number and effective date, publish the revised notice at ${identity.canonicalDomain}/privacy-policy, and notify registered users where required by law.`,
      ],
    },
  ];
}

export function buildTermsOfServiceSections(identity: LegalIdentity): LegalSection[] {
  return [
    {
      id: 'tos-introduction',
      number: '01',
      title: 'Introduction & Scope',
      paragraphs: [
        `These Terms of Service ("Terms") form a binding agreement between you and ${identity.legalEntityName} ("Jaystarbliss Studios", "we", "us") governing your access to ${identity.canonicalDomain}, our educational portals, tutoring and learning programmes, school partnerships, tutor network, and technology & creative services.`,
        'Because Jaystarbliss Studios operates distinct educational and professional service lines, these Master Terms are supported by specific service schedules below (Education, Parents & Guardians, School Partnerships, Tutors & Staff, and Technology Services) and our Refund & Cancellation Policy.',
      ],
    },
    {
      id: 'tos-acceptance',
      number: '02',
      title: 'Acceptance & Versioned Consent',
      paragraphs: [
        `By creating an account, applying for a programme, signing an electronic agreement, submitting a project brief, or paying an invoice, you confirm that you have read and agreed to Version ${LEGAL_POLICY_VERSION} of these Terms and acknowledged our Privacy Policy. We maintain auditable consent records linking your acceptance to the active policy version and timestamp.`,
      ],
    },
    {
      id: 'tos-eligibility',
      number: '03',
      title: 'Eligibility & Age Requirements',
      paragraphs: [
        'Independent learners registering their own account must be at least 18 years old and legally capable of entering into a contract under Nigerian law. Learners under 18 may participate only when registered and authorised by a parent, legal guardian, or partner school.',
      ],
    },
    {
      id: 'tos-accounts',
      number: '04',
      title: 'Portal Accounts & Security',
      paragraphs: [
        'You agree to provide accurate, complete registration details and keep your login credentials confidential. Portal accounts are personal and must not be shared across unrelated users. Notify us immediately if you suspect unauthorised access to your account.',
      ],
    },
    {
      id: 'tos-education',
      number: '05',
      title: 'Educational Services & Academic Integrity',
      paragraphs: [
        'Jaystarbliss Studios delivers structured programmes across coding, digital literacy, robotics, music, creative design, and academics. Creating a student account or submitting a programme application does not automatically grant full portal access or enrolment until administrative review, any required electronic agreement, and verified payment (where applicable) are completed.',
        'Learners must complete assessments and Coding Lab exercises honestly. Learning progress depends on attendance, effort, participation, and individual circumstances; while we commit to structured instruction, we do not guarantee specific exam grades, third-party admissions, or employment outcomes.',
      ],
    },
    {
      id: 'tos-parents',
      number: '06',
      title: 'Parent & Guardian Responsibilities',
      paragraphs: [
        'Parents and guardians who register children warrant that they hold lawful authority over the child, accept responsibility for accurate learner details and timely payment of agreed fees, and supervise age-appropriate online participation.',
      ],
    },
    {
      id: 'tos-schools',
      number: '07',
      title: 'School Partnerships',
      paragraphs: [
        'Institutional partnerships are governed by these Terms together with the applicable School Partnership Agreement executed electronically or in writing. Partner schools remain responsible for verifying parental notice/authorisation for pupils onboarded to school-sponsored programmes.',
      ],
    },
    {
      id: 'tos-tutors',
      number: '08',
      title: 'Tutors & Instructional Staff',
      paragraphs: [
        'Submitting a tutor application does not create an employment or contractor relationship. Approved tutors must uphold child safeguarding standards, strict learner confidentiality, punctual class delivery, fair assessment grading, and professional boundaries.',
      ],
    },
    {
      id: 'tos-tech-services',
      number: '09',
      title: 'Technology & Creative Services',
      paragraphs: [
        'Web development, mobile application, UI/UX, branding, and consulting projects are governed by these Terms and the signed Statement of Work (SOW) or proposal for each engagement, which defines deliverables, milestone payments, revision rounds, timelines, and acceptance criteria.',
      ],
    },
    {
      id: 'tos-payments',
      number: '10',
      title: 'Payments, Invoices & Recurring Subscriptions',
      paragraphs: [
        'All fees and billing cadences (one-time or recurring Paystack subscriptions) are disclosed clearly prior to checkout. Online payments are verified server-side via Paystack before paid portal access or enrolment is activated. Pending, abandoned, failed, or reversed transactions do not grant active paid entitlement.',
        'For recurring programme subscriptions, students authorise automatic billing at the stated interval only after explicit recurring consent. Cancelling auto-renewal stops future charges while preserving access through the current paid period, and never disrupts other active programmes.',
      ],
    },
    {
      id: 'tos-refunds',
      number: '11',
      title: 'Refunds, Cancellations & Consumer Fairness',
      paragraphs: [
        'In line with the Federal Competition and Consumer Protection Act (FCCPA), we publish transparent, fair cancellation and refund rules before you pay—including a 7-day pre-start full-refund window for standard paid educational programmes. Full details are published in our Refund & Cancellation Policy (/refund-policy).',
      ],
    },
    {
      id: 'tos-ip',
      number: '12',
      title: 'Intellectual Property Rights',
      paragraphs: [
        'Jaystarbliss Studios retains ownership of its platform software, brand assets, curricula, lesson guides, assessments, and reusable code libraries. Learners retain ownership of original projects they author during classes; we only display a student’s project publicly if separate opt-in showcase consent is granted.',
        'For technology client engagements, custom deliverables transfer to the client upon receipt of agreed full payment as specified in the project Statement of Work, excluding pre-existing Jaystarbliss reusable frameworks and third-party open-source or licensed components (which remain licensed for the client’s project use).',
      ],
    },
    {
      id: 'tos-acceptable-use',
      number: '13',
      title: 'Acceptable Use & Conduct',
      paragraphs: [
        'Users must not attempt to bypass portal security, scrape personal data, impersonate another learner or administrator, share exam answers, upload malicious code, harass tutors or fellow learners, or resell Jaystarbliss learning materials without written authorisation.',
      ],
    },
    {
      id: 'tos-availability',
      number: '14',
      title: 'Website & Portal Availability',
      paragraphs: [
        'We strive for reliable availability across all portals but cannot guarantee uninterrupted operation during scheduled maintenance, third-party infrastructure outages, or local internet disruptions. Where a platform outage prevents a scheduled live class, we arrange a makeup session or reasonable accommodation.',
      ],
    },
    {
      id: 'tos-suspension',
      number: '15',
      title: 'Account Restriction, Suspension & Appeals',
      paragraphs: [
        'We may temporarily restrict portal features for overdue billing (following applicable grace periods), safeguarding concerns, academic misconduct, or material breach of these Terms. Where we restrict an account, we provide a clear reason and a channel to resolve the balance or request administrative review.',
      ],
    },
    {
      id: 'tos-privacy',
      number: '16',
      title: 'Privacy & Data Protection',
      paragraphs: [
        'Your personal data is handled in accordance with our Privacy Policy (/privacy-policy) and Cookie & Tracking Notice (/cookie-policy), which form an integral part of your relationship with Jaystarbliss Studios.',
      ],
    },
    {
      id: 'tos-third-party',
      number: '17',
      title: 'Third-Party Platforms & Links',
      paragraphs: [
        'Our services integrate with trusted third-party tools such as Paystack, Google Firebase, video-conferencing links for live classes, and optional external resources. While we vet our partners, external third-party websites are governed by their own terms and privacy policies.',
      ],
    },
    {
      id: 'tos-liability',
      number: '18',
      title: 'Fair Limitations of Liability & Consumer Rights',
      paragraphs: [
        'Nothing in these Terms excludes or limits liability that cannot lawfully be excluded under Nigerian law or the Federal Competition and Consumer Protection Act (including liability for fraud, gross negligence, or statutory consumer rights).',
        'Subject to applicable law, Jaystarbliss Studios is not liable for indirect or unforeseeable losses arising from third-party network failures or user-device issues, and our aggregate contractual liability for a specific paid service is limited to the fees paid for that service during the preceding 12 months.',
      ],
    },
    {
      id: 'tos-disputes',
      number: '19',
      title: 'Complaints, Dispute Resolution & Governing Law',
      paragraphs: [
        `Please raise any service complaint first with our support team at ${identity.supportEmail} (or ${identity.privacyEmail} for privacy matters) so we can resolve it promptly and amicably. These Terms are governed by the laws of the Federal Republic of Nigeria, without prejudice to mandatory consumer protections under the FCCPA (${identity.fccpcPortalUrl}).`,
      ],
    },
    {
      id: 'tos-termination',
      number: '20',
      title: 'Account Closure & Termination',
      paragraphs: [
        'You may request closure of your account or cancellation of an active subscription at any time. Termination does not extinguish fees already earned for delivered sessions or completed client milestones, nor does it prevent us from retaining statutory financial or academic records required by law.',
      ],
    },
    {
      id: 'tos-changes',
      number: '21',
      title: 'Changes to These Terms',
      paragraphs: [
        `We may update these Terms when we introduce new services or to reflect regulatory updates. Material updates will be published with a new version number and effective date at ${identity.canonicalDomain}/terms-of-service, and we will give reasonable advance notice to active account holders before material changes take effect.`,
      ],
    },
  ];
}

export const SUPPLEMENTARY_LEGAL_SCHEDULES: LegalSchedule[] = [
  {
    id: 'education',
    label: 'Education & Programmes',
    title: 'Schedule A — Education & Programme Terms',
    summary:
      'Governs live classes, self-paced tracks, tutoring, assessments, Coding Lab exercises, and certificates of completion.',
    clauses: [
      {
        heading: 'Enrolment & Attendance',
        body: 'Programme schedules, delivery format (online, physical, or hybrid), and fee structures are confirmed upon administrative approval. Learners are expected to join scheduled sessions punctually with working audio/internet where online.',
      },
      {
        heading: 'Missed Lessons, Same-Week Recovery & Missed Class Bank',
        body: 'For private 1-on-1 mentorship and structured paid tracks, learners or parents should give advance notice before a scheduled session whenever a clash arises. Our attendance and rescheduling framework balances instructional continuity with clear make-up entitlements:',
        points: [
          'Same-Week Recovery (Monday–Sunday): Eligible missed sessions recovered within the same Monday–Sunday calendar week (measured in the class schedule’s authoritative IANA time zone) waive any deduction from the learner’s annual Missed Class Bank.',
          'Annual Missed Class Bank Allowance: Each active self-funded enrolment receives an annual Missed Class Bank equal to one standard billing cycle of scheduled classes (sessionsPerBillingCycle, or an administrator-configured override) across its 12-month entitlement year.',
          'Eligibility Classification: Excused advance-notice absences, tutor unavailability/cancellations, studio cancellations, and school/platform disruptions qualify toward the Missed Class Bank. Unexcused no-shows and unwaived late cancellations are marked forfeited and excluded from the bank.',
          'Complimentary Make-Up Month: When eligible banked absences reach the annual cap within an entitlement year, the enrolment earns one Complimentary Make-Up Month—redeemable either as scheduled complimentary make-up classes or a one-cycle non-cash billing deferral. Administrative attendance corrections automatically recalculate the ledger and revoke unapplied awards if credited absences fall below the cap.',
        ],
      },
      {
        heading: 'Assessments & Certificates',
        body: 'Certificates issued by Jaystarbliss Studios recognise programme completion and demonstrated project/assessment proficiency; unless expressly stated otherwise on a programme page, certificates are institutional Studio credentials rather than government university degrees.',
      },
    ],
  },
  {
    id: 'parents',
    label: 'Parents & Guardians',
    title: 'Schedule B — Parent & Guardian Consent Notice',
    summary:
      'Explains parental authority verification, child privacy safeguards, progress visibility, prospective policy updates, and optional showcase permissions for learners under 18.',
    clauses: [
      {
        heading: 'Authorised Enrolment of Minors',
        body: 'Only a parent, legal guardian, or duly authorised school may register a learner under 18. By registering a ward, you confirm that you have lawful authority to provide the child’s educational information and consent to instructional delivery.',
      },
      {
        heading: 'Parental Visibility & Control',
        body: 'Parents can view linked wards’ enrolled tracks, class schedules, attendance & Missed Class Bank allowances, exam results, tutor progress reports, and billing status inside the Parent Portal, and may request updates or deletion via the Data Privacy Request Center.',
      },
      {
        heading: 'Separate Media & Showcase Consent',
        body: 'We never require publicity consent to enrol a child. Public display of a minor’s photograph, video, testimonial, or showcase project requires a separate, explicit opt-in permission that can be revoked at any time.',
      },
      {
        heading: 'Prospective Effective Date & Counsel Review Notice',
        body: `Updated rescheduling, same-week recovery, and Missed Class Bank terms in Version ${LEGAL_POLICY_VERSION} apply prospectively from ${LEGAL_EFFECTIVE_DATE} without retroactively reducing any previously settled cash payment or confirmed billing period. Published platform policy schedules are maintained operationally and remain subject to periodic formal legal counsel review.`,
      },
    ],
  },
  {
    id: 'schools',
    label: 'School Partnerships & DPA',
    title: 'Schedule C — School Partnership & Data Processing Summary',
    summary:
      'Clarifies institutional onboarding obligations, learner roster accuracy, and Controller vs. Processor responsibilities under NDPA 2023.',
    clauses: [
      {
        heading: 'Distinct Data Protection Roles',
        body: 'For student rosters, grades, attendance, and school-directed learning records, the Partner School acts as Data Controller and Jaystarbliss Studios acts as Data Processor under the School Partnership Agreement. For platform authentication security, institutional billing administration, and statutory accounting, Jaystarbliss Studios acts as an independent Data Controller.',
      },
      {
        heading: 'School Obligations & Parental Notice',
        body: 'Partner schools warrant that learner rosters are accurate, that only authorised school personnel access institutional dashboards, and that parents/guardians have been properly notified (and consent obtained where legally required) prior to pupil onboarding.',
      },
      {
        heading: 'Transition & Offboarding',
        body: 'Upon termination or non-renewal of a school partnership, Jaystarbliss Studios provides an orderly export of school-owned assessment summaries upon written request and restricts institutional access while preserving any independent self-funded student enrolments separately.',
      },
    ],
  },
  {
    id: 'tutors',
    label: 'Tutors & Staff',
    title: 'Schedule D — Tutor & Instructional Staff Conduct Terms',
    summary:
      'Sets safeguarding, confidentiality, assessment integrity, and settlement standards for educators using the Tutor Portal.',
    clauses: [
      {
        heading: 'Child Safeguarding & Professional Boundaries',
        body: 'Tutors must maintain strictly professional, respectful communication with learners and parents through approved platform channels, never solicit private off-platform payments from assigned students, and immediately report safeguarding concerns to administration.',
      },
      {
        heading: 'Confidentiality & Data Protection',
        body: 'Learner identities, parent phone numbers, exam scores, and school records accessed in the Tutor Portal are strictly confidential and must never be exported, shared on personal social media, or retained after an assignment ends.',
      },
      {
        heading: 'Remuneration & Independent Status',
        body: 'Tutor remuneration, payout schedules, and engagement status (independent instructor or staff) are governed by the specific signed Tutor Agreement issued upon administrative approval, and settlements are tracked transparently in the portal wallet.',
      },
    ],
  },
  {
    id: 'technology',
    label: 'Technology & Creative Services',
    title: 'Schedule E — Technology & Creative Services Terms',
    summary:
      'Defines project scoping, milestone billing, revision limits, intellectual property handover, and maintenance for client work.',
    clauses: [
      {
        heading: 'Scope, Deposits & Milestones',
        body: 'Each client project is scoped in a written Statement of Work (SOW) specifying deliverables, timeline, deposit (typically staged across kickoff, design/build milestones, and final handover), and included revision rounds. Out-of-scope additions are quoted separately before work begins.',
      },
      {
        heading: 'Intellectual Property & Reusable Components',
        body: 'Upon receipt of full agreed milestone payment, custom source code, graphics, and deliverables created specifically for the client transfer to the client. Jaystarbliss Studios retains ownership of pre-existing internal libraries and reusable tooling (granting the client a perpetual licence to use them within the delivered product). Third-party software, fonts, domains, and cloud hosting remain subject to their respective provider licences.',
      },
      {
        heading: 'Client Delays, Cancellation & Portfolio Credit',
        body: 'Timelines pause reasonably during client content or feedback delays. If a project is cancelled mid-engagement, fees cover completed milestones and documented work performed to date, with any unearned advance refunded fairly. Portfolio showcasing of completed client work respects contractual NDA restrictions.',
      },
    ],
  },
];

export function buildCookiePolicySections(identity: LegalIdentity): LegalSection[] {
  return [
    {
      id: 'cookie-overview',
      number: '01',
      title: 'Why We Publish This Notice (NDPC GAID 2025)',
      paragraphs: [
        `This Cookie & Device Storage Notice explains how ${identity.legalEntityName} uses browser cookies, localStorage, sessionStorage, and IndexedDB on ${identity.canonicalDomain}. Under the NDPC General Application and Implementation Directive (GAID) 2025, non-essential tracking technologies require your clear, affirmative consent before they operate.`,
      ],
    },
    {
      id: 'cookie-necessary',
      number: '02',
      title: 'Strictly Necessary Technologies (Always Active)',
      paragraphs: [
        'Strictly necessary technologies keep our platform secure, authenticate portal users, remember your privacy choices, and support accessibility preferences such as Light/Dark theme and High Contrast mode. Because the portal cannot function securely without them, they remain active at all times.',
        'Browser-Side Firestore Cache (IndexedDB) Disclosure: To keep student lessons, timetables, and portals responsive even during brief internet drops, our Firebase client uses browser-side persistent caching (IndexedDB). On shared family computers or school computer labs, always use the Sign Out button when you finish your session so cached portal information is cleared and inaccessible to subsequent users.',
      ],
    },
    {
      id: 'cookie-optional',
      number: '03',
      title: 'Optional Categories (Disabled Until You Opt In)',
      paragraphs: [
        'Optional technologies are strictly turned OFF by default until you click "Accept all" or enable a specific category inside Cookie Preferences:',
      ],
      bullets: [
        'Analytics & Performance: Helps us measure aggregate page speed, course discovery journeys, and broken links so we can improve the platform.',
        'Marketing & Campaign Preferences: Remembers promotional banner interactions and helps us evaluate interest in seasonal programmes without selling personal profiles to third-party data brokers.',
      ],
    },
    {
      id: 'cookie-manage',
      number: '04',
      title: 'Managing or Withdrawing Consent',
      paragraphs: [
        'You can change or withdraw your cookie preferences at any time by clicking "Cookie Preferences" in the website footer or using the interactive preference panel on this page. You may also clear cookies and site data directly through your browser settings, though clearing necessary storage will sign you out of active portal sessions.',
      ],
    },
  ];
}

export function buildRefundPolicySections(identity: LegalIdentity): LegalSection[] {
  return [
    {
      id: 'refund-commitment',
      number: '01',
      title: 'Our Commitment to Fair, Transparent Billing (FCCPA)',
      paragraphs: [
        `${identity.legalEntityName} follows the consumer fairness and transparent pricing principles of Nigeria’s Federal Competition and Consumer Protection Act (FCCPA). We disclose total tuition fees, billing cycles, setup fees (if any), and refund rules before you pay—never hidden after checkout.`,
      ],
    },
    {
      id: 'refund-pre-start',
      number: '02',
      title: '7-Day Pre-Start Full Refund Window (Educational Programmes)',
      paragraphs: [
        'If you pay for a standard individual or parent-enrolled educational programme and decide to withdraw at least 7 calendar days before the scheduled programme start date (or within 7 calendar days of payment if the programme has not yet commenced and no live classes or downloadable paid modules have been consumed), you are entitled to a 100% refund of the tuition paid, less any non-recoverable third-party payment gateway fee where permitted by law.',
      ],
      callout: {
        title: 'Summary Shown Before Checkout',
        body: 'Full tuition refund if cancelled before programme start within our 7-day pre-start window · Fair pro-rata credit or transfer options after start · Instant self-service auto-renewal cancellation for recurring plans.',
      },
    },
    {
      id: 'refund-post-start',
      number: '03',
      title: 'Withdrawals After Programme Commencement',
      paragraphs: [
        'Once a cohort or mentorship track has started, instructional capacity and tutor schedules are already committed. However, we handle genuine hardship or service concerns fairly:',
      ],
      bullets: [
        'Service Failure by Jaystarbliss Studios: If we cancel a programme or fail to deliver the scheduled instruction as described, you may choose either a full refund for all undelivered sessions or a free transfer to an equivalent cohort.',
        'Voluntary Withdrawal After Start (Within First 25% of Programme): Eligible for either a cohort deferral/programme credit or a fair pro-rata refund covering unconsumed remaining sessions, minus a reasonable administrative processing fee disclosed upon review.',
        'Late Withdrawal (After 25% Completion): Generally eligible for programme credit or cohort rescheduling upon documented medical or exceptional circumstances rather than a cash refund.',
      ],
    },
    {
      id: 'refund-recurring',
      number: '04',
      title: 'Recurring Paystack Subscriptions & Auto-Renewal Cancellation',
      paragraphs: [
        'Students enrolled in recurring monthly, quarterly, or annual Paystack programme plans may cancel auto-renewal at any time directly inside the Billing Center before the next renewal date. Cancelling auto-renewal stops all future charges while preserving access through the end of your already-paid billing cycle.',
        'If a recurring charge fails, only that specific programme enters its grace period—your other active programmes remain completely unaffected. If an erroneous duplicate renewal charge occurs, we refund the duplicate charge in full upon verification.',
        'Non-Cash Make-Up Credits & Complimentary Deferrals: Same-week replacement sessions, Missed Class Bank credits, and Complimentary Make-Up Month awards (whether delivered as extra make-up sessions or a one-cycle non-cash billing deferral) are strictly non-cash educational accommodations. They carry no cash surrender value, are not redeemable for monetary refunds, and do not alter previously settled Paystack or verified cash payment receipts.',
      ],
    },
    {
      id: 'refund-paystack-verification',
      number: '05',
      title: 'Paystack Verification, Pending Payments & Reversals',
      paragraphs: [
        'All online payments are confirmed server-side against Paystack’s verified transaction records. Pending, abandoned, or unverified payments do not activate paid portal access. If your bank debited your account for a transaction that failed to settle on Paystack, Paystack and your card issuer normally auto-reverse the funds within 1–7 business days; you can also share your transaction reference with our support team for immediate reconciliation assistance.',
        'Where a payment is reversed or refunded after enrolment activation, the corresponding unpaid enrolment or subscription access is automatically paused or updated to reflect the true settled balance.',
      ],
    },
    {
      id: 'refund-schools-tech',
      number: '06',
      title: 'School Partnerships & Technology Client Projects',
      paragraphs: [
        'School Partnership billing terms, termly deposits, and institutional cancellation windows are governed by the signed School Partnership Agreement.',
        'For Technology & Creative Services engagements, initial deposits secure engineering and design allocation and cover discovery/architecture work. If a client cancels a project prior to completion, fees are reconciled transparently against completed milestones and documented hours delivered up to the cancellation date, and any unearned advance balance is refunded within 14 business days.',
      ],
    },
    {
      id: 'refund-how-to-request',
      number: '07',
      title: 'How to Request a Refund or Billing Review',
      paragraphs: [
        `To request a refund, billing review, or cohort transfer, email ${identity.supportEmail} (or open a Billing Support ticket inside your portal) with your full name, programme title, Paystack payment reference, and reason for the request. We acknowledge billing requests within 2 business days and process approved refunds back to the original payment method or verified bank account within 7–14 business days.`,
      ],
    },
  ];
}
