import { useRef, useState } from "react";
import { demoCodeCity, demoSchemaCity, DEMO_SCHEMA_SQL, parseRepoInput } from "@/lib/city";
import { loadCityJson, loadGithub, loadSql, loadZip, type LoadedCity } from "@/lib/load-sources";
import { openCity } from "@/lib/store";
import { platform } from "@/lib/platform";

type Mode = "code" | "schema";
type CodeSource = "github" | "zip";

export function Landing({ onOpen }: { onOpen: () => void }) {
  const githubEnabled = platform().github;
  const [mode, setMode] = useState<Mode>("code");
  const [codeSource, setCodeSource] = useState<CodeSource>(githubEnabled ? "github" : "zip");
  const [repo, setRepo] = useState("");
  const [subfolder, setSubfolder] = useState("");
  const [sql, setSql] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const zipInput = useRef<HTMLInputElement>(null);
  const sqlInput = useRef<HTMLInputElement>(null);
  const jsonInput = useRef<HTMLInputElement>(null);

  const run = async (label: string, job: () => Promise<LoadedCity>) => {
    setBusy(label);
    setError(null);
    try {
      const { city, sources, notice } = await job();
      openCity(city, sources, notice);
      onOpen();
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  };

  const openDemo = (m: Mode) => run("…", async () => ({ city: m === "code" ? demoCodeCity() : demoSchemaCity(), sources: new Map(), notice: null }));

  const onZip = (file: File | undefined) => {
    if (!file) return;
    if (!/\.zip$/i.test(file.name)) return setError("لازم يكون الملف بصيغة ZIP.");
    run("جارٍ فك الضغط وتحليل الملفات…", () => loadZip(file, subfolder.trim() || undefined));
  };

  const onGithub = () => {
    const ref = parseRepoInput(repo);
    if (!ref) return setError("اكتب الرابط بالشكل github.com/owner/repo أو owner/repo.");
    run("جارٍ تنزيل المستودع وقراءة سجل الـ Commits…", () => loadGithub(repo.trim(), subfolder.trim() || ref.subfolder));
  };

  const onSqlFile = async (file: File | undefined) => {
    if (!file) return;
    setSql(await file.text());
  };

  return (
    <main className="landing">
      <div className="landing-inner">
        <div className="eyebrow">3D CODE &amp; SCHEMA CITY</div>
        <h1>مدينة الكود</h1>
        <p className="lead">
          كل ملف مبنى، وكل مجلد حي. ارتفاع المبنى عدد أسطره، ولونه يقول قديش انعدّل مؤخراً.
          اضغط على أي مبنى وClaude بيشرحلك شو بيعمل وكيف تخفف خطورته.
        </p>

        <div className="modes">
          <button className={`mode-card ${mode === "code" ? "active" : ""}`} onClick={() => setMode("code")}>
            <h3>وضع الكود</h3>
            <p>مستودع GitHub عام أو ملف ZIP. يدعم JS/TS بدقة، وPython وJava وC# بشكل تقريبي.</p>
          </button>
          <button className={`mode-card ${mode === "schema" ? "active" : ""}`} onClick={() => setMode("schema")}>
            <h3>وضع قاعدة البيانات</h3>
            <p>ملف schema.sql: الجداول مباني، والـ Schemas أحياء، والـ Foreign Keys أقواس.</p>
          </button>
        </div>

        <div className="card">
          {mode === "code" ? (
            <>
              <div className="tabs">
                {githubEnabled && (
                  <button className={`tab ${codeSource === "github" ? "active" : ""}`} onClick={() => setCodeSource("github")}>مستودع GitHub</button>
                )}
                <button className={`tab ${codeSource === "zip" ? "active" : ""}`} onClick={() => setCodeSource("zip")}>ملف ZIP</button>
              </div>

              {codeSource === "github" ? (
                <>
                  <label className="label" htmlFor="repo">رابط المستودع (عام)</label>
                  <div className="row">
                    <input
                      id="repo"
                      className="input grow mono"
                      placeholder="github.com/pmndrs/zustand"
                      value={repo}
                      onChange={(e) => setRepo(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && !busy && onGithub()}
                    />
                    <button className="btn primary" disabled={!!busy || !repo.trim()} onClick={onGithub}>ابنِ المدينة</button>
                  </div>
                  <p className="hint">بنحلل آخر الـ Commits عشان نحسب الحرارة ونبني آلة الزمن.</p>
                </>
              ) : (
                <div
                  className={`dropzone ${over ? "over" : ""}`}
                  onClick={() => zipInput.current?.click()}
                  onDragOver={(e) => { e.preventDefault(); setOver(true); }}
                  onDragLeave={() => setOver(false)}
                  onDrop={(e) => { e.preventDefault(); setOver(false); onZip(e.dataTransfer.files[0]); }}
                >
                  <strong>اسحب ملف ZIP هون أو اضغط للاختيار</strong>
                  <span className="hint">بدون تاريخ Git، فالحرارة بتكون محايدة. node_modules وdist بيتجاهلوا تلقائياً.</span>
                  <input ref={zipInput} type="file" accept=".zip" hidden onChange={(e) => onZip(e.target.files?.[0])} />
                </div>
              )}
              {!githubEnabled && (
                <p className="hint">ربط GitHub وآلة الزمن متاحين بالنسخة الكاملة اللي بتشتغل على خادم، مش بهاي الصفحة.</p>
              )}

              <label className="label" htmlFor="sub">مجلد فرعي (اختياري، للمستودعات الكبيرة)</label>
              <input id="sub" className="input mono" placeholder="packages/core" value={subfolder} onChange={(e) => setSubfolder(e.target.value)} />
            </>
          ) : (
            <>
              <label className="label" htmlFor="sql">الصق أوامر CREATE TABLE</label>
              <textarea id="sql" className="textarea" placeholder="CREATE TABLE users (id serial PRIMARY KEY, ...);" value={sql} onChange={(e) => setSql(e.target.value)} />
              <div className="row" style={{ marginTop: 10 }}>
                <button className="btn" onClick={() => sqlInput.current?.click()}>ارفع ملف .sql</button>
                <button className="btn" onClick={() => setSql(DEMO_SCHEMA_SQL.trim())}>عبّي مثال</button>
                <span className="spacer" style={{ flex: 1 }} />
                <button className="btn primary" disabled={!!busy || !sql.trim()} onClick={() => run("جارٍ تحليل المخطط…", () => loadSql("schema.sql", sql))}>
                  ابنِ المدينة
                </button>
                <input ref={sqlInput} type="file" accept=".sql,.txt" hidden onChange={(e) => onSqlFile(e.target.files?.[0])} />
              </div>
              <p className="hint">يدعم PostgreSQL وMySQL وSQLite وSQL Server وملفات pg_dump.</p>
            </>
          )}

          {busy && <p className="hint" style={{ marginTop: 14, color: "var(--accent)" }}>{busy}</p>}
          {error && <p className="error">{error}</p>}
        </div>

        <div className="demo-strip">
          <div className="row">
            <button className="btn" disabled={!!busy} onClick={() => openDemo(mode)}>
              {mode === "code" ? "افتح المشروع التجريبي" : "افتح القاعدة التجريبية"}
            </button>
            <button className="btn" disabled={!!busy} onClick={() => jsonInput.current?.click()}>استيراد مدينة JSON</button>
            <input
              ref={jsonInput}
              type="file"
              accept=".json"
              hidden
              onChange={(e) => e.target.files?.[0] && run("…", () => loadCityJson(e.target.files![0]))}
            />
          </div>
          <span className="hint">المدن بتنحفظ بمتصفحك بس، وما بتنرفع لأي مكان.</span>
        </div>

        <div className="legend-strip">
          <div><b>الارتفاع</b>عدد الأسطر، أو عدد أعمدة الجدول</div>
          <div><b>القاعدة</b>عدد الدوال، أو الفهارس والقيود</div>
          <div><b>الأقواس</b>الـ Imports أو الـ Foreign Keys</div>
          <div><b>اللون</b>أزرق مستقر، وأحمر يعني تعديلات كثيرة</div>
        </div>
      </div>
    </main>
  );
}
