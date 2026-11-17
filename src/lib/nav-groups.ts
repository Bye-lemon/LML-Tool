import type { ToolId } from "@/lib/tools-constants";

export interface NavItemDef {
  id: string;
  toolId: ToolId;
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
    key: "minimax",
    title: "MMX 工具箱",
    keepGroup: true,
    items: [
      { id: "minimax-chat", toolId: "minimax", label: "对话", path: "/minimax/chat" },
      { id: "smart-input", toolId: "minimax", label: "智能输入法", path: "/minimax/smart-input" },
      { id: "minimax-transcribe", toolId: "minimax", label: "语音转录", path: "/minimax/transcribe" },
      { id: "minimax-synthesize", toolId: "minimax", label: "语音合成", path: "/minimax/synthesize" },
      { id: "minimax-subscription", toolId: "minimax", label: "订阅状态", path: "/minimax/subscription" },
    ],
  },
  {
    key: "assets",
    title: "资产中心",
    keepGroup: true,
    items: [
      { id: "assets-models", toolId: "toolchains", label: "模型仓库", path: "/assets/models" },
      { id: "assets-images", toolId: "toolchains", label: "容器镜像", path: "/assets/images" },
      { id: "assets-store", toolId: "toolchains", label: "商店软件", path: "/assets/store" },
      { id: "assets-materials", toolId: "toolchains", label: "素材搜索", path: "/assets/materials" },
    ],
  },
  {
    key: "agent-trace",
    title: "Agent 管理",
    items: [
      { id: "agent-trace", toolId: "agent-trace", label: "会话分析", path: "/agent-trace" },
      { id: "agent-skills", toolId: "agent-skills", label: "Skill 管理", path: "/agent/skills" },
      { id: "agent-harnesses", toolId: "agent-harnesses", label: "Harness 配置", path: "/agent/harnesses" },
    ],
  },
  {
    key: "cloud",
    title: "云服务管理",
    keepGroup: true,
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
      { id: "ssh-config", toolId: "ssh-config", label: "SSH 配置", path: "/ssh" },
    ],
  },
  {
    key: "dev",
    title: "开发",
    items: [
      { id: "toolchains-dev", toolId: "toolchains", label: "环境诊断", path: "/toolchains/dev" },
      { id: "toolchains-install", toolId: "toolchains", label: "工具管理", path: "/toolchains/install" },
      { id: "dll-dependencies", toolId: "toolchains", label: "DLL 依赖分析", path: "/toolchains/dll-dependencies" },
      { id: "llm-benchmark", toolId: "toolchains", label: "接口压测", path: "/tools/llm-benchmark" },
      { id: "decision-lab", toolId: "toolchains", label: "决策模型试验台", path: "/tools/decision-lab" },
      { id: "mirrors", toolId: "mirrors", label: "软件源与下载", path: "/mirrors" },
    ],
  },
  {
    key: "tools",
    title: "工具",
    items: [
      { id: "nav", toolId: "nav", label: "网页导航", path: "/nav" },
      { id: "pdf-viewer", toolId: "pdf-viewer", label: "PDF 注释查看器", path: "/pdf-viewer" },
      { id: "parquet-viewer", toolId: "parquet-viewer", label: "Parquet 查看器", path: "/parquet-viewer" },
      { id: "file-base64", toolId: "file-base64", label: "Base64 编解码", path: "/file-base64" },
      { id: "code-stats", toolId: "code-stats", label: "代码量统计", path: "/code-stats" },
      { id: "image-gen", toolId: "image-gen", label: "GPT-Image 生图", path: "/image-gen" },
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

export function isNavPathActive(pathname: string, path: string): boolean {
  if (path === "/nlp") return pathname === path;
  return pathname === path || pathname.startsWith(`${path}/`);
}
