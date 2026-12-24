import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import logoImg from '../../assets/FINAL_LOGO_JDI-removebg-preview.png';
import {
  createResilientWebGLRenderer,
  disposeWebGLRenderer,
  invalidateWebGLCapabilitiesCache,
  registerPrimary3DScene,
  scheduleNextRenderFrame,
} from '../../utils/webglManager';

interface ThreeOctagonLogoProps {
  className?: string;
  size?: number;
}

const MAX_AUTO_RECOVERY_ATTEMPTS = 4;

export const ThreeOctagonLogo: React.FC<ThreeOctagonLogoProps> = ({
  className = '',
  size = 190,
}) => {
  const mountRef = useRef<HTMLDivElement>(null);
  const [webglReady, setWebglReady] = useState(false);
  const [contextLost, setContextLost] = useState(false);
  const [webglFailed, setWebglFailed] = useState(false);
  const [restoreAttempt, setRestoreAttempt] = useState(0);

  useEffect(() => {
    const container = mountRef.current;
    if (!container || typeof window === 'undefined') return;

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
      preferredPower: 'default',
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

    const width = Math.max(64, size);
    const height = Math.max(64, size);

    // 1. Scene & Camera Setup
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 100);
    camera.position.set(0, 0, 3.85);

    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isSoftwareGl ? 1 : 1.75));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.25;
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';

    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    // 2. Multi-angle Studio Lighting for Glassy Sheen & Crisp Reflections
    const ambientLight = new THREE.AmbientLight(0xffffff, 2.6);
    scene.add(ambientLight);

    const dirLightFront = new THREE.DirectionalLight(0xffffff, 3.2);
    dirLightFront.position.set(4, 4, 5);
    scene.add(dirLightFront);

    const dirLightBack = new THREE.DirectionalLight(0xffffff, 2.0);
    dirLightBack.position.set(-4, -3, -4);
    scene.add(dirLightBack);

    const dirLightTop = new THREE.DirectionalLight(0xffffff, 2.4);
    dirLightTop.position.set(0, 5, 2);
    scene.add(dirLightTop);

    const pointLight = new THREE.PointLight(0xffffff, 3.8, 16);
    pointLight.position.set(0, 2, 4);
    scene.add(pointLight);

    // 3. Volumetric Polyhedron Hierarchy (Built immediately so 3D renders on frame 1)
    const mainGroup = new THREE.Group();
    scene.add(mainGroup);

    const s = 0.65;
    type Vec3Tuple = [number, number, number];

    const squareFaces: Vec3Tuple[][] = [
      [[0, 1, 2], [1, 0, 2], [0, -1, 2], [-1, 0, 2]],
      [[0, 1, -2], [-1, 0, -2], [0, -1, -2], [1, 0, -2]],
      [[0, 2, 1], [0, 2, -1], [-1, 2, 0], [1, 2, 0]],
      [[0, -2, 1], [1, -2, 0], [0, -2, -1], [-1, -2, 0]],
      [[2, 1, 0], [2, 0, 1], [2, -1, 0], [2, 0, -1]],
      [[-2, 1, 0], [-2, 0, -1], [-2, -1, 0], [-2, 0, 1]],
    ];

    const hexagonFaces: Vec3Tuple[][] = [];
    const signs = [-1, 1];
    for (const sx of signs) {
      for (const sy of signs) {
        for (const sz of signs) {
          hexagonFaces.push([
            [0, sy * 1, sz * 2],
            [0, sy * 2, sz * 1],
            [sx * 1, sy * 2, 0],
            [sx * 2, sy * 1, 0],
            [sx * 2, 0, sz * 1],
            [sx * 1, 0, sz * 2],
          ]);
        }
      }
    }

    const allFaces: Vec3Tuple[][] = [...squareFaces, ...hexagonFaces];

    const combinedGeoPositions: number[] = [];
    const combinedGeoNormals: number[] = [];
    const combinedGeoUvs: number[] = [];

    allFaces.forEach((faceVerts) => {
      const center = new THREE.Vector3();
      faceVerts.forEach((v) => center.add(new THREE.Vector3(v[0] * s, v[1] * s, v[2] * s)));
      center.divideScalar(faceVerts.length);

      const normal = center.clone().normalize();
      let tangent = new THREE.Vector3(0, 1, 0);
      if (Math.abs(normal.dot(tangent)) > 0.9) {
        tangent = new THREE.Vector3(1, 0, 0);
      }
      const uAxis = new THREE.Vector3().crossVectors(normal, tangent).normalize();
      const vAxis = new THREE.Vector3().crossVectors(normal, uAxis).normalize();

      const projected = faceVerts.map((v) => {
        const pt = new THREE.Vector3(v[0] * s, v[1] * s, v[2] * s);
        const rel = pt.clone().sub(center);
        const u = rel.dot(uAxis);
        const vCoord = rel.dot(vAxis);
        const angle = Math.atan2(vCoord, u);
        return { pt, u, v: vCoord, angle };
      });

      projected.sort((a, b) => a.angle - b.angle);

      let maxR = 0;
      projected.forEach((p) => {
        const r = Math.sqrt(p.u * p.u + p.v * p.v);
        if (r > maxR) maxR = r;
      });
      if (maxR === 0) maxR = 1;

      for (let i = 0; i < projected.length; i++) {
        const next = (i + 1) % projected.length;
        const p0 = center;
        const p1 = projected[i].pt;
        const p2 = projected[next].pt;

        combinedGeoPositions.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
        combinedGeoNormals.push(
          normal.x, normal.y, normal.z,
          normal.x, normal.y, normal.z,
          normal.x, normal.y, normal.z
        );

        const uv0 = [0.5, 0.5];
        const uv1 = [
          0.5 + projected[i].u / (maxR * 2.15),
          0.5 + projected[i].v / (maxR * 2.15),
        ];
        const uv2 = [
          0.5 + projected[next].u / (maxR * 2.15),
          0.5 + projected[next].v / (maxR * 2.15),
        ];

        combinedGeoUvs.push(uv0[0], uv0[1], uv1[0], uv1[1], uv2[0], uv2[1]);
      }
    });

    const polyGeo = new THREE.BufferGeometry();
    polyGeo.setAttribute('position', new THREE.Float32BufferAttribute(combinedGeoPositions, 3));
    polyGeo.setAttribute('normal', new THREE.Float32BufferAttribute(combinedGeoNormals, 3));
    polyGeo.setAttribute('uv', new THREE.Float32BufferAttribute(combinedGeoUvs, 2));

    const glassMat = new THREE.MeshPhysicalMaterial({
      transparent: true,
      opacity: 0.91,
      roughness: 0.07,
      metalness: 0.06,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      reflectivity: 0.95,
      color: 0xffffff,
      emissive: 0x000000,
      side: THREE.DoubleSide,
    });

    const polyGroup = new THREE.Group();
    const polyMesh = new THREE.Mesh(polyGeo, glassMat);
    polyGroup.add(polyMesh);

    const edgesGeo = new THREE.EdgesGeometry(polyGeo, 24);
    const edgeLineMat = new THREE.LineBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.55,
    });
    const polyWireframe = new THREE.LineSegments(edgesGeo, edgeLineMat);
    polyGroup.add(polyWireframe);
    mainGroup.add(polyGroup);

    let loadedTexture: THREE.Texture | null = null;
    const textureLoader = new THREE.TextureLoader();
    textureLoader.load(
      logoImg,
      (texture) => {
        if (!mounted) {
          texture.dispose();
          return;
        }
        loadedTexture = texture;
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.generateMipmaps = true;
        texture.minFilter = THREE.LinearMipmapLinearFilter;
        texture.magFilter = THREE.LinearFilter;
        texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
        texture.needsUpdate = true;

        glassMat.map = texture;
        glassMat.needsUpdate = true;
      },
      undefined,
      () => {
        // Keep 3D wireframe polyhedron visible even if texture fails
      }
    );

    // 4. IntersectionObserver + WebGL Context Loss & Auto-Recovery
    const intersectionObserver =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            (entries) => {
              inView = entries.some((entry) => entry.isIntersecting);
            },
            { threshold: 0.01 }
          )
        : null;
    intersectionObserver?.observe(container);

    const domEl = renderer.domElement;
    let lost = false;

    const onContextLost = (e: Event) => {
      e.preventDefault();
      lost = true;
      if (mounted) {
        setContextLost(true);
        setWebglReady(false);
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

    domEl.addEventListener('webglcontextlost', onContextLost, false);
    domEl.addEventListener('webglcontextrestored', onContextRestored, false);
    document.addEventListener('visibilitychange', onVisibilityChange);

    // 5. Interactive Motion & Turntable Loop
    let rafId = 0;
    let timeoutId = 0;
    let clock = 0;
    let targetRotX = 0.25;
    let targetRotY = 0.35;
    let currentRotX = 0.25;
    let currentRotY = 0.35;
    let hasPaintedFirstFrame = false;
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

    const handleMouseMove = (e: MouseEvent) => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const x = (e.clientX - (rect.left + rect.width / 2)) / (rect.width * 2);
      const y = (e.clientY - (rect.top + rect.height / 2)) / (rect.height * 2);
      targetRotY = 0.35 + x * 1.5;
      targetRotX = 0.25 - y * 1.2;
    };

    window.addEventListener('mousemove', handleMouseMove, { passive: true });

    try {
      renderer.render(scene, camera);
      hasPaintedFirstFrame = true;
      setWebglReady(true);
    } catch {
      lost = true;
      setWebglFailed(true);
      setWebglReady(false);
      scheduleRecovery(1500);
    }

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

      clock += dt * 1.08;
      currentRotX += (targetRotX - currentRotX) * Math.min(1, dt * 4.8);
      currentRotY += (targetRotY - currentRotY) * Math.min(1, dt * 4.8);

      mainGroup.rotation.y = clock * 0.95 + currentRotY;
      mainGroup.rotation.x = currentRotX + Math.sin(clock * 0.65) * 0.12;
      mainGroup.rotation.z = Math.cos(clock * 0.5) * 0.08;

      pointLight.position.x = Math.sin(clock * 1.2) * 3.5;
      pointLight.position.y = Math.cos(clock * 0.9) * 3.5;

      try {
        renderer.render(scene, camera);
        if (!hasPaintedFirstFrame) {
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
      intersectionObserver?.disconnect();
      window.removeEventListener('mousemove', handleMouseMove);
      domEl.removeEventListener('webglcontextlost', onContextLost);
      domEl.removeEventListener('webglcontextrestored', onContextRestored);
      document.removeEventListener('visibilitychange', onVisibilityChange);

      mainGroup.remove(polyGroup);
      polyGeo.dispose();
      glassMat.dispose();
      edgesGeo.dispose();
      edgeLineMat.dispose();
      loadedTexture?.dispose();

      disposeWebGLRenderer(renderer, container);
    };
  }, [size, restoreAttempt]);

  const showFallback = webglFailed || contextLost || !webglReady;

  return (
    <div
      data-atmosphere-ignore="true"
      className={`relative flex items-center justify-center select-none ${className}`}
      style={{ width: `${size}px`, height: `${size}px` }}
    >
      {showFallback && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div className="w-[74%] h-[74%] rounded-full bg-slate-900/90 border border-white/15 shadow-lg flex items-center justify-center p-4">
            <img
              src={logoImg}
              alt="Jaystarbliss Studios"
              className="w-full h-full object-contain opacity-95"
            />
          </div>
        </div>
      )}
      <div
        ref={mountRef}
        className={`w-full h-full transition-opacity duration-200 ${
          webglReady && !contextLost && !webglFailed ? 'opacity-100' : 'opacity-0'
        }`}
      />
    </div>
  );
};

export default ThreeOctagonLogo;
