/**
 * Unified Document Pagination Engine
 *
 * Shared geometry, pure block/line pagination solver, and static-preview DOM paginator
 * used across the live TipTap/ProseMirror DocumentStudio editor, FullPagePreviewModal,
 * and PDF/DOCX exporters.
 *
 * Key guarantees:
 * - Single continuous document flow (never splits into disconnected per-page editors).
 * - Long paragraphs continue naturally across page boundaries at visual line wraps
 *   instead of overflowing footers/page gaps or pushing whole huge paragraphs.
 * - Headings obey keep-with-next so headings are not stranded at the bottom of a page.
 * - Lists paginate per list item, tables paginate per row (with borderless gap spacers),
 *   images paginate atomically within printable bounds, and manual page breaks always
 *   advance subsequent content to the top of the next physical sheet.
 * - Deleting content dynamically shrinks total page count.
 */

export type PaperSize = 'A4' | 'LETTER';
export type PageOrientation = 'portrait' | 'landscape';
export type PaperMarginPreset = 'normal' | 'narrow' | 'wide';

export interface PageLayoutConfig {
  paperSize: PaperSize;
  orientation: PageOrientation;
  marginPreset: PaperMarginPreset;
}

export const DEFAULT_PAGE_LAYOUT: PageLayoutConfig = {
  paperSize: 'A4',
  orientation: 'portrait',
  marginPreset: 'normal',
};

export interface PaperDimensionSpec {
  label: string;
  shortLabel: string;
  widthMm: number;
  heightMm: number;
  widthPx: number;
  heightPx: number;
}

/**
 * Physical dimensions at 96 DPI:
 * - A4: 210 mm × 297 mm = 794 px × 1123 px
 * - Letter: 215.9 mm × 279.4 mm = 816 px × 1056 px
 */
export const PAPER_SIZE_SPECS: Record<PaperSize, PaperDimensionSpec> = {
  A4: {
    label: 'A4 (210 × 297 mm)',
    shortLabel: 'A4',
    widthMm: 210,
    heightMm: 297,
    widthPx: 794,
    heightPx: 1123,
  },
  LETTER: {
    label: 'US Letter (216 × 279 mm)',
    shortLabel: 'Letter',
    widthMm: 215.9,
    heightMm: 279.4,
    widthPx: 816,
    heightPx: 1056,
  },
};

export const A4_MARGIN_PRESET_MM: Record<
  PaperMarginPreset,
  { mm: number; px: number; label: string }
> = {
  normal: { mm: 20, px: 56, label: 'Normal (20 mm)' },
  narrow: { mm: 12.7, px: 36, label: 'Narrow (12.7 mm)' },
  wide: { mm: 25.4, px: 72, label: 'Wide (25.4 mm)' },
};

// Backwards-compatible constants for A4 portrait defaults
export const A4_PAGE_WIDTH_PX = 794;
export const A4_PAGE_HEIGHT_PX = 1123;
export const A4_PAGE_GAP_PX = 36;
export const A4_PAGE_STRIDE_PX = A4_PAGE_HEIGHT_PX + A4_PAGE_GAP_PX;
export const A4_PAGE1_CONTENT_TOP_PX = 216;
export const A4_SUBPAGE_CONTENT_TOP_PX = 114;
export const A4_FOOTER_RESERVED_PX = 92;

export interface PageGeometry {
  paperSize: PaperSize;
  orientation: PageOrientation;
  marginPreset: PaperMarginPreset;
  pageWidthPx: number;
  pageHeightPx: number;
  pageWidthMm: number;
  pageHeightMm: number;
  marginPx: number;
  marginMm: number;
  contentWidthPx: number;
  pageGapPx: number;
  pageStridePx: number;
  page1ContentTopPx: number;
  subpageContentTopPx: number;
  footerReservedPx: number;
  page1PrintableHeightPx: number;
  subpagePrintableHeightPx: number;
  dimensionLabel: string;
}

export function resolvePageGeometry(config?: Partial<PageLayoutConfig>): PageGeometry {
  const paperSize: PaperSize = config?.paperSize === 'LETTER' ? 'LETTER' : 'A4';
  const orientation: PageOrientation = config?.orientation === 'landscape' ? 'landscape' : 'portrait';
  const marginPreset: PaperMarginPreset =
    config?.marginPreset && config.marginPreset in A4_MARGIN_PRESET_MM
      ? config.marginPreset
      : 'normal';

  const baseSpec = PAPER_SIZE_SPECS[paperSize];
  const marginSpec = A4_MARGIN_PRESET_MM[marginPreset];

  const pageWidthPx = orientation === 'landscape' ? baseSpec.heightPx : baseSpec.widthPx;
  const pageHeightPx = orientation === 'landscape' ? baseSpec.widthPx : baseSpec.heightPx;
  const pageWidthMm = orientation === 'landscape' ? baseSpec.heightMm : baseSpec.widthMm;
  const pageHeightMm = orientation === 'landscape' ? baseSpec.widthMm : baseSpec.heightMm;

  // Compact header slightly in landscape so printable body retains comfortable breathing room
  const page1ContentTopPx = orientation === 'landscape' ? 196 : A4_PAGE1_CONTENT_TOP_PX;
  const subpageContentTopPx = orientation === 'landscape' ? 104 : A4_SUBPAGE_CONTENT_TOP_PX;
  const footerReservedPx = orientation === 'landscape' ? 84 : A4_FOOTER_RESERVED_PX;
  const pageGapPx = A4_PAGE_GAP_PX;
  const pageStridePx = pageHeightPx + pageGapPx;

  const page1PrintableHeightPx = Math.max(120, pageHeightPx - page1ContentTopPx - footerReservedPx);
  const subpagePrintableHeightPx = Math.max(
    120,
    pageHeightPx - subpageContentTopPx - footerReservedPx
  );

  const dimensionLabel = `${baseSpec.shortLabel} ${
    orientation === 'landscape' ? 'Landscape' : 'Portrait'
  } (${Math.round(pageWidthMm)} × ${Math.round(pageHeightMm)} mm)`;

  return {
    paperSize,
    orientation,
    marginPreset,
    pageWidthPx,
    pageHeightPx,
    pageWidthMm,
    pageHeightMm,
    marginPx: marginSpec.px,
    marginMm: marginSpec.mm,
    contentWidthPx: Math.max(200, pageWidthPx - marginSpec.px * 2),
    pageGapPx,
    pageStridePx,
    page1ContentTopPx,
    subpageContentTopPx,
    footerReservedPx,
    page1PrintableHeightPx,
    subpagePrintableHeightPx,
    dimensionLabel,
  };
}

export function getPageTopPx(geo: PageGeometry, pageNumber: number): number {
  return Math.max(0, pageNumber - 1) * geo.pageStridePx;
}

export function getPageContentStartPx(geo: PageGeometry, pageNumber: number): number {
  return (
    getPageTopPx(geo, pageNumber) +
    (pageNumber <= 1 ? geo.page1ContentTopPx : geo.subpageContentTopPx)
  );
}

export function getPageContentMaxPx(geo: PageGeometry, pageNumber: number): number {
  return getPageTopPx(geo, pageNumber) + geo.pageHeightPx - geo.footerReservedPx;
}

export function getPageIndexForContentY(geo: PageGeometry, absY: number, totalPages: number): number {
  const safeTotal = Math.max(1, totalPages);
  for (let page = 1; page <= safeTotal; page++) {
    const pageBottom = getPageTopPx(geo, page) + geo.pageHeightPx;
    if (absY <= pageBottom + geo.pageGapPx * 0.5) {
      return page;
    }
  }
  return safeTotal;
}

/* ============================================================================
 * PURE BLOCK & LINE PAGINATION PLANNER (Testable in Node without DOM)
 * ============================================================================ */

export type PaginatableBlockKind =
  | 'paragraph'
  | 'heading'
  | 'list-item'
  | 'table-row'
  | 'image'
  | 'blockquote'
  | 'page-break'
  | 'other';

export interface MeasuredLineBox {
  /** Top offset of this visual line relative to the block's top (px) */
  topOffsetPx: number;
  /** Bottom offset of this visual line relative to the block's top (px) */
  bottomOffsetPx: number;
  /** Character / ProseMirror offset where this visual line starts */
  breakOffset: number;
}

export interface PaginatableBlockInput {
  id: string;
  kind: PaginatableBlockKind;
  /** Natural block height in px */
  heightPx: number;
  /** Natural margin-top before block in px (optional) */
  marginTopPx?: number;
  /** Natural margin-bottom after block in px (optional) */
  marginBottomPx?: number;
  /** Optional visual lines for splittable multi-line blocks (paragraphs, list items, blockquotes) */
  lines?: MeasuredLineBox[];
}

export interface InlineLineSplitInstruction {
  breakOffset: number;
  spacerPx: number;
  targetPage: number;
}

export interface PlacedBlockResult {
  id: string;
  kind: PaginatableBlockKind;
  startPage: number;
  endPage: number;
  startY: number;
  endY: number;
  /** Spacer to insert immediately before this block to push it cleanly to startPage */
  beforeSpacerPx: number;
  /** Inline line-break spacers inside this block for natural multi-page continuation */
  inlineSplits: InlineLineSplitInstruction[];
}

export interface PaginationPlanResult {
  totalPages: number;
  placements: PlacedBlockResult[];
}

const HEADING_KEEP_WITH_NEXT_MIN_PX = 46;
const TOP_OF_PAGE_TOLERANCE_PX = 6;
const MAX_PAGINATION_PAGES = 100;

/**
 * Pure pagination layout solver.
 * Given an ordered sequence of measured flow blocks (with optional per-line boxes for paragraphs)
 * and a PageGeometry, computes exact page placements, pre-block page-break spacers, and
 * intra-paragraph line-continuation spacers so NO content ever bleeds into footers, page gaps,
 * or continuation headers.
 */
export function planPaginatedBlocks(
  blocks: PaginatableBlockInput[],
  geo: PageGeometry = resolvePageGeometry()
): PaginationPlanResult {
  if (!blocks || blocks.length === 0) {
    return { totalPages: 1, placements: [] };
  }

  const placements: PlacedBlockResult[] = [];
  let currentPage = 1;
  let cursorY = getPageContentStartPx(geo, 1);
  let forceNextPage = false;

  const advanceToNextPage = (fromY: number): { page: number; startY: number; spacerPx: number } => {
    const nextPage = Math.min(MAX_PAGINATION_PAGES, currentPage + 1);
    const nextStartY = getPageContentStartPx(geo, nextPage);
    const spacerPx = Math.max(0, Math.ceil(nextStartY - fromY));
    return { page: nextPage, startY: nextStartY, spacerPx };
  };

  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    const marginTop = Math.max(0, block.marginTopPx ?? 0);
    const marginBottom = Math.max(0, block.marginBottomPx ?? 0);
    const blockHeight = Math.max(1, block.heightPx);
    const isAtPageTop = cursorY <= getPageContentStartPx(geo, currentPage) + TOP_OF_PAGE_TOLERANCE_PX;

    let beforeSpacerPx = 0;

    // 1. Honor previous explicit manual page break
    if (forceNextPage) {
      const next = advanceToNextPage(cursorY);
      beforeSpacerPx = next.spacerPx;
      currentPage = next.page;
      cursorY = next.startY;
      forceNextPage = false;
    }

    // 2. Explicit manual page break marker
    if (block.kind === 'page-break') {
      const naturalStart = cursorY + (isAtPageTop ? 0 : marginTop);
      const naturalEnd = naturalStart + blockHeight;
      placements.push({
        id: block.id,
        kind: block.kind,
        startPage: currentPage,
        endPage: currentPage,
        startY: naturalStart,
        endY: naturalEnd,
        beforeSpacerPx,
        inlineSplits: [],
      });
      cursorY = naturalEnd + marginBottom;
      forceNextPage = true;
      continue;
    }

    const effectiveTopMargin = beforeSpacerPx > 0 || isAtPageTop ? 0 : marginTop;
    let blockStartY = cursorY + effectiveTopMargin;
    let pageStartY = getPageContentStartPx(geo, currentPage);
    let pageMaxY = getPageContentMaxPx(geo, currentPage);
    const currentlyAtTop = blockStartY <= pageStartY + TOP_OF_PAGE_TOLERANCE_PX;

    // 3. Heading keep-with-next rule: never strand a heading at the bottom of a page
    if (block.kind === 'heading' && !currentlyAtTop) {
      const nextBlock = blocks[i + 1];
      const nextMinNeeded =
        nextBlock && nextBlock.kind !== 'page-break'
          ? Math.min(nextBlock.heightPx, HEADING_KEEP_WITH_NEXT_MIN_PX)
          : HEADING_KEEP_WITH_NEXT_MIN_PX;

      if (blockStartY + blockHeight + marginBottom + nextMinNeeded > pageMaxY) {
        const next = advanceToNextPage(cursorY);
        beforeSpacerPx += next.spacerPx;
        currentPage = next.page;
        blockStartY = next.startY;
        pageStartY = next.startY;
        pageMaxY = getPageContentMaxPx(geo, currentPage);
      }
    }

    // 4. Whole block fits cleanly on current page
    if (blockStartY + blockHeight <= pageMaxY) {
      const endY = blockStartY + blockHeight;
      placements.push({
        id: block.id,
        kind: block.kind,
        startPage: currentPage,
        endPage: currentPage,
        startY: blockStartY,
        endY,
        beforeSpacerPx,
        inlineSplits: [],
      });
      cursorY = endY + marginBottom;
      continue;
    }

    // 5. Block overflows current page!
    const isSplittable =
      (block.kind === 'paragraph' || block.kind === 'list-item' || block.kind === 'blockquote') &&
      Array.isArray(block.lines) &&
      block.lines.length > 1;

    if (isSplittable && block.lines) {
      const lines = block.lines;
      // Count how many lines fit before pageMaxY
      const remainingOnPage = pageMaxY - blockStartY;
      let linesFittingOnFirstPage = 0;
      for (const line of lines) {
        if (line.bottomOffsetPx <= remainingOnPage + 1) {
          linesFittingOnFirstPage += 1;
        } else {
          break;
        }
      }

      // Orphan guard: if 0 lines fit (or only 1 line of a short <=3 line block fits while not at page top), push whole block
      const shouldPushWholeBlock =
        !currentlyAtTop &&
        (linesFittingOnFirstPage === 0 || (linesFittingOnFirstPage === 1 && lines.length <= 3));

      if (shouldPushWholeBlock) {
        const next = advanceToNextPage(cursorY);
        beforeSpacerPx += next.spacerPx;
        currentPage = next.page;
        blockStartY = next.startY;
        pageStartY = next.startY;
        pageMaxY = getPageContentMaxPx(geo, currentPage);
      }

      // Now split across as many pages as needed at exact visual line boundaries
      const startPage = currentPage;
      const inlineSplits: InlineLineSplitInstruction[] = [];
      let cumulativeInlineSpacerPx = 0;

      for (let lIdx = 0; lIdx < lines.length; lIdx++) {
        const line = lines[lIdx];
        const lineAbsTop = blockStartY + line.topOffsetPx + cumulativeInlineSpacerPx;
        const lineAbsBottom = blockStartY + line.bottomOffsetPx + cumulativeInlineSpacerPx;
        const activePageMaxY = getPageContentMaxPx(geo, currentPage);

        if (lineAbsBottom > activePageMaxY + 1 && lIdx > 0 && currentPage < MAX_PAGINATION_PAGES) {
          const nextPage = currentPage + 1;
          const nextStartY = getPageContentStartPx(geo, nextPage);
          const spacerPx = Math.max(0, Math.ceil(nextStartY - lineAbsTop));
          if (spacerPx > 0) {
            inlineSplits.push({
              breakOffset: line.breakOffset,
              spacerPx,
              targetPage: nextPage,
            });
            cumulativeInlineSpacerPx += spacerPx;
          }
          currentPage = nextPage;
        }
      }

      const finalEndY = blockStartY + blockHeight + cumulativeInlineSpacerPx;
      placements.push({
        id: block.id,
        kind: block.kind,
        startPage,
        endPage: currentPage,
        startY: blockStartY,
        endY: finalEndY,
        beforeSpacerPx,
        inlineSplits,
      });
      cursorY = finalEndY + marginBottom;
      continue;
    }

    // 6. Atomic block (image, table-row, single-line block, or splittable without line boxes):
    // Push cleanly onto next page if not already at the top of the current page
    if (!currentlyAtTop && currentPage < MAX_PAGINATION_PAGES) {
      const next = advanceToNextPage(cursorY);
      beforeSpacerPx += next.spacerPx;
      currentPage = next.page;
      blockStartY = next.startY;
      pageStartY = next.startY;
      pageMaxY = getPageContentMaxPx(geo, currentPage);
    }

    const startPage = currentPage;
    const endY = blockStartY + blockHeight;
    while (endY > getPageContentMaxPx(geo, currentPage) + 1 && currentPage < MAX_PAGINATION_PAGES) {
      currentPage += 1;
    }

    placements.push({
      id: block.id,
      kind: block.kind,
      startPage,
      endPage: currentPage,
      startY: blockStartY,
      endY,
      beforeSpacerPx,
      inlineSplits: [],
    });
    cursorY = endY + marginBottom;
  }

  // If the document ends with an explicit manual page break, ensure the trailing page exists
  if (forceNextPage && currentPage < MAX_PAGINATION_PAGES) {
    currentPage += 1;
  }

  return {
    totalPages: Math.max(1, currentPage),
    placements,
  };
}

/* ============================================================================
 * STATIC DOM PREVIEW PAGINATOR (Used by FullPagePreviewModal for 1:1 Parity)
 * ============================================================================ */

function clearPreviewSpacers(containerEl: HTMLElement): void {
  const existingSpacers = containerEl.querySelectorAll(
    '[data-jdi-preview-spacer="true"], .jdi-live-page-spacer, .jdi-live-table-spacer'
  );
  existingSpacers.forEach((node) => node.remove());

  const shifted = containerEl.querySelectorAll<HTMLElement>('[data-jdi-pagination-shift]');
  shifted.forEach((el) => {
    el.style.marginTop = '';
    delete el.dataset.jdiPaginationShift;
    el.removeAttribute('data-jdi-page-start');
  });
}

function getElementScale(containerEl: HTMLElement, geo: PageGeometry): number {
  const rect = containerEl.getBoundingClientRect();
  if (!rect.width || !geo.contentWidthPx) return 1;
  const ratio = rect.width / geo.contentWidthPx;
  return ratio > 0.3 && ratio < 3 ? ratio : 1;
}

/**
 * Splits an overflowing text-bearing paragraph/blockquote/list-item in a static preview DOM
 * by finding the exact text node & character index where a visual line crosses `pageMaxY`
 * and inserting a non-visual block spacer span so the continuation resumes on the next sheet.
 */
function splitPreviewBlockAtPageBoundaries(
  blockEl: HTMLElement,
  containerTopViewport: number,
  scale: number,
  geo: PageGeometry,
  initialPage: number
): number {
  let currentPage = initialPage;
  let guard = 0;

  while (guard < 25) {
    guard += 1;
    const blockRect = blockEl.getBoundingClientRect();
    const blockBottomAbs =
      geo.page1ContentTopPx + (blockRect.bottom - containerTopViewport) / scale;
    const pageMaxY = getPageContentMaxPx(geo, currentPage);

    if (blockBottomAbs <= pageMaxY + 1) {
      break;
    }

    // Collect text nodes in document order
    const walker = document.createTreeWalker(blockEl, NodeFilter.SHOW_TEXT);
    let splitNode: Text | null = null;
    let splitOffset = -1;
    let overflowLineTopAbs = 0;

    let currentNode = walker.nextNode() as Text | null;
    while (currentNode) {
      const textLen = currentNode.data.length;
      if (textLen > 0) {
        const range = document.createRange();
        range.selectNodeContents(currentNode);
        const nodeRect = range.getBoundingClientRect();
        const nodeBottomAbs =
          geo.page1ContentTopPx + (nodeRect.bottom - containerTopViewport) / scale;

        if (nodeBottomAbs > pageMaxY + 1) {
          // Binary search character index in this text node where bottom crosses pageMaxY
          let lo = 0;
          let hi = textLen - 1;
          let firstOverflowIdx = -1;

          while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            const charRange = document.createRange();
            charRange.setStart(currentNode, mid);
            charRange.setEnd(currentNode, Math.min(textLen, mid + 1));
            const charRects = charRange.getClientRects();
            const r = charRects[0] || charRange.getBoundingClientRect();
            const charBottomAbs =
              geo.page1ContentTopPx + (r.bottom - containerTopViewport) / scale;

            if (charBottomAbs > pageMaxY + 1) {
              firstOverflowIdx = mid;
              hi = mid - 1;
            } else {
              lo = mid + 1;
            }
          }

          if (firstOverflowIdx >= 0) {
            // Walk back slightly to the start of the same wrapped visual line
            const probeRange = document.createRange();
            probeRange.setStart(currentNode, firstOverflowIdx);
            probeRange.setEnd(currentNode, Math.min(textLen, firstOverflowIdx + 1));
            const probeRect =
              probeRange.getClientRects()[0] || probeRange.getBoundingClientRect();
            const targetLineTop = probeRect.top;

            let lineStartIdx = firstOverflowIdx;
            while (lineStartIdx > 0) {
              const prevRange = document.createRange();
              prevRange.setStart(currentNode, lineStartIdx - 1);
              prevRange.setEnd(currentNode, lineStartIdx);
              const prevRect =
                prevRange.getClientRects()[0] || prevRange.getBoundingClientRect();
              if (Math.abs(prevRect.top - targetLineTop) <= 3) {
                lineStartIdx -= 1;
              } else {
                break;
              }
            }

            splitNode = currentNode;
            splitOffset = lineStartIdx;
            overflowLineTopAbs =
              geo.page1ContentTopPx + (targetLineTop - containerTopViewport) / scale;
            break;
          }
        }
      }
      currentNode = walker.nextNode() as Text | null;
    }

    if (!splitNode || splitOffset < 0) {
      break;
    }

    const nextPage = Math.min(MAX_PAGINATION_PAGES, currentPage + 1);
    const nextStartY = getPageContentStartPx(geo, nextPage);
    const spacerPx = Math.max(0, Math.ceil(nextStartY - overflowLineTopAbs));
    if (spacerPx <= 0) {
      currentPage = nextPage;
      continue;
    }

    // Split text node cleanly and insert a zero-content inline block spacer
    const tailNode = splitOffset > 0 ? splitNode.splitText(splitOffset) : splitNode;
    const spacer = document.createElement('span');
    spacer.setAttribute('data-jdi-preview-spacer', 'true');
    spacer.setAttribute('aria-hidden', 'true');
    spacer.className = 'jdi-live-page-spacer';
    spacer.style.display = 'block';
    spacer.style.height = `${spacerPx}px`;
    spacer.style.width = '100%';
    spacer.style.pointerEvents = 'none';
    spacer.style.userSelect = 'none';

    tailNode.parentNode?.insertBefore(spacer, tailNode);
    currentPage = nextPage;
  }

  return currentPage;
}

/**
 * Paginates a static rendered document container (e.g. FullPagePreviewModal <article>)
 * using the exact same PageGeometry, keep-with-next, list-item, table-row, image,
 * manual page-break, and long-paragraph line-continuation rules as the live editor.
 */
export function measureAndPaginateA4Blocks(
  containerEl: HTMLElement | null,
  layoutConfig?: Partial<PageLayoutConfig>
): { totalPages: number } {
  if (!containerEl) {
    return { totalPages: 1 };
  }

  const geo = resolvePageGeometry(layoutConfig);
  clearPreviewSpacers(containerEl);

  const topBlocks = Array.from(containerEl.children) as HTMLElement[];
  if (topBlocks.length === 0) {
    return { totalPages: 1 };
  }

  const scale = getElementScale(containerEl, geo);
  const getContainerTop = () => containerEl.getBoundingClientRect().top;

  let currentPage = 1;
  let forceBreakOnNextBlock = false;

  const pushBlockToNextPage = (el: HTMLElement, absTop: number): number => {
    const nextPage = Math.min(MAX_PAGINATION_PAGES, currentPage + 1);
    const targetStart = getPageContentStartPx(geo, nextPage);
    const shiftPx = Math.max(0, Math.ceil(targetStart - absTop));
    if (shiftPx > 0) {
      el.style.marginTop = `${shiftPx}px`;
      el.dataset.jdiPaginationShift = String(shiftPx);
    }
    el.setAttribute('data-jdi-page-start', String(nextPage));
    return nextPage;
  };

  for (let i = 0; i < topBlocks.length; i++) {
    const block = topBlocks[i];
    const tag = block.tagName.toUpperCase();
    const isManualBreakHr = tag === 'HR' && block.getAttribute('data-page-break') === 'true';

    // Cap oversized images to single-page printable height
    if (tag === 'IMG') {
      block.style.maxHeight = `${geo.subpagePrintableHeightPx - 16}px`;
    } else {
      block.querySelectorAll('img').forEach((img) => {
        (img as HTMLElement).style.maxHeight = `${geo.subpagePrintableHeightPx - 16}px`;
      });
    }

    let containerTop = getContainerTop();
    let rect = block.getBoundingClientRect();
    let absTop = geo.page1ContentTopPx + (rect.top - containerTop) / scale;
    let absBottom = geo.page1ContentTopPx + (rect.bottom - containerTop) / scale;

    while (absTop >= getPageContentStartPx(geo, currentPage + 1) - 2 && currentPage < MAX_PAGINATION_PAGES) {
      currentPage += 1;
    }

    if (forceBreakOnNextBlock) {
      currentPage = pushBlockToNextPage(block, absTop);
      forceBreakOnNextBlock = false;
      containerTop = getContainerTop();
      rect = block.getBoundingClientRect();
      absTop = geo.page1ContentTopPx + (rect.top - containerTop) / scale;
      absBottom = geo.page1ContentTopPx + (rect.bottom - containerTop) / scale;
    }

    if (isManualBreakHr) {
      if (absBottom > getPageContentMaxPx(geo, currentPage)) {
        currentPage = pushBlockToNextPage(block, absTop);
      }
      forceBreakOnNextBlock = true;
      continue;
    }

    const pageStartY = getPageContentStartPx(geo, currentPage);
    const pageMaxY = getPageContentMaxPx(geo, currentPage);
    const isAtTop = absTop <= pageStartY + TOP_OF_PAGE_TOLERANCE_PX;

    // Heading keep-with-next
    if ((tag === 'H1' || tag === 'H2' || tag === 'H3' || tag === 'H4') && !isAtTop) {
      const nextEl = topBlocks[i + 1];
      const nextHeight = nextEl ? Math.min(nextEl.getBoundingClientRect().height / scale, HEADING_KEEP_WITH_NEXT_MIN_PX) : HEADING_KEEP_WITH_NEXT_MIN_PX;
      if (absBottom + nextHeight > pageMaxY) {
        currentPage = pushBlockToNextPage(block, absTop);
        continue;
      }
    }

    // List pagination per <li>
    if (tag === 'UL' || tag === 'OL') {
      const items = Array.from(block.children).filter((c) => c.tagName === 'LI') as HTMLElement[];
      for (const li of items) {
        containerTop = getContainerTop();
        const liRect = li.getBoundingClientRect();
        const liTop = geo.page1ContentTopPx + (liRect.top - containerTop) / scale;
        const liBottom = geo.page1ContentTopPx + (liRect.bottom - containerTop) / scale;
        const liPageMaxY = getPageContentMaxPx(geo, currentPage);
        const liPageStartY = getPageContentStartPx(geo, currentPage);

        if (liBottom > liPageMaxY + 1) {
          if (liTop > liPageStartY + TOP_OF_PAGE_TOLERANCE_PX && liRect.height / scale < geo.subpagePrintableHeightPx * 0.45) {
            currentPage = pushBlockToNextPage(li, liTop);
          } else {
            currentPage = splitPreviewBlockAtPageBoundaries(li, containerTop, scale, geo, currentPage);
          }
        }
      }
      continue;
    }

    // Table pagination per <tr> with transparent gap spacer rows
    if (tag === 'TABLE') {
      const rows = Array.from(block.querySelectorAll('tr')) as HTMLTableRowElement[];
      for (const tr of rows) {
        containerTop = getContainerTop();
        const trRect = tr.getBoundingClientRect();
        const trTop = geo.page1ContentTopPx + (trRect.top - containerTop) / scale;
        const trBottom = geo.page1ContentTopPx + (trRect.bottom - containerTop) / scale;
        const trPageMaxY = getPageContentMaxPx(geo, currentPage);
        const trPageStartY = getPageContentStartPx(geo, currentPage);

        if (trBottom > trPageMaxY + 1 && trTop > trPageStartY + TOP_OF_PAGE_TOLERANCE_PX) {
          const nextPage = Math.min(MAX_PAGINATION_PAGES, currentPage + 1);
          const nextStartY = getPageContentStartPx(geo, nextPage);
          const spacerPx = Math.max(0, Math.ceil(nextStartY - trTop));
          if (spacerPx > 0) {
            const colCount = Math.max(1, tr.children.length);
            const spacerRow = document.createElement('tr');
            spacerRow.setAttribute('data-jdi-preview-spacer', 'true');
            spacerRow.setAttribute('aria-hidden', 'true');
            spacerRow.className = 'jdi-live-table-spacer';
            const spacerTd = document.createElement('td');
            spacerTd.colSpan = colCount;
            spacerTd.style.height = `${spacerPx}px`;
            spacerTd.style.padding = '0';
            spacerTd.style.border = '0';
            spacerTd.style.background = 'transparent';
            spacerRow.appendChild(spacerTd);
            tr.parentNode?.insertBefore(spacerRow, tr);
          }
          currentPage = nextPage;
        }
      }
      continue;
    }

    // Paragraphs & Blockquotes: natural line-level splitting across page boundaries
    if ((tag === 'P' || tag === 'BLOCKQUOTE') && absBottom > pageMaxY + 1) {
      const blockH = Math.max(1, absBottom - absTop);
      const remainingOnPage = pageMaxY - absTop;
      // Push short orphan paragraphs cleanly if fewer than ~28px fits; otherwise split at exact line wrap!
      if (!isAtTop && (remainingOnPage < 28 || (blockH <= 72 && remainingOnPage < blockH))) {
        currentPage = pushBlockToNextPage(block, absTop);
      } else {
        currentPage = splitPreviewBlockAtPageBoundaries(block, containerTop, scale, geo, currentPage);
      }
      continue;
    }

    // Atomic fallback (images, divs, etc.)
    if (absBottom > pageMaxY + 1 && !isAtTop) {
      currentPage = pushBlockToNextPage(block, absTop);
      containerTop = getContainerTop();
      rect = block.getBoundingClientRect();
      absBottom = geo.page1ContentTopPx + (rect.bottom - containerTop) / scale;
    }

    while (absBottom > getPageContentMaxPx(geo, currentPage) + 1 && currentPage < MAX_PAGINATION_PAGES) {
      currentPage += 1;
    }
  }

  if (forceBreakOnNextBlock && currentPage < MAX_PAGINATION_PAGES) {
    currentPage += 1;
  }

  return { totalPages: Math.max(1, currentPage) };
}
