import React from 'react';
import { Mail, Globe } from 'lucide-react';
import { JDI_CONTACTS, JDI_INSTITUTION_NAME } from '../../lib/pdf/documentBranding';
import { PERMANENT_WATERMARK_ASSET_PATH } from '../../lib/pdf/pdfWatermark';
import {
  A4_MARGIN_PRESET_MM,
  A4_PAGE_WIDTH_PX,
  A4_PAGE_HEIGHT_PX,
  A4_PAGE_GAP_PX,
  A4_PAGE_STRIDE_PX,
  A4_PAGE1_CONTENT_TOP_PX,
  A4_SUBPAGE_CONTENT_TOP_PX,
  A4_FOOTER_RESERVED_PX,
  getPageTopPx,
  getPageContentStartPx,
  getPageContentMaxPx,
  measureAndPaginateA4Blocks,
  resolvePageGeometry,
  type PageOrientation,
  type PaperMarginPreset,
  type PaperSize,
} from '../../lib/documents/paginationEngine';

// Re-export geometry constants & helpers so all existing callers remain 100% compatible
export {
  A4_MARGIN_PRESET_MM,
  A4_PAGE_WIDTH_PX,
  A4_PAGE_HEIGHT_PX,
  A4_PAGE_GAP_PX,
  A4_PAGE_STRIDE_PX,
  A4_PAGE1_CONTENT_TOP_PX,
  A4_SUBPAGE_CONTENT_TOP_PX,
  A4_FOOTER_RESERVED_PX,
  measureAndPaginateA4Blocks,
  type PageOrientation,
  type PaperMarginPreset,
  type PaperSize,
};

export function getA4PageTopPx(pageNumber: number): number {
  return getPageTopPx(resolvePageGeometry(), pageNumber);
}

export function getA4PageContentStartPx(pageNumber: number): number {
  return getPageContentStartPx(resolvePageGeometry(), pageNumber);
}

export function getA4PageContentMaxPx(pageNumber: number): number {
  return getPageContentMaxPx(resolvePageGeometry(), pageNumber);
}

export interface OfficialA4PageFrameProps {
  institutionTitle?: string;
  subtitleLine: string;
  refNo: string;
  dateLabel?: string;
  versionNumber?: number;
  statusLabel?: string;
  pageNumber?: number;
  totalPages?: number;
  paperTheme?: 'light' | 'dark';
  paperSize?: PaperSize;
  orientation?: PageOrientation;
  marginPreset?: PaperMarginPreset;
  showMarginGuides?: boolean;
  zoom?: number;
  metadataItems?: Array<{ label: string; value: string }>;
  onCanvasBackgroundMouseDown?: (event: React.MouseEvent<HTMLDivElement>) => void;
  children: React.ReactNode;
}

/**
 * Renders an authentic multi-page physical sheet stack (A4 or US Letter, Portrait or Landscape)
 * matching `/src/lib/pdf/pdfHeader.ts`, `/src/lib/pdf/pdfFooter.ts`, and `/src/lib/pdf/pdfWatermark.ts`.
 * Every sheet owns its own geometric navy banner, watermark, margin guides, and footer.
 * The background stack is strictly `pointer-events-none select-none z-0` so mouse selection,
 * right-click context menus, and typing inside the foreground editable layer are never intercepted.
 */
export const OfficialA4PageFrame: React.FC<OfficialA4PageFrameProps> = ({
  institutionTitle = JDI_INSTITUTION_NAME,
  subtitleLine,
  refNo,
  dateLabel,
  versionNumber = 1,
  statusLabel,
  totalPages = 1,
  paperTheme = 'light',
  paperSize = 'A4',
  orientation = 'portrait',
  marginPreset = 'normal',
  showMarginGuides = false,
  zoom = 100,
  metadataItems = [],
  onCanvasBackgroundMouseDown,
  children,
}) => {
  const isDarkPaper = paperTheme === 'dark';
  const pageCount = Math.max(1, totalPages);
  const geo = resolvePageGeometry({ paperSize, orientation, marginPreset });
  const scale = Math.max(0.6, Math.min(1.5, zoom / 100));
  const totalStackHeightPx =
    pageCount * geo.pageHeightPx + Math.max(0, pageCount - 1) * geo.pageGapPx;

  return (
    <div
      className="w-full flex justify-center transition-transform duration-150"
      style={
        scale !== 1
          ? {
              transform: `scale(${scale})`,
              transformOrigin: 'top center',
              marginBottom: `${(scale - 1) * totalStackHeightPx}px`,
            }
          : undefined
      }
    >
      <div
        className={`jdi-a4-paper-sheet ${
          isDarkPaper ? 'jdi-a4-paper-dark' : ''
        } relative shrink-0 select-text`}
        style={{
          width: `${geo.pageWidthPx}px`,
          minWidth: `${geo.pageWidthPx}px`,
          minHeight: `${totalStackHeightPx}px`,
          backgroundColor: 'transparent',
        }}
      >
        {/* BACKGROUND STACK OF PHYSICAL SHEETS (Strictly pointer-events-none & select-none) */}
        <div
          aria-hidden="true"
          className="pointer-events-none select-none flex flex-col relative z-0"
          style={{ gap: `${geo.pageGapPx}px` }}
        >
          {Array.from({ length: pageCount }, (_, index) => {
            const sheetNumber = index + 1;
            const isFirstPage = sheetNumber === 1;

            return (
              <div
                key={`sheet-${geo.paperSize}-${geo.orientation}-${sheetNumber}`}
                className={`relative w-full overflow-hidden shadow-xl border flex flex-col justify-between transition-colors ${
                  isDarkPaper
                    ? 'bg-[#121621] text-slate-100 border-slate-800'
                    : 'bg-white text-[#0F172A] border-slate-300/90'
                }`}
                style={{
                  height: `${geo.pageHeightPx}px`,
                  minHeight: `${geo.pageHeightPx}px`,
                  maxHeight: `${geo.pageHeightPx}px`,
                }}
              >
                {/* 1. TOP FACETED NAVY GEOMETRIC BANNER */}
                <div className="relative w-full shrink-0">
                  <svg
                    viewBox="0 0 210 26"
                    preserveAspectRatio="none"
                    className={`w-full block ${orientation === 'landscape' ? 'h-[52px]' : 'h-[64px]'}`}
                  >
                    <rect x="0" y="0" width="210" height="18" fill="#0C2340" />
                    <polygon points="0,0 74,0 38,26 0,26" fill="#193B68" />
                    <polygon points="0,0 42,0 0,26" fill="#061326" />
                    <polygon points="0,12 44,26 0,26" fill="#193B68" />
                    <polygon points="18,12 74,0 38,26" fill="#0C2340" />
                  </svg>

                  {/* Right-aligned REF NO inside top navy band */}
                  <div
                    className={`absolute top-0 right-0 pr-8 sm:pr-12 flex items-center justify-end ${
                      orientation === 'landscape' ? 'h-[36px]' : 'h-[44px]'
                    }`}
                  >
                    <span className="text-[11px] font-semibold tracking-wider text-white font-mono">
                      REF NO: {refNo || 'JDI-OFFICIAL'}
                    </span>
                  </div>
                </div>

                {/* 2. PERMANENT CENTER WATERMARK EMBLEM */}
                <div className="absolute inset-0 flex items-center justify-center z-0 overflow-hidden">
                  <img
                    src={PERMANENT_WATERMARK_ASSET_PATH}
                    alt=""
                    className={`w-[360px] max-w-[54%] object-contain ${
                      isDarkPaper ? 'opacity-[0.05]' : 'opacity-[0.07] invert brightness-0'
                    }`}
                    onError={(e) => {
                      (e.currentTarget as HTMLImageElement).style.display = 'none';
                    }}
                  />
                </div>

                {/* Optional Print Margin Guides per Sheet */}
                {showMarginGuides && (
                  <div
                    className="absolute border border-dashed border-sky-500/45 z-20"
                    style={{
                      left: `${geo.marginPx}px`,
                      right: `${geo.marginPx}px`,
                      top: `${isFirstPage ? geo.page1ContentTopPx : geo.subpageContentTopPx}px`,
                      bottom: `${geo.footerReservedPx}px`,
                    }}
                  />
                )}

                {/* 3. SHEET HEADER: FULL INSTITUTIONAL LETTERHEAD ON PAGE 1, CONTINUATION STRIP ON PAGE 2+ */}
                <div
                  className="relative z-10 w-full shrink-0"
                  style={{
                    paddingLeft: `${geo.marginPx}px`,
                    paddingRight: `${geo.marginPx}px`,
                  }}
                >
                  {isFirstPage ? (
                    <header className="text-center pt-1.5 pb-3 border-b border-slate-200/90 dark:border-slate-800">
                      <h1
                        className={`text-[19px] font-black tracking-tight uppercase leading-tight ${
                          isDarkPaper ? 'text-white' : 'text-[#0F172A]'
                        }`}
                      >
                        {institutionTitle || JDI_INSTITUTION_NAME}
                      </h1>
                      <p
                        className={`text-[10px] font-extrabold tracking-widest uppercase mt-0.5 ${
                          isDarkPaper ? 'text-slate-300' : 'text-[#1E293B]'
                        }`}
                      >
                        {subtitleLine}
                      </p>

                      {metadataItems.length > 0 ? (
                        <div
                          className={`mt-2.5 rounded-lg border px-3 py-1.5 grid grid-cols-4 gap-2 text-left text-[10.5px] ${
                            isDarkPaper
                              ? 'bg-slate-900/70 border-slate-800 text-slate-200'
                              : 'bg-[#F8FAFC] border-[#CBD5E1]/80 text-[#0F172A]'
                          }`}
                        >
                          {metadataItems.map((item, idx) => (
                            <div key={`${item.label}-${idx}`} className="min-w-0">
                              <span
                                className={`block text-[8.5px] font-bold uppercase tracking-wider ${
                                  isDarkPaper ? 'text-slate-400' : 'text-[#64748B]'
                                }`}
                              >
                                {item.label}
                              </span>
                              <span className="block font-bold truncate mt-0.5">{item.value}</span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        dateLabel && (
                          <p
                            className={`text-[10px] font-medium mt-1 ${
                              isDarkPaper ? 'text-slate-400' : 'text-[#64748B]'
                            }`}
                          >
                            {dateLabel} · v{versionNumber} {statusLabel ? `· ${statusLabel}` : ''}
                          </p>
                        )
                      )}
                    </header>
                  ) : (
                    <header className="pt-1 pb-2 border-b border-slate-200/90 dark:border-slate-800 flex items-center justify-between text-[10px] font-bold uppercase tracking-wider">
                      <span className={isDarkPaper ? 'text-slate-300' : 'text-[#0C2340]'}>
                        {institutionTitle || JDI_INSTITUTION_NAME} — Continuation Sheet
                      </span>
                      <span className={isDarkPaper ? 'text-slate-400' : 'text-[#64748B]'}>
                        Page {sheetNumber} of {pageCount}
                      </span>
                    </header>
                  )}
                </div>

                {/* Middle Spacer for Sheet Body */}
                <div className="flex-1" />

                {/* 4. BOTTOM OFFICIAL CONTACT FOOTER & RIGHT FACETED GEOMETRIC CORNER */}
                <footer className="relative z-10 w-full pt-2 shrink-0 border-t border-slate-100 dark:border-slate-800/70">
                  <div
                    className="pb-3 pr-44 flex flex-col gap-1 relative z-10"
                    style={{
                      paddingLeft: `${geo.marginPx}px`,
                    }}
                  >
                    <div
                      className={`flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] font-medium ${
                        isDarkPaper ? 'text-slate-300' : 'text-[#0F172A]'
                      }`}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-4 h-4 rounded-full bg-[#0C2340] text-white inline-flex items-center justify-center shrink-0">
                          <Mail size={9} />
                        </span>
                        <span>{JDI_CONTACTS.email}</span>
                      </span>

                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-4 h-4 rounded-full bg-[#0C2340] text-white inline-flex items-center justify-center font-serif font-bold text-[9px] shrink-0">
                          J
                        </span>
                        <span>{JDI_CONTACTS.handle}</span>
                      </span>

                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-4 h-4 rounded-full border border-[#0C2340] text-[#0C2340] inline-flex items-center justify-center shrink-0">
                          <Globe size={9} />
                        </span>
                        <span>{JDI_CONTACTS.website}</span>
                      </span>
                    </div>

                    <div
                      className={`text-[9.5px] font-semibold tabular-nums ${
                        isDarkPaper ? 'text-slate-400' : 'text-[#64748B]'
                      }`}
                    >
                      Page {sheetNumber} of {pageCount} • {geo.dimensionLabel}
                    </div>
                  </div>

                  <svg
                    viewBox="0 0 210 24"
                    preserveAspectRatio="none"
                    className="absolute bottom-0 right-0 w-full h-[48px]"
                  >
                    <polygon points="142,24 176,4 210,4 210,24" fill="#193B68" />
                    <polygon points="164,24 182,6 200,24" fill="#061326" />
                    <polygon points="186,24 210,3 210,24" fill="#0C2340" />
                  </svg>
                </footer>
              </div>
            );
          })}
        </div>

        {/* FOREGROUND EDITABLE / RENDERED CONTENT LAYER ALIGNED TO EXACT PAGE MARGINS */}
        <div
          className="absolute top-0 left-0 right-0 z-10 select-text"
          onMouseDown={onCanvasBackgroundMouseDown}
          style={{
            paddingTop: `${geo.page1ContentTopPx}px`,
            paddingBottom: `${geo.footerReservedPx}px`,
            paddingLeft: `${geo.marginPx}px`,
            paddingRight: `${geo.marginPx}px`,
            minHeight: `${totalStackHeightPx}px`,
          }}
        >
          {children}
        </div>
      </div>
    </div>
  );
};

export default OfficialA4PageFrame;
