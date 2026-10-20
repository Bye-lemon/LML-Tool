import { defineAppHotkeys } from "@tanstack/react-hotkeys";

export interface ShortcutDef {
  id: string;
  keys: string[];
  hotkey: string;
  description: string;
  /** 仅在指定路由前缀下生效；空表示全局 */
  routePrefix?: string;
}

export const KEYBOARD_SHORTCUTS = [
  { id: "region-next", hotkey: "F6", keys: ["F6"], description: "切换到下一个工作区；Shift+F6 反向切换" },
  { id: "open-file", hotkey: "Control+O", keys: ["Ctrl", "O"], description: "打开当前工作区的文件选择器" },
  { id: "save-result", hotkey: "Control+S", keys: ["Ctrl", "S"], description: "保存或导出当前页面支持的结果" },
  { id: "window-menu", hotkey: "Alt+Space", keys: ["Alt", "Space"], description: "打开窗口系统菜单" },
  { id: "window-context-menu", hotkey: "Shift+F10", keys: ["Shift", "F10"], description: "标题栏聚焦时打开系统菜单" },
  { id: "command", hotkey: "Control+K", keys: ["Ctrl", "K"], description: "打开命令面板" },
  {
    id: "resource-share",
    hotkey: "Control+Shift+Space",
    keys: ["Ctrl", "Shift", "Space"],
    description: "共享当前页面资源（视觉 / NLP 工作台）",
  },
  { id: "help", hotkey: "Shift+[Slash]", keys: ["?"], description: "显示快捷键帮助" },
  {
    id: "help-ctrl-shift",
    hotkey: "Control+Shift+[Slash]",
    keys: ["Ctrl", "Shift", "/"],
    description: "显示快捷键帮助",
  },
  { id: "help-ctrl", hotkey: "Control+[Slash]", keys: ["Ctrl", "/"], description: "显示快捷键帮助" },
  { id: "settings", hotkey: "Control+,", keys: ["Ctrl", ","], description: "打开设置（通用）" },
  { id: "sidebar", hotkey: "Control+B", keys: ["Ctrl", "B"], description: "展开/收起侧栏" },
  { id: "home", hotkey: "Alt+H", keys: ["Alt", "H"], description: "打开 Home" },
  { id: "ec2", hotkey: "Alt+1", keys: ["Alt", "1"], description: "打开 EC2 机器" },
  { id: "net", hotkey: "Alt+2", keys: ["Alt", "2"], description: "打开网络" },
  { id: "env", hotkey: "Alt+3", keys: ["Alt", "3"], description: "打开环境变量" },
  { id: "nav", hotkey: "Alt+4", keys: ["Alt", "4"], description: "打开网页导航" },
  { id: "pdf", hotkey: "Alt+5", keys: ["Alt", "5"], description: "打开 PDF 查看器" },
  { id: "base64", hotkey: "Alt+6", keys: ["Alt", "6"], description: "打开 Base64 工具" },
  { id: "search", hotkey: "[Slash]", keys: ["/"], description: "聚焦 Home 搜索框", routePrefix: "/home" },
  { id: "escape", hotkey: "Escape", keys: ["Esc"], description: "关闭对话框 / 快捷键帮助" },
  { id: "region-previous", hotkey: "Shift+F6", keys: ["Shift", "F6"], description: "切换到上一个工作区" },
  { id: "trace-library-close", hotkey: "Escape", keys: ["Esc"], description: "关闭聚焦的会话库" },
  {
    id: "dll-refresh",
    hotkey: "F5",
    keys: ["F5"],
    description: "重新分析当前 DLL",
    routePrefix: "/toolchains/dll-dependencies",
  },
] as const satisfies readonly ShortcutDef[];

export function formatShortcutKeys(keys: readonly string[]): string {
  return keys.join(" + ");
}

export type ShortcutId = (typeof KEYBOARD_SHORTCUTS)[number]["id"];
export const APP_HOTKEYS = defineAppHotkeys(
  Object.fromEntries(
    KEYBOARD_SHORTCUTS.map((item) => [item.id, { hotkey: item.hotkey, meta: { name: item.description } }]),
  ),
);
