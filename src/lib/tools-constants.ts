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
  | "agent-trace"
  | "home"
  | "ec2"
  | "net"
  | "env"
  | "toolchains"
  | "mirrors"
  | "ports"
  | "nav"
  | "pdf-viewer"
  | "nlp"
  | "file-base64"
  | "code-stats"
  | "font-lab"
  | "image-gen"
  | "look-scanned"
  | "color-lab"
  | "analytics-lab"
  | "cv-bench"
  | "segment-lab"
  | "geom-lab"
  | "template-match"
  | "image-diff"
  | "morphology"
  | "filter-lab"
  | "detect-lab"
  | "webcam-capture"
  | "settings";

export interface ToolDef {
  id: ToolId | string;

  label: string;

  tags?: string[];

  desc?: string;

  disabled?: boolean;
}

export const TOOLS: ToolDef[] = [
  {
    id: "agent-trace",
    label: "Agent 分析",
    tags: ["Codex", "WorkBuddy", "AI4SE", "DSH", "Trace", "Token", "开发"],
    desc: "多应用会话轨迹、工具调用、上下文与 Token 成本分析",
  },
  {
    id: "font-lab",
    label: "字体排版实验室",
    tags: ["视觉", "字体", "CJK", "Typography", "Pillow", "OpenCV"],
    desc: "字体字符覆盖与度量、CJK 西文混排对齐、字面预览与 Pillow 脚本导出",
  },
  {
    id: "nlp",
    label: "NLP 工具箱",
    tags: ["NLP", "AI", "Tokenizer", "Embedding", "向量检索", "Unicode", "Parquet", "Regex"],
    desc: "单样本与数据集分析：分词效率、文本回归与重叠、模式评测、Unicode 诊断",
  },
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
    tags: ["开发", "Node", "Python", "Bun", "Git", "Rust", "Go"],
    desc: "开发环境诊断、安装实例与版本管理，操作预览、执行日志和结果验证",
  },

  {
    id: "mirrors",
    label: "软件源与下载",
    tags: ["开发", "镜像"],
    desc: "软件源溯源、下载地址测试、单层配置预览与备份恢复",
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
    id: "code-stats",
    label: "代码量统计",
    tags: ["开发", "代码", "tokei", "统计"],
    desc: "按语言与文件统计代码、注释和空白行，查看分布图与明细表",
  },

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
    id: "color-lab",
    label: "色彩实验室",
    tags: ["视觉", "图片", "颜色"],
    desc: "HSV 阈值与 RGB/HSV/Lab 通道、CLAHE/伽马等色彩光照调参",
  },

  {
    id: "analytics-lab",
    label: "分析学实验室",
    tags: ["视觉", "图片", "分析"],
    desc: "直方图、统计、剖面、ROI、色彩、频域与质量分析",
  },

  {
    id: "segment-lab",
    label: "分割与边缘",
    tags: ["视觉", "图片", "分割"],
    desc: "阈值轮廓、Canny 边缘与 Hough 直线/圆检测",
  },

  {
    id: "geom-lab",
    label: "几何变换",
    tags: ["视觉", "图片", "几何"],
    desc: "Resize / Reshape / 仿射 / 透视矫正",
  },

  {
    id: "morphology",
    label: "形态学实验室",
    tags: ["视觉", "图片", "OpenCV"],
    desc: "腐蚀/膨胀/开闭/梯度/顶帽等形态学调参与导出",
  },

  {
    id: "filter-lab",
    label: "滤波实验室",
    tags: ["视觉", "图片", "滤波"],
    desc: "盒式/高斯/中值/双边/锐化滤波对比预览",
  },

  {
    id: "detect-lab",
    label: "检测测量",
    tags: ["视觉", "图片", "测量"],
    desc: "连通域 Blob 过滤与像素比例测量标注",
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

  {
    id: "webcam-capture",
    label: "摄像头实况",
    tags: ["视觉", "图片", "采集"],
    desc: "摄像头预览、冻结帧与 PNG 导出",
  },

  {
    id: "cv-bench",
    label: "图像调试台",
    tags: ["视觉", "图片", "OpenCV"],
    desc: "多图浏览与白名单算子管线：HSV、形态学、距离变换等",
  },
];

/** Old flat tool ids → hub tool id (feature-toggle / pin migration). */
export const LEGACY_TOOL_ID_TO_HUB: Record<string, ToolId> = {
  "hsv-threshold": "color-lab",
  "image-hist": "analytics-lab",
  "threshold-contour": "segment-lab",
  "edge-canny": "segment-lab",
  "hough-detect": "segment-lab",
  "perspective-warp": "geom-lab",
  "affine-warp": "geom-lab",
  resize: "geom-lab",
  reshape: "geom-lab",
  "blob-lab": "detect-lab",
  "measure-annotate": "detect-lab",
};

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
