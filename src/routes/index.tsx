import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Landing } from "@/components/Landing";

export const Route = createFileRoute("/")({ component: LandingRoute });

function LandingRoute() {
  const navigate = useNavigate();
  return <Landing onOpen={() => navigate({ to: "/city" })} />;
}
