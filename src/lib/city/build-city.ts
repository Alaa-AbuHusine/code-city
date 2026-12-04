// Pipeline: sources → metrics → edges → layout → risk → CityModel JSON.

import { analyzeFiles, dirname, resolveImports } from "./parse-code";
import { isForeignKeyIndexed, parseSql, resolveForeignKeys, tableId } from "./parse-sql";
import { layoutCity, type LayoutItem } from "./layout";
import { computeRisk, heatOf, isTestPath, type RiskInput } from "./smells";
import type { Building, CityModel, Edge, FileMetrics, SourceFile, TableMetrics, TimelineEntry } from "./types";

export interface CodeCityInput {
  name: string;
  files?: SourceFile[];
  /** Pre-computed metrics (demo project, imported JSON). Used instead of `files`. */
  metrics?: FileMetrics[];
  /** Commits per path in the recent window. Omit when there is no history (ZIP). */
  churn?: Record<string, number>;
  timeline?: TimelineEntry[];
}

export function buildCodeCity(input: CodeCityInput): CityModel {
  const metrics = input.metrics ?? analyzeFiles(input.files ?? []);
  const edges = resolveImports(metrics);
  const items: LayoutItem[] = metrics.map((m) => ({
    id: m.path,
    district: dirname(m.path),
    baseMetric: m.functions + m.classes,
    heightMetric: m.loc,
  }));
  const layout = layoutCity(items, { nested: true });
  const { fanIn, fanOut } = degrees(edges);
  const churn = input.churn;

  const risk = computeRisk(
    metrics.map<RiskInput>((m) => ({
      id: m.path,
      kind: "file",
      size: m.loc,
      churn: churn ? churn[m.path] ?? 0 : null,
      fanIn: fanIn.get(m.path) ?? 0,
      fanOut: fanOut.get(m.path) ?? 0,
      functions: m.functions,
      isTest: isTestPath(m.path),
    })),
  );
  const maxChurn = churn ? Math.max(0, ...metrics.map((m) => churn[m.path] ?? 0)) : 0;

  const buildings: Building[] = metrics.map((m) => {
    const p = layout.placements.get(m.path)!;
    const r = risk.get(m.path)!;
    const c = churn ? churn[m.path] ?? 0 : 0;
    return {
      id: m.path,
      name: m.path.slice(m.path.lastIndexOf("/") + 1),
      kind: "file",
      district: dirname(m.path),
      ...p,
      heightMetric: m.loc,
      baseMetric: m.functions + m.classes,
      churn: c,
      heat: churn ? heatOf(c, maxChurn) : null,
      fanIn: fanIn.get(m.path) ?? 0,
      fanOut: fanOut.get(m.path) ?? 0,
      risk: r.risk,
      flags: r.flags,
      lang: m.lang,
    };
  });

  return {
    version: 1,
    mode: "code",
    name: input.name,
    generatedAt: new Date().toISOString(),
    hasHistory: !!churn,
    bounds: layout.bounds,
    districts: layout.districts,
    buildings,
    edges,
    timeline: input.timeline ?? [],
    details: Object.fromEntries(metrics.map((m) => [m.path, m])),
  };
}

export interface SchemaCityResult {
  city: CityModel;
  warnings: string[];
}

export function buildSchemaCity(name: string, sql: string): SchemaCityResult {
  const { tables, warnings } = parseSql(sql);
  return { city: buildSchemaCityFromTables(name, tables), warnings };
}

export function buildSchemaCityFromTables(name: string, tables: TableMetrics[]): CityModel {
  const edges = resolveForeignKeys(tables);
  const items: LayoutItem[] = tables.map((t) => ({
    id: tableId(t),
    district: t.schema,
    baseMetric: t.indexes + t.constraints,
    heightMetric: t.columns.length,
  }));
  const layout = layoutCity(items, { nested: false });
  const { fanIn, fanOut } = degrees(edges);

  const risk = computeRisk(
    tables.map<RiskInput>((t) => ({
      id: tableId(t),
      kind: "table",
      size: t.columns.length,
      churn: null,
      fanIn: fanIn.get(tableId(t)) ?? 0,
      fanOut: fanOut.get(tableId(t)) ?? 0,
      hasPrimaryKey: t.primaryKey.length > 0,
      unindexedForeignKeys: t.foreignKeys.filter((fk) => !isForeignKeyIndexed(t, fk)).length,
    })),
  );

  const buildings: Building[] = tables.map((t) => {
    const id = tableId(t);
    const r = risk.get(id)!;
    return {
      id,
      name: t.name,
      kind: "table",
      district: t.schema,
      ...layout.placements.get(id)!,
      heightMetric: t.columns.length,
      baseMetric: t.indexes + t.constraints,
      churn: 0,
      heat: null,
      fanIn: fanIn.get(id) ?? 0,
      fanOut: fanOut.get(id) ?? 0,
      risk: r.risk,
      flags: r.flags,
    };
  });

  return {
    version: 1,
    mode: "schema",
    name,
    generatedAt: new Date().toISOString(),
    hasHistory: false,
    bounds: layout.bounds,
    districts: layout.districts,
    buildings,
    edges,
    timeline: [],
    details: Object.fromEntries(tables.map((t) => [tableId(t), t])),
  };
}

function degrees(edges: Edge[]) {
  const fanIn = new Map<string, number>();
  const fanOut = new Map<string, number>();
  for (const e of edges) {
    fanOut.set(e.from, (fanOut.get(e.from) ?? 0) + 1);
    fanIn.set(e.to, (fanIn.get(e.to) ?? 0) + 1);
  }
  return { fanIn, fanOut };
}

/** Ids of buildings directly connected to `id` (for X-Ray mode). */
export function neighbours(city: CityModel, id: string): Set<string> {
  const s = new Set<string>([id]);
  for (const e of city.edges) {
    if (e.from === id) s.add(e.to);
    if (e.to === id) s.add(e.from);
  }
  return s;
}

/** Compact metrics summary sent to Claude for whole-city questions (never the code itself). */
export function summarizeCity(city: CityModel, top = 25): string {
  const b = [...city.buildings];
  const by = (k: (x: Building) => number) => [...b].sort((p, q) => k(q) - k(p)).slice(0, top);
  const line = (x: Building) =>
    `${x.id} | h=${x.heightMetric} base=${x.baseMetric} in=${x.fanIn} out=${x.fanOut}` +
    (city.hasHistory ? ` churn=${x.churn}` : "") + ` risk=${x.risk}` + (x.flags.length ? ` [${x.flags.join(",")}]` : "");
  const unit = city.mode === "code" ? "LOC" : "columns";
  return [
    `City: ${city.name} (${city.mode}), ${b.length} buildings, ${city.districts.length} districts, ${city.edges.length} edges.`,
    `Height = ${unit}. History available: ${city.hasHistory}.`,
    `Districts: ${city.districts.filter((d) => d.level === 0).map((d) => d.id).join(", ")}`,
    `\nTop by risk:\n${by((x) => x.risk).map(line).join("\n")}`,
    `\nTop by size:\n${by((x) => x.heightMetric).slice(0, 10).map(line).join("\n")}`,
    `\nTop by fan-in:\n${by((x) => x.fanIn).slice(0, 10).map(line).join("\n")}`,
  ].join("\n");
}
