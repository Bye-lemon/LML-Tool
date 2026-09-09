import { VisualHubLayout } from "@/components/visual/VisualHubLayout";
import { ROUTES } from "@/lib/routes";

const TABS = [
  { to: ROUTES.geomResize, label: "缩放" },
  { to: ROUTES.geomReshape, label: "画布重排" },
  { to: ROUTES.geomAffine, label: "仿射" },
  { to: ROUTES.geomPerspective, label: "透视" },
] as const;

export default function GeomLabLayout() {
  return <VisualHubLayout title="几何变换" tabs={TABS} navLabel="几何变换子工具" />;
}
