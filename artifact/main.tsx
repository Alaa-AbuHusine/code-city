// Entry for the published phone build: same app, no server.
// Claude answers through the page's `sample` capability, exports through `downloads`,
// and the GitHub source is hidden (the page cannot reach other hosts).

import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "@/styles/app.css";
import { Landing } from "@/components/Landing";
import { CityView } from "@/components/city/CityView";
import { setPlatform } from "@/lib/platform";
import { buildUserPrompt, CLAUDE_SYSTEM } from "@/lib/claude-prompt";

type Use = (name: string) => Promise<any>;
const use: Use | undefined = (window as unknown as { claude?: { use?: Use } }).claude?.use;
const capability = (name: string): Promise<any> => (use ? use(name).catch(() => null) : Promise.resolve(null));
const samplePromise = capability("sample");
const downloadsPromise = capability("downloads");

const SAMPLE_ERRORS: Record<string, string> = {
  not_granted: "لازم توافق على استخدام Claude بهاي الصفحة عشان المساعد يشتغل.",
  rate_limited: "Claude مشغول هلأ، جرّب بعد شوي.",
};

setPlatform({
  github: false,
  streamClaude: async (req, onText, signal) => {
    const sample = await samplePromise;
    if (!sample) throw new Error("مساعد Claude مش متاح بهاي النسخة من الصفحة.");
    try {
      const res = await sample(`${CLAUDE_SYSTEM}\n\n${buildUserPrompt(req)}`, {
        signal,
        cache: false,
        onText: ({ text }: { text: string }) => onText(text),
      });
      if (res?.text) onText(res.text);
    } catch (e) {
      const err = e as { code?: string; message?: string; name?: string };
      if (err?.name === "AbortError") throw e;
      throw new Error(SAMPLE_ERRORS[err?.code ?? ""] ?? err?.message ?? "فشل الاتصال بـ Claude.");
    }
  },
  saveFile: async (filename, text) => {
    const downloads = await downloadsPromise;
    if (!downloads) throw new Error("التنزيل مش متاح هون.");
    await downloads.save({ filename, data: text });
  },
});

function App() {
  const [view, setView] = useState<"landing" | "city">(() => (location.hash === "#city" ? "city" : "landing"));
  useEffect(() => {
    const onHash = () => setView(location.hash === "#city" ? "city" : "landing");
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const go = (v: "landing" | "city") => {
    setView(v);
    try {
      history.replaceState(null, "", v === "city" ? "#city" : location.pathname + location.search);
    } catch {
      // sandboxed frames may refuse history changes; the in-memory view still switches
    }
  };
  return view === "city" ? <CityView onHome={() => go("landing")} /> : <Landing onOpen={() => go("city")} />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
