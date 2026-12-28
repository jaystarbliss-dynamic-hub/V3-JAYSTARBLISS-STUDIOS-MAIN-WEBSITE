import React from 'react';
import { Link } from 'react-router-dom';
import {
  Users,
  KeyRound,
  FileCheck2,
  ClipboardList,
  History,
  Code2,
  Flag,
  FileSpreadsheet,
  SearchCheck,
  BookOpen,
} from 'lucide-react';
import PortalWorkspaceShell, {
  type WorkspaceTabItem,
  type WorkspaceSecondaryTabItem,
} from '../../components/portal/PortalWorkspaceShell';
import StaffDashboard from './StaffDashboard';
import StudentCredentialCenter from './StudentCredentialCenter';
import TutorExaminations from './TutorExaminations';
import AssignmentCenter from './AssignmentCenter';
import ExaminationHistory from './ExaminationHistory';
import CodingLabStudioPage from './CodingLabStudioPage';
import MilestoneCenter from './MilestoneCenter';
import AcademicReportingCenter from './AcademicReportingCenter';
import ReferenceVerificationCenter from './ReferenceVerificationCenter';

export type TutorTeachingSection =
  | 'students'
  | 'credentials'
  | 'assessments'
  | 'assignments'
  | 'exam-history'
  | 'coding-lab'
  | 'milestones'
  | 'academic-reporting'
  | 'reference-lookup';

interface TutorTeachingWorkspaceProps {
  section: TutorTeachingSection;
}

const PRIMARY_TABS: WorkspaceTabItem[] = [
  {
    id: 'learners',
    label: 'My Learners',
    to: '/portal/staff/students',
    icon: Users,
  },
  {
    id: 'assessments',
    label: 'Assessments & Assignments',
    to: '/portal/staff/assessments',
    icon: FileCheck2,
  },
  {
    id: 'progress',
    label: 'Learning Progress',
    to: '/portal/staff/milestones',
    icon: Flag,
  },
  {
    id: 'reports',
    label: 'Reports & Verification',
    to: '/portal/staff/academic-reporting',
    icon: FileSpreadsheet,
  },
];

const SECONDARY_TABS_BY_PRIMARY: Record<string, WorkspaceSecondaryTabItem[]> = {
  learners: [
    { id: 'students', label: 'Assigned Learners', to: '/portal/staff/students', icon: Users },
    { id: 'credentials', label: 'Student Access Codes', to: '/portal/staff/credentials', icon: KeyRound },
  ],
  assessments: [
    { id: 'assessments', label: 'Assessments & Exams', to: '/portal/staff/assessments', icon: FileCheck2 },
    { id: 'assignments', label: 'Coursework Assignments', to: '/portal/staff/assignments', icon: ClipboardList },
    { id: 'exam-history', label: 'Assessment History', to: '/portal/staff/exam-history', icon: History },
    { id: 'coding-lab', label: 'Coding Lab Studio', to: '/portal/staff/coding-lab', icon: Code2 },
  ],
  progress: [
    { id: 'milestones', label: 'Milestone Roadmap', to: '/portal/staff/milestones', icon: Flag },
  ],
  reports: [
    { id: 'academic-reporting', label: 'Academic Reporting', to: '/portal/staff/academic-reporting', icon: FileSpreadsheet },
    { id: 'reference-lookup', label: 'Reference Verification', to: '/portal/staff/reference-lookup', icon: SearchCheck },
  ],
};

function resolvePrimaryTab(section: TutorTeachingSection): string {
  if (section === 'students' || section === 'credentials') return 'learners';
  if (
    section === 'assessments' ||
    section === 'assignments' ||
    section === 'exam-history' ||
    section === 'coding-lab'
  ) {
    return 'assessments';
  }
  if (section === 'milestones') return 'progress';
  return 'reports';
}

export const TutorTeachingWorkspace: React.FC<TutorTeachingWorkspaceProps> = ({ section }) => {
  const activePrimary = resolvePrimaryTab(section);
  const secondaryTabs = SECONDARY_TABS_BY_PRIMARY[activePrimary] || [];

  const renderContent = () => {
    switch (section) {
      case 'students':
        return <StaffDashboard viewMode="students" />;
      case 'credentials':
        return <StudentCredentialCenter role="staff" />;
      case 'assessments':
        return <TutorExaminations />;
      case 'assignments':
        return <AssignmentCenter role="staff" />;
      case 'exam-history':
        return <ExaminationHistory mode="history" />;
      case 'coding-lab':
        return <CodingLabStudioPage />;
      case 'milestones':
        return <MilestoneCenter role="staff" />;
      case 'academic-reporting':
        return <AcademicReportingCenter />;
      case 'reference-lookup':
        return <ReferenceVerificationCenter />;
      default:
        return <StaffDashboard viewMode="students" />;
    }
  };

  return (
    <PortalWorkspaceShell
      eyebrow="Tutor Workspace"
      title="Teaching & Learners"
      description="Manage assigned learners, assessments, coursework assignments, milestones, and academic reporting from one teaching hub."
      tabs={PRIMARY_TABS}
      activeTabId={activePrimary}
      secondaryTabs={secondaryTabs.length > 1 ? secondaryTabs : undefined}
      activeSecondaryTabId={section}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/portal/staff/profile#subjects-i-teach"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-xs font-semibold text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 transition-colors"
          >
            <BookOpen size={14} className="text-[#B91C1C] dark:text-red-400" />
            <span>Subjects I Teach</span>
          </Link>
          <Link
            to="/coding-lab"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#14284B] hover:bg-[#1c3663] text-white text-xs font-semibold transition-colors"
          >
            <Code2 size={14} />
            <span>Open Coding Lab</span>
          </Link>
        </div>
      }
    >
      {renderContent()}
    </PortalWorkspaceShell>
  );
};

export default TutorTeachingWorkspace;
