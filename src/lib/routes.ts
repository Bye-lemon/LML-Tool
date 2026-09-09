import { MANAGED_ROUTE_ENTRIES, MANAGED_TOOL_ROUTES } from "./managed-tool-routes";
import { NAV_ITEM_ROUTES } from "@/lib/nav-groups";
import type { ToolId } from "@/lib/tools";

export const ROUTES = {
  home: "/home",
  nlp: "/nlp",
  nlpEmbedding: "/nlp/embedding",
  ec2: MANAGED_TOOL_ROUTES.ec2.path,
  net: MANAGED_TOOL_ROUTES.netProxy.path,
  netProxy: MANAGED_TOOL_ROUTES.netProxy.path,
  netInterface: MANAGED_TOOL_ROUTES.netInterface.path,
  env: MANAGED_TOOL_ROUTES.env.path,
  toolchains: "/toolchains",
  toolchainsDev: "/toolchains/dev",
  toolchainsNode: "/toolchains/node",
  toolchainsPython: "/toolchains/python",
  toolchainsBun: "/toolchains/bun",
  toolchainsGit: "/toolchains/git",
  toolchainsInstall: "/toolchains/install",
  mirrors: "/mirrors",
  ports: MANAGED_TOOL_ROUTES.ports.path,
  nav: MANAGED_TOOL_ROUTES.nav.path,
  pdfViewer: MANAGED_TOOL_ROUTES.pdfViewer.path,
  fileBase64: MANAGED_TOOL_ROUTES.fileBase64.path,
  codeStats: MANAGED_TOOL_ROUTES.codeStats.path,
  fontLab: "/font-lab",
  imageGen: MANAGED_TOOL_ROUTES.imageGen.path,
  lookScanned: "/look-scanned",
  /** @deprecated use colorHsv */
  hsvThreshold: "/color-lab/hsv",
  /** @deprecated use analytics */
  imageHist: "/analytics",
  analytics: "/analytics",
  cvBench: "/cv-bench",
  /** @deprecated use segmentThreshold */
  thresholdContour: "/segment/threshold",
  /** @deprecated use segmentCanny */
  edgeCanny: "/segment/canny",
  /** @deprecated use geomPerspective */
  perspectiveWarp: "/geom/perspective",
  colorLab: "/color-lab",
  colorHsv: "/color-lab/hsv",
  colorAdjust: "/color-lab/adjust",
  templateMatch: "/template-match",
  imageDiff: "/image-diff",
  morphology: "/morphology",
  /** @deprecated use geomAffine */
  affineWarp: "/geom/affine",
  filterLab: "/filter-lab",
  geom: "/geom",
  geomResize: "/geom/resize",
  geomReshape: "/geom/reshape",
  geomAffine: "/geom/affine",
  geomPerspective: "/geom/perspective",
  /** @deprecated use geomResize */
  resize: "/geom/resize",
  /** @deprecated use geomReshape */
  reshape: "/geom/reshape",
  segment: "/segment",
  segmentThreshold: "/segment/threshold",
  segmentCanny: "/segment/canny",
  segmentHough: "/segment/hough",
  detect: "/detect",
  detectBlob: "/detect/blob",
  detectMeasure: "/detect/measure",
  /** @deprecated use detectBlob */
  blobLab: "/detect/blob",
  /** @deprecated use detectMeasure */
  measureAnnotate: "/detect/measure",
  /** @deprecated use segmentHough */
  houghDetect: "/segment/hough",
  webcamCapture: "/webcam-capture",
  settings: "/settings",
  settingsSection: (section: string) => `/settings/${section}`,
} as const;

export const TOOL_ROUTE: Record<string, string> = {
  home: ROUTES.home,
  nlp: ROUTES.nlp,
  ec2: ROUTES.ec2,
  net: ROUTES.netProxy,
  env: ROUTES.env,
  toolchains: ROUTES.toolchains,
  mirrors: ROUTES.mirrors,
  ports: ROUTES.ports,
  nav: ROUTES.nav,
  "pdf-viewer": ROUTES.pdfViewer,
  "file-base64": ROUTES.fileBase64,
  "code-stats": ROUTES.codeStats,
  "font-lab": ROUTES.fontLab,
  "image-gen": ROUTES.imageGen,
  "look-scanned": ROUTES.lookScanned,
  "color-lab": ROUTES.colorLab,
  "analytics-lab": ROUTES.analytics,
  "cv-bench": ROUTES.cvBench,
  "geom-lab": ROUTES.geom,
  "segment-lab": ROUTES.segment,
  "detect-lab": ROUTES.detect,
  "template-match": ROUTES.templateMatch,
  "image-diff": ROUTES.imageDiff,
  morphology: ROUTES.morphology,
  "filter-lab": ROUTES.filterLab,
  "webcam-capture": ROUTES.webcamCapture,
  // legacy tool ids → hub paths
  "hsv-threshold": ROUTES.colorHsv,
  "image-hist": ROUTES.analytics,
  "threshold-contour": ROUTES.segmentThreshold,
  "edge-canny": ROUTES.segmentCanny,
  "perspective-warp": ROUTES.geomPerspective,
  "affine-warp": ROUTES.geomAffine,
  resize: ROUTES.geomResize,
  reshape: ROUTES.geomReshape,
  "blob-lab": ROUTES.detectBlob,
  "measure-annotate": ROUTES.detectMeasure,
  "hough-detect": ROUTES.segmentHough,
  settings: ROUTES.settings,
};

const ROUTE_TITLES: Record<string, string> = {
  ...Object.fromEntries(MANAGED_ROUTE_ENTRIES.map((entry) => [entry.path.slice(1), entry.label])),
  home: "Home",
  ec2: "EC2 机器",
  net: "网络",
  toolchains: "工具链",
  "toolchains/node": "Node 生态",
  "toolchains/python": "Python 生态",
  "toolchains/bun": "Bun 生态",
  "toolchains/git": "Git 工具链",
  "toolchains/dev": "环境诊断",
  "toolchains/install": "工具管理",
  mirrors: "软件源与下载",
  nlp: "分词实验室",
  "nlp/unicode": "Unicode 检查",
  "nlp/datasets": "数据集实验室",
  "nlp/diff": "文本对比实验室",
  "nlp/embedding": "Embedding 实验室",
  "nlp/regex": "正则实验室",
  "font-lab": "字体排版实验室",
  "look-scanned": "扫描件效果",
  "color-lab": "色彩实验室",
  "color-lab/hsv": "色彩实验室 · HSV",
  "color-lab/adjust": "色彩实验室 · 色彩与光照",
  analytics: "分析学实验室",
  "cv-bench": "图像调试台",
  geom: "几何变换",
  "geom/resize": "几何变换 · Resize",
  "geom/reshape": "几何变换 · Reshape",
  "geom/affine": "几何变换 · 仿射",
  "geom/perspective": "几何变换 · 透视",
  segment: "分割与边缘",
  "segment/threshold": "分割与边缘 · 阈值轮廓",
  "segment/canny": "分割与边缘 · Canny",
  "segment/hough": "分割与边缘 · Hough",
  detect: "检测测量",
  "detect/blob": "检测测量 · Blob",
  "detect/measure": "检测测量 · 测量",
  "template-match": "模板匹配",
  "image-diff": "图像差分",
  morphology: "形态学实验室",
  "filter-lab": "滤波实验室",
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
  "settings/nlp-cache": "设置 · NLP 缓存",
  "settings/network-proxy": "设置 · 网络代理",
  "settings/full": "设置 · 完整配置",
};

export function toolIdFromPath(pathname: string): ToolId | "settings" {
  const parts = pathname.replace(/^\/+/, "").split("/").filter(Boolean);
  const segment = parts[0] || "home";
  if (segment === "settings") return "settings";
  const map: Record<string, ToolId> = {
    ...Object.fromEntries(MANAGED_ROUTE_ENTRIES.map((entry) => [entry.path.split("/")[1], entry.toolId])),
    home: "home",
    ec2: "ec2",
    toolchains: "toolchains",
    mirrors: "mirrors",
    nlp: "nlp",
    "font-lab": "font-lab",
    "look-scanned": "look-scanned",
    "color-lab": "color-lab",
    analytics: "analytics-lab",
    "cv-bench": "cv-bench",
    geom: "geom-lab",
    segment: "segment-lab",
    detect: "detect-lab",
    "template-match": "template-match",
    "image-diff": "image-diff",
    morphology: "morphology",
    "filter-lab": "filter-lab",
    "webcam-capture": "webcam-capture",
    // legacy flat paths (before redirect)
    "hsv-threshold": "color-lab",
    "image-hist": "analytics-lab",
    "threshold-contour": "segment-lab",
    "edge-canny": "segment-lab",
    "perspective-warp": "geom-lab",
    "affine-warp": "geom-lab",
    resize: "geom-lab",
    reshape: "geom-lab",
    "blob-lab": "detect-lab",
    "measure-annotate": "detect-lab",
    "hough-detect": "segment-lab",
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
  if (parts.length >= 2) {
    const nested = `${parts[0]}/${parts[1]}`;
    if (ROUTE_TITLES[nested]) return ROUTE_TITLES[nested];
  }
  return ROUTE_TITLES[parts[0]] ?? parts[0];
}

/** 启动时解析 hash 深链（Tauri 二次打开场景） */
export function readHashPath(): string | null {
  const hash = window.location.hash.replace(/^#\/?/, "");
  if (!hash || hash === "/") return null;
  return hash.startsWith("/") ? hash : `/${hash}`;
}
