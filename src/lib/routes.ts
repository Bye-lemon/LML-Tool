import { NAV_ITEM_ROUTES } from "@/lib/nav-groups";
import type { ToolId } from "@/lib/tools";

export const ROUTES = {
  home: "/home",
  ec2: "/ec2",
  net: "/net/proxy",
  netProxy: "/net/proxy",
  netInterface: "/net/interface",
  env: "/env",
  toolchains: "/toolchains",
  toolchainsDev: "/toolchains/dev",
  toolchainsNode: "/toolchains/node",
  toolchainsPython: "/toolchains/python",
  toolchainsBun: "/toolchains/bun",
  toolchainsGit: "/toolchains/git",
  toolchainsInstall: "/toolchains/install",
  mirrors: "/mirrors",
  ports: "/ports",
  nav: "/nav",
  pdfViewer: "/pdf-viewer",
  fileBase64: "/file-base64",
  imageGen: "/image-gen",
  lookScanned: "/look-scanned",
  hsvThreshold: "/hsv-threshold",
  imageHist: "/image-hist",
  cvBench: "/cv-bench",
  thresholdContour: "/threshold-contour",
  edgeCanny: "/edge-canny",
  perspectiveWarp: "/perspective-warp",
  colorLab: "/color-lab",
  templateMatch: "/template-match",
  imageDiff: "/image-diff",
  morphology: "/morphology",
  affineWarp: "/affine-warp",
  filterLab: "/filter-lab",
  blobLab: "/blob-lab",
  measureAnnotate: "/measure-annotate",
  houghDetect: "/hough-detect",
  webcamCapture: "/webcam-capture",
  settings: "/settings",
  settingsSection: (section: string) => `/settings/${section}`,
} as const;

export const TOOL_ROUTE: Record<string, string> = {
  home: ROUTES.home,
  ec2: ROUTES.ec2,
  net: ROUTES.netProxy,
  env: ROUTES.env,
  toolchains: ROUTES.toolchains,
  mirrors: ROUTES.mirrors,
  ports: ROUTES.ports,
  nav: ROUTES.nav,
  "pdf-viewer": ROUTES.pdfViewer,
  "file-base64": ROUTES.fileBase64,
  "image-gen": ROUTES.imageGen,
  "look-scanned": ROUTES.lookScanned,
  "hsv-threshold": ROUTES.hsvThreshold,
  "image-hist": ROUTES.imageHist,
  "cv-bench": ROUTES.cvBench,
  "threshold-contour": ROUTES.thresholdContour,
  "edge-canny": ROUTES.edgeCanny,
  "perspective-warp": ROUTES.perspectiveWarp,
  "color-lab": ROUTES.colorLab,
  "template-match": ROUTES.templateMatch,
  "image-diff": ROUTES.imageDiff,
  morphology: ROUTES.morphology,
  "affine-warp": ROUTES.affineWarp,
  "filter-lab": ROUTES.filterLab,
  "blob-lab": ROUTES.blobLab,
  "measure-annotate": ROUTES.measureAnnotate,
  "hough-detect": ROUTES.houghDetect,
  "webcam-capture": ROUTES.webcamCapture,
  settings: ROUTES.settings,
};

const ROUTE_TITLES: Record<string, string> = {
  home: "Home",
  ec2: "EC2 机器",
  net: "网络",
  "net/proxy": "本地代理",
  "net/interface": "网卡配置",
  env: "环境变量",
  toolchains: "工具链",
  "toolchains/node": "Node 生态",
  "toolchains/python": "Python 生态",
  "toolchains/bun": "Bun 生态",
  "toolchains/git": "Git 工具链",
  "toolchains/dev": "开发环境",
  "toolchains/install": "工具安装",
  mirrors: "镜像加速",
  ports: "端口管理",
  nav: "网页导航",
  "pdf-viewer": "PDF 注释查看器",
  "file-base64": "Base64 编解码",
  "image-gen": "GPT-Image 生图",
  "look-scanned": "扫描件效果",
  "hsv-threshold": "HSV 阈值调试",
  "image-hist": "直方图分析",
  "cv-bench": "图像调试台",
  "threshold-contour": "阈值与轮廓",
  "edge-canny": "边缘 Canny",
  "perspective-warp": "透视矫正",
  "color-lab": "色彩与光照",
  "template-match": "模板匹配",
  "image-diff": "图像差分",
  morphology: "形态学实验室",
  "affine-warp": "仿射变换",
  "filter-lab": "滤波实验室",
  "blob-lab": "连通域 Blob",
  "measure-annotate": "测量标注",
  "hough-detect": "Hough 检测",
  "webcam-capture": "摄像头实况",
  settings: "设置",
  "settings/general": "设置 · 通用",
  "settings/mcp": "设置 · MCP",
  "settings/agent-integration": "设置 · AI 集成",
  "settings/config-backup": "设置 · 配置备份",
  "settings/activity-log": "设置 · 操作日志",
  "settings/health-check": "设置 · 健康检查",
  "settings/cli-parity": "设置 · CLI 对照",
  "settings/feature-toggle": "设置 · 功能开关",
  "settings/proxy": "设置 · 代理",
  "settings/network": "设置 · 网络",
  "settings/nav": "设置 · 网页导航",
  "settings/ec2": "设置 · EC2",
  "settings/env": "设置 · 环境变量",
  "settings/env-projects": "设置 · 环境变量项目",
  "settings/mirrors": "设置 · 镜像",
  "settings/image-gen": "设置 · GPT-Image",
  "settings/full": "设置 · 完整配置",
};

export function toolIdFromPath(pathname: string): ToolId | "settings" {
  const parts = pathname.replace(/^\/+/, "").split("/").filter(Boolean);
  const segment = parts[0] || "home";
  if (segment === "settings") return "settings";
  const map: Record<string, ToolId> = {
    home: "home",
    ec2: "ec2",
    net: "net",
    env: "env",
    toolchains: "toolchains",
    mirrors: "mirrors",
    ports: "ports",
    nav: "nav",
    "pdf-viewer": "pdf-viewer",
    "file-base64": "file-base64",
    "image-gen": "image-gen",
    "look-scanned": "look-scanned",
    "hsv-threshold": "hsv-threshold",
    "image-hist": "image-hist",
    "cv-bench": "cv-bench",
    "threshold-contour": "threshold-contour",
    "edge-canny": "edge-canny",
    "perspective-warp": "perspective-warp",
    "color-lab": "color-lab",
    "template-match": "template-match",
    "image-diff": "image-diff",
    morphology: "morphology",
    "affine-warp": "affine-warp",
    "filter-lab": "filter-lab",
    "blob-lab": "blob-lab",
    "measure-annotate": "measure-annotate",
    "hough-detect": "hough-detect",
    "webcam-capture": "webcam-capture",
  };
  return map[segment] ?? "home";
}

export function pathFromToolId(id: string): string {
  return NAV_ITEM_ROUTES[id] ?? TOOL_ROUTE[id] ?? ROUTES.home;
}

export function getRouteTitle(pathname: string): string {
  const parts = pathname.replace(/^\/+/, "").split("/").filter(Boolean);
  if (parts.length === 0) return ROUTE_TITLES.home;
  if (parts[0] === "settings" && parts[1]) {
    return ROUTE_TITLES[`settings/${parts[1]}`] ?? `设置 · ${parts[1]}`;
  }
  if (parts[0] === "toolchains" && parts[1]) {
    return ROUTE_TITLES[`toolchains/${parts[1]}`] ?? ROUTE_TITLES.toolchains;
  }
  if (parts[0] === "net" && parts[1]) {
    return ROUTE_TITLES[`net/${parts[1]}`] ?? ROUTE_TITLES.net;
  }
  return ROUTE_TITLES[parts[0]] ?? parts[0];
}

/** 启动时解析 hash 深链（Tauri 二次打开场景） */
export function readHashPath(): string | null {
  const hash = window.location.hash.replace(/^#\/?/, "");
  if (!hash || hash === "/") return null;
  return hash.startsWith("/") ? hash : `/${hash}`;
}
