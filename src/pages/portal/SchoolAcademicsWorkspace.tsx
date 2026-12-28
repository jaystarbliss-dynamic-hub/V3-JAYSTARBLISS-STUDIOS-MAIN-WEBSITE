import React from 'react';
import { Link } from 'react-router-dom';
import { FileCheck2, History, TrendingUp, SearchCheck, CalendarDays } from 'lucide-react';
import PortalWorkspaceShell, { type WorkspaceTabItem } from '../../components/portal/PortalWorkspaceShell';
import SchoolExaminationOverview from './SchoolExaminationOverview';
import ExaminationHistory from './ExaminationHistory';
import SchoolLearnerInsights from './SchoolLearnerInsights';
import ReferenceVerificationCenter from './ReferenceVerificationCenter';

export type SchoolAcademicsTab = 'exams' | 'exam-history' | 'assessments' | 'reference-lookup';

interface SchoolAcademicsWorkspaceProps {
  activeTab: SchoolAcademicsTab;
}

const TABS: WorkspaceTabItem[] = [
  {
    id: 'exams',
    label: 'Assessments & Exams',
    to: '/portal/school/exams',
    icon: FileCheck2,
  },
  {
    id: 'exam-history',
    label: 'Assessment History',
    to: '/portal/school/exam-history',
    icon: History,
  },
  {
    id: 'assessments',
    label: 'Performance & Reports',
    to: '/portal/school/assessments',
    icon: TrendingUp,
  },
  {
    id: 'reference-lookup',
    label: 'Reference Verification',
    to: '/portal/school/reference-lookup',
    icon: SearchCheck,
  },
];

export const SchoolAcademicsWorkspace: React.FC<SchoolAcademicsWorkspaceProps> = ({ activeTab }) => {
  const renderContent = () => {
    switch (activeTab) {
      case 'exam-history':
        return <ExaminationHistory mode="history" />;
      case 'assessments':
        return <SchoolLearnerInsights />;
      case 'reference-lookup':
        return <ReferenceVerificationCenter />;
      case 'exams':
      default:
        return <SchoolExaminationOverview />;
    }
  };

  return (
    <PortalWorkspaceShell
      eyebrow="School Administration"
      title="Academic Management"
      description="Oversee school CBT assessments, submission history, learner performance reports, and JDI reference verification."
      tabs={TABS}
      activeTabId={activeTab}
      actions={
        <Link
          to="/portal/school/schedules"
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-xs font-semibold text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 transition-colors"
        >
          <CalendarDays size={14} className="text-[#B91C1C] dark:text-red-400" />
          <span>Classes & Schedule</span>
        </Link>
      }
    >
      {renderContent()}
    </PortalWorkspaceShell>
  );
};

export default SchoolAcademicsWorkspace;
