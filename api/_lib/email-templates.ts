/**
 * Jaystarbliss Studios — Reusable Email Design System, 21 System Templates,
 * Curated Media Library & Automated Default Template Resolver.
 *
 * Pure TypeScript module (zero Node.js built-ins) so it runs identically in:
 *  - Netlify Functions (server-side Resend email rendering)
 *  - React Admin Portal (live desktop/mobile email preview & Template Studio)
 *  - Node.js unit tests
 */

export type EmailLayoutVariant =
  | "editorial_hero"
  | "transactional_minimal"
  | "billing_summary"
  | "academic_report"
  | "newsletter_feature";

export type EmailTemplateCategoryGroup =
  | "onboarding"
  | "admissions"
  | "billing"
  | "academic"
  | "announcements"
  | "security";

export type SystemEmailTemplateId =
  | "welcome_signup"
  | "parent_onboarding"
  | "student_onboarding"
  | "tutor_onboarding"
  | "school_onboarding"
  | "admission_approved"
  | "admission_rejected"
  | "enrollment_update"
  | "payment_reminder"
  | "payment_due_today"
  | "payment_receipt"
  | "payment_failed"
  | "subscription_renewed"
  | "subscription_overdue"
  | "access_restriction"
  | "academic_notification"
  | "class_timezone_adjustment"
  | "performance_report"
  | "school_report"
  | "general_announcement"
  | "newsletter"
  | "account_security";

export type EmailTemplateStatus = "PUBLISHED" | "DRAFT";

export interface EmailHighlightItem {
  label: string;
  value: string;
}

export interface EmailHighlightBox {
  title: string;
  items: EmailHighlightItem[];
}

export interface EmailTemplateDefinition {
  id: string;
  systemKey?: SystemEmailTemplateId;
  name: string;
  categoryGroup: EmailTemplateCategoryGroup;
  categoryLabel: string;
  layoutVariant: EmailLayoutVariant;
  recipientTypes: string[];
  description: string;
  status: EmailTemplateStatus;
  isSystem: boolean;
  lockedFromOverride?: boolean;
  version: number;
  subject: string;
  previewText: string;
  eyebrow: string;
  heading: string;
  greeting: string;
  bodyParagraphs: string[];
  heroImageUrl?: string;
  heroImageAlt?: string;
  accentColor?: string;
  highlightBox?: EmailHighlightBox;
  ctaText?: string;
  ctaUrl?: string;
  secondaryNote?: string;
  footerNote: string;
  updatedAt?: string;
  updatedBy?: string;
}

export interface AutomatedEmailEventSlot {
  eventKey: SystemEmailTemplateId;
  label: string;
  group: EmailTemplateCategoryGroup;
  groupLabel: string;
  description: string;
  defaultTemplateId: SystemEmailTemplateId;
  lockedSystemOnly?: boolean;
}

export type EmailDisplayPriority = "normal" | "high" | "urgent";

export interface EmailRenderInput {
  templateId?: string;
  layoutVariant?: EmailLayoutVariant;
  eyebrow?: string;
  priority?: EmailDisplayPriority;
  title: string;
  previewText?: string;
  greeting?: string;
  messageLines: string[];
  heroImageUrl?: string;
  heroImageAlt?: string;
  accentColor?: string;
  statusTone?: "neutral" | "success" | "warning" | "danger" | "info";
  highlightBox?: EmailHighlightBox;
  cta?: {
    text: string;
    url: string;
  };
  secondaryNote?: string;
  footerNote?: string;
  publicAppUrl?: string;
  logoUrl?: string;
  supportEmail?: string;
  unsubscribeUrl?: string;
}

export interface CuratedEmailMediaAsset {
  id: string;
  title: string;
  category:
    | "Technology & Coding"
    | "Students & Learning"
    | "Classrooms & Schools"
    | "Creative & Design"
    | "Admissions & Welcome"
    | "Academic Achievement"
    | "Billing & Notices";
  url: string;
  thumbnailUrl: string;
  alt: string;
  photographer: string;
  provider: "Pexels" | "Jaystarbliss";
}

export const DEFAULT_PUBLIC_APP_URL = "https://jaystarblissstudios.com";
export const DEFAULT_SUPPORT_EMAIL = "info@jaystarblissstudios.com";

export function escapeEmailHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Validates that an image URL is a public HTTPS asset safe for email clients.
 */
export function sanitizeEmailImageUrl(url: unknown): string | null {
  const trimmed = String(url || "").trim();
  if (!trimmed || trimmed.length > 2048) return null;
  if (trimmed.startsWith("https://")) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== "https:") return null;
      return parsed.toString();
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Validates and resolves an email CTA / navigation link URL safely.
 * Blocks javascript:, data:, vbscript:, and malformed URLs.
 */
export function sanitizeEmailActionUrl(
  url: unknown,
  publicAppUrl: string = DEFAULT_PUBLIC_APP_URL
): string {
  const base = String(publicAppUrl || DEFAULT_PUBLIC_APP_URL).replace(/\/+$/, "");
  const trimmed = String(url || "").trim();
  if (!trimmed) return `${base}/portal`;
  if (trimmed.startsWith("/")) {
    return `${base}${trimmed}`;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
  } catch {
    // Fall through to safe default
  }
  return `${base}/portal`;
}

export function resolveJaystarblissLogoUrl(publicAppUrl: string = DEFAULT_PUBLIC_APP_URL): string {
  const base = String(publicAppUrl || DEFAULT_PUBLIC_APP_URL).replace(/\/+$/, "");
  return `${base}/logo.png`;
}

/**
 * Curated, publicly accessible HTTPS photography library for email headers & banners.
 * All URLs use clean Pexels CDN links (fast, public, no auth headers required by email clients).
 */
export const CURATED_EMAIL_MEDIA_LIBRARY: CuratedEmailMediaAsset[] = [
  {
    id: "media_welcome_studio",
    title: "Modern Creative & Coding Studio",
    category: "Admissions & Welcome",
    url: "https://images.pexels.com/photos/3183150/pexels-photo-3183150.jpeg?auto=compress&cs=tinysrgb&w=1200",
    thumbnailUrl: "https://images.pexels.com/photos/3183150/pexels-photo-3183150.jpeg?auto=compress&cs=tinysrgb&w=480",
    alt: "Collaborative digital learning studio at Jaystarbliss Studios",
    photographer: "fauxels",
    provider: "Pexels",
  },
  {
    id: "media_coding_workspace",
    title: "Software Engineering Workspace",
    category: "Technology & Coding",
    url: "https://images.pexels.com/photos/546819/pexels-photo-546819.jpeg?auto=compress&cs=tinysrgb&w=1200",
    thumbnailUrl: "https://images.pexels.com/photos/546819/pexels-photo-546819.jpeg?auto=compress&cs=tinysrgb&w=480",
    alt: "Clean code on a modern developer workstation",
    photographer: "Luis Gomes",
    provider: "Pexels",
  },
  {
    id: "media_young_coder",
    title: "Student Learning Code & Robotics",
    category: "Students & Learning",
    url: "https://images.pexels.com/photos/4145153/pexels-photo-4145153.jpeg?auto=compress&cs=tinysrgb&w=1200",
    thumbnailUrl: "https://images.pexels.com/photos/4145153/pexels-photo-4145153.jpeg?auto=compress&cs=tinysrgb&w=480",
    alt: "Student engaged in interactive digital education",
    photographer: "Julia M Cameron",
    provider: "Pexels",
  },
  {
    id: "media_parent_child_learning",
    title: "Parent & Child Guided Study",
    category: "Students & Learning",
    url: "https://images.pexels.com/photos/4260325/pexels-photo-4260325.jpeg?auto=compress&cs=tinysrgb&w=1200",
    thumbnailUrl: "https://images.pexels.com/photos/4260325/pexels-photo-4260325.jpeg?auto=compress&cs=tinysrgb&w=480",
    alt: "Parent supporting a student learning on a laptop",
    photographer: "August de Richelieu",
    provider: "Pexels",
  },
  {
    id: "media_school_classroom",
    title: "Partner School Digital Literacy Classroom",
    category: "Classrooms & Schools",
    url: "https://images.pexels.com/photos/8613089/pexels-photo-8613089.jpeg?auto=compress&cs=tinysrgb&w=1200",
    thumbnailUrl: "https://images.pexels.com/photos/8613089/pexels-photo-8613089.jpeg?auto=compress&cs=tinysrgb&w=480",
    alt: "Students collaborating in a modern digital literacy classroom",
    photographer: "Yan Krukau",
    provider: "Pexels",
  },
  {
    id: "media_tutor_mentorship",
    title: "Tutor & Instructor Mentorship",
    category: "Classrooms & Schools",
    url: "https://images.pexels.com/photos/3184328/pexels-photo-3184328.jpeg?auto=compress&cs=tinysrgb&w=1200",
    thumbnailUrl: "https://images.pexels.com/photos/3184328/pexels-photo-3184328.jpeg?auto=compress&cs=tinysrgb&w=480",
    alt: "Educators and mentors collaborating on curriculum",
    photographer: "fauxels",
    provider: "Pexels",
  },
  {
    id: "media_creative_design",
    title: "Digital Product & Graphic Design",
    category: "Creative & Design",
    url: "https://images.pexels.com/photos/196644/pexels-photo-196644.jpeg?auto=compress&cs=tinysrgb&w=1200",
    thumbnailUrl: "https://images.pexels.com/photos/196644/pexels-photo-196644.jpeg?auto=compress&cs=tinysrgb&w=480",
    alt: "Clean UI wireframes and digital design workspace",
    photographer: "picjumbo.com",
    provider: "Pexels",
  },
  {
    id: "media_academic_achievement",
    title: "Academic Excellence & Graduation",
    category: "Academic Achievement",
    url: "https://images.pexels.com/photos/267885/pexels-photo-267885.jpeg?auto=compress&cs=tinysrgb&w=1200",
    thumbnailUrl: "https://images.pexels.com/photos/267885/pexels-photo-267885.jpeg?auto=compress&cs=tinysrgb&w=480",
    alt: "Celebrating academic achievement and milestones",
    photographer: "Pixabay",
    provider: "Pexels",
  },
  {
    id: "media_admissions_desk",
    title: "Admissions & Enrollment Welcome",
    category: "Admissions & Welcome",
    url: "https://images.pexels.com/photos/3184291/pexels-photo-3184291.jpeg?auto=compress&cs=tinysrgb&w=1200",
    thumbnailUrl: "https://images.pexels.com/photos/3184291/pexels-photo-3184291.jpeg?auto=compress&cs=tinysrgb&w=480",
    alt: "Warm welcome for newly admitted learners and families",
    photographer: "fauxels",
    provider: "Pexels",
  },
  {
    id: "media_analytics_report",
    title: "Academic Performance & Analytics",
    category: "Academic Achievement",
    url: "https://images.pexels.com/photos/590022/pexels-photo-590022.jpeg?auto=compress&cs=tinysrgb&w=1200",
    thumbnailUrl: "https://images.pexels.com/photos/590022/pexels-photo-590022.jpeg?auto=compress&cs=tinysrgb&w=480",
    alt: "Clean academic progress report and assessment metrics",
    photographer: "Lukas",
    provider: "Pexels",
  },
  {
    id: "media_robotics_hardware",
    title: "Robotics & Creative Technology",
    category: "Technology & Coding",
    url: "https://images.pexels.com/photos/2599244/pexels-photo-2599244.jpeg?auto=compress&cs=tinysrgb&w=1200",
    thumbnailUrl: "https://images.pexels.com/photos/2599244/pexels-photo-2599244.jpeg?auto=compress&cs=tinysrgb&w=480",
    alt: "Modern digital literacy and robotics learning",
    photographer: "Alex Knight",
    provider: "Pexels",
  },
  {
    id: "media_clean_billing",
    title: "Minimalist Desk & Notices",
    category: "Billing & Notices",
    url: "https://images.pexels.com/photos/6694543/pexels-photo-6694543.jpeg?auto=compress&cs=tinysrgb&w=1200",
    thumbnailUrl: "https://images.pexels.com/photos/6694543/pexels-photo-6694543.jpeg?auto=compress&cs=tinysrgb&w=480",
    alt: "Clean desk representing transparent billing and administration",
    photographer: "Tima Miroshnichenko",
    provider: "Pexels",
  },
  {
    id: "media_billing_calendar",
    title: "Schedule & Renewal Planning",
    category: "Billing & Notices",
    url: "https://images.pexels.com/photos/4386321/pexels-photo-4386321.jpeg?auto=compress&cs=tinysrgb&w=1200",
    thumbnailUrl: "https://images.pexels.com/photos/4386321/pexels-photo-4386321.jpeg?auto=compress&cs=tinysrgb&w=480",
    alt: "Clean financial planning and tuition schedule workspace",
    photographer: "Karolina Grabowska",
    provider: "Pexels",
  },
  {
    id: "media_payment_receipt",
    title: "Confirmed Payment & Receipt",
    category: "Billing & Notices",
    url: "https://images.pexels.com/photos/4968630/pexels-photo-4968630.jpeg?auto=compress&cs=tinysrgb&w=1200",
    thumbnailUrl: "https://images.pexels.com/photos/4968630/pexels-photo-4968630.jpeg?auto=compress&cs=tinysrgb&w=480",
    alt: "Confirmed digital payment and official receipt",
    photographer: "Karolina Grabowska",
    provider: "Pexels",
  },
  {
    id: "media_payment_support",
    title: "Billing Support & Card Review",
    category: "Billing & Notices",
    url: "https://images.pexels.com/photos/4386431/pexels-photo-4386431.jpeg?auto=compress&cs=tinysrgb&w=1200",
    thumbnailUrl: "https://images.pexels.com/photos/4386431/pexels-photo-4386431.jpeg?auto=compress&cs=tinysrgb&w=480",
    alt: "Reviewing payment details and billing options securely",
    photographer: "Karolina Grabowska",
    provider: "Pexels",
  },
  {
    id: "media_student_study",
    title: "Focused Online Digital Learning",
    category: "Students & Learning",
    url: "https://images.pexels.com/photos/4144923/pexels-photo-4144923.jpeg?auto=compress&cs=tinysrgb&w=1200",
    thumbnailUrl: "https://images.pexels.com/photos/4144923/pexels-photo-4144923.jpeg?auto=compress&cs=tinysrgb&w=480",
    alt: "Learner focused on online digital literacy coursework",
    photographer: "Julia M Cameron",
    provider: "Pexels",
  },
  {
    id: "media_admissions_guidance",
    title: "Admissions Consultation & Guidance",
    category: "Admissions & Welcome",
    url: "https://images.pexels.com/photos/3184465/pexels-photo-3184465.jpeg?auto=compress&cs=tinysrgb&w=1200",
    thumbnailUrl: "https://images.pexels.com/photos/3184465/pexels-photo-3184465.jpeg?auto=compress&cs=tinysrgb&w=480",
    alt: "Admissions guidance and learner support team",
    photographer: "fauxels",
    provider: "Pexels",
  },
  {
    id: "media_account_security",
    title: "Protected Account & Security",
    category: "Technology & Coding",
    url: "https://images.pexels.com/photos/60504/security-protection-anti-virus-software-60504.jpeg?auto=compress&cs=tinysrgb&w=1200",
    thumbnailUrl: "https://images.pexels.com/photos/60504/security-protection-anti-virus-software-60504.jpeg?auto=compress&cs=tinysrgb&w=480",
    alt: "Account security and password protection",
    photographer: "Pixabay",
    provider: "Pexels",
  },
];

/**
 * 21 Distinct, Reusable Jaystarbliss Studios System Email Templates.
 */
export const SYSTEM_EMAIL_TEMPLATES: EmailTemplateDefinition[] = [
  // ── ONBOARDING & WELCOME (5) ────────────────────────────────────────────────
  {
    id: "welcome_signup",
    systemKey: "welcome_signup",
    name: "Welcome Sign-Up Email",
    categoryGroup: "onboarding",
    categoryLabel: "Onboarding & Welcome",
    layoutVariant: "editorial_hero",
    recipientTypes: ["Parent", "Student", "Tutor", "School"],
    description:
      "Sent immediately when a new parent, independent student, tutor, or school creates a Jaystarbliss Studios account.",
    status: "PUBLISHED",
    isSystem: true,
    version: 1,
    subject: "Welcome to Jaystarbliss Studios — Thank You for Signing Up",
    previewText: "Your Jaystarbliss Studios account is ready. Here is how to get started.",
    eyebrow: "WELCOME TO JAYSTARBLISS",
    heading: "Thank you for joining Jaystarbliss Studios",
    greeting: "Hello {{recipientName}},",
    bodyParagraphs: [
      "Welcome to Jaystarbliss Studios. We are delighted to welcome you to our global digital literacy community for kids and adults.",
      "Your portal account has been created successfully. Sign in anytime to explore programmes, follow your onboarding checklist, and connect with our admissions and academic teams.",
    ],
    heroImageUrl: CURATED_EMAIL_MEDIA_LIBRARY[0].url,
    heroImageAlt: CURATED_EMAIL_MEDIA_LIBRARY[0].alt,
    accentColor: "#B91C1C",
    highlightBox: {
      title: "Account Summary",
      items: [
        { label: "Account Type", value: "{{roleLabel}}" },
        { label: "Registered Email", value: "{{recipientEmail}}" },
        { label: "Portal Access", value: "Ready to Sign In" },
      ],
    },
    ctaText: "Open Your Portal",
    ctaUrl: "/portal",
    footerNote:
      "Thank you for choosing Jaystarbliss Studios. Reply directly to this email if you ever need assistance.",
  },
  {
    id: "parent_onboarding",
    systemKey: "parent_onboarding",
    name: "Parent / Guardian Onboarding",
    categoryGroup: "onboarding",
    categoryLabel: "Onboarding & Welcome",
    layoutVariant: "editorial_hero",
    recipientTypes: ["Parent"],
    description:
      "Guides parents and guardians through adding learners, enrolling in programmes, and tracking academic progress.",
    status: "PUBLISHED",
    isSystem: true,
    version: 1,
    subject: "Your Parent Portal Is Ready — Jaystarbliss Studios",
    previewText: "Manage your child's learning journey, schedules, and reports in one place.",
    eyebrow: "PARENT PORTAL ONBOARDING",
    heading: "Welcome to the Jaystarbliss Parent Portal",
    greeting: "Dear {{recipientName}},",
    bodyParagraphs: [
      "Thank you for creating a Parent & Guardian account with Jaystarbliss Studios.",
      "From your dashboard you can register your children, submit programme enrolments, view class schedules, review official performance reports, and manage tuition securely.",
    ],
    heroImageUrl: CURATED_EMAIL_MEDIA_LIBRARY[3].url,
    heroImageAlt: CURATED_EMAIL_MEDIA_LIBRARY[3].alt,
    accentColor: "#B91C1C",
    highlightBox: {
      title: "Recommended Next Steps",
      items: [
        { label: "Step 1", value: "Verify your email address and sign in" },
        { label: "Step 2", value: "Add your learner profile in the Parent Portal" },
        { label: "Step 3", value: "Select a Digital Literacy, Coding, or Creative Tech track" },
      ],
    },
    ctaText: "Go to Parent Portal",
    ctaUrl: "/portal/parent",
    footerNote: "Our Parent Support Desk is always happy to assist you.",
  },
  {
    id: "student_onboarding",
    systemKey: "student_onboarding",
    name: "Student Account Setup",
    categoryGroup: "onboarding",
    categoryLabel: "Onboarding & Welcome",
    layoutVariant: "editorial_hero",
    recipientTypes: ["Student"],
    description:
      "Welcomes newly registered independent students and explains programme approval and portal activation.",
    status: "PUBLISHED",
    isSystem: true,
    version: 1,
    subject: "Welcome Aboard — Your Student Account at Jaystarbliss Studios",
    previewText: "Your student profile is set up and ready for onboarding.",
    eyebrow: "STUDENT ONBOARDING",
    heading: "Your learning journey starts here",
    greeting: "Hello {{recipientName}},",
    bodyParagraphs: [
      "Welcome to Jaystarbliss Studios! Your independent student account has been created and submitted for admissions onboarding.",
      "Sign in to your Student Portal to check your application status, review your chosen programme, and prepare for your first live studio session.",
    ],
    heroImageUrl: CURATED_EMAIL_MEDIA_LIBRARY[2].url,
    heroImageAlt: CURATED_EMAIL_MEDIA_LIBRARY[2].alt,
    accentColor: "#0F172A",
    highlightBox: {
      title: "Your Student Profile",
      items: [
        { label: "Portal", value: "Jaystarbliss Student Portal" },
        { label: "Next Step", value: "Verify email & review onboarding status" },
      ],
    },
    ctaText: "Open Student Portal",
    ctaUrl: "/portal/student",
    footerNote: "Questions about your cohort or classes? Reply directly to this email.",
  },
  {
    id: "tutor_onboarding",
    systemKey: "tutor_onboarding",
    name: "Tutor Application & Account Updates",
    categoryGroup: "onboarding",
    categoryLabel: "Onboarding & Welcome",
    layoutVariant: "editorial_hero",
    recipientTypes: ["Tutor", "Staff"],
    description:
      "Confirms tutor application receipt, verification steps, and faculty onboarding updates.",
    status: "PUBLISHED",
    isSystem: true,
    version: 1,
    subject: "Thank You for Applying to Teach at Jaystarbliss Studios",
    previewText: "We have received your faculty application and created your tutor account.",
    eyebrow: "FACULTY & TUTOR ONBOARDING",
    heading: "Welcome to the Jaystarbliss Faculty Network",
    greeting: "Hello {{recipientName}},",
    bodyParagraphs: [
      "Thank you for applying to join Jaystarbliss Studios as an educator and mentor.",
      "Our Academic Leadership team is reviewing your credentials and teaching specialization. We will notify you as soon as your profile is verified for classroom assignment.",
    ],
    heroImageUrl: CURATED_EMAIL_MEDIA_LIBRARY[5].url,
    heroImageAlt: CURATED_EMAIL_MEDIA_LIBRARY[5].alt,
    accentColor: "#0F172A",
    highlightBox: {
      title: "Application Status",
      items: [
        { label: "Role", value: "Faculty / Tutor Applicant" },
        { label: "Review Stage", value: "Under Academic Verification" },
      ],
    },
    ctaText: "View Tutor Portal",
    ctaUrl: "/portal/staff",
    footerNote: "Our Faculty Operations desk will follow up with next steps shortly.",
  },
  {
    id: "school_onboarding",
    systemKey: "school_onboarding",
    name: "School Administrator Welcome",
    categoryGroup: "onboarding",
    categoryLabel: "Onboarding & Welcome",
    layoutVariant: "editorial_hero",
    recipientTypes: ["School"],
    description:
      "Official welcome and portal activation email for partner schools and school administrators.",
    status: "PUBLISHED",
    isSystem: true,
    version: 1,
    subject: "Welcome Partner School — Jaystarbliss Studios Portal Activated",
    previewText: "Your institutional School Portal is live and ready for configuration.",
    eyebrow: "INSTITUTIONAL PARTNERSHIP",
    heading: "Welcome to Jaystarbliss Studios",
    greeting: "Dear {{recipientName}},",
    bodyParagraphs: [
      "We are pleased to welcome your institution to the Jaystarbliss Studios partner network.",
      "Your School Administrator Portal is now provisioned so your team can coordinate classes, monitor learner progress, access official academic reports, and manage institutional billing.",
    ],
    heroImageUrl: CURATED_EMAIL_MEDIA_LIBRARY[4].url,
    heroImageAlt: CURATED_EMAIL_MEDIA_LIBRARY[4].alt,
    accentColor: "#B91C1C",
    highlightBox: {
      title: "Institutional Details",
      items: [
        { label: "Portal", value: "School Administration Dashboard" },
        { label: "Status", value: "Active Partner" },
      ],
    },
    ctaText: "Access School Portal",
    ctaUrl: "/portal/school",
    footerNote: "Your dedicated institutional partnerships coordinator is available by reply.",
  },

  // ── ADMISSIONS & ENROLLMENT (3) ─────────────────────────────────────────────
  {
    id: "admission_approved",
    systemKey: "admission_approved",
    name: "Programme Admission Approval",
    categoryGroup: "admissions",
    categoryLabel: "Admissions & Enrollment",
    layoutVariant: "editorial_hero",
    recipientTypes: ["Parent", "Student"],
    description:
      "Official admission approval letter detailing approved programme, tuition, and activation steps.",
    status: "PUBLISHED",
    isSystem: true,
    version: 1,
    subject: "Admission Approved — Welcome to Your Programme",
    previewText: "Congratulations! Your Jaystarbliss Studios programme application is approved.",
    eyebrow: "ADMISSIONS OFFICE",
    heading: "Congratulations — Your admission is approved",
    greeting: "Dear {{recipientName}},",
    bodyParagraphs: [
      "We are pleased to inform you that your programme application at Jaystarbliss Studios has been officially approved.",
      "Review the tuition and enrolment summary below, then sign in to your portal to complete onboarding and unlock full class access.",
    ],
    heroImageUrl: CURATED_EMAIL_MEDIA_LIBRARY[8].url,
    heroImageAlt: CURATED_EMAIL_MEDIA_LIBRARY[8].alt,
    accentColor: "#B91C1C",
    highlightBox: {
      title: "Official Admission Summary",
      items: [
        { label: "Status", value: "Approved" },
        { label: "Next Step", value: "Complete tuition activation in Portal" },
      ],
    },
    ctaText: "Open Billing & Activate Access",
    ctaUrl: "/portal/student/payments",
    footerNote: "Congratulations from the Jaystarbliss Studios Admissions Office.",
  },
  {
    id: "admission_rejected",
    systemKey: "admission_rejected",
    name: "Admission Decision Notice",
    categoryGroup: "admissions",
    categoryLabel: "Admissions & Enrollment",
    layoutVariant: "transactional_minimal",
    recipientTypes: ["Parent", "Student"],
    description:
      "Respectful, clear admissions decision communication with guidance on alternative pathways.",
    status: "PUBLISHED",
    isSystem: true,
    version: 1,
    subject: "Update on Your Programme Application — Jaystarbliss Studios",
    previewText: "An admissions update regarding your recent application.",
    eyebrow: "ADMISSIONS DECISION",
    heading: "An update regarding your application",
    greeting: "Dear {{recipientName}},",
    bodyParagraphs: [
      "Thank you for your interest in Jaystarbliss Studios and for submitting your programme application.",
      "After careful review, we are unable to approve this request at this time. Please review any notes from our Admissions Team or reply directly so we can recommend an alternative track or upcoming cohort.",
    ],
    heroImageUrl: CURATED_EMAIL_MEDIA_LIBRARY[16].url,
    heroImageAlt: CURATED_EMAIL_MEDIA_LIBRARY[16].alt,
    accentColor: "#334155",
    ctaText: "Explore Available Programmes",
    ctaUrl: "/programs",
    footerNote: "Reply directly to this message to speak with an admissions advisor.",
  },
  {
    id: "enrollment_update",
    systemKey: "enrollment_update",
    name: "Application & Registration Status",
    categoryGroup: "admissions",
    categoryLabel: "Admissions & Enrollment",
    layoutVariant: "editorial_hero",
    recipientTypes: ["Parent", "Student", "School"],
    description:
      "Communicates enrolment submission receipts, status progressions, and cohort placement updates.",
    status: "PUBLISHED",
    isSystem: true,
    version: 1,
    subject: "Enrollment Status Update — Jaystarbliss Studios",
    previewText: "There is a new update on your Jaystarbliss Studios enrollment.",
    eyebrow: "ENROLLMENT UPDATE",
    heading: "Your enrollment status has been updated",
    greeting: "Dear {{recipientName}},",
    bodyParagraphs: [
      "We have recorded a new update on your Jaystarbliss Studios programme enrollment.",
      "Sign in to your portal to view full programme schedules, assigned tutors, and next steps.",
    ],
    heroImageUrl: CURATED_EMAIL_MEDIA_LIBRARY[15].url,
    heroImageAlt: CURATED_EMAIL_MEDIA_LIBRARY[15].alt,
    accentColor: "#0F172A",
    ctaText: "View Enrollment Details",
    ctaUrl: "/portal",
    footerNote: "For enrollment support, reply directly to this email.",
  },

  // ── BILLING & PAYMENTS (7) ──────────────────────────────────────────────────
  {
    id: "payment_reminder",
    systemKey: "payment_reminder",
    name: "Upcoming Payment Reminder",
    categoryGroup: "billing",
    categoryLabel: "Billing & Payments",
    layoutVariant: "billing_summary",
    recipientTypes: ["Parent", "Student", "School"],
    description:
      "Advance 7-day courtesy billing reminder ahead of an upcoming tuition or subscription due date.",
    status: "PUBLISHED",
    isSystem: true,
    version: 1,
    subject: "Upcoming Tuition Renewal Reminder — Jaystarbliss Studios",
    previewText: "A friendly reminder that your upcoming billing cycle is due in 7 days.",
    eyebrow: "BILLING REMINDER",
    heading: "Your upcoming renewal is due soon",
    greeting: "Dear {{recipientName}},",
    bodyParagraphs: [
      "This is a courtesy reminder that your upcoming tuition or subscription renewal at Jaystarbliss Studios is scheduled soon.",
      "Completing payment on or before the due date guarantees uninterrupted access to live classes, assignments, and Coding Lab.",
    ],
    heroImageUrl: CURATED_EMAIL_MEDIA_LIBRARY[12].url,
    heroImageAlt: CURATED_EMAIL_MEDIA_LIBRARY[12].alt,
    accentColor: "#0F172A",
    highlightBox: {
      title: "Billing Summary",
      items: [
        { label: "Status", value: "Upcoming Renewal" },
        { label: "Payment Portal", value: "Secure Online Paystack Checkout" },
      ],
    },
    ctaText: "Open Billing Center",
    ctaUrl: "/portal",
    footerNote: "If you have already settled this invoice, please disregard this reminder.",
  },
  {
    id: "payment_due_today",
    systemKey: "payment_due_today",
    name: "Payment Due Today Notice",
    categoryGroup: "billing",
    categoryLabel: "Billing & Payments",
    layoutVariant: "billing_summary",
    recipientTypes: ["Parent", "Student", "School"],
    description:
      "Immediate payment-due notice highlighting the active grace period window.",
    status: "PUBLISHED",
    isSystem: true,
    version: 1,
    subject: "Payment Due Today — 7-Day Grace Period Active",
    previewText: "Your Jaystarbliss Studios tuition payment is due today.",
    eyebrow: "PAYMENT DUE TODAY",
    heading: "Your subscription payment is due today",
    greeting: "Dear {{recipientName}},",
    bodyParagraphs: [
      "Your scheduled tuition payment for Jaystarbliss Studios is due today.",
      "A 7-day grace period is now active. Please settle your balance before the grace window closes to keep full portal access active without interruption.",
    ],
    heroImageUrl: CURATED_EMAIL_MEDIA_LIBRARY[11].url,
    heroImageAlt: CURATED_EMAIL_MEDIA_LIBRARY[11].alt,
    accentColor: "#B91C1C",
    ctaText: "Complete Payment Now",
    ctaUrl: "/portal",
    footerNote: "Need billing assistance or an invoice copy? Reply directly to this email.",
  },
  {
    id: "payment_receipt",
    systemKey: "payment_receipt",
    name: "Official Payment Receipt",
    categoryGroup: "billing",
    categoryLabel: "Billing & Payments",
    layoutVariant: "transactional_minimal",
    recipientTypes: ["Parent", "Student", "School"],
    description:
      "Verified payment confirmation and structured receipt issued after server-verified settlement.",
    status: "PUBLISHED",
    isSystem: true,
    version: 1,
    subject: "Payment Confirmed & Receipt — Jaystarbliss Studios",
    previewText: "Thank you. Your payment has been verified and recorded.",
    eyebrow: "OFFICIAL RECEIPT",
    heading: "Payment confirmed",
    greeting: "Dear {{recipientName}},",
    bodyParagraphs: [
      "Thank you for your payment. Your transaction has been verified and applied to your Jaystarbliss Studios account.",
      "A summary of your payment is included below, and your full receipt archive remains available anytime in your Billing Center.",
    ],
    heroImageUrl: CURATED_EMAIL_MEDIA_LIBRARY[13].url,
    heroImageAlt: CURATED_EMAIL_MEDIA_LIBRARY[13].alt,
    accentColor: "#15803D",
    ctaText: "View Billing History & Receipts",
    ctaUrl: "/portal",
    footerNote: "Please retain this confirmation email for your financial records.",
  },
  {
    id: "payment_failed",
    systemKey: "payment_failed",
    name: "Failed Transaction Notice",
    categoryGroup: "billing",
    categoryLabel: "Billing & Payments",
    layoutVariant: "transactional_minimal",
    recipientTypes: ["Parent", "Student", "School"],
    description:
      "Clear, helpful notice when a payment or recurring card charge could not be completed.",
    status: "PUBLISHED",
    isSystem: true,
    version: 1,
    subject: "Action Required: Payment Could Not Be Completed",
    previewText: "Your recent payment attempt was unsuccessful. Please retry in your Billing Center.",
    eyebrow: "PAYMENT UNSUCCESSFUL",
    heading: "We could not process your payment",
    greeting: "Dear {{recipientName}},",
    bodyParagraphs: [
      "Your recent payment attempt could not be completed by your bank or card issuer.",
      "Please sign in to your Billing Center to review your payment details and retry so your learning access remains uninterrupted.",
    ],
    heroImageUrl: CURATED_EMAIL_MEDIA_LIBRARY[14].url,
    heroImageAlt: CURATED_EMAIL_MEDIA_LIBRARY[14].alt,
    accentColor: "#B91C1C",
    ctaText: "Retry Payment in Billing Center",
    ctaUrl: "/portal",
    footerNote: "If your bank debited your account despite this alert, reply with your transaction reference.",
  },
  {
    id: "subscription_renewed",
    systemKey: "subscription_renewed",
    name: "Subscription Renewal Confirmed",
    categoryGroup: "billing",
    categoryLabel: "Billing & Payments",
    layoutVariant: "transactional_minimal",
    recipientTypes: ["Parent", "Student", "School"],
    description:
      "Confirms a successful recurring subscription renewal and updated access period.",
    status: "PUBLISHED",
    isSystem: true,
    version: 1,
    subject: "Subscription Renewed Successfully — Jaystarbliss Studios",
    previewText: "Your recurring learning subscription has been renewed.",
    eyebrow: "SUBSCRIPTION RENEWED",
    heading: "Your subscription has been renewed",
    greeting: "Dear {{recipientName}},",
    bodyParagraphs: [
      "Your Jaystarbliss Studios subscription renewal has been verified and your active access period has been extended.",
      "Thank you for continuing your learning journey with us.",
    ],
    heroImageUrl: CURATED_EMAIL_MEDIA_LIBRARY[10].url,
    heroImageAlt: CURATED_EMAIL_MEDIA_LIBRARY[10].alt,
    accentColor: "#15803D",
    ctaText: "View Subscription Details",
    ctaUrl: "/portal",
    footerNote: "You can inspect upcoming billing dates anytime inside your portal.",
  },
  {
    id: "subscription_overdue",
    systemKey: "subscription_overdue",
    name: "Overdue Subscription Notice",
    categoryGroup: "billing",
    categoryLabel: "Billing & Payments",
    layoutVariant: "billing_summary",
    recipientTypes: ["Parent", "Student", "School"],
    description:
      "Notifies account holders of an overdue subscription balance requiring prompt settlement.",
    status: "PUBLISHED",
    isSystem: true,
    version: 1,
    subject: "Overdue Subscription Balance — Action Required",
    previewText: "Your Jaystarbliss Studios subscription balance is currently overdue.",
    eyebrow: "OVERDUE BALANCE",
    heading: "Your subscription balance is overdue",
    greeting: "Dear {{recipientName}},",
    bodyParagraphs: [
      "Our records indicate an overdue tuition balance on your Jaystarbliss Studios account.",
      "Please complete payment promptly in your Billing Center to prevent service disruption.",
    ],
    heroImageUrl: CURATED_EMAIL_MEDIA_LIBRARY[11].url,
    heroImageAlt: CURATED_EMAIL_MEDIA_LIBRARY[11].alt,
    accentColor: "#B91C1C",
    ctaText: "Settle Overdue Balance",
    ctaUrl: "/portal",
    footerNote: "Contact our Accounts Desk by replying to this message if you need a payment plan.",
  },
  {
    id: "access_restriction",
    systemKey: "access_restriction",
    name: "Portal Access Restriction Notice",
    categoryGroup: "billing",
    categoryLabel: "Billing & Payments",
    layoutVariant: "transactional_minimal",
    recipientTypes: ["Parent", "Student", "School"],
    description:
      "Formal notice when a grace period expires and billing-related portal restriction is activated.",
    status: "PUBLISHED",
    isSystem: true,
    version: 1,
    subject: "Portal Access Temporarily Restricted — Outstanding Balance",
    previewText: "Your grace period has ended. Settle your balance to restore immediate access.",
    eyebrow: "ACCESS RESTRICTION",
    heading: "Portal access is temporarily restricted",
    greeting: "Dear {{recipientName}},",
    bodyParagraphs: [
      "Because the billing grace period has expired with an unpaid balance, portal access to classes and assessments has been temporarily restricted.",
      "Full access is restored automatically as soon as payment is verified in your Billing Center.",
    ],
    heroImageUrl: CURATED_EMAIL_MEDIA_LIBRARY[14].url,
    heroImageAlt: CURATED_EMAIL_MEDIA_LIBRARY[14].alt,
    accentColor: "#991B1B",
    ctaText: "Pay Now & Restore Access",
    ctaUrl: "/portal",
    footerNote: "Already paid via bank transfer? Reply with your receipt so we can expedite verification.",
  },

  // ── ACADEMIC & REPORTS (3) ──────────────────────────────────────────────────
  {
    id: "academic_notification",
    systemKey: "academic_notification",
    name: "Academic & Class Notification",
    categoryGroup: "academic",
    categoryLabel: "Academic & Reports",
    layoutVariant: "academic_report",
    recipientTypes: ["Parent", "Student", "Tutor", "School"],
    description:
      "Communicates live class schedules, new assignments, assessments, and academic milestones.",
    status: "PUBLISHED",
    isSystem: true,
    version: 1,
    subject: "Academic Update — Jaystarbliss Studios",
    previewText: "Important update regarding classes, assignments, or assessments.",
    eyebrow: "ACADEMIC AFFAIRS",
    heading: "New academic update in your portal",
    greeting: "Dear {{recipientName}},",
    bodyParagraphs: [
      "There is an important academic update regarding upcoming studio classes, coursework, or scheduled assessments.",
      "Please sign in to your Jaystarbliss Studios portal to review details and stay on schedule.",
    ],
    heroImageUrl: CURATED_EMAIL_MEDIA_LIBRARY[1].url,
    heroImageAlt: CURATED_EMAIL_MEDIA_LIBRARY[1].alt,
    accentColor: "#0F172A",
    ctaText: "Open Academic Workspace",
    ctaUrl: "/portal",
    footerNote: "Sent by Jaystarbliss Dynamic Institute Academic Operations.",
  },
  {
    id: "class_timezone_adjustment",
    systemKey: "class_timezone_adjustment",
    name: "Class Time-Zone & DST Clock Shift Alert",
    categoryGroup: "academic",
    categoryLabel: "Academic & Reports",
    layoutVariant: "transactional_minimal",
    recipientTypes: ["Parent", "Student", "Tutor", "School"],
    description:
      "Automated mandatory alert sent ahead of seasonal daylight-saving clock changes when local class times shift for participants.",
    status: "PUBLISHED",
    isSystem: true,
    version: 1,
    subject: "Class Time Adjustment Notice (Daylight Saving / Time-Zone Update)",
    previewText: "Upcoming seasonal clock adjustment affecting your local class start time.",
    eyebrow: "SCHEDULE TIME-ZONE NOTICE",
    heading: "Upcoming local class time adjustment",
    greeting: "Dear {{recipientName}},",
    bodyParagraphs: [
      "Due to a seasonal daylight-saving time transition in one of the scheduled teaching regions, the local start time for upcoming sessions in your timetable will shift while the anchored programme time remains unchanged.",
      "Please check the updated local date and time in your portal before your next session so you join smoothly on time.",
    ],
    heroImageUrl: CURATED_EMAIL_MEDIA_LIBRARY[12].url,
    heroImageAlt: CURATED_EMAIL_MEDIA_LIBRARY[12].alt,
    accentColor: "#B91C1C",
    ctaText: "View Updated Timetable",
    ctaUrl: "/portal",
    footerNote:
      "This mandatory timetable adjustment notice ensures you never miss a live class during daylight-saving transitions.",
  },
  {
    id: "performance_report",
    systemKey: "performance_report",
    name: "Academic Performance Report",
    categoryGroup: "academic",
    categoryLabel: "Academic & Reports",
    layoutVariant: "academic_report",
    recipientTypes: ["Parent", "Student"],
    description:
      "Delivers an official learner academic performance summary with authenticated portal link and optional PDF attachment.",
    status: "PUBLISHED",
    isSystem: true,
    version: 1,
    subject: "Official Academic Performance Report Ready — Jaystarbliss Studios",
    previewText: "Your official Jaystarbliss Dynamic Institute performance report has been issued.",
    eyebrow: "OFFICIAL PERFORMANCE REPORT",
    heading: "Academic Performance Report Issued",
    greeting: "Dear {{recipientName}},",
    bodyParagraphs: [
      "An official Academic Performance Report has been reviewed and issued by Jaystarbliss Dynamic Institute.",
      "Review the key highlights below or sign in to your portal to view the full breakdown and download the official signed PDF report.",
    ],
    heroImageUrl: CURATED_EMAIL_MEDIA_LIBRARY[9].url,
    heroImageAlt: CURATED_EMAIL_MEDIA_LIBRARY[9].alt,
    accentColor: "#0F172A",
    highlightBox: {
      title: "Report Overview",
      items: [
        { label: "Document", value: "Official Verified Performance Report" },
        { label: "Access", value: "Protected Student / Parent Portal" },
      ],
    },
    ctaText: "View Full Report in Portal",
    ctaUrl: "/portal",
    footerNote:
      "This academic report is confidential and intended solely for the authorized learner, parent/guardian, or institution.",
  },
  {
    id: "school_report",
    systemKey: "school_report",
    name: "Institutional School Report",
    categoryGroup: "academic",
    categoryLabel: "Academic & Reports",
    layoutVariant: "academic_report",
    recipientTypes: ["School"],
    description:
      "Delivers termly or annual institutional performance reports to authorized partner school administrators.",
    status: "PUBLISHED",
    isSystem: true,
    version: 1,
    subject: "Institutional Academic Performance Report — Jaystarbliss Studios",
    previewText: "Official partner school academic report is now available.",
    eyebrow: "INSTITUTIONAL REPORT",
    heading: "Partner School Academic Report Available",
    greeting: "Dear School Administrator,",
    bodyParagraphs: [
      "Your official institutional academic report from Jaystarbliss Dynamic Institute is now available for administrative review.",
      "Sign in to your School Portal to inspect learner standings, attendance summaries, and official downloadable PDFs.",
    ],
    heroImageUrl: CURATED_EMAIL_MEDIA_LIBRARY[7].url,
    heroImageAlt: CURATED_EMAIL_MEDIA_LIBRARY[7].alt,
    accentColor: "#0F172A",
    ctaText: "Open School Reports Dashboard",
    ctaUrl: "/portal/school",
    footerNote: "Prepared exclusively for authorized institutional administrators.",
  },

  // ── ANNOUNCEMENTS & NEWSLETTERS (2) ─────────────────────────────────────────
  {
    id: "general_announcement",
    systemKey: "general_announcement",
    name: "General Administrative Announcement",
    categoryGroup: "announcements",
    categoryLabel: "Announcements & Broadcasts",
    layoutVariant: "newsletter_feature",
    recipientTypes: ["All", "Parent", "Student", "Tutor", "School"],
    description:
      "Clean executive announcement template for platform updates, holiday notices, and studio broadcasts.",
    status: "PUBLISHED",
    isSystem: true,
    version: 1,
    subject: "Announcement from Jaystarbliss Studios",
    previewText: "An important announcement from Jaystarbliss Studios Administration.",
    eyebrow: "STUDIO ANNOUNCEMENT",
    heading: "Important update from Jaystarbliss Studios",
    greeting: "Dear {{recipientName}},",
    bodyParagraphs: [
      "We are writing to share an important update with the Jaystarbliss Studios community.",
      "Please review the details below and visit your portal for any additional resources or schedule information.",
    ],
    heroImageUrl: CURATED_EMAIL_MEDIA_LIBRARY[0].url,
    heroImageAlt: CURATED_EMAIL_MEDIA_LIBRARY[0].alt,
    accentColor: "#B91C1C",
    ctaText: "Open Jaystarbliss Portal",
    ctaUrl: "/portal",
    footerNote: "You are receiving this announcement from Jaystarbliss Studios Administration.",
  },
  {
    id: "newsletter",
    systemKey: "newsletter",
    name: "Editorial Newsletter & Showcase",
    categoryGroup: "announcements",
    categoryLabel: "Announcements & Broadcasts",
    layoutVariant: "newsletter_feature",
    recipientTypes: ["All", "Parent", "Student", "School"],
    description:
      "Minimalistic editorial newsletter for new cohorts, student showcases, digital literacy workshops, and studio highlights.",
    status: "PUBLISHED",
    isSystem: true,
    version: 1,
    subject: "Inside Jaystarbliss Studios — Latest Cohorts & Highlights",
    previewText: "Discover new programmes, student builds, and upcoming studio workshops.",
    eyebrow: "JAYSTARBLISS DISPATCH",
    heading: "What is new at Jaystarbliss Studios",
    greeting: "Hello {{recipientName}},",
    bodyParagraphs: [
      "Here is a look at what our learners, tutors, and partner schools worldwide have been building across digital literacy, coding, robotics, and creative design.",
      "Explore upcoming cohort openings and community workshops directly on our platform.",
    ],
    heroImageUrl: CURATED_EMAIL_MEDIA_LIBRARY[6].url,
    heroImageAlt: CURATED_EMAIL_MEDIA_LIBRARY[6].alt,
    accentColor: "#B91C1C",
    ctaText: "Explore Programmes",
    ctaUrl: "/programs",
    footerNote:
      "You are subscribed to optional Jaystarbliss Studios updates. Manage your preferences anytime in your portal.",
  },

  // ── SECURITY & ACCOUNT (1) ──────────────────────────────────────────────────
  {
    id: "account_security",
    systemKey: "account_security",
    name: "Account Security & Password Reset",
    categoryGroup: "security",
    categoryLabel: "Security & Authentication",
    layoutVariant: "transactional_minimal",
    recipientTypes: ["All"],
    description:
      "Minimalist transactional security notice for password resets and account verification.",
    status: "PUBLISHED",
    isSystem: true,
    lockedFromOverride: true,
    version: 1,
    subject: "Reset Your Password — Jaystarbliss Studios Portal",
    previewText: "Action required for your Jaystarbliss Studios account security.",
    eyebrow: "ACCOUNT SECURITY",
    heading: "Reset your password",
    greeting: "Hello {{recipientName}},",
    bodyParagraphs: [
      "We received a request to reset the password for your Jaystarbliss Studios portal account.",
      "Click the button below to choose a new password. For your protection, this link expires automatically after use or after 1 hour.",
      "If you did not request this change, you can safely ignore this email — your account remains secure.",
    ],
    heroImageUrl: CURATED_EMAIL_MEDIA_LIBRARY[17].url,
    heroImageAlt: CURATED_EMAIL_MEDIA_LIBRARY[17].alt,
    accentColor: "#0F172A",
    ctaText: "Set New Password",
    ctaUrl: "/login",
    footerNote:
      "Never share your password or reset link with anyone. Contact support immediately if you suspect unauthorized activity.",
  },
];

export const SYSTEM_EMAIL_TEMPLATES_BY_ID: Record<string, EmailTemplateDefinition> =
  Object.fromEntries(SYSTEM_EMAIL_TEMPLATES.map((tpl) => [tpl.id, tpl]));

/**
 * Automated workflow slots where admins can review (and customize defaults for
 * eligible categories) which template is automatically used by the platform.
 */
export const AUTOMATED_EMAIL_EVENT_SLOTS: AutomatedEmailEventSlot[] = [
  // Onboarding & Welcome
  {
    eventKey: "welcome_signup",
    label: "New User Welcome Sign-Up",
    group: "onboarding",
    groupLabel: "Onboarding & Welcome",
    description: "Sent automatically when a new Parent, Student, Tutor, or School signs up.",
    defaultTemplateId: "welcome_signup",
  },
  {
    eventKey: "parent_onboarding",
    label: "Parent / Guardian Onboarding",
    group: "onboarding",
    groupLabel: "Onboarding & Welcome",
    description: "Welcome guide for newly registered parents and guardians.",
    defaultTemplateId: "parent_onboarding",
  },
  {
    eventKey: "student_onboarding",
    label: "Student Account Onboarding",
    group: "onboarding",
    groupLabel: "Onboarding & Welcome",
    description: "Welcome and portal setup guide for independent students.",
    defaultTemplateId: "student_onboarding",
  },
  {
    eventKey: "tutor_onboarding",
    label: "Tutor Application Confirmation",
    group: "onboarding",
    groupLabel: "Onboarding & Welcome",
    description: "Sent automatically when a tutor submits a faculty application.",
    defaultTemplateId: "tutor_onboarding",
  },
  {
    eventKey: "school_onboarding",
    label: "Partner School Welcome",
    group: "onboarding",
    groupLabel: "Onboarding & Welcome",
    description: "Sent when a partner school is onboarded or approved.",
    defaultTemplateId: "school_onboarding",
  },

  // Admissions & Enrollment
  {
    eventKey: "admission_approved",
    label: "Programme Admission Approved",
    group: "admissions",
    groupLabel: "Admissions & Enrollment",
    description: "Sent when admissions approves a learner for a programme.",
    defaultTemplateId: "admission_approved",
  },
  {
    eventKey: "admission_rejected",
    label: "Admission Decision (Not Approved)",
    group: "admissions",
    groupLabel: "Admissions & Enrollment",
    description: "Sent when an enrollment or admission application is declined.",
    defaultTemplateId: "admission_rejected",
  },
  {
    eventKey: "enrollment_update",
    label: "Enrollment Request Received / Update",
    group: "admissions",
    groupLabel: "Admissions & Enrollment",
    description: "Sent when a parent submits or receives an enrollment status change.",
    defaultTemplateId: "enrollment_update",
  },

  // Billing & Payments
  {
    eventKey: "payment_reminder",
    label: "7-Day Upcoming Payment Reminder",
    group: "billing",
    groupLabel: "Billing & Payments",
    description: "Automated advance reminder 7 days before subscription renewal.",
    defaultTemplateId: "payment_reminder",
  },
  {
    eventKey: "payment_due_today",
    label: "Payment Due Today (Grace Active)",
    group: "billing",
    groupLabel: "Billing & Payments",
    description: "Automated reminder on the due date when the 7-day grace window opens.",
    defaultTemplateId: "payment_due_today",
  },
  {
    eventKey: "payment_receipt",
    label: "Payment Confirmation & Receipt",
    group: "billing",
    groupLabel: "Billing & Payments",
    description: "Sent after server-verified Paystack or manual payment settlement.",
    defaultTemplateId: "payment_receipt",
  },
  {
    eventKey: "payment_failed",
    label: "Payment / Renewal Failed",
    group: "billing",
    groupLabel: "Billing & Payments",
    description: "Sent when a payment or recurring charge fails verification.",
    defaultTemplateId: "payment_failed",
  },
  {
    eventKey: "subscription_renewed",
    label: "Subscription Renewal Confirmed",
    group: "billing",
    groupLabel: "Billing & Payments",
    description: "Sent after a recurring subscription renewal payment succeeds.",
    defaultTemplateId: "subscription_renewed",
  },
  {
    eventKey: "subscription_overdue",
    label: "Overdue Subscription Alert",
    group: "billing",
    groupLabel: "Billing & Payments",
    description: "Sent when an account has an overdue subscription balance.",
    defaultTemplateId: "subscription_overdue",
  },
  {
    eventKey: "access_restriction",
    label: "Portal Access Restriction Notice",
    group: "billing",
    groupLabel: "Billing & Payments",
    description: "Sent when an unpaid grace period ends and portal restriction activates.",
    defaultTemplateId: "access_restriction",
  },

  // Academic & Reports
  {
    eventKey: "academic_notification",
    label: "Academic & Class Notification",
    group: "academic",
    groupLabel: "Academic & Reports",
    description: "Used for classes, assignments, and assessment notices.",
    defaultTemplateId: "academic_notification",
  },
  {
    eventKey: "class_timezone_adjustment",
    label: "Class Time-Zone & DST Adjustment Alert",
    group: "academic",
    groupLabel: "Academic & Reports",
    description: "Sent automatically ahead of DST clock changes when a participant's local class time shifts.",
    defaultTemplateId: "class_timezone_adjustment",
  },
  {
    eventKey: "performance_report",
    label: "Student Academic Performance Report",
    group: "academic",
    groupLabel: "Academic & Reports",
    description: "Sent when an official learner performance report is emailed.",
    defaultTemplateId: "performance_report",
  },
  {
    eventKey: "school_report",
    label: "Institutional School Performance Report",
    group: "academic",
    groupLabel: "Academic & Reports",
    description: "Sent when official partner school reports are emailed.",
    defaultTemplateId: "school_report",
  },

  // Announcements & Newsletters
  {
    eventKey: "general_announcement",
    label: "Default Broadcast Announcement",
    group: "announcements",
    groupLabel: "Announcements & Broadcasts",
    description: "Default template pre-selected in Admin Compose for announcements.",
    defaultTemplateId: "general_announcement",
  },
  {
    eventKey: "newsletter",
    label: "Default Newsletter / Welcome Update",
    group: "announcements",
    groupLabel: "Announcements & Broadcasts",
    description: "Used for newsletter welcome emails and editorial dispatches.",
    defaultTemplateId: "newsletter",
  },

  // Security (Locked)
  {
    eventKey: "account_security",
    label: "Password Reset & Account Security",
    group: "security",
    groupLabel: "Security & Authentication",
    description: "Protected system security template — cannot be overridden to preserve deliverability and safety.",
    defaultTemplateId: "account_security",
    lockedSystemOnly: true,
  },
];

export const EMAIL_EVENT_TEMPLATE_MAP: Record<SystemEmailTemplateId, SystemEmailTemplateId> =
  Object.fromEntries(
    AUTOMATED_EMAIL_EVENT_SLOTS.map((slot) => [slot.eventKey, slot.defaultTemplateId])
  ) as Record<SystemEmailTemplateId, SystemEmailTemplateId>;

/**
 * Validates whether a candidate template may be safely assigned as the admin default
 * for a given automated event slot.
 */
export function validateDefaultTemplateAssignment(
  eventKey: SystemEmailTemplateId,
  candidateTemplate: EmailTemplateDefinition | null | undefined
): { valid: boolean; reason?: string } {
  const slot = AUTOMATED_EMAIL_EVENT_SLOTS.find((s) => s.eventKey === eventKey);
  if (!slot) {
    return { valid: false, reason: "Unknown automated email event slot." };
  }
  if (slot.lockedSystemOnly) {
    return {
      valid: false,
      reason: "Security & password reset emails are protected and cannot be overridden.",
    };
  }
  if (!candidateTemplate) {
    return { valid: false, reason: "Selected template does not exist." };
  }
  if (candidateTemplate.status !== "PUBLISHED") {
    return {
      valid: false,
      reason: "Only PUBLISHED templates can be assigned as an automated default.",
    };
  }
  if (candidateTemplate.categoryGroup !== slot.group) {
    return {
      valid: false,
      reason: `Template category (${candidateTemplate.categoryLabel}) does not match this automated email group (${slot.groupLabel}).`,
    };
  }
  if (!candidateTemplate.heading?.trim() || !candidateTemplate.subject?.trim()) {
    return {
      valid: false,
      reason: "Template must include a valid subject and heading before becoming a default.",
    };
  }
  return { valid: true };
}

/**
 * Resolves the effective template for an automated event, honoring admin-selected
 * published defaults while safely falling back to the canonical system template.
 */
export function resolveEffectiveTemplateForEvent(
  eventKey: SystemEmailTemplateId,
  adminDefaultsMap?: Record<string, string> | null,
  storedTemplates?: Record<string, EmailTemplateDefinition> | null
): EmailTemplateDefinition {
  const fallback =
    SYSTEM_EMAIL_TEMPLATES_BY_ID[EMAIL_EVENT_TEMPLATE_MAP[eventKey]] ||
    SYSTEM_EMAIL_TEMPLATES_BY_ID.general_announcement;

  const slot = AUTOMATED_EMAIL_EVENT_SLOTS.find((s) => s.eventKey === eventKey);
  if (!slot || slot.lockedSystemOnly) {
    return fallback;
  }

  const assignedId = adminDefaultsMap?.[eventKey] || slot.defaultTemplateId;
  const candidate =
    storedTemplates?.[assignedId] || SYSTEM_EMAIL_TEMPLATES_BY_ID[assignedId] || null;

  const check = validateDefaultTemplateAssignment(eventKey, candidate);
  if (check.valid && candidate) {
    return candidate;
  }
  return fallback;
}

/**
 * Simple safe token interpolation for template previews & runtime content.
 */
export function interpolateTemplateTokens(
  text: string,
  tokens: Record<string, string | undefined | null>
): string {
  return String(text || "").replace(/\{\{(\w+)\}\}/g, (_match, key) => {
    const val = tokens[key];
    return val !== undefined && val !== null && String(val).trim() !== ""
      ? String(val)
      : "";
  });
}

function getTonePalette(
  tone: EmailRenderInput["statusTone"],
  accentOverride?: string
): { accent: string; softBg: string; border: string; labelColor: string; symbol: string } {
  switch (tone) {
    case "success":
      return {
        accent: "#15803D",
        softBg: "#F0FDF4",
        border: "#BBF7D0",
        labelColor: "#166534",
        symbol: "✓",
      };
    case "warning":
      return {
        accent: "#B45309",
        softBg: "#FFFBEB",
        border: "#FDE68A",
        labelColor: "#92400E",
        symbol: "!",
      };
    case "danger":
      return {
        accent: "#B91C1C",
        softBg: "#FEF2F2",
        border: "#FECACA",
        labelColor: "#991B1B",
        symbol: "!",
      };
    case "info":
      return {
        accent: "#1D4ED8",
        softBg: "#EFF6FF",
        border: "#BFDBFE",
        labelColor: "#1E40AF",
        symbol: "i",
      };
    default:
      return {
        accent: accentOverride && /^#[0-9A-Fa-f]{6}$/.test(accentOverride) ? accentOverride : "#B91C1C",
        softBg: "#F8FAFC",
        border: "#E2E8F0",
        labelColor: "#0F172A",
        symbol: "★",
      };
  }
}

function normalizeDisplayPriority(priority?: string | null): EmailDisplayPriority | null {
  const norm = String(priority || "").trim().toLowerCase();
  if (norm === "urgent" || norm === "high" || norm === "normal") return norm;
  return null;
}

function formatPriorityLabel(priority: EmailDisplayPriority): string {
  if (priority === "urgent") return "Urgent";
  if (priority === "high") return "High";
  return "Normal";
}

function renderUnboxedPriorityLineHtml(
  priority?: EmailDisplayPriority | null,
  centered = false
): string {
  const norm = normalizeDisplayPriority(priority);
  if (!norm) return "";
  const label = formatPriorityLabel(norm);
  const color = norm === "urgent" || norm === "high" ? "#B91C1C" : "#64748B";
  const align = centered ? "center" : "left";
  return `<div style="margin:0 0 8px 0;font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:${color};text-align:${align};">Priority: ${escapeEmailHtml(label)}</div>`;
}

function isNoticeDetailsBox(box?: EmailHighlightBox): boolean {
  if (!box) return false;
  return /^notice\s+details$/i.test(String(box.title || "").trim());
}

function renderHighlightTableHtml(box?: EmailHighlightBox): string {
  if (!box || isNoticeDetailsBox(box) || !Array.isArray(box.items) || box.items.length === 0) {
    return "";
  }
  const rows = box.items
    .map(
      (item, idx) => `
      <tr>
        <td style="padding:10px 0;${idx > 0 ? "border-top:1px solid #E2E8F0;" : ""}color:#64748B;font-size:13px;line-height:1.45;font-weight:500;vertical-align:top;width:40%;">${escapeEmailHtml(item.label)}</td>
        <td style="padding:10px 0;${idx > 0 ? "border-top:1px solid #E2E8F0;" : ""}color:#0F172A;font-size:13px;line-height:1.45;font-weight:600;text-align:right;vertical-align:top;">${escapeEmailHtml(item.value)}</td>
      </tr>`
    )
    .join("");

  return `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:24px 0;background-color:#F8FAFC;border:1px solid #E2E8F0;border-radius:10px;">
      <tr>
        <td style="padding:18px 20px;">
          <div style="font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#64748B;margin:0 0 10px 0;">${escapeEmailHtml(box.title)}</div>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
            ${rows}
          </table>
        </td>
      </tr>
    </table>`;
}

function renderCtaBlockHtml(
  cta: EmailRenderInput["cta"],
  buttonColor: string,
  publicAppUrl: string,
  centered: boolean
): string {
  if (!cta?.url) return "";
  const safeUrl = sanitizeEmailActionUrl(cta.url, publicAppUrl);
  const align = centered ? "center" : "left";
  return `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:28px 0 18px 0;">
      <tr>
        <td align="${align}">
          <a href="${escapeEmailHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;background-color:${buttonColor};color:#FFFFFF;font-size:14px;font-weight:600;line-height:1;text-decoration:none;padding:14px 28px;border-radius:8px;letter-spacing:0.01em;">
            ${escapeEmailHtml(cta.text || "Open Portal")}
          </a>
        </td>
      </tr>
    </table>
    <p style="margin:0 0 8px 0;font-size:12px;line-height:1.5;color:#64748B;text-align:${align};word-break:break-all;">
      If the button does not work, copy and open this link:<br/>
      <a href="${escapeEmailHtml(safeUrl)}" style="color:#334155;text-decoration:underline;">${escapeEmailHtml(safeUrl)}</a>
    </p>`;
}

/**
 * Renders responsive, email-client-compatible HTML for any of the 5 Jaystarbliss
 * layout variants using real hosted logo, inline CSS, strict HTML escaping,
 * and graceful fallback when images are blocked.
 */
export function renderJaystarblissEmailHtml(input: EmailRenderInput): string {
  const publicAppUrl = String(input.publicAppUrl || DEFAULT_PUBLIC_APP_URL).replace(/\/+$/, "");
  const logoUrl = sanitizeEmailImageUrl(input.logoUrl) || resolveJaystarblissLogoUrl(publicAppUrl);
  const supportEmail = input.supportEmail || DEFAULT_SUPPORT_EMAIL;
  const variant: EmailLayoutVariant = input.layoutVariant || "editorial_hero";
  const tone = getTonePalette(input.statusTone, input.accentColor);
  const heroImageUrl = sanitizeEmailImageUrl(input.heroImageUrl);
  const heroImageAlt = escapeEmailHtml(input.heroImageAlt || input.title || "Jaystarbliss Studios");
  const year = new Date().getFullYear();

  const safeTitle = escapeEmailHtml(input.title);
  const safeEyebrow = escapeEmailHtml(input.eyebrow || "JAYSTARBLISS STUDIOS");
  const safePreview = escapeEmailHtml(input.previewText || input.title);
  const safeGreeting = input.greeting ? escapeEmailHtml(input.greeting) : "";

  const paragraphsHtml = (input.messageLines || [])
    .map((line) => String(line || "").trim())
    .filter(Boolean)
    .map(
      (line) =>
        `<p style="margin:0 0 14px 0;color:#334155;font-size:15px;line-height:1.68;">${escapeEmailHtml(line)}</p>`
    )
    .join("");

  const highlightHtml = renderHighlightTableHtml(input.highlightBox);
  const secondaryNoteHtml = input.secondaryNote
    ? `<div style="margin:18px 0 0 0;padding:14px 16px;background-color:${tone.softBg};border:1px solid ${tone.border};border-radius:8px;color:#334155;font-size:13px;line-height:1.55;">${escapeEmailHtml(input.secondaryNote)}</div>`
    : "";

  const footerNoteHtml = input.footerNote
    ? `<p style="margin:22px 0 0 0;padding-top:18px;border-top:1px solid #F1F5F9;color:#64748B;font-size:13px;line-height:1.6;">${escapeEmailHtml(input.footerNote)}</p>`
    : "";

  const unsubscribeHtml = input.unsubscribeUrl
    ? ` &middot; <a href="${escapeEmailHtml(sanitizeEmailActionUrl(input.unsubscribeUrl, publicAppUrl))}" style="color:#64748B;text-decoration:underline;">Manage preferences</a>`
    : "";

  const renderCenteredBrandHeader = (opts: {
    orgName: string;
    darkSurface?: boolean;
    eyebrowColor: string;
    eyebrowPill?: boolean;
  }): string => {
    const titleColor = opts.darkSurface ? "#FFFFFF" : "#0F172A";
    const eyebrowBlock = opts.eyebrowPill
      ? `<div style="margin:10px 0 0 0;text-align:center;"><span style="display:inline-block;padding:4px 10px;border-radius:6px;background-color:${tone.softBg};border:1px solid ${tone.border};color:${tone.labelColor};font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;">${safeEyebrow}</span></div>`
      : `<div style="margin:6px 0 0 0;font-size:10px;font-weight:700;letter-spacing:0.11em;text-transform:uppercase;color:${opts.eyebrowColor};text-align:center;">${safeEyebrow}</div>`;

    return `
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
        <tr>
          <td align="center" style="text-align:center;">
            <img src="${escapeEmailHtml(logoUrl)}" alt="${escapeEmailHtml(opts.orgName)}" height="46" style="display:block;margin:0 auto 10px auto;height:46px;width:auto;border:0;outline:none;text-decoration:none;" />
            <div style="margin:0;font-size:16px;font-weight:700;letter-spacing:-0.015em;line-height:1.3;color:${titleColor};text-align:center;">
              ${escapeEmailHtml(opts.orgName)}
            </div>
            ${eyebrowBlock}
          </td>
        </tr>
      </table>`;
  };

  const renderHeroBannerRow = (heightPx: number, inset: boolean): string => {
    if (!heroImageUrl) return "";
    if (inset) {
      return `<tr>
          <td style="padding:0 28px 20px 28px;">
            <img src="${escapeEmailHtml(heroImageUrl)}" alt="${heroImageAlt}" width="544" style="display:block;width:100%;max-width:544px;height:${heightPx}px;object-fit:cover;border-radius:10px;border:0;" />
          </td>
        </tr>`;
    }
    return `<tr>
        <td style="padding:0;background-color:#0F172A;">
          <img src="${escapeEmailHtml(heroImageUrl)}" alt="${heroImageAlt}" width="600" style="display:block;width:100%;max-width:600px;height:${heightPx}px;object-fit:cover;border:0;" />
        </td>
      </tr>`;
  };

  const sharedFooter = `
    <tr>
      <td style="padding:22px 32px 26px 32px;background-color:#F8FAFC;border-top:1px solid #E2E8F0;text-align:center;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
          <tr>
            <td align="center" style="font-size:12px;line-height:1.65;color:#64748B;text-align:center;">
              <strong style="color:#0F172A;font-weight:600;">Jaystarbliss Studios</strong> &middot; Digital Literacy for All Ages<br/>
              <a href="${escapeEmailHtml(publicAppUrl)}" style="color:#475569;text-decoration:none;">${escapeEmailHtml(publicAppUrl.replace(/^https?:\/\//, ""))}</a>
              &middot; <a href="mailto:${escapeEmailHtml(supportEmail)}" style="color:#475569;text-decoration:none;">${escapeEmailHtml(supportEmail)}</a>${unsubscribeHtml}<br/>
              <span style="color:#94A3B8;font-size:11px;">&copy; ${year} Jaystarbliss Studios. All rights reserved.</span>
            </td>
          </tr>
        </table>
      </td>
    </tr>`;

  // ── VARIANT 1: TRANSACTIONAL MINIMAL (Clean centered white card) ───────────
  if (variant === "transactional_minimal") {
    const ctaHtml = renderCtaBlockHtml(input.cta, tone.accent, publicAppUrl, true);
    const heroHtml = renderHeroBannerRow(175, true);
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <title>${safeTitle}</title>
</head>
<body style="margin:0;padding:0;background-color:#F1F5F9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;-webkit-font-smoothing:antialiased;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${safePreview}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F1F5F9;padding:32px 14px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;background-color:#FFFFFF;border-radius:12px;overflow:hidden;border:1px solid #E2E8F0;">
          <tr>
            <td style="padding:26px 28px 20px 28px;border-bottom:1px solid #F1F5F9;">
              ${renderCenteredBrandHeader({
                orgName: "Jaystarbliss Studios",
                darkSurface: false,
                eyebrowColor: "#64748B",
              })}
            </td>
          </tr>
          ${heroHtml ? `<tr><td style="height:20px;font-size:0;line-height:0;">&nbsp;</td></tr>${heroHtml}` : ""}
          <tr>
            <td style="padding:${heroHtml ? "8px" : "28px"} 32px 28px 32px;">
              <div style="text-align:center;margin-bottom:22px;">
                ${renderUnboxedPriorityLineHtml(input.priority, true)}
                <h1 style="margin:0;color:#0F172A;font-size:22px;line-height:1.3;font-weight:700;letter-spacing:-0.02em;">${safeTitle}</h1>
              </div>
              ${safeGreeting ? `<p style="margin:0 0 14px 0;color:#0F172A;font-size:15px;font-weight:600;">${safeGreeting}</p>` : ""}
              ${paragraphsHtml}
              ${highlightHtml}
              ${ctaHtml}
              ${secondaryNoteHtml}
              ${footerNoteHtml}
            </td>
          </tr>
          ${sharedFooter}
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
  }

  // ── VARIANT 2: BILLING SUMMARY (Executive statement header) ─────────────────
  if (variant === "billing_summary") {
    const ctaHtml = renderCtaBlockHtml(input.cta, tone.accent, publicAppUrl, false);
    const heroHtml = renderHeroBannerRow(175, true);
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <title>${safeTitle}</title>
</head>
<body style="margin:0;padding:0;background-color:#F1F5F9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;-webkit-font-smoothing:antialiased;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${safePreview}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F1F5F9;padding:32px 14px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;background-color:#FFFFFF;border-radius:12px;overflow:hidden;border:1px solid #E2E8F0;">
          <tr>
            <td style="height:4px;background-color:${tone.accent};font-size:0;line-height:0;">&nbsp;</td>
          </tr>
          <tr>
            <td style="padding:26px 28px 20px 28px;border-bottom:1px solid #E2E8F0;">
              ${renderCenteredBrandHeader({
                orgName: "Jaystarbliss Studios",
                darkSurface: false,
                eyebrowColor: tone.labelColor,
                eyebrowPill: true,
              })}
            </td>
          </tr>
          ${heroHtml ? `<tr><td style="height:20px;font-size:0;line-height:0;">&nbsp;</td></tr>${heroHtml}` : ""}
          <tr>
            <td style="padding:${heroHtml ? "6px" : "26px"} 32px 28px 32px;">
              ${renderUnboxedPriorityLineHtml(input.priority, false)}
              <h1 style="margin:0 0 16px 0;color:#0F172A;font-size:22px;line-height:1.32;font-weight:700;letter-spacing:-0.02em;">${safeTitle}</h1>
              ${safeGreeting ? `<p style="margin:0 0 14px 0;color:#0F172A;font-size:15px;font-weight:600;">${safeGreeting}</p>` : ""}
              ${paragraphsHtml}
              ${highlightHtml}
              ${ctaHtml}
              ${secondaryNoteHtml}
              ${footerNoteHtml}
            </td>
          </tr>
          ${sharedFooter}
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
  }

  // ── VARIANT 3: ACADEMIC REPORT (Institutional dossier header) ───────────────
  if (variant === "academic_report") {
    const ctaHtml = renderCtaBlockHtml(input.cta, "#0F172A", publicAppUrl, false);
    const heroHtml = renderHeroBannerRow(190, false);

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <title>${safeTitle}</title>
</head>
<body style="margin:0;padding:0;background-color:#F1F5F9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;-webkit-font-smoothing:antialiased;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${safePreview}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F1F5F9;padding:32px 14px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;background-color:#FFFFFF;border-radius:12px;overflow:hidden;border:1px solid #E2E8F0;">
          <tr>
            <td style="background-color:#0F172A;padding:26px 28px 22px 28px;border-bottom:3px solid #B91C1C;">
              ${renderCenteredBrandHeader({
                orgName: "Jaystarbliss Dynamic Institute",
                darkSurface: true,
                eyebrowColor: "#CBD5E1",
              })}
            </td>
          </tr>
          ${heroHtml}
          <tr>
            <td style="padding:30px 32px;">
              ${renderUnboxedPriorityLineHtml(input.priority, false)}
              <h1 style="margin:0 0 18px 0;color:#0F172A;font-size:22px;line-height:1.3;font-weight:700;letter-spacing:-0.02em;">${safeTitle}</h1>
              ${safeGreeting ? `<p style="margin:0 0 14px 0;color:#0F172A;font-size:15px;font-weight:600;">${safeGreeting}</p>` : ""}
              ${paragraphsHtml}
              ${highlightHtml}
              ${secondaryNoteHtml}
              ${ctaHtml}
              ${footerNoteHtml}
            </td>
          </tr>
          ${sharedFooter}
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
  }

  // ── VARIANT 4: NEWSLETTER FEATURE (Clean editorial dispatch) ───────────────
  if (variant === "newsletter_feature") {
    const ctaHtml = renderCtaBlockHtml(input.cta, tone.accent, publicAppUrl, false);
    const heroHtml = renderHeroBannerRow(230, true);

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <title>${safeTitle}</title>
</head>
<body style="margin:0;padding:0;background-color:#F8FAFC;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;-webkit-font-smoothing:antialiased;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${safePreview}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F8FAFC;padding:32px 14px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;background-color:#FFFFFF;border-radius:12px;overflow:hidden;border:1px solid #E2E8F0;">
          <tr>
            <td style="padding:26px 28px 20px 28px;">
              ${renderCenteredBrandHeader({
                orgName: "Jaystarbliss Studios",
                darkSurface: false,
                eyebrowColor: tone.accent,
              })}
            </td>
          </tr>
          ${heroHtml}
          <tr>
            <td style="padding:4px 32px 30px 32px;">
              ${renderUnboxedPriorityLineHtml(input.priority, false)}
              <h1 style="margin:0 0 18px 0;color:#0F172A;font-size:24px;line-height:1.25;font-weight:700;letter-spacing:-0.025em;">${safeTitle}</h1>
              ${safeGreeting ? `<p style="margin:0 0 14px 0;color:#0F172A;font-size:15px;font-weight:600;">${safeGreeting}</p>` : ""}
              ${paragraphsHtml}
              ${highlightHtml}
              ${secondaryNoteHtml}
              ${ctaHtml}
              ${footerNoteHtml}
            </td>
          </tr>
          ${sharedFooter}
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
  }

  // ── VARIANT 5 (DEFAULT): EDITORIAL HERO (Welcome / Onboarding / Admissions) ──
  const ctaHtml = renderCtaBlockHtml(input.cta, tone.accent, publicAppUrl, false);
  const heroHtml = renderHeroBannerRow(220, false);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <title>${safeTitle}</title>
</head>
<body style="margin:0;padding:0;background-color:#F1F5F9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;-webkit-font-smoothing:antialiased;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${safePreview}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F1F5F9;padding:32px 14px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;background-color:#FFFFFF;border-radius:12px;overflow:hidden;border:1px solid #E2E8F0;">
          <tr>
            <td style="background-color:#0F172A;padding:26px 28px 22px 28px;">
              ${renderCenteredBrandHeader({
                orgName: "Jaystarbliss Studios",
                darkSurface: true,
                eyebrowColor: "#FCA5A5",
              })}
            </td>
          </tr>
          ${heroHtml}
          <tr>
            <td style="padding:32px 32px 28px 32px;">
              ${renderUnboxedPriorityLineHtml(input.priority, false)}
              <h1 style="margin:0 0 18px 0;color:#0F172A;font-size:24px;line-height:1.28;font-weight:700;letter-spacing:-0.02em;">${safeTitle}</h1>
              ${safeGreeting ? `<p style="margin:0 0 14px 0;color:#0F172A;font-size:15px;font-weight:600;">${safeGreeting}</p>` : ""}
              ${paragraphsHtml}
              ${highlightHtml}
              ${secondaryNoteHtml}
              ${ctaHtml}
              ${footerNoteHtml}
            </td>
          </tr>
          ${sharedFooter}
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

/**
 * Generates a clean plain-text mirror for every email to maximize deliverability
 * and accessibility across text-only mail clients.
 */
export function renderJaystarblissEmailText(input: EmailRenderInput): string {
  const publicAppUrl = String(input.publicAppUrl || DEFAULT_PUBLIC_APP_URL).replace(/\/+$/, "");
  const supportEmail = input.supportEmail || DEFAULT_SUPPORT_EMAIL;
  const normPriority = normalizeDisplayPriority(input.priority);
  const parts: string[] = [
    `JAYSTARBLISS STUDIOS${input.eyebrow ? ` — ${input.eyebrow}` : ""}`,
    ...(normPriority ? [`Priority: ${formatPriorityLabel(normPriority)}`] : []),
    input.title,
    "=".repeat(Math.min(64, Math.max(20, input.title.length))),
    "",
  ];

  if (input.greeting) {
    parts.push(input.greeting, "");
  }
  for (const line of input.messageLines || []) {
    const trimmed = String(line || "").trim();
    if (trimmed) parts.push(trimmed, "");
  }
  if (input.highlightBox && !isNoticeDetailsBox(input.highlightBox) && input.highlightBox.items.length > 0) {
    parts.push(input.highlightBox.title.toUpperCase());
    for (const item of input.highlightBox.items) {
      parts.push(`- ${item.label}: ${item.value}`);
    }
    parts.push("");
  }
  if (input.secondaryNote) {
    parts.push(input.secondaryNote, "");
  }
  if (input.cta?.url) {
    const safeUrl = sanitizeEmailActionUrl(input.cta.url, publicAppUrl);
    parts.push(`${input.cta.text || "Open Portal"}: ${safeUrl}`, "");
  }
  if (input.footerNote) {
    parts.push(input.footerNote, "");
  }
  parts.push(`— Jaystarbliss Studios (${publicAppUrl} | ${supportEmail})`);
  return parts.join("\n").trim();
}
