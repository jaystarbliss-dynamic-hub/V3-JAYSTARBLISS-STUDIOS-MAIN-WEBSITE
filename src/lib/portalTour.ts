export const PORTAL_TOUR_VERSION = 'v2';

export type PortalTourRole = 'student' | 'parent' | 'school' | 'staff' | 'admin';

export type AdminTourScope = 'SUPER_ADMIN' | 'ACADEMIC_ADMIN' | 'FINANCE_ADMIN' | 'CMS_ADMIN';

export interface PortalTourQuickCheck {
  prompt: string;
  options: string[];
  correctIndex: number;
  explanation: string;
}

export interface PortalTourStep {
  id: string;
  targetId: string;
  category: string;
  title: string;
  body: string;
  highlights: string[];
  routePath?: string;
  routeLabel?: string;
  quickCheck?: PortalTourQuickCheck;
}

export interface BuildPortalTourOptions {
  role: PortalTourRole;
  adminScope?: AdminTourScope;
  studentOriginType?: 'individual' | 'school' | 'parent';
  canAccessStudentBilling?: boolean;
  includeEdClub?: boolean;
  includeCodingLab?: boolean;
  deliveryMode?: string;
}

export function buildPortalTourSteps(options: BuildPortalTourOptions): PortalTourStep[] {
  const {
    role,
    adminScope = 'SUPER_ADMIN',
    studentOriginType = 'individual',
    canAccessStudentBilling = false,
    includeEdClub = false,
    includeCodingLab = true,
    deliveryMode = '',
  } = options;

  if (role === 'admin') {
    const steps: PortalTourStep[] = [
      {
        id: 'admin-dashboard',
        targetId: 'admin-nav-dashboard',
        category: 'Overview',
        title: 'Admin Command Dashboard',
        body: 'Review studio KPIs, enrolment activity, and operational health from a single administrative overview.',
        highlights: [
          'Monitor live student, school, and faculty metrics at a glance.',
          'Jump into pending approvals and recent platform activity quickly.',
        ],
        routePath: '/admin',
        routeLabel: 'Open Dashboard',
      },
    ];

    if (adminScope === 'SUPER_ADMIN' || adminScope === 'ACADEMIC_ADMIN' || adminScope === 'FINANCE_ADMIN') {
      steps.push({
        id: 'admin-approvals',
        targetId: 'admin-nav-approvals',
        category: 'Operations',
        title: 'Approvals & Enrolment Requests',
        body: 'Review incoming learner enrolments, tutor applications, and school partnership requests with live badge counters.',
        highlights: [
          'Approve or decline applications with full audit traceability.',
          'Track unread queues directly from the sidebar counter.',
        ],
        routePath: '/admin/approvals',
        routeLabel: 'Open Approvals',
      });
    }

    if (adminScope === 'SUPER_ADMIN' || adminScope === 'ACADEMIC_ADMIN') {
      steps.push({
        id: 'admin-students',
        targetId: 'admin-nav-students',
        category: 'Academic Hub',
        title: 'Scholars & Coding Lab Access',
        body: 'Manage student profiles, programme enrolments, portal credentials, and Coding Lab access unlocks in one place.',
        highlights: [
          'Inspect programme attachments and entitlement status per learner.',
          'Issue or update student login passcodes cleanly.',
        ],
        routePath: '/admin/students',
        routeLabel: 'Open Scholars',
      });
    }

    if (adminScope === 'SUPER_ADMIN' || adminScope === 'ACADEMIC_ADMIN' || adminScope === 'CMS_ADMIN') {
      steps.push({
        id: 'admin-programs',
        targetId: 'admin-nav-programs',
        category: 'Curriculum & CMS',
        title: 'Programmes & Courses Catalog',
        body: 'Create and publish structured learning programmes, configure tuition options, and attach Coding Lab eligibility.',
        highlights: [
          'Control public visibility, curriculum stages, and enrolment mode.',
          'Enable Coding Lab entitlement directly on qualifying programmes.',
        ],
        routePath: '/admin/programs',
        routeLabel: 'Open Programmes',
      });
    }

    if (adminScope === 'SUPER_ADMIN' || adminScope === 'FINANCE_ADMIN') {
      steps.push({
        id: 'admin-billing',
        targetId: 'admin-nav-billing',
        category: 'Finance & Treasury',
        title: 'Billing, Payouts & Reconciliation',
        body: 'Track tuition settlements, configure tutor withdrawal thresholds, and reconcile live Paystack balances against external bank payouts.',
        highlights: [
          'Record external bank payouts without triggering duplicate Paystack transfers.',
          'Use append-only reversing entries and inspect full financial audit logs.',
        ],
        routePath: '/admin/billing',
        routeLabel: 'Open Billing Hub',
      });
    }

    if (adminScope === 'SUPER_ADMIN' || adminScope === 'ACADEMIC_ADMIN' || adminScope === 'FINANCE_ADMIN') {
      steps.push({
        id: 'admin-agreements',
        targetId: 'admin-nav-agreements',
        category: 'Documentation',
        title: 'Agreements & Document Studio',
        body: 'Create proposals, communiqués, contracts, and folders through the guided Document Creation Wizard and A4 studio editor.',
        highlights: [
          'Organise official studio records into structured folders.',
          'Configure recipient visibility before dispatching documents.',
        ],
        routePath: '/admin/agreements',
        routeLabel: 'Open Agreements',
      });
    }

    steps.push(
      {
        id: 'admin-search',
        targetId: 'admin-header-search',
        category: 'Workspace Tools',
        title: 'Global Console Search',
        body: 'Quickly search across learners, programmes, schools, and administrative sections from anywhere in the console.',
        highlights: [
          'Jump straight to records without hunting through menus.',
          'Keep keyboard-friendly navigation during busy operational hours.',
        ],
      },
      {
        id: 'admin-notifications',
        targetId: 'admin-header-notifications',
        category: 'Workspace Tools',
        title: 'Real-Time Administrative Alerts',
        body: 'Stay alerted to newly submitted enrolments, expired assessments, support tickets, and system events.',
        highlights: [
          'Review unread alerts without leaving your current page.',
          'Filter high-priority notifications cleanly.',
        ],
      },
      {
        id: 'admin-profile',
        targetId: 'admin-header-profile',
        category: 'Account & Replay',
        title: 'Admin Profile & Guide Replay',
        body: 'Access Global Settings, Activity & Audit Logs, or restart this Interactive Portal Guide anytime from your profile menu.',
        highlights: [
          'Pin or collapse the left navigation rail to match your screen size.',
          'Open your avatar menu whenever you want to replay this walkthrough.',
        ],
      }
    );

    return steps;
  }

  if (role === 'student') {
    const isParentChild = studentOriginType === 'parent';
    const isSchoolStudent = studentOriginType === 'school';
    const normalizedDelivery = String(deliveryMode || '').trim().toLowerCase();

    const steps: PortalTourStep[] = [
      {
        id: 'student-dashboard',
        targetId: 'nav-dashboard',
        category: 'Learning',
        title: 'Your Learning Dashboard',
        body: 'Your central workspace summarises today’s lessons, active programmes, recent assessment scores, and studio announcements.',
        highlights: [
          'Check upcoming live or physical sessions right after signing in.',
          'Monitor programme completion streaks and recently unlocked tasks.',
        ],
        routePath: '/portal/student',
        routeLabel: 'Open Dashboard',
      },
      {
        id: 'student-courses',
        targetId: 'nav-courses',
        category: 'Learning',
        title: 'My Learning Hub',
        body: isParentChild
          ? 'Open My Learning to switch cleanly between your Learning Tracks, Assessments & Exams, Assignments, and Milestones.'
          : isSchoolStudent
          ? 'Manage your school-sponsored tracks, timed assessments, homework assignments, and milestones from one unified workspace.'
          : 'Inspect enrolled tracks, complete assessments and assignments, track milestones, and explore additional programmes.',
        highlights: [
          'Move between Learning & Tracks, Assessments & Exams, Assignments, and Milestones with workspace tabs.',
          'Answers auto-save during CBT assessments and released tutor feedback appears in the same hub.',
        ],
        routePath: '/portal/student/courses',
        routeLabel: 'Open My Learning',
        quickCheck: {
          prompt: 'Where do you inspect your active modules, assessments, and assignments?',
          options: ['My Learning', 'Settings'],
          correctIndex: 0,
          explanation: 'My Learning unifies your tracks, assessments, coursework assignments, and syllabus milestones.',
        },
      },
      {
        id: 'student-schedules',
        targetId: normalizedDelivery === 'online' ? 'nav-live-classrooms' : 'nav-schedules',
        category: 'Learning',
        title: 'Classes & Sessions',
        body:
          normalizedDelivery === 'online'
            ? 'Join live virtual sessions with your tutor and verify upcoming online class times.'
            : 'Check weekly timetable slots, physical or online lesson status, and live classroom links in one place.',
        highlights: [
          'Confirm exact session dates, times, and tutor details.',
          'Enter scheduled online meeting rooms cleanly when active.',
        ],
        routePath: normalizedDelivery === 'online' ? '/portal/student/live-classrooms' : '/portal/student/schedules',
        routeLabel: 'Open Classes & Sessions',
      },
      {
        id: 'student-resources',
        targetId: 'nav-resources',
        category: 'Learning',
        title: includeEdClub ? 'Resources & Ed Club Studio' : 'Resources & Study Materials',
        body: includeEdClub
          ? 'Download tutor class notes and revision guides, or switch straight to the Ed Club touch-typing studio.'
          : 'Download class notes, sheet music, design templates, code files, and revision guides curated by your tutors.',
        highlights: [
          'Filter handouts, videos, documents, and reference links by track.',
          includeEdClub
            ? 'Switch tabs inside Resources & Studios to practise keyboarding in Ed Club.'
            : 'Launch Coding Lab or Build Buds directly from your workspace.',
        ],
        routePath: '/portal/student/resources',
        routeLabel: 'Open Resources',
      },
    ];

    if (includeCodingLab) {
      steps.push({
        id: 'student-coding-lab',
        targetId: 'nav-coding-lab',
        category: 'Learning',
        title: 'Interactive Coding Lab',
        body: 'Experiment with visual block programming and logic puzzles in a safe built-in 3D sandbox.',
        highlights: [
          'Drag, stack, and run code blocks directly in your browser.',
          'Track level completions and practise between live classes.',
        ],
        routePath: '/coding-lab',
        routeLabel: 'Open Coding Lab',
      });
    }

    if (canAccessStudentBilling && !isParentChild) {
      steps.push({
        id: 'student-payments',
        targetId: 'nav-payments',
        category: 'Learning',
        title: 'Agreements & Personal Billing',
        body: isSchoolStudent
          ? 'Review programme agreements and manage tuition only for your self-funded studio tracks.'
          : 'Sign programme agreements, review approved tuition invoices, pay via Paystack, and download verified receipts.',
        highlights: [
          'Switch between Agreements & Documents and Billing & Payments in one hub.',
          'Download official PDF payment receipts anytime.',
        ],
        routePath: '/portal/student/payments',
        routeLabel: 'Open Agreements & Billing',
      });
    }

    steps.push(
      {
        id: 'student-notifications',
        targetId: 'header-notifications',
        category: 'Workspace Tools',
        title: 'Real-Time Alerts & Notifications',
        body: 'Stay notified when new assessments open, tutors release grades, class times change, or announcements arrive.',
        highlights: [
          'Filter alerts by unread, urgent, academic, or broadcasts.',
          'Click any alert to read details and mark it read.',
        ],
      },
      {
        id: 'student-profile',
        targetId: 'header-profile',
        category: 'Account & Replay',
        title: 'Appearance, Settings & Replay',
        body: 'Choose Automatic, Light, or Dark appearance from the top bar or Settings, update your password, and replay this Portal Guide anytime.',
        highlights: [
          'Switch between Automatic (seasonal/device), Light, or Dark Mode from the top bar.',
          'Open your avatar menu anytime to launch Portal Guide again.',
        ],
        routePath: '/portal/student/settings',
        routeLabel: 'Open Settings',
      }
    );

    return steps;
  }

  if (role === 'parent') {
    return [
      {
        id: 'parent-dashboard',
        targetId: 'nav-dashboard',
        category: 'Family & Learning',
        title: 'Family Portal Overview',
        body: 'Monitor all linked children, upcoming studio lessons, recent grades, and family notices from one unified dashboard.',
        highlights: [
          'Review linked children, analytics, and upcoming lessons at a glance.',
          'Jump straight into Children & Family, Academic Progress, or Billing.',
        ],
        routePath: '/portal/parent',
        routeLabel: 'Open Dashboard',
      },
      {
        id: 'parent-children',
        targetId: 'nav-children',
        category: 'Family & Learning',
        title: 'Children & Family Directory',
        body: 'Manage linked student profiles, copy student portal access codes, enrol a new child, unlink or remove accounts, and read official progress reports.',
        highlights: [
          'Inspect each child’s credentials, tutor, and enrolment requests cleanly.',
          'Submit new child enrolments directly from one dedicated family view.',
        ],
        routePath: '/portal/parent/children',
        routeLabel: 'Open Children & Family',
      },
      {
        id: 'parent-tracks',
        targetId: 'nav-learning-tracks',
        category: 'Family & Learning',
        title: 'Learning & Programmes',
        body: 'Inspect each child’s active curriculum across Technology, Music, Digital Arts, and Academic programmes, or explore additional programmes to enrol a child.',
        highlights: [
          'Switch between Children’s Tracks and Explore Programmes.',
          'Enrol a linked child into additional tracks smoothly.',
        ],
        routePath: '/portal/parent/learning-tracks',
        routeLabel: 'Open Learning & Programmes',
      },
      {
        id: 'parent-results',
        targetId: 'nav-examinations',
        category: 'Family & Learning',
        title: 'Academic Progress Hub',
        body: 'Review released assessment results, official PDF progress reports, assessments & quizzes, homework assignments, and learning milestones in one place.',
        highlights: [
          'Switch tabs cleanly between Results & Official Reports, Assessments, Assignments, and Milestones.',
          'Read detailed tutor feedback and download released official reports per child.',
        ],
        routePath: '/portal/parent/examinations',
        routeLabel: 'Open Academic Progress',
        quickCheck: {
          prompt: 'Where do you inspect released test scores, assignments, and milestones?',
          options: ['Academic Progress', 'Settings'],
          correctIndex: 0,
          explanation: 'Academic Progress unifies released results, assessments, assignments, and milestones per child.',
        },
      },
      {
        id: 'parent-schedules',
        targetId: 'nav-schedules',
        category: 'Family & Learning',
        title: 'Classes & Schedule',
        body: 'Confirm weekly lesson schedules, delivery formats (online or studio), and live session status for each child.',
        highlights: [
          'Check upcoming class dates and tutor assignments.',
          'Follow live or completed session logs in real time.',
        ],
        routePath: '/portal/parent/schedules',
        routeLabel: 'Open Classes & Schedule',
      },
      {
        id: 'parent-coding-lab',
        targetId: 'nav-coding-lab',
        category: 'Family & Learning',
        title: 'Children Coding Lab Progress',
        body: 'Track each child’s live Coding Lab stages, completions, challenge speeds, and recent practice timestamps.',
        highlights: [
          'Inspect per-child Coding Lab milestones across tracks.',
          'Review practice consistency and latest activity timestamps.',
        ],
        routePath: '/portal/parent/coding-lab',
        routeLabel: 'Open Coding Lab Progress',
      },
      {
        id: 'parent-payments',
        targetId: 'nav-payments',
        category: 'Family & Learning',
        title: 'Billing & Family Agreements',
        body: 'Review child-level tuition invoices, complete payments securely via Paystack, download official receipts, and sign family programme agreements.',
        highlights: [
          'Switch seamlessly between Payments & Fees and Agreements & Documents.',
          'Download official PDF payment receipts immediately after payment.',
        ],
        routePath: '/portal/parent/payments',
        routeLabel: 'Open Billing & Agreements',
      },
      {
        id: 'parent-notifications',
        targetId: 'header-notifications',
        category: 'Workspace Tools',
        title: 'Admissions & Class Notifications',
        body: 'Check the notification bell for enrolment approvals, schedule updates, tuition alerts, and newly released results.',
        highlights: [
          'Filter notifications by category such as Academic or Billing.',
          'Receive instant alerts when a child submits or finishes an exam.',
        ],
      },
      {
        id: 'parent-profile',
        targetId: 'header-profile',
        category: 'Account & Replay',
        title: 'Appearance, Settings & Replay',
        body: 'Update family contacts, switch between Automatic, Light, or Dark appearance, or replay this Portal Guide anytime.',
        highlights: [
          'Replay Portal Guide anytime from the top-right avatar menu.',
          'Message the academy team from Support Desk whenever needed.',
        ],
        routePath: '/portal/parent/settings',
        routeLabel: 'Open Settings',
      },
    ];
  }

  if (role === 'school') {
    return [
      {
        id: 'school-dashboard',
        targetId: 'nav-dashboard',
        category: 'Workspace',
        title: 'Partner School Dashboard',
        body: 'Monitor enrolled learners, active programmes, upcoming classes, and institutional status from one calm command centre.',
        highlights: [
          'Track active cohorts and programme distributions at a glance.',
          'Jump straight into Learners, Academic Management, or Classes & Schedule.',
        ],
        routePath: '/portal/school',
        routeLabel: 'Open Dashboard',
      },
      {
        id: 'school-roster',
        targetId: 'nav-roster',
        category: 'Workspace',
        title: 'Learners Workspace',
        body: 'Manage your full school roster, onboard individual or bulk learners, retrieve access credentials, and inspect learner insights in one hub.',
        highlights: [
          'Switch seamlessly between All Learners, Add Learners, Access & Credentials, and Learner Insights.',
          'Search learners by name, class, or assigned programme track.',
        ],
        routePath: '/portal/school/roster',
        routeLabel: 'Open Learners',
      },
      {
        id: 'school-exams',
        targetId: 'nav-exams',
        category: 'Workspace',
        title: 'Academic Management',
        body: 'Oversee school assessments, review submission history, inspect performance reports, and verify JDI references.',
        highlights: [
          'Switch between Assessments & Exams, Assessment History, Performance & Reports, and Reference Verification.',
          'Track academic outcomes across classes without jumping across disconnected pages.',
        ],
        routePath: '/portal/school/exams',
        routeLabel: 'Open Academic Management',
        quickCheck: {
          prompt: 'Where do you review school assessments, history, and reference verification?',
          options: ['Academic Management', 'School Profile'],
          correctIndex: 0,
          explanation: 'Academic Management brings assessments, exam history, performance insights, and reference verification together.',
        },
      },
      {
        id: 'school-schedules',
        targetId: 'nav-schedules',
        category: 'Workspace',
        title: 'Classes & Schedule',
        body: 'Coordinate institutional timetables, inspect the school calendar, and access approved educational portals.',
        highlights: [
          'Switch between Class Timetable, School Calendar, and Educational Portals & Links.',
          'Verify upcoming, live, or completed tutor-led sessions.',
        ],
        routePath: '/portal/school/schedules',
        routeLabel: 'Open Classes & Schedule',
      },
      {
        id: 'school-resources',
        targetId: 'nav-resources',
        category: 'Workspace',
        title: 'Institutional Resources',
        body: 'Access shared term handouts, curriculum guides, and downloadable materials prepared for your partner school cohorts.',
        highlights: [
          'Filter instructional guides by subject or class.',
          'Review revision notes and learning links distributed to learners.',
        ],
        routePath: '/portal/school/resources',
        routeLabel: 'Open Resources',
      },
      {
        id: 'school-payments',
        targetId: 'nav-payments',
        category: 'Workspace',
        title: 'School Agreement & Billing',
        body: 'Review institutional billing invoices, executed school agreements, and your active partnership programme summary.',
        highlights: [
          'Switch cleanly between Billing & Invoices, School Agreements, and Partnership Summary.',
          'Download verified receipts and keep school contracts organised.',
        ],
        routePath: '/portal/school/payments',
        routeLabel: 'Open Agreement & Billing',
      },
      {
        id: 'school-profile',
        targetId: 'nav-profile',
        category: 'Account',
        title: 'School Profile',
        body: 'Update your institution contact details, school logo, and official correspondence information.',
        highlights: [
          'Keep your institutional address, primary contact, and school logo up to date.',
          'Ensure certificates and reports reflect your verified school identity.',
        ],
        routePath: '/portal/school/profile',
        routeLabel: 'Open School Profile',
      },
      {
        id: 'school-settings',
        targetId: 'nav-settings',
        category: 'Account',
        title: 'Account Settings',
        body: 'Manage theme preferences, portal security controls, and institutional notification alerts.',
        highlights: [
          'Switch cleanly between light and dark display modes across your workspace.',
          'Review account sign-in methods and notification delivery settings anytime.',
        ],
        routePath: '/portal/school/settings',
        routeLabel: 'Open Settings',
      },
      {
        id: 'school-support',
        targetId: 'nav-support',
        category: 'Account',
        title: 'Help & Support',
        body: 'Reach Jaystarbliss Studios institutional support or replay this portal guide whenever staff need onboarding help.',
        highlights: [
          'Submit school support enquiries and track active coordination requests.',
          'Open the top-right avatar menu anytime to replay Portal Guide.',
        ],
        routePath: '/portal/school/support',
        routeLabel: 'Open Help & Support',
      },
    ];
  }

  // staff / tutor
  return [
    {
      id: 'staff-dashboard',
      targetId: 'nav-dashboard',
      category: 'Workspace',
      title: 'Tutor Dashboard',
      body: 'View teaching analytics, attendance rates, and upcoming sessions filtered across partner schools or private learners.',
      highlights: [
        'Switch scope cleanly between Overall, Partner Schools, and Private Learners.',
        'Track weekly lessons delivered and upcoming class reminders at a glance.',
      ],
      routePath: '/portal/staff',
      routeLabel: 'Open Dashboard',
    },
    {
      id: 'staff-students',
      targetId: 'nav-students',
      category: 'Workspace',
      title: 'Teaching & Learners Hub',
      body: 'Manage assigned learners, student access codes, assessments, coursework assignments, milestones, Coding Lab Studio, and academic reporting from one unified workspace.',
      highlights: [
        'Use workspace tabs to move cleanly between My Learners, Assessments & Assignments, Learning Progress, and Reports & Verification.',
        'Open any learner profile to manage attendance, learning tracks, and individual assessments.',
      ],
      routePath: '/portal/staff/students',
      routeLabel: 'Open Teaching & Learners',
      quickCheck: {
        prompt: 'Where do you manage assigned learners, assessments, milestones, and academic reporting?',
        options: ['Teaching & Learners', 'Earnings & Payments'],
        correctIndex: 0,
        explanation: 'Teaching & Learners consolidates learner rosters, assessments, assignments, milestones, and reporting into one structured workspace.',
      },
    },
    {
      id: 'staff-classes',
      targetId: 'nav-classes',
      category: 'Workspace',
      title: 'Classes & Schedule',
      body: 'Run scheduled online or studio classes, mark session attendance, broadcast live classroom links, and inspect your teaching calendar.',
      highlights: [
        'Switch between Class Schedule & Live Sessions and Teaching Calendar.',
        'Mark learners present, late, or absent and share meeting links smoothly.',
      ],
      routePath: '/portal/staff/classes',
      routeLabel: 'Open Classes & Schedule',
    },
    {
      id: 'staff-resources',
      targetId: 'nav-resources',
      category: 'Workspace',
      title: 'Lesson Resources',
      body: 'Organise and distribute study notes, slides, videos, and curriculum links to your assigned cohorts and private learners.',
      highlights: [
        'Upload and share teaching materials scoped to the right classes.',
        'Keep reusable lesson resources organised in one library.',
      ],
      routePath: '/portal/staff/resources',
      routeLabel: 'Open Resources',
    },
    {
      id: 'staff-payments',
      targetId: 'nav-payments',
      category: 'Workspace',
      title: 'Earnings & Payments',
      body: 'Track verified teaching payouts, manage withdrawal requests, and review your active tutor agreements.',
      highlights: [
        'Switch cleanly between Earnings & Payouts and Tutor Agreements.',
        'Inspect completed session settlements and payout records.',
      ],
      routePath: '/portal/staff/payments',
      routeLabel: 'Open Earnings & Payments',
    },
    {
      id: 'staff-profile',
      targetId: 'nav-profile',
      category: 'Account',
      title: 'My Profile & Teaching Subjects',
      body: 'Update your faculty portrait photo, personal details, and the programmes and subjects you teach.',
      highlights: [
        'Configure Subjects I Teach and submit sub-programme proposals directly in My Profile.',
        'Keep your tutor biography and portrait photo current for learner cohorts.',
      ],
      routePath: '/portal/staff/profile',
      routeLabel: 'Open My Profile',
    },
    {
      id: 'staff-settings',
      targetId: 'nav-settings',
      category: 'Account',
      title: 'Account Settings',
      body: 'Manage display appearance, account sign-in methods, and notification preferences across your workspace.',
      highlights: [
        'Switch cleanly between light and dark display modes across your faculty workspace.',
        'Review linked sign-in methods and password recovery controls anytime.',
      ],
      routePath: '/portal/staff/settings',
      routeLabel: 'Open Settings',
    },
    {
      id: 'staff-support',
      targetId: 'nav-support',
      category: 'Account',
      title: 'Help & Support',
      body: 'Reach Jaystarbliss Studios coordination support or replay this portal guide whenever you need a refresher.',
      highlights: [
        'Contact academic support directly for schedule or cohort assistance.',
        'Replay this Portal Guide anytime from your top-right avatar menu.',
      ],
      routePath: '/portal/staff/support',
      routeLabel: 'Open Help & Support',
    },
  ];
}

export function filterStepsToAvailableTargets(
  steps: PortalTourStep[],
  isTargetAvailable: (targetId: string) => boolean
): PortalTourStep[] {
  if (!Array.isArray(steps) || steps.length === 0) return [];
  const matched = steps.filter((step) => isTargetAvailable(step.targetId));
  return matched.length > 0 ? matched : steps;
}

export interface TourRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export type TooltipPlacement = 'right' | 'left' | 'bottom' | 'top' | 'center';

export interface TooltipPositionResult {
  top: number;
  left: number;
  placement: TooltipPlacement;
  arrowOffset: number;
}

export function computeSpotlightTooltipPosition(params: {
  targetRect: TourRect | null;
  cardWidth: number;
  cardHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  padding?: number;
  gap?: number;
}): TooltipPositionResult {
  const {
    targetRect,
    cardWidth,
    cardHeight,
    viewportWidth,
    viewportHeight,
    padding = 16,
    gap = 16,
  } = params;

  const clampedH = Math.min(viewportHeight - padding * 2, Math.max(240, cardHeight));
  const clampedW = Math.min(viewportWidth - padding * 2, cardWidth);

  if (!targetRect) {
    return {
      top: Math.max(padding, Math.round((viewportHeight - clampedH) / 2)),
      left: Math.max(padding, Math.round((viewportWidth - clampedW) / 2)),
      placement: 'center',
      arrowOffset: 0,
    };
  }

  const targetCenterY = targetRect.top + targetRect.height / 2;
  const targetCenterX = targetRect.left + targetRect.width / 2;

  // Prefer right side (ideal for left sidebar anchors)
  if (targetRect.left + targetRect.width + gap + clampedW <= viewportWidth - padding) {
    const left = Math.round(targetRect.left + targetRect.width + gap);
    const top = Math.round(
      Math.max(padding, Math.min(viewportHeight - clampedH - padding, targetCenterY - clampedH * 0.35))
    );
    const arrowOffset = Math.max(24, Math.min(clampedH - 24, Math.round(targetCenterY - top)));
    return { top, left, placement: 'right', arrowOffset };
  }

  // Try left side (ideal for top-right header controls)
  if (targetRect.left - gap - clampedW >= padding) {
    const left = Math.round(targetRect.left - gap - clampedW);
    const top = Math.round(
      Math.max(padding, Math.min(viewportHeight - clampedH - padding, targetCenterY - clampedH * 0.25))
    );
    const arrowOffset = Math.max(24, Math.min(clampedH - 24, Math.round(targetCenterY - top)));
    return { top, left, placement: 'left', arrowOffset };
  }

  // Try below target
  if (targetRect.top + targetRect.height + gap + clampedH <= viewportHeight - padding) {
    const top = Math.round(targetRect.top + targetRect.height + gap);
    const left = Math.round(
      Math.max(padding, Math.min(viewportWidth - clampedW - padding, targetCenterX - clampedW / 2))
    );
    const arrowOffset = Math.max(24, Math.min(clampedW - 24, Math.round(targetCenterX - left)));
    return { top, left, placement: 'bottom', arrowOffset };
  }

  // Try above target
  if (targetRect.top - gap - clampedH >= padding) {
    const top = Math.round(targetRect.top - gap - clampedH);
    const left = Math.round(
      Math.max(padding, Math.min(viewportWidth - clampedW - padding, targetCenterX - clampedW / 2))
    );
    const arrowOffset = Math.max(24, Math.min(clampedW - 24, Math.round(targetCenterX - left)));
    return { top, left, placement: 'top', arrowOffset };
  }

  return {
    top: Math.max(padding, Math.round((viewportHeight - clampedH) / 2)),
    left: Math.max(padding, Math.round((viewportWidth - clampedW) / 2)),
    placement: 'center',
    arrowOffset: 0,
  };
}

const NEW_ACCOUNT_TOUR_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;

function extractTimestampMs(raw: unknown): number | null {
  if (!raw) return null;
  if (raw instanceof Date) {
    const t = raw.getTime();
    return Number.isFinite(t) ? t : null;
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw > 1e12 ? raw : raw * 1000;
  }
  if (typeof raw === 'string') {
    const t = Date.parse(raw);
    return Number.isFinite(t) ? t : null;
  }
  if (typeof raw === 'object') {
    const obj = raw as { toMillis?: () => number; toDate?: () => Date; seconds?: number; _seconds?: number };
    if (typeof obj.toMillis === 'function') {
      const t = obj.toMillis();
      return Number.isFinite(t) ? t : null;
    }
    if (typeof obj.toDate === 'function') {
      const t = obj.toDate().getTime();
      return Number.isFinite(t) ? t : null;
    }
    const secs = typeof obj.seconds === 'number' ? obj.seconds : typeof obj._seconds === 'number' ? obj._seconds : null;
    if (secs !== null && Number.isFinite(secs)) {
      return secs * 1000;
    }
  }
  return null;
}

export function shouldShowPortalTour(params: {
  userDoc?: Record<string, any> | null;
  localCompletedVersion?: string | null;
  isImpersonating?: boolean;
  currentVersion?: string;
  nowMs?: number;
}): boolean {
  const version = params.currentVersion || PORTAL_TOUR_VERSION;
  if (params.isImpersonating) return false;
  const serverVersion = String(params.userDoc?.portalTourVersion || '').trim();
  if (serverVersion === version) return false;
  if (String(params.localCompletedVersion || '').trim() === version) return false;
  if (params.userDoc?.onboardingTourEligible === false) return false;
  if (params.userDoc?.onboardingTourEligible === true) return true;

  // Treat accounts created within the last 14 days as newly registered accounts.
  // Existing/legacy accounts without onboardingTourEligible or older than 14 days
  // will not be auto-prompted, though they can still replay the tour manually.
  const createdMs = extractTimestampMs(params.userDoc?.createdAt);
  if (createdMs === null) return false;
  const nowMs = typeof params.nowMs === 'number' && Number.isFinite(params.nowMs) ? params.nowMs : Date.now();
  const ageMs = nowMs - createdMs;
  return ageMs >= -60_000 && ageMs <= NEW_ACCOUNT_TOUR_WINDOW_MS;
}

export function getLocalTourStorageKey(uid: string, role: string): string {
  return `jaystar_portal_tour_${role}_${uid || 'anon'}`;
}
