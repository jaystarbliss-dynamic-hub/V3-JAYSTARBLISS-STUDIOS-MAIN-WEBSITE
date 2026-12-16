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
        category: 'Overview',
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
        category: 'Academics',
        title: isParentChild ? 'My Learning Tracks' : 'Learning Tracks & Programme Discovery',
        body: isParentChild
          ? 'Open My Learning Tracks to review your assigned curriculum modules, lesson milestones, and active tutors.'
          : isSchoolStudent
          ? 'Review your school-sponsored learning tracks and optionally browse self-funded studio programmes in Explore Programmes.'
          : 'Inspect your enrolled Technology, Music, Digital Arts, or Academic tracks and apply for additional programmes anytime.',
        highlights: isParentChild
          ? [
              'View assigned learning tracks and weekly curriculum outlines.',
              'Follow milestone progress set by your tutor and family.',
            ]
          : [
              'Switch between My Tracks and Explore Programmes seamlessly.',
              'Track unit progression across your enrolled tracks.',
            ],
        routePath: '/portal/student/courses',
        routeLabel: 'Open Learning & Tracks',
        quickCheck: {
          prompt: 'Where do you inspect your active modules and weekly curriculum?',
          options: ['Learning & Tracks', 'Account Settings'],
          correctIndex: 0,
          explanation: 'Learning & Tracks houses your enrolled subjects, modules, and progress breakdown.',
        },
      },
      {
        id: 'student-assessments',
        targetId: 'nav-assessments',
        category: 'Academics',
        title: 'Assessments, Activities & Exams',
        body: 'Complete homework assignments, timed CBT quizzes, and termly assessments with auto-saved progress and released tutor feedback.',
        highlights: [
          'See open assignments, due dates, and countdown timers clearly.',
          'Answers auto-save while you work so brief disconnects never erase responses.',
        ],
        routePath: '/portal/student/assessments',
        routeLabel: 'Open Assessments',
      },
    ];

    if (includeEdClub) {
      steps.push({
        id: 'student-ed-club',
        targetId: 'nav-edge-club',
        category: 'Academics',
        title: 'Ed Club Keyboarding Studio',
        body: 'Build typing speed, keyboard accuracy, and digital fluency through guided practice drills assigned to your account.',
        highlights: [
          'Practice structured touch-typing lessons at your own pace.',
          'Track words-per-minute improvements across sessions.',
        ],
        routePath: '/portal/student/edge-club',
        routeLabel: 'Open Ed Club',
      });
    }

    if (includeCodingLab) {
      steps.push({
        id: 'student-coding-lab',
        targetId: 'nav-coding-lab',
        category: 'Academics',
        title: 'Interactive Coding Lab',
        body: 'Experiment with visual block programming and logic puzzles in a safe built-in sandbox right inside the portal.',
        highlights: [
          'Drag, stack, and run code blocks directly in your browser.',
          'Track level completions and practise between live classes.',
        ],
        routePath: '/coding-lab',
        routeLabel: 'Open Coding Lab',
      });
    }

    steps.push(
      {
        id: 'student-schedules',
        targetId: normalizedDelivery === 'online' ? 'nav-live-classrooms' : 'nav-schedules',
        category: 'Classes & Sessions',
        title: normalizedDelivery === 'online' ? 'Live Classrooms & Timetables' : 'Class Schedules & Live Sessions',
        body:
          normalizedDelivery === 'online'
            ? 'Join live virtual sessions with your tutor and verify upcoming online class times.'
            : 'Check weekly timetable slots, physical or online lesson status, and tutor session updates.',
        highlights: [
          'Confirm exact session dates, times, and tutor details.',
          'Enter scheduled online meeting rooms with one click when active.',
        ],
        routePath: normalizedDelivery === 'online' ? '/portal/student/live-classrooms' : '/portal/student/schedules',
        routeLabel: normalizedDelivery === 'online' ? 'Open Live Classrooms' : 'Open Schedules',
      },
      {
        id: 'student-resources',
        targetId: 'nav-resources',
        category: 'Progress & Materials',
        title: 'Lesson Resources & Study Notes',
        body: 'Download class notes, sheet music, design templates, code files, and revision guides curated by your tutors.',
        highlights: [
          'Filter handouts, videos, documents, and reference links by track.',
          'Revisit class materials anytime before quizzes or projects.',
        ],
        routePath: '/portal/student/resources',
        routeLabel: 'Open Resources',
      }
    );

    if (canAccessStudentBilling && !isParentChild) {
      steps.push({
        id: 'student-payments',
        targetId: 'nav-payments',
        category: 'Finance',
        title: 'Personal Payments & Receipts',
        body: isSchoolStudent
          ? 'Manage tuition only for your approved self-funded studio tracks. Your school-sponsored classes remain completely separate.'
          : 'Review approved programme invoices, pay securely via Paystack, and download verified receipts.',
        highlights: [
          'Inspect outstanding vs settled fees per enrolled programme.',
          'Download official PDF payment receipts anytime.',
        ],
        routePath: '/portal/student/payments',
        routeLabel: 'Open Payments & Fees',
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
          'Click any alert to mark it read and stay organised.',
        ],
      },
      {
        id: 'student-profile',
        targetId: 'header-profile',
        category: 'Account & Replay',
        title: 'Profile, Theme & Replaying This Guide',
        body: 'Switch between light, dark, and high-contrast themes, update your password, and replay this Portal Guide whenever you wish.',
        highlights: [
          'Toggle Light / Dark theme from the top bar.',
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
        category: 'Overview',
        title: 'Family Portal Overview',
        body: 'Monitor all linked children, upcoming studio lessons, recent grades, and family notices from one unified dashboard.',
        highlights: [
          'Switch focus across multiple linked children effortlessly.',
          'See upcoming lessons and recent activity summaries at a glance.',
        ],
        routePath: '/portal/parent',
        routeLabel: 'Open Dashboard',
      },
      {
        id: 'parent-tracks',
        targetId: 'nav-learning-tracks',
        category: 'Learning & Schedules',
        title: 'Learning Tracks & Child Enrolment',
        body: 'Inspect each child’s active curriculum across Technology, Music, Digital Arts, and Academic programmes, or apply for additional tracks.',
        highlights: [
          'Review programme modules and assigned tutors per child.',
          'Enrol a linked child into additional tracks directly from Explore Programmes.',
        ],
        routePath: '/portal/parent/learning-tracks',
        routeLabel: 'Open Learning & Tracks',
      },
      {
        id: 'parent-schedules',
        targetId: 'nav-schedules',
        category: 'Learning & Schedules',
        title: 'Class Schedules & Attendance',
        body: 'Confirm weekly lesson schedules, delivery formats (online or studio), and recorded session attendance for each child.',
        highlights: [
          'Check upcoming class dates and tutor assignments.',
          'Follow live or completed session logs in real time.',
        ],
        routePath: '/portal/parent/schedules',
        routeLabel: 'Open Class Schedules',
      },
      {
        id: 'parent-coding-lab',
        targetId: 'nav-coding-lab',
        category: 'Academics & Performance',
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
        id: 'parent-results',
        targetId: 'nav-examinations',
        category: 'Academics & Performance',
        title: 'Assessment Results & Feedback',
        body: 'Review released assessment scores, grading breakdowns, and tutor remarks for every linked child.',
        highlights: [
          'Compare scores across terms and learning tracks.',
          'Read detailed instructor feedback on strengths and next steps.',
        ],
        routePath: '/portal/parent/examinations',
        routeLabel: 'Open Results',
        quickCheck: {
          prompt: 'Where do you inspect released test scores and tutor feedback?',
          options: ['Assessment Results', 'Agreements'],
          correctIndex: 0,
          explanation: 'Assessment Results displays verified marks, grades, and instructor comments per child.',
        },
      },
      {
        id: 'parent-payments',
        targetId: 'nav-payments',
        category: 'Finance & Agreements',
        title: 'Family Tuition & Verified Receipts',
        body: 'Select approved tuition fees per child, complete payments securely via Paystack, and store all official receipts in one place.',
        highlights: [
          'View itemised invoices per child and per programme.',
          'Download official PDF payment receipts immediately after payment.',
        ],
        routePath: '/portal/parent/payments',
        routeLabel: 'Open Payments & Fees',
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
        title: 'Settings, Support & Guide Replay',
        body: 'Update family contacts, switch themes, or open your profile menu anytime to restart this Portal Guide.',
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
        category: 'Overview',
        title: 'Partner School Command Centre',
        body: 'Monitor enrolled student counts, active programmes, upcoming lessons, and academy announcements for your institution.',
        highlights: [
          'Track total active cohorts across grades at a glance.',
          'Keep tabs on upcoming tutor-led sessions and school notices.',
        ],
        routePath: '/portal/school',
        routeLabel: 'Open Dashboard',
      },
      {
        id: 'school-schedules',
        targetId: 'nav-schedules',
        category: 'Overview',
        title: 'Institutional Class Schedules',
        body: 'Coordinate weekly studio timetables, assigned instructors, and class-by-class session statuses.',
        highlights: [
          'Inspect schedules grouped by grade and subject track.',
          'Verify completed, upcoming, or rescheduled lessons.',
        ],
        routePath: '/portal/school/schedules',
        routeLabel: 'Open Class Schedules',
      },
      {
        id: 'school-learner-progress',
        targetId: 'nav-learner-progress',
        category: 'Academics',
        title: 'Learner Progress & Attendance Analytics',
        body: 'Track coursework completion, test performance, and attendance trends across every partner class.',
        highlights: [
          'Identify top-performing cohorts and students needing extra support.',
          'Review attendance and assignment metrics in one place.',
        ],
        routePath: '/portal/school/learner-progress',
        routeLabel: 'Open Learner Progress',
        quickCheck: {
          prompt: 'Which page combines class attendance, coursework, and assessment trends?',
          options: ['Learner Progress', 'Student Access'],
          correctIndex: 0,
          explanation: 'Learner Progress aggregates attendance, assignments, and test analytics across classes.',
        },
      },
      {
        id: 'school-roster',
        targetId: 'nav-roster',
        category: 'People',
        title: 'Learners Roster & Student Access',
        body: 'Manage enrolled school students and retrieve verified learner usernames and passcodes smoothly.',
        highlights: [
          'Search learners by name, class, or registered track.',
          'Open Student Access anytime to look up lab login credentials.',
        ],
        routePath: '/portal/school/roster',
        routeLabel: 'Open Learners Roster',
      },
      {
        id: 'school-credentials',
        targetId: 'nav-credentials',
        category: 'People',
        title: 'Student Portal Access Codes',
        body: 'Retrieve, verify, or share generated usernames and access passcodes so every enrolled student can sign into their learning workspace cleanly.',
        highlights: [
          'Copy verified learner usernames and temporary passcodes in one click.',
          'Keep institutional login credentials organised by class and term.',
        ],
        routePath: '/portal/school/credentials',
        routeLabel: 'Open Student Access',
      },
      {
        id: 'school-resources',
        targetId: 'nav-resources',
        category: 'Academics',
        title: 'School Lesson Resources',
        body: 'Access shared term handouts, curriculum guides, and downloadable media prepared for your partner school cohorts.',
        highlights: [
          'Filter shared instructional guides by subject or class.',
          'Verify revision notes and study links distributed to learners.',
        ],
        routePath: '/portal/school/resources',
        routeLabel: 'Open Lesson Resources',
      },
      {
        id: 'school-payments',
        targetId: 'nav-payments',
        category: 'Finance & Agreements',
        title: 'Institutional Fees & Agreements',
        body: 'Track partner school invoices, official receipts, partnership proposals, and academy communiqués.',
        highlights: [
          'Review termly fee summaries and download verified receipts.',
          'Store school MoUs and termly communiqués centrally.',
        ],
        routePath: '/portal/school/payments',
        routeLabel: 'Open Fees & Payments',
      },
      {
        id: 'school-notifications',
        targetId: 'header-notifications',
        category: 'Workspace Tools',
        title: 'School Alerts & Guide Replay',
        body: 'Watch the notification bell for academy updates, and replay this Portal Guide anytime from your profile menu.',
        highlights: [
          'Monitor school-wide updates via the top notification bell.',
          'Open your top-right avatar menu to replay Portal Guide.',
        ],
      },
    ];
  }

  // staff / tutor
  return [
    {
      id: 'staff-dashboard',
      targetId: 'nav-dashboard',
      category: 'Overview',
      title: 'Faculty Teaching Hub',
      body: 'View teaching analytics, attendance rates, and cohort metrics filtered across partner schools or private learners.',
      highlights: [
        'Switch scope cleanly between Overall, Partner Schools, and Private Learners.',
        'Track weekly lessons delivered and attendance trends at a glance.',
      ],
      routePath: '/portal/staff',
      routeLabel: 'Open Dashboard',
    },
    {
      id: 'staff-students',
      targetId: 'nav-students',
      category: 'Overview',
      title: 'Assigned Learners Directory',
      body: 'Browse all school-sponsored and private learners assigned to you, filter by grade or cohort, and inspect student profiles.',
      highlights: [
        'Search learners by name, class, or school affiliation.',
        'Click any learner to review track details and Coding Lab progress.',
      ],
      routePath: '/portal/staff/students',
      routeLabel: 'Open Assigned Learners',
    },
    {
      id: 'staff-classes',
      targetId: 'nav-classes',
      category: 'Teaching & Schedule',
      title: 'Live Classes & Attendance',
      body: 'Run scheduled online or studio lessons, mark learner attendance, and keep session completion records current.',
      highlights: [
        'Mark learners present, late, or absent per session.',
        'Share meeting links or launch upcoming classes smoothly.',
      ],
      routePath: '/portal/staff/classes',
      routeLabel: 'Open Live Classes',
    },
    {
      id: 'staff-assessments',
      targetId: 'nav-assessments',
      category: 'Academics & Assessments',
      title: 'Assessment Authoring & Builder',
      body: 'Create structured assignments, activities, tests, and CBT exams with sections, media, and auto-grading.',
      highlights: [
        'Preview assessments exactly as students see them before publishing.',
        'Manage MCQ keys, short-answer items, marks, and target classes.',
      ],
      routePath: '/portal/staff/assessments',
      routeLabel: 'Open Assessments',
      quickCheck: {
        prompt: 'How can you verify the exact student experience before releasing an exam?',
        options: ['Use the Assessment Preview mode', 'Wait for students to submit'],
        correctIndex: 0,
        explanation: 'Preview mode renders the assessment layout exactly as students will receive it.',
      },
    },
    {
      id: 'staff-coding-lab',
      targetId: 'nav-coding-lab',
      category: 'Academics & Assessments',
      title: 'Learner Coding Lab Progress',
      body: 'Monitor live Coding Lab stage completions, solve durations, and learner mastery across your assigned classes.',
      highlights: [
        'Inspect exact completion timestamps and stage counts per learner.',
        'Compare school cohorts and private students side by side.',
      ],
      routePath: '/portal/staff/coding-lab',
      routeLabel: 'Open Coding Lab Progress',
    },
    {
      id: 'staff-academic-reporting',
      targetId: 'nav-academic-reporting',
      category: 'Academics & Assessments',
      title: 'Academic Reporting & Drafts',
      body: 'Draft, save, resume, and issue official student academic progress reports with reliable Firestore draft persistence.',
      highlights: [
        'Save drafts safely and resume them seamlessly across reloads.',
        'Compile verified termly and programme performance reports.',
      ],
      routePath: '/portal/staff/academic-reporting',
      routeLabel: 'Open Academic Reporting',
    },
    {
      id: 'staff-payments',
      targetId: 'nav-payments',
      category: 'Finance & Payouts',
      title: 'Faculty Wallet & Withdrawals',
      body: 'Track verified teaching earnings, view Paystack and externally settled payouts, and request withdrawals from ₦1,000.',
      highlights: [
        'Monitor completed session earnings and payout history.',
        'Access tutor contracts and communiqués under Agreements.',
      ],
      routePath: '/portal/staff/payments',
      routeLabel: 'Open Billing & Ledger',
    },
    {
      id: 'staff-profile',
      targetId: 'header-profile',
      category: 'Account & Replay',
      title: 'Portrait Photo, Settings & Guide Replay',
      body: 'Update your public portrait photo and teaching subjects in Settings, and replay this Portal Guide anytime from your avatar menu.',
      highlights: [
        'Keep your profile photo crisp for your faculty listing.',
        'Click the top-right avatar menu anytime to revisit Portal Guide.',
      ],
      routePath: '/portal/staff/settings',
      routeLabel: 'Open Settings',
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
