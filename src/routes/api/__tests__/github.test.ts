import { afterEach, describe, expect, it, vi } from "vitest";
import { zipSync, strToU8 } from "fflate";
import { Route } from "../github";

const handler = (Route.options as any).server.handlers.GET as (ctx: { request: Request }) => Promise<Response>;

const zip = zipSync({
  "o-r-abc123/src/a.ts": strToU8(`import { b } from "./b";\nexport const a = () => b();\n`),
  "o-r-abc123/src/b.ts": strToU8(`export function b() {\n  return 1;\n}\n`),
  "o-r-abc123/node_modules/x/index.js": strToU8("ignored"),
});

const commits = [
  { sha: "c2", commit: { message: "edit a", author: { name: "x", date: "2026-02-01T00:00:00Z" } }, files: [{ filename: "src/a.ts", status: "modified", additions: 1, deletions: 0 }] },
  { sha: "c1", commit: { message: "init", author: { name: "x", date: "2026-01-01T00:00:00Z" } }, files: [{ filename: "src/a.ts", status: "added", additions: 1, deletions: 0 }, { filename: "src/b.ts", status: "added", additions: 3, deletions: 0 }] },
];

function mockGithub(opts: { rateLimitDetails?: boolean } = {}) {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const u = new URL(url);
    const p = u.pathname;
    if (p === "/repos/o/r") return Response.json({ default_branch: "main", full_name: "o/r" });
    if (p === "/repos/o/r/zipball/main") return new Response(zip);
    if (p === "/repos/o/r/commits") return Response.json(commits.map((c) => ({ sha: c.sha })), { headers: { "x-ratelimit-remaining": "40" } });
    const m = /^\/repos\/o\/r\/commits\/(\w+)$/.exec(p);
    if (m) {
      if (opts.rateLimitDetails && m[1] === "c1") return new Response("", { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "0" } });
      return Response.json(commits.find((c) => c.sha === m[1]));
    }
    if (p === "/repos/o/missing") return new Response("", { status: 404 });
    return new Response("", { status: 500 });
  }));
}

const call = (q: string) => handler({ request: new Request(`http://x/api/github?${q}`) });

afterEach(() => vi.unstubAllGlobals());

describe("/api/github", () => {
  it("returns files, churn and a timeline", async () => {
    mockGithub();
    const res = await call("repo=https://github.com/o/r");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.name).toBe("o/r");
    expect(body.files.map((f: any) => f.path)).toEqual(["src/a.ts", "src/b.ts"]);
    expect(body.churn).toEqual({ "src/a.ts": 2, "src/b.ts": 1 });
    expect(body.timeline.map((t: any) => t.sha)).toEqual(["c1", "c2"]);
    expect(body.commitsAnalyzed).toBe(2);
    expect(body.historyNote).toBeNull();
  });

  it("keeps partial history when the rate limit hits mid-way", async () => {
    mockGithub({ rateLimitDetails: true });
    const body = await (await call("repo=o/r")).json();
    expect(body.commitsAnalyzed).toBe(1);
    expect(body.historyNote).toContain("1");
  });

  it("explains missing / private repos", async () => {
    mockGithub();
    const res = await call("repo=o/missing");
    expect(res.status).toBe(404);
    expect((await res.json()).error).toContain("خاص");
  });
});
