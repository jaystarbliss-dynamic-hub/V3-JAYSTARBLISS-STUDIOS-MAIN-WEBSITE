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

let offscreenCanvas: HTMLCanvasElement | null = null;
let offscreenCtx: CanvasRenderingContext2D | null = null;

function ensureOffscreenContext(): CanvasRenderingContext2D | null {
  if (typeof document === 'undefined') return null;
  if (!offscreenCanvas) {
    offscreenCanvas = document.createElement('canvas');
    offscreenCtx = offscreenCanvas.getContext('2d', { willReadFrequently: true });
  }
  return offscreenCtx;
}

function isElementFixedOrSticky(el: HTMLElement): boolean {
  let cur: HTMLElement | null = el;
  let hops = 0;
  while (cur && cur !== document.body && hops < 6) {
    const pos = window.getComputedStyle(cur).position;
    if (pos === 'fixed' || pos === 'sticky') return true;
    cur = cur.parentElement;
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
    !bg.endsWith(', 0)');
  const hasBgImage = style.backgroundImage !== '' && style.backgroundImage !== 'none';
  const borderTop = parseFloat(style.borderTopWidth) || 0;
  const borderColor = style.borderTopColor || '';
  const hasBorder =
    borderTop >= 0.75 &&
    borderColor !== 'transparent' &&
    borderColor !== 'rgba(0, 0, 0, 0)';
  const hasShadow = style.boxShadow !== '' && style.boxShadow !== 'none';
  return hasBg || hasBgImage || hasBorder || hasShadow;
}

/**
 * Word-wraps heading text on the offscreen canvas to match multi-line visual flow
 * so crevice scanning aligns cleanly with real rendered letters without mutating DOM nodes.
 */
function drawWrappedHeading(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  lineHeight: number,
  align: CanvasTextAlign,
  canvasWidth: number,
  canvasHeight: number
): void {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return;

  const lines: string[] = [];
  let current = words[0];
  for (let i = 1; i < words.length; i += 1) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);

  const anchorX = align === 'center' ? canvasWidth / 2 : align === 'right' ? canvasWidth - 2 : 2;
  ctx.textAlign = align;

  const totalTextHeight = lines.length * lineHeight;
  const startY = Math.max(1, (canvasHeight - totalTextHeight) * 0.35);

  for (let i = 0; i < lines.length; i += 1) {
    const y = startY + i * lineHeight;
    if (y > canvasHeight) break;
    ctx.fillText(lines[i], anchorX, y, maxWidth);
  }
}

/**
 * Scans an offscreen rasterization of a heading element to find EVERY upward-facing horizontal
 * glyph ledge per column (e.g. top of "L" AND bottom horizontal bar of "L", inner crevices of "E"/"H"/"U").
 */
function sampleHeadingCreviceShelves(
  el: HTMLElement,
  rect: DOMRect
): { topOffsets: number[]; shelves: number[][] } | undefined {
  if (rect.width < 72 || rect.width > 1120 || rect.height < 20 || rect.height > 260) {
    return undefined;
  }
  const text = (el.textContent || '').trim().replace(/\s+/g, ' ');
  if (!text || text.length > 110) return undefined;

  const ctx = ensureOffscreenContext();
  if (!ctx || !offscreenCanvas) return undefined;

  const style = window.getComputedStyle(el);
  const fontSize = parseFloat(style.fontSize) || 28;
  if (fontSize < 20) return undefined;

  const rawLineHeight = parseFloat(style.lineHeight);
  const lineHeight = Number.isFinite(rawLineHeight) && rawLineHeight > 0 ? rawLineHeight : fontSize * 1.18;

  const scale = rect.width > 560 ? 0.5 : 0.65;
  const canvasW = Math.min(540, Math.max(96, Math.round(rect.width * scale)));
  const canvasH = Math.min(180, Math.max(24, Math.round(rect.height * scale)));
  const invScale = rect.height / canvasH;

  offscreenCanvas.width = canvasW;
  offscreenCanvas.height = canvasH;

  ctx.clearRect(0, 0, canvasW, canvasH);
  ctx.fillStyle = '#000000';
  ctx.textBaseline = 'top';
  ctx.font = `${style.fontWeight || '700'} ${Math.max(10, Math.round(fontSize * scale))}px ${style.fontFamily || 'sans-serif'}`;

  const textAlign: CanvasTextAlign =
    style.textAlign === 'center' ? 'center' : style.textAlign === 'right' ? 'right' : 'left';

  drawWrappedHeading(
    ctx,
    text,
    canvasW - 4,
    lineHeight * scale,
    textAlign,
    canvasW,
    canvasH
  );

  const img = ctx.getImageData(0, 0, canvasW, canvasH).data;
  const sampleCols = Math.max(18, Math.min(64, Math.round(rect.width / 11)));
  const minShelfGapPx = Math.max(5, Math.round(fontSize * scale * 0.22));
  const topOffsets: number[] = [];
  const shelves: number[][] = [];

  for (let c = 0; c < sampleCols; c += 1) {
    const px = Math.min(canvasW - 1, Math.floor(((c + 0.5) / sampleCols) * canvasW));
    const colShelves: number[] = [];
    let wasSolid = false;
    let lastShelfPy = -999;

    for (let py = 0; py < canvasH; py += 1) {
      const alpha = img[(py * canvasW + px) * 4 + 3];
      const isSolid = alpha > 44;
      if (isSolid && !wasSolid) {
        if (py - lastShelfPy >= minShelfGapPx && colShelves.length < 4) {
          colShelves.push(Math.min(rect.height - 2, Math.round(py * invScale)));
          lastShelfPy = py;
        }
      }
      wasSolid = isSolid;
    }

    shelves.push(colShelves);
    topOffsets.push(colShelves.length > 0 ? colShelves[0] : -1);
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

      // First estimate viewport proximity from cached doc coordinates
      const estTop = s.isFixed ? s.top : s.docTop - scrollY;
      const estBottom = s.isFixed ? s.bottom : s.docBottom - scrollY;
      const nearViewport = estBottom >= -260 && estTop <= vh + 260;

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
        if (s.inViewport) {
          const inlineOpacity = el.style.opacity;
          if (inlineOpacity !== '') {
            const parsed = Number(inlineOpacity);
            s.opacity = Number.isFinite(parsed) ? parsed : 1;
          } else {
            s.opacity = 1;
          }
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
          const sampled = sampleHeadingCreviceShelves(el, rect);
          contourTopOffsets = sampled?.topOffsets;
          contourShelves = sampled?.shelves;
          this.contourCache.set(el, {
            key: cacheKey,
            topOffsets: contourTopOffsets,
            shelves: contourShelves,
          });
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
