import React, { lazy, Suspense } from 'react';
import {
  BookOpenCheck,
  ClipboardCheck,
  FileCheck2,
  Flag,
  Loader2,
} from 'lucide-react';
import PortalWorkspaceShell, {
  type WorkspaceTabItem,
} from '../../components/portal/PortalWorkspaceShell';

const ParentExaminationResults = lazy(() => import('./ParentExaminationResults'));
const AssessmentCenter = lazy(() => import('./AssessmentCenter'));
const AssignmentCenter = lazy(() => import('./AssignmentCenter'));
const MilestoneCenter = lazy(() => import('./MilestoneCenter'));

export type ParentAcademicsTab =
  | 'examinations'
  | 'assessments'
  | 'assignments'
  | 'milestones';

interface ParentAcademicsWorkspaceProps {
  activeTab: ParentAcademicsTab;
}

const TabLoadingFallback: React.FC = () => (
  <div className="min-h-[260px] flex items-center justify-center gap-2.5 text-xs font-semibold text-slate-500 dark:text-zinc-400">
    <Loader2 className="animate-spin text-[#B91C1C]" size={18} />
    <span>Loading academic progress…</span>
  </div>
);

export const ParentAcademicsWorkspace: React.FC<ParentAcademicsWorkspaceProps> = ({
  activeTab,
}) => {
  const tabs: WorkspaceTabItem[] = [
    {
      id: 'examinations',
      label: 'Results & Official Reports',
      to: '/portal/parent/examinations',
      icon: FileCheck2,
    },
    {
      id: 'assessments',
      label: 'Assessments & Quizzes',
      to: '/portal/parent/assessments',
      icon: ClipboardCheck,
    },
    {
      id: 'assignments',
      label: 'Assignments',
      to: '/portal/parent/assignments',
      icon: BookOpenCheck,
    },
    {
      id: 'milestones',
      label: 'Milestones',
      to: '/portal/parent/milestones',
      icon: Flag,
    },
  ];

  const renderContent = () => {
    if (activeTab === 'assessments') {
      return <AssessmentCenter role="parent" />;
    }
    if (activeTab === 'assignments') {
      return <AssignmentCenter role="parent" />;
    }
    if (activeTab === 'milestones') {
      return <MilestoneCenter role="parent" />;
    }
    return <ParentExaminationResults />;
  };

  return (
    <PortalWorkspaceShell
      eyebrow="Parent Portal"
      title="Academic Progress"
      description="Inspect released assessment results, official progress reports, coursework assignments, and syllabus milestones across your linked children."
      tabs={tabs}
      activeTabId={activeTab}
    >
      <Suspense fallback={<TabLoadingFallback />}>{renderContent()}</Suspense>
    </PortalWorkspaceShell>
  );
};

export default ParentAcademicsWorkspace;
