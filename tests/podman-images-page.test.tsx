import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import PodmanImagesPage from "@/pages/toolchains/PodmanImagesPage";
import type { PodmanOutput, PodmanResult } from "@/lib/podman-images";

const api = vi.hoisted(() => ({
  inspect: vi.fn(),
  download: vi.fn(),
  pull: vi.fn(),
  export: vi.fn(),
  cancel: vi.fn(),
}));
const notifications = vi.hoisted(() => ({ success: vi.fn(), info: vi.fn(), error: vi.fn() }));
vi.mock("@/lib/toast", () => ({ toast: notifications }));
vi.mock("@/lib/podman-images", async (original) => ({
  ...(await original<object>()),
  inspectPodman: api.inspect,
  downloadRegistryImage: api.download,
  pullPodmanImage: api.pull,
  exportPodmanImage: api.export,
  cancelPodmanOperation: api.cancel,
}));
afterEach(cleanup);
beforeEach(() => {
  Object.values(api).forEach((fn) => fn.mockReset());
  Object.values(notifications).forEach((fn) => fn.mockReset());
  api.cancel.mockResolvedValue(true);
  api.inspect.mockResolvedValue({
    version: null,
    connected: false,
    errors: ["Podman 未安装"],
    images: null,
    machines: null,
    connections: null,
  });
});
function renderPage() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PodmanImagesPage />
    </QueryClientProvider>,
  );
}
function submit() {
  fireEvent.change(screen.getByLabelText("镜像地址"), { target: { value: "alpine:3.20" } });
  fireEvent.click(screen.getByRole("button", { name: "下载为 OCI archive…" }));
}
it("downloads without Podman and reports the final archive path", async () => {
  api.download.mockResolvedValue({ exitCode: null, cancelled: false, error: null, path: "D:\\archives\\image.tar" });
  renderPage();
  expect(screen.getByRole("button", { name: "下载为 OCI archive…" })).toBeDisabled();
  submit();
  await screen.findByText("归档：D:\\archives\\image.tar");
  expect(api.inspect).not.toHaveBeenCalled();
  expect(api.download).toHaveBeenCalledWith(expect.any(String), "alpine:3.20", "linux/amd64", expect.any(Function));
  expect(notifications.success).toHaveBeenCalledWith("镜像下载完成", "D:\\archives\\image.tar");
  expect(screen.queryByText(/退出码/)).not.toBeInTheDocument();
});
it("keeps an empty layer list out of the keyboard tab order", () => {
  renderPage();
  expect(screen.getByRole("region", { name: "镜像文件层列表，可键盘滚动" })).not.toHaveAttribute("tabindex");
});
it("shows byte progress and cancellation without reporting it as a failure", async () => {
  let finish: (result: PodmanResult) => void = () => {};
  api.download.mockImplementation(
    (_id: string, _image: string, _platform: string, output: (value: PodmanOutput) => void) => {
      output({
        stream: "progress",
        text: "",
        digest: "sha256:layer-a",
        phase: "downloading",
        completedBytes: 512,
        totalBytes: 1024,
      });
      output({
        stream: "progress",
        text: "",
        digest: "sha256:layer-b",
        phase: "waiting",
        completedBytes: 0,
        totalBytes: 256,
      });
      return new Promise<PodmanResult>((resolve) => {
        finish = resolve;
      });
    },
  );
  renderPage();
  submit();
  expect(await screen.findByRole("progressbar", { name: "sha256:layer-a 镜像层下载进度" })).toHaveAttribute(
    "value",
    "0.5",
  );
  expect(screen.getByRole("progressbar", { name: "sha256:layer-b 镜像层下载进度" })).toHaveAttribute("value", "0");
  const layerRegion = screen.getByRole("region", { name: "镜像文件层列表，可键盘滚动" });
  expect(layerRegion).toHaveAttribute("tabindex", "0");
  expect(layerRegion).toHaveClass("focus-windows");
  expect(within(layerRegion).getAllByRole("listitem")).toHaveLength(2);
  fireEvent.click(screen.getByRole("button", { name: "取消任务" }));
  await waitFor(() => expect(api.cancel).toHaveBeenCalledWith(expect.any(String)));
  await act(async () => finish({ exitCode: null, cancelled: true, error: "任务已取消，未发布归档", path: null }));
  expect(await screen.findByText("下载已取消，未发布归档。")).toBeInTheDocument();
  expect(notifications.error).not.toHaveBeenCalled();
});
it("distinguishes a dismissed save dialog and a registry failure", async () => {
  api.download.mockResolvedValueOnce(null).mockResolvedValueOnce({
    exitCode: null,
    cancelled: false,
    error: "Registry 匿名访问限流（HTTP 429）",
    path: null,
  });
  renderPage();
  submit();
  await screen.findByText("已取消保存位置选择，未开始下载。");
  fireEvent.click(screen.getByRole("button", { name: "下载为 OCI archive…" }));
  await screen.findByText("Registry 匿名访问限流（HTTP 429）");
  expect(screen.getByRole("alert")).toHaveTextContent("HTTP 429");
});
it("does not expose native Podman downloads or inspect a local service", () => {
  renderPage();
  expect(api.inspect).not.toHaveBeenCalled();
  expect(screen.queryByRole("tab", { name: "Podman 镜像" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "拉取到当前连接" })).not.toBeInTheDocument();
});

it("keeps a download running when the page unmounts and only cancels on request", async () => {
  let finish: (result: PodmanResult) => void = () => {};
  api.download.mockImplementation(
    (_id: string, _image: string, _platform: string, output: (value: PodmanOutput) => void) => {
      output({
        stream: "progress",
        text: "",
        digest: "sha256:layer-a",
        phase: "downloading",
        completedBytes: 512,
        totalBytes: 1024,
      });
      return new Promise<PodmanResult>((resolve) => {
        finish = resolve;
      });
    },
  );
  const view = renderPage();
  submit();
  await screen.findByRole("progressbar", { name: "sha256:layer-a 镜像层下载进度" });

  // 路由切换会卸载页面：正在进行的数 GB 下载不能被静默取消。
  view.unmount();
  expect(api.cancel).not.toHaveBeenCalled();

  // 回到页面：同一个任务仍在进行，状态可见，取消只能由用户显式触发。
  renderPage();
  expect(await screen.findByRole("button", { name: "取消任务" })).toBeInTheDocument();
  expect(screen.getByRole("progressbar", { name: "sha256:layer-a 镜像层下载进度" })).toBeInTheDocument();
  expect(screen.getByLabelText("镜像地址")).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "取消任务" }));
  await waitFor(() => expect(api.cancel).toHaveBeenCalledTimes(1));
  expect(api.cancel).toHaveBeenCalledWith(expect.any(String));

  await act(async () => finish({ exitCode: null, cancelled: true, error: "任务已取消，未发布归档", path: null }));
  expect(await screen.findByText("下载已取消，未发布归档。")).toBeInTheDocument();
});
