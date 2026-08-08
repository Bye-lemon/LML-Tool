export const THEME_KEY = "lml-tool-theme";

export const ENABLED_TOOLS_KEY = "lml-tool-enabled-tools";

export const SIDEBAR_EXPANDED_KEY = "lml-tool-sidebar-expanded";

export const SIDEBAR_GROUPS_KEY = "lml-tool-sidebar-groups-expanded";

export const CONFIG_FEATURE_TO_TOOL_IDS: Record<string, string[]> = {
  ec2: ["ec2"],

  nav: ["nav"],

  network: ["net"],

  proxy: ["net"],

  env: ["env"],

  mirrors: ["mirrors"],

  "image-gen": ["image-gen"],

  ports: ["ports"],

  toolchains: ["toolchains"],
};

export type ToolId =
  | "home"
  | "ec2"
  | "net"
  | "env"
  | "toolchains"
  | "mirrors"
  | "ports"
  | "nav"
  | "pdf-viewer"
  | "file-base64"
  | "image-gen"
  | "look-scanned"
  | "hsv-threshold"
  | "image-hist"
  | "cv-bench"
  | "threshold-contour"
  | "edge-canny"
  | "perspective-warp"
  | "color-lab"
  | "template-match"
  | "image-diff"
  | "settings";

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

  {
    id: "net",
    label: "网络",
    tags: ["系统", "网络"],
    desc: "本地系统代理与网卡 IP 配置（DHCP / 静态）",
  },

  {
    id: "env",
    label: "环境变量",
    tags: ["开发", "系统"],
    desc: "管理 NPM/PIP/UV/Rustup/OpenAI 等用户级环境变量 profile",
  },

  {
    id: "toolchains",
    label: "工具链",
    tags: ["开发", "Node", "Python", "Bun", "Git"],
    desc: "检测 Node / Python / Bun / Git 生态工具版本、registry 与配置",
  },

  {
    id: "mirrors",
    label: "镜像加速",
    tags: ["开发", "镜像"],
    desc: "跨生态镜像聚合、preset 应用与配置文件备份恢复",
  },

  {
    id: "ports",
    label: "端口管理",
    tags: ["系统", "网络"],
    desc: "查看本地监听端口、按端口查询占用、结束占用进程",
  },

  { id: "nav", label: "网页导航", tags: ["导航", "链接"], desc: "分组管理常用链接，一键打开" },

  { id: "pdf-viewer", label: "PDF 注释查看器", tags: ["文档", "PDF"], desc: "查看 PDF 中的注释与批注" },

  { id: "file-base64", label: "Base64 编解码", tags: ["编码", "工具"], desc: "文件与 Base64 互转，可选 MIME 前缀" },

  {
    id: "image-gen",
    label: "GPT-Image 生图",
    tags: ["AI", "图片"],
    desc: "调用 GPT-Image-2 生成或编辑图片，支持多服务与批量下载",
  },

  {
    id: "look-scanned",
    label: "扫描件效果",
    tags: ["视觉", "PDF", "图片"],
    desc: "把 PDF 或图片做成扫描件外观：倾斜、噪点、纸色、模糊等",
  },

  {
    id: "hsv-threshold",
    label: "HSV 阈值调试",
    tags: ["视觉", "图片", "OpenCV"],
    desc: "OpenCV 风格 HSV inRange 掩码调试，支持颜色预设与 JSON",
  },

  {
    id: "image-hist",
    label: "直方图分析",
    tags: ["视觉", "图片"],
    desc: "查看图像 R/G/B 与灰度通道直方图",
  },

  {
    id: "cv-bench",
    label: "图像调试台",
    tags: ["视觉", "图片", "OpenCV"],
    desc: "多图浏览与白名单算子管线：HSV、形态学、距离变换等",
  },

  {
    id: "threshold-contour",
    label: "阈值与轮廓",
    tags: ["视觉", "图片", "分割"],
    desc: "全局/Otsu/自适应阈值，连通域与轮廓测量",
  },

  {
    id: "edge-canny",
    label: "边缘 Canny",
    tags: ["视觉", "图片", "边缘"],
    desc: "Canny 双阈值与模糊调参，Sobel 幅值预览",
  },

  {
    id: "perspective-warp",
    label: "透视矫正",
    tags: ["视觉", "图片", "几何"],
    desc: "四点拉直文档或平面，导出矫正图与坐标",
  },

  {
    id: "color-lab",
    label: "色彩与光照",
    tags: ["视觉", "图片", "颜色"],
    desc: "RGB/HSV/Lab/YCrCb 通道拆分与 CLAHE/伽马增强",
  },

  {
    id: "template-match",
    label: "模板匹配",
    tags: ["视觉", "图片", "匹配"],
    desc: "归一化模板匹配、多尺度与热力图",
  },

  {
    id: "image-diff",
    label: "图像差分",
    tags: ["视觉", "图片", "比对"],
    desc: "绝对差分、阈值掩码与 SSIM 质量图",
  },
];

export type ThemeMode = "light" | "dark" | "system";

export function getThemeMode(): ThemeMode {
  const saved = localStorage.getItem(THEME_KEY);

  return saved === "dark" || saved === "light" ? saved : "system";
}

export function isTauriRuntime() {
  return (
    typeof window !== "undefined" && !!(window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
  );
}
