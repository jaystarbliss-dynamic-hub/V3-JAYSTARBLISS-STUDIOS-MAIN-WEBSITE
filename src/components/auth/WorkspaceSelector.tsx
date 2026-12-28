import React from "react";
import {
  ArrowRight,
  GraduationCap,
  LogOut,
  School,
  ShieldCheck,
  UserCheck,
  Users,
} from "lucide-react";
import { JaystarblissIcon } from "../common/JaystarblissLogo";
import { useTheme } from "../../contexts/ThemeContext";
import loginStudioIllustration from "../../assets/images/register_studio_illustration_1798317169032.jpg";
import type { AuthorizedWorkspace, WorkspaceType } from "../../../api/_lib/unified-auth-core";

interface WorkspaceSelectorProps {
  displayName: string;
  email?: string;
  workspaces: AuthorizedWorkspace[];
  preferredWorkspaceType?: WorkspaceType | null;
  onSelectWorkspace: (workspace: AuthorizedWorkspace) => void;
  onSignOut: () => void;
  busy?: boolean;
}

function getWorkspaceIcon(type: WorkspaceType) {
  switch (type) {
    case "admin":
      return ShieldCheck;
    case "school":
      return School;
    case "staff":
      return UserCheck;
    case "parent":
      return Users;
    case "student":
    default:
      return GraduationCap;
  }
}

export const WorkspaceSelector: React.FC<WorkspaceSelectorProps> = ({
  displayName,
  email,
  workspaces,
  preferredWorkspaceType,
  onSelectWorkspace,
  onSignOut,
  busy = false,
}) => {
  const { theme } = useTheme();
  const isDark = theme === "dark";

  return (
    <div
      className={`min-h-screen lg:h-screen lg:overflow-hidden w-full flex flex-col lg:flex-row bg-white dark:bg-[#090D16] text-slate-900 dark:text-slate-100 transition-colors duration-200 relative overflow-x-clip ${
        isDark ? "dark" : ""
      }`}
    >
      {/* LEFT PANEL: Clean Multi-Role Workspace Picker */}
      <div className="relative z-10 w-full lg:w-[53%] xl:w-[51%] min-h-screen lg:min-h-0 lg:h-full lg:overflow-y-auto custom-scrollbar flex flex-col justify-between bg-white dark:bg-[#090D16]">
        <header className="relative z-10 w-full px-6 sm:px-10 py-6 flex items-center justify-between">
          <div className="inline-flex items-center gap-3 select-none">
            <JaystarblissIcon className="w-9 h-9 shrink-0" />
            <span className="text-[15px] font-bold tracking-tight text-[#14284B] dark:text-white">
              Jaystarbliss Studios
            </span>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={onSignOut}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-slate-200 dark:border-slate-700/80 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-[#B91C1C] dark:hover:text-white transition-colors cursor-pointer"
          >
            <LogOut size={13} />
            <span>Sign out</span>
          </button>
        </header>

        <main className="relative z-10 flex-1 flex flex-col justify-center px-6 sm:px-10 py-6 sm:py-10">
          <div className="w-full max-w-[440px] mx-auto">
            <div className="mb-7">
              <h1 className="text-3xl sm:text-[36px] font-extrabold tracking-tight text-[#14284B] dark:text-white leading-[1.12]">
                Choose your{" "}
                <span className="text-[#DC2626] dark:text-[#F87171]">workspace</span>
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-2 leading-relaxed">
                Signed in as{" "}
                <strong className="font-semibold text-slate-900 dark:text-white">{displayName}</strong>
                {email ? ` (${email})` : ""}
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200/90 dark:border-white/12 bg-slate-50/70 dark:bg-white/[0.03] backdrop-blur-md overflow-hidden divide-y divide-slate-200/80 dark:divide-white/10">
              {workspaces.map((ws) => {
                const Icon = getWorkspaceIcon(ws.type);
                const isPreferred = preferredWorkspaceType === ws.type;
                return (
                  <button
                    key={ws.id}
                    type="button"
                    disabled={busy}
                    onClick={() => onSelectWorkspace(ws)}
                    className="w-full text-left px-4 py-4 hover:bg-white dark:hover:bg-white/[0.06] transition-colors flex items-center justify-between gap-3 cursor-pointer disabled:opacity-50 group"
                  >
                    <div className="flex items-start gap-3.5 min-w-0">
                      <div className="w-10 h-10 rounded-xl bg-[#14284B]/8 dark:bg-white/10 border border-slate-200/80 dark:border-white/10 flex items-center justify-center shrink-0 group-hover:bg-[#B91C1C] group-hover:border-[#B91C1C] transition-colors">
                        <Icon
                          size={18}
                          className="text-[#14284B] dark:text-white group-hover:text-white transition-colors"
                        />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-bold text-slate-900 dark:text-white">
                            {ws.label}
                          </span>
                          {isPreferred && (
                            <span className="text-[11px] font-semibold text-[#B91C1C] dark:text-red-400">
                              &middot; Last used
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                          {ws.description}
                        </p>
                      </div>
                    </div>
                    <ArrowRight
                      size={16}
                      className="text-slate-400 group-hover:text-[#B91C1C] dark:group-hover:text-white group-hover:translate-x-0.5 transition-all shrink-0"
                    />
                  </button>
                );
              })}
            </div>
          </div>
        </main>

        <div className="h-8" />
      </div>

      {/* RIGHT PANEL: Full-Height Persistent Community Visual Panel */}
      <aside className="hidden lg:flex lg:w-[47%] xl:w-[49%] lg:h-full shrink-0 relative overflow-hidden bg-[#0B1120]">
        <svg
          aria-hidden="true"
          viewBox="0 0 110 900"
          preserveAspectRatio="none"
          className="pointer-events-none select-none absolute left-0 top-0 h-full w-20 xl:w-24 z-20 text-white dark:text-[#090D16]"
        >
          <path
            d="M0 0H86C42 135 16 268 44 438C70 595 28 742 54 900H0V0Z"
            fill="currentColor"
          />
          <path
            d="M86 0C42 135 16 268 44 438C70 595 28 742 54 900H72C46 744 88 598 62 438C34 268 62 136 104 0H86Z"
            fill="#DC2626"
            fillOpacity="0.18"
          />
        </svg>

        <img
          src={loginStudioIllustration}
          alt="Young learner building digital literacy foundations at Jaystarbliss Studios"
          className="absolute inset-0 w-full h-full object-cover object-center"
        />

        <div className="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-[#0B1120]/45 to-transparent pointer-events-none z-10" />

        <svg
          aria-hidden="true"
          viewBox="0 0 280 90"
          fill="none"
          className="pointer-events-none select-none absolute bottom-0 right-0 w-60 h-auto z-20"
        >
          <path d="M42 90C96 58 168 32 280 12V90H42Z" fill="#DC2626" />
          <path d="M112 90C160 66 214 48 280 34V90H112Z" fill="#991B1B" />
        </svg>
      </aside>
    </div>
  );
};

export default WorkspaceSelector;
