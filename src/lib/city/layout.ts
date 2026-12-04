// Nested squarified treemap (Bruls, Huizing & van Wijk, 2000).
//
// Folders (or schemas) become nested districts; files (or tables) become
// buildings in the leaf cells. The output is in "city units" and centred on
// the origin so the 3D scene can use it directly (x → X axis, z → Z axis).

import type { District } from "./types";

export interface LayoutItem {
  id: string;
  /** District path, e.g. "src/lib" for code or "public" for a schema. "" = root. */
  district: string;
  baseMetric: number;
  heightMetric: number;
}

export interface Placement {
  x: number;
  z: number;
  width: number;
  depth: number;
  height: number;
}

export interface LayoutOptions {
  /** Footprint side (before the gap) for a building with the given base metric. */
  side?: (baseMetric: number) => number;
  height?: (heightMetric: number) => number;
  /** Margin inside each district. */
  pad?: number;
  /** Street width between buildings. */
  gap?: number;
  /** Split district paths on "/" into nested districts (code). Off for schemas. */
  nested?: boolean;
}

export interface LayoutResult {
  districts: District[];
  placements: Map<string, Placement>;
  bounds: { width: number; depth: number };
}

export interface Rect {
  x: number; // min x
  z: number; // min z
  w: number;
  h: number;
}

export const defaultCodeLayout: Required<Omit<LayoutOptions, "nested">> = {
  side: (functions) => 1.2 + 0.55 * Math.sqrt(Math.max(0, functions)),
  height: (loc) => 0.4 + 0.5 * Math.sqrt(Math.max(0, loc)),
  pad: 1.2,
  gap: 0.6,
};

export const defaultSchemaLayout: Required<Omit<LayoutOptions, "nested">> = {
  side: (idxAndConstraints) => 2 + 0.7 * Math.sqrt(Math.max(0, idxAndConstraints)),
  height: (columns) => 0.6 + 0.4 * Math.max(0, columns),
  pad: 1.6,
  gap: 1.2,
};

// ---------------------------------------------------------------------------
// Squarify
// ---------------------------------------------------------------------------

/**
 * Lay out `weights` (any positive numbers) inside `rect`, keeping cells as
 * close to square as possible. Returned rects are in the same order as input.
 * Cell areas are proportional to the weights.
 */
export function squarify(weights: number[], rect: Rect): Rect[] {
  const out: Rect[] = new Array(weights.length);
  const total = weights.reduce((a, b) => a + Math.max(0, b), 0);
  if (weights.length === 0) return out;
  if (total <= 0 || rect.w <= 0 || rect.h <= 0) {
    for (let i = 0; i < weights.length; i++) out[i] = { x: rect.x, z: rect.z, w: 0, h: 0 };
    return out;
  }

  const scale = (rect.w * rect.h) / total;
  // Sort by area descending; ties broken by index for determinism.
  const order = weights
    .map((w, i) => ({ i, a: Math.max(0, w) * scale }))
    .sort((p, q) => q.a - p.a || p.i - q.i);

  let free: Rect = { ...rect };
  let row: typeof order = [];

  const worst = (r: typeof order, side: number): number => {
    if (r.length === 0) return Infinity;
    let sum = 0, max = -Infinity, min = Infinity;
    for (const c of r) {
      sum += c.a;
      if (c.a > max) max = c.a;
      if (c.a < min) min = c.a;
    }
    if (min <= 0) return Infinity;
    const s2 = side * side, sum2 = sum * sum;
    return Math.max((s2 * max) / sum2, sum2 / (s2 * min));
  };

  const layoutRow = (r: typeof order) => {
    const sum = r.reduce((a, c) => a + c.a, 0);
    if (free.w >= free.h) {
      // Column on the left, stacked along z.
      const colW = free.h > 0 ? sum / free.h : 0;
      let z = free.z;
      for (const c of r) {
        const h = colW > 0 ? c.a / colW : 0;
        out[c.i] = { x: free.x, z, w: colW, h };
        z += h;
      }
      free = { x: free.x + colW, z: free.z, w: Math.max(0, free.w - colW), h: free.h };
    } else {
      // Row on top, laid along x.
      const rowH = free.w > 0 ? sum / free.w : 0;
      let x = free.x;
      for (const c of r) {
        const w = rowH > 0 ? c.a / rowH : 0;
        out[c.i] = { x, z: free.z, w, h: rowH };
        x += w;
      }
      free = { x: free.x, z: free.z + rowH, w: free.w, h: Math.max(0, free.h - rowH) };
    }
  };

  for (const cell of order) {
    const side = Math.min(free.w, free.h);
    if (row.length === 0 || worst([...row, cell], side) <= worst(row, side)) {
      row.push(cell);
    } else {
      layoutRow(row);
      row = [cell];
    }
  }
  if (row.length) layoutRow(row);
  return out;
}

// ---------------------------------------------------------------------------
// Nested city layout
// ---------------------------------------------------------------------------

interface Node {
  id: string;
  name: string;
  children: Map<string, Node>;
  items: LayoutItem[];
  weight: number; // area incl. padding, filled by computeWeights
}

const newNode = (id: string): Node => ({
  id,
  name: id.slice(id.lastIndexOf("/") + 1) || id,
  children: new Map(),
  items: [],
  weight: 0,
});

export function layoutCity(items: LayoutItem[], options: LayoutOptions = {}): LayoutResult {
  const base = options.nested === false ? defaultSchemaLayout : defaultCodeLayout;
  const side = options.side ?? base.side;
  const height = options.height ?? base.height;
  const pad = options.pad ?? base.pad;
  const gap = options.gap ?? base.gap;
  const nested = options.nested ?? true;

  // Build the district tree.
  const root = newNode("");
  for (const it of items) {
    let node = root;
    if (it.district) {
      const segs = nested ? it.district.split("/") : [it.district];
      let path = "";
      for (const seg of segs) {
        path = path ? `${path}/${seg}` : seg;
        let child = node.children.get(seg);
        if (!child) node.children.set(seg, (child = newNode(path)));
        node = child;
      }
    }
    node.items.push(it);
  }

  const leafArea = (it: LayoutItem) => (side(it.baseMetric) + gap) ** 2;
  const computeWeights = (node: Node): number => {
    let inner = 0;
    for (const it of node.items) inner += leafArea(it);
    for (const c of node.children.values()) inner += computeWeights(c);
    // A district's footprint = its content plus a padded border.
    node.weight = node === root ? inner : (Math.sqrt(inner) + 2 * pad) ** 2;
    return node.weight;
  };
  computeWeights(root);

  // Root rect: a square (slightly wider than deep reads better from the default camera).
  const total = root.weight;
  const W = Math.sqrt(total * 1.2);
  const H = total / W;
  const rootRect: Rect = { x: -W / 2, z: -H / 2, w: W, h: H };

  const districts: District[] = [];
  const placements = new Map<string, Placement>();
  const topLevel = [...root.children.keys()].sort();

  const place = (node: Node, rect: Rect, level: number, colorIndex: number) => {
    const children = [...node.children.values()].sort((a, b) => a.id.localeCompare(b.id));
    const leaves = [...node.items].sort((a, b) => a.id.localeCompare(b.id));
    const weights = [...children.map((c) => c.weight), ...leaves.map(leafArea)];
    const rects = squarify(weights, rect);

    children.forEach((child, i) => {
      const r = rects[i];
      const ci = level === -1 ? topLevel.indexOf(child.name) : colorIndex;
      districts.push({
        id: child.id,
        name: child.name,
        level: level + 1,
        colorIndex: ci,
        x: r.x + r.w / 2,
        z: r.z + r.h / 2,
        width: r.w,
        depth: r.h,
      });
      place(child, inset(r, pad), level + 1, ci);
    });

    leaves.forEach((it, j) => {
      const r = rects[children.length + j];
      placements.set(it.id, {
        x: r.x + r.w / 2,
        z: r.z + r.h / 2,
        width: Math.max(0.2, r.w - gap),
        depth: Math.max(0.2, r.h - gap),
        height: height(it.heightMetric),
      });
    });
  };
  place(root, rootRect, -1, 0);

  return { districts, placements, bounds: { width: W, depth: H } };
}

function inset(r: Rect, d: number): Rect {
  const dx = Math.min(d, r.w / 4);
  const dz = Math.min(d, r.h / 4);
  return { x: r.x + dx, z: r.z + dz, w: r.w - 2 * dx, h: r.h - 2 * dz };
}
