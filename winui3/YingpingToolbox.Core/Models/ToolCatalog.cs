namespace YingpingToolbox.Core.Models;

public sealed record ToolDef(
    string Id,
    string Label,
    string GroupKey,
    string GroupTitle,
    string Path,
    string Glyph,
    IReadOnlyList<string> Tags,
    string Description,
    bool CoreImplemented);

public static class ToolCatalog
{
    public const string HomeId = "home";
    public const string SettingsId = "settings";

    public static IReadOnlyList<ToolDef> All { get; } =
    [
        new("ec2", "EC2 机器", "cloud", "云服务", "ec2", "\uE968", ["云服务", "AWS"], "管理 EC2 实例开关机、重启与状态", true),
        new("net-proxy", "本地代理", "system", "系统", "net-proxy", "\uE774", ["系统", "网络"], "读写 Windows 系统代理服务器", true),
        new("net-interface", "网卡配置", "system", "系统", "net-interface", "\uE839", ["系统", "网络"], "DHCP / 静态 IP 与 DNS 剖面", true),
        new("env", "环境变量", "system", "系统", "env", "\uE756", ["开发", "系统"], "用户级 NPM/PIP/UV/Rustup/OpenAI 等 profile", true),
        new("ports", "端口管理", "system", "系统", "ports", "\uE839", ["系统", "网络"], "查看监听端口并结束占用进程", true),
        new("toolchains-dev", "开发环境", "dev", "开发", "toolchains-dev", "\uE74C", ["开发"], "检测 PATH 与常用开发工具", true),
        new("toolchains-install", "工具安装", "dev", "开发", "toolchains-install", "\uE896", ["开发"], "安装 Node / Python 生态工具", true),
        new("toolchains-node", "Node 生态", "dev", "开发", "toolchains-node", "\uE943", ["开发", "Node"], "检测 Node / npm / nvm", true),
        new("toolchains-python", "Python 生态", "dev", "开发", "toolchains-python", "\uE945", ["开发", "Python"], "检测 Python / pip / uv", true),
        new("toolchains-bun", "Bun 生态", "dev", "开发", "toolchains-bun", "\uE943", ["开发", "Bun"], "检测 Bun 与相关工具", true),
        new("toolchains-git", "Git 工具链", "dev", "开发", "toolchains-git", "\uE9D9", ["开发", "Git"], "检测 Git 版本与配置", true),
        new("mirrors", "镜像加速", "dev", "开发", "mirrors", "\uE81E", ["开发", "镜像"], "跨生态镜像聚合与 preset", false),
        new("nav", "网页导航", "tools", "工具", "nav", "\uE71B", ["导航", "链接"], "分组管理常用链接，一键打开", true),
        new("pdf-viewer", "PDF 注释查看器", "tools", "工具", "pdf-viewer", "\uE8A5", ["文档", "PDF"], "查看 PDF 中的注释与批注", false),
        new("file-base64", "Base64 编解码", "tools", "工具", "file-base64", "\uE8A5", ["编码", "工具"], "文件与 Base64 互转", false),
        new("image-gen", "GPT-Image 生图", "tools", "工具", "image-gen", "\uEB9F", ["AI", "图片"], "调用 GPT-Image 生成或编辑图片", false),
        new("look-scanned", "扫描件效果", "visual", "视觉工具箱", "look-scanned", "\uE8B8", ["视觉"], "把 PDF 或图片做成扫描件外观", false),
        new("color-lab", "色彩实验室", "visual", "视觉工具箱", "color-lab", "\uE790", ["视觉", "颜色"], "HSV 阈值与色彩调参", false),
        new("analytics-lab", "分析学实验室", "visual", "视觉工具箱", "analytics-lab", "\uE9D9", ["视觉", "分析"], "直方图、统计与质量分析", false),
        new("segment-lab", "分割与边缘", "visual", "视觉工具箱", "segment-lab", "\uE734", ["视觉", "分割"], "阈值轮廓、Canny 与 Hough", false),
        new("geom-lab", "几何变换", "visual", "视觉工具箱", "geom-lab", "\uE7C5", ["视觉", "几何"], "Resize / 仿射 / 透视", false),
        new("morphology", "形态学实验室", "visual", "视觉工具箱", "morphology", "\uE91B", ["视觉", "OpenCV"], "腐蚀膨胀开闭等形态学", false),
        new("filter-lab", "滤波实验室", "visual", "视觉工具箱", "filter-lab", "\uE71C", ["视觉", "滤波"], "高斯/中值/双边滤波", false),
        new("detect-lab", "检测测量", "visual", "视觉工具箱", "detect-lab", "\uE7C3", ["视觉", "测量"], "连通域与像素比例测量", false),
        new("template-match", "模板匹配", "visual", "视觉工具箱", "template-match", "\uE8A7", ["视觉", "匹配"], "归一化模板匹配", false),
        new("image-diff", "图像差分", "visual", "视觉工具箱", "image-diff", "\uE8EC", ["视觉", "比对"], "绝对差分与 SSIM", false),
        new("webcam-capture", "摄像头实况", "visual", "视觉工具箱", "webcam-capture", "\uE714", ["视觉", "采集"], "摄像头预览与冻结帧", false),
        new("cv-bench", "图像调试台", "visual", "视觉工具箱", "cv-bench", "\uE91B", ["视觉", "OpenCV"], "白名单算子管线", false),
    ];

    public static IReadOnlyList<IGrouping<string, ToolDef>> Groups =>
        All.GroupBy(t => t.GroupKey).ToList();

    public static ToolDef? Find(string id) =>
        All.FirstOrDefault(t => string.Equals(t.Id, id, StringComparison.OrdinalIgnoreCase));

    public static string FeatureIdFor(string toolId) => toolId switch
    {
        "net-proxy" or "net-interface" => "net",
        var id when id.StartsWith("toolchains-", StringComparison.Ordinal) => "toolchains",
        _ => toolId,
    };
}
