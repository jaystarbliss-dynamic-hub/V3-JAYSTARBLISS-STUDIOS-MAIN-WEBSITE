import React from 'react';
import PortalSettings from './PortalSettings';

export const TutorProfileWorkspace: React.FC = () => {
  return (
    <PortalSettings
      mode="profile-only"
      initialTab="profile"
      profileTitle="My Profile"
      profileSubtitle="Update your tutor profile, portrait photo, sign-in methods, and the programmes and subjects you teach."
      settingsLinkPath="/portal/staff/settings"
    />
  );
};

export default TutorProfileWorkspace;
