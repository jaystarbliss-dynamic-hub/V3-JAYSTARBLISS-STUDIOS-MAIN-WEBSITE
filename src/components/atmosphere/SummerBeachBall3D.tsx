/**
 * Genuine Procedural Three.js 3D Summer Beach Ball for Jaystarbliss Studios.
 *
 * - Mounted ONLY when Summer is active, route allows interactive 3D, deviceTier !== 'low',
 *   and reducedMotion is false.
 * - Composite THREE.Group with glossy 6-panel vinyl sphere (CanvasTexture + SRGBColorSpace + clearcoat),
 *   6 matte meridian seam ribs, top & bottom pole caps, raised inflation valve plug, and a dynamic
 *   soft contact shadow beneath the bounce floor.
 * - Occasional playful bounce arc across open viewport space (~8s active -> 13-18s calm pause)
 *   so it delights visitors without ever obstructing buttons, forms, or reading.
 * - Follows software-WebGL detection & afterDraw pacing, full resource disposal, and pointer-events: none.
 */

import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { AtmosphereIntensity } from '../../../api/_lib/atmosphere';
import {
  createResilientWebGLRenderer,
  disposeWebGLRenderer,
  scheduleNextRenderFrame,
} from '../../utils/webglManager';

interface SummerBeachBall3DProps {
  intensity: AtmosphereIntensity;
}

const PANEL_COLORS = ['#EF4444', '#FFFFFF', '#FACC15', '#FFFFFF', '#0EA5E9', '#FFFFFF'];

function createBeachBallTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const panelW = canvas.width / PANEL_COLORS.length;
    PANEL_COLORS.forEach((color, idx) => {
      ctx.fillStyle = color;
      ctx.fillRect(idx * panelW, 0, panelW + 1, canvas.height);

      // Subtle glossy vinyl specular band near each panel edge
      const seamGrad = ctx.createLinearGradient(idx * panelW, 0, idx * panelW + 6, 0);
      seamGrad.addColorStop(0, 'rgba(15, 23, 42, 0.14)');
      seamGrad.addColorStop(1, 'rgba(15, 23, 42, 0)');
      ctx.fillStyle = seamGrad;
      ctx.fillRect(idx * panelW, 0, 6, canvas.height);
    });

    // Subtle polar vinyl accent rings
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, 22);
    ctx.fillRect(0, canvas.height - 22, canvas.width, 22);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 60);
    grad.addColorStop(0, 'rgba(15, 23, 42, 0.34)');
    grad.addColorStop(0.55, 'rgba(15, 23, 42, 0.14)');
    grad.addColorStop(1, 'rgba(15, 23, 42, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

export const SummerBeachBall3D: React.FC<SummerBeachBall3DProps> = ({ intensity }) => {
  const mountRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const container = mountRef.current;
    if (!container || typeof window === 'undefined') return;

    const created = createResilientWebGLRenderer({
      antialias: true,
      alpha: true,
      preferredPower: 'low-power',
    });
    if (!created) return; // Graceful fallback if WebGL is unavailable

    const renderer = created.renderer;
    const isSoftwareGl = created.isSoftwareGl;

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isSoftwareGl ? 1 : 1.25));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.pointerEvents = 'none';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();

    // Orthographic-style crisp perspective framing across viewport width
    const camera = new THREE.PerspectiveCamera(
      36,
      Math.max(1, window.innerWidth) / Math.max(1, window.innerHeight),
      0.1,
      60
    );
    camera.position.set(0, 1.1, 14);
    camera.lookAt(0, 0.2, 0);

    // Environment & warm summer key + cool sky hemisphere lighting
    let envTarget: THREE.WebGLRenderTarget | null = null;
    if (!isSoftwareGl) {
      const pmrem = new THREE.PMREMGenerator(renderer);
      const roomEnv = new RoomEnvironment();
      envTarget = pmrem.fromScene(roomEnv, 0.04);
      roomEnv.dispose();
      scene.environment = envTarget.texture;
      pmrem.dispose();
    }

    const hemiLight = new THREE.HemisphereLight(0xfffbeb, 0x93c5fd, 0.85);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff7ed, 1.7);
    keyLight.position.set(6, 9, 8);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xbae6fd, 0.55);
    rimLight.position.set(-7, 4, -5);
    scene.add(rimLight);

    // Composite Procedural 3D Beach Ball Group (sphere + 6 seam ribs + 2 pole caps + valve plug)
    const ballGroup = new THREE.Group();
    const ballRadius = 0.56;

    const ballTexture = createBeachBallTexture();
    ballTexture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());

    const sphereGeo = new THREE.SphereGeometry(ballRadius, 36, 28);
    const sphereMat = new THREE.MeshPhysicalMaterial({
      map: ballTexture,
      roughness: 0.16,
      metalness: 0.02,
      clearcoat: 0.92,
      clearcoatRoughness: 0.12,
    });
    const sphereMesh = new THREE.Mesh(sphereGeo, sphereMat);
    ballGroup.add(sphereMesh);

    // 6 subtle matte vinyl weld seams
    const seamGeo = new THREE.TorusGeometry(ballRadius + 0.004, 0.008, 8, 40);
    const seamMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.52,
      metalness: 0.0,
    });
    for (let i = 0; i < 3; i += 1) {
      const seam = new THREE.Mesh(seamGeo, seamMat);
      seam.rotation.y = (i / 3) * Math.PI;
      ballGroup.add(seam);
    }

    // Top & bottom glossy white pole caps
    const capGeo = new THREE.CylinderGeometry(0.115, 0.14, 0.022, 24);
    const capMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.24,
      clearcoat: 0.7,
      clearcoatRoughness: 0.18,
    });
    const topCap = new THREE.Mesh(capGeo, capMat);
    topCap.position.y = ballRadius - 0.006;
    ballGroup.add(topCap);

    const bottomCap = new THREE.Mesh(capGeo, capMat);
    bottomCap.position.y = -(ballRadius - 0.006);
    bottomCap.rotation.x = Math.PI;
    ballGroup.add(bottomCap);

    // Small raised inflation valve nub near top cap
    const valveGeo = new THREE.CylinderGeometry(0.024, 0.028, 0.036, 12);
    const valveMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      roughness: 0.48,
    });
    const valveMesh = new THREE.Mesh(valveGeo, valveMat);
    valveMesh.position.set(0.06, ballRadius + 0.004, 0.04);
    valveMesh.rotation.z = -0.14;
    ballGroup.add(valveMesh);

    scene.add(ballGroup);

    // Grounded soft radial contact shadow plane that tracks ball X and scales with height
    const shadowTex = createContactShadowTexture();
    const shadowGeo = new THREE.PlaneGeometry(1.5, 0.55);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      opacity: 0.6,
      depthWrite: false,
    });
    const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
    shadowMesh.rotation.x = -Math.PI * 0.44;
    scene.add(shadowMesh);

    // Compute visible world bounds at z = 0
    const getWorldBounds = () => {
      const vFov = (camera.fov * Math.PI) / 180;
      const halfH = Math.tan(vFov / 2) * camera.position.z;
      const halfW = halfH * camera.aspect;
      return { halfW, halfH };
    };

    let bounds = getWorldBounds();
    const floorY = () => -bounds.halfH + ballRadius + 0.28;

    // Playful bounce cycle state: occasional arc across open space, then calm off-screen rest
    const restBase = intensity === 'expressive' ? 7 : intensity === 'standard' ? 11 : 15;
    let phase: 'active' | 'resting' = 'active';
    let restTimer = 0;
    let direction = 1;
    let posX = -bounds.halfW - 1.3;
    let posY = floorY() + 2.4;
    let velX = 2.6;
    let velY = 1.4;
    let spinX = 0.8;
    let spinZ = -2.4;

    const launchNewArc = () => {
      bounds = getWorldBounds();
      direction = Math.random() < 0.5 ? 1 : -1;
      posX = -direction * (bounds.halfW + 1.4);
      posY = floorY() + 2.0 + Math.random() * 1.4;
      velX = direction * (2.2 + Math.random() * 1.1);
      velY = 1.6 + Math.random() * 1.2;
      spinX = (Math.random() - 0.5) * 1.6;
      spinZ = -direction * (2.0 + Math.random() * 1.6);
      phase = 'active';
      ballGroup.visible = true;
      shadowMesh.visible = true;
      if (renderer) renderer.domElement.style.display = 'block';
    };

    launchNewArc();

    const onResize = () => {
      if (!renderer) return;
      camera.aspect = Math.max(1, window.innerWidth) / Math.max(1, window.innerHeight);
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
      bounds = getWorldBounds();
    };
    window.addEventListener('resize', onResize, { passive: true });

    let disposed = false;
    let contextLost = false;
    let rafId = 0;
    let timeoutId = 0;
    let lastMs = performance.now();

    const onContextLost = (e: Event) => {
      e.preventDefault();
      contextLost = true;
      renderer.domElement.style.display = 'none';
    };
    const onContextRestored = () => {
      contextLost = false;
      if (phase === 'active') {
        renderer.domElement.style.display = 'block';
      }
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost, false);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored, false);

    const afterDraw = (next: () => void) => {
      scheduleNextRenderFrame(renderer, isSoftwareGl, next, (handle) => {
        if (handle.rafId !== undefined) rafId = handle.rafId;
        if (handle.timeoutId !== undefined) timeoutId = handle.timeoutId;
      });
    };

    const tick = () => {
      if (disposed || !renderer) return;
      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.004, (now - lastMs) / 1000));
      lastMs = now;

      if (document.hidden || contextLost || renderer.getContext().isContextLost()) {
        rafId = requestAnimationFrame(tick);
        return;
      }

      if (phase === 'resting') {
        restTimer -= dt;
        if (restTimer <= 0) {
          launchNewArc();
        } else {
          rafId = requestAnimationFrame(tick);
          return;
        }
      }

      // Natural beach-ball gravity (light airy vinyl feel!)
      const gravity = -7.8;
      velY += gravity * dt;
      posX += velX * dt;
      posY += velY * dt;

      const fy = floorY();
      if (posY <= fy) {
        posY = fy;
        // Airy elastic bounce with gentle damping
        velY = Math.max(2.9, Math.abs(velY) * 0.78);
        // Squash-and-stretch impulse on bounce
        ballGroup.scale.set(1.08, 0.9, 1.08);
        spinZ = -Math.sign(velX) * (2.2 + Math.random() * 1.1);
      } else {
        // Recover elastic round shape smoothly
        ballGroup.scale.x += (1 - ballGroup.scale.x) * Math.min(1, dt * 10);
        ballGroup.scale.y += (1 - ballGroup.scale.y) * Math.min(1, dt * 10);
        ballGroup.scale.z += (1 - ballGroup.scale.z) * Math.min(1, dt * 10);
      }

      ballGroup.position.set(posX, posY, 0);
      ballGroup.rotation.x += spinX * dt;
      ballGroup.rotation.z += spinZ * dt;
      ballGroup.rotation.y += 0.55 * dt;

      // Update contact shadow right below ball on floor plane
      const heightAboveFloor = Math.max(0, posY - fy);
      const shadowFactor = Math.max(0.18, 1 - heightAboveFloor / 4.2);
      shadowMesh.position.set(posX, fy - ballRadius - 0.04, -0.1);
      shadowMesh.scale.set(shadowFactor, shadowFactor, 1);
      shadowMat.opacity = 0.55 * shadowFactor;

      // Exit cleanly off the far edge & enter calm rest period
      if ((direction > 0 && posX > bounds.halfW + 1.8) || (direction < 0 && posX < -bounds.halfW - 1.8)) {
        phase = 'resting';
        restTimer = restBase + Math.random() * 6;
        ballGroup.visible = false;
        shadowMesh.visible = false;
        renderer.clear();
        renderer.domElement.style.display = 'none';
      } else {
        renderer.render(scene, camera);
      }
      afterDraw(tick);
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      window.clearTimeout(timeoutId);
      window.removeEventListener('resize', onResize);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);

      sphereGeo.dispose();
      sphereMat.dispose();
      seamGeo.dispose();
      seamMat.dispose();
      capGeo.dispose();
      capMat.dispose();
      valveGeo.dispose();
      valveMat.dispose();
      shadowGeo.dispose();
      shadowMat.dispose();
      ballTexture.dispose();
      shadowTex.dispose();
      envTarget?.dispose();

      disposeWebGLRenderer(renderer, container);
    };
  }, [intensity]);

  return (
    <div
      ref={mountRef}
      data-atmosphere-layer="true"
      aria-hidden="true"
      className="fixed inset-0 pointer-events-none z-[36]"
    />
  );
};

export default SummerBeachBall3D;
