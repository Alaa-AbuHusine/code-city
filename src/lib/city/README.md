# src/lib/city — محرك مدينة الكود

وحدات TypeScript نقية، بدون React ولا DOM. بتشتغل في المتصفح وفي دوال الخادم.

| الملف | الوظيفة |
|---|---|
| `types.ts` | شكل ملف JSON الموحد `CityModel` |
| `parse-code.ts` | تحليل JS/TS عبر Babel، وتحليل تقريبي لـ Python/Java/C#، وربط الـ imports بالملفات (`./`، `@/`، `index`، `.js→.ts`) |
| `parse-sql.ts` | CREATE TABLE / INDEX / ALTER TABLE لـ PostgreSQL وMySQL وSQLite وSQL Server، ويتجاوز الأوامر اللي ما بيفهمها بدل ما يرفض الملف كله |
| `layout.ts` | Squarified Treemap متداخل: المجلدات أحياء والملفات مباني |
| `smells.ts` | درجة الخطورة والوسوم (large, hot, hub, …) |
| `build-city.ts` | خط الإنتاج كامل، و`neighbours()` لوضع الفحص، و`summarizeCity()` اللي بينبعث لـ Claude |
| `zip.ts` | قراءة ZIP (رفع المستخدم أو أرشيف GitHub) مع تجاهل node_modules وdist والملفات الثنائية والمولّدة |
| `demo.ts` | مشروع "souq" التجريبي (كود + قاعدة بيانات) |

## الاستخدام

```ts
import { readZip, buildCodeCity, buildSchemaCity, demoCodeCity } from "@/lib/city";

const city = demoCodeCity();                                   // أول زيارة
const { files } = readZip(new Uint8Array(await file.arrayBuffer()));
const zipCity = buildCodeCity({ name: file.name, files });      // بدون تاريخ: heat = null
const { city: db, warnings } = buildSchemaCity("schema", sqlText);
```

## معادلة الخطورة

`risk = 0.40·size + 0.35·churn + 0.25·coupling`، وبدون تاريخ Git بتصير `0.55·size + 0.45·coupling`.
كل مكوّن = الترتيب المئوي داخل المشروع × `min(1, القيمة / حد أدنى)`، والحدود الدنيا للملفات: 300 سطر، 5 تعديلات، 8 اعتماديات.
ملفات الاختبار درجتها بتنقسم على 2. المبنى بيعتبر خطر إذا `risk ≥ 0.6`.

## الاعتماديات

```
npm i @babel/parser fflate
npm i -D vitest
```

الاختبارات: `npx vitest run src/lib/city`
