// Tolerant DDL parser for schema.sql files.
//
// Understands CREATE TABLE, CREATE INDEX and ALTER TABLE ... ADD across the
// common dialects (PostgreSQL, MySQL/MariaDB, SQLite, SQL Server, Oracle).
// It deliberately does not reject the whole file on one unknown statement:
// anything it does not understand is skipped and reported in `warnings`.

import type { Column, Edge, ForeignKey, TableMetrics } from "./types";

export interface SqlParseResult {
  tables: TableMetrics[];
  warnings: string[];
}

export interface SqlParseOptions {
  /** Schema used for unqualified table names. */
  defaultSchema?: string;
}

// ---------------------------------------------------------------------------
// Lexical helpers
// ---------------------------------------------------------------------------

/** Remove comments while leaving string literals and quoted identifiers intact. */
export function stripSqlComments(sql: string): string {
  let out = "";
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    const n = sql[i + 1];
    if (c === "-" && n === "-") {
      while (i < sql.length && sql[i] !== "\n") i++;
    } else if (c === "/" && n === "*") {
      const end = sql.indexOf("*/", i + 2);
      i = end < 0 ? sql.length : end + 2;
      out += " ";
    } else if (c === "'" || c === '"' || c === "`") {
      const j = skipQuoted(sql, i);
      out += sql.slice(i, j);
      i = j;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** Index just past the quoted token starting at `i` (handles doubled-quote escapes). */
function skipQuoted(s: string, i: number): number {
  const q = s[i];
  let j = i + 1;
  while (j < s.length) {
    if (s[j] === "\\" && q === "'") j += 2;
    else if (s[j] === q) {
      if (s[j + 1] === q) j += 2;
      else return j + 1;
    } else j++;
  }
  return j;
}

/** Split on a separator character at paren depth 0, outside quotes and $$ blocks. */
function splitTopLevel(s: string, sep: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === "'" || c === '"' || c === "`") {
      i = skipQuoted(s, i);
      continue;
    }
    if (c === "$") {
      const tag = /^\$[A-Za-z_]*\$/.exec(s.slice(i));
      if (tag) {
        const end = s.indexOf(tag[0], i + tag[0].length);
        i = end < 0 ? s.length : end + tag[0].length;
        continue;
      }
    }
    if (c === "(") depth++;
    else if (c === ")") depth = Math.max(0, depth - 1);
    else if (c === sep && depth === 0) {
      parts.push(s.slice(start, i));
      start = i + 1;
    }
    i++;
  }
  parts.push(s.slice(start));
  return parts.map((p) => p.trim()).filter(Boolean);
}

export function splitStatements(sql: string): string[] {
  const noGo = stripSqlComments(sql).replace(/^\s*GO\s*$/gim, ";");
  return splitTopLevel(noGo, ";");
}

/** Index of the paren matching the one at `open`. */
function matchParen(s: string, open: number): number {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    const c = s[i];
    if (c === "'" || c === '"' || c === "`") {
      i = skipQuoted(s, i) - 1;
      continue;
    }
    if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return i;
  }
  return -1;
}

const IDENT = String.raw`(?:"(?:[^"]|"")+"|\`[^\`]+\`|\[[^\]]+\]|[A-Za-z_][\w$#]*)`;
const QNAME = String.raw`${IDENT}(?:\s*\.\s*${IDENT}){0,2}`;

export function unquote(id: string): string {
  const t = id.trim();
  if (t.startsWith('"') && t.endsWith('"')) return t.slice(1, -1).replace(/""/g, '"');
  if ((t.startsWith("`") && t.endsWith("`")) || (t.startsWith("[") && t.endsWith("]"))) return t.slice(1, -1);
  return t;
}

function splitQName(q: string): { schema: string; name: string } {
  const parts = q.match(new RegExp(IDENT, "g"))!.map(unquote);
  // database.schema.table → keep the last two
  return parts.length >= 2 ? { schema: parts[parts.length - 2], name: parts[parts.length - 1] } : { schema: "", name: parts[0] };
}

function parenList(s: string): string[] {
  const open = s.indexOf("(");
  if (open < 0) return [];
  const close = matchParen(s, open);
  return splitTopLevel(s.slice(open + 1, close < 0 ? undefined : close), ",")
    // `col ASC`, `col(10)`, `lower(col)` → keep the leading identifier
    .map((c) => unquote(c.match(new RegExp(IDENT))?.[0] ?? c));
}

// ---------------------------------------------------------------------------
// Statement parsing
// ---------------------------------------------------------------------------

const CREATE_TABLE = new RegExp(
  String.raw`^CREATE\s+(?:OR\s+REPLACE\s+)?(?:(?:GLOBAL|LOCAL)\s+)?(?:(?:TEMP|TEMPORARY|UNLOGGED|VIRTUAL)\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(${QNAME})\s*\(`,
  "i",
);
const CREATE_INDEX = new RegExp(
  String.raw`^CREATE\s+(?:OR\s+REPLACE\s+)?(UNIQUE\s+)?(?:(?:CLUSTERED|NONCLUSTERED|BITMAP|FULLTEXT|SPATIAL)\s+)?INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?(?:${QNAME}\s+)?ON\s+(?:ONLY\s+)?(${QNAME})\s*(?:USING\s+\w+\s*)?(\(.*)?`,
  "is",
);
const ALTER_TABLE = new RegExp(String.raw`^ALTER\s+TABLE\s+(?:ONLY\s+)?(?:IF\s+EXISTS\s+)?(${QNAME})\s+([\s\S]*)$`, "i");

// Keywords that end a column's type and start its inline constraints.
const COLUMN_CONSTRAINT_KW =
  /^(?:NOT|NULL|DEFAULT|PRIMARY|REFERENCES|UNIQUE|CHECK|CONSTRAINT|AUTO_INCREMENT|AUTOINCREMENT|GENERATED|COLLATE|COMMENT|ON|IDENTITY|AS|ENCODE|CHARACTER|CHARSET|INVISIBLE|VISIBLE|STORED|VIRTUAL|SPARSE|ROWGUIDCOL)\b/i;

export function parseSql(sql: string, opts: SqlParseOptions = {}): SqlParseResult {
  const defaultSchema = opts.defaultSchema ?? "public";
  const tables = new Map<string, TableMetrics>();
  const warnings: string[] = [];
  const keyOf = (schema: string, name: string) => `${(schema || defaultSchema).toLowerCase()}.${name.toLowerCase()}`;

  const getTable = (q: string): TableMetrics | undefined => {
    const { schema, name } = splitQName(q);
    return tables.get(keyOf(schema, name)) ?? findByName(tables, name);
  };

  for (const raw of splitStatements(sql)) {
    // Tolerate stray text before the statement (e.g. a heading pasted from a report).
    const lead = /\b(?:CREATE|ALTER)\s/i.exec(raw);
    if (!lead) continue;
    const stmt = raw.slice(lead.index);
    let m: RegExpExecArray | null;
    if ((m = CREATE_TABLE.exec(stmt))) {
      const { schema, name } = splitQName(m[1]);
      const open = m[0].length - 1;
      const close = matchParen(stmt, open);
      if (close < 0) {
        warnings.push(`Unclosed CREATE TABLE ${name}`);
        continue;
      }
      const t: TableMetrics = {
        schema: schema || defaultSchema,
        name,
        columns: [],
        primaryKey: [],
        indexes: 0,
        indexedColumns: [],
        constraints: 0,
        foreignKeys: [],
      };
      for (const item of splitTopLevel(stmt.slice(open + 1, close), ",")) applyTableItem(t, item, false);
      finalizePk(t);
      tables.set(keyOf(schema, name), t);
    } else if ((m = CREATE_INDEX.exec(stmt))) {
      const t = getTable(m[2]);
      if (!t) {
        warnings.push(`Index on unknown table ${unquote(m[2])}`);
        continue;
      }
      t.indexes++;
      if (m[3]) t.indexedColumns.push(parenList(m[3]).map((c) => c.toLowerCase()));
      if (m[1]) t.constraints++;
    } else if ((m = ALTER_TABLE.exec(stmt))) {
      const t = getTable(m[1]);
      if (!t) {
        warnings.push(`ALTER on unknown table ${unquote(m[1])}`);
        continue;
      }
      for (const action of splitTopLevel(m[2], ",")) {
        const add = /^ADD\s+(?:COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?)?([\s\S]*)$/i.exec(action);
        if (add) applyTableItem(t, add[1], true);
      }
      finalizePk(t);
    } else if (/^CREATE\s+(?:OR\s+REPLACE\s+)?(?:\w+\s+)*TABLE\b/i.test(stmt) && !/\bAS\b/i.test(stmt.slice(0, 200))) {
      warnings.push(`Could not parse: ${stmt.slice(0, 60)}…`);
    }
  }

  return { tables: [...tables.values()], warnings };
}

function findByName(tables: Map<string, TableMetrics>, name: string): TableMetrics | undefined {
  const lower = name.toLowerCase();
  const hits = [...tables.values()].filter((t) => t.name.toLowerCase() === lower);
  return hits.length === 1 ? hits[0] : undefined;
}

function finalizePk(t: TableMetrics) {
  const pk = new Set(t.primaryKey.map((c) => c.toLowerCase()));
  for (const c of t.columns) {
    if (pk.has(c.name.toLowerCase())) {
      c.primaryKey = true;
      c.nullable = false;
    }
  }
}

/** Apply one comma-separated item of a CREATE TABLE body (or an ALTER ... ADD). */
function applyTableItem(t: TableMetrics, raw: string, fromAlter: boolean) {
  const item = raw.replace(new RegExp(String.raw`^CONSTRAINT\s+${IDENT}\s+`, "i"), "").trim();
  const upper = item.toUpperCase();

  if (/^PRIMARY\s+KEY\b/.test(upper)) {
    t.primaryKey = parenList(item);
    t.indexedColumns.push(t.primaryKey.map((c) => c.toLowerCase()));
    t.constraints++;
    return;
  }
  if (/^FOREIGN\s+KEY\b/.test(upper)) {
    const fk = parseReferences(item, parenList(item));
    if (fk) t.foreignKeys.push(fk);
    t.constraints++;
    return;
  }
  if (/^UNIQUE\b/.test(upper)) {
    t.indexes++;
    t.constraints++;
    t.indexedColumns.push(parenList(item).map((c) => c.toLowerCase()));
    return;
  }
  if (/^(?:KEY|INDEX|FULLTEXT|SPATIAL)\b/.test(upper)) {
    t.indexes++;
    t.indexedColumns.push(parenList(item).map((c) => c.toLowerCase()));
    return;
  }
  if (/^(?:CHECK|EXCLUDE)\b/.test(upper)) {
    t.constraints++;
    return;
  }
  if (/^(?:LIKE|PERIOD|INHERITS)\b/.test(upper)) return;
  if (fromAlter && /^(?:CONSTRAINT|COLUMN)\b/.test(upper)) return;

  // Column definition: name type [constraints...]
  const nameMatch = new RegExp(`^${IDENT}`).exec(item);
  if (!nameMatch) return;
  const name = unquote(nameMatch[0]);
  const rest = item.slice(nameMatch[0].length).trim();
  const typeEnd = findTypeEnd(rest);
  const type = rest.slice(0, typeEnd).trim().replace(/\s+/g, " ");
  const cons = rest.slice(typeEnd);
  const consU = cons.toUpperCase();

  const col: Column = {
    name,
    type: type || "?",
    nullable: !/\bNOT\s+NULL\b/.test(consU),
    primaryKey: /\bPRIMARY\s+KEY\b/.test(consU),
    unique: /\bUNIQUE\b/.test(consU),
  };
  if (col.primaryKey) {
    t.primaryKey = [name];
    t.indexedColumns.push([name.toLowerCase()]);
    t.constraints++;
  }
  if (col.unique) {
    t.indexes++;
    t.constraints++;
    t.indexedColumns.push([name.toLowerCase()]);
  }
  if (/\bCHECK\s*\(/.test(consU)) t.constraints++;
  if (/\bREFERENCES\b/.test(consU)) {
    const fk = parseReferences(cons, [name]);
    if (fk) {
      t.foreignKeys.push(fk);
      t.constraints++;
    }
  }
  t.columns.push(col);
}

/** Length of the type portion of `rest`, stopping at the first constraint keyword at paren depth 0. */
function findTypeEnd(rest: string): number {
  let depth = 0;
  for (let i = 0; i < rest.length; i++) {
    const c = rest[i];
    if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (depth === 0 && /\s/.test(c) && COLUMN_CONSTRAINT_KW.test(rest.slice(i + 1).trimStart())) {
      // `CHARACTER VARYING` / `DOUBLE PRECISION` etc. are types, not constraints.
      const typeSoFar = rest.slice(0, i).trim().toUpperCase();
      const next = rest.slice(i + 1).trimStart().toUpperCase();
      if (next.startsWith("CHARACTER") && typeSoFar === "") continue;
      if (/^(?:NATIONAL)$/.test(typeSoFar) && next.startsWith("CHARACTER")) continue;
      return i;
    }
  }
  return rest.length;
}

function parseReferences(s: string, columns: string[]): ForeignKey | null {
  const m = new RegExp(String.raw`REFERENCES\s+(${QNAME})\s*(\([^)]*\))?`, "i").exec(s);
  if (!m) return null;
  const { schema, name } = splitQName(m[1]);
  return { columns, refSchema: schema, refTable: name, refColumns: m[2] ? parenList(m[2]) : [] };
}

// ---------------------------------------------------------------------------
// FK edges
// ---------------------------------------------------------------------------

export const tableId = (t: Pick<TableMetrics, "schema" | "name">) => `${t.schema}.${t.name}`;

/** Edges from the referencing table to the referenced table. Unknown targets are dropped. */
export function resolveForeignKeys(tables: TableMetrics[]): Edge[] {
  const byKey = new Map<string, TableMetrics>();
  const byName = new Map<string, TableMetrics[]>();
  for (const t of tables) {
    byKey.set(`${t.schema}.${t.name}`.toLowerCase(), t);
    const list = byName.get(t.name.toLowerCase()) ?? [];
    list.push(t);
    byName.set(t.name.toLowerCase(), list);
  }
  const edges: Edge[] = [];
  const seen = new Set<string>();
  for (const t of tables) {
    for (const fk of t.foreignKeys) {
      const target =
        byKey.get(`${fk.refSchema || t.schema}.${fk.refTable}`.toLowerCase()) ??
        (byName.get(fk.refTable.toLowerCase())?.length === 1 ? byName.get(fk.refTable.toLowerCase())![0] : undefined);
      if (!target) continue;
      const from = tableId(t);
      const to = tableId(target);
      const key = `${from}\u0000${to}`;
      if (from === to || seen.has(key)) continue; // self-references are not drawn as arcs
      seen.add(key);
      edges.push({ from, to, kind: "fk" });
    }
  }
  return edges;
}

/** True when the FK's columns are the leading columns of some index / PK / unique constraint. */
export function isForeignKeyIndexed(t: TableMetrics, fk: ForeignKey): boolean {
  const cols = fk.columns.map((c) => c.toLowerCase());
  return t.indexedColumns.some((idx) => cols.every((c, i) => idx[i] === c));
}
