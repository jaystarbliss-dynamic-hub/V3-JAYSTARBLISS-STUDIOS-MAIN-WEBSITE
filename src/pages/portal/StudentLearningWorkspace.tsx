import React, { lazy, Suspense } from 'react';
import {
  BookOpenCheck,
  ClipboardCheck,
  Flag,
  GraduationCap,
  Loader2,
} from 'lucide-react';
import PortalWorkspaceShell, {
  type WorkspaceTabItem,
} from '../../components/portal/PortalWorkspaceShell';
import { useSubscriptionEntitlement } from '../../contexts/SubscriptionEntitlementContext';
import { PortalLockdownView } from '../../components/portal/PortalLockdownView';

const PortalCourses = lazy(() => import('./PortalCourses'));
const StudentExaminations = lazy(() => import('./StudentExaminations'));
const AssignmentCenter = lazy(() => import('./AssignmentCenter'));
const MilestoneCenter = lazy(() => import('./MilestoneCenter'));

export type StudentLearningTab = 'courses' | 'assessments' | 'assignments' | 'milestones';

interface StudentLearningWorkspaceProps {
  activeTab: StudentLearningTab;
}

const TabLoadingFallback: React.FC = () => (
  <div className="min-h-[260px] flex items-center justify-center gap-2.5 text-xs font-semibold text-slate-500 dark:text-zinc-400">
    <Loader2 className="animate-spin text-[#B91C1C]" size={18} />
    <span>Loading learning view…</span>
  </div>
);

export const StudentLearningWorkspace: React.FC<StudentLearningWorkspaceProps> = ({
  activeTab,
}) => {
  const { entitlement, loading } = useSubscriptionEntitlement();

  const hasProgrammeCaps = Boolean(
    entitlement?.effectiveCapabilities &&
      (entitlement.effectiveCapabilities.hasActiveProgrammes ||
        entitlement.effectiveCapabilities.hasOnlyExpiredProgrammes)
  );
  const assessmentsLocked =
    hasProgrammeCaps &&
    !entitlement?.effectiveCapabilities?.hasAssessments &&
    !entitlement?.basicHistoricalOnlyMode;

  const tabs: WorkspaceTabItem[] = [
    {
      id: 'courses',
      label: 'Learning & Tracks',
      to: '/portal/student/courses',
      icon: GraduationCap,
    },
    {
      id: 'assessments',
      label: 'Assessments & Exams',
      to: '/portal/student/assessments',
      icon: ClipboardCheck,
    },
    {
      id: 'assignments',
      label: 'Assignments',
      to: '/portal/student/assignments',
      icon: BookOpenCheck,
    },
    {
      id: 'milestones',
      label: 'Milestones & Roadmap',
      to: '/portal/student/milestones',
      icon: Flag,
    },
  ];

  const renderContent = () => {
    if (activeTab === 'assessments') {
      if (!loading && assessmentsLocked && entitlement) {
        return (
          <PortalLockdownView
            entitlement={entitlement}
            restrictedFeatureName="Assessments & Exams"
            showHeroBanner={false}
          />
        );
      }
      return <StudentExaminations />;
    }
    if (activeTab === 'assignments') {
      return <AssignmentCenter role="student" />;
    }
    if (activeTab === 'milestones') {
      return <MilestoneCenter role="student" />;
    }
    return <PortalCourses />;
  };

  return (
    <PortalWorkspaceShell
      eyebrow="Student Portal"
      title="My Learning"
      description="Follow your enrolled learning tracks, complete timed assessments and coursework assignments, and track syllabus milestones in one place."
      tabs={tabs}
      activeTabId={activeTab}
    >
      <Suspense fallback={<TabLoadingFallback />}>{renderContent()}</Suspense>
    </PortalWorkspaceShell>
  );
};

export default StudentLearningWorkspace;
