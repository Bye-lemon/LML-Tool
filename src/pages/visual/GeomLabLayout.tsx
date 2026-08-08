import { VisualHubLayout } from "@/components/visual/VisualHubLayout";
import { ROUTES } from "@/lib/routes";

const TABS = [
  { to: ROUTES.geomResize, label: "Resize" },
  { to: ROUTES.geomReshape, label: "Reshape" },
  { to: ROUTES.geomAffine, label: "仿射" },
  { to: ROUTES.geomPerspective, label: "透视" },
] as const;

export default function GeomLabLayout() {
  return (
    <VisualHubLayout
      title="几何变换"
      description="缩放、画布重排、仿射与透视矫正 — 同类几何工具集中调参"
      tabs={TABS}
      navLabel="几何变换子工具"
    />
  );
}
