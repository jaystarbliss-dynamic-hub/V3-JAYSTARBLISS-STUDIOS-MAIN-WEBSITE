import React from 'react';
import { Link } from 'react-router-dom';
import { Briefcase, FileSignature, ArrowRight } from 'lucide-react';
import PortalSettings from './PortalSettings';

export const SchoolProfileWorkspace: React.FC = () => {
  return (
    <div className="space-y-6">
      <PortalSettings
        mode="profile-only"
        initialTab="profile"
        profileTitle="School Profile"
        profileSubtitle="Manage your institution contact details, school logo, authorised email, and account sign-in methods."
        settingsLinkPath="/portal/school/settings"
      />

      <div className="max-w-5xl mx-auto grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Link
          to="/portal/school/partnership"
          className="group rounded-2xl border border-slate-200/80 dark:border-zinc-800 bg-white dark:bg-[#111114] p-5 flex items-center justify-between gap-4 hover:border-slate-300 dark:hover:border-zinc-700 transition-colors"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-zinc-900 flex items-center justify-center shrink-0">
              <Briefcase size={18} className="text-[#14284B] dark:text-zinc-200" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-[#14284B] dark:text-white truncate">
                Programme & Partnership Summary
              </p>
              <p className="text-xs text-slate-500 dark:text-zinc-400 truncate">
                Review active curriculum tracks and institutional terms
              </p>
            </div>
          </div>
          <ArrowRight size={16} className="text-slate-400 group-hover:text-[#B91C1C] shrink-0 transition-colors" />
        </Link>

        <Link
          to="/portal/school/agreements"
          className="group rounded-2xl border border-slate-200/80 dark:border-zinc-800 bg-white dark:bg-[#111114] p-5 flex items-center justify-between gap-4 hover:border-slate-300 dark:hover:border-zinc-700 transition-colors"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-zinc-900 flex items-center justify-center shrink-0">
              <FileSignature size={18} className="text-[#B91C1C] dark:text-red-400" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-[#14284B] dark:text-white truncate">
                School Agreements
              </p>
              <p className="text-xs text-slate-500 dark:text-zinc-400 truncate">
                View executed institutional agreements and documents
              </p>
            </div>
          </div>
          <ArrowRight size={16} className="text-slate-400 group-hover:text-[#B91C1C] shrink-0 transition-colors" />
        </Link>
      </div>
    </div>
  );
};

export default SchoolProfileWorkspace;
