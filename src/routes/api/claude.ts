import { createFileRoute } from "@tanstack/react-router";
import Anthropic from "@anthropic-ai/sdk";
import type { ClaudeRequest } from "@/lib/claude-client";

const MODEL = process.env.CLAUDE_MODEL || "claude-sonnet-5-5";
const MAX_BODY = 250_000;

const SYSTEM = `أنت مساعد داخل تطبيق "مدينة الكود": مستودع كود أو مخطط قاعدة بيانات معروض كمدينة ثلاثية الأبعاد.
- في وضع الكود: المبنى ملف، ارتفاعه عدد الأسطر، قاعدته عدد الدوال، والأحياء مجلدات، والأقواس imports.
- في وضع القاعدة: المبنى جدول، ارتفاعه عدد الأعمدة، قاعدته الفهارس والقيود، والأحياء schemas، والأقواس foreign keys.
- "churn" عدد الـ commits الحديثة اللي عدّلت الملف. "risk" بين 0 و1 = 0.40·الحجم + 0.35·التعديلات + 0.25·الاعتماديات (بدون تاريخ: 0.55·الحجم + 0.45·الاعتماديات).

اكتب بالعربية الواضحة، وخلي أسماء الملفات والدوال والكود بالإنجليزية داخل \`backticks\`.
كن مختصراً ومحدداً: عناوين قصيرة ونقاط، بدون مقدمات. لا تخترع تفاصيل عن كود ما شفته؛ إذا المحتوى مش موجود، اعتمد على المقاييس والاعتماديات وقل ذلك بجملة.`;

function userPrompt(req: ClaudeRequest): string {
  const parts: string[] = [`## ملخص المدينة\n${req.citySummary}`];
  const b = req.building;
  if (b) {
    parts.push(
      `## المبنى المحدد: ${b.id} (${b.kind === "file" ? "ملف" : "جدول"})`,
      `المقاييس: ${JSON.stringify(b.metrics)}`,
      `التفاصيل: ${JSON.stringify(b.details).slice(0, 6000)}`,
      `يستورد/يشير إلى: ${b.imports.join(", ") || "لا شيء"}`,
      `مستورد من/يُشار إليه من: ${b.importedBy.join(", ") || "لا شيء"}`,
    );
    if (b.code) parts.push(`## محتوى الملف${b.codeTruncated ? " (مقطوع، أول جزء فقط)" : ""}\n\`\`\`\n${b.code}\n\`\`\``);
  }
  const noun = b?.kind === "table" ? "الجدول" : "الملف";
  switch (req.task) {
    case "explain":
      parts.push(`## المطلوب\nاشرح هذا ${noun}: دوره في المشروع، أهم ما فيه، وعلاقته بالمباني المرتبطة فيه. اختم بسطر عن سبب درجة خطورته.`);
      break;
    case "refactor":
      parts.push(
        `## المطلوب\nاقترح إعادة هيكلة عملية لهذا ${noun} لتخفيض خطورته. رتّب الاقتراحات حسب الأثر، واذكر لكل اقتراح: شو بنعمل، ليش، وأي ملفات/جداول بتتأثر. أعطِ مثال كود قصير إذا بيفيد.`,
      );
      break;
    case "ask":
      parts.push(`## سؤال المستخدم\n${req.question ?? ""}`);
      break;
  }
  return parts.join("\n\n");
}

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
            system: SYSTEM,
            messages: [{ role: "user", content: userPrompt(req) }],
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
