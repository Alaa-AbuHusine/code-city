// Read a project ZIP (user upload or GitHub archive) into SourceFile[].
// Runs in the browser and in server functions (fflate is pure JS).

import { unzipSync, strFromU8 } from "fflate";
import { isSourcePath } from "./parse-code";
import type { SourceFile } from "./types";

export const MAX_FILES = 500;
export const MAX_FILE_BYTES = 400_000;

const IGNORED_DIRS = new Set([
  "node_modules", ".git", "dist", "build", "out", ".next", ".nuxt", ".output", ".svelte-kit",
  "coverage", "vendor", "target", "bin", "obj", "__pycache__", ".venv", "venv", "env",
  ".idea", ".vscode", ".gradle", ".turbo", ".cache", "bower_components", "Pods", "migrations_backup",
]);

const IGNORED_FILE = /(?:\.min\.[cm]?js|\.bundle\.js|\.d\.ts|-lock\.json|\.map|\.generated\.\w+|\.gen\.\w+|\.g\.cs|\.Designer\.cs)$/i;

export function isIgnoredPath(path: string): boolean {
  const segs = path.split("/");
  for (let i = 0; i < segs.length - 1; i++) if (IGNORED_DIRS.has(segs[i]) || segs[i].startsWith(".")) return true;
  return IGNORED_FILE.test(path);
}

export interface ReadZipResult {
  files: SourceFile[];
  /** Source files dropped because the project exceeded MAX_FILES. */
  skipped: number;
  /** The wrapper folder removed from every path (GitHub archives use "repo-sha/"). */
  stripped: string;
}

export interface ReadZipOptions {
  maxFiles?: number;
  /** Extra predicate, e.g. to also keep .sql files. */
  include?: (path: string) => boolean;
  /** Only keep files under this folder (relative to the project root), e.g. "packages/core". */
  subfolder?: string;
}

export function readZip(data: Uint8Array, opts: ReadZipOptions = {}): ReadZipResult {
  const maxFiles = opts.maxFiles ?? MAX_FILES;
  const include = opts.include ?? isSourcePath;

  // Filter before inflating so huge archives stay cheap.
  const entries = unzipSync(data, {
    filter: (f) => !f.name.endsWith("/") && f.originalSize <= MAX_FILE_BYTES && include(f.name) && !isIgnoredPath(f.name),
  });

  const items = Object.entries(entries).map(([name, bytes]) => ({ name: name.replace(/\\/g, "/"), bytes }));
  const prefix = commonFolder(items.map((it) => it.name));

  const sub = (opts.subfolder ?? "").replace(/^\/+|\/+$/g, "");
  const all: SourceFile[] = [];
  for (const { name, bytes } of items) {
    const path = name.slice(prefix.length);
    if (sub && !path.startsWith(sub + "/")) continue;
    if (looksBinary(bytes)) continue;
    all.push({ path, content: strFromU8(bytes) });
  }

  // Keep the largest files when over the limit: they shape the skyline.
  all.sort((a, b) => b.content.length - a.content.length);
  const files = all.slice(0, maxFiles).sort((a, b) => a.path.localeCompare(b.path));
  return { files, skipped: Math.max(0, all.length - maxFiles), stripped: prefix };
}

/** "repo-main/" when every path starts with the same single folder, else "". */
export function commonFolder(paths: string[]): string {
  if (paths.length === 0) return "";
  const first = paths[0].split("/")[0];
  if (!paths.every((p) => p.includes("/") && p.split("/")[0] === first)) return "";
  return first + "/";
}

function looksBinary(bytes: Uint8Array): boolean {
  const n = Math.min(bytes.length, 8000);
  for (let i = 0; i < n; i++) if (bytes[i] === 0) return true;
  return false;
}
