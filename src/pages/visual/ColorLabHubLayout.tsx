import { VisualHubLayout } from "@/components/visual/VisualHubLayout";
import { ROUTES } from "@/lib/routes";

const TABS = [
  { to: ROUTES.colorHsv, label: "HSV 阈值" },
  { to: ROUTES.colorAdjust, label: "色彩与光照" },
] as const;

export default function ColorLabHubLayout() {
  return <VisualHubLayout title="色彩实验室" tabs={TABS} navLabel="色彩实验室子工具" />;
}
