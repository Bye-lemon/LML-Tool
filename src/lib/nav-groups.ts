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
}

export const SIDEBAR_NAV_GROUPS: NavGroupDef[] = [
  {
    key: "cloud",
    title: "云服务",
    items: [{ id: "ec2", toolId: "ec2", label: "EC2 机器", path: "/ec2" }],
  },
  {
    key: "system",
    title: "系统",
    items: [
      { id: "net-proxy", toolId: "net", label: "本地代理", path: "/net/proxy" },
      { id: "net-interface", toolId: "net", label: "网卡配置", path: "/net/interface" },
      { id: "env", toolId: "env", label: "环境变量", path: "/env" },
      { id: "ports", toolId: "ports", label: "端口管理", path: "/ports" },
    ],
  },
  {
    key: "dev",
    title: "开发",
    items: [
      { id: "toolchains-dev", toolId: "toolchains", label: "开发环境", path: "/toolchains/dev" },
      { id: "toolchains-install", toolId: "toolchains", label: "工具安装", path: "/toolchains/install" },
      { id: "toolchains-node", toolId: "toolchains", label: "Node 生态", path: "/toolchains/node" },
      { id: "toolchains-python", toolId: "toolchains", label: "Python 生态", path: "/toolchains/python" },
      { id: "toolchains-bun", toolId: "toolchains", label: "Bun 生态", path: "/toolchains/bun" },
      { id: "toolchains-git", toolId: "toolchains", label: "Git 工具链", path: "/toolchains/git" },
      { id: "mirrors", toolId: "mirrors", label: "镜像加速", path: "/mirrors" },
    ],
  },
  {
    key: "tools",
    title: "工具",
    items: [
      { id: "nav", toolId: "nav", label: "网页导航", path: "/nav" },
      { id: "pdf-viewer", toolId: "pdf-viewer", label: "PDF 注释查看器", path: "/pdf-viewer" },
      { id: "file-base64", toolId: "file-base64", label: "Base64 编解码", path: "/file-base64" },
      { id: "image-gen", toolId: "image-gen", label: "GPT-Image 生图", path: "/image-gen" },
    ],
  },
  {
    key: "visual",
    title: "视觉工具箱",
    items: [
      { id: "look-scanned", toolId: "look-scanned", label: "扫描件效果", path: "/look-scanned" },
      { id: "hsv-threshold", toolId: "hsv-threshold", label: "HSV 阈值调试", path: "/hsv-threshold" },
      { id: "image-hist", toolId: "image-hist", label: "直方图分析", path: "/image-hist" },
      { id: "threshold-contour", toolId: "threshold-contour", label: "阈值与轮廓", path: "/threshold-contour" },
      { id: "edge-canny", toolId: "edge-canny", label: "边缘 Canny", path: "/edge-canny" },
      { id: "perspective-warp", toolId: "perspective-warp", label: "透视矫正", path: "/perspective-warp" },
      { id: "color-lab", toolId: "color-lab", label: "色彩与光照", path: "/color-lab" },
      { id: "template-match", toolId: "template-match", label: "模板匹配", path: "/template-match" },
      { id: "image-diff", toolId: "image-diff", label: "图像差分", path: "/image-diff" },
      { id: "morphology", toolId: "morphology", label: "形态学实验室", path: "/morphology" },
      { id: "affine-warp", toolId: "affine-warp", label: "仿射变换", path: "/affine-warp" },
      { id: "filter-lab", toolId: "filter-lab", label: "滤波实验室", path: "/filter-lab" },
      { id: "blob-lab", toolId: "blob-lab", label: "连通域 Blob", path: "/blob-lab" },
      { id: "measure-annotate", toolId: "measure-annotate", label: "测量标注", path: "/measure-annotate" },
      { id: "hough-detect", toolId: "hough-detect", label: "Hough 检测", path: "/hough-detect" },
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
  return pathname === path || pathname.startsWith(`${path}/`);
}
