// Risk score ("درجة الخطورة") for every building.
//
// risk = Σ weight_k · score_k, each score in 0..1:
//   size      — lines of code (files) or column count (tables)
//   churn     — recent commits touching the file (skipped when there is no history)
//   coupling  — fan-in + fan-out (imports / foreign keys)
//
// score_k = percentileRank(value) · min(1, value / floor_k)
// The percentile makes the score relative to *this* project; the floor stops a
// 40-line file from being "risky" just because the whole project is tiny.
//
// Weights: with history 0.40 size · 0.35 churn · 0.25 coupling,
//          without     0.55 size · 0.45 coupling.
// Test files are halved: a huge test is worth noticing, but rarely the real hotspot.

import type { SmellFlag } from "./types";

export interface RiskInput {
  id: string;
  kind: "file" | "table";
  size: number;
  churn: number | null;
  fanIn: number;
  fanOut: number;
  functions?: number;
  isTest?: boolean;
  /** Tables only */
  hasPrimaryKey?: boolean;
  unindexedForeignKeys?: number;
}

export interface RiskResult {
  risk: number;
  flags: SmellFlag[];
  parts: { size: number; churn: number | null; coupling: number };
}

export const HOTSPOT_THRESHOLD = 0.6;

const FLOORS = {
  file: { size: 300, churn: 5, coupling: 8 },
  table: { size: 15, churn: 5, coupling: 4 },
};

/** Percentile rank in 0..1 with ties sharing their average rank. */
export function percentileRanks(values: number[]): number[] {
  const n = values.length;
  if (n <= 1) return values.map(() => (n === 1 ? 1 : 0));
  const idx = values.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]);
  const ranks = new Array<number>(n);
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && idx[j + 1][0] === idx[i][0]) j++;
    const r = (i + j) / 2 / (n - 1);
    for (let k = i; k <= j; k++) ranks[idx[k][1]] = r;
    i = j + 1;
  }
  return ranks;
}

/** Value at the given percentile (0..1), nearest-rank. */
function quantile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
}

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

export function computeRisk(inputs: RiskInput[]): Map<string, RiskResult> {
  const out = new Map<string, RiskResult>();
  if (inputs.length === 0) return out;

  const hasHistory = inputs.some((i) => i.churn !== null);
  const sizes = inputs.map((i) => i.size);
  const churns = inputs.map((i) => i.churn ?? 0);
  const degrees = inputs.map((i) => i.fanIn + i.fanOut);
  const prSize = percentileRanks(sizes);
  const prChurn = percentileRanks(churns);
  const prDeg = percentileRanks(degrees);

  const p90 = (xs: number[]) => quantile([...xs].sort((a, b) => a - b), 0.9);
  const sizeP90 = p90(sizes);
  const churnP90 = p90(churns);
  const degP90 = p90(degrees);

  inputs.forEach((it, i) => {
    const f = FLOORS[it.kind];
    const size = prSize[i] * clamp01(it.size / f.size);
    const coupling = prDeg[i] * clamp01(degrees[i] / f.coupling);
    const churn = it.churn === null ? null : prChurn[i] * clamp01(it.churn / f.churn);

    const raw = hasHistory
      ? 0.4 * size + 0.35 * (churn ?? 0) + 0.25 * coupling
      : 0.55 * size + 0.45 * coupling;
    const risk = it.isTest ? raw * 0.5 : raw;

    const flags: SmellFlag[] = [];
    if (it.size >= sizeP90 && it.size >= f.size) flags.push("large");
    if (it.churn !== null && it.churn >= churnP90 && it.churn >= f.churn) flags.push("hot");
    if (degrees[i] >= degP90 && degrees[i] >= f.coupling) flags.push("hub");
    if (it.kind === "file" && (it.functions ?? 0) >= 30) flags.push("many-functions");
    if (it.kind === "table") {
      if (it.size >= 30) flags.push("wide-table");
      if (it.hasPrimaryKey === false) flags.push("no-primary-key");
      if ((it.unindexedForeignKeys ?? 0) > 0) flags.push("unindexed-fk");
    }

    out.set(it.id, { risk: round3(clamp01(risk)), flags, parts: { size: round3(size), churn: churn === null ? null : round3(churn), coupling: round3(coupling) } });
  });
  return out;
}

/** Heat for colouring: log-scaled churn relative to the hottest building. */
export function heatOf(churn: number, maxChurn: number): number {
  if (maxChurn <= 0) return 0;
  return round3(Math.log1p(churn) / Math.log1p(maxChurn));
}

const TEST_PATH = /(?:^|\/)(?:__tests__|tests?|spec|e2e)\/|[._-](?:test|spec)\.\w+$|(?:^|\/)test_[^/]+\.py$|Tests?\.(?:cs|java)$/;
export function isTestPath(path: string): boolean {
  return TEST_PATH.test(path);
}

const round3 = (x: number) => Math.round(x * 1000) / 1000;
