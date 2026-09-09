import type { ToolId } from "./tools-constants";

/** Shared metadata for cloud, system and tool entries. Keep page imports lazy in
 * main.tsx; the sidebar/title/feature lookup must not load page modules. */
export const MANAGED_TOOL_ROUTES = {
  ec2: { id: "ec2", toolId: "ec2", label: "EC2 机器", path: "/ec2", group: "cloud" },
  netProxy: { id: "net-proxy", toolId: "net", label: "本地代理", path: "/net/proxy", group: "system" },
  netInterface: { id: "net-interface", toolId: "net", label: "网卡配置", path: "/net/interface", group: "system" },
  env: { id: "env", toolId: "env", label: "环境变量", path: "/env", group: "system" },
  ports: { id: "ports", toolId: "ports", label: "端口管理", path: "/ports", group: "system" },
  nav: { id: "nav", toolId: "nav", label: "网页导航", path: "/nav", group: "tools" },
  pdfViewer: { id: "pdf-viewer", toolId: "pdf-viewer", label: "PDF 注释查看器", path: "/pdf-viewer", group: "tools" },
  fileBase64: {
    id: "file-base64",
    toolId: "file-base64",
    label: "Base64 编解码",
    path: "/file-base64",
    group: "tools",
  },
  codeStats: { id: "code-stats", toolId: "code-stats", label: "代码量统计", path: "/code-stats", group: "tools" },
  imageGen: { id: "image-gen", toolId: "image-gen", label: "GPT-Image 生图", path: "/image-gen", group: "tools" },
} as const satisfies Record<string, { id: string; toolId: ToolId; label: string; path: string; group: string }>;

export const MANAGED_ROUTE_ENTRIES = Object.values(MANAGED_TOOL_ROUTES);
