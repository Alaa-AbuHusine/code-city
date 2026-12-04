import { Color } from "three";
import type { Building } from "@/lib/city/types";
import type { ColorMode } from "@/lib/store";

/** Muted district hues for the night-blueprint look. */
export const DISTRICT_COLORS = ["#3d7bd9", "#2fb4a6", "#8b6fe0", "#d58a3b", "#4aa3c8", "#c46a9a", "#7aa65a", "#b5a24a", "#5f7fd1", "#3fa58a"];

/** Calm blue → neutral steel → orange → red. */
const RAMP: Array<[number, string]> = [
  [0, "#2f5a9a"],
  [0.4, "#6f8fb8"],
  [0.7, "#f0a03c"],
  [1, "#ff4b40"],
];
const rampStops = RAMP.map(([t, c]) => [t, new Color(c)] as const);

export const RAMP_CSS = `linear-gradient(to left, ${RAMP.map(([t, c]) => `${c} ${t * 100}%`).join(", ")})`;

export function rampColor(t: number, out = new Color()): Color {
  const x = Math.max(0, Math.min(1, t));
  for (let i = 1; i < rampStops.length; i++) {
    const [t1, c1] = rampStops[i];
    if (x <= t1) {
      const [t0, c0] = rampStops[i - 1];
      return out.copy(c0).lerp(c1, (x - t0) / (t1 - t0));
    }
  }
  return out.copy(rampStops[rampStops.length - 1][1]);
}

const NEUTRAL = new Color("#a9bdd6");
const tmp = new Color();

export function districtColor(index: number): string {
  return DISTRICT_COLORS[((index % DISTRICT_COLORS.length) + DISTRICT_COLORS.length) % DISTRICT_COLORS.length];
}

export function buildingColor(b: Building, mode: ColorMode, districtIndex: number, out = new Color()): Color {
  if (mode === "risk") return rampColor(b.risk, out);
  if (mode === "heat" && b.heat !== null) return rampColor(b.heat, out);
  // District mode, or heat without history: a light glass tinted by the district.
  return out.copy(NEUTRAL).lerp(tmp.set(districtColor(districtIndex)), mode === "district" ? 0.75 : 0.3);
}

export function riskLabel(risk: number): { text: string; cls: string } {
  if (risk >= 0.6) return { text: "خطر", cls: "hot" };
  if (risk >= 0.35) return { text: "متوسط", cls: "warm" };
  return { text: "مستقر", cls: "ok" };
}

export const FLAG_LABELS: Record<string, string> = {
  large: "كبير جداً",
  hot: "كثير التعديل",
  hub: "عقدة اعتماديات",
  "many-functions": "دوال كثيرة",
  "wide-table": "جدول عريض",
  "unindexed-fk": "مفتاح أجنبي بدون فهرس",
  "no-primary-key": "بدون مفتاح أساسي",
};
