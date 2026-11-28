import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  BookOpen,
  ChevronDown,
  FileText,
  FolderPlus,
  HelpCircle,
  Link2,
  Plus,
  Upload,
} from 'lucide-react';

export interface AssessmentAddMenuProps {
  onAddQuestion: () => void;
  onAddComprehension: () => void;
  onAddInstructions: () => void;
  onAddSection: () => void;
  onImportQuestions: () => void;
  onAddResource: () => void;
  variant?: 'toolbar' | 'inline' | 'side' | 'empty';
  resourceOnly?: boolean;
  label?: string;
  align?: 'left' | 'right' | 'center';
}

interface MenuEntry {
  id: string;
  label: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  iconClassName: string;
  onSelect: () => void;
}

interface MenuPosition {
  top: number;
  left: number;
  maxHeight: number;
}

const VIEWPORT_MARGIN = 12;
const MENU_OFFSET = 8;
const FALLBACK_MENU_WIDTH = 240;

export const AssessmentAddMenu: React.FC<AssessmentAddMenuProps> = ({
  onAddQuestion,
  onAddComprehension,
  onAddInstructions,
  onAddSection,
  onImportQuestions,
  onAddResource,
  variant = 'side',
  resourceOnly = false,
  label = 'Add',
  align = 'center',
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<MenuPosition>({
    top: -9999,
    left: -9999,
    maxHeight: 400,
  });
  const menuId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const closeTimerRef = useRef<number | null>(null);
  const openedByClickRef = useRef(false);

  const entries: MenuEntry[] = resourceOnly
    ? [
        {
          id: 'resource',
          label: 'Add Resource',
          icon: Link2,
          iconClassName: 'text-slate-600 dark:text-slate-300',
          onSelect: onAddResource,
        },
      ]
    : [
        {
          id: 'question',
          label: 'Add Question',
          icon: HelpCircle,
          iconClassName: 'text-[#B91C1C] dark:text-red-400',
          onSelect: onAddQuestion,
        },
        {
          id: 'comprehension',
          label: 'Add Comprehension Passage',
          icon: BookOpen,
          iconClassName: 'text-[#B91C1C] dark:text-red-400',
          onSelect: onAddComprehension,
        },
        {
          id: 'instructions',
          label: 'Add Text Instructions',
          icon: FileText,
          iconClassName: 'text-amber-600 dark:text-amber-400',
          onSelect: onAddInstructions,
        },
        {
          id: 'section',
          label: 'Add Section',
          icon: FolderPlus,
          iconClassName: 'text-slate-600 dark:text-slate-300',
          onSelect: onAddSection,
        },
        {
          id: 'import',
          label: 'Import Questions',
          icon: Upload,
          iconClassName: 'text-slate-600 dark:text-slate-300',
          onSelect: onImportQuestions,
        },
        {
          id: 'resource',
          label: 'Add Resource',
          icon: Link2,
          iconClassName: 'text-slate-600 dark:text-slate-300',
          onSelect: onAddResource,
        },
      ];

  const clearCloseTimer = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const computeMenuPosition = useCallback(() => {
    const triggerEl = triggerRef.current;
    if (!triggerEl) return;

    const triggerRect = triggerEl.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const availableViewportHeight = Math.max(160, vh - VIEWPORT_MARGIN * 2);

    const measuredWidth = menuRef.current?.offsetWidth || FALLBACK_MENU_WIDTH;
    const menuWidth = Math.min(measuredWidth, vw - VIEWPORT_MARGIN * 2);
    const naturalHeight =
      menuRef.current?.scrollHeight || entries.length * 38 + 14;
    const menuHeight = Math.min(naturalHeight, availableViewportHeight);

    let left = VIEWPORT_MARGIN;
    let top = VIEWPORT_MARGIN;

    if (variant === 'side') {
      const spaceRight = vw - triggerRect.right - VIEWPORT_MARGIN;
      const spaceLeft = triggerRect.left - VIEWPORT_MARGIN;

      if (spaceRight >= menuWidth + MENU_OFFSET) {
        // Open beside the button on the right
        left = triggerRect.right + MENU_OFFSET;
        const fitsDownward = triggerRect.top + menuHeight <= vh - VIEWPORT_MARGIN;
        top = fitsDownward
          ? Math.max(VIEWPORT_MARGIN, triggerRect.top)
          : Math.max(VIEWPORT_MARGIN, Math.min(vh - menuHeight - VIEWPORT_MARGIN, triggerRect.bottom - menuHeight));
      } else if (spaceLeft >= menuWidth + MENU_OFFSET) {
        // Not enough room on the right: open beside the button on the left
        left = triggerRect.left - MENU_OFFSET - menuWidth;
        const fitsDownward = triggerRect.top + menuHeight <= vh - VIEWPORT_MARGIN;
        top = fitsDownward
          ? Math.max(VIEWPORT_MARGIN, triggerRect.top)
          : Math.max(VIEWPORT_MARGIN, Math.min(vh - menuHeight - VIEWPORT_MARGIN, triggerRect.bottom - menuHeight));
      } else {
        // Very narrow viewport: align cleanly within viewport above or below trigger
        left = Math.max(
          VIEWPORT_MARGIN,
          Math.min(vw - menuWidth - VIEWPORT_MARGIN, triggerRect.right - menuWidth)
        );
        const spaceBelow = vh - triggerRect.bottom - VIEWPORT_MARGIN;
        const spaceAbove = triggerRect.top - VIEWPORT_MARGIN;
        if (spaceBelow >= menuHeight + MENU_OFFSET || spaceBelow >= spaceAbove) {
          top = Math.min(vh - menuHeight - VIEWPORT_MARGIN, triggerRect.bottom + MENU_OFFSET);
        } else {
          top = Math.max(VIEWPORT_MARGIN, triggerRect.top - MENU_OFFSET - menuHeight);
        }
      }
    } else {
      // Toolbar / inline / empty variants: open below or flip above if near bottom edge
      if (align === 'right') {
        left = triggerRect.right - menuWidth;
      } else if (align === 'left') {
        left = triggerRect.left;
      } else {
        left = triggerRect.left + triggerRect.width / 2 - menuWidth / 2;
      }
      left = Math.max(VIEWPORT_MARGIN, Math.min(vw - menuWidth - VIEWPORT_MARGIN, left));

      const spaceBelow = vh - triggerRect.bottom - VIEWPORT_MARGIN;
      const spaceAbove = triggerRect.top - VIEWPORT_MARGIN;
      if (spaceBelow >= menuHeight + MENU_OFFSET || spaceBelow >= spaceAbove) {
        top = Math.min(vh - menuHeight - VIEWPORT_MARGIN, triggerRect.bottom + MENU_OFFSET);
      } else {
        top = Math.max(VIEWPORT_MARGIN, triggerRect.top - MENU_OFFSET - menuHeight);
      }
    }

    setMenuPos({
      top: Math.round(top),
      left: Math.round(left),
      maxHeight: Math.round(availableViewportHeight),
    });
  }, [align, entries.length, variant]);

  useEffect(() => {
    return () => {
      clearCloseTimer();
    };
  }, []);

  useLayoutEffect(() => {
    if (!isOpen) return;
    computeMenuPosition();
  }, [isOpen, computeMenuPosition]);

  useEffect(() => {
    if (!isOpen) return;

    const handleReposition = () => computeMenuPosition();

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (
        containerRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      clearCloseTimer();
      setIsOpen(false);
      openedByClickRef.current = false;
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        clearCloseTimer();
        setIsOpen(false);
        openedByClickRef.current = false;
        triggerRef.current?.focus();
      }
    };

    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleEscape);
    return () => {
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [isOpen, computeMenuPosition]);

  const handleMouseEnter = () => {
    clearCloseTimer();
    if (!isOpen) {
      setIsOpen(true);
    }
  };

  const handleMouseLeave = () => {
    if (openedByClickRef.current) return;
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      setIsOpen(false);
    }, 180);
  };

  const handleTriggerClick = () => {
    clearCloseTimer();
    if (!isOpen) {
      openedByClickRef.current = true;
      setIsOpen(true);
      return;
    }
    if (!openedByClickRef.current) {
      openedByClickRef.current = true;
      return;
    }
    openedByClickRef.current = false;
    setIsOpen(false);
  };

  const focusMenuItem = (index: number) => {
    const safeIndex = (index + entries.length) % entries.length;
    window.requestAnimationFrame(() => {
      itemRefs.current[safeIndex]?.focus();
    });
  };

  const handleTriggerKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        openedByClickRef.current = true;
        setIsOpen(true);
        focusMenuItem(0);
      } else if (!isOpen) {
        event.preventDefault();
        openedByClickRef.current = true;
        setIsOpen(true);
        focusMenuItem(0);
      }
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      openedByClickRef.current = true;
      setIsOpen(true);
      focusMenuItem(entries.length - 1);
    }
  };

  const handleItemKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      focusMenuItem(index + 1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      focusMenuItem(index - 1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      focusMenuItem(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      focusMenuItem(entries.length - 1);
    } else if (event.key === 'Tab') {
      setIsOpen(false);
      openedByClickRef.current = false;
    }
  };

  const handleSelectEntry = (entry: MenuEntry) => {
    clearCloseTimer();
    setIsOpen(false);
    openedByClickRef.current = false;
    entry.onSelect();
  };

  const triggerClass =
    variant === 'toolbar'
      ? 'inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#B91C1C] hover:bg-red-800 text-white text-xs font-bold shadow-xs transition-colors !whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B91C1C]/40'
      : variant === 'side'
      ? 'no-mobile-scale inline-flex items-center justify-center w-10 h-10 p-0 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#161B26] hover:border-[#B91C1C] dark:hover:border-red-400 text-slate-700 dark:text-slate-200 hover:text-[#B91C1C] dark:hover:text-red-400 shadow-xs transition-colors shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B91C1C]/30'
      : variant === 'empty'
      ? 'inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#121620] hover:border-[#B91C1C] dark:hover:border-red-400 text-slate-700 dark:text-slate-200 hover:text-[#B91C1C] dark:hover:text-red-400 text-xs font-semibold shadow-2xs transition-colors !whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B91C1C]/30'
      : 'inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#161B26] hover:border-[#B91C1C] dark:hover:border-red-400 text-slate-600 dark:text-slate-300 hover:text-[#B91C1C] dark:hover:text-red-400 text-[11px] font-semibold shadow-2xs transition-colors !whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B91C1C]/30';

  const portalMenu =
    isOpen && typeof document !== 'undefined'
      ? createPortal(
          <div
            id={menuId}
            ref={menuRef}
            role="menu"
            aria-label="Insert assessment content"
            onMouseEnter={handleMouseEnter}
            onMouseLeave={handleMouseLeave}
            style={{ top: menuPos.top, left: menuPos.left, maxHeight: menuPos.maxHeight }}
            className="fixed z-[25] w-60 max-w-[calc(100vw-24px)] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#161B26] shadow-2xl py-1.5"
          >
            {entries.map((entry, idx) => {
              const Icon = entry.icon;
              return (
                <button
                  key={entry.id}
                  ref={(el) => {
                    itemRefs.current[idx] = el;
                  }}
                  type="button"
                  role="menuitem"
                  onClick={() => handleSelectEntry(entry)}
                  onKeyDown={(e) => handleItemKeyDown(e, idx)}
                  className="w-full px-3.5 py-2 text-left text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/80 focus-visible:bg-slate-100 dark:focus-visible:bg-slate-800 focus-visible:outline-none flex items-center gap-2.5 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Icon size={14} className={`shrink-0 ${entry.iconClassName}`} />
                  <span className="truncate">{entry.label}</span>
                </button>
              );
            })}
          </div>,
          document.body
        )
      : null;

  const buttonNode = (
    <div
      ref={containerRef}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      className="relative inline-flex items-center"
    >
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-controls={isOpen ? menuId : undefined}
        aria-label={variant === 'side' ? 'Add content' : undefined}
        title={variant === 'side' ? 'Add content' : undefined}
        onClick={handleTriggerClick}
        onKeyDown={handleTriggerKeyDown}
        className={triggerClass}
      >
        <Plus
          size={variant === 'side' ? 19 : variant === 'inline' ? 13 : 14}
          strokeWidth={variant === 'side' ? 2.5 : 2}
          className="shrink-0"
        />
        {variant !== 'side' && (
          <>
            <span>{label}</span>
            <ChevronDown
              size={variant === 'inline' ? 12 : 13}
              className={`shrink-0 transition-transform duration-150 ${isOpen ? 'rotate-180' : ''}`}
            />
          </>
        )}
      </button>

      {portalMenu}
    </div>
  );

  if (variant === 'inline') {
    return (
      <div className="relative flex items-center justify-center py-0.5 group/insert">
        <div
          aria-hidden="true"
          className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-px bg-slate-200/80 dark:bg-slate-800 group-hover/insert:bg-slate-300 dark:group-hover/insert:bg-slate-700 transition-colors"
        />
        <div className="relative z-10 px-2 bg-slate-50 dark:bg-[#0B0F17]">{buttonNode}</div>
      </div>
    );
  }

  return buttonNode;
};
