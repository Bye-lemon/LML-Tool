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
  | "smart-input"
  | "home"
  | "ec2"
  | "net"
  | "env"
  | "scenarios"
  | "toolchains"
  | "mirrors"
  | "ports"
  | "ssh-config"
  | "port-forward"
  | "nav"
  | "pdf-viewer"
  | "proxy-convert"
  | "nlp"
  | "file-base64"
  | "doc-lint"
  | "code-stats"
  | "dsh-plugins"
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
    id: "smart-input",
    label: "智能输入法",
    tags: ["智能输入法", "Alt", "语音", "转录", "DeepSeek"],
    desc: "按住左 Alt 录音，松开转写并按需整理，结果写入当前焦点",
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
    id: "scenarios",
    label: "情景模式",
    tags: ["系统", "情景", "模式", "环境"],
    desc: "把环境变量、镜像源、代理和网络配置打包成一组，切换时一起生效",
  },

  {
    id: "toolchains",
    label: "开发环境",
    tags: ["开发", "Node", "Python", "Bun", "Git", "Rust", "Go", "镜像"],
    desc: "一处查看开发工具与下载源的状态，并执行安装、切换版本或修改软件源",
  },

  {
    id: "dsh-plugins",
    label: "DSH 插件更新",
    tags: ["开发", "插件", "DSH", "DeepSeek Harness", "pnpm", "版本"],
    desc: "检查 DSH profile 第三方插件的版本，预演后安装，安装前自动创建可回滚快照",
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

  {
    id: "port-forward",
    label: "端口转发",
    tags: ["系统", "SSH", "转发"],
    desc: "把服务器端口接到本机（-L）或把本机端口挂到服务器（-R），支持临时隧道与随应用启动",
  },

  { id: "nav", label: "网页导航", tags: ["导航", "链接"], desc: "按分组管理常用网址，点击即可打开" },

  { id: "pdf-viewer", label: "PDF 注释查看器", tags: ["文档", "PDF"], desc: "查看 PDF 注释和批注" },

  {
    id: "proxy-convert",
    label: "获取与加速",
    tags: ["代理", "加速", "GitHub", "Docker", "SourceForge", "微软商店", "Store", "gh-proxy", "镜像", "下载", "收藏"],
    desc: "统一获取与加速 GitHub、Docker、SourceForge 与微软商店资源，并管理统一的关注收藏与更新检查",
  },

  {
    id: "file-base64",
    label: "Base64 编解码",
    tags: ["编码", "工具"],
    desc: "在文件和 Base64 文本间转换，可设置 MIME 前缀",
  },

  {
    id: "doc-lint",
    label: "文档体检",
    tags: ["文档", "Office", "Excel", "PPT", "Lint", "格式检查"],
    desc: "按规则检查 Excel 与 PowerPoint 的格式和内容问题，并生成修复副本",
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
  /** The software-source module is now the second view of the development workbench. */
  mirrors: "toolchains",
  /** The smart input module uses its product identity instead of the retired minimax provider name. */
  minimax: "smart-input",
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
