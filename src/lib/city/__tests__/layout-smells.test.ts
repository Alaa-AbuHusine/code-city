import { describe, expect, it } from "vitest";
import { zipSync, strToU8 } from "fflate";
import { layoutCity, squarify, type Rect } from "../layout";
import { computeRisk, percentileRanks } from "../smells";
import { buildCodeCity, summarizeCity } from "../build-city";
import { demoCodeCity, demoSchemaCity } from "../demo";
import { readZip } from "../zip";

const area = (r: Rect) => r.w * r.h;
const inside = (inner: Rect, outer: Rect, eps = 1e-9) =>
  inner.x >= outer.x - eps && inner.z >= outer.z - eps &&
  inner.x + inner.w <= outer.x + outer.w + eps && inner.z + inner.h <= outer.z + outer.h + eps;
const overlap = (a: Rect, b: Rect, eps = 1e-9) =>
  a.x < b.x + b.w - eps && b.x < a.x + a.w - eps && a.z < b.z + b.h - eps && b.z < a.z + a.h - eps;

describe("squarify", () => {
  const rect = { x: 0, z: 0, w: 6, h: 4 };
  const weights = [6, 6, 4, 3, 2, 2, 1]; // the example from the original paper

  it("keeps areas proportional, inside the rect, without overlap", () => {
    const rs = squarify(weights, rect);
    const total = weights.reduce((a, b) => a + b, 0);
    rs.forEach((r, i) => {
      expect(area(r)).toBeCloseTo((weights[i] / total) * 24, 9);
      expect(inside(r, rect)).toBe(true);
    });
    for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) expect(overlap(rs[i], rs[j])).toBe(false);
  });

  it("produces reasonable aspect ratios", () => {
    const rs = squarify(weights, rect);
    const worst = Math.max(...rs.map((r) => Math.max(r.w / r.h, r.h / r.w)));
    expect(worst).toBeLessThan(3);
  });

  it("is deterministic and handles empty / zero input", () => {
    expect(squarify(weights, rect)).toEqual(squarify(weights, rect));
    expect(squarify([], rect)).toEqual([]);
    expect(squarify([0, 0], rect).every((r) => area(r) === 0)).toBe(true);
  });
});

describe("layoutCity", () => {
  it("nests districts and keeps buildings inside their district", () => {
    const items = [
      { id: "src/a.ts", district: "src", baseMetric: 4, heightMetric: 100 },
      { id: "src/lib/b.ts", district: "src/lib", baseMetric: 10, heightMetric: 400 },
      { id: "src/lib/c.ts", district: "src/lib", baseMetric: 1, heightMetric: 10 },
      { id: "test/d.ts", district: "test", baseMetric: 2, heightMetric: 50 },
      { id: "root.ts", district: "", baseMetric: 1, heightMetric: 5 },
    ];
    const { districts, placements } = layoutCity(items);
    expect(districts.map((d) => [d.id, d.level]).sort()).toEqual([["src", 0], ["src/lib", 1], ["test", 0]]);
    expect(districts.find((d) => d.id === "src/lib")!.colorIndex).toBe(districts.find((d) => d.id === "src")!.colorIndex);

    const rectOf = (d: { x: number; z: number; width: number; depth: number }): Rect => ({ x: d.x - d.width / 2, z: d.z - d.depth / 2, w: d.width, h: d.depth });
    for (const it of items) {
      const p = placements.get(it.id)!;
      const pr = rectOf(p);
      if (it.district) expect(inside(pr, rectOf(districts.find((d) => d.id === it.district)!))).toBe(true);
    }
    expect(placements.get("src/lib/b.ts")!.height).toBeGreaterThan(placements.get("src/lib/c.ts")!.height);
    const all = [...placements.values()].map(rectOf);
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) expect(overlap(all[i], all[j])).toBe(false);
  });
});

describe("smells", () => {
  it("percentile ranks share ties", () => {
    expect(percentileRanks([10, 20, 20, 30])).toEqual([0, 0.5, 0.5, 1]);
    expect(percentileRanks([5])).toEqual([1]);
  });

  it("scores the big, hot, coupled file highest and keeps tiny projects calm", () => {
    const r = computeRisk([
      { id: "god", kind: "file", size: 1200, churn: 40, fanIn: 6, fanOut: 12, functions: 50 },
      { id: "mid", kind: "file", size: 300, churn: 5, fanIn: 2, fanOut: 3 },
      { id: "small", kind: "file", size: 40, churn: 1, fanIn: 0, fanOut: 1 },
    ]);
    expect(r.get("god")!.risk).toBeGreaterThan(0.9);
    expect(r.get("god")!.flags.sort()).toEqual(["hot", "hub", "large", "many-functions"]);
    expect(r.get("small")!.risk).toBeLessThan(0.05);

    const tiny = computeRisk([
      { id: "a", kind: "file", size: 60, churn: null, fanIn: 1, fanOut: 1 },
      { id: "b", kind: "file", size: 30, churn: null, fanIn: 0, fanOut: 1 },
    ]);
    expect(tiny.get("a")!.risk).toBeLessThan(0.3);
  });
});

describe("pipeline", () => {
  it("demo code city has edges, heat and a hotspot at Checkout", () => {
    const city = demoCodeCity();
    expect(city.buildings).toHaveLength(46);
    expect(city.edges.length).toBeGreaterThan(60);
    const top = [...city.buildings].sort((a, b) => b.risk - a.risk)[0];
    expect(top.id).toBe("src/pages/Checkout.tsx");
    expect(top.heat).toBe(1);
    expect(summarizeCity(city)).toContain("Checkout.tsx");
  });

  it("demo schema city links orders to users across schemas", () => {
    const city = demoSchemaCity();
    expect(city.buildings).toHaveLength(13);
    expect(city.edges).toContainEqual({ from: "shop.orders", to: "auth.users", kind: "fk" });
    const coupons = city.buildings.find((b) => b.id === "shop.coupons")!;
    expect(coupons.flags).toContain("no-primary-key");
    const orders = city.buildings.find((b) => b.id === "shop.orders")!;
    expect(orders.flags).toContain("wide-table");
    expect(city.buildings.find((b) => b.id === "shop.payments")!.flags).toContain("unindexed-fk");
  });

  it("reads a GitHub-style zip, strips the wrapper and ignores junk", () => {
    const zip = zipSync({
      "repo-main/src/a.ts": strToU8(`import "./b";\nexport const a = () => 1;`),
      "repo-main/src/b.ts": strToU8(`export function b() {}`),
      "repo-main/node_modules/x/index.js": strToU8("junk"),
      "repo-main/dist/app.min.js": strToU8("junk"),
      "repo-main/README.md": strToU8("# hi"),
      "repo-main/img.png": new Uint8Array([0, 1, 2]),
    });
    const { files, stripped } = readZip(zip);
    expect(stripped).toBe("repo-main/");
    expect(files.map((f) => f.path)).toEqual(["src/a.ts", "src/b.ts"]);
    const city = buildCodeCity({ name: "z", files });
    expect(city.edges).toEqual([{ from: "src/a.ts", to: "src/b.ts", kind: "import" }]);
    expect(city.hasHistory).toBe(false);
    expect(city.buildings.every((b) => b.heat === null)).toBe(true);
  });
});

describe("isTestPath", async () => {
  const { isTestPath } = await import("../smells");
  it("recognises common test layouts", () => {
    for (const p of ["src/__tests__/a.ts", "tests/x.py", "a/b.test.tsx", "a/b.spec.ts", "pkg/test_utils.py", "Shop.Tests/CartTests.cs", "src/test/java/FooTest.java"])
      expect(isTestPath(p), p).toBe(true);
    for (const p of ["src/testing-utils.ts", "src/contest.ts", "src/latest/a.ts"]) expect(isTestPath(p), p).toBe(false);
  });
});
