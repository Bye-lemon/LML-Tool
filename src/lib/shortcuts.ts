export interface ShortcutDef {
  id: string;
  keys: string[];
  description: string;
  /** 仅在指定路由前缀下生效；空表示全局 */
  routePrefix?: string;
}

export const KEYBOARD_SHORTCUTS: ShortcutDef[] = [
  { id: "command", keys: ["Ctrl", "K"], description: "打开命令面板" },
  { id: "resource-share", keys: ["Ctrl", "Shift", "Space"], description: "共享当前页面资源（视觉 / NLP 工作台）" },
  { id: "help", keys: ["?"], description: "显示快捷键帮助" },
  { id: "help-ctrl", keys: ["Ctrl", "/"], description: "显示快捷键帮助" },
  { id: "settings", keys: ["Ctrl", ","], description: "打开设置（通用）" },
  { id: "sidebar", keys: ["Ctrl", "B"], description: "展开/收起侧栏" },
  { id: "home", keys: ["Alt", "H"], description: "打开 Home" },
  { id: "ec2", keys: ["Alt", "1"], description: "打开 EC2 机器" },
  { id: "net", keys: ["Alt", "2"], description: "打开网络" },
  { id: "env", keys: ["Alt", "3"], description: "打开环境变量" },
  { id: "nav", keys: ["Alt", "4"], description: "打开网页导航" },
  { id: "pdf", keys: ["Alt", "5"], description: "打开 PDF 查看器" },
  { id: "base64", keys: ["Alt", "6"], description: "打开 Base64 工具" },
  { id: "search", keys: ["/"], description: "聚焦 Home 搜索框", routePrefix: "/home" },
  { id: "escape", keys: ["Esc"], description: "关闭对话框 / 快捷键帮助" },
];

export function formatShortcutKeys(keys: string[]): string {
  return keys.join(" + ");
}
