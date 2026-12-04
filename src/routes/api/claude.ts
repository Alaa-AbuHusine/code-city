import { createFileRoute } from "@tanstack/react-router";
import Anthropic from "@anthropic-ai/sdk";
import type { ClaudeRequest } from "@/lib/claude-client";
import { buildUserPrompt, CLAUDE_SYSTEM } from "@/lib/claude-prompt";

const MODEL = process.env.CLAUDE_MODEL || "claude-sonnet-5-5";
const MAX_BODY = 250_000;

const json = (status: number, error: string) => Response.json({ error }, { status });

export const Route = createFileRoute("/api/claude")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const apiKey = process.env.ANTHROPIC_API_KEY;
        if (!apiKey) return json(503, "مساعد Claude مش مفعّل: أضف ANTHROPIC_API_KEY لملف .env وأعد تشغيل الخادم.");

        const raw = await request.text();
        if (raw.length > MAX_BODY) return json(413, "الطلب كبير كثير.");
        let req: ClaudeRequest;
        try {
          req = JSON.parse(raw);
        } catch {
          return json(400, "طلب غير صالح.");
        }
        if (!["explain", "refactor", "ask"].includes(req.task)) return json(400, "مهمة غير معروفة.");
        if (req.task === "ask" && !req.question?.trim()) return json(400, "اكتب سؤال.");

        const client = new Anthropic({ apiKey });
        const stream = client.messages.stream(
          {
            model: MODEL,
            max_tokens: 2000,
            system: CLAUDE_SYSTEM,
            messages: [{ role: "user", content: buildUserPrompt(req) }],
          },
          { signal: request.signal },
        );

        const enc = new TextEncoder();
        const body = new ReadableStream<Uint8Array>({
          async start(controller) {
            try {
              for await (const event of stream) {
                if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
                  controller.enqueue(enc.encode(event.delta.text));
                }
              }
            } catch (e) {
              if (!request.signal.aborted) {
                const msg = e instanceof Anthropic.APIError ? `${e.status ?? ""} ${e.message}` : (e as Error).message;
                controller.enqueue(enc.encode(`\n\n⚠️ انقطع الاتصال بـ Claude: ${msg}`));
              }
            } finally {
              controller.close();
            }
          },
          cancel() {
            stream.abort();
          },
        });

        return new Response(body, {
          headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" },
        });
      },
    },
  },
});
