import { useMemo } from "react";
import { HOTSPOT_THRESHOLD } from "@/lib/city";
import type { Building, CityModel, FileMetrics, TableMetrics } from "@/lib/city/types";
import { isForeignKeyIndexed } from "@/lib/city/parse-sql";
import { setState, useApp } from "@/lib/store";
import { ClaudePanel } from "./ClaudePanel";
import { FLAG_LABELS, rampColor, riskLabel } from "./colors";

const LANG_NAMES: Record<string, string> = { js: "JavaScript", ts: "TypeScript", python: "Python", java: "Java", csharp: "C#" };

export function SidePanel({ city }: { city: CityModel }) {
  const selected = useApp((s) => s.selected);
  const b = selected ? city.buildings.find((x) => x.id === selected) : undefined;
  return (
    <aside className="panel">
      {b ? <BuildingDetails city={city} b={b} /> : <Overview city={city} />}
      <ClaudePanel city={city} />
    </aside>
  );
}

function Overview({ city }: { city: CityModel }) {
  const hot = useMemo(() => [...city.buildings].sort((a, b) => b.risk - a.risk).filter((b) => b.risk >= HOTSPOT_THRESHOLD), [city]);
  const totalHeight = city.buildings.reduce((a, b) => a + b.heightMetric, 0);
  const isCode = city.mode === "code";
  return (
    <>
      <div>
        <h4>{isCode ? "مدينة كود" : "مدينة قاعدة بيانات"}</h4>
        <h2>{city.name}</h2>
      </div>
      <div className="metrics">
        <Metric k={isCode ? "ملف" : "جدول"} v={city.buildings.length} />
        <Metric k={isCode ? "حي (مجلد)" : "Schema"} v={city.districts.length} />
        <Metric k={isCode ? "Import" : "Foreign Key"} v={city.edges.length} />
        <Metric k={isCode ? "سطر" : "عمود"} v={totalHeight} />
        <Metric k="مبنى خطر" v={hot.length} />
        <Metric k="Commits" v={city.timeline.length || "—"} />
      </div>
      <div>
        <h4>أخطر المباني</h4>
        {hot.length === 0 ? (
          <p className="hint">ما في مباني فوق حد الخطورة. مدينة هادية!</p>
        ) : (
          <BuildingList items={hot.slice(0, 12)} right={(x) => `${Math.round(x.risk * 100)}`} />
        )}
      </div>
      <p className="hint">اضغط على أي مبنى لوضع الفحص. اسحب للتدوير، وعجلة الفأرة للتقريب، وزر الفأرة الأيمن للتحريك.</p>
    </>
  );
}

function BuildingDetails({ city, b }: { city: CityModel; b: Building }) {
  const outgoing = city.edges.filter((e) => e.from === b.id).map((e) => e.to);
  const incoming = city.edges.filter((e) => e.to === b.id).map((e) => e.from);
  const detail = city.details[b.id];
  const rl = riskLabel(b.risk);
  const isFile = b.kind === "file";
  const fm = isFile ? (detail as FileMetrics | undefined) : undefined;
  const tm = !isFile ? (detail as TableMetrics | undefined) : undefined;

  return (
    <>
      <div>
        <div className="row" style={{ justifyContent: "space-between", marginBottom: 6 }}>
          <button className="btn small" onClick={() => setState({ selected: null })}>→ رجوع للمدينة</button>
          <span className={`badge ${rl.cls}`}>{rl.text} · {Math.round(b.risk * 100)}</span>
        </div>
        <h2 className="mono" style={{ direction: "ltr", textAlign: "right" }}>{b.name}</h2>
        <div className="path">{b.id}</div>
        <div className="riskbar"><div style={{ width: `${b.risk * 100}%`, background: `#${rampColor(b.risk).getHexString()}` }} /></div>
      </div>

      <div className="metrics">
        {isFile ? (
          <>
            <Metric k="سطر" v={b.heightMetric} />
            <Metric k="دالة" v={fm?.functions ?? b.baseMetric} />
            <Metric k="كلاس" v={fm?.classes ?? 0} />
          </>
        ) : (
          <>
            <Metric k="عمود" v={b.heightMetric} />
            <Metric k="فهرس" v={tm?.indexes ?? 0} />
            <Metric k="قيد" v={tm?.constraints ?? 0} />
          </>
        )}
        <Metric k={isFile ? "يستورد" : "يشير إلى"} v={b.fanOut} />
        <Metric k={isFile ? "مستورد من" : "يُشار إليه"} v={b.fanIn} />
        <Metric k="تعديلات" v={city.hasHistory ? b.churn : "—"} />
      </div>

      {(b.flags.length > 0 || fm?.lang) && (
        <div className="flags">
          {fm && <span className="badge">{LANG_NAMES[fm.lang]}{fm.approximate ? " · تقريبي" : ""}</span>}
          {b.flags.map((f) => (
            <span key={f} className="badge hot">{FLAG_LABELS[f] ?? f}</span>
          ))}
        </div>
      )}

      {tm && <TableColumns t={tm} />}

      {outgoing.length > 0 && (
        <div>
          <h4>{isFile ? "بيستورد" : "Foreign Keys إلى"} <span style={{ color: "#ffb347" }}>●</span></h4>
          <IdList ids={outgoing} />
        </div>
      )}
      {incoming.length > 0 && (
        <div>
          <h4>{isFile ? "بيستورده" : "جداول بتشير إله"} <span style={{ color: "#5cc8ff" }}>●</span></h4>
          <IdList ids={incoming} />
        </div>
      )}
      {fm && fm.imports.length > outgoing.length && (
        <div>
          <h4>مكتبات خارجية</h4>
          <div className="flags">
            {fm.imports.filter((i) => !i.startsWith(".") && !i.startsWith("@/")).slice(0, 24).map((i) => (
              <span key={i} className="badge mono">{i}</span>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

function TableColumns({ t }: { t: TableMetrics }) {
  const fkCols = new Set(t.foreignKeys.flatMap((fk) => fk.columns.map((c) => c.toLowerCase())));
  const unindexed = t.foreignKeys.filter((fk) => !isForeignKeyIndexed(t, fk));
  return (
    <div>
      <h4>الأعمدة</h4>
      <table className="cols">
        <tbody>
          {t.columns.map((c) => (
            <tr key={c.name}>
              <td>{c.name}</td>
              <td className="t">{c.type}</td>
              <td>
                {c.primaryKey && <span className="badge ok">PK</span>} {fkCols.has(c.name.toLowerCase()) && <span className="badge warm">FK</span>}{" "}
                {!c.nullable && !c.primaryKey && <span className="badge">NN</span>} {c.unique && <span className="badge">UQ</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {unindexed.length > 0 && (
        <p className="hint" style={{ marginTop: 8 }}>
          بدون فهرس: <span className="mono">{unindexed.map((fk) => fk.columns.join(", ")).join(" · ")}</span>
        </p>
      )}
    </div>
  );
}

function IdList({ ids }: { ids: string[] }) {
  return (
    <div className="list">
      {ids.map((id) => (
        <button key={id} onClick={() => setState({ selected: id })}>
          <span>{id}</span>
        </button>
      ))}
    </div>
  );
}

function BuildingList({ items, right }: { items: Building[]; right: (b: Building) => string }) {
  return (
    <div className="list">
      {items.map((x) => (
        <button key={x.id} onClick={() => setState({ selected: x.id })}>
          <span>{x.id}</span>
          <span style={{ color: `#${rampColor(x.risk).getHexString()}` }}>{right(x)}</span>
        </button>
      ))}
    </div>
  );
}

function Metric({ k, v }: { k: string; v: number | string }) {
  return (
    <div className="metric">
      <div className="v">{typeof v === "number" ? v.toLocaleString("en") : v}</div>
      <div className="k">{k}</div>
    </div>
  );
}
