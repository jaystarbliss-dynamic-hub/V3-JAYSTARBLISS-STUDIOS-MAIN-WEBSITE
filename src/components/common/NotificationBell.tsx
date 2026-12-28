import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Bell,
  CheckCheck,
  ShieldAlert,
  BookOpen,
  CreditCard,
  Radio,
  ChevronRight,
} from 'lucide-react';
import { useNotifications } from '../../contexts/NotificationContext';
import type { AppNotification } from '../../types/notifications';
import { Timestamp } from 'firebase/firestore';

interface NotificationBellProps {
  className?: string;
  role?: string;
  userId?: string;
  studentId?: string;
  schoolId?: string;
}

interface PopoverCoords {
  top: number;
  left: number;
  width: number;
  maxListHeight: number;
}

export const NotificationBell: React.FC<NotificationBellProps> = ({
  className = '',
}) => {
  const {
    notifications,
    unreadCount,
    openDrawer,
    markAllAsRead,
    isNotificationRead,
  } = useNotifications();

  const [isOpen, setIsOpen] = useState(false);
  const [coords, setCoords] = useState<PopoverCoords>({
    top: 64,
    left: 12,
    width: 384,
    maxListHeight: 340,
  });

  const dropdownRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const updatePopoverPosition = useCallback(() => {
    const triggerEl = buttonRef.current;
    if (!triggerEl) return;

    const triggerRect = triggerEl.getBoundingClientRect();
    const headerRect = triggerEl.closest('header')?.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const edgeMargin = 12;

    // Position strictly beneath the main portal navigation bar so it never obscures it
    const anchorBottom = headerRect
      ? Math.max(headerRect.bottom, triggerRect.bottom)
      : triggerRect.bottom;
    const top = Math.round(anchorBottom + 6);

    const isMobile = vw < 640;
    const width = isMobile
      ? Math.max(240, vw - edgeMargin * 2)
      : Math.min(384, vw - edgeMargin * 2);
    const left = isMobile
      ? edgeMargin
      : Math.round(
          Math.max(edgeMargin, Math.min(vw - width - edgeMargin, triggerRect.right - width))
        );

    // Reserve space for popover header (~49px) and footer (~42px) + bottom margin
    const availableHeight = Math.max(200, vh - top - 16);
    const maxListHeight = Math.min(340, Math.max(120, availableHeight - 94));

    setCoords((prev) =>
      prev.top === top &&
      prev.left === left &&
      prev.width === width &&
      prev.maxListHeight === maxListHeight
        ? prev
        : { top, left, width, maxListHeight }
    );
  }, []);

  useLayoutEffect(() => {
    if (!isOpen) return;
    updatePopoverPosition();
  }, [isOpen, updatePopoverPosition]);

  // Close dropdown on outside click or Escape key, and keep aligned on resize/scroll
  useEffect(() => {
    if (!isOpen) return;

    const handleOutsideClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        dropdownRef.current?.contains(target) ||
        popoverRef.current?.contains(target)
      ) {
        return;
      }
      setIsOpen(false);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    const handleReposition = (e?: Event) => {
      // Ignore scrolling inside the popover list itself so taps/clicks never get disrupted
      if (e?.target && popoverRef.current?.contains(e.target as Node)) {
        return;
      }
      updatePopoverPosition();
    };

    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
  }, [isOpen, updatePopoverPosition]);

  const formatRelativeTime = (ts: any) => {
    if (!ts) return 'Just now';
    let millis = 0;
    if (ts instanceof Timestamp) millis = ts.toMillis();
    else if (typeof ts === 'number') millis = ts;
    else if (ts instanceof Date) millis = ts.getTime();
    else if (typeof ts === 'object' && typeof (ts.seconds ?? ts._seconds) === 'number') {
      millis = Number(ts.seconds ?? ts._seconds) * 1000;
    } else {
      const parsed = new Date(ts).getTime();
      millis = isNaN(parsed) ? Date.now() : parsed;
    }

    const diffSec = Math.max(0, Math.floor((Date.now() - millis) / 1000));
    if (diffSec < 60) return 'Just now';
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
    if (diffSec < 604800) return `${Math.floor(diffSec / 86400)}d ago`;
    return new Date(millis).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  };

  const getNotificationIcon = (type?: string, priority?: string) => {
    if (priority === 'urgent')
      return <ShieldAlert className="text-[#B91C1C] dark:text-red-400" size={15} />;
    switch (type) {
      case 'academic':
      case 'exam':
      case 'resource':
        return <BookOpen className="text-[#1E293B] dark:text-slate-200" size={15} />;
      case 'billing':
        return <CreditCard className="text-[#1E293B] dark:text-slate-200" size={15} />;
      case 'announcement':
      case 'broadcast':
        return <Radio className="text-[#B91C1C] dark:text-red-400" size={15} />;
      default:
        return <Bell className="text-[#B91C1C] dark:text-red-400" size={15} />;
    }
  };

  const handleOpenItem = (item: AppNotification, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setIsOpen(false);
    openDrawer(item);
  };

  const handleOpenFullInbox = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    setIsOpen(false);
    openDrawer();
  };

  const popoverNode =
    isOpen && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={popoverRef}
            id="notification-popover-dropdown"
            style={{
              top: coords.top,
              left: coords.left,
              width: coords.width,
            }}
            className="fixed z-[9980] rounded-2xl bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 shadow-2xl overflow-hidden"
          >
            {/* Header */}
            <div className="px-4 py-3 border-b border-slate-100 dark:border-zinc-800 flex items-center justify-between gap-2 bg-white dark:bg-[#111114]">
              <div className="flex items-center gap-2 min-w-0">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white tracking-tight truncate">
                  Notifications
                </h3>
                {unreadCount > 0 && (
                  <span className="shrink-0 whitespace-nowrap px-1.5 py-0.5 rounded-md bg-red-50 dark:bg-red-950/40 text-[#B91C1C] dark:text-red-400 text-[10px] font-bold tabular-nums">
                    {unreadCount} new
                  </span>
                )}
              </div>

              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={markAllAsRead}
                  className="no-mobile-scale shrink-0 whitespace-nowrap text-[11px] font-semibold text-slate-500 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-white flex items-center gap-1 transition-colors px-2 py-1 rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
                  title="Mark all notifications as read"
                >
                  <CheckCheck size={13} className="shrink-0" />
                  <span>Mark all read</span>
                </button>
              )}
            </div>

            {/* Quick List */}
            <div
              style={{ maxHeight: coords.maxListHeight }}
              className="overflow-y-auto divide-y divide-slate-100 dark:divide-zinc-800/70 bg-white dark:bg-[#111114] custom-scrollbar"
            >
              {notifications.length === 0 ? (
                <div className="py-10 px-6 text-center space-y-2">
                  <div className="w-9 h-9 rounded-full bg-slate-100 dark:bg-[#18181B] text-slate-400 dark:text-zinc-500 mx-auto flex items-center justify-center">
                    <Bell size={16} />
                  </div>
                  <p className="text-xs font-medium text-slate-500 dark:text-zinc-400">
                    You&apos;re all caught up
                  </p>
                </div>
              ) : (
                notifications.slice(0, 6).map((item) => {
                  const isRead = isNotificationRead(item);
                  return (
                    <button
                      type="button"
                      key={item.id}
                      onClick={(e) => handleOpenItem(item, e)}
                      className={`no-mobile-scale w-full text-left px-4 py-3 flex items-start gap-3 transition-colors cursor-pointer group ${
                        !isRead
                          ? 'bg-slate-50/70 dark:bg-[#18181B]/70 hover:bg-slate-100/80 dark:hover:bg-zinc-900'
                          : 'hover:bg-slate-50 dark:hover:bg-zinc-900/50'
                      }`}
                    >
                      {/* Unread Indicator / Icon */}
                      <div className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-[#09090B] flex items-center justify-center shrink-0 mt-0.5 border border-slate-200/60 dark:border-zinc-800">
                        {getNotificationIcon(item.type, item.priority)}
                      </div>

                      {/* Content */}
                      <div className="flex-1 min-w-0 space-y-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <h4
                            className={`text-xs font-semibold truncate ${
                              !isRead
                                ? 'text-slate-900 dark:text-white'
                                : 'text-slate-600 dark:text-zinc-300'
                            }`}
                          >
                            {item.title}
                          </h4>
                          <span className="text-[10px] text-slate-400 dark:text-zinc-500 shrink-0 tabular-nums">
                            {formatRelativeTime(item.timestamp)}
                          </span>
                        </div>

                        <p className="text-[11px] text-slate-500 dark:text-zinc-400 line-clamp-2 leading-relaxed">
                          {item.message}
                        </p>
                      </div>

                      {!isRead && (
                        <span className="w-2 h-2 rounded-full bg-[#B91C1C] shrink-0 mt-2" />
                      )}
                    </button>
                  );
                })
              )}
            </div>

            {/* Footer - Open Full Inbox */}
            <div className="px-4 py-2.5 border-t border-slate-100 dark:border-zinc-800 bg-slate-50/60 dark:bg-[#18181B]/60 flex items-center justify-between text-xs">
              <span className="text-slate-400 dark:text-zinc-500 text-[11px] tabular-nums">
                {notifications.length} total
              </span>
              <button
                type="button"
                onClick={(e) => handleOpenFullInbox(e)}
                className="no-mobile-scale shrink-0 whitespace-nowrap text-xs font-semibold text-[#B91C1C] dark:text-red-400 hover:text-red-800 flex items-center gap-1 transition-colors cursor-pointer"
              >
                <span>Open Full Inbox</span>
                <ChevronRight size={13} />
              </button>
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <div className={`relative ${className}`} ref={dropdownRef}>
      {/* Bell Trigger Button */}
      <button
        ref={buttonRef}
        id="header-notification-bell"
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        className="relative p-2.5 rounded-xl text-slate-500 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-zinc-900 transition-colors focus:outline-none focus:ring-2 focus:ring-[#B91C1C]"
        aria-label="View notifications"
        aria-expanded={isOpen}
        title="Notifications & Alerts"
      >
        <Bell size={19} className="transition-transform active:scale-95" />

        {unreadCount > 0 && (
          <span className="absolute top-1.5 right-1.5 flex h-4 min-w-4 px-1 items-center justify-center rounded-full bg-[#B91C1C] text-[10px] font-black text-white shadow-xs animate-in zoom-in-50 tabular-nums">
            {unreadCount > 9 ? '9+' : unreadCount}
            <span className="absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75 animate-ping -z-10" />
          </span>
        )}
      </button>

      {popoverNode}
    </div>
  );
};

export default NotificationBell;
