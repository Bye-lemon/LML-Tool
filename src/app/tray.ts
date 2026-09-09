import { TrayIcon } from "@tauri-apps/api/tray";
import { Menu } from "@tauri-apps/api/menu";
import trayIconIcoUrl from "../../src-tauri/icons/icon.ico?url";
import { getMcpEnabled, quitApp, showMainWindow, toggleMcpServer } from "@/lib/tauri-commands";
import { isTauriRuntime } from "@/lib/tools";
import { NAV_ICONS } from "@/lib/icons";
import { ROUTES } from "@/lib/routes";

let trayIconRef: TrayIcon | null = null;

async function buildTrayMenu(navigate: (path: string) => void) {
  let mcpEnabled = false;
  try {
    mcpEnabled = await getMcpEnabled();
  } catch {
    // ignore
  }
  const items = [
    {
      id: "open",
      text: "打开窗口",
      async action() {
        try {
          await showMainWindow();
        } catch {
          // ignore
        }
      },
    },
    {
      id: "home",
      text: "Home",
      async action() {
        try {
          await showMainWindow();
          navigate(ROUTES.home);
        } catch {
          // ignore
        }
      },
    },
    {
      id: "settings",
      text: "设置",
      async action() {
        try {
          await showMainWindow();
          navigate(ROUTES.settingsSection("general"));
        } catch {
          // ignore
        }
      },
    },
    {
      id: "health",
      text: "健康检查",
      async action() {
        try {
          await showMainWindow();
          navigate(ROUTES.settingsSection("diagnostics"));
        } catch {
          // ignore
        }
      },
    },
    {
      id: "mcp-status",
      text: `MCP 服务：${mcpEnabled ? "已开" : "已关"}`,
      action: () => {},
    },
    {
      id: "mcp-toggle",
      text: "切换 MCP 服务",
      async action() {
        try {
          await toggleMcpServer();
          if (trayIconRef) {
            const newMenu = await buildTrayMenu(navigate);
            await trayIconRef.setMenu(newMenu);
          }
        } catch {
          // ignore
        }
      },
    },
    {
      id: "quit",
      text: "退出",
      async action() {
        try {
          await quitApp();
        } catch {
          // ignore
        }
      },
    },
  ];
  return Menu.new({ items });
}

export async function setupTray(navigate: (path: string) => void): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    const menu = await buildTrayMenu(navigate);
    const makeTrayIconBytes = async (): Promise<Uint8Array | null> => {
      const size = 32;
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      ctx.clearRect(0, 0, size, size);

      const pad = Math.round(size * 0.08);
      try {
        const res = await fetch(trayIconIcoUrl);
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);

        const img = new Image();
        img.src = url;
        await new Promise<void>((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = reject;
        });

        ctx.drawImage(img, pad, pad, size - pad * 2, size - pad * 2);
        URL.revokeObjectURL(url);
      } catch {
        const svg = (NAV_ICONS.home || "").replaceAll("currentColor", "#ffffff");
        const encoded = encodeURIComponent(svg);
        const img = new Image();
        img.src = `data:image/svg+xml;charset=utf-8,${encoded}`;
        await new Promise<void>((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = reject;
        });
        ctx.drawImage(img, pad, pad, size - pad * 2, size - pad * 2);
      }

      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob) return null;
      const buf = await blob.arrayBuffer();
      return new Uint8Array(buf);
    };

    const iconBytes = await makeTrayIconBytes().catch(() => null);
    trayIconRef = await TrayIcon.new({
      menu,
      menuOnLeftClick: true,
      tooltip: "英平的工具箱",
      icon: iconBytes || undefined,
    });
  } catch {
    // ignore tray errors in non-supported environments
  }
}
