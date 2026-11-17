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
  | "minimax"
  | "agent-trace"
  | "agent-skills"
  | "agent-harnesses"
  | "home"
  | "ec2"
  | "net"
  | "env"
  | "toolchains"
  | "mirrors"
  | "ports"
  | "ssh-config"
  | "nav"
  | "pdf-viewer"
  | "parquet-viewer"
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
    id: "minimax",
    label: "MMX 工具箱",
    tags: ["智能输入法", "Alt", "语音", "转录", "配音", "订阅", "mmx"],
    desc: "语音输入、转录音频、生成配音，并查看 MiniMax 订阅配额",
  },
  {
    id: "agent-trace",
    label: "会话分析",
    tags: ["Codex", "WorkBuddy", "AI4SE", "DSH", "Trace", "Token", "开发"],
    desc: "查看会话记录、工具调用、Token 用量和估算费用",
  },
  {
    id: "agent-skills",
    label: "Skill 管理",
    tags: ["Agent", "Skill", "仓库", "分发", "校验"],
    desc: "管理本机技能仓库，校验内容并分发到各智能体的技能目录",
  },
  {
    id: "agent-harnesses",
    label: "Harness 配置",
    tags: ["Agent", "Harness", "Codex", "Claude", "OpenCode", "路径"],
    desc: "查看本机 AI 编程工具的安装状态、路径与版本，并覆盖探测路径",
  },
  {
    id: "font-lab",
    label: "字体排版实验室",
    tags: ["视觉", "字体", "CJK", "Typography", "Pillow", "OpenCV"],
    desc: "查看字体字符覆盖和度量，检查中西文混排，并导出预览或 Pillow 脚本",
  },
  {
    id: "nlp",
    label: "NLP 工具箱",
    tags: ["NLP", "AI", "Tokenizer", "Embedding", "向量检索", "Unicode", "Parquet", "Regex"],
    desc: "比较分词结果、评测文本生成、检查 Unicode 和向量检索数据",
  },
  { id: "home", label: "Home" },

  { id: "ec2", label: "EC2 机器", tags: ["云服务", "AWS"], desc: "查看 EC2 实例状态，并执行开机、关机和重启" },

  {
    id: "net",
    label: "网络",
    tags: ["系统", "网络"],
    desc: "设置 Windows 系统代理和网卡 IP 地址",
  },

  {
    id: "env",
    label: "环境变量",
    tags: ["开发", "系统"],
    desc: "管理 NPM、PIP、UV、Rustup、OpenAI 等用户环境变量",
  },

  {
    id: "toolchains",
    label: "工具链",
    tags: ["开发", "Node", "Python", "Bun", "Git", "Rust", "Go"],
    desc: "检查开发工具的路径和版本，并管理安装实例",
  },

  {
    id: "mirrors",
    label: "软件源与下载",
    tags: ["开发", "镜像"],
    desc: "检查软件下载源和地址，并预览或恢复相关设置",
  },

  {
    id: "ports",
    label: "端口管理",
    tags: ["系统", "网络"],
    desc: "查看监听端口和占用进程，结束占用端口的进程",
  },

  {
    id: "ssh-config",
    label: "SSH 配置",
    tags: ["系统", "SSH", "远程", "配置"],
    desc: "管理 ~/.ssh/config 的主机条目，保留注释并自动备份",
  },

  { id: "nav", label: "网页导航", tags: ["导航", "链接"], desc: "按分组管理常用网址，点击即可打开" },

  { id: "pdf-viewer", label: "PDF 注释查看器", tags: ["文档", "PDF"], desc: "查看 PDF 注释和批注" },

  {
    id: "parquet-viewer",
    label: "Parquet 查看器",
    tags: ["数据", "Parquet", "列式存储"],
    desc: "查看 Parquet 文件布局、Schema、行组和数据记录",
  },

  {
    id: "file-base64",
    label: "Base64 编解码",
    tags: ["编码", "工具"],
    desc: "在文件和 Base64 文本间转换，可设置 MIME 前缀",
  },

  {
    id: "code-stats",
    label: "代码量统计",
    tags: ["开发", "代码", "tokei", "统计"],
    desc: "按语言和文件查看代码、注释及空白行统计",
  },

  {
    id: "image-gen",
    label: "GPT-Image 生图",
    tags: ["AI", "图片"],
    desc: "使用 GPT-Image-2 生成或编辑图片，并批量下载结果",
  },

  {
    id: "look-scanned",
    label: "扫描件效果",
    tags: ["视觉", "PDF", "图片"],
    desc: "调整 PDF 或图片的倾斜、纸色、噪点和模糊效果",
  },

  {
    id: "color-lab",
    label: "色彩实验室",
    tags: ["视觉", "图片", "颜色"],
    desc: "调整 HSV 阈值、色彩通道和光照效果",
  },

  {
    id: "analytics-lab",
    label: "分析学实验室",
    tags: ["视觉", "图片", "分析"],
    desc: "查看图像直方图、像素剖面、ROI、频域和质量指标",
  },

  {
    id: "segment-lab",
    label: "分割与边缘",
    tags: ["视觉", "图片", "分割"],
    desc: "用阈值、Canny 和 Hough 检测轮廓、边缘、直线和圆",
  },

  {
    id: "geom-lab",
    label: "几何变换",
    tags: ["视觉", "图片", "几何"],
    desc: "缩放、重塑、仿射变换和透视校正图像",
  },

  {
    id: "morphology",
    label: "形态学实验室",
    tags: ["视觉", "图片", "OpenCV"],
    desc: "调整腐蚀、膨胀、开闭运算、形态学梯度和顶帽效果",
  },

  {
    id: "filter-lab",
    label: "滤波实验室",
    tags: ["视觉", "图片", "滤波"],
    desc: "比较盒式、高斯、中值、双边和锐化滤波结果",
  },

  {
    id: "detect-lab",
    label: "检测测量",
    tags: ["视觉", "图片", "测量"],
    desc: "筛选连通区域，并标注像素比例和尺寸",
  },

  {
    id: "template-match",
    label: "模板匹配",
    tags: ["视觉", "图片", "匹配"],
    desc: "用模板查找图像区域，查看多尺度结果和匹配热力图",
  },

  {
    id: "image-diff",
    label: "图像差分",
    tags: ["视觉", "图片", "比对"],
    desc: "比较两张图像的像素差异、阈值掩码和 SSIM",
  },

  {
    id: "webcam-capture",
    label: "摄像头实况",
    tags: ["视觉", "图片", "采集"],
    desc: "预览摄像头画面，冻结帧并导出 PNG",
  },

  {
    id: "cv-bench",
    label: "图像调试台",
    tags: ["视觉", "图片", "OpenCV"],
    desc: "浏览多张图像，组合 HSV、形态学和距离变换等算子",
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
