import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTray } from "@/app/tray";

const mocks = vi.hoisted(() => ({ listen: vi.fn(), isTauriRuntime: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: mocks.listen }));
vi.mock("@/lib/tools", () => ({ isTauriRuntime: mocks.isTauriRuntime }));

beforeEach(() => {
  vi.resetAllMocks();
});

describe("原生托盘导航桥接", () => {
  it("浏览器预览不注册原生监听", async () => {
    mocks.isTauriRuntime.mockReturnValue(false);
    const cleanup = await setupTray(vi.fn());
    cleanup();
    expect(mocks.listen).not.toHaveBeenCalled();
  });

  it("转发原生菜单目的地，并返回监听清理函数", async () => {
    mocks.isTauriRuntime.mockReturnValue(true);
    const unlisten = vi.fn();
    mocks.listen.mockResolvedValue(unlisten);
    const navigate = vi.fn();
    const cleanup = await setupTray(navigate);
    expect(mocks.listen).toHaveBeenCalledWith("tray-navigate", expect.any(Function));
    const callback = mocks.listen.mock.calls[0][1];
    callback({ payload: "/settings/general" });
    expect(navigate).toHaveBeenCalledWith("/settings/general");
    cleanup();
    expect(unlisten).toHaveBeenCalledOnce();
  });

  it("监听注册失败向调用者返回错误", async () => {
    mocks.isTauriRuntime.mockReturnValue(true);
    mocks.listen.mockRejectedValue(new Error("registration failed"));
    await expect(setupTray(vi.fn())).rejects.toThrow("registration failed");
  });
});
