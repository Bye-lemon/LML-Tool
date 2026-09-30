import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import WebcamCapturePage from "@/pages/WebcamCapturePage";

const mock = vi.hoisted(() => ({ request: vi.fn(), stop: vi.fn(), bind: vi.fn(), unbind: vi.fn() }));
vi.mock("@/lib/webcam-capture", async (original) => ({
  ...(await original<typeof import("@/lib/webcam-capture")>()),
  requestCameraStream: mock.request,
  stopMediaStream: mock.stop,
  bindStreamToVideo: mock.bind,
  unbindVideo: mock.unbind,
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});
it("stops a stream that arrives after leaving the page", async () => {
  let resolve!: (stream: MediaStream) => void;
  mock.request.mockReturnValue(
    new Promise<MediaStream>((done) => {
      resolve = done;
    }),
  );
  const view = render(
    <TooltipProvider>
      <WebcamCapturePage />
    </TooltipProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "启动摄像头" }));
  view.unmount();
  const stream = {} as MediaStream;
  await act(async () => {
    resolve(stream);
  });
  expect(mock.stop).toHaveBeenCalledWith(stream);
  expect(mock.bind).not.toHaveBeenCalled();
});
it("releases a live stream on stop", async () => {
  const stream = {} as MediaStream;
  mock.request.mockResolvedValue(stream);
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  render(
    <TooltipProvider>
      <WebcamCapturePage />
    </TooltipProvider>,
  );
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "启动摄像头" }));
  });
  expect(screen.getByRole("status")).toHaveTextContent("摄像头已启动");
  expect(screen.getByLabelText("摄像头实时预览")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "停止" }));
  expect(mock.stop).toHaveBeenCalledWith(stream);
  expect(screen.getByRole("button", { name: "启动摄像头" })).toBeEnabled();
  expect(screen.getByRole("status")).toHaveTextContent("摄像头已停止");
});

it("announces a denied camera permission and keeps the retry action available", async () => {
  mock.request.mockRejectedValue(Object.assign(new Error("denied"), { name: "NotAllowedError" }));
  render(
    <TooltipProvider>
      <WebcamCapturePage />
    </TooltipProvider>,
  );

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "启动摄像头" }));
  });

  expect(screen.getByRole("alert")).toHaveTextContent("权限被拒绝");
  expect(screen.getByRole("status")).toHaveTextContent("摄像头未启动");
  expect(screen.getByRole("button", { name: "启动摄像头" })).toBeEnabled();
});
