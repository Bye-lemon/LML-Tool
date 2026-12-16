import { useLocation, useMatch } from "react-router-dom";
import { PageShell } from "@/components/layout/PageShell";
import ScenarioEditor from "@/components/scenarios/ScenarioEditor";
import ScenarioHomePage from "@/components/scenarios/ScenarioHomePage";

export default function ScenariosPage() {
  const location = useLocation();
  const editMatch = useMatch("/scenarios/:id/edit");
  if (location.pathname === "/scenarios/new") {
    return (
      <PageShell>
        <ScenarioEditor variant="page" />
      </PageShell>
    );
  }
  if (editMatch?.params.id) {
    return (
      <PageShell>
        <ScenarioEditor key={editMatch.params.id} variant="page" sceneId={editMatch.params.id} />
      </PageShell>
    );
  }
  return <ScenarioHomePage />;
}
