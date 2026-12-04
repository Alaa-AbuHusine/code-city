// Tiny global store (no extra dependency) for the current city and the UI state.

import { useSyncExternalStore } from "react";
import type { CityModel } from "@/lib/city/types";

export type ColorMode = "heat" | "risk" | "district";

export interface AppState {
  city: CityModel | null;
  /** File contents by path (ZIP / GitHub only, kept in memory, never persisted). */
  sources: Map<string, string>;
  selected: string | null;
  hovered: string | null;
  /** Screen position of the pointer while hovering, for the tooltip. */
  pointer: { x: number; y: number };
  colorMode: ColorMode;
  smellsOnly: boolean;
  showAllArcs: boolean;
  /** Time-machine position: index into city.timeline, or null for "now". */
  timeIndex: number | null;
  notice: string | null;
}

const initial: AppState = {
  city: null,
  sources: new Map(),
  selected: null,
  hovered: null,
  pointer: { x: 0, y: 0 },
  colorMode: "heat",
  smellsOnly: false,
  showAllArcs: false,
  timeIndex: null,
  notice: null,
};

let state = initial;
const listeners = new Set<() => void>();

export function getState(): AppState {
  return state;
}

export function setState(patch: Partial<AppState> | ((s: AppState) => Partial<AppState>)) {
  const p = typeof patch === "function" ? patch(state) : patch;
  state = { ...state, ...p };
  listeners.forEach((l) => l());
}

export function useApp<T>(selector: (s: AppState) => T): T {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => selector(state),
    () => selector(initial),
  );
}

// ---------------------------------------------------------------------------
// Persistence: the last city is kept in localStorage (best effort).
// ---------------------------------------------------------------------------

const KEY = "code-city:last";

export function openCity(city: CityModel, sources = new Map<string, string>(), notice: string | null = null) {
  setState({
    city,
    sources,
    selected: null,
    hovered: null,
    smellsOnly: false,
    timeIndex: null,
    colorMode: city.hasHistory ? "heat" : "risk",
    notice,
  });
  try {
    localStorage.setItem(KEY, JSON.stringify(city));
  } catch {
    // Quota exceeded or storage disabled: the city still works for this session.
  }
}

export function loadSavedCity(): CityModel | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const city = JSON.parse(raw) as CityModel;
    return city?.version === 1 ? city : null;
  } catch {
    return null;
  }
}

export function downloadCityJson(city: CityModel) {
  const blob = new Blob([JSON.stringify(city)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${city.name.replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "") || "city"}.city.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
