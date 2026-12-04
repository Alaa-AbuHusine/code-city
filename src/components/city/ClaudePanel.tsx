import { useEffect, useRef, useState } from "react";
import { HOTSPOT_THRESHOLD } from "@/lib/city";
import type { CityModel } from "@/lib/city/types";
import { buildClaudeRequest, type ClaudeTask } from "@/lib/claude-client";
import { platform } from "@/lib/platform";
import { useApp } from "@/lib/store";
import { Markdown } from "./Markdown";

export function ClaudePanel({ city }: { city: CityModel }) {
  const selected = useApp((s) => s.selected);
  const sources = useApp((s) => s.sources);
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const abort = useRef<AbortController | null>(null);

  // A new selection starts a fresh conversation.
  useEffect(() => {
    abort.current?.abort();
    setAnswer("");
    setError(null);
    setBusy(false);
  }, [selected, city]);

  const ask = async (task: ClaudeTask, q?: string) => {
    abort.current?.abort();
    const ctrl = new AbortController();
    abort.current = ctrl;
    setAnswer("");
    setError(null);
    setBusy(true);
    try {
      const req = buildClaudeRequest(city, sources, task, task === "ask" && !selected ? null : selected, q);
      await platform().streamClaude(req, (full) => setAnswer(full), ctrl.signal);
    } catch (e) {
      if ((e as Error).name !== "AbortError") setError((e as Error).message);
    } finally {
      if (abort.current === ctrl) setBusy(false);
    }
  };

  const b = selected ? city.buildings.find((x) => x.id === selected) : null;
  const noun = city.mode === "code" ? "الملف" : "الجدول";

  return (
    <section className="claude">
      <div className="claude-head">
        <span className="dot" /> مساعد Claude
      </div>

      {b && (
        <div className="claude-actions">
          <button className="btn small" disabled={busy} onClick={() => ask("explain")}>اشرح هذا {noun}</button>
          <button className={`btn small ${b.risk >= HOTSPOT_THRESHOLD ? "danger active" : ""}`} disabled={busy} onClick={() => ask("refactor")}>
            اقترح إعادة هيكلة
          </button>
        </div>
      )}

      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          if (question.trim() && !busy) ask("ask", question.trim());
        }}
      >
        <input
          className="input grow"
          placeholder={b ? `اسأل عن ${b.name}…` : "اسأل عن المدينة كاملة…"}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
        />
        <button className="btn primary" disabled={busy || !question.trim()}>اسأل</button>
      </form>
      {!b && <p className="hint">بيوصل لـ Claude ملخص المقاييس بس، مش الكود كامل.</p>}
      {b && city.mode === "code" && !sources.has(b.id) && (
        <p className="hint">محتوى الملف مش متوفر (مدينة تجريبية أو مستوردة)، فالشرح رح يعتمد على المقاييس والاعتماديات.</p>
      )}

      {(answer || busy) && (
        <div className="answer" style={{ marginTop: 12 }} aria-live="polite">
          <Markdown text={answer} />
          {busy && <span className="cursor" />}
        </div>
      )}
      {error && <p className="error">{error}</p>}
    </section>
  );
}
