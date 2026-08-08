import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { HashRouter, Navigate, Route, Routes, useNavigate } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import AppLayout from "@/AppLayout";
import { ThemeProvider } from "@/components/theme-provider";
import { routeErrorElement } from "@/components/layout/RouteErrorPage";
import { queryClient } from "@/lib/query-client";
import { readHashPath } from "@/lib/routes";
import { lazy } from "react";
import "./index.css";

const HomePage = lazy(() => import("@/pages/HomePage"));
const Ec2Page = lazy(() => import("@/pages/Ec2Page"));
const NetLayout = lazy(() => import("@/pages/net/NetLayout"));
const ProxyPage = lazy(() => import("@/pages/net/ProxyPage"));
const NetworkPage = lazy(() => import("@/pages/net/NetworkPage"));
const EnvPage = lazy(() => import("@/pages/EnvPage"));
const ToolchainsLayout = lazy(() => import("@/pages/toolchains/ToolchainsLayout"));
const NodePage = lazy(() => import("@/pages/toolchains/NodePage"));
const PythonPage = lazy(() => import("@/pages/toolchains/PythonPage"));
const BunPage = lazy(() => import("@/pages/toolchains/BunPage"));
const GitPage = lazy(() => import("@/pages/toolchains/GitPage"));
const InstallPage = lazy(() => import("@/pages/toolchains/InstallPage"));
const DevEnvPage = lazy(() => import("@/pages/toolchains/DevEnvPage"));
const MirrorsPage = lazy(() => import("@/pages/MirrorsPage"));
const PortsPage = lazy(() => import("@/pages/PortsPage"));
const NavPage = lazy(() => import("@/pages/NavPage"));
const PdfViewerPage = lazy(() => import("@/pages/PdfViewerPage"));
const FileBase64Page = lazy(() => import("@/pages/FileBase64Page"));
const ImageGenPage = lazy(() => import("@/pages/ImageGenPage"));
const LookScannedPage = lazy(() => import("@/pages/LookScannedPage"));
const HsvThresholdPage = lazy(() => import("@/pages/HsvThresholdPage"));
const ImageHistPage = lazy(() => import("@/pages/ImageHistPage"));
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
const BlobLabPage = lazy(() => import("@/pages/BlobLabPage"));
const MeasureAnnotatePage = lazy(() => import("@/pages/MeasureAnnotatePage"));
const HoughDetectPage = lazy(() => import("@/pages/HoughDetectPage"));
const WebcamCapturePage = lazy(() => import("@/pages/WebcamCapturePage"));
const SettingsPage = lazy(() => import("@/pages/settings/SettingsPage"));

function HashDeepLinkBootstrap() {
  const navigate = useNavigate();
  useEffect(() => {
    const path = readHashPath();
    if (path) navigate(path, { replace: true });
  }, [navigate]);
  return null;
}

createRoot(document.querySelector("#app")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <HashRouter>
          <HashDeepLinkBootstrap />
          <Routes>
            <Route path="/" element={<AppLayout />} errorElement={routeErrorElement()}>
              <Route index element={<Navigate to="/home" replace />} />
              <Route path="home" element={<HomePage />} errorElement={routeErrorElement()} />
              <Route path="ec2" element={<Ec2Page />} errorElement={routeErrorElement()} />
              <Route path="net" element={<NetLayout />} errorElement={routeErrorElement()}>
                <Route index element={<Navigate to="proxy" replace />} />
                <Route path="proxy" element={<ProxyPage />} errorElement={routeErrorElement()} />
                <Route path="interface" element={<NetworkPage />} errorElement={routeErrorElement()} />
              </Route>
              <Route path="env" element={<EnvPage />} errorElement={routeErrorElement()} />
              <Route path="toolchains" element={<ToolchainsLayout />} errorElement={routeErrorElement()}>
                <Route index element={<Navigate to="dev" replace />} />
                <Route path="dev" element={<DevEnvPage />} errorElement={routeErrorElement()} />
                <Route path="install" element={<InstallPage />} errorElement={routeErrorElement()} />
                <Route path="node" element={<NodePage />} errorElement={routeErrorElement()} />
                <Route path="python" element={<PythonPage />} errorElement={routeErrorElement()} />
                <Route path="bun" element={<BunPage />} errorElement={routeErrorElement()} />
                <Route path="git" element={<GitPage />} errorElement={routeErrorElement()} />
              </Route>
              <Route path="mirrors" element={<MirrorsPage />} errorElement={routeErrorElement()} />
              <Route path="ports" element={<PortsPage />} errorElement={routeErrorElement()} />
              <Route path="nav" element={<NavPage />} errorElement={routeErrorElement()} />
              <Route path="pdf-viewer" element={<PdfViewerPage />} errorElement={routeErrorElement()} />
              <Route path="file-base64" element={<FileBase64Page />} errorElement={routeErrorElement()} />
              <Route path="image-gen" element={<ImageGenPage />} errorElement={routeErrorElement()} />
              <Route path="look-scanned" element={<LookScannedPage />} errorElement={routeErrorElement()} />
              <Route path="hsv-threshold" element={<HsvThresholdPage />} errorElement={routeErrorElement()} />
              <Route path="image-hist" element={<ImageHistPage />} errorElement={routeErrorElement()} />
              <Route path="threshold-contour" element={<ThresholdContourPage />} errorElement={routeErrorElement()} />
              <Route path="edge-canny" element={<EdgeCannyPage />} errorElement={routeErrorElement()} />
              <Route path="perspective-warp" element={<PerspectiveWarpPage />} errorElement={routeErrorElement()} />
              <Route path="color-lab" element={<ColorLabPage />} errorElement={routeErrorElement()} />
              <Route path="template-match" element={<TemplateMatchPage />} errorElement={routeErrorElement()} />
              <Route path="image-diff" element={<ImageDiffPage />} errorElement={routeErrorElement()} />
              <Route path="morphology" element={<MorphologyPage />} errorElement={routeErrorElement()} />
              <Route path="affine-warp" element={<AffineWarpPage />} errorElement={routeErrorElement()} />
              <Route path="filter-lab" element={<FilterLabPage />} errorElement={routeErrorElement()} />
              <Route path="blob-lab" element={<BlobLabPage />} errorElement={routeErrorElement()} />
              <Route path="measure-annotate" element={<MeasureAnnotatePage />} errorElement={routeErrorElement()} />
              <Route path="hough-detect" element={<HoughDetectPage />} errorElement={routeErrorElement()} />
              <Route path="webcam-capture" element={<WebcamCapturePage />} errorElement={routeErrorElement()} />
              <Route path="cv-bench" element={<CvBenchPage />} errorElement={routeErrorElement()} />
              <Route path="settings" errorElement={routeErrorElement()}>
                <Route index element={<Navigate to="general" replace />} />
                <Route path=":section" element={<SettingsPage />} errorElement={routeErrorElement()} />
              </Route>
              <Route path="*" element={<Navigate to="/home" replace />} />
            </Route>
          </Routes>
        </HashRouter>
      </ThemeProvider>
    </QueryClientProvider>
  </StrictMode>,
);
