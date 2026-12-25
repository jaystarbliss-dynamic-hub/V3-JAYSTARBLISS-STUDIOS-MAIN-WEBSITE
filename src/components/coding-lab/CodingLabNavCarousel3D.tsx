import React, { useMemo } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export interface CodingLabNavCarouselItem {
  id: string;
  label: string;
  shortLabel?: string;
  icon: React.ReactNode;
  badge?: number;
  onSelect: () => void;
}

interface CodingLabNavCarousel3DProps {
  items: CodingLabNavCarouselItem[];
  activeId: string;
  isDark: boolean;
}

/**
 * Compact 3D perspective icon-first carousel centered inside the Coding Lab header.
 * Features bigger, prominent icons stacked above crisp compact labels, optimized
 * cleanly across mobile phones, tablets, and desktop screens.
 */
export const CodingLabNavCarousel3D: React.FC<CodingLabNavCarousel3DProps> = ({
  items,
  activeId,
  isDark,
}) => {
  const activeIndex = useMemo(() => {
    const idx = items.findIndex((item) => item.id === activeId);
    return idx >= 0 ? idx : 0;
  }, [items, activeId]);

  const total = items.length;
  if (total === 0) return null;

  const selectByIndex = (nextIdx: number) => {
    const normalized = ((nextIdx % total) + total) % total;
    items[normalized]?.onSelect();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      selectByIndex(activeIndex - 1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      selectByIndex(activeIndex + 1);
    }
  };

  return (
    <nav
      aria-label="Coding Lab sections"
      onKeyDown={handleKeyDown}
      className="flex items-center justify-center gap-1 select-none min-w-0"
    >
      <button
        type="button"
        onClick={() => selectByIndex(activeIndex - 1)}
        aria-label="Previous Coding Lab section"
        title="Previous section"
        className={`w-6 h-6 rounded-full flex items-center justify-center transition-colors cursor-pointer shrink-0 border ${
          isDark
            ? 'bg-slate-900/90 border-slate-700/80 text-slate-300 hover:bg-slate-800 hover:text-white'
            : 'bg-slate-100/90 border-slate-200 text-slate-600 hover:bg-white hover:text-slate-900'
        }`}
      >
        <ChevronLeft className="w-3.5 h-3.5" />
      </button>

      {/* Compact 3D Perspective Stage */}
      <div
        role="tablist"
        aria-label="Coding Lab navigation carousel"
        className="relative h-12 w-[158px] sm:w-[202px] md:w-[228px] flex items-center justify-center overflow-hidden"
        style={{ perspective: '620px' }}
      >
        {items.map((item, idx) => {
          let offset = idx - activeIndex;
          if (offset > total / 2) offset -= total;
          if (offset < -total / 2) offset += total;

          const abs = Math.abs(offset);
          const isVisible = abs <= 2;
          const isCenter = offset === 0;

          // Tight, sleek 3D circular arc placement
          const translateX =
            offset === 0
              ? 0
              : offset === -1
                ? -58
                : offset === 1
                  ? 58
                  : offset < 0
                    ? -98
                    : 98;
          const translateZ = isCenter ? 20 : abs === 1 ? -18 : -46;
          const rotateY = offset === 0 ? 0 : offset === -1 ? 28 : offset === 1 ? -28 : offset < 0 ? 48 : -48;
          const scale = isCenter ? 1 : abs === 1 ? 0.82 : 0.64;
          const opacity = isCenter ? 1 : abs === 1 ? 0.72 : abs === 2 ? 0.22 : 0;

          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={isCenter}
              tabIndex={isCenter ? 0 : -1}
              title={item.label}
              onClick={item.onSelect}
              style={{
                transform: `translate3d(${translateX}px, 0, ${translateZ}px) rotateY(${rotateY}deg) scale(${scale})`,
                opacity,
                zIndex: isCenter ? 30 : abs === 1 ? 20 : 10,
                pointerEvents: isVisible ? 'auto' : 'none',
                transition: 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1), opacity 220ms ease',
              }}
              className={`absolute inline-flex flex-col items-center justify-center gap-0.5 rounded-2xl whitespace-nowrap cursor-pointer ${
                isCenter
                  ? 'min-w-[66px] px-2.5 py-1 bg-gradient-to-b from-[#3B82F6] to-[#2563EB] text-white shadow-[0_6px_16px_-4px_rgba(37,99,235,0.55)] border border-sky-300/50'
                  : isDark
                    ? 'min-w-[50px] px-2 py-1 bg-slate-900/90 hover:bg-slate-800 text-slate-300 hover:text-white border border-slate-700/80'
                    : 'min-w-[50px] px-2 py-1 bg-slate-100/95 hover:bg-white text-slate-600 hover:text-slate-900 border border-slate-200/90 shadow-2xs'
              }`}
            >
              {/* Prominent Icon on Top */}
              <span
                className={`relative shrink-0 flex items-center justify-center ${
                  isCenter ? '[&>svg]:w-[19px] [&>svg]:h-[19px]' : '[&>svg]:w-4 [&>svg]:h-4'
                }`}
              >
                {item.icon}
                {typeof item.badge === 'number' && item.badge > 0 && isCenter && (
                  <span className="absolute -top-1.5 -right-2.5 inline-flex items-center justify-center min-w-[14px] h-[14px] px-0.5 rounded-full bg-white text-[#1D4ED8] text-[8.5px] font-black tabular-nums shadow-xs">
                    {item.badge}
                  </span>
                )}
              </span>

              {/* Crisp Label Below Icon */}
              <span
                className={`leading-none tracking-tight ${
                  isCenter
                    ? 'text-[9.5px] font-extrabold text-white'
                    : 'text-[8.5px] font-bold opacity-90'
                }`}
              >
                {item.shortLabel || item.label}
              </span>
            </button>
          );
        })}
      </div>

      <button
        type="button"
        onClick={() => selectByIndex(activeIndex + 1)}
        aria-label="Next Coding Lab section"
        title="Next section"
        className={`w-6 h-6 rounded-full flex items-center justify-center transition-colors cursor-pointer shrink-0 border ${
          isDark
            ? 'bg-slate-900/90 border-slate-700/80 text-slate-300 hover:bg-slate-800 hover:text-white'
            : 'bg-slate-100/90 border-slate-200 text-slate-600 hover:bg-white hover:text-slate-900'
        }`}
      >
        <ChevronRight className="w-3.5 h-3.5" />
      </button>
    </nav>
  );
};

export default CodingLabNavCarousel3D;
