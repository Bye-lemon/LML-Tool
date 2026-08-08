import { VisualHubLayout } from "@/components/visual/VisualHubLayout";
import { ROUTES } from "@/lib/routes";

const TABS = [
  { to: ROUTES.segmentThreshold, label: "阈值轮廓" },
  { to: ROUTES.segmentCanny, label: "Canny" },
  { to: ROUTES.segmentHough, label: "Hough" },
] as const;

export default function SegmentLabLayout() {
  return (
    <VisualHubLayout
      title="分割与边缘"
      description="阈值轮廓、Canny 边缘与 Hough 直线/圆检测。"
      tabs={TABS}
      navLabel="分割与边缘子工具"
    />
  );
}
