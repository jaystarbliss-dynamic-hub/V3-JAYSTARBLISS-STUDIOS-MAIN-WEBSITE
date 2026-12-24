import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import heroWatermarkLogo from "../../assets/FINAL_LOGO_JDI-removebg-preview.png";
import { LogoGlobeFallback } from "./LogoGlobeFallback";
import {
  createResilientWebGLRenderer,
  disposeWebGLRenderer,
  invalidateWebGLCapabilitiesCache,
  registerPrimary3DScene,
  scheduleNextRenderFrame,
} from "../../utils/webglManager";

const MAX_AUTO_RECOVERY_ATTEMPTS = 4;

const LogoGlobe: React.FC = () => {
  const mountRef = useRef<HTMLDivElement>(null);
  const [webglReady, setWebglReady] = useState(false);
  const [contextLost, setContextLost] = useState(false);
  const [webglFailed, setWebglFailed] = useState(false);
  const [restoreAttempt, setRestoreAttempt] = useState(0);

  useEffect(() => {
    const container = mountRef.current;
    if (!container || typeof window === "undefined") return;

    let mounted = true;
    let inView = true;
    let recoveryTimer = 0;

    setWebglReady(false);
    setContextLost(false);
    setWebglFailed(false);

    const scheduleRecovery = (delayMs: number) => {
      if (!mounted || recoveryTimer) return;
      if (restoreAttempt >= MAX_AUTO_RECOVERY_ATTEMPTS) return;
      recoveryTimer = window.setTimeout(() => {
        recoveryTimer = 0;
        if (!mounted) return;
        invalidateWebGLCapabilitiesCache();
        setRestoreAttempt((n) => n + 1);
      }, delayMs);
    };

    const created = createResilientWebGLRenderer({
      alpha: true,
      antialias: true,
      preferredPower: "default",
    });

    if (!created) {
      setWebglFailed(true);
      scheduleRecovery(1200 * (restoreAttempt + 1));
      return () => {
        mounted = false;
        if (recoveryTimer) window.clearTimeout(recoveryTimer);
      };
    }

    const { renderer, isSoftwareGl } = created;
    const unregisterPrimary3D = registerPrimary3DScene();

    const initialWidth = Math.max(192, container.clientWidth || 224);
    const initialHeight = Math.max(192, container.clientHeight || 224);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, initialWidth / initialHeight, 0.1, 100);
    camera.position.z = 4.8;

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isSoftwareGl ? 1 : 1.75));
    renderer.setSize(initialWidth, initialHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.display = "block";
    renderer.domElement.style.touchAction = "none";

    // Remove any stale children before attaching fresh canvas
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    // Studio Lighting
    const ambientLight = new THREE.AmbientLight(0xffffff, 2.0);
    scene.add(ambientLight);

    const dirLight1 = new THREE.DirectionalLight(0xffffff, 2.4);
    dirLight1.position.set(10, 10, 10);
    scene.add(dirLight1);

    const dirLight2 = new THREE.DirectionalLight(0xffffff, 1.35);
    dirLight2.position.set(-10, -10, -10);
    scene.add(dirLight2);

    const pointLight = new THREE.PointLight(0xffffff, 2.2);
    pointLight.position.set(0, 0, 5);
    scene.add(pointLight);

    // Group for globe
    const globeGroup = new THREE.Group();
    scene.add(globeGroup);

    // Core Sphere
    const coreGeo = new THREE.SphereGeometry(1.15, isSoftwareGl ? 28 : 44, isSoftwareGl ? 22 : 44);
    const coreMat = new THREE.MeshStandardMaterial({
      color: 0x111827,
      roughness: 0.22,
      metalness: 0.82,
    });
    const coreMesh = new THREE.Mesh(coreGeo, coreMat);
    globeGroup.add(coreMesh);

    // Wireframe Glow Rim
    const glowGeo = new THREE.SphereGeometry(1.165, 26, 26);
    const glowMat = new THREE.MeshStandardMaterial({
      color: 0xdf4627,
      roughness: 0.35,
      metalness: 0.2,
      transparent: true,
      opacity: 0.24,
      wireframe: true,
    });
    const glowMesh = new THREE.Mesh(glowGeo, glowMat);
    globeGroup.add(glowMesh);

    // Texture Loader for Watermark (tracked for clean disposal on unmount)
    const textureLoader = new THREE.TextureLoader();
    let textureMesh: THREE.Mesh | null = null;
    let texGeo: THREE.SphereGeometry | null = null;
    let texMat: THREE.MeshStandardMaterial | null = null;
    let loadedTex: THREE.Texture | null = null;

    textureLoader.load(
      heroWatermarkLogo,
      (tex) => {
        if (!mounted) {
          tex.dispose();
          return;
        }
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.repeat.set(2, 1);
        tex.needsUpdate = true;

        loadedTex = tex;
        texGeo = new THREE.SphereGeometry(1.185, isSoftwareGl ? 28 : 44, isSoftwareGl ? 22 : 44);
        texMat = new THREE.MeshStandardMaterial({
          map: tex,
          transparent: true,
          alphaTest: 0.03,
          roughness: 0.15,
          metalness: 0.35,
          color: 0xffffff,
          side: THREE.DoubleSide,
        });
        textureMesh = new THREE.Mesh(texGeo, texMat);
        globeGroup.add(textureMesh);
      },
      undefined,
      () => {
        // Core sphere + crimson wireframe stay visible even if texture load fails
      }
    );

    // Unified Pointer Drag & Smooth Recovery
    let isDragging = false;
    let previousPos = { x: 0, y: 0 };

    const domEl = renderer.domElement;

    const handlePointerDown = (e: PointerEvent) => {
      isDragging = true;
      previousPos = { x: e.clientX, y: e.clientY };
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (!isDragging) return;
      const deltaX = e.clientX - previousPos.x;
      const deltaY = e.clientY - previousPos.y;
      globeGroup.rotation.y += deltaX * 0.008;
      globeGroup.rotation.x += deltaY * 0.008;
      previousPos = { x: e.clientX, y: e.clientY };
    };

    const handlePointerUp = () => {
      isDragging = false;
    };

    domEl.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("pointermove", handlePointerMove, { passive: true });
    window.addEventListener("pointerup", handlePointerUp, { passive: true });
    window.addEventListener("pointercancel", handlePointerUp, { passive: true });

    // Responsive ResizeObserver so layout transitions never leave 0x0 or clipped canvas
    const syncSize = () => {
      if (!mounted || !container) return;
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w <= 0 || h <= 0) return;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const resizeObserver =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(syncSize) : null;
    resizeObserver?.observe(container);

    // Pause GPU rendering when scrolled off-screen to save GPU bandwidth
    const intersectionObserver =
      typeof IntersectionObserver !== "undefined"
        ? new IntersectionObserver(
            (entries) => {
              inView = entries.some((entry) => entry.isIntersecting);
            },
            { threshold: 0.01 }
          )
        : null;
    intersectionObserver?.observe(container);

    // WebGL Context Loss & Auto-Recovery: keeps orb fallback visible and self-recovers
    let lost = false;

    const onContextLost = (e: Event) => {
      e.preventDefault();
      lost = true;
      if (mounted) {
        setContextLost(true);
        setWebglReady(false);
        // If browser doesn't auto-fire webglcontextrestored, cleanly rebuild renderer
        scheduleRecovery(1500);
      }
    };

    const onContextRestored = () => {
      if (recoveryTimer) {
        window.clearTimeout(recoveryTimer);
        recoveryTimer = 0;
      }
      lost = false;
      if (mounted) {
        setContextLost(false);
        setRestoreAttempt((n) => n + 1);
      }
    };

    const onVisibilityChange = () => {
      if (!document.hidden && lost && mounted) {
        scheduleRecovery(300);
      }
    };

    domEl.addEventListener("webglcontextlost", onContextLost, false);
    domEl.addEventListener("webglcontextrestored", onContextRestored, false);
    document.addEventListener("visibilitychange", onVisibilityChange);

    // Paint initial frame synchronously so the 3D orb appears immediately
    let hasPaintedFirstFrame = false;
    try {
      renderer.render(scene, camera);
      if (renderer.domElement.width > 0 && renderer.domElement.height > 0) {
        hasPaintedFirstFrame = true;
        setWebglReady(true);
      }
    } catch {
      lost = true;
      setWebglFailed(true);
      setWebglReady(false);
      scheduleRecovery(1400);
    }

    // Animation Loop (paced for software WebGL, paused when off-screen or hidden)
    let rafId = 0;
    let timeoutId = 0;
    let lastTs = performance.now();

    const clearScheduled = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (timeoutId) {
        window.clearTimeout(timeoutId);
        timeoutId = 0;
      }
    };

    const animate = () => {
      if (!mounted) return;
      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.004, (now - lastTs) / 1000));
      lastTs = now;

      if (document.hidden || !inView || lost) {
        timeoutId = window.setTimeout(animate, 200);
        return;
      }

      const curGl = renderer.getContext();
      if (!curGl || curGl.isContextLost()) {
        lost = true;
        if (mounted) {
          setContextLost(true);
          setWebglReady(false);
          scheduleRecovery(1500);
        }
        return;
      }

      if (!isDragging) {
        globeGroup.rotation.y += dt * 0.36;
        globeGroup.rotation.x += (0 - globeGroup.rotation.x) * Math.min(1, dt * 3);
      }

      try {
        renderer.render(scene, camera);
        if (!hasPaintedFirstFrame && renderer.domElement.width > 0 && renderer.domElement.height > 0) {
          hasPaintedFirstFrame = true;
          if (mounted) setWebglReady(true);
        }
      } catch {
        lost = true;
        if (mounted) {
          setWebglFailed(true);
          setWebglReady(false);
          scheduleRecovery(1600);
        }
        return;
      }

      scheduleNextRenderFrame(renderer, isSoftwareGl, animate, (handle) => {
        if (handle.rafId) rafId = handle.rafId;
        if (handle.timeoutId) timeoutId = handle.timeoutId;
      });
    };

    if (!lost) {
      rafId = window.requestAnimationFrame(animate);
    }

    return () => {
      mounted = false;
      clearScheduled();
      if (recoveryTimer) window.clearTimeout(recoveryTimer);
      unregisterPrimary3D();
      resizeObserver?.disconnect();
      intersectionObserver?.disconnect();
      domEl.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerUp);
      domEl.removeEventListener("webglcontextlost", onContextLost);
      domEl.removeEventListener("webglcontextrestored", onContextRestored);
      document.removeEventListener("visibilitychange", onVisibilityChange);

      if (textureMesh) globeGroup.remove(textureMesh);
      texGeo?.dispose();
      texMat?.dispose();
      loadedTex?.dispose();
      coreGeo.dispose();
      coreMat.dispose();
      glowGeo.dispose();
      glowMat.dispose();

      disposeWebGLRenderer(renderer, container);
    };
  }, [restoreAttempt]);

  const showFallback = webglFailed || contextLost || !webglReady;

  return (
    <div
      data-atmosphere-ignore="true"
      data-testid="hero-logo-globe"
      className="w-48 h-48 md:w-56 md:h-56 flex items-center justify-center relative group"
    >
      <div
        data-atmosphere-ignore="true"
        className="absolute inset-0 rounded-full shadow-[0_0_60px_rgba(223,70,39,0.25)] bg-brand-red/15 z-0 pointer-events-none"
      />

      {/* Resilient fallback layer remains visible whenever WebGL isn't actively painting */}
      {showFallback && (
        <div className="absolute inset-0 z-20 flex items-center justify-center pointer-events-none">
          <LogoGlobeFallback />
        </div>
      )}

      <div
        ref={mountRef}
        className={`relative z-10 w-full h-full cursor-grab active:cursor-grabbing flex items-center justify-center transition-opacity duration-200 ${
          webglReady && !contextLost && !webglFailed ? "opacity-100" : "opacity-0 pointer-events-none"
        }`}
      />
    </div>
  );
};

export default LogoGlobe;
