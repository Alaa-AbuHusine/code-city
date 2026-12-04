// Turn a user-provided source into a CityModel (runs in the browser).

import { buildCodeCity, buildSchemaCity, MAX_FILES, readZip, type CityModel, type SourceFile, type TimelineEntry } from "@/lib/city";

export interface LoadedCity {
  city: CityModel;
  sources: Map<string, string>;
  notice: string | null;
}

const toSources = (files: SourceFile[]) => new Map(files.map((f) => [f.path, f.content]));

/** Yield to the browser so the "analysing…" state can paint before heavy work. */
const nextFrame = () => new Promise((r) => setTimeout(r, 30));

export async function loadZip(file: File, subfolder?: string): Promise<LoadedCity> {
  await nextFrame();
  const data = new Uint8Array(await file.arrayBuffer());
  const { files, skipped } = readZip(data, { subfolder });
  if (files.length === 0) throw new Error(subfolder ? `ما في ملفات مصدرية تحت المجلد "${subfolder}".` : "ما لقيت ملفات JS/TS/Python/Java/C# بالملف.");
  const city = buildCodeCity({ name: file.name.replace(/\.zip$/i, "") + (subfolder ? `/${subfolder}` : ""), files });
  return { city, sources: toSources(files), notice: skippedNotice(skipped) };
}

export async function loadSql(name: string, sql: string): Promise<LoadedCity> {
  await nextFrame();
  const { city, warnings } = buildSchemaCity(name, sql);
  if (city.buildings.length === 0) throw new Error("ما لقيت أي أمر CREATE TABLE بالنص.");
  const notice = warnings.length ? `تم تجاهل ${warnings.length} أمر ما قدرت أفهمه (مثل: ${warnings[0]}).` : null;
  return { city, sources: new Map(), notice };
}

interface GithubResponse {
  name: string;
  files: SourceFile[];
  churn: Record<string, number>;
  timeline: TimelineEntry[];
  skipped: number;
  commitsAnalyzed: number;
  rateRemaining: number | null;
  historyNote: string | null;
}

export async function loadGithub(repo: string, subfolder?: string): Promise<LoadedCity> {
  const qs = new URLSearchParams({ repo });
  if (subfolder) qs.set("subfolder", subfolder);
  const res = await fetch(`/api/github?${qs}`);
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error ?? `فشل جلب المستودع (${res.status}).`);
  const data = body as GithubResponse;
  await nextFrame();
  const hasHistory = data.commitsAnalyzed > 0;
  const city = buildCodeCity({ name: data.name, files: data.files, churn: hasHistory ? data.churn : undefined, timeline: data.timeline });
  const notes = [skippedNotice(data.skipped), data.historyNote].filter(Boolean);
  return { city, sources: toSources(data.files), notice: notes.length ? notes.join(" ") : null };
}

export async function loadCityJson(file: File): Promise<LoadedCity> {
  const city = JSON.parse(await file.text()) as CityModel;
  if (city?.version !== 1 || !Array.isArray(city.buildings)) throw new Error("هاد مش ملف مدينة صالح.");
  return { city, sources: new Map(), notice: null };
}

function skippedNotice(skipped: number): string | null {
  return skipped > 0
    ? `المشروع أكبر من ${MAX_FILES} ملف، فأخذت أكبر ${MAX_FILES} وتجاهلت ${skipped}. حدد مجلد فرعي لنتيجة أدق.`
    : null;
}
