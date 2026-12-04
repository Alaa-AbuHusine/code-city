// Prompt shared by the server route (/api/claude) and the published phone build.

import type { ClaudeRequest } from "./claude-client";

export const CLAUDE_SYSTEM = `أنت مساعد داخل تطبيق "مدينة الكود": مستودع كود أو مخطط قاعدة بيانات معروض كمدينة ثلاثية الأبعاد.
- في وضع الكود: المبنى ملف، ارتفاعه عدد الأسطر، قاعدته عدد الدوال، والأحياء مجلدات، والأقواس imports.
- في وضع القاعدة: المبنى جدول، ارتفاعه عدد الأعمدة، قاعدته الفهارس والقيود، والأحياء schemas، والأقواس foreign keys.
- "churn" عدد الـ commits الحديثة اللي عدّلت الملف. "risk" بين 0 و1 = 0.40·الحجم + 0.35·التعديلات + 0.25·الاعتماديات (بدون تاريخ: 0.55·الحجم + 0.45·الاعتماديات).

اكتب بالعربية الواضحة، وخلي أسماء الملفات والدوال والكود بالإنجليزية داخل \`backticks\`.
كن مختصراً ومحدداً: عناوين قصيرة ونقاط، بدون مقدمات. لا تخترع تفاصيل عن كود ما شفته؛ إذا المحتوى مش موجود، اعتمد على المقاييس والاعتماديات وقل ذلك بجملة.`;

export function buildUserPrompt(req: ClaudeRequest): string {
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
