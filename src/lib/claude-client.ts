// Browser side of the Claude assistant: builds the request and streams the answer.

import { summarizeCity } from "@/lib/city";
import type { CityModel } from "@/lib/city/types";

export type ClaudeTask = "explain" | "refactor" | "ask";

export interface ClaudeRequest {
  task: ClaudeTask;
  mode: CityModel["mode"];
  citySummary: string;
  building?: {
    id: string;
    kind: "file" | "table";
    metrics: Record<string, unknown>;
    details: unknown;
    imports: string[];
    importedBy: string[];
    code?: string;
    codeTruncated?: boolean;
  };
  question?: string;
}

const MAX_CODE_CHARS = 16_000;

export function buildClaudeRequest(
  city: CityModel,
  sources: Map<string, string>,
  task: ClaudeTask,
  buildingId: string | null,
  question?: string,
): ClaudeRequest {
  const req: ClaudeRequest = { task, mode: city.mode, citySummary: summarizeCity(city, 15), question };
  const b = buildingId ? city.buildings.find((x) => x.id === buildingId) : undefined;
  if (b) {
    const code = sources.get(b.id);
    req.building = {
      id: b.id,
      kind: b.kind,
      metrics: {
        height: b.heightMetric,
        base: b.baseMetric,
        fanIn: b.fanIn,
        fanOut: b.fanOut,
        churn: city.hasHistory ? b.churn : "unknown",
        risk: b.risk,
        flags: b.flags,
      },
      details: city.details[b.id],
      imports: city.edges.filter((e) => e.from === b.id).map((e) => e.to).slice(0, 40),
      importedBy: city.edges.filter((e) => e.to === b.id).map((e) => e.from).slice(0, 40),
      code: code?.slice(0, MAX_CODE_CHARS),
      codeTruncated: code ? code.length > MAX_CODE_CHARS : undefined,
    };
  }
  return req;
}

/** Default transport: the app's own /api/claude route. The phone build swaps it (see platform.ts). */
export async function streamClaudeViaApi(req: ClaudeRequest, onText: (fullText: string) => void, signal?: AbortSignal) {
  const res = await fetch("/api/claude", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(req),
    signal,
  });
  if (!res.ok || !res.body) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.error ?? `فشل الاتصال بـ Claude (${res.status}).`);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    text += dec.decode(value, { stream: true });
    onText(text);
  }
}
