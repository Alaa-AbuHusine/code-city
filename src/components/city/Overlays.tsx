import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { HOTSPOT_THRESHOLD } from "@/lib/city";
import type { CityModel } from "@/lib/city/types";
import { downloadCityJson, setState, useApp, type ColorMode } from "@/lib/store";
import { RAMP_CSS } from "./colors";

export function TopBar({ city }: { city: CityModel }) {
  const colorMode = useApp((s) => s.colorMode);
  const smellsOnly = useApp((s) => s.smellsOnly);
  const showAllArcs = useApp((s) => s.showAllArcs);
  const [query, setQuery] = useState("");
  const hotCount = useMemo(() => city.buildings.filter((b) => b.risk >= HOTSPOT_THRESHOLD).length, [city]);

  const modes: Array<[ColorMode, string]> = [
    ["heat", "الحرارة"],
    ["risk", "الخطورة"],
    ["district", "الأحياء"],
  ];

  const find = (q: string) => {
    const s = q.trim().toLowerCase();
    if (!s) return;
    const hit =
      city.buildings.find((b) => b.id.toLowerCase() === s) ??
      city.buildings.find((b) => b.name.toLowerCase() === s) ??
      city.buildings.find((b) => b.id.toLowerCase().includes(s));
    if (hit) setState({ selected: hit.id });
  };

  return (
    <div className="topbar">
      <Link to="/" className="btn" style={{ textDecoration: "none", color: "inherit", background: "var(--panel)" }}>→ البداية</Link>
      <div className="chip">
        <span className="name">{city.name}</span>
        <span className="badge">{city.mode === "code" ? "كود" : "قاعدة بيانات"}</span>
      </div>
      <div className="seg" role="group" aria-label="التلوين">
        {modes.map(([m, label]) => (
          <button key={m} className={colorMode === m ? "active" : ""} onClick={() => setState({ colorMode: m })}>{label}</button>
        ))}
      </div>
      <button className={`btn danger ${smellsOnly ? "active" : ""}`} style={{ background: "var(--panel)" }} onClick={() => setState({ smellsOnly: !smellsOnly, selected: null })}>
        فلتر المشاكل · {hotCount}
      </button>
      <button className={`btn ${showAllArcs ? "active" : ""}`} style={{ background: "var(--panel)" }} onClick={() => setState({ showAllArcs: !showAllArcs })}>
        الأقواس
      </button>
      <span className="spacer" />
      <input
        className="input search"
        dir="auto"
        list="building-ids"
        placeholder={city.mode === "code" ? "ابحث عن ملف…" : "ابحث عن جدول…"}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          if (city.buildings.some((b) => b.id === e.target.value)) find(e.target.value);
        }}
        onKeyDown={(e) => e.key === "Enter" && find(query)}
      />
      <datalist id="building-ids">
        {city.buildings.map((b) => <option key={b.id} value={b.id} />)}
      </datalist>
      <button className="btn" style={{ background: "var(--panel)" }} onClick={() => downloadCityJson(city)} title="تصدير المدينة كملف JSON">تصدير</button>
    </div>
  );
}

export function Tooltip({ city }: { city: CityModel }) {
  const hovered = useApp((s) => s.hovered);
  const pointer = useApp((s) => s.pointer);
  const timeIndex = useApp((s) => s.timeIndex);
  const b = hovered ? city.buildings.find((x) => x.id === hovered) : undefined;
  if (!b) return null;
  const isCode = city.mode === "code";
  const height = timeIndex !== null ? city.timeline[timeIndex]?.loc[b.id] ?? 0 : b.heightMetric;
  const left = Math.min(pointer.x + 16, (typeof window !== "undefined" ? window.innerWidth : 1e4) - 240);
  return (
    <div className="tooltip" style={{ left, top: pointer.y + 16 }}>
      <div className="t-name">{b.name}</div>
      <div className="t-row"><span>{isCode ? "الأسطر" : "الأعمدة"}</span><span className="mono">{height}</span></div>
      <div className="t-row"><span>{isCode ? "الدوال" : "فهارس + قيود"}</span><span className="mono">{b.baseMetric}</span></div>
      <div className="t-row"><span>{isCode ? "يستورد" : "يشير إلى"}</span><span className="mono">{b.fanOut}</span></div>
      <div className="t-row"><span>{isCode ? "مستورد من" : "يُشار إليه"}</span><span className="mono">{b.fanIn}</span></div>
      {city.hasHistory && <div className="t-row"><span>التعديلات</span><span className="mono">{b.churn}</span></div>}
      <div className="t-row"><span>الخطورة</span><span className="mono">{Math.round(b.risk * 100)}</span></div>
    </div>
  );
}

export function Legend({ city }: { city: CityModel }) {
  const colorMode = useApp((s) => s.colorMode);
  const isCode = city.mode === "code";
  const label =
    colorMode === "risk"
      ? ["آمن", "خطر"]
      : colorMode === "heat" && city.hasHistory
        ? ["مستقر", "نقطة ساخنة"]
        : null;
  return (
    <div className="legend">
      <div>
        الارتفاع = {isCode ? "الأسطر" : "الأعمدة"} · القاعدة = {isCode ? "الدوال" : "الفهارس والقيود"}
      </div>
      {label ? (
        <>
          <div className="ramp" style={{ background: RAMP_CSS }} />
          <div className="ramp-labels"><span>{label[0]}</span><span>{label[1]}</span></div>
        </>
      ) : (
        <div className="hint" style={{ marginTop: 4 }}>
          {colorMode === "heat" ? "ما في تاريخ Git لهاد المصدر، فاللون محايد حسب الحي." : "كل حي بلون."}
        </div>
      )}
      <div style={{ marginTop: 6 }}>
        <span style={{ color: "#ffb347" }}>━</span> {isCode ? "بيستورد" : "يشير إلى"} · <span style={{ color: "#5cc8ff" }}>━</span> {isCode ? "مستورد من" : "يُشار إليه"}
      </div>
    </div>
  );
}

export function TimeBar({ city }: { city: CityModel }) {
  const timeIndex = useApp((s) => s.timeIndex);
  const n = city.timeline.length;
  if (n === 0) return null;
  const idx = timeIndex ?? n - 1;
  const entry = city.timeline[idx];
  const date = entry.date ? new Date(entry.date).toLocaleDateString("ar", { year: "numeric", month: "short", day: "numeric" }) : "";
  return (
    <div className="timebar">
      <strong>آلة الزمن</strong>
      <input
        type="range"
        min={0}
        max={n - 1}
        value={idx}
        aria-label="آلة الزمن"
        onChange={(e) => {
          const v = Number(e.target.value);
          setState({ timeIndex: v === n - 1 ? null : v, selected: null });
        }}
      />
      <span className="mono">{idx + 1}/{n}</span>
      <span className="commit" title={entry.message}>
        {date} · <span className="mono">{entry.sha.slice(0, 7)}</span> · {entry.message}
      </span>
      {timeIndex !== null && <button className="btn small" onClick={() => setState({ timeIndex: null })}>الآن</button>}
    </div>
  );
}

export function Notice() {
  const notice = useApp((s) => s.notice);
  if (!notice) return null;
  return (
    <div className="notice" role="status">
      <span style={{ flex: 1 }}>{notice}</span>
      <button className="btn small" onClick={() => setState({ notice: null })}>تمام</button>
    </div>
  );
}
