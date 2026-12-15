import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Building2,
  Check,
  ChevronRight,
  GraduationCap,
  LogIn,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { JaystarblissIcon } from '../common/JaystarblissLogo';
import {
  buildAccountSelectionPathwayUrls,
  preparePathwayRedirect,
  type SchoolOnboardingFocus,
  type SignInAccountRole,
} from '../../lib/pendingProgrammeSelection';
import enrolmentStudioBanner from '../../assets/images/enrolment_studio_banner_1797358110102.jpg';

export interface SwitchableProgrammeOption {
  id: string;
  slug: string;
  title: string;
  category?: string;
  imageUrl?: string;
}

export interface ProgrammeAccountSelectionModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedProgramme: SwitchableProgrammeOption;
  availableProgrammes?: SwitchableProgrammeOption[];
  onChangeProgramme?: (programme: SwitchableProgrammeOption) => void;
}

type ActiveStep = 'main' | 'signin' | 'individual' | 'school';
type SchoolTab = 'new' | 'existing';

export const ProgrammeAccountSelectionModal: React.FC<ProgrammeAccountSelectionModalProps> = ({
  isOpen,
  onClose,
  selectedProgramme,
  availableProgrammes = [],
  onChangeProgramme,
}) => {
  const navigate = useNavigate();
  const [currentProgramme, setCurrentProgramme] =
    useState<SwitchableProgrammeOption>(selectedProgramme);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [step, setStep] = useState<ActiveStep>('main');
  const [signInRole, setSignInRole] = useState<SignInAccountRole>('student');
  const [schoolTab, setSchoolTab] = useState<SchoolTab>('new');
  const [schoolFocus, setSchoolFocus] = useState<SchoolOnboardingFocus>('both');
  const [bannerImgError, setBannerImgError] = useState(false);
  const switcherRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setCurrentProgramme(selectedProgramme);
    setBannerImgError(false);
  }, [selectedProgramme]);

  useEffect(() => {
    if (!isOpen) return;
    setStep('main');
    setSwitcherOpen(false);
    setSchoolTab('new');
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (switcherOpen) {
          setSwitcherOpen(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose, switcherOpen]);

  useEffect(() => {
    if (!switcherOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (switcherRef.current && !switcherRef.current.contains(e.target as Node)) {
        setSwitcherOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [switcherOpen]);

  const programmeChoices = useMemo(() => {
    const map = new Map<string, SwitchableProgrammeOption>();
    map.set(currentProgramme.id, currentProgramme);
    availableProgrammes.forEach((p) => {
      if (p?.id && p?.title && !map.has(p.id)) {
        map.set(p.id, p);
      }
    });
    return Array.from(map.values()).sort((a, b) => a.title.localeCompare(b.title));
  }, [availableProgrammes, currentProgramme]);

  const urls = useMemo(
    () =>
      buildAccountSelectionPathwayUrls(
        {
          programId: currentProgramme.id,
          programSlug: currentProgramme.slug || currentProgramme.id,
        },
        {
          schoolOnboardingFocus: schoolFocus,
          signInRole,
        }
      ),
    [currentProgramme, schoolFocus, signInRole]
  );

  if (!isOpen) return null;

  const headerImage =
    !bannerImgError && currentProgramme.imageUrl
      ? currentProgramme.imageUrl
      : enrolmentStudioBanner;

  const go = (targetUrl: string, returnTo?: string, focus?: SchoolOnboardingFocus) => {
    preparePathwayRedirect(
      {
        programId: currentProgramme.id,
        programSlug: currentProgramme.slug || currentProgramme.id,
        title: currentProgramme.title,
        category: currentProgramme.category,
        onboardingFocus: focus,
      },
      returnTo
    );
    onClose();
    navigate(targetUrl);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/55 backdrop-blur-[4px] p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="programme-enrolment-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full sm:max-w-[440px] rounded-t-2xl sm:rounded-2xl bg-white dark:bg-[#111114] border border-slate-200/90 dark:border-zinc-800 shadow-[0_24px_48px_-12px_rgba(15,23,42,0.28)] overflow-visible">
        {/* Compact Atmospheric Studio Header Banner */}
        <div className="relative h-28 sm:h-32 rounded-t-2xl overflow-hidden bg-[#0C2340]">
          <img
            src={headerImage}
            alt=""
            aria-hidden="true"
            onError={() => setBannerImgError(true)}
            className="w-full h-full object-cover object-center scale-[1.02]"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#0C2340]/95 via-[#0C2340]/60 to-[#0C2340]/35" />

          {/* Top Bar inside Banner: Brand Mark + Close */}
          <div className="absolute inset-x-0 top-0 px-5 pt-4 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <JaystarblissIcon size={30} className="rounded-lg border-white/20" />
              <span className="font-bold text-sm tracking-tight text-white">
                Jaystarbliss
              </span>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close enrolment selection"
              className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 backdrop-blur-xs text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <X size={15} />
            </button>
          </div>

          {/* Bottom Bar inside Banner: Compact Programme Context */}
          <div className="absolute inset-x-0 bottom-0 px-5 pb-3.5 flex items-end justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <BookOpen size={14} className="text-red-400 shrink-0" />
              <span className="text-xs font-semibold text-white truncate">
                {currentProgramme.title}
              </span>
            </div>

            {programmeChoices.length > 1 && (
              <button
                type="button"
                onClick={() => setSwitcherOpen((v) => !v)}
                className="text-xs font-semibold text-white/90 hover:text-white underline underline-offset-2 shrink-0 cursor-pointer"
              >
                Change
              </button>
            )}
          </div>
        </div>

        {/* Floating Inline Programme Switcher Dropdown */}
        {switcherOpen && programmeChoices.length > 1 && (
          <div ref={switcherRef} className="relative z-30 px-5">
            <div className="absolute right-5 top-1.5 w-64 bg-white dark:bg-[#18181B] border border-slate-200 dark:border-zinc-700 rounded-xl shadow-xl p-1.5 max-h-56 overflow-y-auto">
              {programmeChoices.map((option) => {
                const active = option.id === currentProgramme.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => {
                      setCurrentProgramme(option);
                      setBannerImgError(false);
                      setSwitcherOpen(false);
                      onChangeProgramme?.(option);
                    }}
                    className={`w-full text-left px-3 py-2 rounded-lg text-xs font-medium flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      active
                        ? 'bg-slate-100 dark:bg-zinc-800 text-[#0C2340] dark:text-white font-semibold'
                        : 'text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-800/70'
                    }`}
                  >
                    <span className="truncate">{option.title}</span>
                    {active && <Check size={14} className="text-[#B91C1C] shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Modal Body — Minimalist Progressive Disclosure */}
        <div className="p-5 sm:p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:pb-6">
          {/* STEP 1: MAIN PATHWAY SELECTION */}
          {step === 'main' && (
            <div>
              <h2
                id="programme-enrolment-modal-title"
                className="text-lg sm:text-xl font-bold text-[#0F172A] dark:text-white tracking-tight mb-4"
              >
                Have you registered before?
              </h2>

              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={() => setStep('signin')}
                  className="w-full rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 hover:border-slate-300 dark:hover:border-zinc-700 hover:bg-slate-50/80 dark:hover:bg-zinc-800/80 px-4 py-3.5 flex items-center gap-3.5 text-left group transition-colors cursor-pointer"
                >
                  <div className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-zinc-800 text-[#0C2340] dark:text-white flex items-center justify-center shrink-0">
                    <LogIn size={16} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-semibold text-[#0F172A] dark:text-white">
                      Yes, I have an account
                    </div>
                    <div className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                      Sign in to continue
                    </div>
                  </div>
                  <ChevronRight
                    size={16}
                    className="text-slate-400 group-hover:text-[#0F172A] dark:group-hover:text-white group-hover:translate-x-0.5 transition-all shrink-0"
                  />
                </button>

                <button
                  type="button"
                  onClick={() => setStep('individual')}
                  className="w-full rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 hover:border-slate-300 dark:hover:border-zinc-700 hover:bg-slate-50/80 dark:hover:bg-zinc-800/80 px-4 py-3.5 flex items-center gap-3.5 text-left group transition-colors cursor-pointer"
                >
                  <div className="w-9 h-9 rounded-lg bg-red-50 dark:bg-red-950/50 text-[#B91C1C] dark:text-red-400 flex items-center justify-center shrink-0">
                    <UserPlus size={16} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-semibold text-[#0F172A] dark:text-white">
                      No, I&apos;m new here
                    </div>
                    <div className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                      Create an individual account
                    </div>
                  </div>
                  <ChevronRight
                    size={16}
                    className="text-slate-400 group-hover:text-[#0F172A] dark:group-hover:text-white group-hover:translate-x-0.5 transition-all shrink-0"
                  />
                </button>

                <button
                  type="button"
                  onClick={() => setStep('school')}
                  className="w-full rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 hover:border-slate-300 dark:hover:border-zinc-700 hover:bg-slate-50/80 dark:hover:bg-zinc-800/80 px-4 py-3.5 flex items-center gap-3.5 text-left group transition-colors cursor-pointer"
                >
                  <div className="w-9 h-9 rounded-lg bg-[#0C2340] text-white flex items-center justify-center shrink-0">
                    <Building2 size={16} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-semibold text-[#0F172A] dark:text-white">
                      Registering for a school
                    </div>
                    <div className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                      Enrol learners or staff
                    </div>
                  </div>
                  <ChevronRight
                    size={16}
                    className="text-slate-400 group-hover:text-[#0F172A] dark:group-hover:text-white group-hover:translate-x-0.5 transition-all shrink-0"
                  />
                </button>
              </div>
            </div>
          )}

          {/* STEP 2A: EXISTING ACCOUNT SIGN-IN */}
          {step === 'signin' && (
            <div>
              <button
                type="button"
                onClick={() => setStep('main')}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-[#0F172A] dark:text-zinc-400 dark:hover:text-white transition-colors mb-3 cursor-pointer"
              >
                <ArrowLeft size={14} />
                <span>Back</span>
              </button>

              <h2
                id="programme-enrolment-modal-title"
                className="text-lg sm:text-xl font-bold text-[#0F172A] dark:text-white tracking-tight mb-4"
              >
                Sign in to continue
              </h2>

              <div className="mb-5">
                <p className="text-xs font-medium text-slate-500 dark:text-zinc-400 mb-2">
                  Select your account role
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      ['student', 'Student'],
                      ['parent', 'Parent'],
                      ['staff', 'Staff'],
                    ] as Array<[SignInAccountRole, string]>
                  ).map(([roleKey, label]) => {
                    const active = signInRole === roleKey;
                    return (
                      <button
                        key={roleKey}
                        type="button"
                        onClick={() => setSignInRole(roleKey)}
                        className={`py-2 px-3 rounded-xl text-xs border transition-colors cursor-pointer ${
                          active
                            ? 'font-semibold border-[#B91C1C] bg-red-50 dark:bg-red-950/40 text-[#B91C1C] dark:text-red-300'
                            : 'font-medium border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-600 dark:text-zinc-300 hover:border-slate-300 dark:hover:border-zinc-600'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <button
                type="button"
                onClick={() => go(urls.existingAccountLogin, urls.signInReturnTo)}
                className="w-full py-3 px-4 rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors shadow-xs cursor-pointer"
              >
                <span>Continue to Sign In</span>
                <ArrowRight size={15} />
              </button>
            </div>
          )}

          {/* STEP 2B: NEW INDIVIDUAL ACCOUNT */}
          {step === 'individual' && (
            <div>
              <button
                type="button"
                onClick={() => setStep('main')}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-[#0F172A] dark:text-zinc-400 dark:hover:text-white transition-colors mb-3 cursor-pointer"
              >
                <ArrowLeft size={14} />
                <span>Back</span>
              </button>

              <h2
                id="programme-enrolment-modal-title"
                className="text-lg sm:text-xl font-bold text-[#0F172A] dark:text-white tracking-tight mb-4"
              >
                Who is this account for?
              </h2>

              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={() => go(urls.newIndividualStudent, urls.studentReturnTo)}
                  className="w-full rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 hover:border-slate-300 dark:hover:border-zinc-700 hover:bg-slate-50/80 dark:hover:bg-zinc-800/80 px-4 py-3.5 flex items-center gap-3.5 text-left group transition-colors cursor-pointer"
                >
                  <div className="w-9 h-9 rounded-lg bg-red-50 dark:bg-red-950/50 text-[#B91C1C] dark:text-red-400 flex items-center justify-center shrink-0">
                    <GraduationCap size={16} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-semibold text-[#0F172A] dark:text-white">
                      Student / Learner
                    </div>
                    <div className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                      Enrol yourself in this programme
                    </div>
                  </div>
                  <ArrowRight
                    size={15}
                    className="text-slate-400 group-hover:text-[#0F172A] dark:group-hover:text-white group-hover:translate-x-0.5 transition-all shrink-0"
                  />
                </button>

                <button
                  type="button"
                  onClick={() => go(urls.newParentAccount, urls.parentReturnTo)}
                  className="w-full rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 hover:border-slate-300 dark:hover:border-zinc-700 hover:bg-slate-50/80 dark:hover:bg-zinc-800/80 px-4 py-3.5 flex items-center gap-3.5 text-left group transition-colors cursor-pointer"
                >
                  <div className="w-9 h-9 rounded-lg bg-[#0C2340] text-white flex items-center justify-center shrink-0">
                    <Users size={16} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-semibold text-[#0F172A] dark:text-white">
                      Parent / Guardian
                    </div>
                    <div className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                      Enrol and manage your child
                    </div>
                  </div>
                  <ArrowRight
                    size={15}
                    className="text-slate-400 group-hover:text-[#0F172A] dark:group-hover:text-white group-hover:translate-x-0.5 transition-all shrink-0"
                  />
                </button>
              </div>
            </div>
          )}

          {/* STEP 2C: SCHOOL REGISTRATION (2-TAB SEGMENTED — CONNECTED TO REAL SCHOOL INFRASTRUCTURE) */}
          {step === 'school' && (
            <div>
              <button
                type="button"
                onClick={() => setStep('main')}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-[#0F172A] dark:text-zinc-400 dark:hover:text-white transition-colors mb-3 cursor-pointer"
              >
                <ArrowLeft size={14} />
                <span>Back</span>
              </button>

              <h2
                id="programme-enrolment-modal-title"
                className="text-lg sm:text-xl font-bold text-[#0F172A] dark:text-white tracking-tight mb-4"
              >
                School registration
              </h2>

              {/* Clean 2-Tab Segmented Switch */}
              <div
                className="grid grid-cols-2 p-1 rounded-xl bg-slate-100 dark:bg-zinc-900 mb-5"
                role="tablist"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={schoolTab === 'new'}
                  onClick={() => setSchoolTab('new')}
                  className={`py-2 rounded-lg text-xs transition-all cursor-pointer ${
                    schoolTab === 'new'
                      ? 'font-semibold bg-white dark:bg-zinc-800 text-[#0F172A] dark:text-white shadow-xs'
                      : 'font-medium text-slate-500 dark:text-zinc-400 hover:text-[#0F172A] dark:hover:text-white'
                  }`}
                >
                  New School
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={schoolTab === 'existing'}
                  onClick={() => setSchoolTab('existing')}
                  className={`py-2 rounded-lg text-xs transition-all cursor-pointer ${
                    schoolTab === 'existing'
                      ? 'font-semibold bg-white dark:bg-zinc-800 text-[#0F172A] dark:text-white shadow-xs'
                      : 'font-medium text-slate-500 dark:text-zinc-400 hover:text-[#0F172A] dark:hover:text-white'
                  }`}
                >
                  Existing School
                </button>
              </div>

              {schoolTab === 'new' ? (
                <div>
                  <p className="text-xs font-medium text-slate-500 dark:text-zinc-400 mb-2">
                    Who are you enrolling?
                  </p>
                  <div className="grid grid-cols-3 gap-2 mb-5">
                    {(
                      [
                        ['learners', 'Learners'],
                        ['staff', 'Staff'],
                        ['both', 'Both'],
                      ] as Array<[SchoolOnboardingFocus, string]>
                    ).map(([key, label]) => {
                      const active = schoolFocus === key;
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setSchoolFocus(key)}
                          className={`py-2 rounded-xl text-xs border transition-colors cursor-pointer ${
                            active
                              ? 'font-semibold border-[#B91C1C] bg-[#B91C1C] text-white'
                              : 'font-medium border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-600 dark:text-zinc-300 hover:border-slate-300 dark:hover:border-zinc-600'
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    onClick={() => go(urls.newSchoolRegistration, undefined, schoolFocus)}
                    className="w-full py-3 px-4 rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors shadow-xs cursor-pointer"
                  >
                    <span>Continue to School Setup</span>
                    <ArrowRight size={15} />
                  </button>

                  <div className="mt-3.5 text-center">
                    <button
                      type="button"
                      onClick={() => go(urls.newSchoolStaffTutor, undefined, 'staff')}
                      className="text-xs text-slate-500 dark:text-zinc-400 hover:text-[#0F172A] dark:hover:text-white transition-colors cursor-pointer"
                    >
                      Individual tutor?{' '}
                      <span className="font-semibold text-[#B91C1C] dark:text-red-400 hover:underline">
                        Register as staff
                      </span>
                    </button>
                  </div>
                </div>
              ) : (
                <div>
                  <p className="text-xs text-slate-500 dark:text-zinc-400 leading-relaxed mb-5">
                    Sign in to your partner school portal to add learners.
                  </p>

                  <button
                    type="button"
                    onClick={() => go(urls.existingSchoolLogin, '/portal/school/students', schoolFocus)}
                    className="w-full py-3 px-4 rounded-xl bg-[#0C2340] hover:bg-slate-800 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors shadow-xs cursor-pointer"
                  >
                    <span>Sign In to School Portal</span>
                    <ArrowRight size={15} />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
