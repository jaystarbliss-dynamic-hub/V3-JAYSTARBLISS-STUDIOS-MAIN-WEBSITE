import { Extension, Node, mergeAttributes } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { sanitizeDocumentHtml } from './documentTemplates';
import {
  getPageContentMaxPx,
  getPageContentStartPx,
  getPageIndexForContentY,
  resolvePageGeometry,
  type PageGeometry,
  type PageLayoutConfig,
} from './paginationEngine';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    manualPageBreak: {
      insertPageBreak: () => ReturnType;
    };
    paragraphIndent: {
      increaseIndent: () => ReturnType;
      decreaseIndent: () => ReturnType;
    };
  }
}

/* ============================================================================
 * 1. MANUAL PAGE BREAK / HORIZONTAL RULE EXTENSION
 * Preserves `data-page-break="true"` faithfully across parse, render, undo/redo,
 * save, preview, PDF export, and DOCX export.
 * ============================================================================ */

export const ManualPageBreak = Node.create({
  name: 'horizontalRule',
  group: 'block',
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      pageBreak: {
        default: false,
        parseHTML: (element) => element.getAttribute('data-page-break') === 'true',
        renderHTML: (attributes) => {
          if (!attributes.pageBreak) return {};
          return { 'data-page-break': 'true' };
        },
      },
    };
  },

  parseHTML() {
    return [{ tag: 'hr' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['hr', mergeAttributes(HTMLAttributes)];
  },

  addCommands() {
    return {
      setHorizontalRule:
        () =>
        ({ chain }) => {
          return chain()
            .insertContent({ type: this.name, attrs: { pageBreak: false } })
            .run();
        },
      insertPageBreak:
        () =>
        ({ chain }) => {
          return chain()
            .insertContent([
              { type: this.name, attrs: { pageBreak: true } },
              { type: 'paragraph' },
            ])
            .focus()
            .run();
        },
    };
  },
});

/* ============================================================================
 * 2. PARAGRAPH INDENT EXTENSION
 * Supports Word-like Increase / Decrease Indent on paragraphs & headings.
 * ============================================================================ */

const MAX_INDENT_LEVEL = 6;
const INDENT_STEP_PX = 24;

export const ParagraphIndent = Extension.create({
  name: 'paragraphIndent',

  addGlobalAttributes() {
    return [
      {
        types: ['paragraph', 'heading'],
        attributes: {
          indent: {
            default: 0,
            parseHTML: (element) => {
              const attr = Number(element.getAttribute('data-indent') || 0);
              if (attr > 0) return Math.min(MAX_INDENT_LEVEL, attr);
              const ml = parseInt(element.style.marginLeft || '0', 10);
              if (ml > 0) {
                return Math.min(MAX_INDENT_LEVEL, Math.round(ml / INDENT_STEP_PX));
              }
              return 0;
            },
            renderHTML: (attributes) => {
              const level = Number(attributes.indent || 0);
              if (!level || level <= 0) return {};
              return {
                'data-indent': String(level),
                style: `margin-left: ${level * INDENT_STEP_PX}px;`,
              };
            },
          },
        },
      },
    ];
  },

  addCommands() {
    return {
      increaseIndent:
        () =>
        ({ state, tr, dispatch }) => {
          const { from, to } = state.selection;
          let changed = false;
          state.doc.nodesBetween(from, to, (node, pos) => {
            if (node.type.name === 'paragraph' || node.type.name === 'heading') {
              const current = Number(node.attrs.indent || 0);
              const next = Math.min(MAX_INDENT_LEVEL, current + 1);
              if (next !== current) {
                tr.setNodeMarkup(pos, undefined, { ...node.attrs, indent: next });
                changed = true;
              }
            }
          });
          if (changed && dispatch) dispatch(tr);
          return changed;
        },
      decreaseIndent:
        () =>
        ({ state, tr, dispatch }) => {
          const { from, to } = state.selection;
          let changed = false;
          state.doc.nodesBetween(from, to, (node, pos) => {
            if (node.type.name === 'paragraph' || node.type.name === 'heading') {
              const current = Number(node.attrs.indent || 0);
              const next = Math.max(0, current - 1);
              if (next !== current) {
                tr.setNodeMarkup(pos, undefined, { ...node.attrs, indent: next });
                changed = true;
              }
            }
          });
          if (changed && dispatch) dispatch(tr);
          return changed;
        },
    };
  },
});

/* ============================================================================
 * 3. PASTE SANITIZER (MS Word / Google Docs / Web Clipboard Normalization)
 * ============================================================================ */

export function sanitizePastedHtml(rawHtml: string): string {
  if (!rawHtml || typeof rawHtml !== 'string') return '';
  const cleaned = rawHtml
    // Remove Word/Office conditional comments, style/meta/xml blocks
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(style|script|meta|link|xml|title)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<\/?(?:o|w|m|v):[^>]*>/gi, '')
    // Strip mso-* inline style properties and problematic absolute/fixed positioning
    .replace(/mso-[a-z-]+\s*:[^;"']+;?/gi, '')
    .replace(/position\s*:\s*(?:fixed|absolute|sticky)\s*;?/gi, '')
    .replace(/z-index\s*:\s*[^;"']+;?/gi, '')
    // Strip background colors copied from dark web pages
    .replace(/background(?:-color)?\s*:\s*(?:rgb\(\s*(?:0|1[0-9]|2[0-9]|3[0-9])\s*,|#[0-3][0-9a-f]{5}|black)[^;"']*;?/gi, '')
    // Convert empty Word paragraphs cleanly
    .replace(/<p[^>]*>\s*(&nbsp;|\u00A0)\s*<\/p>/gi, '<p></p>');

  return sanitizeDocumentHtml(cleaned);
}

/* ============================================================================
 * 4. LIVE PROSEMIRROR PAGINATION PLUGIN (Non-Destructive Decoration Layer)
 * ============================================================================ */

export interface LivePaginationMetrics {
  totalPages: number;
  activePage: number;
}

export interface LivePaginationOptions {
  getLayoutConfig: () => PageLayoutConfig;
  isPointerSelecting: () => boolean;
  onMetricsChange: (metrics: LivePaginationMetrics) => void;
}

interface PaginationPluginState {
  decorations: DecorationSet;
  signature: string;
  totalPages: number;
  activePage: number;
}

export const livePaginationPluginKey = new PluginKey<PaginationPluginState>('jdiLivePagination');

const HEADING_KEEP_WITH_NEXT_PX = 46;
const TOP_TOLERANCE_PX = 6;
const MAX_PAGES = 100;

function createBlockSpacerDom(spacerPx: number, targetPage: number, inline = false): HTMLElement {
  const el = document.createElement(inline ? 'span' : 'div');
  el.className = inline
    ? 'jdi-live-page-spacer jdi-live-inline-spacer'
    : 'jdi-live-page-spacer jdi-live-block-spacer';
  el.setAttribute('contenteditable', 'false');
  el.setAttribute('aria-hidden', 'true');
  el.setAttribute('data-jdi-spacer-px', String(spacerPx));
  el.setAttribute('data-jdi-target-page', String(targetPage));
  el.style.display = 'block';
  el.style.height = `${spacerPx}px`;
  el.style.width = '100%';
  el.style.pointerEvents = 'none';
  el.style.userSelect = 'none';
  el.style.margin = '0';
  el.style.padding = '0';
  return el;
}

function createTableRowSpacerDom(spacerPx: number, colCount: number, targetPage: number): HTMLElement {
  const tr = document.createElement('tr');
  tr.className = 'jdi-live-table-spacer';
  tr.setAttribute('contenteditable', 'false');
  tr.setAttribute('aria-hidden', 'true');
  tr.setAttribute('data-jdi-spacer-px', String(spacerPx));
  tr.setAttribute('data-jdi-target-page', String(targetPage));
  tr.style.pointerEvents = 'none';
  tr.style.userSelect = 'none';

  const td = document.createElement('td');
  td.colSpan = Math.max(1, colCount);
  td.style.height = `${spacerPx}px`;
  td.style.padding = '0';
  td.style.border = '0';
  td.style.background = 'transparent';
  td.style.pointerEvents = 'none';
  td.style.userSelect = 'none';
  tr.appendChild(td);
  return tr;
}

/**
 * Computes normalized scale of `.ProseMirror` (accounts for CSS zoom transform).
 */
function getEditorScale(dom: HTMLElement, geo: PageGeometry): number {
  const rect = dom.getBoundingClientRect();
  if (!rect.width || !geo.contentWidthPx) return 1;
  const ratio = rect.width / geo.contentWidthPx;
  return ratio > 0.3 && ratio < 3 ? ratio : 1;
}

/**
 * Computes total height of existing live pagination spacers inside `root` that appear
 * visually above `viewportY` (excluding spacers inside `excludeEl` if needed).
 * This allows measuring natural document positions WITHOUT ever removing/flashing spacers!
 */
interface ExistingSpacerEntry {
  top: number;
  bottom: number;
  heightPx: number;
}

function collectExistingSpacers(root: HTMLElement): ExistingSpacerEntry[] {
  const list: ExistingSpacerEntry[] = [];
  const spacerNodes = root.querySelectorAll<HTMLElement>('[data-jdi-spacer-px], [data-jdi-node-push-px]');
  spacerNodes.forEach((el) => {
    const spacerAttr = Number(el.getAttribute('data-jdi-spacer-px') || 0);
    const pushAttr = Number(el.getAttribute('data-jdi-node-push-px') || 0);
    const rect = el.getBoundingClientRect();
    if (spacerAttr > 0) {
      list.push({ top: rect.top, bottom: rect.bottom, heightPx: spacerAttr });
    } else if (pushAttr > 0) {
      // margin-top on a node sits immediately above rect.top
      list.push({ top: rect.top - pushAttr, bottom: rect.top, heightPx: pushAttr });
    }
  });
  list.sort((a, b) => a.top - b.top);
  return list;
}

function sumSpacersAbove(spacers: ExistingSpacerEntry[], viewportY: number): number {
  let sum = 0;
  for (let i = 0; i < spacers.length; i++) {
    if (spacers[i].bottom <= viewportY + 1.5) {
      sum += spacers[i].heightPx;
    } else {
      break;
    }
  }
  return sum;
}

function sumSpacersInside(
  spacers: ExistingSpacerEntry[],
  topY: number,
  bottomY: number
): number {
  let sum = 0;
  for (let i = 0; i < spacers.length; i++) {
    if (spacers[i].top >= topY - 1.5 && spacers[i].bottom <= bottomY + 1.5) {
      sum += spacers[i].heightPx;
    }
  }
  return sum;
}

/**
 * Uses binary search over ProseMirror `view.coordsAtPos(pos)` inside a textblock
 * `[contentStart, contentEnd]` to compute exact intra-paragraph line-wrap breaks
 * so long paragraphs flow smoothly across multiple pages.
 */
function computeInlineSplitsForTextBlock(
  view: EditorView,
  contentStart: number,
  contentEnd: number,
  blockStartAbsY: number,
  blockNaturalTopViewport: number,
  blockNaturalHeightPx: number,
  containerTopViewport: number,
  scale: number,
  existingSpacers: ExistingSpacerEntry[],
  geo: PageGeometry,
  startPage: number
): {
  splits: Array<{ pos: number; spacerPx: number; targetPage: number }>;
  endPage: number;
  endAbsY: number;
} {
  const splits: Array<{ pos: number; spacerPx: number; targetPage: number }> = [];
  let currentPage = startPage;
  let cumulativeInlineSpacerPx = 0;
  let searchFrom = contentStart;

  if (contentEnd <= contentStart + 1) {
    return { splits, endPage: currentPage, endAbsY: blockStartAbsY + blockNaturalHeightPx };
  }

  const naturalOffsetInBlock = (pos: number): { top: number; bottom: number } | null => {
    try {
      const c = view.coordsAtPos(pos);
      const preceding = sumSpacersAbove(existingSpacers, c.top);
      const natTop = (c.top - containerTopViewport) / scale - preceding - blockNaturalTopViewport;
      const natBottom =
        (c.bottom - containerTopViewport) / scale - preceding - blockNaturalTopViewport;
      return { top: Math.max(0, natTop), bottom: Math.max(0, natBottom) };
    } catch {
      return null;
    }
  };

  let guard = 0;
  while (guard < 25 && currentPage < MAX_PAGES) {
    guard += 1;
    const pageMaxY = getPageContentMaxPx(geo, currentPage);
    const totalProjectedBottom =
      blockStartAbsY + blockNaturalHeightPx + cumulativeInlineSpacerPx;

    if (totalProjectedBottom <= pageMaxY + 1) {
      break;
    }

    // Remaining vertical natural offset allowed on currentPage
    const maxAllowedNaturalBottom = pageMaxY - blockStartAbsY - cumulativeInlineSpacerPx;

    // Binary search smallest pos in [searchFrom, contentEnd] whose natural bottom exceeds maxAllowedNaturalBottom
    let lo = searchFrom;
    let hi = contentEnd;
    let firstOverflowPos = -1;

    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const box = naturalOffsetInBlock(mid);
      if (!box) break;
      if (box.bottom > maxAllowedNaturalBottom + 1) {
        firstOverflowPos = mid;
        hi = mid - 1;
      } else {
        lo = mid + 1;
      }
    }

    if (firstOverflowPos <= searchFrom) {
      break;
    }

    // Step backward to the exact first character of that wrapped visual line
    const overflowBox = naturalOffsetInBlock(firstOverflowPos);
    if (!overflowBox) break;

    let lineStartPos = firstOverflowPos;
    while (lineStartPos > searchFrom) {
      const prevBox = naturalOffsetInBlock(lineStartPos - 1);
      if (prevBox && Math.abs(prevBox.top - overflowBox.top) <= 3) {
        lineStartPos -= 1;
      } else {
        break;
      }
    }

    if (lineStartPos <= searchFrom) {
      break;
    }

    const lineStartBox = naturalOffsetInBlock(lineStartPos) || overflowBox;
    const lineAbsTop = blockStartAbsY + lineStartBox.top + cumulativeInlineSpacerPx;
    const nextPage = Math.min(MAX_PAGES, currentPage + 1);
    const nextStartY = getPageContentStartPx(geo, nextPage);
    const spacerPx = Math.max(0, Math.ceil(nextStartY - lineAbsTop));

    if (spacerPx > 0) {
      splits.push({ pos: lineStartPos, spacerPx, targetPage: nextPage });
      cumulativeInlineSpacerPx += spacerPx;
    }

    currentPage = nextPage;
    searchFrom = lineStartPos + 1;
  }

  return {
    splits,
    endPage: currentPage,
    endAbsY: blockStartAbsY + blockNaturalHeightPx + cumulativeInlineSpacerPx,
  };
}

/**
 * Computes a complete ProseMirror DecorationSet for the current document & layout.
 */
function computeLivePaginationDecorations(
  view: EditorView,
  geo: PageGeometry
): {
  decorations: DecorationSet;
  signature: string;
  totalPages: number;
  activePage: number;
} {
  const dom = view.dom as HTMLElement;
  const doc = view.state.doc;

  if (!dom || !dom.isConnected || doc.childCount === 0) {
    return {
      decorations: DecorationSet.empty,
      signature: 'empty',
      totalPages: 1,
      activePage: 1,
    };
  }

  const scale = getEditorScale(dom, geo);
  const containerTopViewport = dom.getBoundingClientRect().top;
  const existingSpacers = collectExistingSpacers(dom);

  const decos: Decoration[] = [];
  const sigParts: string[] = [
    `${geo.paperSize}:${geo.orientation}:${geo.marginPreset}`,
  ];

  let currentPage = 1;
  let cursorY = getPageContentStartPx(geo, 1);
  let forceNextPage = false;

  const measureNaturalNodeBox = (
    pos: number
  ): {
    el: HTMLElement;
    naturalTopRel: number;
    naturalHeight: number;
    marginTop: number;
    marginBottom: number;
  } | null => {
    const rawDom = view.nodeDOM(pos);
    const el = rawDom instanceof HTMLElement ? rawDom : null;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const cs = window.getComputedStyle(el);
    const ownPush = Number(el.getAttribute('data-jdi-node-push-px') || 0);
    const marginTop = Math.max(0, (parseFloat(cs.marginTop || '0') || 0) - ownPush);
    const marginBottom = Math.max(0, parseFloat(cs.marginBottom || '0') || 0);
    const preceding = sumSpacersAbove(existingSpacers, rect.top);
    const inside = sumSpacersInside(existingSpacers, rect.top, rect.bottom);
    const naturalTopRel = Math.max(0, (rect.top - containerTopViewport) / scale - preceding);
    const naturalHeight = Math.max(1, rect.height / scale - inside);
    return { el, naturalTopRel, naturalHeight, marginTop, marginBottom };
  };

  const pushToNextPage = (fromY: number): { nextPage: number; nextStartY: number; spacerPx: number } => {
    const nextPage = Math.min(MAX_PAGES, currentPage + 1);
    const nextStartY = getPageContentStartPx(geo, nextPage);
    const spacerPx = Math.max(0, Math.ceil(nextStartY - fromY));
    return { nextPage, nextStartY, spacerPx };
  };

  // Collect top-level blocks so heading keep-with-next can peek at next block
  const topNodes: Array<{ node: typeof doc.firstChild & {}; pos: number }> = [];
  doc.forEach((node, offset) => {
    topNodes.push({ node, pos: offset });
  });

  for (let i = 0; i < topNodes.length; i++) {
    const { node, pos } = topNodes[i];
    const typeName = node.type.name;
    const box = measureNaturalNodeBox(pos);
    if (!box) continue;

    // Enforce printable image max-height so images never overflow a sheet
    if (typeName === 'image') {
      box.el.style.maxHeight = `${geo.subpagePrintableHeightPx - 16}px`;
    } else {
      box.el.querySelectorAll('img').forEach((img) => {
        (img as HTMLElement).style.maxHeight = `${geo.subpagePrintableHeightPx - 16}px`;
      });
    }

    const isManualBreak = typeName === 'horizontalRule' && Boolean(node.attrs.pageBreak);
    let pageStartY = getPageContentStartPx(geo, currentPage);
    let isAtTop = cursorY <= pageStartY + TOP_TOLERANCE_PX;

    // 1. Honor previous manual page break
    if (forceNextPage) {
      const { nextPage, nextStartY, spacerPx } = pushToNextPage(cursorY);
      if (spacerPx > 0) {
        decos.push(
          Decoration.widget(pos, () => createBlockSpacerDom(spacerPx, nextPage, false), {
            side: -1,
            ignoreSelection: true,
            key: `b-${pos}-${spacerPx}`,
          })
        );
        sigParts.push(`b:${pos}:${Math.round(spacerPx / 2)}`);
      }
      currentPage = nextPage;
      cursorY = nextStartY;
      pageStartY = nextStartY;
      isAtTop = true;
      forceNextPage = false;
    }

    // 2. Explicit manual page break HR
    if (isManualBreak) {
      const startY = cursorY + (isAtTop ? 0 : box.marginTop);
      cursorY = startY + box.naturalHeight + box.marginBottom;
      forceNextPage = true;
      continue;
    }

    const effectiveMarginTop = isAtTop ? 0 : box.marginTop;
    let blockStartY = cursorY + effectiveMarginTop;
    let pageMaxY = getPageContentMaxPx(geo, currentPage);

    // 3. Heading keep-with-next
    if (typeName === 'heading' && !isAtTop) {
      const nextEntry = topNodes[i + 1];
      const nextBox = nextEntry ? measureNaturalNodeBox(nextEntry.pos) : null;
      const keepMin = nextBox
        ? Math.min(nextBox.naturalHeight, HEADING_KEEP_WITH_NEXT_PX)
        : HEADING_KEEP_WITH_NEXT_PX;

      if (blockStartY + box.naturalHeight + box.marginBottom + keepMin > pageMaxY) {
        const { nextPage, nextStartY, spacerPx } = pushToNextPage(cursorY);
        if (spacerPx > 0) {
          decos.push(
            Decoration.widget(pos, () => createBlockSpacerDom(spacerPx, nextPage, false), {
              side: -1,
              ignoreSelection: true,
              key: `h-${pos}-${spacerPx}`,
            })
          );
          sigParts.push(`h:${pos}:${Math.round(spacerPx / 2)}`);
        }
        currentPage = nextPage;
        blockStartY = nextStartY;
        pageStartY = nextStartY;
        pageMaxY = getPageContentMaxPx(geo, currentPage);
        isAtTop = true;
      }
    }

    // 4. Lists (bulletList / orderedList): paginate per <li>
    if (typeName === 'bulletList' || typeName === 'orderedList') {
      let listCursorY = blockStartY;
      let childPos = pos + 1;
      for (let liIdx = 0; liIdx < node.childCount; liIdx++) {
        const liNode = node.child(liIdx);
        const liBox = measureNaturalNodeBox(childPos);
        if (liBox) {
          const liPageStartY = getPageContentStartPx(geo, currentPage);
          const liPageMaxY = getPageContentMaxPx(geo, currentPage);
          const liAtTop = listCursorY <= liPageStartY + TOP_TOLERANCE_PX;
          let liStartY = listCursorY + (liAtTop ? 0 : liBox.marginTop);

          if (liStartY + liBox.naturalHeight > liPageMaxY + 1) {
            if (
              !liAtTop &&
              liBox.naturalHeight < geo.subpagePrintableHeightPx * 0.45 &&
              currentPage < MAX_PAGES
            ) {
              const { nextPage, nextStartY, spacerPx } = pushToNextPage(listCursorY);
              if (spacerPx > 0) {
                decos.push(
                  Decoration.node(childPos, childPos + liNode.nodeSize, {
                    style: `margin-top: ${spacerPx}px;`,
                    'data-jdi-node-push-px': String(spacerPx),
                  })
                );
                sigParts.push(`li:${childPos}:${Math.round(spacerPx / 2)}`);
              }
              currentPage = nextPage;
              liStartY = nextStartY;
              listCursorY = liStartY + liBox.naturalHeight + liBox.marginBottom;
            } else {
              // Long list item: split its first textblock child across pages
              const firstParaPos = childPos + 1;
              const firstPara = liNode.firstChild;
              if (firstPara && firstPara.isTextblock) {
                const splitRes = computeInlineSplitsForTextBlock(
                  view,
                  firstParaPos + 1,
                  firstParaPos + firstPara.nodeSize - 1,
                  liStartY,
                  liBox.naturalTopRel,
                  liBox.naturalHeight,
                  containerTopViewport,
                  scale,
                  existingSpacers,
                  geo,
                  currentPage
                );
                for (const sp of splitRes.splits) {
                  decos.push(
                    Decoration.widget(
                      sp.pos,
                      () => createBlockSpacerDom(sp.spacerPx, sp.targetPage, true),
                      {
                        side: -1,
                        ignoreSelection: true,
                        key: `lis-${sp.pos}-${sp.spacerPx}`,
                      }
                    )
                  );
                  sigParts.push(`lis:${sp.pos}:${Math.round(sp.spacerPx / 2)}`);
                }
                currentPage = splitRes.endPage;
                listCursorY = splitRes.endAbsY + liBox.marginBottom;
              } else {
                listCursorY = liStartY + liBox.naturalHeight + liBox.marginBottom;
              }
            }
          } else {
            listCursorY = liStartY + liBox.naturalHeight + liBox.marginBottom;
          }
        }
        childPos += liNode.nodeSize;
      }
      cursorY = listCursorY + box.marginBottom;
      continue;
    }

    // 5. Tables: paginate per <tr> with borderless transparent gap spacer row
    if (typeName === 'table') {
      let tableCursorY = blockStartY;
      let rowPos = pos + 1;
      for (let rIdx = 0; rIdx < node.childCount; rIdx++) {
        const rowNode = node.child(rIdx);
        const rowBox = measureNaturalNodeBox(rowPos);
        if (rowBox) {
          const rowPageStartY = getPageContentStartPx(geo, currentPage);
          const rowPageMaxY = getPageContentMaxPx(geo, currentPage);
          const rowAtTop = tableCursorY <= rowPageStartY + TOP_TOLERANCE_PX;

          if (tableCursorY + rowBox.naturalHeight > rowPageMaxY + 1 && !rowAtTop && currentPage < MAX_PAGES) {
            const { nextPage, nextStartY, spacerPx } = pushToNextPage(tableCursorY);
            if (spacerPx > 0) {
              const colCount = Math.max(1, rowNode.childCount);
              decos.push(
                Decoration.widget(
                  rowPos,
                  () => createTableRowSpacerDom(spacerPx, colCount, nextPage),
                  {
                    side: -1,
                    ignoreSelection: true,
                    key: `tr-${rowPos}-${spacerPx}`,
                  }
                )
              );
              sigParts.push(`tr:${rowPos}:${Math.round(spacerPx / 2)}`);
            }
            currentPage = nextPage;
            tableCursorY = nextStartY + rowBox.naturalHeight;
          } else {
            tableCursorY += rowBox.naturalHeight;
          }
        }
        rowPos += rowNode.nodeSize;
      }
      cursorY = tableCursorY + box.marginBottom;
      continue;
    }

    // 6. Fits cleanly on current page
    if (blockStartY + box.naturalHeight <= pageMaxY + 1) {
      cursorY = blockStartY + box.naturalHeight + box.marginBottom;
      continue;
    }

    // 7. Paragraphs & Blockquotes: natural line-level splitting across page boundaries
    if (typeName === 'paragraph' || typeName === 'blockquote') {
      const remainingOnPage = pageMaxY - blockStartY;
      const shouldPushWhole =
        !isAtTop &&
        (remainingOnPage < 28 || (box.naturalHeight <= 72 && remainingOnPage < box.naturalHeight));

      if (shouldPushWhole && currentPage < MAX_PAGES) {
        const { nextPage, nextStartY, spacerPx } = pushToNextPage(cursorY);
        if (spacerPx > 0) {
          decos.push(
            Decoration.widget(pos, () => createBlockSpacerDom(spacerPx, nextPage, false), {
              side: -1,
              ignoreSelection: true,
              key: `p-${pos}-${spacerPx}`,
            })
          );
          sigParts.push(`p:${pos}:${Math.round(spacerPx / 2)}`);
        }
        currentPage = nextPage;
        blockStartY = nextStartY;
        pageMaxY = getPageContentMaxPx(geo, currentPage);
      }

      // If still taller than current page (long paragraph!), split at visual line boundaries
      if (blockStartY + box.naturalHeight > pageMaxY + 1) {
        let contentStart = pos + 1;
        let contentEnd = pos + node.nodeSize - 1;
        if (typeName === 'blockquote' && node.firstChild?.isTextblock) {
          contentStart = pos + 2;
          contentEnd = pos + 1 + node.firstChild.nodeSize - 1;
        }

        const splitRes = computeInlineSplitsForTextBlock(
          view,
          contentStart,
          contentEnd,
          blockStartY,
          box.naturalTopRel,
          box.naturalHeight,
          containerTopViewport,
          scale,
          existingSpacers,
          geo,
          currentPage
        );

        for (const sp of splitRes.splits) {
          decos.push(
            Decoration.widget(
              sp.pos,
              () => createBlockSpacerDom(sp.spacerPx, sp.targetPage, true),
              {
                side: -1,
                ignoreSelection: true,
                key: `ps-${sp.pos}-${sp.spacerPx}`,
              }
            )
          );
          sigParts.push(`ps:${sp.pos}:${Math.round(sp.spacerPx / 2)}`);
        }

        currentPage = splitRes.endPage;
        cursorY = splitRes.endAbsY + box.marginBottom;
        continue;
      }

      cursorY = blockStartY + box.naturalHeight + box.marginBottom;
      continue;
    }

    // 8. Atomic blocks (images, horizontal rules, code blocks, etc.)
    if (!isAtTop && currentPage < MAX_PAGES) {
      const { nextPage, nextStartY, spacerPx } = pushToNextPage(cursorY);
      if (spacerPx > 0) {
        decos.push(
          Decoration.widget(pos, () => createBlockSpacerDom(spacerPx, nextPage, false), {
            side: -1,
            ignoreSelection: true,
            key: `a-${pos}-${spacerPx}`,
          })
        );
        sigParts.push(`a:${pos}:${Math.round(spacerPx / 2)}`);
      }
      currentPage = nextPage;
      blockStartY = nextStartY;
    }

    cursorY = blockStartY + box.naturalHeight + box.marginBottom;
    while (cursorY > getPageContentMaxPx(geo, currentPage) + 1 && currentPage < MAX_PAGES) {
      currentPage += 1;
    }
  }

  if (forceNextPage && currentPage < MAX_PAGES) {
    currentPage += 1;
  }

  const totalPages = Math.max(1, currentPage);

  // Compute active page from caret position
  let activePage = 1;
  try {
    const caretPos = Math.min(doc.content.size, Math.max(0, view.state.selection.from));
    const caretCoords = view.coordsAtPos(caretPos);
    const caretAbsY = geo.page1ContentTopPx + (caretCoords.top - containerTopViewport) / scale;
    activePage = getPageIndexForContentY(geo, caretAbsY, totalPages);
  } catch {
    activePage = 1;
  }

  sigParts.push(`pages:${totalPages}`);

  return {
    decorations: DecorationSet.create(doc, decos),
    signature: sigParts.join('|'),
    totalPages,
    activePage,
  };
}

export const LivePaginationExtension = Extension.create<LivePaginationOptions>({
  name: 'jdiLivePagination',

  addOptions() {
    return {
      getLayoutConfig: () => ({ paperSize: 'A4', orientation: 'portrait', marginPreset: 'normal' }),
      isPointerSelecting: () => false,
      onMetricsChange: () => undefined,
    };
  },

  addProseMirrorPlugins() {
    const options = this.options;

    return [
      new Plugin<PaginationPluginState>({
        key: livePaginationPluginKey,

        state: {
          init: () => ({
            decorations: DecorationSet.empty,
            signature: '',
            totalPages: 1,
            activePage: 1,
          }),
          apply(tr, prev) {
            const meta = tr.getMeta(livePaginationPluginKey) as
              | Partial<PaginationPluginState>
              | undefined;
            if (meta) {
              return {
                decorations: meta.decorations ?? prev.decorations,
                signature: meta.signature ?? prev.signature,
                totalPages: meta.totalPages ?? prev.totalPages,
                activePage: meta.activePage ?? prev.activePage,
              };
            }
            if (tr.docChanged) {
              return {
                ...prev,
                decorations: prev.decorations.map(tr.mapping, tr.doc),
              };
            }
            return prev;
          },
        },

        props: {
          decorations(state) {
            return livePaginationPluginKey.getState(state)?.decorations ?? DecorationSet.empty;
          },
        },

        view(editorView) {
          let rafId: number | null = null;
          let destroyed = false;

          const runMeasurement = () => {
            rafId = null;
            if (destroyed || !editorView.dom.isConnected) return;
            // CRITICAL: Never reflow pagination decorations while the user is actively mouse-dragging a text selection!
            if (options.isPointerSelecting()) return;

            const geo = resolvePageGeometry(options.getLayoutConfig());
            const result = computeLivePaginationDecorations(editorView, geo);
            const current = livePaginationPluginKey.getState(editorView.state);

            if (
              !current ||
              current.signature !== result.signature ||
              current.totalPages !== result.totalPages ||
              current.activePage !== result.activePage
            ) {
              if (current?.signature !== result.signature) {
                const tr = editorView.state.tr.setMeta(livePaginationPluginKey, result);
                tr.setMeta('addToHistory', false);
                editorView.dispatch(tr);
              }
              options.onMetricsChange({
                totalPages: result.totalPages,
                activePage: result.activePage,
              });
            }
          };

          const schedule = () => {
            if (destroyed) return;
            if (rafId !== null) window.cancelAnimationFrame(rafId);
            rafId = window.requestAnimationFrame(runMeasurement);
          };

          // Initial run after first paint
          schedule();

          // Expose manual trigger via custom DOM event on editorView.dom
          const onForceReflow = () => schedule();
          editorView.dom.addEventListener('jdi-pagination-reflow', onForceReflow);

          return {
            update(view, prevState) {
              if (options.isPointerSelecting()) return;
              if (!view.state.doc.eq(prevState.doc)) {
                schedule();
              } else if (!view.state.selection.eq(prevState.selection)) {
                // Only update active page cheaply on selection move without disrupting decorations
                const geo = resolvePageGeometry(options.getLayoutConfig());
                const scale = getEditorScale(view.dom as HTMLElement, geo);
                const containerTop = view.dom.getBoundingClientRect().top;
                const current = livePaginationPluginKey.getState(view.state);
                const totalPages = current?.totalPages ?? 1;
                try {
                  const caretCoords = view.coordsAtPos(view.state.selection.from);
                  const caretAbsY =
                    geo.page1ContentTopPx + (caretCoords.top - containerTop) / scale;
                  const nextActivePage = getPageIndexForContentY(geo, caretAbsY, totalPages);
                  if (current && nextActivePage !== current.activePage) {
                    options.onMetricsChange({ totalPages, activePage: nextActivePage });
                  }
                } catch {
                  // Ignore transient coordinates during mount
                }
              }
            },
            destroy() {
              destroyed = true;
              if (rafId !== null) window.cancelAnimationFrame(rafId);
              editorView.dom.removeEventListener('jdi-pagination-reflow', onForceReflow);
            },
          };
        },
      }),
    ];
  },
});
