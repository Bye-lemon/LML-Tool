// Deterministic synthetic image, isolated from production navigation.
import { createRoot } from "react-dom/client";
import { HistogramCharts, ProfileLineChart } from "@/components/visual/HistogramCharts";
import { ProjectionCharts, RoiHistChart, HueHistChart } from "@/components/visual/AnalyticsPanels";
import { computeImageHistograms } from "@/lib/image-hist";
import { computeAxisProjections, computeHueHistogram } from "@/lib/image-analytics";
import "@/index.css";
import { applyMotionTokens } from "@/lib/motion-tokens";

applyMotionTokens();
const image = new ImageData(64, 64);
for (let i = 0; i < 4096; i++) {
  image.data.set([i % 256, (i * 7) % 256, (i * 13) % 256, 255], i * 4);
}
const histograms = computeImageHistograms(image);
createRoot(document.getElementById("root")!).render(
  <main className="bg-background text-foreground space-y-6 p-5">
    <h1>视觉分析生产图表</h1>
    <HistogramCharts hists={histograms} />
    <ProfileLineChart samples={[0, 50, 120, 255, 180, 50, 0]} />
    <ProjectionCharts projections={computeAxisProjections(image)} />
    <RoiHistChart bins={histograms.gray.bins} />
    <HueHistChart hue={computeHueHistogram(image)} />
  </main>,
);
