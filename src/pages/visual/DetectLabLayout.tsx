import { VisualHubLayout } from "@/components/visual/VisualHubLayout";
import { ROUTES } from "@/lib/routes";

const TABS = [
  { to: ROUTES.detectBlob, label: "连通域 Blob" },
  { to: ROUTES.detectMeasure, label: "测量标注" },
] as const;

export default function DetectLabLayout() {
  return (
    <VisualHubLayout
      title="检测测量"
      description="连通域过滤与像素比例测量标注。"
      tabs={TABS}
      navLabel="检测测量子工具"
    />
  );
}
