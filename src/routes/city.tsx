import { lazy, Suspense, useEffect } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { demoCodeCity } from "@/lib/city";
import { getState, loadSavedCity, openCity, setState, useApp } from "@/lib/store";
import { SidePanel } from "@/components/city/SidePanel";
import { Legend, Notice, TimeBar, Tooltip, TopBar } from "@/components/city/Overlays";

const CityScene = lazy(() => import("@/components/city/CityScene"));

export const Route = createFileRoute("/city")({
  ssr: false,
  component: CityPage,
});

function CityPage() {
  const city = useApp((s) => s.city);

  // Direct visit / reload: restore the last city, otherwise open the demo.
  useEffect(() => {
    if (getState().city) return;
    const saved = loadSavedCity();
    openCity(saved ?? demoCodeCity(), new Map(), saved ? null : "هاي المدينة التجريبية. ارجع للبداية لتحليل مشروعك.");
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setState({ selected: null });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!city) return <div className="city" />;

  return (
    <div className="city">
      <SidePanel city={city} />
      <div className="stage">
        <Suspense fallback={<div style={{ padding: 80, color: "var(--muted)" }}>جارٍ بناء المدينة…</div>}>
          <CityScene key={city.generatedAt + city.name} city={city} />
        </Suspense>
        <TopBar city={city} />
        <Notice />
        <Legend city={city} />
        <TimeBar city={city} />
        <Tooltip city={city} />
      </div>
    </div>
  );
}
