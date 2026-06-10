import { invoke } from "@tauri-apps/api/core";
import { TrayIcon } from "@tauri-apps/api/tray";
import { Menu } from "@tauri-apps/api/menu";
import trayIconIcoUrl from "../../src-tauri/icons/icon.ico?url";
import { isTauriRuntime, NAV_ICONS } from "./meta.js";

let trayIconRef = null;

async function buildTrayMenu() {
  let mcpEnabled = false;
  try {
    mcpEnabled = await invoke("get_mcp_enabled");
  } catch {
    // ignore
  }
  const items = [
    {
      id: "open",
      text: "打开窗口",
      async action() {
        try {
          await invoke("show_main_window");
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
          await invoke("toggle_mcp_server");
          if (trayIconRef) {
            const newMenu = await buildTrayMenu();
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
          await invoke("quit_app");
        } catch {
          // ignore
        }
      },
    },
  ];
  return Menu.new({ items });
}

export async function setupTray() {
  if (!isTauriRuntime()) return;
  try {
    const menu = await buildTrayMenu();
    // Windows 托盘图标对透明通道/尺寸更敏感；这里用 Canvas 动态生成一张不透明 PNG
    // 并显式传给 TrayIcon，避免默认 icon.ico 出现“透明/不显示”。
    const makeTrayIconBytes = async () => {
      const size = 32;
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      // 保持画布背景为透明，让导出的托盘 PNG 保留图标原始透明背景
      ctx.clearRect(0, 0, size, size);

      // 视觉上居中绘制（略留边，避免笔画被裁切）
      const pad = Math.round(size * 0.08);
      try {
        // 使用项目自带的 icon.ico 作为“源”，再合成到不透明 PNG，避免 alpha/尺寸导致托盘“透明”
        const res = await fetch(trayIconIcoUrl);
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);

        const img = new Image();
        img.src = url;
        await new Promise((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = reject;
        });

        ctx.drawImage(img, pad, pad, size - pad * 2, size - pad * 2);
        URL.revokeObjectURL(url);
      } catch {
        // fallback：用首页 svg 生成一个可见图标
        const svg = (NAV_ICONS.home || "")
          // 把 currentColor 替换成固定白色，避免在 Image 上渲染时颜色不确定
          .replaceAll("currentColor", "#ffffff");
        const encoded = encodeURIComponent(svg);
        const img = new Image();
        img.src = `data:image/svg+xml;charset=utf-8,${encoded}`;
        await new Promise((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = reject;
        });
        ctx.drawImage(img, pad, pad, size - pad * 2, size - pad * 2);
      }

      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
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
