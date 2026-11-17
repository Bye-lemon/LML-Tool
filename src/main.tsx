import { HotkeysProvider } from "@tanstack/react-hotkeys";
import { APP_HOTKEYS } from "@/lib/shortcuts";
import { SETTINGS_SECTIONS } from "@/pages/settings/settingsConstants";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createHashRouter, createRoutesFromElements, Navigate, Route, RouterProvider } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import AppLayout from "@/AppLayout";
import { ThemeProvider } from "@/components/theme-provider";
import { routeErrorElement } from "@/components/layout/RouteErrorPage";
import { queryClient } from "@/lib/query-client";
import { ROUTES } from "@/lib/routes";
import { lazy } from "react";
import "./index.css";
import { applyMotionTokens } from "@/lib/motion-tokens";

applyMotionTokens();

document.dispatchEvent(new CustomEvent("lml-startup-stage", { detail: "应用模块就绪，初始化主题与导航" }));

const DatasetLabPage = lazy(() => import("@/pages/nlp/DatasetLabPage"));
const MiniMaxChatPage = lazy(() => import("@/pages/minimax/MiniMaxChatPage"));
const MiniMaxTranscribePage = lazy(() =>
  import("@/pages/minimax/MiniMaxPages").then((module) => ({ default: module.MiniMaxTranscribePage })),
);
const MiniMaxSynthesizePage = lazy(() =>
  import("@/pages/minimax/MiniMaxPages").then((module) => ({ default: module.MiniMaxSynthesizePage })),
);
const MiniMaxSubscriptionPage = lazy(() =>
  import("@/pages/minimax/MiniMaxPages").then((module) => ({ default: module.MiniMaxSubscriptionPage })),
);
const AgentTracePage = lazy(() => import("@/pages/agent-trace/AgentTracePage"));
const SkillManagementPage = lazy(() => import("@/pages/agent/skills/SkillManagementPage"));
const HarnessConfigPage = lazy(() => import("@/pages/agent/harnesses/HarnessConfigPage"));
const NlpPage = lazy(() => import("@/pages/NlpPage"));
const NlpLayout = lazy(() => import("@/pages/nlp/NlpLayout"));
const UnicodePage = lazy(() => import("@/pages/nlp/UnicodePage"));
const TextDiffPage = lazy(() => import("@/pages/nlp/TextDiffPage"));
const EmbeddingLabPage = lazy(() => import("@/pages/nlp/EmbeddingLabPage"));
const RegexPage = lazy(() => import("@/pages/nlp/RegexPage"));
const HomePage = lazy(() => import("@/pages/HomePage"));
const Ec2Page = lazy(() => import("@/pages/Ec2Page"));
const NetLayout = lazy(() => import("@/pages/net/NetLayout"));
const ProxyPage = lazy(() => import("@/pages/net/ProxyPage"));
const NetworkPage = lazy(() => import("@/pages/net/NetworkPage"));
const EnvPage = lazy(() => import("@/pages/EnvPage"));
const ToolchainsLayout = lazy(() => import("@/pages/toolchains/ToolchainsLayout"));
const ToolManagementPage = lazy(() => import("@/pages/toolchains/ToolManagementPage"));
const DllDependenciesPage = lazy(() => import("@/pages/toolchains/DllDependenciesPage"));
const StoreAppsPage = lazy(() => import("@/pages/StoreAppsPage"));
const MaterialsPage = lazy(() => import("@/pages/MaterialsPage"));
const ModelResourcesPage = lazy(() => import("@/pages/ModelResourcesPage"));
const PodmanImagesPage = lazy(() => import("@/pages/toolchains/PodmanImagesPage"));
const AssetCenterPage = lazy(() => import("@/pages/AssetCenterPage"));
const LlmBenchmarkPage = lazy(() => import("@/pages/LlmBenchmarkPage"));
const DecisionLabPage = lazy(() => import("@/pages/DecisionLabPage"));
const VoiceInputPage = lazy(() => import("@/pages/VoiceInputPage"));
const VoiceOverlayPage = lazy(() => import("@/pages/VoiceOverlayPage"));
const DiagnosticsPage = lazy(() => import("@/pages/toolchains/DiagnosticsPage"));
const SourceDownloadsPage = lazy(() => import("@/pages/toolchains/SourceDownloadsPage"));
const PortsPage = lazy(() => import("@/pages/PortsPage"));
const SshConfigPage = lazy(() => import("@/pages/SshConfigPage"));
const NavPage = lazy(() => import("@/pages/NavPage"));
const PdfViewerPage = lazy(() => import("@/pages/PdfViewerPage"));
const ParquetViewerPage = lazy(() => import("@/pages/ParquetViewerPage"));
const FileBase64Page = lazy(() => import("@/pages/FileBase64Page"));
const CodeStatsPage = lazy(() => import("@/pages/CodeStatsPage"));
const FontLabPage = lazy(() => import("@/pages/FontLabPage"));
const ImageGenPage = lazy(() => import("@/pages/ImageGenPage"));
const LookScannedPage = lazy(() => import("@/pages/LookScannedPage"));
const HsvThresholdPage = lazy(() => import("@/pages/HsvThresholdPage"));
const AnalyticsLabPage = lazy(() => import("@/pages/AnalyticsLabPage"));
const CvBenchPage = lazy(() => import("@/pages/CvBenchPage"));
const ThresholdContourPage = lazy(() => import("@/pages/ThresholdContourPage"));
const EdgeCannyPage = lazy(() => import("@/pages/EdgeCannyPage"));
const PerspectiveWarpPage = lazy(() => import("@/pages/PerspectiveWarpPage"));
const ColorLabPage = lazy(() => import("@/pages/ColorLabPage"));
const TemplateMatchPage = lazy(() => import("@/pages/TemplateMatchPage"));
const ImageDiffPage = lazy(() => import("@/pages/ImageDiffPage"));
const MorphologyPage = lazy(() => import("@/pages/MorphologyPage"));
const AffineWarpPage = lazy(() => import("@/pages/AffineWarpPage"));
const FilterLabPage = lazy(() => import("@/pages/FilterLabPage"));
const ImageResizePage = lazy(() => import("@/pages/ImageResizePage"));
const ImageReshapePage = lazy(() => import("@/pages/ImageReshapePage"));
const BlobLabPage = lazy(() => import("@/pages/BlobLabPage"));
const MeasureAnnotatePage = lazy(() => import("@/pages/MeasureAnnotatePage"));
const HoughDetectPage = lazy(() => import("@/pages/HoughDetectPage"));
const WebcamCapturePage = lazy(() => import("@/pages/WebcamCapturePage"));
const SettingsPage = lazy(() => import("@/pages/settings/SettingsPage"));

const GeomLabLayout = lazy(() => import("@/pages/visual/GeomLabLayout"));
const ColorLabHubLayout = lazy(() => import("@/pages/visual/ColorLabHubLayout"));
const SegmentLabLayout = lazy(() => import("@/pages/visual/SegmentLabLayout"));
const DetectLabLayout = lazy(() => import("@/pages/visual/DetectLabLayout"));

const ToolConfigLayout = lazy(() => import("@/components/layout/ToolConfigLayout"));
const ToolConfigPage = lazy(() => import("@/pages/ToolConfigPage"));
const router = createHashRouter(
  createRoutesFromElements(
    <>
      <Route path="voice-overlay" element={<VoiceOverlayPage />} errorElement={routeErrorElement()} />
      <Route path="/" element={<AppLayout />} errorElement={routeErrorElement()}>
        <Route index element={<Navigate to="/home" replace />} />
        <Route path="minimax" element={<Navigate to="/minimax/transcribe" replace />} />
        <Route path="minimax/chat" element={<MiniMaxChatPage />} errorElement={routeErrorElement()} />
        <Route path="minimax/transcribe" element={<MiniMaxTranscribePage />} errorElement={routeErrorElement()} />
        <Route path="minimax/synthesize" element={<MiniMaxSynthesizePage />} errorElement={routeErrorElement()} />
        <Route path="minimax/subscription" element={<MiniMaxSubscriptionPage />} errorElement={routeErrorElement()} />
        <Route path="agent-trace" element={<AgentTracePage />} errorElement={routeErrorElement()} />
        <Route path="agent-trace/codex" element={<AgentTracePage />} errorElement={routeErrorElement()} />
        <Route path="agent/skills" element={<SkillManagementPage />} errorElement={routeErrorElement()} />
        <Route path="agent/harnesses" element={<HarnessConfigPage />} errorElement={routeErrorElement()} />
        <Route path="nlp" element={<NlpLayout />} errorElement={routeErrorElement()}>
          <Route index element={<NlpPage />} />
          <Route path="datasets" element={<DatasetLabPage />} />
          <Route path="unicode" element={<UnicodePage />} />
          <Route path="diff" element={<TextDiffPage />} />
          <Route path="embedding" element={<EmbeddingLabPage />} />
          <Route path="regex" element={<RegexPage />} />
        </Route>
        <Route path="home" element={<HomePage />} errorElement={routeErrorElement()} />
        <Route path={ROUTES.ec2} element={<ToolConfigLayout tool="ec2" />} errorElement={routeErrorElement()}>
          <Route index element={<Ec2Page embedded />} />
          <Route path="manage" element={<ToolConfigPage featureId="ec2" embedded />} />
        </Route>
        <Route path="net" element={<NetLayout />} errorElement={routeErrorElement()}>
          <Route index element={<Navigate to="proxy" replace />} />
          <Route path={ROUTES.netProxy} element={<ToolConfigLayout tool="proxy" />} errorElement={routeErrorElement()}>
            <Route index element={<ProxyPage embedded />} />
            <Route path="manage" element={<ToolConfigPage featureId="proxy" embedded />} />
          </Route>
          <Route path={ROUTES.netInterface} element={<NetworkPage />} errorElement={routeErrorElement()}>
            <Route path="manage" element={null} />
          </Route>
        </Route>
        <Route path={ROUTES.env} element={<EnvPage />} errorElement={routeErrorElement()}>
          <Route path="projects" element={null} />
          <Route path="profiles" element={null} />
        </Route>
        <Route path="toolchains" element={<ToolchainsLayout />} errorElement={routeErrorElement()}>
          <Route index element={<Navigate to="dev" replace />} />
          <Route path="dev" element={<DiagnosticsPage />} errorElement={routeErrorElement()} />
          <Route path="install" element={<ToolManagementPage />} errorElement={routeErrorElement()} />
          <Route path="dll-dependencies" element={<DllDependenciesPage />} errorElement={routeErrorElement()} />
        </Route>
        <Route path="mirrors" element={<SourceDownloadsPage />} errorElement={routeErrorElement()} />
        <Route
          path="toolchains/podman"
          element={<Navigate to="/assets/images" replace />}
          errorElement={routeErrorElement()}
        />
        <Route path="assets" element={<AssetCenterPage />} errorElement={routeErrorElement()} />
        <Route path="assets/models" element={<ModelResourcesPage />} errorElement={routeErrorElement()} />
        <Route path="assets/images" element={<PodmanImagesPage />} errorElement={routeErrorElement()} />
        <Route path="assets/store" element={<StoreAppsPage />} errorElement={routeErrorElement()} />
        <Route path="assets/materials" element={<MaterialsPage />} errorElement={routeErrorElement()} />
        <Route
          path="tools/model-resources"
          element={<Navigate to="/assets" replace />}
          errorElement={routeErrorElement()}
        />
        <Route path="tools/llm-benchmark" element={<LlmBenchmarkPage />} errorElement={routeErrorElement()} />
        <Route path="tools/decision-lab" element={<DecisionLabPage />} errorElement={routeErrorElement()} />
        <Route path="minimax/smart-input" element={<VoiceInputPage />} errorElement={routeErrorElement()} />
        <Route path="tools/voice-input" element={<Navigate to="/minimax/smart-input" replace />} />
        <Route path={ROUTES.ports} element={<PortsPage />} errorElement={routeErrorElement()} />
        <Route path={ROUTES.ssh} element={<SshConfigPage />} errorElement={routeErrorElement()} />
        <Route path={ROUTES.nav} element={<NavPage />} errorElement={routeErrorElement()}>
          <Route path="manage" element={null} />
          <Route path="sync" element={null} />
        </Route>
        <Route path={ROUTES.pdfViewer} element={<PdfViewerPage />} errorElement={routeErrorElement()} />
        <Route path={ROUTES.parquetViewer} element={<ParquetViewerPage />} errorElement={routeErrorElement()} />
        <Route path={ROUTES.fileBase64} element={<FileBase64Page />} errorElement={routeErrorElement()} />
        <Route path={ROUTES.codeStats} element={<CodeStatsPage />} errorElement={routeErrorElement()} />
        <Route path="font-lab" element={<FontLabPage />} errorElement={routeErrorElement()} />
        <Route path={ROUTES.imageGen} element={<ImageGenPage />} errorElement={routeErrorElement()} />
        <Route path="look-scanned" element={<LookScannedPage />} errorElement={routeErrorElement()} />

        <Route path="color-lab" element={<ColorLabHubLayout />} errorElement={routeErrorElement()}>
          <Route index element={<Navigate to="hsv" replace />} />
          <Route path="hsv" element={<HsvThresholdPage />} errorElement={routeErrorElement()} />
          <Route path="adjust" element={<ColorLabPage />} errorElement={routeErrorElement()} />
        </Route>
        <Route path="analytics" element={<AnalyticsLabPage />} errorElement={routeErrorElement()} />
        <Route path="segment" element={<SegmentLabLayout />} errorElement={routeErrorElement()}>
          <Route index element={<Navigate to="threshold" replace />} />
          <Route path="threshold" element={<ThresholdContourPage />} errorElement={routeErrorElement()} />
          <Route path="canny" element={<EdgeCannyPage />} errorElement={routeErrorElement()} />
          <Route path="hough" element={<HoughDetectPage />} errorElement={routeErrorElement()} />
        </Route>
        <Route path="geom" element={<GeomLabLayout />} errorElement={routeErrorElement()}>
          <Route index element={<Navigate to="resize" replace />} />
          <Route path="resize" element={<ImageResizePage />} errorElement={routeErrorElement()} />
          <Route path="reshape" element={<ImageReshapePage />} errorElement={routeErrorElement()} />
          <Route path="affine" element={<AffineWarpPage />} errorElement={routeErrorElement()} />
          <Route path="perspective" element={<PerspectiveWarpPage />} errorElement={routeErrorElement()} />
        </Route>
        <Route path="detect" element={<DetectLabLayout />} errorElement={routeErrorElement()}>
          <Route index element={<Navigate to="blob" replace />} />
          <Route path="blob" element={<BlobLabPage />} errorElement={routeErrorElement()} />
          <Route path="measure" element={<MeasureAnnotatePage />} errorElement={routeErrorElement()} />
        </Route>

        <Route path="template-match" element={<TemplateMatchPage />} errorElement={routeErrorElement()} />
        <Route path="image-diff" element={<ImageDiffPage />} errorElement={routeErrorElement()} />
        <Route path="morphology" element={<MorphologyPage />} errorElement={routeErrorElement()} />
        <Route path="filter-lab" element={<FilterLabPage />} errorElement={routeErrorElement()} />
        <Route path="webcam-capture" element={<WebcamCapturePage />} errorElement={routeErrorElement()} />
        <Route path="cv-bench" element={<CvBenchPage />} errorElement={routeErrorElement()} />

        <Route path="settings" errorElement={routeErrorElement()}>
          <Route index element={<Navigate to="general" replace />} />
          {SETTINGS_SECTIONS.map((section) => (
            <Route
              key={section.id}
              path={section.id}
              element={<SettingsPage activeSection={section.id} />}
              errorElement={routeErrorElement()}
            />
          ))}
        </Route>
        <Route path="*" element={<Navigate to="/home" replace />} />
      </Route>
    </>,
  ),
);

createRoot(document.querySelector("#app")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <HotkeysProvider appHotkeys={APP_HOTKEYS}>
          <RouterProvider router={router} />
        </HotkeysProvider>
      </ThemeProvider>
    </QueryClientProvider>
  </StrictMode>,
);
