import { afterEach, describe, expect, it, vi } from "vitest";
import { Route } from "../claude";

const handler = (Route.options as any).server.handlers.POST as (ctx: { request: Request }) => Promise<Response>;

function sse(events: object[]): Response {
  const body = events.map((e: any) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
  return new Response(body, { headers: { "content-type": "text/event-stream" } });
}

const post = (body: unknown) => handler({ request: new Request("http://x/api/claude", { method: "POST", body: JSON.stringify(body) }) });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("/api/claude", () => {
  it("explains how to enable the assistant when the key is missing", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    const res = await post({ task: "ask", question: "hi", citySummary: "x", mode: "code" });
    expect(res.status).toBe(503);
    expect((await res.json()).error).toContain("ANTHROPIC_API_KEY");
  });

  it("streams text deltas and sends the building context", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    let sent: any = null;
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      sent = JSON.parse(String(init.body));
      return sse([
        { type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "claude-sonnet-5-5", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 0 } } },
        { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "مرحبا " } },
        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "`cart.ts`" } },
        { type: "content_block_stop", index: 0 },
        { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 3 } },
        { type: "message_stop" },
      ]);
    }));
    const res = await post({
      task: "refactor",
      mode: "code",
      citySummary: "City: demo",
      building: { id: "src/store/cart.ts", kind: "file", metrics: { risk: 0.9 }, details: {}, imports: ["src/lib/pricing.ts"], importedBy: [], code: "export const x = 1;" },
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("مرحبا `cart.ts`");
    expect(sent.model).toBe("claude-sonnet-5-5");
    expect(sent.stream).toBe(true);
    const prompt = sent.messages[0].content as string;
    expect(prompt).toContain("src/store/cart.ts");
    expect(prompt).toContain("export const x = 1;");
    expect(prompt).toContain("إعادة هيكلة");
  });

  it("rejects unknown tasks", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    expect((await post({ task: "hack", citySummary: "", mode: "code" })).status).toBe(400);
  });
});
