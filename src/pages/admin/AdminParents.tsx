import React from 'react';
import AdminBilling from './AdminBilling';
import { AdminWorkspaceNav } from '../../components/admin/ui/AdminWorkspacePrimitives';

const AdminParents: React.FC = () => {
  return (
    <div className="space-y-4">
      <AdminWorkspaceNav
        ariaLabel="Student management workspaces"
        items={[
          { id: 'students', label: 'Student Directory & 360', href: '/admin/students' },
          { id: 'parents', label: 'Parents & Families', href: '/admin/parents', active: true },
        ]}
      />
      <AdminBilling initialView="parents" />
    </div>
  );
};

export default AdminParents;
