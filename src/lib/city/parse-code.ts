// Source-code analysis: per-file metrics + import resolution.
// JS/TS use the real Babel parser. Python, Java and C# use regex heuristics
// (marked `approximate: true`) which are good enough for a city view.

import { parse as babelParse, type ParserPlugin } from "@babel/parser";
import type { Edge, FileMetrics, Lang, SourceFile } from "./types";

const EXT_LANG: Record<string, Lang> = {
  js: "js", jsx: "js", mjs: "js", cjs: "js",
  ts: "ts", tsx: "ts", mts: "ts", cts: "ts",
  py: "python",
  java: "java",
  cs: "csharp",
};

export function extOf(path: string): string {
  const base = path.slice(path.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  return dot <= 0 ? "" : base.slice(dot + 1).toLowerCase();
}

export function detectLang(path: string): Lang | null {
  return EXT_LANG[extOf(path)] ?? null;
}

export function isSourcePath(path: string): boolean {
  return detectLang(path) !== null;
}

export function countLoc(content: string): number {
  let n = 0;
  for (const line of content.split(/\r?\n/)) if (line.trim() !== "") n++;
  return n;
}

// ---------------------------------------------------------------------------
// Per-file metrics
// ---------------------------------------------------------------------------

export function analyzeFile(file: SourceFile): FileMetrics | null {
  const lang = detectLang(file.path);
  if (!lang) return null;
  const loc = countLoc(file.content);
  switch (lang) {
    case "js":
    case "ts":
      return { path: file.path, lang, loc, ...analyzeJs(file.path, file.content) };
    case "python":
      return { path: file.path, lang, loc, approximate: true, ...analyzePython(file.content) };
    case "java":
      return { path: file.path, lang, loc, approximate: true, ...analyzeJava(file.content) };
    case "csharp":
      return { path: file.path, lang, loc, approximate: true, ...analyzeCSharp(file.content) };
  }
}

export function analyzeFiles(files: SourceFile[]): FileMetrics[] {
  const out: FileMetrics[] = [];
  for (const f of files) {
    const m = analyzeFile(f);
    if (m) out.push(m);
  }
  return out;
}

type FileExtra = Omit<FileMetrics, "path" | "lang" | "loc">;

// ---- JS / TS ---------------------------------------------------------------

const FUNCTION_NODES = new Set([
  "FunctionDeclaration",
  "FunctionExpression",
  "ObjectMethod",
  "ClassMethod",
  "ClassPrivateMethod",
  "TSDeclareFunction",
]);

// Arrow functions only count when they are named, i.e. bound to something.
// Inline callbacks (`arr.map(x => x)`) would otherwise inflate the count.
const NAMED_ARROW_PARENTS = new Set([
  "VariableDeclarator",
  "ClassProperty",
  "ClassPrivateProperty",
  "PropertyDefinition",
  "ObjectProperty",
  "AssignmentExpression",
  "ExportDefaultDeclaration",
]);

function babelPlugins(path: string): ParserPlugin[] {
  const ext = extOf(path);
  const plugins: ParserPlugin[] = ["decorators-legacy"];
  if (ext === "ts" || ext === "mts" || ext === "cts") plugins.push("typescript");
  else if (ext === "tsx") plugins.push("typescript", "jsx");
  else plugins.push("jsx");
  return plugins;
}

type AnyNode = { type: string; [k: string]: unknown };

function isNode(v: unknown): v is AnyNode {
  return typeof v === "object" && v !== null && typeof (v as AnyNode).type === "string";
}

function stringArg(v: unknown): string | null {
  if (isNode(v) && v.type === "StringLiteral" && typeof v.value === "string") return v.value;
  if (isNode(v) && v.type === "TemplateLiteral") {
    const quasis = v.quasis as AnyNode[];
    const exprs = v.expressions as unknown[];
    if (exprs.length === 0 && quasis.length === 1) return (quasis[0].value as { cooked: string }).cooked;
  }
  return null;
}

function analyzeJs(path: string, content: string): FileExtra {
  let ast: AnyNode;
  try {
    ast = babelParse(content, {
      sourceType: "unambiguous",
      errorRecovery: true,
      allowReturnOutsideFunction: true,
      allowImportExportEverywhere: true,
      allowAwaitOutsideFunction: true,
      plugins: babelPlugins(path),
    }) as unknown as AnyNode;
  } catch (e) {
    // Fatal syntax error: fall back to regex so the file still appears in the city.
    return { ...jsRegexFallback(content), approximate: true, parseError: (e as Error).message };
  }

  let functions = 0;
  let classes = 0;
  const imports: string[] = [];
  const stack: Array<[AnyNode, AnyNode | null]> = [[ast, null]];

  while (stack.length) {
    const [node, parent] = stack.pop()!;
    const t = node.type;

    if (FUNCTION_NODES.has(t)) functions++;
    else if (t === "ArrowFunctionExpression" && parent && NAMED_ARROW_PARENTS.has(parent.type)) functions++;
    else if (t === "ClassDeclaration" || t === "ClassExpression") classes++;
    else if (t === "ImportDeclaration" || t === "ExportNamedDeclaration" || t === "ExportAllDeclaration") {
      const src = stringArg(node.source);
      if (src) imports.push(src);
    } else if (t === "CallExpression") {
      const callee = node.callee as AnyNode;
      const args = node.arguments as unknown[];
      if ((callee.type === "Import" || (callee.type === "Identifier" && callee.name === "require")) && args.length) {
        const src = stringArg(args[0]);
        if (src) imports.push(src);
      }
    } else if (t === "ImportExpression") {
      const src = stringArg(node.source);
      if (src) imports.push(src);
    }

    for (const key in node) {
      if (key === "loc" || key === "start" || key === "end" || key === "extra" || key === "comments" ||
          key === "leadingComments" || key === "trailingComments" || key === "innerComments" || key === "tokens") continue;
      const v = node[key];
      if (Array.isArray(v)) {
        for (let i = v.length - 1; i >= 0; i--) if (isNode(v[i])) stack.push([v[i], node]);
      } else if (isNode(v)) stack.push([v, node]);
    }
  }

  return { functions, classes, imports: unique(imports), approximate: false };
}

function jsRegexFallback(content: string): Omit<FileExtra, "approximate"> {
  const code = stripCLike(content);
  const functions =
    count(code, /\bfunction\b\s*\*?\s*\w*\s*\(/g) +
    count(code, /\b(?:const|let|var)\s+\w+\s*=\s*(?:async\s*)?(?:\([^)]*\)|\w+)\s*=>/g);
  const classes = count(code, /\bclass\s+\w+/g);
  const imports: string[] = [];
  // Strings were blanked by stripCLike, so read specifiers from the raw content.
  for (const m of content.matchAll(/\b(?:import|export)\b[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/g)) imports.push(m[1]);
  for (const m of content.matchAll(/\bimport\s*['"]([^'"]+)['"]/g)) imports.push(m[1]);
  for (const m of content.matchAll(/\b(?:require|import)\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) imports.push(m[1]);
  return { functions, classes, imports: unique(imports) };
}

// ---- Python ----------------------------------------------------------------

function analyzePython(content: string): Omit<FileExtra, "approximate"> {
  const code = stripPython(content);
  const functions = count(code, /^[ \t]*(?:async[ \t]+)?def[ \t]+\w+/gm);
  const classes = count(code, /^[ \t]*class[ \t]+\w+/gm);
  const imports: string[] = [];
  for (const m of code.matchAll(/^[ \t]*import[ \t]+([^\n#]+)/gm)) {
    for (const part of m[1].split(",")) {
      const name = part.trim().split(/\s+as\s+/)[0].trim();
      if (name) imports.push(name);
    }
  }
  for (const m of code.matchAll(/^[ \t]*from[ \t]+(\.*[\w.]*)[ \t]+import[ \t]+\(?([^\n#)]*)/gm)) {
    const mod = m[1];
    // `from . import a, b` → the imported names are modules themselves.
    if (/^\.+$/.test(mod)) {
      for (const part of m[2].split(",")) {
        const name = part.trim().split(/\s+as\s+/)[0].trim();
        if (name && name !== "*") imports.push(mod + name);
      }
    } else imports.push(mod);
  }
  return { functions, classes, imports: unique(imports) };
}

// ---- Java ------------------------------------------------------------------

const CONTROL_WORDS = new Set(["if", "for", "while", "switch", "catch", "return", "new", "else", "do", "try", "synchronized", "using", "foreach", "lock", "throw", "await", "nameof", "typeof", "sizeof", "default", "when"]);

function countMethods(code: string, re: RegExp): number {
  let n = 0;
  for (const m of code.matchAll(re)) if (!CONTROL_WORDS.has(m[1])) n++;
  return n;
}

function analyzeJava(content: string): Omit<FileExtra, "approximate"> {
  const code = stripCLike(content);
  const pkg = /^[ \t]*package[ \t]+([\w.]+)[ \t]*;/m.exec(code)?.[1];
  const imports = [...code.matchAll(/^[ \t]*import[ \t]+(?:static[ \t]+)?([\w.]+(?:\.\*)?)[ \t]*;/gm)].map((m) => m[1]);
  const classes = count(code, /\b(?:class|interface|enum|record)\s+\w+/g);
  // modifiers? generics? return-type name ( params ) throws? {
  const methodRe =
    /^[ \t]*(?:@\w+(?:\([^)]*\))?\s+)*(?:(?:public|protected|private|static|final|abstract|synchronized|native|default|strictfp)\s+)*(?:<[^>]+>\s+)?(?:[\w.$]+(?:<[^;{}()]*>)?(?:\[\])*\s+)?(\w+)\s*\([^;{}]*\)\s*(?:throws\s+[\w.,\s]+)?\{/gm;
  return { functions: countMethods(code, methodRe), classes, imports: unique(imports), namespace: pkg };
}

// ---- C# --------------------------------------------------------------------

function analyzeCSharp(content: string): Omit<FileExtra, "approximate"> {
  const code = stripCLike(content);
  const ns = /^[ \t]*namespace[ \t]+([\w.]+)/m.exec(code)?.[1];
  const imports = [...code.matchAll(/^[ \t]*(?:global[ \t]+)?using[ \t]+(?:static[ \t]+)?([\w.]+)[ \t]*;/gm)].map((m) => m[1]);
  const classes = count(code, /\b(?:class|interface|struct|record|enum)\s+\w+/g);
  const methodRe =
    /^[ \t]*(?:\[[^\]]*\]\s*)*(?:(?:public|protected|private|internal|static|virtual|override|async|abstract|sealed|partial|extern|new|unsafe|readonly)\s+)*(?:[\w.?]+(?:<[^;{}()]*>)?(?:\[\])*\??\s+)?(\w+)\s*(?:<[^>]*>)?\s*\([^;{}]*\)\s*(?:where\s+[^{=]+)?(?:\{|=>)/gm;
  return { functions: countMethods(code, methodRe), classes, imports: unique(imports), namespace: ns };
}

// ---- helpers ---------------------------------------------------------------

function count(s: string, re: RegExp): number {
  return [...s.matchAll(re)].length;
}

function unique<T>(xs: T[]): T[] {
  return [...new Set(xs)];
}

const keepNewlines = (s: string) => s.replace(/[^\n]/g, " ");

/** Blank out comments and string literals in C-like code, preserving line structure. */
export function stripCLike(src: string): string {
  return src.replace(
    /\/\*[\s\S]*?\*\/|\/\/[^\n]*|@"(?:""|[^"])*"|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`/g,
    (m) => (m.startsWith("/") ? keepNewlines(m) : '""' + keepNewlines(m.slice(2))),
  );
}

function stripPython(src: string): string {
  return src.replace(/"""[\s\S]*?"""|'''[\s\S]*?'''|#[^\n]*/g, keepNewlines);
}

// ---------------------------------------------------------------------------
// Import resolution → edges between files in the project
// ---------------------------------------------------------------------------

const JS_EXTS = ["ts", "tsx", "js", "jsx", "mjs", "cjs", "mts", "cts"];

export function dirname(p: string): string {
  const i = p.lastIndexOf("/");
  return i < 0 ? "" : p.slice(0, i);
}

export function normalizePath(p: string): string {
  const out: string[] = [];
  for (const seg of p.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") out.pop();
    else out.push(seg);
  }
  return out.join("/");
}

const join = (a: string, b: string) => normalizePath(a ? `${a}/${b}` : b);

export function resolveImports(metrics: FileMetrics[]): Edge[] {
  const paths = new Set(metrics.map((m) => m.path));

  // Folders that contain a `src/` directory: used for the `@/` and `~/` aliases (Vite / Lovable default).
  const srcRoots = new Set<string>();
  for (const p of paths) {
    const segs = p.split("/");
    const i = segs.indexOf("src");
    if (i >= 0) srcRoots.add(segs.slice(0, i + 1).join("/"));
  }

  const byNamespace = new Map<string, string[]>();
  for (const m of metrics) {
    if (!m.namespace) continue;
    const list = byNamespace.get(m.namespace) ?? [];
    list.push(m.path);
    byNamespace.set(m.namespace, list);
  }

  const suffixCache = new Map<string, string | null>();
  const findBySuffix = (rel: string): string | null => {
    if (suffixCache.has(rel)) return suffixCache.get(rel)!;
    let best: string | null = null;
    if (paths.has(rel)) best = rel;
    else {
      for (const p of paths) {
        if (p.endsWith("/" + rel) && (best === null || p.length < best.length)) best = p;
      }
    }
    suffixCache.set(rel, best);
    return best;
  };

  const resolveJs = (from: string, spec: string): string | null => {
    let bases: string[];
    if (spec.startsWith(".")) bases = [join(dirname(from), spec)];
    else if (spec.startsWith("@/") || spec.startsWith("~/")) {
      const rest = spec.slice(2);
      bases = [...srcRoots].map((r) => join(r, rest));
      bases.push(normalizePath(rest));
    } else if (spec.startsWith("/")) bases = [normalizePath(spec)];
    else return null; // bare package import → external, no edge
    for (const base of bases) {
      const hit = tryJsCandidates(base, paths);
      if (hit) return hit;
    }
    return null;
  };

  const edges: Edge[] = [];
  const seen = new Set<string>();
  const add = (from: string, to: string | null) => {
    if (!to || to === from) return;
    const key = `${from}\u0000${to}`;
    if (seen.has(key)) return;
    seen.add(key);
    edges.push({ from, to, kind: "import" });
  };

  for (const m of metrics) {
    for (const spec of m.imports) {
      switch (m.lang) {
        case "js":
        case "ts":
          add(m.path, resolveJs(m.path, spec));
          break;
        case "python": {
          const dots = /^\.*/.exec(spec)![0].length;
          const mod = spec.slice(dots).replace(/\./g, "/");
          if (dots > 0) {
            let base = dirname(m.path);
            for (let i = 1; i < dots; i++) base = dirname(base);
            const rel = mod ? join(base, mod) : base;
            add(m.path, paths.has(rel + ".py") ? rel + ".py" : paths.has(rel + "/__init__.py") ? rel + "/__init__.py" : null);
          } else if (mod) {
            add(m.path, findBySuffix(mod + ".py") ?? findBySuffix(mod + "/__init__.py"));
          }
          break;
        }
        case "java":
          if (spec.endsWith(".*")) {
            for (const p of byNamespace.get(spec.slice(0, -2)) ?? []) add(m.path, p);
          } else {
            add(m.path, findBySuffix(spec.replace(/\./g, "/") + ".java"));
          }
          break;
        case "csharp": {
          // C# namespaces don't map to files; link to every file in the namespace
          // unless it is too large to be meaningful.
          const targets = byNamespace.get(spec) ?? [];
          if (targets.length <= 10) for (const p of targets) add(m.path, p);
          break;
        }
      }
    }
  }
  return edges;
}

function tryJsCandidates(base: string, paths: Set<string>): string | null {
  if (paths.has(base)) return base;
  for (const e of JS_EXTS) if (paths.has(`${base}.${e}`)) return `${base}.${e}`;
  // ESM TypeScript writes `./x.js` for `./x.ts`.
  const m = /^(.*)\.(js|jsx|mjs|cjs)$/.exec(base);
  if (m) {
    const swap: Record<string, string[]> = { js: ["ts", "tsx"], jsx: ["tsx"], mjs: ["mts"], cjs: ["cts"] };
    for (const e of swap[m[2]]) if (paths.has(`${m[1]}.${e}`)) return `${m[1]}.${e}`;
  }
  for (const e of JS_EXTS) if (paths.has(`${base}/index.${e}`)) return `${base}/index.${e}`;
  return null;
}
