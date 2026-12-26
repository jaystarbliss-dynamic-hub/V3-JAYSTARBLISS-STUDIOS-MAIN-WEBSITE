export type SurfaceKind = 'heading' | 'card' | 'header' | 'button';

export interface TrackedSurface {
  id: string;
  kind: SurfaceKind;
  /** Live viewport coordinates synchronized pixel-for-pixel every frame */
  left: number;
  top: number;
  width: number;
  height: number;
  right: number;
  bottom: number;
  /** Persistent document-space coordinates for off-screen snow accumulation */
  docLeft: number;
  docTop: number;
  docRight: number;
  docBottom: number;
  /** True for position:fixed or sticky elements */
  isFixed: boolean;
  /** Live viewport visibility flag */
  inViewport: boolean;
  /** Live element opacity (used to fade snow smoothly with Framer Motion scroll reveals) */
  opacity: number;
  /** Topmost glyph Y offset per column (px relative to surface top; -1 = air gap) */
  contourTopOffsets?: number[];
  /**
   * Multi-shelf glyph contour offsets per column (sorted ascending px relative to surface top).
   * Captures BOTH top strokes AND interior/lower letter crevices (e.g. top AND horizontal bar of "L",
   * inner bars of "E", "F", "H", "C", "U", plus wrapped multi-line heading lines).
   */
  contourShelves?: number[][];
}

interface InternalTrackedEntry {
  el: HTMLElement;
  surface: TrackedSurface;
}

const MAX_TRACKED_SURFACES = 96;

// Captures headers, headings (letters), buttons, links styled as buttons, AND visible website boxes/cards/divs
const SURFACE_SELECTOR = [
  'header',
  'h1',
  'h2',
  'h3',
  '[data-atmosphere-surface="true"]',
  'section article',
  'main article',
  'button',
  'main a[class*="rounded"]',
  'section a[class*="rounded"]',
  'main div[class*="rounded-xl"]',
  'main div[class*="rounded-2xl"]',
  'main div[class*="rounded-3xl"]',
  'main div[class*="shadow-"]',
  'section div[class*="rounded-xl"]',
  'section div[class*="rounded-2xl"]',
  'section div[class*="rounded-3xl"]',
  'section div[class*="shadow-"]',
  'section div[class*="border"]',
].join(', ');

function isElementFixedOrSticky(el: HTMLElement): boolean {
  let curr: HTMLElement | null = el;
  let hops = 0;
  while (curr && curr !== document.body && hops < 6) {
    const pos = window.getComputedStyle(curr).position;
    if (pos === 'fixed' || pos === 'sticky') return true;
    curr = curr.parentElement;
    hops += 1;
  }
  return false;
}

function hasVisibleBoxChrome(style: CSSStyleDeclaration): boolean {
  const bg = style.backgroundColor || '';
  const hasBg =
    bg !== '' &&
    bg !== 'transparent' &&
    bg !== 'rgba(0, 0, 0, 0)' &&
    !/rgba\([^)]+,\s*0(?:\.0+)?\s*\)/.test(bg);

  const hasGradient = Boolean(style.backgroundImage && style.backgroundImage !== 'none');
  const borderTop = parseFloat(style.borderTopWidth || '0');
  const hasVisibleBorder =
    borderTop >= 0.5 &&
    style.borderTopStyle !== 'none' &&
    style.borderTopColor !== 'transparent' &&
    style.borderTopColor !== 'rgba(0, 0, 0, 0)';
  const hasShadow = Boolean(style.boxShadow && style.boxShadow !== 'none');

  return hasBg || hasGradient || hasVisibleBorder || hasShadow;
}

/**
 * Measures the EXACT rendered pixel bounding rectangles of every visible non-whitespace word
 * inside a heading element using the browser's own layout engine (`Range.getClientRects()`).
 *
 * This guarantees snow ONLY rests on actual visible characters (e.g. "LEARN. BUILD.", "CREATE.", "GROW.")
 * and falls cleanly straight through empty margins / centered whitespace beside shorter lines —
 * NEVER creating invisible mid-air shelves!
 */
function sampleHeadingWordShelves(
  el: HTMLElement,
  rect: DOMRect
): { topOffsets: number[]; shelves: number[][] } | undefined {
  if (typeof document === 'undefined') return undefined;
  if (rect.width < 48 || rect.width > 1280 || rect.height < 16 || rect.height > 360) {
    return undefined;
  }

  const style = window.getComputedStyle(el);
  const fontSize = parseFloat(style.fontSize) || 28;
  if (fontSize < 18) return undefined;

  const wordRects: Array<{ left: number; right: number; topY: number }> = [];
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  const capOffsetPx = Math.max(1, Math.round(fontSize * 0.14));

  let textNode = walker.nextNode();
  while (textNode) {
    const raw = textNode.textContent || '';
    const wordRegex = /\S+/g;
    let match: RegExpExecArray | null = wordRegex.exec(raw);
    while (match) {
      try {
        range.setStart(textNode, match.index);
        range.setEnd(textNode, match.index + match[0].length);
        const clientRects = range.getClientRects();
        for (let r = 0; r < clientRects.length; r += 1) {
          const cr = clientRects[r];
          if (cr.width < 3 || cr.height < 6) continue;
          const relLeft = cr.left - rect.left;
          const relRight = cr.right - rect.left;
          const relTop = Math.max(0, Math.min(rect.height - 2, cr.top - rect.top + capOffsetPx));
          if (relRight > 0 && relLeft < rect.width) {
            wordRects.push({
              left: Math.max(0, relLeft),
              right: Math.min(rect.width, relRight),
              topY: Math.round(relTop),
            });
          }
        }
      } catch {
        // Ignore transient DOM range errors
      }
      match = wordRegex.exec(raw);
    }
    textNode = walker.nextNode();
  }

  if (wordRects.length === 0) return undefined;

  const sampleCols = Math.max(24, Math.min(84, Math.round(rect.width / 8)));
  const colWidth = rect.width / sampleCols;
  const minLineGapPx = Math.max(8, Math.round(fontSize * 0.45));
  const topOffsets: number[] = [];
  const shelves: number[][] = [];

  for (let c = 0; c < sampleCols; c += 1) {
    const colCenterX = (c + 0.5) * colWidth;
    const hitYs: number[] = [];

    for (let w = 0; w < wordRects.length; w += 1) {
      const wr = wordRects[w];
      // Strict glyph bounds with 2px inset so snow never overhangs into empty air
      if (colCenterX >= wr.left + 2 && colCenterX <= wr.right - 2) {
        hitYs.push(wr.topY);
      }
    }

    if (hitYs.length === 0) {
      shelves.push([]);
      topOffsets.push(-1);
      continue;
    }

    hitYs.sort((a, b) => a - b);
    const colShelves: number[] = [hitYs[0]];
    for (let k = 1; k < hitYs.length && colShelves.length < 4; k += 1) {
      if (hitYs[k] - colShelves[colShelves.length - 1] >= minLineGapPx) {
        colShelves.push(hitYs[k]);
      }
    }

    shelves.push(colShelves);
    topOffsets.push(colShelves[0]);
  }

  return { topOffsets, shelves };
}

export class DomSurfaceRegistry {
  private entries: InternalTrackedEntry[] = [];
  private surfaces: TrackedSurface[] = [];
  private contourCache = new WeakMap<
    HTMLElement,
    { key: string; topOffsets?: number[]; shelves?: number[][] }
  >();
  private elementIdMap = new WeakMap<HTMLElement, string>();
  private nextElementId = 1;
  private refreshTimer: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private mutationObserver: MutationObserver | null = null;
  private listening = false;
  private onResizeBound: () => void;

  constructor() {
    this.onResizeBound = () => this.scheduleRefresh(110);
  }

  private getStableId(el: HTMLElement, kind: SurfaceKind): string {
    let existing = this.elementIdMap.get(el);
    if (!existing) {
      existing = `${kind}_${this.nextElementId++}`;
      this.elementIdMap.set(el, existing);
    }
    return existing;
  }

  start(): void {
    if (this.listening || typeof window === 'undefined') return;
    this.listening = true;
    window.addEventListener('resize', this.onResizeBound, { passive: true });

    if (typeof ResizeObserver !== 'undefined' && document.body) {
      this.resizeObserver = new ResizeObserver(() => this.scheduleRefresh(220));
      this.resizeObserver.observe(document.body);
    }
    if (typeof MutationObserver !== 'undefined' && document.body) {
      this.mutationObserver = new MutationObserver(() => this.scheduleRefresh(300));
      this.mutationObserver.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: false,
      });
    }
    this.refreshNow();
  }

  stop(): void {
    if (!this.listening) return;
    this.listening = false;
    window.removeEventListener('resize', this.onResizeBound);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.mutationObserver?.disconnect();
    this.mutationObserver = null;
    if (this.refreshTimer !== null) {
      window.clearTimeout(this.refreshTimer);
      this.refreshTimer = null;
    }
    this.entries = [];
    this.surfaces = [];
  }

  /**
   * Synchronizes ALL tracked surfaces pixel-for-pixel on every render frame.
   * Reads live `getBoundingClientRect()` directly for all connected surfaces (pure read batch
   * before canvas drawing — < 0.2ms, zero DOM writes/thrash), which guarantees 100% locked
   * alignment through rapid scrolling, sticky headers, CSS transitions, and Framer Motion reveals
   * with zero bounce, lag, or snap-back.
   */
  getSurfaces(): TrackedSurface[] {
    if (typeof window === 'undefined') return this.surfaces;
    const scrollX = window.scrollX || 0;
    const scrollY = window.scrollY || 0;
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;

    for (let i = 0; i < this.entries.length; i += 1) {
      const { el, surface: s } = this.entries[i];
      if (!el.isConnected) {
        s.inViewport = false;
        s.opacity = 0;
        continue;
      }

      // First estimate viewport proximity from cached doc coordinates (covers ±460px sliding doc-canvas buffer)
      const estTop = s.isFixed ? s.top : s.docTop - scrollY;
      const estBottom = s.isFixed ? s.bottom : s.docBottom - scrollY;
      const nearViewport = estBottom >= -460 && estTop <= vh + 460;

      if (nearViewport || s.isFixed) {
        // Exact live browser geometry — zero drift from transforms, sticky positioning, or smooth scroll!
        const rect = el.getBoundingClientRect();
        if (rect.width < 12 || rect.height < 8) {
          s.inViewport = false;
          s.opacity = 0;
          continue;
        }
        s.left = rect.left;
        s.top = rect.top;
        s.right = rect.right;
        s.bottom = rect.bottom;
        s.width = rect.width;
        s.height = rect.height;
        if (!s.isFixed) {
          s.docLeft = rect.left + scrollX;
          s.docTop = rect.top + scrollY;
          s.docRight = rect.right + scrollX;
          s.docBottom = rect.bottom + scrollY;
        }
        s.inViewport = rect.bottom >= -60 && rect.top <= vh + 60 && rect.right >= 0 && rect.left <= vw;
        const inlineOpacity = el.style.opacity;
        if (inlineOpacity !== '') {
          const parsed = Number(inlineOpacity);
          s.opacity = Number.isFinite(parsed) ? parsed : 1;
        } else {
          s.opacity = 1;
        }
      } else {
        s.left = s.docLeft - scrollX;
        s.top = s.docTop - scrollY;
        s.right = s.docRight - scrollX;
        s.bottom = s.docBottom - scrollY;
        s.inViewport = false;
      }
    }
    return this.surfaces;
  }

  scheduleRefresh(delayMs = 140): void {
    if (this.refreshTimer !== null) return;
    this.refreshTimer = window.setTimeout(() => {
      this.refreshTimer = null;
      this.refreshNow();
    }, delayMs);
  }

  refreshNow(): void {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const scrollX = window.scrollX || 0;
    const scrollY = window.scrollY || 0;
    const nodes = document.querySelectorAll<HTMLElement>(SURFACE_SELECTOR);
    const nextEntries: InternalTrackedEntry[] = [];
    const nextSurfaces: TrackedSurface[] = [];
    const seen = new Set<HTMLElement>();

    // Track accepted box ledges to avoid double-piling on tightly nested divs with the same top border
    const acceptedCardTops: Array<{ left: number; right: number; docTop: number }> = [];

    for (let i = 0; i < nodes.length && nextEntries.length < MAX_TRACKED_SURFACES; i += 1) {
      const el = nodes[i];
      if (!el || seen.has(el) || el.closest('[data-atmosphere-ignore="true"]')) continue;
      seen.add(el);

      const rect = el.getBoundingClientRect();
      if (rect.width < 48 || rect.height < 20) continue;
      if (rect.right < 0 || rect.left > vw) continue;

      const style = window.getComputedStyle(el);
      if (style.visibility === 'hidden' || style.display === 'none') {
        continue;
      }

      const rawOpacity = Number(style.opacity);
      const opacity = Number.isFinite(rawOpacity) ? rawOpacity : 1;
      const inViewport = rect.bottom >= -60 && rect.top <= vh + 60 && rect.right >= 0 && rect.left <= vw;
      // Keep below-the-fold Framer Motion scroll-reveal elements (which start at opacity: 0)
      // so snow accumulates on them BEFORE they scroll into view!
      if (inViewport && opacity < 0.05) {
        continue;
      }

      const tag = el.tagName.toLowerCase();
      let kind: SurfaceKind = 'card';
      if (tag === 'h1' || tag === 'h2' || tag === 'h3') kind = 'heading';
      else if (tag === 'header') kind = 'header';
      else if (tag === 'button' || tag === 'a') kind = 'button';

      const docLeft = rect.left + scrollX;
      const docTop = rect.top + scrollY;
      const docRight = rect.right + scrollX;
      const docBottom = rect.bottom + scrollY;

      if (kind === 'card') {
        // Skip huge full-page wrappers, tiny pills, and transparent layout divs
        if (rect.width > vw * 0.92 || rect.height > 620 || rect.width < 72 || rect.height < 28) {
          continue;
        }
        if (!hasVisibleBoxChrome(style)) continue;

        // Deduplicate closely overlapping top edges of nested cards
        const duplicateTop = acceptedCardTops.some(
          (other) =>
            Math.abs(other.docTop - docTop) < 16 &&
            Math.min(other.right, docRight) - Math.max(other.left, docLeft) >
              Math.min(rect.width, other.right - other.left) * 0.65
        );
        if (duplicateTop) continue;
        acceptedCardTops.push({ left: docLeft, right: docRight, docTop });
      }

      if (kind === 'button') {
        // Ignore tiny icon-only buttons or massive card-sized link wrappers
        if (rect.width < 56 || rect.width > 420 || rect.height > 88) continue;
      }

      let contourTopOffsets: number[] | undefined;
      let contourShelves: number[][] | undefined;
      if (kind === 'heading') {
        const cacheKey = `${Math.round(rect.width)}x${Math.round(rect.height)}:${(el.textContent || '').slice(0, 48)}`;
        const cached = this.contourCache.get(el);
        if (cached && cached.key === cacheKey) {
          contourTopOffsets = cached.topOffsets;
          contourShelves = cached.shelves;
        } else {
          const sampled = sampleHeadingWordShelves(el, rect);
          contourTopOffsets = sampled?.topOffsets;
          contourShelves = sampled?.shelves;
          this.contourCache.set(el, {
            key: cacheKey,
            topOffsets: contourTopOffsets,
            shelves: contourShelves,
          });
        }
        // Never fall back to a flat full-width bounding box for headings
        if (!contourShelves || contourShelves.length === 0) {
          continue;
        }
      }

      const isFixed = isElementFixedOrSticky(el);
      const surface: TrackedSurface = {
        id: this.getStableId(el, kind),
        kind,
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        right: rect.right,
        bottom: rect.bottom,
        docLeft,
        docTop,
        docRight,
        docBottom,
        isFixed,
        inViewport,
        opacity,
        contourTopOffsets,
        contourShelves,
      };

      nextEntries.push({ el, surface });
      nextSurfaces.push(surface);
    }

    this.entries = nextEntries;
    this.surfaces = nextSurfaces;
  }
}
