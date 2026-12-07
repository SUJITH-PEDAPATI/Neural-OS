"use client";

import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Line } from "@react-three/drei/core/Line";
import { useEffect, useLayoutEffect, useMemo, useRef, type MutableRefObject } from "react";
import { Color, MathUtils, Object3D, Vector3, type Group, type InstancedMesh, type Mesh } from "three";
import type { ResolvedTheme } from "@/lib/theme";
import type { CoreStatus } from "./neural-core";

type Pointer = MutableRefObject<{ x: number; y: number; hover: boolean }>;
type SceneProps = {
  theme: ResolvedTheme;
  status: CoreStatus;
  pointer: Pointer;
  animate: boolean;
  visible: boolean;
  lowPower: boolean;
  onReady: () => void;
  onContextLost: () => void;
};

const statusHue = {
  idle: "--primary", listening: "--accent", processing: "--secondary",
  speaking: "--accent", collaborating: "--primary", success: "--success", error: "--danger",
} satisfies Record<CoreStatus, string>;

function spherePoints(count: number, radius: number) {
  return Array.from({ length: count }, (_, index) => {
    const y = 1 - ((index + .5) / count) * 2;
    const ring = Math.sqrt(1 - y * y);
    const angle = index * Math.PI * (3 - Math.sqrt(5));
    return new Vector3(Math.cos(angle) * ring, y, Math.sin(angle) * ring).multiplyScalar(radius);
  });
}

const orbit = (radius: number) => Array.from({ length: 81 }, (_, i) => {
  const angle = (i / 80) * Math.PI * 2;
  return new Vector3(Math.cos(angle) * radius, Math.sin(angle) * radius, 0);
});

function Structure({ theme, status, pointer, animate, visible, lowPower }: Omit<SceneProps, "onReady" | "onContextLost">) {
  const field = useRef<Group>(null);
  const core = useRef<Mesh>(null);
  const nodes = useRef<InstancedMesh>(null);
  const dust = useRef<InstancedMesh>(null);
  const elapsed = useRef(0);
  const invalidate = useThree((state) => state.invalidate);
  const palette = useMemo(() => {
    const tokens = getComputedStyle(document.documentElement);
    const color = (token: string) => new Color().setHSL(...tokens.getPropertyValue(token).trim().split(/\s+/).map((value, index) => parseFloat(value) / (index === 0 ? 360 : 100)) as [number, number, number], "srgb");
    return { primary: color(statusHue[status]), blue: color("--secondary"), cyan: color("--accent"), light: theme === "light" };
  }, [status, theme]);
  const points = useMemo(() => spherePoints(lowPower ? 36 : 72, 1.09), [lowPower]);
  const particles = useMemo(() => spherePoints(lowPower ? 30 : 64, 1.68), [lowPower]);
  const segments = useMemo(() => {
    const values: number[] = [];
    points.forEach((a, i) => points.slice(i + 1).forEach((b) => {
      if (a.distanceToSquared(b) < (lowPower ? .65 : .43)) values.push(a.x, a.y, a.z, b.x, b.y, b.z);
    }));
    return new Float32Array(values);
  }, [lowPower, points]);
  const rings = useMemo(() => [orbit(1.38), orbit(1.57), orbit(1.73)], []);

  useLayoutEffect(() => {
    const marker = new Object3D();
    const paint = (mesh: InstancedMesh | null, positions: Vector3[]) => {
      if (!mesh) return;
      positions.forEach((position, index) => {
        marker.position.copy(position);
        marker.scale.setScalar(index % 8 === 0 ? 1.65 : .72 + (index % 4) * .11);
        marker.updateMatrix();
        mesh.setMatrixAt(index, marker.matrix);
        mesh.setColorAt(index, index % 3 ? palette.blue : palette.cyan);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
    };
    paint(nodes.current, points);
    paint(dust.current, particles);
    if (visible) invalidate();
  }, [invalidate, palette, particles, points, visible]);

  useEffect(() => {
    if (!animate || status !== "idle") return;
    const interval = setInterval(invalidate, 1000 / 24);
    return () => clearInterval(interval);
  }, [animate, invalidate, status]);

  useFrame((_state, delta) => {
    if (!animate || !field.current || !core.current || !dust.current) return;
    const speed = status === "idle" ? .12 : status === "error" ? .18 : .38;
    const step = Math.min(delta, .05);
    elapsed.current += step;
    field.current.rotation.y += step * speed;
    field.current.rotation.x = MathUtils.damp(field.current.rotation.x, -.12 + pointer.current.y * .55, 4, step);
    field.current.rotation.z = MathUtils.damp(field.current.rotation.z, pointer.current.x * .65, 4, step);
    const pulse = Math.sin(elapsed.current * (status === "idle" ? 1.4 : 4)) * (status === "idle" ? .03 : .09);
    core.current.scale.setScalar(MathUtils.damp(core.current.scale.x, 1 + pulse + (pointer.current.hover ? .14 : 0), 5, step));
    dust.current.rotation.y -= step * speed * .7;
    if (status !== "idle") invalidate();
  });

  return <group ref={field} rotation={[-.12, .22, .1]}>
    <mesh ref={core}>
      <icosahedronGeometry args={[.44, 3]}/>
      <meshPhysicalMaterial color={palette.primary} emissive={palette.primary} emissiveIntensity={palette.light ? .14 : .56} roughness={.24} clearcoat={.72} transparent opacity={.89}/>
    </mesh>
    <mesh rotation={[.35, .4, 0]}>
      <icosahedronGeometry args={[.61, 1]}/>
      <meshBasicMaterial color={palette.primary} wireframe transparent opacity={theme === "dark" ? .37 : .28}/>
    </mesh>
    <lineSegments>
      <bufferGeometry><bufferAttribute attach="attributes-position" args={[segments, 3]}/></bufferGeometry>
      <lineBasicMaterial color={palette.primary} transparent opacity={theme === "dark" ? .37 : .28}/>
    </lineSegments>
    <instancedMesh ref={nodes} args={[undefined, undefined, points.length]}>
      <sphereGeometry args={[.026, 8, 6]}/><meshBasicMaterial/>
    </instancedMesh>
    <instancedMesh ref={dust} args={[undefined, undefined, particles.length]}>
      <sphereGeometry args={[.012, 5, 4]}/><meshBasicMaterial transparent opacity={theme === "dark" ? .52 : .35}/>
    </instancedMesh>
    <group rotation={[1.05, .22, -.25]}><Line points={rings[0]} color={palette.primary} lineWidth={1.2} transparent opacity={.6}/></group>
    <group rotation={[.7, -.4, .54]}><Line points={rings[1]} color={palette.cyan} lineWidth={1} transparent opacity={.36}/></group>
    {!lowPower && <group rotation={[1.3, .48, .9]}><Line points={rings[2]} color={palette.blue} lineWidth={.8} transparent opacity={.34}/></group>}
  </group>;
}

function SceneEvents({ animate, onReady, onContextLost }: Pick<SceneProps, "animate" | "onReady" | "onContextLost">) {
  const { gl, invalidate } = useThree();
  useEffect(() => {
    const canvas = gl.domElement;
    const onLoss = (event: Event) => { event.preventDefault(); onContextLost(); };
    canvas.addEventListener("webglcontextlost", onLoss);
    onReady();
    if (animate) invalidate();
    return () => canvas.removeEventListener("webglcontextlost", onLoss);
  }, [animate, gl, invalidate, onContextLost, onReady]);
  return null;
}

export default function NeuralScene({ onReady, onContextLost, ...props }: SceneProps) {
  return <Canvas className="pointer-events-none" dpr={props.lowPower ? 1 : [1, 1.5]} frameloop={props.visible ? "demand" : "never"}
    camera={{ position: [0, .08, 4.5], fov: 47 }}
    gl={{ alpha: true, antialias: !props.lowPower, powerPreference: "low-power" }}>
    <ambientLight intensity={props.theme === "dark" ? 1.2 : 1.8}/>
    <directionalLight position={[2, 3, 4]} intensity={2.2}/>
    <Structure {...props}/>
    <SceneEvents animate={props.animate} onReady={onReady} onContextLost={onContextLost}/>
  </Canvas>;
}
