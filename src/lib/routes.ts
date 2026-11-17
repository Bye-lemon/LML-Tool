import { NAV_ITEM_ROUTES, SIDEBAR_NAV_GROUPS } from "@/lib/nav-groups";
import type { ToolId } from "@/lib/tools";
import { MANAGED_ROUTE_ENTRIES, MANAGED_TOOL_ROUTES } from "./managed-tool-routes";

export const ROUTES = {
  agentTrace: "/agent-trace",
  agentSkills: "/agent/skills",
  agentHarnesses: "/agent/harnesses",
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
  toolchainsInstall: "/toolchains/install",
  dllDependencies: "/toolchains/dll-dependencies",
  podmanImages: "/assets/images",
  assetCenter: "/assets",
  modelResources: "/assets/models",
  storeApps: "/assets/store",
  materials: "/assets/materials",
  llmBenchmark: "/tools/llm-benchmark",
  decisionLab: "/tools/decision-lab",
  mirrors: "/mirrors",
  ports: MANAGED_TOOL_ROUTES.ports.path,
  ssh: MANAGED_TOOL_ROUTES.ssh.path,
  nav: MANAGED_TOOL_ROUTES.nav.path,
  pdfViewer: MANAGED_TOOL_ROUTES.pdfViewer.path,
  parquetViewer: MANAGED_TOOL_ROUTES.parquetViewer.path,
  fileBase64: MANAGED_TOOL_ROUTES.fileBase64.path,
  codeStats: MANAGED_TOOL_ROUTES.codeStats.path,
  fontLab: "/font-lab",
  imageGen: MANAGED_TOOL_ROUTES.imageGen.path,
  lookScanned: "/look-scanned",
  analytics: "/analytics",
  cvBench: "/cv-bench",
  colorLab: "/color-lab",
  colorHsv: "/color-lab/hsv",
  colorAdjust: "/color-lab/adjust",
  templateMatch: "/template-match",
  imageDiff: "/image-diff",
  morphology: "/morphology",
  filterLab: "/filter-lab",
  geom: "/geom",
  geomResize: "/geom/resize",
  geomReshape: "/geom/reshape",
  geomAffine: "/geom/affine",
  geomPerspective: "/geom/perspective",
  segment: "/segment",
  segmentThreshold: "/segment/threshold",
  segmentCanny: "/segment/canny",
  segmentHough: "/segment/hough",
  detect: "/detect",
  detectBlob: "/detect/blob",
  detectMeasure: "/detect/measure",
  webcamCapture: "/webcam-capture",
  settings: "/settings",
  settingsSection: (section: string) => `/settings/${section}`,
} as const;

export const TOOL_ROUTE: Record<string, string> = {
  minimax: "/minimax/transcribe",
  "agent-trace": ROUTES.agentTrace,
  "agent-skills": ROUTES.agentSkills,
  "agent-harnesses": ROUTES.agentHarnesses,
  home: ROUTES.home,
  nlp: ROUTES.nlp,
  ec2: ROUTES.ec2,
  net: ROUTES.netProxy,
  env: ROUTES.env,
  toolchains: ROUTES.toolchains,
  mirrors: ROUTES.mirrors,
  ports: ROUTES.ports,
  "ssh-config": ROUTES.ssh,
  nav: ROUTES.nav,
  "pdf-viewer": ROUTES.pdfViewer,
  "dll-dependencies": ROUTES.dllDependencies,
  "parquet-viewer": ROUTES.parquetViewer,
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
  settings: ROUTES.settings,
};

const ROUTE_TITLES: Record<string, string> = {
  minimax: "MMX 工具箱",
  "minimax/chat": "MiniMax · 对话",
  "minimax/smart-input": "智能输入法",
  "minimax/transcribe": "MiniMax · 语音转录",
  "minimax/synthesize": "MiniMax · 语音合成",
  "minimax/subscription": "MiniMax · 订阅状态",
  "agent-trace": "会话分析",
  "agent-trace/codex": "会话分析",
  "agent/skills": "Skill 管理",
  "agent/harnesses": "Harness 配置",
  ...Object.fromEntries(MANAGED_ROUTE_ENTRIES.map((entry) => [entry.path.slice(1), entry.label])),
  home: "Home",
  ec2: "EC2 机器",
  net: "网络",
  toolchains: "工具链",
  "toolchains/dev": "环境诊断",
  "toolchains/install": "工具管理",
  "toolchains/dll-dependencies": "DLL 依赖分析",
  "toolchains/podman": "容器镜像",
  assets: "资产中心",
  "assets/models": "模型仓库",
  "assets/images": "容器镜像",
  "assets/store": "商店软件",
  "assets/materials": "素材搜索",
  "tools/model-resources": "资产中心",
  "tools/llm-benchmark": "接口压测",
  "tools/decision-lab": "决策模型试验台",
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
  "settings/ai": "设置 · AI 与集成",
  "settings/data": "设置 · 数据与存储",
  "settings/backup": "设置 · 备份与恢复",
  "settings/diagnostics": "设置 · 诊断与日志",
  "settings/about": "设置 · 关于与更新",
  "ec2/manage": "EC2 · 租户与实例管理",
  "nav/manage": "网页导航 · 链接与分组",
  "nav/sync": "网页导航 · 在线同步",
  "env/projects": "环境变量 · 项目管理",
  "env/profiles": "环境变量 · Profile 管理",
  "net/interface/manage": "网卡配置 · 网络方案管理",
  "net/proxy/manage": "本地代理 · 代理与排除规则",
};

const ROOT_TOOL_IDS = Object.entries(TOOL_ROUTE)
  .sort(([, left], [, right]) => left.split("/").filter(Boolean).length - right.split("/").filter(Boolean).length)
  .reduce<Record<string, ToolId | "settings">>((ids, [id, path]) => {
    const segment = path.split("/").find(Boolean);
    if (segment && !ids[segment]) ids[segment] = id as ToolId | "settings";
    return ids;
  }, {});

export function toolIdFromPath(pathname: string): ToolId | "settings" {
  if (pathname === "/assets" || pathname.startsWith("/assets/")) return "toolchains";
  if (pathname === ROUTES.modelResources || pathname === "/tools/model-resources" || pathname === ROUTES.llmBenchmark)
    return "toolchains";
  const navOwner = SIDEBAR_NAV_GROUPS.flatMap((group) => group.items)
    .filter((item) => pathname === item.path || pathname.startsWith(`${item.path}/`))
    .sort((left, right) => right.path.length - left.path.length)[0];
  if (navOwner) return navOwner.toolId;
  return ROOT_TOOL_IDS[pathname.split("/").find(Boolean) ?? "home"] ?? "home";
}

export function pathFromToolId(id: string): string {
  if (id === "assets") return ROUTES.assetCenter;
  if (id === "model-resources") return ROUTES.modelResources;
  if (id === "podman-images") return ROUTES.podmanImages;
  return NAV_ITEM_ROUTES[id] ?? TOOL_ROUTE[id] ?? ROUTES.home;
}

export function getRouteTitle(pathname: string): string {
  const parts = pathname.replace(/^\/+/, "").split("/").filter(Boolean);
  if (parts.length === 0) return ROUTE_TITLES.home;
  const exactTitle = ROUTE_TITLES[parts.join("/")];
  if (exactTitle) return exactTitle;
  if (parts[0] === "settings" && parts[1]) {
    return ROUTE_TITLES[`settings/${parts[1]}`] ?? `设置 · ${parts[1]}`;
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
