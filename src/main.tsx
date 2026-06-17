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
const NetPage = lazy(() => import("@/pages/NetPage"));
const EnvPage = lazy(() => import("@/pages/EnvPage"));
const NavPage = lazy(() => import("@/pages/NavPage"));
const PdfViewerPage = lazy(() => import("@/pages/PdfViewerPage"));
const FileBase64Page = lazy(() => import("@/pages/FileBase64Page"));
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
              <Route path="net" element={<NetPage />} errorElement={routeErrorElement()} />
              <Route path="env" element={<EnvPage />} errorElement={routeErrorElement()} />
              <Route path="nav" element={<NavPage />} errorElement={routeErrorElement()} />
              <Route path="pdf-viewer" element={<PdfViewerPage />} errorElement={routeErrorElement()} />
              <Route path="file-base64" element={<FileBase64Page />} errorElement={routeErrorElement()} />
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
