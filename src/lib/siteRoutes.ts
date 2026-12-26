export interface SiteRouteOption {
  path: string;
  label: string;
  description?: string;
}

export interface SiteRouteGroup {
  id: string;
  label: string;
  routes: SiteRouteOption[];
}

/**
 * Canonical grouped list of every visitor-clickable and portal filepath across
 * Jaystarbliss Studios (derived from src/App.tsx) so admins can select button
 * destinations from an organized dropdown instead of hunting for URLs.
 */
export const SITE_ROUTE_GROUPS: SiteRouteGroup[] = [
  {
    id: 'public',
    label: 'Main Website Pages',
    routes: [
      { path: '/', label: 'Home Page (/)' },
      { path: '/about', label: 'About Us (/about)' },
      { path: '/programs', label: 'Programs & Courses (/programs)' },
      { path: '/programs?tab=catalog', label: 'Full Programme Catalog (/programs?tab=catalog)' },
      { path: '/services', label: 'Services & Solutions (/services)' },
      { path: '/portfolio', label: 'Project Portfolio & Showcase (/portfolio)' },
      { path: '/resources', label: 'Learning Resources (/resources)' },
      { path: '/blog', label: 'Blog & Articles (/blog)' },
      { path: '/faq', label: 'Frequently Asked Questions (/faq)' },
      { path: '/contact', label: 'Contact Us (/contact)' },
      { path: '/support', label: 'Help & Support Center (/support)' },
    ],
  },
  {
    id: 'admissions',
    label: 'Admissions, Tutors & Interactive Labs',
    routes: [
      { path: '/register', label: 'Account Registration (/register)' },
      { path: '/register?role=parent', label: 'Parent / Guardian Registration (/register?role=parent)' },
      { path: '/register?role=student', label: 'Independent Student Registration (/register?role=student)' },
      { path: '/register?role=tutor', label: 'Tutor Application & Sign-Up (/register?role=tutor)' },
      { path: '/school-partnership', label: 'School Partnerships (/school-partnership)' },
      { path: '/tutors', label: 'Meet Our Tutors (/tutors)' },
      { path: '/find-tutor', label: 'Find a Tutor (/find-tutor)' },
      { path: '/tutor-application', label: 'Tutor Application Form (/tutor-application)' },
      { path: '/project-request', label: 'Request a Custom Project (/project-request)' },
      { path: '/coding-lab', label: 'Interactive Coding Lab (/coding-lab)' },
      { path: '/coding-game', label: 'Coding Game Adventure (/coding-game)' },
      { path: '/verify', label: 'Certificate & Document Verification (/verify)' },
    ],
  },
  {
    id: 'portals',
    label: 'User & Institutional Portals',
    routes: [
      { path: '/portal', label: 'Portal Sign-In & Hub (/portal)' },
      { path: '/portal/student', label: 'Student Portal Dashboard (/portal/student)' },
      { path: '/portal/student/courses', label: 'Student Courses (/portal/student/courses)' },
      { path: '/portal/student/billing', label: 'Student Billing & Payments (/portal/student/billing)' },
      { path: '/portal/parent', label: 'Parent Portal Dashboard (/portal/parent)' },
      { path: '/portal/parent/payments', label: 'Parent Payments & Tuition (/portal/parent/payments)' },
      { path: '/portal/parent/learning-tracks', label: 'Parent Learning Tracks (/portal/parent/learning-tracks)' },
      { path: '/portal/school', label: 'School Portal Dashboard (/portal/school)' },
      { path: '/portal/school/roster', label: 'School Student Roster (/portal/school/roster)' },
      { path: '/portal/staff', label: 'Tutor / Staff Portal (/portal/staff)' },
      { path: '/portal/staff/academic-reporting', label: 'Staff Academic Reporting (/portal/staff/academic-reporting)' },
    ],
  },
  {
    id: 'legal',
    label: 'Policies & Account Preferences',
    routes: [
      { path: '/privacy-policy', label: 'Privacy Policy (/privacy-policy)' },
      { path: '/terms-of-service', label: 'Terms of Service (/terms-of-service)' },
      { path: '/cookie-policy', label: 'Cookie Policy (/cookie-policy)' },
      { path: '/refund-policy', label: 'Refund & Cancellation Policy (/refund-policy)' },
      { path: '/privacy-request', label: 'Data & Privacy Request (/privacy-request)' },
      { path: '/unsubscribe', label: 'Email Preferences / Unsubscribe (/unsubscribe)' },
    ],
  },
];

export const ALL_SITE_ROUTES: SiteRouteOption[] = SITE_ROUTE_GROUPS.flatMap((group) => group.routes);

export const ALL_SITE_ROUTE_PATH_SET = new Set(ALL_SITE_ROUTES.map((route) => route.path));

export function isKnownSiteRoute(path: string | undefined | null): boolean {
  const trimmed = String(path || '').trim();
  return Boolean(trimmed && ALL_SITE_ROUTE_PATH_SET.has(trimmed));
}
