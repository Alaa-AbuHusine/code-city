import { createFileRoute } from "@tanstack/react-router";
import { buildHistory, parseRepoInput, readZip, type CommitDetail } from "@/lib/city";

const API = "https://api.github.com";
const MAX_ZIP_BYTES = 120 * 1024 * 1024;

function headers(): HeadersInit {
  const h: Record<string, string> = {
    accept: "application/vnd.github+json",
    "user-agent": "code-city",
    "x-github-api-version": "2022-11-28",
  };
  if (process.env.GITHUB_TOKEN) h.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  return h;
}

class GhError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function gh(path: string): Promise<Response> {
  const res = await fetch(`${API}${path}`, { headers: headers() });
  if (res.status === 403 || res.status === 429) {
    if (res.headers.get("x-ratelimit-remaining") === "0") {
      const reset = Number(res.headers.get("x-ratelimit-reset")) * 1000;
      const mins = Math.max(1, Math.ceil((reset - Date.now()) / 60000));
      throw new GhError(429, `وصلنا حد GitHub (60 طلب بالساعة بدون توكن). جرّب بعد ${mins} دقيقة، أو أضف GITHUB_TOKEN.`);
    }
  }
  return res;
}

/** Run `fn` over `items` with at most `n` in flight. Stops early (keeping results so far) on rate limiting. */
async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<{ results: R[]; stoppedEarly: boolean }> {
  const results: R[] = new Array(items.length);
  let next = 0;
  let stopped = false;
  const worker = async () => {
    while (!stopped && next < items.length) {
      const i = next++;
      try {
        results[i] = await fn(items[i]);
      } catch (e) {
        if (e instanceof GhError && e.status === 429) stopped = true;
        else throw e;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return { results, stoppedEarly: stopped };
}

export const Route = createFileRoute("/api/github")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const parsed = parseRepoInput(url.searchParams.get("repo") ?? "");
        if (!parsed) return Response.json({ error: "رابط المستودع غير صالح." }, { status: 400 });
        const subfolder = (url.searchParams.get("subfolder") || parsed.subfolder || "").replace(/^\/+|\/+$/g, "") || undefined;
        const { owner, repo } = parsed;

        try {
          // 1. Repo info (default branch, existence / privacy).
          const infoRes = await gh(`/repos/${owner}/${repo}`);
          if (infoRes.status === 404) throw new GhError(404, "المستودع مش موجود أو خاص. النسخة الحالية بتدعم المستودعات العامة بس.");
          if (!infoRes.ok) throw new GhError(502, `GitHub رجّع ${infoRes.status}.`);
          const info = (await infoRes.json()) as { default_branch: string; full_name: string };
          const ref = parsed.ref ?? info.default_branch;

          // 2. Whole tree as one zipball request (instead of one request per file).
          const zipRes = await gh(`/repos/${owner}/${repo}/zipball/${encodeURIComponent(ref)}`);
          if (!zipRes.ok) throw new GhError(502, `ما قدرت أنزّل المستودع (${zipRes.status}).`);
          const len = Number(zipRes.headers.get("content-length") || 0);
          if (len > MAX_ZIP_BYTES) throw new GhError(413, "المستودع كبير كثير للتنزيل. جرّب ZIP لمجلد فرعي.");
          const buf = new Uint8Array(await zipRes.arrayBuffer());
          if (buf.byteLength > MAX_ZIP_BYTES) throw new GhError(413, "المستودع كبير كثير للتنزيل. جرّب ZIP لمجلد فرعي.");
          const { files, skipped } = readZip(buf, { subfolder });
          if (files.length === 0) throw new GhError(422, subfolder ? `ما في ملفات مصدرية تحت "${subfolder}".` : "ما لقيت ملفات JS/TS/Python/Java/C# بالمستودع.");

          // 3. Recent commits → churn + time machine. Each commit detail costs one request.
          const perPage = process.env.GITHUB_TOKEN ? 100 : 25;
          const pathQ = subfolder ? `&path=${encodeURIComponent(subfolder)}` : "";
          let historyNote: string | null = null;
          let commits: CommitDetail[] = [];
          const listRes = await gh(`/repos/${owner}/${repo}/commits?sha=${encodeURIComponent(ref)}&per_page=${perPage}${pathQ}`).catch((e) => {
            historyNote = (e as Error).message;
            return null;
          });
          if (listRes?.ok) {
            const list = (await listRes.json()) as Array<{ sha: string }>;
            const { results, stoppedEarly } = await pool(list, 6, async ({ sha }) => {
              const r = await gh(`/repos/${owner}/${repo}/commits/${sha}`);
              if (!r.ok) return null;
              return (await r.json()) as CommitDetail;
            });
            // Keep only the contiguous newest prefix so the backward LOC walk stays consistent.
            for (const c of results) {
              if (!c) break;
              commits.push(c);
            }
            if (stoppedEarly) historyNote = `وصلنا حد طلبات GitHub، فحللت آخر ${commits.length} commit بس.`;
          }
          const { churn, timeline } = buildHistory(files, commits);

          return Response.json(
            {
              name: info.full_name + (subfolder ? `/${subfolder}` : ""),
              files,
              churn,
              timeline,
              skipped,
              commitsAnalyzed: commits.length,
              rateRemaining: Number(listRes?.headers.get("x-ratelimit-remaining") ?? NaN) || null,
              historyNote,
            },
            { headers: { "cache-control": "no-store" } },
          );
        } catch (e) {
          const status = e instanceof GhError ? e.status : 500;
          return Response.json({ error: (e as Error).message }, { status });
        }
      },
    },
  },
});
