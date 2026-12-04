// Pure helpers for the GitHub source: input parsing, churn and the time-machine timeline.
// The network calls live in src/routes/api/github.ts.

import { countLoc } from "./parse-code";
import type { SourceFile, TimelineEntry } from "./types";

export interface RepoRef {
  owner: string;
  repo: string;
  ref?: string;
  subfolder?: string;
}

/** Accepts "owner/repo", "https://github.com/owner/repo(.git)", and ".../tree/<branch>/<path>". */
export function parseRepoInput(input: string): RepoRef | null {
  const s = input.trim().replace(/\.git$/, "").replace(/\/+$/, "");
  const m =
    /^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)(?:\/tree\/([^/]+)(?:\/(.+))?)?$/i.exec(s) ??
    /^([\w.-]+)\/([\w.-]+)$/.exec(s);
  if (!m) return null;
  return { owner: m[1], repo: m[2], ref: m[3] || undefined, subfolder: m[4] || undefined };
}

/** Subset of GET /repos/{o}/{r}/commits/{sha} we use. */
export interface CommitDetail {
  sha: string;
  commit: { message: string; author: { name: string; date: string } | null };
  files?: Array<{
    filename: string;
    previous_filename?: string;
    status: string; // added | removed | modified | renamed | copied | changed | unchanged
    additions: number;
    deletions: number;
  }>;
}

/**
 * Walk commits from newest to oldest, starting from today's line counts, and
 * estimate each file's LOC after every commit (loc_before = loc_after − additions + deletions).
 * Only files in `files` are tracked. Returns churn per path and the timeline oldest → newest.
 */
export function buildHistory(files: SourceFile[], commitsNewestFirst: CommitDetail[]): {
  churn: Record<string, number>;
  timeline: TimelineEntry[];
} {
  const tracked = new Set(files.map((f) => f.path));
  const churn: Record<string, number> = {};
  for (const p of tracked) churn[p] = 0;

  // `name` maps the historical filename to today's path (follows renames backwards).
  let current = new Map<string, number>(files.map((f) => [f.path, countLoc(f.content)]));
  const nameToPath = new Map<string, string>(files.map((f) => [f.path, f.path]));
  const entries: TimelineEntry[] = [];

  for (const c of commitsNewestFirst) {
    const changed: string[] = [];
    const after = new Map(current);
    const before = new Map(current);
    for (const f of c.files ?? []) {
      const path = nameToPath.get(f.filename);
      if (!path || !tracked.has(path)) continue;
      churn[path]++;
      changed.push(path);
      const locAfter = current.get(path) ?? 0;
      if (f.status === "added") {
        before.delete(path);
      } else {
        before.set(path, Math.max(1, locAfter - f.additions + f.deletions));
      }
      if (f.status === "renamed" && f.previous_filename) {
        nameToPath.delete(f.filename);
        nameToPath.set(f.previous_filename, path);
      }
    }
    entries.push({
      sha: c.sha,
      date: c.commit.author?.date ?? "",
      author: c.commit.author?.name ?? "",
      message: c.commit.message.split("\n")[0].slice(0, 140),
      loc: Object.fromEntries(after),
      changed,
    });
    current = before;
  }
  return { churn, timeline: entries.reverse() };
}
