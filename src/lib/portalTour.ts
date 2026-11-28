export const PORTAL_TOUR_VERSION = 'v1';

export type PortalTourRole = 'student' | 'parent' | 'school' | 'staff';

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
  routeHint?: string;
  quickCheck?: PortalTourQuickCheck;
}

export interface BuildPortalTourOptions {
  role: PortalTourRole;
  studentOriginType?: 'individual' | 'school' | 'parent';
  canAccessStudentBilling?: boolean;
  includeEdClub?: boolean;
  includeCodingLab?: boolean;
  deliveryMode?: string;
}

export function buildPortalTourSteps(options: BuildPortalTourOptions): PortalTourStep[] {
  const {
    role,
    studentOriginType = 'individual',
    canAccessStudentBilling = false,
    includeEdClub = false,
    includeCodingLab = true,
    deliveryMode = '',
  } = options;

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
          'Jump straight into pending work from quick dashboard cards.',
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
              'Track unit progression across Technology, Music, Digital Arts, and Academic courses.',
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
          'Review graded scripts, marks, and tutor remarks once released.',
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
          'Test computational thinking ideas between live classes.',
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
        id: 'student-achievements',
        targetId: 'nav-achievements',
        category: 'Progress & Materials',
        title: 'Achievements, Badges & Certificates',
        body: 'Celebrate completed milestones, view earned studio badges, and download verified certificates of achievement.',
        highlights: [
          'Monitor completed curriculum checkpoints across your tracks.',
          'Access digital certificates issued after passing assessments.',
        ],
        routePath: '/portal/student/achievements',
        routeLabel: 'Open Achievements',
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
        category: 'Account & Preferences',
        title: 'Profile, Theme & Replaying This Guide',
        body: 'Switch between light, dark, and high-contrast themes, update your contact details or password, and replay this Portal Guide whenever you wish.',
        highlights: [
          'Toggle Light / Dark theme from the top bar moon/sun icon.',
          'Open your avatar menu anytime to launch Portal Guide again.',
        ],
        routePath: '/portal/student/settings',
        routeLabel: 'Open Settings',
      },
      {
        id: 'student-support',
        targetId: 'nav-support',
        category: 'Support',
        title: 'Academy Help Desk',
        body: 'Need technical or curriculum help? Submit a support request directly to the Jaystarbliss Studios team.',
        highlights: [
          'Send inquiries about classes, credentials, or portal issues.',
          'Track responses cleanly in one support thread.',
        ],
        routePath: '/portal/student/support',
        routeLabel: 'Open Support Desk',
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
        id: 'parent-resources',
        targetId: 'nav-resources',
        category: 'Learning & Schedules',
        title: 'Study Resources & Practice Notes',
        body: 'Access downloadable worksheets, lesson notes, and home-practice files shared with your children.',
        highlights: [
          'Help your child review tutor-uploaded notes between classes.',
          'Open links, slides, and practice guides across enrolled tracks.',
        ],
        routePath: '/portal/parent/resources',
        routeLabel: 'Open Resources',
      },
      {
        id: 'parent-assignments',
        targetId: 'nav-assignments',
        category: 'Academics & Performance',
        title: 'Assignments & Homework Tracking',
        body: 'Monitor homework status, project expectations, and due dates so nothing slips through the cracks.',
        highlights: [
          'See pending vs submitted coursework clearly per child.',
          'Review project instructions shared by tutors.',
        ],
        routePath: '/portal/parent/assignments',
        routeLabel: 'Open Assignments',
      },
      {
        id: 'parent-assessments',
        targetId: 'nav-assessments',
        category: 'Academics & Performance',
        title: 'Upcoming Assessments & Quizzes',
        body: 'View scheduled CBT quizzes and examinations so your children are prepared ahead of assessment windows.',
        highlights: [
          'Check assessment dates, time limits, and subject coverage.',
          'Keep track of completed vs upcoming evaluations.',
        ],
        routePath: '/portal/parent/assessments',
        routeLabel: 'Open Assessments',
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
        id: 'parent-agreements',
        targetId: 'nav-agreements',
        category: 'Finance & Agreements',
        title: 'Family Agreements & Policies',
        body: 'Review academy communiqués, programme guidelines, and signed family service agreements anytime.',
        highlights: [
          'Access official academy policy updates in one organised inbox.',
          'Keep signed enrolment commitments ready for reference.',
        ],
        routePath: '/portal/parent/agreements',
        routeLabel: 'Open Agreements',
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
        id: 'parent-support',
        targetId: 'nav-support',
        category: 'Administration',
        title: 'Support Desk, Settings & Replay',
        body: 'Reach academy support whenever you need assistance, or open your profile menu to update family contacts and replay this Portal Guide.',
        highlights: [
          'Contact admissions or technical support directly inside the portal.',
          'Replay Portal Guide anytime from the top-right avatar menu.',
        ],
        routePath: '/portal/parent/support',
        routeLabel: 'Open Support Desk',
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
        id: 'school-exams',
        targetId: 'nav-exams',
        category: 'Academics',
        title: 'Assessment Overview',
        body: 'Oversee active CBT exams, tests, and termly assessments scheduled for your school cohorts.',
        highlights: [
          'View live assessments across classes and tracks.',
          'Track school-wide participation and deadline windows.',
        ],
        routePath: '/portal/school/exams',
        routeLabel: 'Open Assessment Overview',
      },
      {
        id: 'school-exam-history',
        targetId: 'nav-exam-history',
        category: 'Academics',
        title: 'Assessment History & Archives',
        body: 'Audit past examinations, historical student submissions, and term-by-term scoring records.',
        highlights: [
          'Filter historical results by class, subject, or term.',
          'Inspect completion logs for institutional academic review.',
        ],
        routePath: '/portal/school/exam-history',
        routeLabel: 'Open Assessment History',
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
        title: 'Learners Roster & Class Management',
        body: 'Manage enrolled school students, inspect class assignments, and keep cohort lists clean and up to date.',
        highlights: [
          'Search learners by name, class, or registered track.',
          'Verify active cohort numbers across grade levels.',
        ],
        routePath: '/portal/school/roster',
        routeLabel: 'Open Learners Roster',
      },
      {
        id: 'school-credentials',
        targetId: 'nav-credentials',
        category: 'People',
        title: 'Student Access & Passcodes',
        body: 'Retrieve usernames and portal access codes so students can sign in smoothly during computer lab or home sessions.',
        highlights: [
          'Look up learner login credentials by class quickly.',
          'Help learners reset or verify access without delays.',
        ],
        routePath: '/portal/school/credentials',
        routeLabel: 'Open Student Access',
      },
      {
        id: 'school-payments',
        targetId: 'nav-payments',
        category: 'Finance & Agreements',
        title: 'Institutional Fees & Statements',
        body: 'Track partner school invoices, settled balances, and official receipts for institutional billing.',
        highlights: [
          'Review termly fee summaries and pending institutional balances.',
          'Download verified school receipts for accounting records.',
        ],
        routePath: '/portal/school/payments',
        routeLabel: 'Open Fees & Payments',
      },
      {
        id: 'school-agreements',
        targetId: 'nav-agreements',
        category: 'Finance & Agreements',
        title: 'Agreements & Proposals',
        body: 'Read partnership proposals, studio communiqués, and institutional contracts securely online.',
        highlights: [
          'Store school MoUs and termly partnership communiqués centrally.',
          'Acknowledge updated institutional documents quickly.',
        ],
        routePath: '/portal/school/agreements',
        routeLabel: 'Open Agreements',
      },
      {
        id: 'school-resources',
        targetId: 'nav-resources',
        category: 'Resources & Administration',
        title: 'Institutional Resources & Settings',
        body: 'Access approved curriculum guides in Institutional Resources, or update school logo and contacts in Settings.',
        highlights: [
          'Download approved schemes of work and curriculum packs.',
          'Keep your school branding and contact details current in Settings.',
        ],
        routePath: '/portal/school/resources',
        routeLabel: 'Open Resources',
      },
      {
        id: 'school-support',
        targetId: 'nav-support',
        category: 'Administration',
        title: 'Notifications, Support & Guide Replay',
        body: 'Check the notification bell for academy alerts, message Support anytime, and replay this Portal Guide from your top-right avatar menu.',
        highlights: [
          'Monitor school-wide updates via the top notification bell.',
          'Open Help & Support for dedicated partner-school assistance.',
        ],
        routePath: '/portal/school/support',
        routeLabel: 'Open Support Desk',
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
      body: 'View teaching analytics, attendance rates, and cohort metrics filtered across partner schools or private learners—plus complete your portrait upload if prompted.',
      highlights: [
        'Switch scope cleanly between Overall, Partner Schools, and Private Learners.',
        'Upload your faculty portrait photo directly from the dashboard banner after approval.',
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
        'Click any learner to review track details and progress.',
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
      id: 'staff-calendar',
      targetId: 'nav-calendar',
      category: 'Teaching & Schedule',
      title: 'Teaching Calendar & Timetable',
      body: 'Stay ahead of your weekly teaching timetable across partner schools and private mentorship bookings.',
      highlights: [
        'See upcoming sessions laid out chronologically.',
        'Coordinate prep notes ahead of each scheduled lesson.',
      ],
      routePath: '/portal/staff/calendar',
      routeLabel: 'Open Calendar',
    },
    {
      id: 'staff-assessments',
      targetId: 'nav-assessments',
      category: 'Academics & Assessments',
      title: 'Assessment Authoring & Builder',
      body: 'Create structured assignments, activities, tests, and CBT exams with sections, comprehension passages, media, and auto-grading.',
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
      id: 'staff-exam-history',
      targetId: 'nav-exam-history',
      category: 'Academics & Assessments',
      title: 'Assessment History & Grading',
      body: 'Review student attempts across assignments, tests, and exams, grade written responses, and publish official feedback.',
      highlights: [
        'Filter submissions by assessment status or class.',
        'Leave detailed marks and feedback for learners and parents.',
      ],
      routePath: '/portal/staff/exam-history',
      routeLabel: 'Open Assessment History',
    },
    {
      id: 'staff-academic-reporting',
      targetId: 'nav-academic-reporting',
      category: 'Academics & Assessments',
      title: 'Academic Reporting',
      body: 'Configure grading profiles, look up learner assessment references, and compile official end-of-term performance reports.',
      highlights: [
        'Look up verified student references for termly reports.',
        'Generate structured academic summaries for cohorts.',
      ],
      routePath: '/portal/staff/academic-reporting',
      routeLabel: 'Open Academic Reporting',
    },
    {
      id: 'staff-assignments-milestones',
      targetId: 'nav-milestones',
      category: 'Academics & Assessments',
      title: 'Coursework & Milestone Roadmap',
      body: 'Track curriculum milestones and review individual student assignments from Assignments & Review and Milestone Roadmap.',
      highlights: [
        'Update module completion checkpoints per learner or school cohort.',
        'Review practical deliverables and coursework submissions.',
      ],
      routePath: '/portal/staff/milestones',
      routeLabel: 'Open Milestones',
    },
    {
      id: 'staff-credentials',
      targetId: 'nav-credentials',
      category: 'People & Resources',
      title: 'Student Access Credentials',
      body: 'Assist learners with login access by viewing or issuing verified portal usernames and passcodes for your assigned classes.',
      highlights: [
        'Look up student access details during classroom sessions.',
        'Eliminate login bottlenecks for younger learners.',
      ],
      routePath: '/portal/staff/credentials',
      routeLabel: 'Open Student Access',
    },
    {
      id: 'staff-resources',
      targetId: 'nav-resources',
      category: 'People & Resources',
      title: 'Lesson Resources Library',
      body: 'Upload and organise study documents, slide decks, videos, images, and reference links targeted to specific classes or tracks.',
      highlights: [
        'Publish resources directly to partner schools or private learners.',
        'Attach downloadable files or curated external links.',
      ],
      routePath: '/portal/staff/resources',
      routeLabel: 'Open Lesson Resources',
    },
    {
      id: 'staff-payments',
      targetId: 'nav-payments',
      category: 'Finance & Agreements',
      title: 'Faculty Ledger & Agreements',
      body: 'Track verified teaching payouts, payment settlements, and review studio teaching agreements.',
      highlights: [
        'Monitor completed session earnings and payout history.',
        'Access tutor contracts and communiqués under Agreements.',
      ],
      routePath: '/portal/staff/payments',
      routeLabel: 'Open Billing & Ledger',
    },
    {
      id: 'staff-settings',
      targetId: 'nav-settings',
      category: 'Administration',
      title: 'Portrait Photo, Teaching Fields & Support',
      body: 'Update your public portrait photo and teaching subjects in Settings, monitor header alerts, and replay this Portal Guide anytime.',
      highlights: [
        'Keep your portrait photo crisp so your card stays published on Find a Tutor.',
        'Select your teaching programmes and propose new sub-programmes.',
        'Click the top-right avatar menu anytime to revisit Portal Guide.',
      ],
      routePath: '/portal/staff/settings',
      routeLabel: 'Open Settings',
    },
  ];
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
