export const THEME_KEY = "lml-tool-theme";
export const ENABLED_TOOLS_KEY = "lml-tool-enabled-tools";
export const SIDEBAR_EXPANDED_KEY = "lml-tool-sidebar-expanded";

export const CONFIG_FEATURE_TO_TOOL_IDS: Record<string, string[]> = {
  ec2: ["ec2"],
  nav: ["nav"],
  network: ["net"],
  proxy: ["net"],
  env: ["env"],
};

export type ToolId = "home" | "ec2" | "net" | "env" | "nav" | "pdf-viewer" | "file-base64" | "settings";

export interface ToolDef {
  id: ToolId | string;
  label: string;
  tags?: string[];
  desc?: string;
  disabled?: boolean;
}

export const TOOLS: ToolDef[] = [
  { id: "home", label: "Home" },
  { id: "ec2", label: "EC2 机器", tags: ["云服务", "AWS"], desc: "管理 EC2 实例开关机、重启与状态" },
  { id: "net", label: "网络", tags: ["系统", "网络"], desc: "切换网卡 IP 配置（DHCP / 静态）" },
  { id: "env", label: "环境变量", tags: ["开发", "系统"], desc: "管理 NPM/PIP/UV/Rustup/OpenAI 等用户级环境变量 profile" },
  { id: "nav", label: "网页导航", tags: ["导航", "链接"], desc: "分组管理常用链接，一键打开" },
  { id: "pdf-viewer", label: "PDF 注释查看器", tags: ["文档", "PDF"], desc: "查看 PDF 中的注释与批注" },
  { id: "file-base64", label: "Base64 编解码", tags: ["编码", "工具"], desc: "文件与 Base64 互转，可选 MIME 前缀" },
];

export type ThemeMode = "light" | "dark" | "system";

export function getThemeMode(): ThemeMode {
  const saved = localStorage.getItem(THEME_KEY);
  return saved === "dark" || saved === "light" ? saved : "system";
}

export function isTauriRuntime() {
  return typeof window !== "undefined" && !!(window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
}
