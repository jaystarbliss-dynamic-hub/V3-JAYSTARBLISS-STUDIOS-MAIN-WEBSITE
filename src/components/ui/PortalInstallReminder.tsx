import React, { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { PlusSquare, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../../utils/pwa';
import {
  dismissInstallReminder,
  isIosSafariUserAgent,
  markPortalInstalledPersist,
  readInstallReminderState,
  shouldShowInstallReminder,
  type PortalInstallReminderState,
} from '../../lib/pwaInstallState';
import portalInstallAmbient from '../../assets/images/portal_install_ambient_1797358109590.jpg';

interface PortalInstallReminderProps {
  /** Optional delay before showing the reminder so portal content settles first */
  entranceDelayMs?: number;
}

const PortalInstallReminder: React.FC<PortalInstallReminderProps> = ({
  entranceDelayMs = 2400,
}) => {
  const location = useLocation();
  const { isInstallable, isInstalled, install } = usePWAInstall();

  const [reminderState, setReminderState] = useState<PortalInstallReminderState>(() =>
    readInstallReminderState()
  );
  const [readyToDisplay, setReadyToDisplay] = useState(false);
  const [showIosSteps, setShowIosSteps] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);

  const isIosSafari =
    typeof window !== 'undefined' && isIosSafariUserAgent(window.navigator.userAgent);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(mq.matches);
    const onMq = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener?.('change', onMq);

    const onAppInstalled = () => {
      setReminderState(markPortalInstalledPersist());
    };
    window.addEventListener('appinstalled', onAppInstalled);

    const timer = window.setTimeout(() => {
      setReadyToDisplay(true);
    }, entranceDelayMs);

    return () => {
      mq.removeEventListener?.('change', onMq);
      window.removeEventListener('appinstalled', onAppInstalled);
      window.clearTimeout(timer);
    };
  }, [entranceDelayMs]);

  useEffect(() => {
    if (isInstalled && !reminderState.installed) {
      setReminderState(markPortalInstalledPersist());
    }
  }, [isInstalled, reminderState.installed]);

  const visible =
    readyToDisplay &&
    shouldShowInstallReminder({
      isInstalled,
      canNativePrompt: isInstallable,
      isIosSafari,
      pathname: location.pathname,
      state: reminderState,
    });

  if (!visible) return null;

  const handleInstallAction = async () => {
    if (isInstallable) {
      setInstalling(true);
      try {
        const accepted = await install();
        if (accepted) {
          setReminderState(markPortalInstalledPersist());
        }
      } finally {
        setInstalling(false);
      }
      return;
    }

    if (isIosSafari) {
      setShowIosSteps((prev) => !prev);
    }
  };

  // Close (X) behaves identically to Maybe Later — temporary cooldown, NEVER permanent
  const handleClose = () => {
    setReminderState(dismissInstallReminder('close'));
  };

  const handleMaybeLater = () => {
    setReminderState(dismissInstallReminder('maybe_later'));
  };

  const handleDontShowAgain = () => {
    setReminderState(dismissInstallReminder('dont_show_again'));
  };

  return (
    <aside
      role="region"
      aria-label="Install Jaystarbliss Portal"
      className={`fixed z-[68] inset-x-3 bottom-3 sm:inset-x-auto sm:bottom-5 sm:right-5 sm:w-[340px] sm:max-w-[calc(100vw-2rem)] print:hidden ${
        reducedMotion ? '' : 'transition-all duration-200 ease-out'
      }`}
    >
      <div className="relative overflow-hidden rounded-2xl bg-white dark:bg-[#101929]/90 dark:backdrop-blur-lg border border-slate-200 dark:border-white/15 shadow-[0_16px_36px_-8px_rgba(15,23,42,0.16)] dark:shadow-[0_20px_44px_-8px_rgba(0,0,0,0.58)]">
        {/* Subtle Atmospheric Studio Accent Strip */}
        <div className="relative h-14 overflow-hidden bg-[#0C2340]">
          <img
            src={portalInstallAmbient}
            alt=""
            aria-hidden="true"
            className="w-full h-full object-cover object-center opacity-80"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-[#0C2340]/90 via-[#0C2340]/55 to-[#0C2340]/40" />

          <div className="absolute inset-0 px-4 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-white/15 border border-white/20 backdrop-blur-xs text-white flex items-center justify-center shrink-0">
                <Smartphone size={15} />
              </div>
              <h2 className="text-sm font-bold text-white leading-tight truncate">
                Install Jaystarbliss
              </h2>
            </div>

            <button
              type="button"
              onClick={handleClose}
              aria-label="Close install prompt for now"
              className="w-7 h-7 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center transition-colors shrink-0 cursor-pointer"
            >
              <X size={14} />
            </button>
          </div>
        </div>

        {/* Compact Body */}
        <div className="p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:pb-4">
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-snug">
            Get faster access right from your home screen.
          </p>

          {/* Inline 2-Step iOS Safari Guide */}
          {showIosSteps && isIosSafari && !isInstallable && (
            <div className="mt-3 pt-3 border-t border-slate-100 dark:border-white/10 space-y-2 text-xs">
              <div className="flex items-center gap-2.5">
                <span className="w-5 h-5 rounded-full bg-red-50 dark:bg-red-950/60 text-[#B91C1C] dark:text-red-300 font-bold text-[10px] flex items-center justify-center shrink-0">
                  1
                </span>
                <span className="text-slate-600 dark:text-slate-300 flex items-center gap-1 flex-wrap">
                  Tap <strong className="text-[#0F172A] dark:text-white font-semibold">Share</strong>
                  <Share size={13} className="text-[#B91C1C] dark:text-red-400 inline" />
                  in Safari
                </span>
              </div>
              <div className="flex items-center gap-2.5">
                <span className="w-5 h-5 rounded-full bg-red-50 dark:bg-red-950/60 text-[#B91C1C] dark:text-red-300 font-bold text-[10px] flex items-center justify-center shrink-0">
                  2
                </span>
                <span className="text-slate-600 dark:text-slate-300 flex items-center gap-1 flex-wrap">
                  Select{' '}
                  <PlusSquare size={13} className="text-[#0F172A] dark:text-white inline" />
                  <strong className="text-[#0F172A] dark:text-white font-semibold">
                    Add to Home Screen
                  </strong>
                </span>
              </div>
            </div>
          )}

          {/* Compact Action Row */}
          <div className="mt-3.5 flex items-center gap-2">
            <button
              type="button"
              disabled={installing}
              onClick={() => void handleInstallAction()}
              className="flex-1 min-h-[38px] py-2 px-3.5 rounded-xl bg-[#B91C1C] hover:bg-[#991B1B] disabled:opacity-60 text-white text-xs font-semibold transition-colors shadow-xs cursor-pointer"
            >
              {installing
                ? 'Installing...'
                : isInstallable
                ? 'Install App'
                : showIosSteps
                ? 'Hide Steps'
                : 'Install App'}
            </button>
            <button
              type="button"
              onClick={handleMaybeLater}
              className="min-h-[38px] py-2 px-3 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-[#0F172A] dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/10 transition-colors cursor-pointer"
            >
              Later
            </button>
          </div>

          <div className="mt-2.5 flex justify-end">
            <button
              type="button"
              onClick={handleDontShowAgain}
              className="text-[11px] text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors cursor-pointer"
            >
              Don&apos;t show again
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
};

export default PortalInstallReminder;
