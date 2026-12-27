import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import TrayPopoverPage from "@/pages/TrayPopoverPage";
import {
  LAST_PROXY_KEY,
  describeColorMode,
  describeVoiceState,
  resolveProxyProfileForEnable,
  toggleProxyFromTray,
} from "@/lib/tray-popover";
import type { ProxyConfigDto, ProxyStateDto } from "@/lib/tauri-commands";

const invokeMock = vi.fn<(cmd: string, args?: Record<string, unknown>) => Promise<unknown>>();
const listenMock = vi.fn<(...args: unknown[]) => Promise<() => void>>(async () => () => {});

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) =>
    args === undefined ? invokeMock(cmd) : invokeMock(cmd, args),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: (...args: unknown[]) => listenMock(...args),
}));

const sampleProxyConfig: ProxyConfigDto = {
  use_setup_script: false,
  setup_script_url: "",
  default_server_profile: "office",
  default_bypass_profiles: ["local"],
  bypass_local: true,
  server_profiles: [
    { profile_id: "office", name: "办公", server: "127.0.0.1:7890" },
    { profile_id: "home", name: "家庭", server: "127.0.0.1:10809" },
  ],
  bypass_profiles: [{ profile_id: "local", name: "本地", entries: [], bypass_display: "localhost" }],
};

describe("tray-popover helpers", () => {
  beforeEach(() => {
    window.localStorage.clear();
    invokeMock.mockReset();
  });

  it("remembers last disabled proxy profile when re-enabling", async () => {
    const activeHome: ProxyStateDto = {
      enabled: true,
      server: "127.0.0.1:10809",
      proxy_override: "localhost",
      use_setup_script: false,
      setup_script_url: "",
      auto_detect: false,
    };
    const disabledState: ProxyStateDto = { ...activeHome, enabled: false, server: "" };

    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "disable_proxy") return "ok";
      if (cmd === "get_current_proxy_state") return disabledState;
      if (cmd === "apply_proxy") return "ok";
      return null;
    });

    await toggleProxyFromTray(activeHome, sampleProxyConfig);
    expect(JSON.parse(window.localStorage.getItem(LAST_PROXY_KEY) ?? "{}")).toMatchObject({
      serverProfileId: "home",
      name: "家庭",
    });

    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "apply_proxy") return "ok";
      if (cmd === "get_current_proxy_state") return activeHome;
      return null;
    });

    await toggleProxyFromTray(disabledState, sampleProxyConfig);
    expect(invokeMock).toHaveBeenCalledWith(
      "apply_proxy",
      expect.objectContaining({
        serverProfileId: "home",
        bypassProfileIds: ["local"],
        bypassLocal: true,
        settings: expect.objectContaining({
          enabled: true,
          apply_manual: true,
          apply_setup_script: false,
        }),
      }),
    );
  });

  it("falls back to default profile and returns openProxySettings when unconfigured", () => {
    expect(resolveProxyProfileForEnable(sampleProxyConfig, null)?.serverProfileId).toBe("office");
    expect(resolveProxyProfileForEnable({ ...sampleProxyConfig, server_profiles: [] }, null)).toBeNull();
  });

  it("describes Windows color mode and voice input state honestly", () => {
    expect(describeColorMode({ appsDark: true, systemDark: true })).toEqual({ label: "深色", active: true });
    expect(describeColorMode({ appsDark: false, systemDark: false })).toEqual({ label: "浅色", active: false });
    expect(describeColorMode({ appsDark: true, systemDark: false }).label).toContain("混合");
    expect(describeVoiceState(null, null)).toBe("不可用");
    expect(describeVoiceState({ enabled: false } as never, null)).toBe("已关闭");
    expect(
      describeVoiceState({ enabled: true } as never, { phase: "recording", overlay_phase: "recording" } as never),
    ).toBe("正在聆听");
  });
});

describe("TrayPopoverPage", () => {
  beforeEach(() => {
    window.localStorage.clear();
    invokeMock.mockReset();
    listenMock.mockClear();

    invokeMock.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
      switch (cmd) {
        case "tray_popover_meta":
          return { version: "3.2.0" };
        case "get_mcp_enabled":
          return true;
        case "toggle_mcp_server":
          return false;
        case "get_current_proxy_state":
          return {
            enabled: true,
            server: "127.0.0.1:7890",
            proxy_override: "localhost",
            use_setup_script: false,
            setup_script_url: "",
            auto_detect: false,
          };
        case "load_proxy_config":
          return sampleProxyConfig;
        case "get_windows_color_mode":
          return { appsDark: false, systemDark: false };
        case "set_windows_color_mode":
          return { appsDark: Boolean(args?.dark), systemDark: Boolean(args?.dark) };
        case "get_windows_preferences":
          return {
            accent: "#0078d4",
            transparency: true,
            highContrast: false,
            batterySaver: false,
            animations: true,
            autoHideScrollbars: true,
            textScale: 1,
          };
        case "set_window_backdrop":
          return true;
        case "voice_input_settings":
          return { enabled: true };
        case "voice_input_status":
          return { phase: "ready", overlay_phase: "", recorder_ready: true };
        case "list_environment_scenes":
          return {
            scenes: [
              {
                id: "office",
                name: "办公网络",
                environment: [],
                proxy: null,
                network: null,
              },
            ],
          };
        case "get_environment_scene_run":
          return null;
        case "preview_environment_scene":
          return {
            token: "tok-1",
            name: "办公网络",
            expires_in_seconds: 120,
            items: [{ label: "代理", before: "直连", after: "办公" }],
          };
        case "apply_environment_scene":
          return { success: true, steps: [] };
        case "tray_popover_resize":
        case "tray_popover_open_main":
        case "tray_popover_hide":
        case "quit_app":
          return undefined;
        default:
          throw new Error(`Unexpected invoke: ${cmd}`);
      }
    });
  });

  it("renders all five controls, toggles Windows color mode, and confirms scenario switch inline", async () => {
    const user = userEvent.setup();
    render(
      <TooltipProvider>
        <TrayPopoverPage />
      </TooltipProvider>,
    );

    expect(await screen.findByText("v3.2.0")).toBeInTheDocument();
    expect(screen.getByText("MCP 服务")).toBeInTheDocument();
    expect(screen.getByText("本地代理")).toBeInTheDocument();
    expect(screen.getByText("智能输入法")).toBeInTheDocument();
    expect(screen.getByText("系统外观")).toBeInTheDocument();
    expect(screen.getByText("办公网络")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /系统外观/ }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("set_windows_color_mode", { dark: true }));

    await user.click(screen.getByRole("button", { name: /MCP 服务/ }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("toggle_mcp_server"));

    await user.click(screen.getByRole("button", { name: /办公网络/ }));
    expect(await screen.findByText("切换至「办公网络」？")).toBeInTheDocument();
    expect(screen.getByText("代理 → 办公")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "确认切换" }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("apply_environment_scene", { token: "tok-1", remember: false }),
    );
  });
});
