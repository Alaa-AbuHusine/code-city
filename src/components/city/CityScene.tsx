import { Suspense, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { Environment, Grid, Html, Lightformer, OrbitControls, Text } from "@react-three/drei";
import * as THREE from "three";
import { defaultCodeLayout, HOTSPOT_THRESHOLD, neighbours } from "@/lib/city";
import type { Building, CityModel, Edge } from "@/lib/city/types";
import { getState, setState, useApp, type ColorMode } from "@/lib/store";
import { buildingColor, districtColor } from "./colors";

const LABEL_FONT = `${import.meta.env.BASE_URL}fonts/ibm-plex-mono-latin-600-normal.woff`;
const SLAB = 0.14; // thickness of one district level
const CLICK_TOLERANCE = 6; // px of pointer travel still counted as a click

// ---------------------------------------------------------------------------
// Derived view: which buildings are solid, their current height, etc.
// ---------------------------------------------------------------------------

interface View {
  solid: Building[];
  ghost: Building[];
  heightOf: (b: Building) => number;
  baseY: (b: Building) => number;
  changedNow: Set<string>;
}

function useView(city: CityModel): View {
  const selected = useApp((s) => s.selected);
  const smellsOnly = useApp((s) => s.smellsOnly);
  const timeIndex = useApp((s) => s.timeIndex);

  const levels = useMemo(() => new Map(city.districts.map((d) => [d.id, d.level])), [city]);

  return useMemo(() => {
    const entry = timeIndex !== null ? city.timeline[timeIndex] : null;
    const heightOf = (b: Building) => {
      if (!entry) return b.height;
      const loc = entry.loc[b.id];
      return loc === undefined ? 0 : defaultCodeLayout.height(loc);
    };
    const baseY = (b: Building) => ((levels.get(b.district) ?? -1) + 1) * SLAB;
    const exists = (b: Building) => !entry || entry.loc[b.id] !== undefined;

    let focus: ((b: Building) => boolean) | null = null;
    if (selected) {
      const n = neighbours(city, selected);
      focus = (b) => n.has(b.id);
    } else if (smellsOnly) {
      focus = (b) => b.risk >= HOTSPOT_THRESHOLD;
    }

    const solid: Building[] = [];
    const ghost: Building[] = [];
    for (const b of city.buildings) {
      if (!exists(b)) continue;
      (focus === null || focus(b) ? solid : ghost).push(b);
    }
    return { solid, ghost, heightOf, baseY, changedNow: new Set(entry?.changed ?? []) };
  }, [city, selected, smellsOnly, timeIndex, levels]);
}

// ---------------------------------------------------------------------------
// Buildings
// ---------------------------------------------------------------------------

const unitBox = (() => {
  const g = new THREE.BoxGeometry(1, 1, 1);
  g.translate(0, 0.5, 0);
  return g;
})();

interface LayerProps {
  items: Building[];
  capacity: number;
  ghost?: boolean;
  view: View;
  colorMode: ColorMode;
  districtIndex: Map<string, number>;
}

function BuildingLayer({ items, capacity, ghost, view, colorMode, districtIndex }: LayerProps) {
  const ref = useRef<THREE.InstancedMesh>(null);

  const material = useMemo(
    () =>
      ghost
        ? new THREE.MeshBasicMaterial({ color: "#8fb0d6", transparent: true, opacity: 0.07, depthWrite: false })
        : new THREE.MeshPhysicalMaterial({ roughness: 0.42, metalness: 0.08, clearcoat: 0.35, clearcoatRoughness: 0.6, envMapIntensity: 0.9 }),
    [ghost],
  );

  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const o = new THREE.Object3D();
    const c = new THREE.Color();
    const accent = new THREE.Color("#5cc8ff");
    items.forEach((b, i) => {
      o.position.set(b.x, view.baseY(b), b.z);
      o.scale.set(b.width, Math.max(0.04, view.heightOf(b)), b.depth);
      o.updateMatrix();
      mesh.setMatrixAt(i, o.matrix);
      if (!ghost) {
        buildingColor(b, colorMode, districtIndex.get(b.district) ?? 0, c);
        if (view.changedNow.has(b.id)) c.lerp(accent, 0.7);
        mesh.setColorAt(i, c);
      }
    });
    mesh.count = items.length;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.computeBoundingBox();
  }, [items, view, colorMode, districtIndex, ghost]);

  const pick = (e: ThreeEvent<PointerEvent | MouseEvent>) => (e.instanceId === undefined ? null : items[e.instanceId] ?? null);

  return (
    <instancedMesh
      ref={ref}
      args={[unitBox, material, Math.max(1, capacity)]}
      castShadow={!ghost}
      receiveShadow={!ghost}
      frustumCulled={false}
      onPointerMove={(e) => {
        e.stopPropagation();
        const b = pick(e);
        if (b && getState().hovered !== b.id) setState({ hovered: b.id });
        setState({ pointer: { x: e.nativeEvent.clientX, y: e.nativeEvent.clientY } });
      }}
      onPointerOut={() => setState({ hovered: null })}
      onClick={(e) => {
        if (e.delta > CLICK_TOLERANCE) return;
        e.stopPropagation();
        const b = pick(e);
        if (b) setState({ selected: b.id });
      }}
    />
  );
}

function SelectionOutline({ city, view }: { city: CityModel; view: View }) {
  const selected = useApp((s) => s.selected);
  const geom = useMemo(() => new THREE.EdgesGeometry(unitBox), []);
  const b = selected ? city.buildings.find((x) => x.id === selected) : undefined;
  if (!b) return null;
  const h = Math.max(0.04, view.heightOf(b));
  return (
    <lineSegments geometry={geom} position={[b.x, view.baseY(b) - 0.02, b.z]} scale={[b.width + 0.25, h + 0.25, b.depth + 0.25]}>
      <lineBasicMaterial color="#e8f6ff" transparent opacity={0.95} />
    </lineSegments>
  );
}

// ---------------------------------------------------------------------------
// Districts: stacked slabs + blueprint outlines + labels
// ---------------------------------------------------------------------------

function Districts({ city }: { city: CityModel }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const bg = useMemo(() => new THREE.Color("#0a1322"), []);

  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const o = new THREE.Object3D();
    const c = new THREE.Color();
    city.districts.forEach((d, i) => {
      o.position.set(d.x, d.level * SLAB, d.z);
      o.scale.set(d.width, SLAB, d.depth);
      o.updateMatrix();
      mesh.setMatrixAt(i, o.matrix);
      c.set(districtColor(d.colorIndex)).lerp(bg, Math.max(0.55, 0.82 - d.level * 0.07));
      mesh.setColorAt(i, c);
    });
    mesh.count = city.districts.length;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [city, bg]);

  const outlines = useMemo(() => {
    const pts: number[] = [];
    const cols: number[] = [];
    const c = new THREE.Color();
    for (const d of city.districts) {
      const y = (d.level + 1) * SLAB + 0.005;
      const x0 = d.x - d.width / 2, x1 = d.x + d.width / 2, z0 = d.z - d.depth / 2, z1 = d.z + d.depth / 2;
      const seg = [x0, z0, x1, z0, x1, z0, x1, z1, x1, z1, x0, z1, x0, z1, x0, z0];
      c.set(districtColor(d.colorIndex)).lerp(bg, 0.35);
      for (let i = 0; i < seg.length; i += 2) {
        pts.push(seg[i], y, seg[i + 1]);
        cols.push(c.r, c.g, c.b);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(cols, 3));
    return g;
  }, [city, bg]);

  const labelled = useMemo(
    () => city.districts.filter((d) => d.level === 0 || (d.level === 1 && Math.min(d.width, d.depth) > 14)),
    [city],
  );

  return (
    <group>
      <instancedMesh ref={ref} args={[unitBox, undefined, Math.max(1, city.districts.length)]} receiveShadow frustumCulled={false}>
        <meshStandardMaterial roughness={0.95} metalness={0} />
      </instancedMesh>
      <lineSegments geometry={outlines}>
        <lineBasicMaterial vertexColors transparent opacity={0.8} />
      </lineSegments>
      <Suspense fallback={null}>
      {labelled.map((d) => (
        <Text
          key={d.id}
          font={LABEL_FONT}
          position={[d.x, (d.level + 1) * SLAB + 0.02, d.z + d.depth / 2 - 0.35]}
          rotation={[-Math.PI / 2, 0, 0]}
          fontSize={Math.max(0.45, Math.min(d.level === 0 ? 2.2 : 1.2, d.width / 14))}
          anchorX="center"
          anchorY="bottom"
          color={districtColor(d.colorIndex)}
          fillOpacity={0.9}
          maxWidth={d.width * 0.95}
        >
          {d.name}
        </Text>
      ))}
      </Suspense>
    </group>
  );
}

// ---------------------------------------------------------------------------
// Dependency arcs (one LineSegments geometry, quadratic Bézier per edge)
// ---------------------------------------------------------------------------

const OUT = new THREE.Color("#ffb347");
const IN = new THREE.Color("#5cc8ff");
const DIM = new THREE.Color("#3e6fa3");

function Arcs({ city, view }: { city: CityModel; view: View }) {
  const selected = useApp((s) => s.selected);
  const hovered = useApp((s) => s.hovered);
  const showAll = useApp((s) => s.showAllArcs);
  const timeIndex = useApp((s) => s.timeIndex);
  const focusId = selected ?? hovered;

  const byId = useMemo(() => new Map(city.buildings.map((b) => [b.id, b])), [city]);
  const diag = Math.hypot(city.bounds.width, city.bounds.depth);

  const geometry = useMemo(() => {
    const entry = timeIndex !== null ? city.timeline[timeIndex] : null;
    const alive = (id: string) => !entry || entry.loc[id] !== undefined;
    const list: Array<[Edge, THREE.Color, number]> = [];
    for (const e of city.edges) {
      if (!alive(e.from) || !alive(e.to)) continue;
      if (focusId && e.from === focusId) list.push([e, OUT, 1]);
      else if (focusId && e.to === focusId) list.push([e, IN, 1]);
      else if (showAll) list.push([e, DIM, 0.45]);
    }
    const pts: number[] = [];
    const cols: number[] = [];
    const a = new THREE.Vector3(), b = new THREE.Vector3(), m = new THREE.Vector3(), p = new THREE.Vector3(), q = new THREE.Vector3();
    const SEG = 20;
    for (const [e, color, strength] of list) {
      const s = byId.get(e.from), t = byId.get(e.to);
      if (!s || !t) continue;
      a.set(s.x, view.baseY(s) + view.heightOf(s), s.z);
      b.set(t.x, view.baseY(t) + view.heightOf(t), t.z);
      const dist = a.distanceTo(b);
      m.addVectors(a, b).multiplyScalar(0.5);
      m.y = Math.max(a.y, b.y) + Math.min(diag * 0.25, 1.5 + dist * 0.45);
      for (let i = 0; i < SEG; i++) {
        bezier(a, m, b, i / SEG, p);
        bezier(a, m, b, (i + 1) / SEG, q);
        pts.push(p.x, p.y, p.z, q.x, q.y, q.z);
        // brighter at the target end so direction reads at a glance
        const f0 = strength * (0.35 + 0.65 * (i / SEG));
        const f1 = strength * (0.35 + 0.65 * ((i + 1) / SEG));
        cols.push(color.r * f0, color.g * f0, color.b * f0, color.r * f1, color.g * f1, color.b * f1);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(cols, 3));
    return g;
  }, [city, byId, view, focusId, showAll, timeIndex, diag]);

  useEffect(() => () => geometry.dispose(), [geometry]);

  return (
    <lineSegments geometry={geometry} renderOrder={10}>
      <lineBasicMaterial vertexColors transparent opacity={0.95} blending={THREE.AdditiveBlending} depthWrite={false} />
    </lineSegments>
  );
}

function bezier(a: THREE.Vector3, c: THREE.Vector3, b: THREE.Vector3, t: number, out: THREE.Vector3) {
  const u = 1 - t;
  return out.set(
    u * u * a.x + 2 * u * t * c.x + t * t * b.x,
    u * u * a.y + 2 * u * t * c.y + t * t * b.y,
    u * u * a.z + 2 * u * t * c.z + t * t * b.z,
  );
}

// ---------------------------------------------------------------------------
// Risk tags for the smells filter
// ---------------------------------------------------------------------------

function RiskTags({ view }: { view: View }) {
  const smellsOnly = useApp((s) => s.smellsOnly);
  const selected = useApp((s) => s.selected);
  if (!smellsOnly || selected) return null;
  const top = [...view.solid].sort((a, b) => b.risk - a.risk).slice(0, 40);
  return (
    <>
      {top.map((b) => (
        <Html key={b.id} position={[b.x, view.baseY(b) + view.heightOf(b) + 0.6, b.z]} center zIndexRange={[4, 0]} style={{ pointerEvents: "none" }}>
          <div className="risk-tag">{Math.round(b.risk * 100)}</div>
        </Html>
      ))}
    </>
  );
}

// ---------------------------------------------------------------------------
// Camera: glide the orbit target to the selected building
// ---------------------------------------------------------------------------

function CameraRig({ city, view }: { city: CityModel; view: View }) {
  const selected = useApp((s) => s.selected);
  const controls = useThree((s) => s.controls) as unknown as { target: THREE.Vector3; update: () => void } | null;
  const goal = useRef<THREE.Vector3 | null>(null);

  useEffect(() => {
    const b = selected ? city.buildings.find((x) => x.id === selected) : null;
    goal.current = b ? new THREE.Vector3(b.x, view.baseY(b) + view.heightOf(b) / 2, b.z) : null;
  }, [selected, city, view]);

  useFrame(() => {
    if (!controls || !goal.current) return;
    controls.target.lerp(goal.current, 0.08);
    controls.update();
    if (controls.target.distanceTo(goal.current) < 0.02) goal.current = null;
  });
  return null;
}

// ---------------------------------------------------------------------------
// Scene root
// ---------------------------------------------------------------------------

export default function CityScene({ city }: { city: CityModel }) {
  const view = useView(city);
  const colorMode = useApp((s) => s.colorMode);
  const districtIndex = useMemo(() => {
    const top = new Map(city.districts.map((d) => [d.id, d.colorIndex]));
    return new Map(city.buildings.map((b) => [b.district, top.get(b.district) ?? 0]));
  }, [city]);

  const size = Math.max(city.bounds.width, city.bounds.depth, 10);
  const down = useRef({ x: 0, y: 0 });

  // Frame the whole city: bounding-sphere radius → camera distance for the vertical FOV.
  const FOV = 42;
  const maxH = city.buildings.reduce((m, b) => Math.max(m, b.height), 1);
  const radius = 0.5 * Math.hypot(city.bounds.width, city.bounds.depth, maxH);
  const dist = (radius / Math.sin(((FOV / 2) * Math.PI) / 180)) * 0.95;
  const dir = new THREE.Vector3(0.55, 0.62, 0.78).normalize();
  const camPos: [number, number, number] = [dir.x * dist, dir.y * dist + maxH * 0.15, dir.z * dist];

  return (
    <Canvas
      shadows
      dpr={[1, 2]}
      camera={{ position: camPos, fov: FOV, near: 0.1, far: dist * 12 }}
      gl={{ antialias: true, powerPreference: "high-performance" }}
      onPointerDown={(e) => (down.current = { x: e.clientX, y: e.clientY })}
      onPointerMissed={(e) => {
        if (Math.hypot(e.clientX - down.current.x, e.clientY - down.current.y) <= CLICK_TOLERANCE) setState({ selected: null });
      }}
    >
      <color attach="background" args={["#070c16"]} />
      <fog attach="fog" args={["#070c16", dist * 1.2, dist * 3.5]} />

      <ambientLight intensity={0.35} />
      <hemisphereLight args={["#bcd8ff", "#0a1322", 0.45]} />
      <directionalLight
        position={[size * 0.4, size * 0.9, size * 0.25]}
        intensity={1.6}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-0.0004}
        shadow-camera-left={-size * 0.75}
        shadow-camera-right={size * 0.75}
        shadow-camera-top={size * 0.75}
        shadow-camera-bottom={-size * 0.75}
        shadow-camera-far={size * 3}
      />
      <Environment resolution={256} frames={1}>
        <Lightformer form="rect" intensity={2.2} color="#9fd8ff" position={[0, 6, -9]} scale={[16, 3, 1]} />
        <Lightformer form="rect" intensity={1.2} color="#ffffff" position={[-8, 4, 4]} rotation-y={Math.PI / 2} scale={[10, 2, 1]} />
        <Lightformer form="ring" intensity={1.5} color="#ffb070" position={[8, 3, 6]} scale={3} />
      </Environment>

      <Grid
        position={[0, -0.01, 0]}
        infiniteGrid
        cellSize={1}
        sectionSize={8}
        cellThickness={0.5}
        sectionThickness={0.9}
        cellColor="#13213a"
        sectionColor="#1f3a5f"
        fadeDistance={dist * 2.4}
        fadeStrength={1.2}
      />

      <Districts city={city} />
      <BuildingLayer items={view.solid} capacity={city.buildings.length} view={view} colorMode={colorMode} districtIndex={districtIndex} />
      <BuildingLayer items={view.ghost} capacity={city.buildings.length} ghost view={view} colorMode={colorMode} districtIndex={districtIndex} />
      <SelectionOutline city={city} view={view} />
      <Arcs city={city} view={view} />
      <RiskTags view={view} />

      <OrbitControls
        makeDefault
        enableDamping
        dampingFactor={0.08}
        maxPolarAngle={Math.PI * 0.47}
        minDistance={3}
        maxDistance={dist * 2.5}
        target={[0, maxH * 0.15, 0]}
        screenSpacePanning={false}
      />
      <CameraRig city={city} view={view} />
    </Canvas>
  );
}
