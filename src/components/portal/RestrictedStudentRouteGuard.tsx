import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import BrandLoader from '../ui/BrandLoader';
import { useIndividualStudentOnboarding } from '../../hooks/useIndividualStudentOnboarding';
import { isRouteAllowedForRestrictedIndividualStudent } from '../../lib/individualOnboarding';

interface Props {
  children: React.ReactNode;
}

/**
 * Authoritative Firestore-backed route guard for self-registered individual students
 * whose `portalAccessStatus` is `"restricted"`. Blocks direct URL navigation to
 * courses, resources, assessments, schedules, live classrooms, achievements,
 * Coding Lab, support, or settings until full portal activation.
 */
export const RestrictedStudentRouteGuard: React.FC<Props> = ({ children }) => {
  const location = useLocation();
  const { loading, state } = useIndividualStudentOnboarding(true);

  if (loading) {
    return <BrandLoader />;
  }

  if (
    state.isRestricted &&
    !isRouteAllowedForRestrictedIndividualStudent(location.pathname)
  ) {
    return <Navigate to="/portal/student" replace />;
  }

  return <>{children}</>;
};

export default RestrictedStudentRouteGuard;
