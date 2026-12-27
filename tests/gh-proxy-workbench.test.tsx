import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfirmProvider } from "@/components/layout/ConfirmProvider";
import { GhProxyQuickCard } from "@/components/home/GhProxyQuickCard";
import { TooltipProvider } from "@/components/ui/tooltip";
import HomePage from "@/pages/HomePage";

const apiMocks = vi.hoisted(() => ({
  inspectGithubRepo: vi.fn(),
  inspectGithubReadme: vi.fn(),
  openAcceleratedUrl: vi.fn(),
}));

const feedbackMocks = vi.hoisted(() => ({
  copyTextToClipboard: vi.fn(),
  readTextFromClipboard: vi.fn(),
  notifyOperationError: vi.fn(),
  formatError: (error: unknown) => (error instanceof Error ? error.message : String(error)),
}));

const homeMocks = vi.hoisted(() => ({
  list: vi.fn(),
  run: vi.fn(),
  preview: vi.fn(),
  apply: vi.fn(),
  save: vi.fn(),
  getPublicIpInfo: vi.fn(),
  getNetworkInterfaceDetails: vi.fn(),
  getCurrentProxyState: vi.fn(),
  getEnvStates: vi.fn(),
  openUrl: vi.fn(),
}));

vi.mock("@/lib/gh-proxy-api", () => apiMocks);
vi.mock("@/lib/feedback", () => feedbackMocks);
vi.mock("@/lib/environment-scenes", () => ({
  sceneApi: {
    list: homeMocks.list,
    run: homeMocks.run,
    preview: homeMocks.preview,
    apply: homeMocks.apply,
    save: homeMocks.save,
  },
}));
vi.mock("@/lib/tauri-commands", () => ({
  getPublicIpInfo: homeMocks.getPublicIpInfo,
  getNetworkInterfaceDetails: homeMocks.getNetworkInterfaceDetails,
  getCurrentProxyState: homeMocks.getCurrentProxyState,
  getEnvStates: homeMocks.getEnvStates,
  openUrl: homeMocks.openUrl,
}));

function LocationEcho() {
  const location = useLocation();
  return <div data-testid="proxy-convert-dest">{`${location.pathname}${location.search}`}</div>;
}

function mount(element: React.ReactElement) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
      <MemoryRouter initialEntries={["/home"]}>
        <TooltipProvider>
          <ConfirmProvider>
            <Routes>
              <Route path="/home" element={element} />
              <Route path="/proxy-convert" element={<LocationEcho />} />
            </Routes>
          </ConfirmProvider>
        </TooltipProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  HTMLElement.prototype.hasPointerCapture ??= () => false;
  HTMLElement.prototype.setPointerCapture ??= () => {};
  HTMLElement.prototype.releasePointerCapture ??= () => {};
  HTMLElement.prototype.scrollIntoView ??= () => {};
  apiMocks.openAcceleratedUrl.mockResolvedValue(undefined);
  feedbackMocks.copyTextToClipboard.mockResolvedValue(true);
  feedbackMocks.readTextFromClipboard.mockResolvedValue(null);
  homeMocks.list.mockResolvedValue({ scenes: [] });
  homeMocks.run.mockResolvedValue(null);
  homeMocks.getPublicIpInfo.mockResolvedValue({ ip: "8.8.8.8", country: "美国", region: "", city: "" });
  homeMocks.getNetworkInterfaceDetails.mockResolvedValue([]);
  homeMocks.getCurrentProxyState.mockResolvedValue({ enabled: false, server: "", proxy_override: "" });
  homeMocks.getEnvStates.mockResolvedValue([]);
  homeMocks.openUrl.mockResolvedValue(undefined);
});

afterEach(cleanup);

describe("GhProxyQuickCard compact homepage entry", () => {
  it("renders inside HomePage workbench", async () => {
    mount(<HomePage />);
    expect(await screen.findByRole("heading", { name: "加速转换" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "完整转换器" })).toBeInTheDocument();
  });

  it("converts Docker and SourceForge links inline with the recommended node and forwards to full page", async () => {
    const user = userEvent.setup();
    mount(<GhProxyQuickCard />);
    const input = screen.getByRole("textbox", { name: "快速加速转换输入" });

    await user.type(input, "nginx:latest");
    await user.click(screen.getByRole("button", { name: "转换" }));

    expect(screen.getByText("docker pull v4.gh-proxy.org/docker/nginx:latest")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "复制" }));
    expect(feedbackMocks.copyTextToClipboard).toHaveBeenCalledWith("docker pull v4.gh-proxy.org/docker/nginx:latest");
    expect(screen.queryByRole("button", { name: "打开" })).not.toBeInTheDocument();

    const sfUrl = "https://sourceforge.net/projects/sevenzip/files/7-Zip/24.09/7z2409-x64.exe/download";
    await user.click(screen.getByRole("button", { name: "清空输入" }));
    await user.type(input, sfUrl);
    await user.click(screen.getByRole("button", { name: "转换" }));

    expect(screen.getByText(`https://v4.gh-proxy.org/sourceforge/${sfUrl}`)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "打开" }));
    expect(apiMocks.openAcceleratedUrl).toHaveBeenCalledWith(`https://v4.gh-proxy.org/sourceforge/${sfUrl}`);

    await user.click(screen.getByRole("button", { name: "全部节点" }));
    expect(await screen.findByTestId("proxy-convert-dest")).toHaveTextContent(
      `/proxy-convert?q=${encodeURIComponent(sfUrl)}`,
    );
  });

  it("redirects GitHub repository URLs straight to the full converter page", async () => {
    const user = userEvent.setup();
    mount(<GhProxyQuickCard />);

    await user.type(screen.getByRole("textbox", { name: "快速加速转换输入" }), "acme/demo");
    await user.click(screen.getByRole("button", { name: "转换" }));

    expect(await screen.findByTestId("proxy-convert-dest")).toHaveTextContent("/proxy-convert?q=acme%2Fdemo");
    expect(apiMocks.inspectGithubRepo).not.toHaveBeenCalled();
  });

  it("supports paste-to-convert and inline validation errors", async () => {
    const user = userEvent.setup();
    feedbackMocks.readTextFromClipboard.mockResolvedValueOnce("git clone https://github.com/acme/demo.git");
    mount(<GhProxyQuickCard />);

    await user.click(screen.getByRole("button", { name: "粘贴剪贴板链接" }));
    await waitFor(() =>
      expect(
        screen.getByText("git clone https://v4.gh-proxy.org/https://github.com/acme/demo.git"),
      ).toBeInTheDocument(),
    );

    await user.click(screen.getByRole("button", { name: "清空输入" }));
    await user.click(screen.getByRole("button", { name: "转换" }));
    const alert = screen.getByRole("alert");
    expect(within(alert).getByText("请输入 GitHub、Docker 镜像或 SourceForge 链接")).toBeInTheDocument();
  });
});
