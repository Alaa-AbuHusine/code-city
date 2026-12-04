import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { CityView } from "@/components/city/CityView";

export const Route = createFileRoute("/city")({
  ssr: false,
  component: CityRoute,
});

function CityRoute() {
  const navigate = useNavigate();
  return <CityView onHome={() => navigate({ to: "/" })} />;
}
