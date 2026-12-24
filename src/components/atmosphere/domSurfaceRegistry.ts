/**
 * Reusable Cached DOM Surface & Glyph-Contour Registry for the Atmosphere Engine.
 *
 * Identifies visible headings, display titles, containers/cards, navigation bars,
 * and buttons WITHOUT mutating DOM text nodes or breaking layout.
 *
 * For large headings (>=24px), computes a real per-column glyph top-edge contour
 * using a cached offscreen Canvas mask so snow accumulates organically on letter tops
 * and falls cleanly through spaces between words.
 */

export type SurfaceKind = 'heading' | 'card' | 'button' | 'header';

export interface RegisteredSurface {
  /** Stable ID tied to the underlying DOM element (persists across scroll/resize) */
  id: string;
  kind: SurfaceKind;
  /** Viewport-relative bounding box */
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
  /** True for large display headings (e.g. hero h1/h2) */
  isHeroDisplay: boolean;
  /** Font size in px (for headings) */
  fontSize: number;
  /**
   * Optional per-column glyph contour top-edge offsets (px from `top`) for headings.
   * `contourOffsets[i]` is the Y offset below `top` where ink begins; `-1` means open gap (space between letters/words).
   */
  contourOffsets: Float32Array | null;
  /** Column width in px for each contour sample */
  contourStepPx: number;
  /** Corner radius hint for cards/buttons */
  borderRadius: number;
}

const CONTOUR_STEP_PX = 4;

interface GlyphProfileCacheEntry {
  offsets: Float32Array;
  width: number;
}

const glyphCache = new Map<string, GlyphProfileCacheEntry>();
let offscreenCanvas: HTMLCanvasElement | null = null;
let offscreenCtx: CanvasRenderingContext2D | null = null;

function getOffscreenCtx(): CanvasRenderingContext2D | null {
  if (typeof document === 'undefined') return null;
  if (!offscreenCanvas) {
    offscreenCanvas = document.createElement('canvas');
    offscreenCtx = offscreenCanvas.getContext('2d', { willReadFrequently: true });
  }
  return offscreenCtx;
}

/**
 * Computes a real glyph-level top contour profile for rendered heading text.
 * Samples every `CONTOUR_STEP_PX` pixels horizontally to find the top edge of each letter.
 * Spaces between letters/words return -1 so particles pass naturally through gaps.
 */
function sampleGlyphTopProfile(
  text: string,
  font: string,
  targetWidth: number,
  fontSize: number,
  textAlign: string
): Float32Array | null {
  const cleaned = text.replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!cleaned || targetWidth < 24 || fontSize < 22) return null;

  const sampleW = Math.min(900, Math.max(24, Math.round(targetWidth)));
  const cacheKey = `${font}|${sampleW}|${textAlign}|${cleaned}`;
  const cached = glyphCache.get(cacheKey);
  if (cached) return cached.offsets;

  const ctx = getOffscreenCtx();
  if (!ctx || !offscreenCanvas) return null;

  const sampleH = Math.min(180, Math.max(28, Math.ceil(fontSize * 1.45)));
  if (offscreenCanvas.width !== sampleW || offscreenCanvas.height !== sampleH) {
    offscreenCanvas.width = sampleW;
    offscreenCanvas.height = sampleH;
  }

  ctx.clearRect(0, 0, sampleW, sampleH);
  ctx.font = font;
  ctx.fillStyle = '#000000';
  ctx.textBaseline = 'top';

  let drawX = 0;
  if (textAlign === 'center') {
    ctx.textAlign = 'center';
    drawX = sampleW * 0.5;
  } else if (textAlign === 'right' || textAlign === 'end') {
    ctx.textAlign = 'right';
    drawX = sampleW;
  } else {
    ctx.textAlign = 'left';
    drawX = 0;
  }

  ctx.fillText(cleaned, drawX, Math.round(fontSize * 0.12), sampleW);

  const img = ctx.getImageData(0, 0, sampleW, sampleH).data;
  const cols = Math.max(6, Math.floor(sampleW / CONTOUR_STEP_PX));
  const offsets = new Float32Array(cols);
  const maxScanY = Math.min(sampleH - 1, Math.round(fontSize * 0.92));

  for (let c = 0; c < cols; c += 1) {
    const px = Math.min(sampleW - 1, c * CONTOUR_STEP_PX + 1);
    let foundY = -1;
    for (let y = 0; y <= maxScanY; y += 1) {
      const alpha = img[(y * sampleW + px) * 4 + 3];
      if (alpha > 45) {
        foundY = y;
        break;
      }
    }
    offsets[c] = foundY;
  }

  // Smooth tiny 1-column anti-aliasing spikes while keeping genuine letter valleys intact
  const smoothed = new Float32Array(cols);
  for (let c = 0; c < cols; c += 1) {
    const cur = offsets[c];
    if (cur < 0) {
      smoothed[c] = -1;
      continue;
    }
    let sum = cur * 2;
    let weight = 2;
    if (c > 0 && offsets[c - 1] >= 0) {
      sum += offsets[c - 1];
      weight += 1;
    }
    if (c < cols - 1 && offsets[c + 1] >= 0) {
      sum += offsets[c + 1];
      weight += 1;
    }
    smoothed[c] = sum / weight;
  }

  if (glyphCache.size > 160) {
    const firstKey = glyphCache.keys().next().value;
    if (firstKey) glyphCache.delete(firstKey);
  }
  glyphCache.set(cacheKey, { offsets: smoothed, width: sampleW });
  return smoothed;
}

/**
 * Extracts tight rendered line bounding box for a heading element without modifying the DOM.
 */
function measureTextVisualRect(el: HTMLElement): DOMRect | null {
  try {
    const range = document.createRange();
    range.selectNodeContents(el);
    const rects = range.getClientRects();
    if (!rects || rects.length === 0) return el.getBoundingClientRect();
    // Use the primary top-most visible line rect so snow lands on the actual upper letters
    let best: DOMRect | null = null;
    for (let i = 0; i < rects.length; i += 1) {
      const r = rects[i];
      if (r.width >= 20 && r.height >= 12) {
        best = r;
        break;
      }
    }
    return best || el.getBoundingClientRect();
  } catch {
    return el.getBoundingClientRect();
  }
}

export class DomSurfaceRegistry {
  private surfaces: RegisteredSurface[] = [];
  private elementIds = new WeakMap<Element, string>();
  private nextIdCounter = 1;
  private resizeObserver: ResizeObserver | null = null;
  private mutationObserver: MutationObserver | null = null;
  private dirty = true;
  private mutationTimer = 0;
  private lastScanMs = 0;
  private maxSurfaces = 26;
  private enableGlyphSampling = true;
  private active = false;

  private onScrollOrResize = () => {
    this.dirty = true;
  };

  start(options?: { maxSurfaces?: number; enableGlyphSampling?: boolean }): void {
    if (options?.maxSurfaces !== undefined) this.maxSurfaces = options.maxSurfaces;
    if (options?.enableGlyphSampling !== undefined) {
      this.enableGlyphSampling = options.enableGlyphSampling;
    }
    if (this.active) {
      this.dirty = true;
      return;
    }
    this.active = true;
    this.dirty = true;

    window.addEventListener('scroll', this.onScrollOrResize, { passive: true });
    window.addEventListener('resize', this.onScrollOrResize, { passive: true });

    if (typeof ResizeObserver !== 'undefined' && document.body) {
      this.resizeObserver = new ResizeObserver(() => {
        this.dirty = true;
      });
      this.resizeObserver.observe(document.body);
    }

    if (typeof MutationObserver !== 'undefined' && document.body) {
      this.mutationObserver = new MutationObserver((records) => {
        // Ignore mutations inside our own atmosphere overlay
        for (const rec of records) {
          const target = rec.target as HTMLElement | null;
          if (target?.closest?.('[data-atmosphere-layer="true"]')) continue;
          if (!this.mutationTimer) {
            this.mutationTimer = window.setTimeout(() => {
              this.mutationTimer = 0;
              this.dirty = true;
            }, 450);
          }
          break;
        }
      });
      this.mutationObserver.observe(document.body, {
        childList: true,
        subtree: true,
        characterData: false,
      });
    }

    if (document.fonts && typeof document.fonts.ready?.then === 'function') {
      void document.fonts.ready.then(() => {
        glyphCache.clear();
        this.dirty = true;
      });
    }

    this.scanNow();
  }

  updateOptions(options: { maxSurfaces?: number; enableGlyphSampling?: boolean }): void {
    if (options.maxSurfaces !== undefined) this.maxSurfaces = options.maxSurfaces;
    if (options.enableGlyphSampling !== undefined) {
      this.enableGlyphSampling = options.enableGlyphSampling;
    }
    this.dirty = true;
  }

  markDirty(): void {
    this.dirty = true;
  }

  getSurfaces(): RegisteredSurface[] {
    const now = performance.now();
    if (this.dirty && now - this.lastScanMs >= 180) {
      this.scanNow();
    }
    return this.surfaces;
  }

  private getOrAssignId(el: Element): string {
    let id = this.elementIds.get(el);
    if (!id) {
      id = `surf_${this.nextIdCounter++}`;
      this.elementIds.set(el, id);
    }
    return id;
  }

  scanNow(): void {
    this.dirty = false;
    this.lastScanMs = performance.now();
    if (typeof document === 'undefined' || typeof window === 'undefined') return;

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const collected: RegisteredSurface[] = [];
    const seenRectKeys = new Set<string>();

    const isEligibleElement = (el: HTMLElement): boolean => {
      if (el.closest('[data-atmosphere-layer="true"], [data-atmosphere-ignore="true"]')) return false;
      if (el.classList.contains('animate-ping')) return false;
      if (el.closest('input, textarea, select, [contenteditable="true"], .blocklyDiv')) return false;
      if (el.offsetParent === null && getComputedStyle(el).position !== 'fixed') return false;
      return true;
    };

    const addSurface = (surface: RegisteredSurface): boolean => {
      if (collected.length >= this.maxSurfaces) return false;
      // Deduplicate nearly identical overlapping top edges (within 10px)
      const dedupeKey = `${surface.kind}:${Math.round(surface.left / 14)}:${Math.round(surface.top / 12)}:${Math.round(surface.width / 20)}`;
      if (seenRectKeys.has(dedupeKey)) return false;
      seenRectKeys.add(dedupeKey);
      collected.push(surface);
      return true;
    };

    // 1. Priority: Visible Headings & Display Titles (h1, h2, h3) with glyph contour sampling
    const headings = document.querySelectorAll<HTMLElement>('h1, h2, h3');
    for (let i = 0; i < headings.length && collected.length < this.maxSurfaces; i += 1) {
      const el = headings[i];
      if (!isEligibleElement(el)) continue;
      const box = el.getBoundingClientRect();
      if (box.width < 48 || box.height < 16) continue;
      if (box.bottom < -120 || box.top > vh + 120 || box.right < 0 || box.left > vw) continue;

      const style = getComputedStyle(el);
      if (style.visibility === 'hidden' || Number(style.opacity) < 0.15) continue;

      const fontSize = parseFloat(style.fontSize) || 18;
      const textRect = measureTextVisualRect(el) || box;
      const isHeroDisplay = el.tagName === 'H1' || fontSize >= 32;

      let contourOffsets: Float32Array | null = null;
      if (this.enableGlyphSampling && fontSize >= 24) {
        const fontStr = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        contourOffsets = sampleGlyphTopProfile(
          el.innerText || el.textContent || '',
          fontStr,
          textRect.width,
          fontSize,
          style.textAlign
        );
      }

      addSurface({
        id: this.getOrAssignId(el),
        kind: 'heading',
        left: Math.max(0, textRect.left),
        top: textRect.top,
        right: Math.min(vw, textRect.right),
        bottom: box.bottom,
        width: Math.max(24, Math.min(vw, textRect.right) - Math.max(0, textRect.left)),
        height: box.height,
        isHeroDisplay,
        fontSize,
        contourOffsets,
        contourStepPx: CONTOUR_STEP_PX,
        borderRadius: 4,
      });
    }

    // 2. Navigation header bar
    const headers = document.querySelectorAll<HTMLElement>('header, nav');
    for (let i = 0; i < headers.length && collected.length < this.maxSurfaces; i += 1) {
      const el = headers[i];
      if (!isEligibleElement(el)) continue;
      const box = el.getBoundingClientRect();
      if (box.width < 240 || box.height < 36 || box.height > 120) continue;
      if (box.bottom < 0 || box.top > 120) continue;
      addSurface({
        id: this.getOrAssignId(el),
        kind: 'header',
        left: Math.max(0, box.left),
        top: box.top,
        right: Math.min(vw, box.right),
        bottom: box.bottom,
        width: box.width,
        height: box.height,
        isHeroDisplay: false,
        fontSize: 14,
        contourOffsets: null,
        contourStepPx: CONTOUR_STEP_PX,
        borderRadius: 0,
      });
      break;
    }

    // 3. Cards, Panels & Decorative Containers (top snow caps + bottom flower/grass anchors)
    const cardCandidates = document.querySelectorAll<HTMLElement>(
      'article, [class*="rounded-2xl"], [class*="rounded-xl"], [class*="shadow-"]'
    );
    for (let i = 0; i < cardCandidates.length && collected.length < this.maxSurfaces; i += 1) {
      const el = cardCandidates[i];
      if (el.tagName === 'BUTTON' || el.tagName === 'A' || el.tagName === 'INPUT') continue;
      if (!isEligibleElement(el)) continue;
      const box = el.getBoundingClientRect();
      if (box.width < 150 || box.height < 64 || box.width > vw * 0.96 || box.height > vh * 0.92) {
        continue;
      }
      if (box.bottom < -100 || box.top > vh + 100 || box.right < 0 || box.left > vw) continue;

      const style = getComputedStyle(el);
      const hasVisibleBgOrBorder =
        (style.backgroundColor && style.backgroundColor !== 'rgba(0, 0, 0, 0)' && style.backgroundColor !== 'transparent') ||
        parseFloat(style.borderTopWidth) > 0;
      if (!hasVisibleBgOrBorder || Number(style.opacity) < 0.2) continue;

      addSurface({
        id: this.getOrAssignId(el),
        kind: 'card',
        left: Math.max(0, box.left),
        top: box.top,
        right: Math.min(vw, box.right),
        bottom: box.bottom,
        width: box.width,
        height: box.height,
        isHeroDisplay: false,
        fontSize: 14,
        contourOffsets: null,
        contourStepPx: CONTOUR_STEP_PX,
        borderRadius: Math.min(20, parseFloat(style.borderRadius) || 12),
      });
    }

    // 4. Primary Buttons / CTAs (delicate top edge snow caps)
    const buttons = document.querySelectorAll<HTMLElement>('main button, main a[class*="rounded"]');
    let btnCount = 0;
    for (
      let i = 0;
      i < buttons.length && btnCount < 6 && collected.length < this.maxSurfaces;
      i += 1
    ) {
      const el = buttons[i];
      if (!isEligibleElement(el)) continue;
      const box = el.getBoundingClientRect();
      if (box.width < 88 || box.width > 340 || box.height < 32 || box.height > 72) continue;
      if (box.bottom < 0 || box.top > vh || box.right < 0 || box.left > vw) continue;

      const added = addSurface({
        id: this.getOrAssignId(el),
        kind: 'button',
        left: Math.max(0, box.left),
        top: box.top,
        right: Math.min(vw, box.right),
        bottom: box.bottom,
        width: box.width,
        height: box.height,
        isHeroDisplay: false,
        fontSize: 14,
        contourOffsets: null,
        contourStepPx: CONTOUR_STEP_PX,
        borderRadius: Math.min(24, parseFloat(getComputedStyle(el).borderRadius) || 10),
      });
      if (added) btnCount += 1;
    }

    // Sort top-to-bottom so snowballs & avalanches cascade cleanly downward
    collected.sort((a, b) => a.top - b.top);
    this.surfaces = collected;
  }

  destroy(): void {
    this.active = false;
    window.removeEventListener('scroll', this.onScrollOrResize);
    window.removeEventListener('resize', this.onScrollOrResize);
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    if (this.mutationObserver) {
      this.mutationObserver.disconnect();
      this.mutationObserver = null;
    }
    if (this.mutationTimer) {
      window.clearTimeout(this.mutationTimer);
      this.mutationTimer = 0;
    }
    this.surfaces = [];
  }
}
