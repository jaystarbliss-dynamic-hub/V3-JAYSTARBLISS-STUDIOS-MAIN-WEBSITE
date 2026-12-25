import * as THREE from 'three';

export interface WebGLCapability {
  supported: boolean;
  software: boolean;
  rendererName: string;
}

let cachedCapability: WebGLCapability | null = null;
const activePrimaryScenes = new Set<string>();
const primary3DListeners = new Set<(activeCount: number) => void>();

function notifyPrimary3DListeners(): void {
  const count = activePrimaryScenes.size;
  primary3DListeners.forEach((listener) => {
    try {
      listener(count);
    } catch {
      // Ignore subscriber errors
    }
  });
}

/**
 * Probes WebGL availability once per session and immediately releases the probe
 * context via WEBGL_lose_context so we never leak browser WebGL context slots.
 */
export function probeWebGLCapability(): WebGLCapability {
  if (cachedCapability) return cachedCapability;
  if (typeof document === 'undefined') {
    cachedCapability = { supported: false, software: false, rendererName: '' };
    return cachedCapability;
  }

  try {
    const canvas = document.createElement('canvas');
    const gl =
      (canvas.getContext('webgl2', { failIfMajorPerformanceCaveat: false }) as WebGL2RenderingContext | null) ||
      (canvas.getContext('webgl', { failIfMajorPerformanceCaveat: false }) as WebGLRenderingContext | null);

    if (!gl) {
      cachedCapability = { supported: false, software: false, rendererName: '' };
      return cachedCapability;
    }

    let rendererName = '';
    const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
    if (debugInfo) {
      rendererName = String(gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) || '');
    }

    const software = /SwiftShader|llvmpipe|Software|Mesa OffScreen|Microsoft Basic/i.test(rendererName);
    const loseCtx = gl.getExtension('WEBGL_lose_context');
    if (loseCtx) {
      try {
        loseCtx.loseContext();
      } catch {
        // Ignore cleanup errors
      }
    }

    cachedCapability = {
      supported: true,
      software,
      rendererName,
    };
    return cachedCapability;
  } catch {
    cachedCapability = { supported: false, software: false, rendererName: '' };
    return cachedCapability;
  }
}

/**
 * Registers an active primary 3D scene (Hero LogoGlobe, Portal Octagon, Coding Lab 3D stage/carousel)
 * so ambient decorative layers (AtmosphereLayer / SummerBeachBall3D) automatically throttle or yield GPU budget.
 */
export function registerPrimary3DScene(sceneKey: string): () => void {
  activePrimaryScenes.add(sceneKey);
  notifyPrimary3DListeners();
  return () => {
    if (activePrimaryScenes.delete(sceneKey)) {
      notifyPrimary3DListeners();
    }
  };
}

export function getActivePrimary3DSceneCount(): number {
  return activePrimaryScenes.size;
}

export function subscribePrimary3DActive(listener: (activeCount: number) => void): () => void {
  primary3DListeners.add(listener);
  listener(activePrimaryScenes.size);
  return () => {
    primary3DListeners.delete(listener);
  };
}

/**
 * Schedules the next animation frame with adaptive pacing on software WebGL renderers
 * so the browser main thread never locks up under SwiftShader / llvmpipe.
 */
export function scheduleNextRenderFrame(
  callback: () => void,
  software: boolean,
  targetIntervalMs = 34
): { cancel: () => void } {
  let rafId = 0;
  let timerId = 0;
  let cancelled = false;

  if (software) {
    timerId = window.setTimeout(() => {
      if (cancelled) return;
      rafId = window.requestAnimationFrame(() => {
        if (!cancelled) callback();
      });
    }, targetIntervalMs);
  } else {
    rafId = window.requestAnimationFrame(() => {
      if (!cancelled) callback();
    });
  }

  return {
    cancel: () => {
      cancelled = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      if (timerId) window.clearTimeout(timerId);
    },
  };
}

export function createResilientWebGLRenderer(options: {
  alpha?: boolean;
  antialias?: boolean;
  maxPixelRatio?: number;
}): { renderer: THREE.WebGLRenderer; software: boolean } | null {
  const cap = probeWebGLCapability();
  if (!cap.supported) return null;

  try {
    const renderer = new THREE.WebGLRenderer({
      alpha: options.alpha ?? true,
      antialias: cap.software ? false : (options.antialias ?? true),
      powerPreference: cap.software ? 'low-power' : 'default',
      preserveDrawingBuffer: false,
    });
    const maxDpr = cap.software ? 1 : (options.maxPixelRatio ?? 1.75);
    const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, maxDpr) : 1;
    renderer.setPixelRatio(dpr);
    return { renderer, software: cap.software };
  } catch {
    return null;
  }
}

export function disposeWebGLRenderer(renderer: THREE.WebGLRenderer | null, container?: HTMLElement | null): void {
  if (!renderer) return;
  try {
    renderer.renderLists?.dispose?.();
    renderer.dispose();
    const loseCtx = renderer.getContext?.()?.getExtension?.('WEBGL_lose_context');
    if (loseCtx) {
      loseCtx.loseContext();
    }
  } catch {
    // Ignore disposal errors
  }
  try {
    if (container && renderer.domElement && container.contains(renderer.domElement)) {
      container.removeChild(renderer.domElement);
    }
  } catch {
    // Ignore DOM removal errors
  }
}
