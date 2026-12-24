import * as THREE from 'three';

export interface WebGLCapabilities {
  /** True when WebGL 2 (required by Three.js r163+) is available */
  supported: boolean;
  /** True when running on a CPU/software WebGL rasterizer (SwiftShader, llvmpipe, WARP, etc.) */
  isSoftwareGl: boolean;
  /** Raw renderer string for diagnostics (never shown in UI) */
  rendererString: string;
}

const SOFTWARE_GL_REGEX =
  /SwiftShader|llvmpipe|softpipe|Software|Basic Render|Microsoft Basic|Mesa OffScreen|WARP/i;

let cachedCapabilities: WebGLCapabilities | null = null;
let lastFailedProbeMs = 0;
const FAILED_PROBE_RETRY_COOLDOWN_MS = 1500;

/**
 * Probes WebGL 2 support once, caches the result, and IMMEDIATELY frees the probe context
 * via WEBGL_lose_context so we never leak browser WebGL context slots.
 *
 * If a probe fails transiently (e.g. during a GPU reset or momentary context pressure),
 * allows re-probing after a short cooldown rather than permanently locking the app to 2D.
 */
export function getWebGLCapabilities(forceReprobe = false): WebGLCapabilities {
  if (typeof document === 'undefined') {
    return { supported: false, isSoftwareGl: false, rendererString: '' };
  }

  if (cachedCapabilities && !forceReprobe) {
    if (cachedCapabilities.supported) {
      return cachedCapabilities;
    }
    if (Date.now() - lastFailedProbeMs < FAILED_PROBE_RETRY_COOLDOWN_MS) {
      return cachedCapabilities;
    }
  }

  const probeCanvas = document.createElement('canvas');
  probeCanvas.width = 1;
  probeCanvas.height = 1;

  // Three.js r163+ requires WebGL 2. Try default first, then relaxed options.
  const contextAttempts: WebGLContextAttributes[] = [
    { alpha: true, antialias: false, powerPreference: 'default', failIfMajorPerformanceCaveat: false },
    { alpha: true, antialias: false, powerPreference: 'low-power', failIfMajorPerformanceCaveat: false },
    {},
  ];

  let gl: WebGL2RenderingContext | null = null;
  for (const attrs of contextAttempts) {
    try {
      const ctx = probeCanvas.getContext('webgl2', attrs);
      if (ctx && !ctx.isContextLost()) {
        gl = ctx;
        break;
      }
    } catch {
      // Try next attribute profile
    }
  }

  if (!gl) {
    lastFailedProbeMs = Date.now();
    cachedCapabilities = { supported: false, isSoftwareGl: false, rendererString: '' };
    return cachedCapabilities;
  }

  let rendererString = '';
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    rendererString = String(
      gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || ''
    );
  } catch {
    rendererString = '';
  }

  const isSoftwareGl = SOFTWARE_GL_REGEX.test(rendererString);

  // Free the temporary probe context immediately so it never counts against the 8-16 browser limit
  try {
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    // Ignore if extension unavailable
  }

  cachedCapabilities = {
    supported: true,
    isSoftwareGl,
    rendererString,
  };
  return cachedCapabilities;
}

/** Clears cached capabilities (e.g. after a context-loss recovery) */
export function invalidateWebGLCapabilitiesCache(): void {
  cachedCapabilities = null;
  lastFailedProbeMs = 0;
}

export interface ResilientRendererOptions {
  alpha?: boolean;
  antialias?: boolean;
  depth?: boolean;
  stencil?: boolean;
  preserveDrawingBuffer?: boolean;
  preferredPower?: WebGLPowerPreference;
}

/**
 * Creates a THREE.WebGLRenderer with progressive fallback profiles so dual-GPU laptops,
 * virtual GPUs, and constrained browsers never crash on strict high-performance/MSAA requests.
 */
export function createResilientWebGLRenderer(
  options: ResilientRendererOptions = {}
): { renderer: THREE.WebGLRenderer; isSoftwareGl: boolean } | null {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null;

  const caps = getWebGLCapabilities();
  const wantAntialias = options.antialias ?? !caps.isSoftwareGl;
  const alpha = options.alpha ?? true;
  const depth = options.depth ?? true;
  const stencil = options.stencil ?? false;
  const preserveDrawingBuffer = options.preserveDrawingBuffer ?? false;

  const profiles: THREE.WebGLRendererParameters[] = [
    {
      alpha,
      antialias: wantAntialias,
      depth,
      stencil,
      preserveDrawingBuffer,
      powerPreference: options.preferredPower ?? 'default',
      failIfMajorPerformanceCaveat: false,
    },
    {
      alpha,
      antialias: false,
      depth,
      stencil,
      preserveDrawingBuffer,
      powerPreference: 'low-power',
      failIfMajorPerformanceCaveat: false,
    },
    {
      alpha,
      antialias: false,
      depth,
      stencil: false,
      preserveDrawingBuffer: false,
      precision: 'mediump',
      failIfMajorPerformanceCaveat: false,
    },
  ];

  for (const params of profiles) {
    let renderer: THREE.WebGLRenderer | null = null;
    try {
      renderer = new THREE.WebGLRenderer(params);
      const gl = renderer.getContext();
      if (!gl || gl.isContextLost()) {
        disposeWebGLRenderer(renderer);
        continue;
      }

      let isSoftwareGl = caps.isSoftwareGl;
      try {
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        const gpuName = String(
          gl.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || ''
        );
        isSoftwareGl = SOFTWARE_GL_REGEX.test(gpuName);
      } catch {
        // Keep cached value
      }

      return { renderer, isSoftwareGl };
    } catch {
      if (renderer) {
        disposeWebGLRenderer(renderer);
      }
    }
  }

  invalidateWebGLCapabilitiesCache();
  return null;
}

/**
 * Thoroughly disposes a THREE.WebGLRenderer AND explicitly releases its WebGL context slot
 * so navigating between routes never hits the browser's 8-16 active WebGL context limit.
 *
 * IMPORTANT: Always remove `webglcontextlost` listeners from `renderer.domElement` BEFORE calling this.
 */
export function disposeWebGLRenderer(
  renderer: THREE.WebGLRenderer | null | undefined,
  container?: HTMLElement | null
): void {
  if (!renderer) return;
  try {
    renderer.renderLists?.dispose();
  } catch {
    // Ignore
  }
  try {
    renderer.dispose();
  } catch {
    // Ignore
  }
  try {
    const gl = renderer.getContext();
    if (gl && !gl.isContextLost()) {
      renderer.forceContextLoss();
    }
  } catch {
    // Ignore
  }
  try {
    if (container && renderer.domElement && container.contains(renderer.domElement)) {
      container.removeChild(renderer.domElement);
    }
  } catch {
    // Ignore
  }
}

/**
 * Releases a React-Three-Fiber WebGLRenderer context cleanly on Canvas unmount
 * so switching between Coding Lab views/modals never accumulates orphaned WebGL contexts.
 */
export function releaseR3FContext(gl: THREE.WebGLRenderer | null | undefined): void {
  if (!gl) return;
  try {
    const ctx = gl.getContext();
    if (ctx && !ctx.isContextLost()) {
      gl.forceContextLoss();
    }
  } catch {
    // Ignore
  }
}

/**
 * Software-WebGL-safe frame pacing helper.
 * On hardware GPUs schedules immediately with requestAnimationFrame.
 * On software WebGL waits for the GPU command fence to complete before pausing briefly,
 * preventing main-thread starvation and browser GPU watchdog resets.
 */
export function scheduleNextRenderFrame(
  renderer: THREE.WebGLRenderer,
  isSoftwareGl: boolean,
  callback: () => void,
  onTimerHandle: (handle: { rafId?: number; timeoutId?: number }) => void
): void {
  if (!isSoftwareGl) {
    onTimerHandle({ rafId: window.requestAnimationFrame(callback) });
    return;
  }

  try {
    const gl = renderer.getContext() as WebGL2RenderingContext;
    if (!gl || gl.isContextLost() || typeof gl.fenceSync !== 'function') {
      onTimerHandle({ timeoutId: window.setTimeout(callback, 60) });
      return;
    }

    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    if (!sync) {
      onTimerHandle({ timeoutId: window.setTimeout(callback, 60) });
      return;
    }

    const poll = () => {
      try {
        if (gl.isContextLost()) {
          gl.deleteSync(sync);
          return;
        }
        const state = gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          onTimerHandle({ timeoutId: window.setTimeout(poll, 8) });
        } else {
          gl.deleteSync(sync);
          onTimerHandle({ timeoutId: window.setTimeout(callback, 45) });
        }
      } catch {
        onTimerHandle({ timeoutId: window.setTimeout(callback, 60) });
      }
    };
    onTimerHandle({ timeoutId: window.setTimeout(poll, 8) });
  } catch {
    onTimerHandle({ timeoutId: window.setTimeout(callback, 60) });
  }
}

// ============================================================================
// Active Primary 3D Scene Coordinator
// Allows decorative overlays (Atmosphere snow/leaves/beach ball) to automatically
// dial back DPR & frame rate whenever a hero or Coding Lab 3D scene is on screen
// so the GPU is never overloaded.
// ============================================================================

let activePrimary3DCount = 0;
const primary3DListeners = new Set<(active: boolean) => void>();

export function registerPrimary3DScene(): () => void {
  activePrimary3DCount += 1;
  if (activePrimary3DCount === 1) {
    primary3DListeners.forEach((fn) => fn(true));
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activePrimary3DCount = Math.max(0, activePrimary3DCount - 1);
    if (activePrimary3DCount === 0) {
      primary3DListeners.forEach((fn) => fn(false));
    }
  };
}

export function isPrimary3DSceneActive(): boolean {
  return activePrimary3DCount > 0;
}

export function subscribePrimary3DActive(listener: (active: boolean) => void): () => void {
  primary3DListeners.add(listener);
  listener(activePrimary3DCount > 0);
  return () => {
    primary3DListeners.delete(listener);
  };
}
