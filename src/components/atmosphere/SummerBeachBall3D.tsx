import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  createResilientWebGLRenderer,
  disposeWebGLRenderer,
  scheduleNextRenderFrame,
} from '../../utils/webglManager';

export interface SummerBeachBall3DProps {
  reducedMotion?: boolean;
  paused?: boolean;
}

function createBeachBallPanelTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const colors = ['#EF4444', '#FFFFFF', '#2563EB', '#FFFFFF', '#FACC15', '#FFFFFF'];
    const stripeW = canvas.width / colors.length;
    colors.forEach((col, i) => {
      ctx.fillStyle = col;
      ctx.fillRect(i * stripeW, 0, stripeW + 1, canvas.height);
      // Subtle seam crease between vinyl panels
      ctx.fillStyle = 'rgba(15, 23, 42, 0.14)';
      ctx.fillRect(i * stripeW, 0, 2, canvas.height);
    });
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Genuine composite procedural Three.js 3D beach ball for Summer Atmosphere:
 * - 6-panel gloss clearcoat vinyl sphere + molded seam rings + polar end caps + recessed inflation valve
 * - Soft contact shadow plane underneath
 * - RoomEnvironment IBL reflections, software-GL pacing, and complete GPU disposal
 * - Automatically yields when primary 3D scenes are active or document is hidden
 */
export const SummerBeachBall3D: React.FC<SummerBeachBall3DProps> = ({
  reducedMotion = false,
  paused = false,
}) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  useEffect(() => {
    const container = hostRef.current;
    if (!container || reducedMotion) return;

    const created = createResilientWebGLRenderer({
      alpha: true,
      antialias: true,
      maxPixelRatio: 1.5,
    });
    if (!created) return;

    const { renderer, software } = created;
    const size = 96;
    renderer.setSize(size, size);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 30);
    camera.position.set(0, 0.45, 3.6);
    camera.lookAt(0, 0, 0);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;

    const keyLight = new THREE.DirectionalLight(0xfffbeb, 2.2);
    keyLight.position.set(3, 5, 4);
    scene.add(keyLight);

    const fillLight = new THREE.HemisphereLight(0xe0f2fe, 0xfde68a, 0.9);
    scene.add(fillLight);

    const disposables: Array<{ dispose: () => void }> = [];

    // Composite 3D beach ball group (vinyl shell, pole caps, seam rings, inflation valve, plug)
    const ballGroup = new THREE.Group();
    scene.add(ballGroup);

    const panelTexture = createBeachBallPanelTexture();
    disposables.push(panelTexture);

    const shellGeo = new THREE.SphereGeometry(0.78, 36, 28);
    const shellMat = new THREE.MeshPhysicalMaterial({
      map: panelTexture,
      roughness: 0.18,
      metalness: 0.02,
      clearcoat: 0.85,
      clearcoatRoughness: 0.14,
    });
    const shellMesh = new THREE.Mesh(shellGeo, shellMat);
    ballGroup.add(shellMesh);
    disposables.push(shellGeo, shellMat);

    // Top & bottom molded pole caps
    const capGeo = new THREE.CylinderGeometry(0.21, 0.24, 0.045, 24);
    const capMat = new THREE.MeshPhysicalMaterial({
      color: 0xf8fafc,
      roughness: 0.22,
      clearcoat: 0.7,
    });
    const topCap = new THREE.Mesh(capGeo, capMat);
    topCap.position.y = 0.765;
    const bottomCap = new THREE.Mesh(capGeo, capMat);
    bottomCap.position.y = -0.765;
    ballGroup.add(topCap, bottomCap);
    disposables.push(capGeo, capMat);

    // Subtle molded vinyl seam torus rings at poles
    const seamGeo = new THREE.TorusGeometry(0.225, 0.012, 10, 28);
    const seamMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.4 });
    const topSeam = new THREE.Mesh(seamGeo, seamMat);
    topSeam.rotation.x = Math.PI / 2;
    topSeam.position.y = 0.76;
    const bottomSeam = new THREE.Mesh(seamGeo, seamMat);
    bottomSeam.rotation.x = Math.PI / 2;
    bottomSeam.position.y = -0.76;
    ballGroup.add(topSeam, bottomSeam);
    disposables.push(seamGeo, seamMat);

    // Recessed inflation valve collar & plug on upper hemisphere
    const valveGeo = new THREE.CylinderGeometry(0.06, 0.068, 0.05, 16);
    const valveMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.35 });
    const valve = new THREE.Mesh(valveGeo, valveMat);
    valve.position.set(0.18, 0.74, 0.12);
    valve.rotation.set(0.22, 0, -0.25);
    const plugGeo = new THREE.CylinderGeometry(0.032, 0.032, 0.03, 12);
    const plug = new THREE.Mesh(plugGeo, valveMat);
    plug.position.set(0.19, 0.765, 0.125);
    plug.rotation.copy(valve.rotation);
    ballGroup.add(valve, plug);
    disposables.push(valveGeo, plugGeo, valveMat);

    // Soft ground contact shadow disc beneath bouncing ball
    const shadowGeo = new THREE.CircleGeometry(0.72, 24);
    const shadowMat = new THREE.MeshBasicMaterial({
      color: 0x0f172a,
      transparent: true,
      opacity: 0.2,
      depthWrite: false,
    });
    const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
    shadowMesh.rotation.x = -Math.PI / 2;
    shadowMesh.position.y = -0.96;
    scene.add(shadowMesh);
    disposables.push(shadowGeo, shadowMat);

    let disposed = false;
    let frameHandle: { cancel: () => void } | null = null;
    let t = 0;

    const tick = () => {
      if (disposed) return;

      if (!document.hidden && !pausedRef.current) {
        t += software ? 0.045 : 0.022;
        const bounce = Math.abs(Math.sin(t * 1.45));
        ballGroup.position.y = -0.14 + bounce * 0.24;
        ballGroup.rotation.y += software ? 0.025 : 0.012;
        ballGroup.rotation.x = Math.sin(t * 0.9) * 0.24;
        ballGroup.rotation.z = Math.cos(t * 0.7) * 0.16;

        const shadowScale = 1.0 - bounce * 0.28;
        shadowMesh.scale.set(shadowScale, shadowScale, 1);
        shadowMat.opacity = 0.22 * shadowScale;

        renderer.render(scene, camera);
      }

      frameHandle = scheduleNextRenderFrame(tick, software, 44);
    };
    tick();

    return () => {
      disposed = true;
      frameHandle?.cancel();
      scene.environment = null;
      envTarget.dispose();
      pmrem.dispose();
      disposables.forEach((d) => d.dispose());
      disposeWebGLRenderer(renderer, container);
    };
  }, [reducedMotion]);

  if (reducedMotion || paused) return null;

  return (
    <div
      ref={hostRef}
      aria-hidden="true"
      className="pointer-events-none fixed bottom-4 right-24 z-20 w-24 h-24 opacity-90 select-none hidden sm:block"
    />
  );
};

export default SummerBeachBall3D;
