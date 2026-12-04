// Shared types for the 3D Code & Schema City engine.
// Everything in src/lib/city is pure TypeScript (no DOM, no React) so it can run
// in the browser, in a server function, or in a future CLI.

export type CityMode = "code" | "schema";

export type Lang = "js" | "ts" | "python" | "java" | "csharp";

export interface SourceFile {
  path: string; // POSIX path relative to project root, e.g. "src/app/main.ts"
  content: string;
}

/** Metrics for one source file. */
export interface FileMetrics {
  path: string;
  lang: Lang;
  loc: number; // non-blank lines
  functions: number;
  classes: number;
  imports: string[]; // raw specifiers as written in the file
  /** Python package / Java package / C# namespace declared by the file, if any. */
  namespace?: string;
  /** True when the language was analysed with regex heuristics instead of a real parser. */
  approximate: boolean;
  parseError?: string;
}

export interface Column {
  name: string;
  type: string;
  nullable: boolean;
  primaryKey: boolean;
  unique: boolean;
}

export interface ForeignKey {
  columns: string[];
  refSchema: string;
  refTable: string;
  refColumns: string[];
}

/** Metrics for one table parsed from CREATE TABLE / ALTER TABLE / CREATE INDEX. */
export interface TableMetrics {
  schema: string;
  name: string;
  columns: Column[];
  primaryKey: string[];
  indexes: number; // CREATE INDEX + inline KEY/INDEX + UNIQUE constraints
  /** Column lists of every index / unique constraint (lower-cased), used to spot unindexed FKs. */
  indexedColumns: string[][];
  constraints: number; // PK + FK + UNIQUE + CHECK
  foreignKeys: ForeignKey[];
}

export interface District {
  id: string; // folder path or schema name ("" = root)
  name: string; // last path segment
  level: number; // nesting depth, 0 = top-level district
  colorIndex: number; // index into the UI palette, stable per top-level district
  x: number; // centre
  z: number;
  width: number; // along x
  depth: number; // along z
}

export interface Building {
  id: string; // file path or "schema.table"
  name: string;
  kind: "file" | "table";
  district: string; // District.id
  x: number; // centre of the footprint
  z: number;
  width: number;
  depth: number;
  height: number;
  /** Raw metric used for height: lines of code, or column count. */
  heightMetric: number;
  /** Raw metric used for footprint: functions, or indexes + constraints. */
  baseMetric: number;
  /** Recent change count; 0 when unknown (ZIP upload / schema). */
  churn: number;
  /** 0..1, normalised churn used for colour. null when the source has no history. */
  heat: number | null;
  fanIn: number;
  fanOut: number;
  /** 0..1 risk score, see smells.ts. */
  risk: number;
  flags: SmellFlag[];
  /** Language for files; omitted for tables. */
  lang?: Lang;
}

export type SmellFlag = "large" | "hot" | "hub" | "many-functions" | "wide-table" | "unindexed-fk" | "no-primary-key";

export interface Edge {
  from: string; // Building.id
  to: string; // Building.id
  kind: "import" | "fk";
}

export interface TimelineEntry {
  sha: string;
  date: string; // ISO
  author: string;
  message: string;
  /** Estimated LOC per path *after* this commit; paths missing here did not exist yet. */
  loc: Record<string, number>;
  changed: string[];
}

export interface CityModel {
  version: 1;
  mode: CityMode;
  name: string;
  generatedAt: string;
  hasHistory: boolean;
  bounds: { width: number; depth: number };
  districts: District[];
  buildings: Building[];
  edges: Edge[];
  timeline: TimelineEntry[];
  /** Details shown in the X-Ray panel, keyed by Building.id. */
  details: Record<string, FileMetrics | TableMetrics>;
}
