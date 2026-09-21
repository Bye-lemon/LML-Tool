import { MANAGED_TOOL_ROUTES } from "./managed-tool-routes";
import type { ToolId } from "@/lib/tools-constants";

export interface NavItemDef {
  id: string;
  toolId: ToolId | string;
  label: string;
  path: string;
}

export interface NavGroupDef {
  key: string;
  title: string;
  items: NavItemDef[];
  keepGroup?: boolean;
}

export const SIDEBAR_NAV_GROUPS: NavGroupDef[] = [
  {
    key: "agent-trace",
    title: "Agent Trace 分析",
    keepGroup: true,
    items: [{ id: "codex-trace", toolId: "agent-trace", label: "Codex 分析", path: "/agent-trace/codex" }],
  },
  {
    key: "cloud",
    title: "云服务管理",
    keepGroup: true,
    items: [MANAGED_TOOL_ROUTES.ec2],
  },
  {
    key: "system",
    title: "系统",
    items: [
      MANAGED_TOOL_ROUTES.netProxy,
      MANAGED_TOOL_ROUTES.netInterface,
      MANAGED_TOOL_ROUTES.env,
      MANAGED_TOOL_ROUTES.ports,
    ],
  },
  {
    key: "dev",
    title: "开发",
    items: [
      { id: "toolchains-dev", toolId: "toolchains", label: "环境诊断", path: "/toolchains/dev" },
      { id: "toolchains-install", toolId: "toolchains", label: "工具管理", path: "/toolchains/install" },
      { id: "mirrors", toolId: "mirrors", label: "软件源与下载", path: "/mirrors" },
    ],
  },
  {
    key: "tools",
    title: "工具",
    items: [
      MANAGED_TOOL_ROUTES.nav,
      MANAGED_TOOL_ROUTES.pdfViewer,
      MANAGED_TOOL_ROUTES.fileBase64,
      MANAGED_TOOL_ROUTES.codeStats,
      MANAGED_TOOL_ROUTES.imageGen,
    ],
  },
  {
    key: "nlp",
    title: "NLP 工具箱",
    keepGroup: true,
    items: [
      { id: "nlp-datasets", toolId: "nlp", label: "数据集实验室", path: "/nlp/datasets" },
      { id: "nlp", toolId: "nlp", label: "分词实验室", path: "/nlp" },
      { id: "nlp-diff", toolId: "nlp", label: "文本对比实验室", path: "/nlp/diff" },
      { id: "nlp-embedding", toolId: "nlp", label: "Embedding 实验室", path: "/nlp/embedding" },
      { id: "nlp-regex", toolId: "nlp", label: "正则实验室", path: "/nlp/regex" },
      { id: "nlp-unicode", toolId: "nlp", label: "Unicode 检查", path: "/nlp/unicode" },
    ],
  },
  {
    key: "visual",
    title: "视觉工具箱",
    items: [
      { id: "font-lab", toolId: "font-lab", label: "字体排版实验室", path: "/font-lab" },
      { id: "look-scanned", toolId: "look-scanned", label: "扫描件效果", path: "/look-scanned" },
      { id: "color-lab", toolId: "color-lab", label: "色彩实验室", path: "/color-lab" },
      { id: "analytics-lab", toolId: "analytics-lab", label: "分析学实验室", path: "/analytics" },
      { id: "segment-lab", toolId: "segment-lab", label: "分割与边缘", path: "/segment" },
      { id: "geom-lab", toolId: "geom-lab", label: "几何变换", path: "/geom" },
      { id: "morphology", toolId: "morphology", label: "形态学实验室", path: "/morphology" },
      { id: "filter-lab", toolId: "filter-lab", label: "滤波实验室", path: "/filter-lab" },
      { id: "detect-lab", toolId: "detect-lab", label: "检测测量", path: "/detect" },
      { id: "template-match", toolId: "template-match", label: "模板匹配", path: "/template-match" },
      { id: "image-diff", toolId: "image-diff", label: "图像差分", path: "/image-diff" },
      { id: "webcam-capture", toolId: "webcam-capture", label: "摄像头实况", path: "/webcam-capture" },
      { id: "cv-bench", toolId: "cv-bench", label: "图像调试台", path: "/cv-bench" },
    ],
  },
];

/** Nav item id → route path (includes toolchains sub-routes). */
export const NAV_ITEM_ROUTES: Record<string, string> = Object.fromEntries(
  SIDEBAR_NAV_GROUPS.flatMap((g) => g.items.map((item) => [item.id, item.path])),
);

const NAV_ITEM_BY_ID = new Map(SIDEBAR_NAV_GROUPS.flatMap((g) => g.items.map((item) => [item.id, item] as const)));

export function findNavItemById(id: string): NavItemDef | undefined {
  return NAV_ITEM_BY_ID.get(id);
}

export function toolIdForNav(id: string): string {
  return findNavItemById(id)?.toolId ?? id;
}

export function getVisibleNavGroups(enabledToolIds: Set<string>): NavGroupDef[] {
  return SIDEBAR_NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => enabledToolIds.has(item.toolId)),
  })).filter((group) => group.items.length > 0);
}

export function getVisibleNavItems(enabledToolIds: Set<string>): NavItemDef[] {
  return getVisibleNavGroups(enabledToolIds).flatMap((g) => g.items);
}

export function isNavPathActive(pathname: string, path: string): boolean {
  if (path === "/nlp") return pathname === path;
  return pathname === path || pathname.startsWith(`${path}/`);
}
