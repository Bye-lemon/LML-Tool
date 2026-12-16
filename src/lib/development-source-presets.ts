/**
 * Curated source catalogue, reviewed against providers' documentation on 2026-09-08.
 * Inspired by chsrc's target/provider separation; no chsrc code or commands are embedded.
 * Values configure a tool; testUrl is a small, explicit read-only probe for that service.
 * Updating the catalogue never changes a user's configuration.
 */
export interface DevelopmentSourcePreset {
  id: string;
  label: string;
  kind: "official" | "mirror";
  value: string;
  testUrl: string;
  documentationUrl: string;
  note?: string;
}

export const SOURCE_PRESETS_REVIEWED_AT = "2026-09-08";

const npm: readonly DevelopmentSourcePreset[] = [
  {
    id: "official",
    label: "npm 官方",
    kind: "official",
    value: "https://registry.npmjs.org/",
    testUrl: "https://registry.npmjs.org/-/ping",
    documentationUrl: "https://docs.npmjs.com/cli/v11/using-npm/registry/",
  },
  {
    id: "npmmirror",
    label: "npmmirror",
    kind: "mirror",
    value: "https://registry.npmmirror.com/",
    testUrl: "https://registry.npmmirror.com/-/ping",
    documentationUrl: "https://npmmirror.com/",
    note: "只读镜像，适用于依赖安装；发布包仍需使用对应的发布仓库。",
  },
];
const pypi: readonly DevelopmentSourcePreset[] = [
  {
    id: "official",
    label: "PyPI 官方",
    kind: "official",
    value: "https://pypi.org/simple/",
    testUrl: "https://pypi.org/simple/pip/",
    documentationUrl: "https://pip.pypa.io/en/stable/cli/pip_install/#index-url",
  },
  {
    id: "tuna",
    label: "清华 TUNA",
    kind: "mirror",
    value: "https://mirrors.tuna.tsinghua.edu.cn/pypi/web/simple/",
    testUrl: "https://mirrors.tuna.tsinghua.edu.cn/pypi/web/simple/pip/",
    documentationUrl: "https://mirrors.tuna.tsinghua.edu.cn/help/pypi/",
  },
  {
    id: "ustc",
    label: "中科大 USTC",
    kind: "mirror",
    value: "https://mirrors.ustc.edu.cn/pypi/simple/",
    testUrl: "https://mirrors.ustc.edu.cn/pypi/simple/pip/",
    documentationUrl: "https://mirrors.ustc.edu.cn/help/pypi.html",
    note: "部分未缓存的包会重定向到其他镜像；地址测试不自动跟随重定向。",
  },
];
const rustup: readonly DevelopmentSourcePreset[] = [
  {
    id: "official",
    label: "Rust 官方",
    kind: "official",
    value: "https://static.rust-lang.org",
    testUrl: "https://static.rust-lang.org/dist/channel-rust-stable.toml.sha256",
    documentationUrl: "https://rust-lang.github.io/rustup/environment-variables.html",
  },
  {
    id: "rsproxy",
    label: "RsProxy",
    kind: "mirror",
    value: "https://rsproxy.cn",
    testUrl: "https://rsproxy.cn/dist/channel-rust-stable.toml.sha256",
    documentationUrl: "https://rsproxy.cn/",
  },
  {
    id: "tuna",
    label: "清华 TUNA",
    kind: "mirror",
    value: "https://mirrors.tuna.tsinghua.edu.cn/rustup",
    testUrl: "https://mirrors.tuna.tsinghua.edu.cn/rustup/dist/channel-rust-stable.toml.sha256",
    documentationUrl: "https://mirrors.tuna.tsinghua.edu.cn/help/rustup/",
    note: "镜像仅保留部分历史 nightly；安装旧 nightly 失败时可改用官方源。",
  },
];
const cargo: readonly DevelopmentSourcePreset[] = [
  {
    id: "official",
    label: "crates.io 官方",
    kind: "official",
    value: "sparse+https://index.crates.io/",
    testUrl: "https://index.crates.io/config.json",
    documentationUrl: "https://doc.rust-lang.org/cargo/reference/registries.html",
  },
  {
    id: "rsproxy",
    label: "RsProxy",
    kind: "mirror",
    value: "sparse+https://rsproxy.cn/index/",
    testUrl: "https://rsproxy.cn/index/config.json",
    documentationUrl: "https://rsproxy.cn/",
  },
  {
    id: "ustc",
    label: "中科大 USTC",
    kind: "mirror",
    value: "sparse+https://mirrors.ustc.edu.cn/crates.io-index/",
    testUrl: "https://mirrors.ustc.edu.cn/crates.io-index/config.json",
    documentationUrl: "https://mirrors.ustc.edu.cn/help/crates.io-index.html",
  },
];
const nvm: readonly DevelopmentSourcePreset[] = [
  {
    id: "official",
    label: "Node.js 官方",
    kind: "official",
    value: "https://nodejs.org/dist",
    testUrl: "https://nodejs.org/dist/index.json",
    documentationUrl: "https://nodejs.org/en/download/releases",
  },
  {
    id: "npmmirror",
    label: "npmmirror",
    kind: "mirror",
    value: "https://npmmirror.com/mirrors/node",
    testUrl: "https://npmmirror.com/mirrors/node/index.json",
    documentationUrl: "https://npmmirror.com/",
    note: "国内常用；镜像停止同步后 nvm 会查不到新版本，可换回官方地址。",
  },
  {
    id: "tuna",
    label: "清华 TUNA",
    kind: "mirror",
    value: "https://mirrors.tuna.tsinghua.edu.cn/nodejs-release",
    testUrl: "https://mirrors.tuna.tsinghua.edu.cn/nodejs-release/index.json",
    documentationUrl: "https://mirrors.tuna.tsinghua.edu.cn/help/nodejs-release/",
  },
];
const go: readonly DevelopmentSourcePreset[] = [
  {
    id: "official",
    label: "Go 官方",
    kind: "official",
    value: "https://proxy.golang.org,direct",
    testUrl: "https://proxy.golang.org/golang.org/x/text/@v/list",
    documentationUrl: "https://proxy.golang.org/",
  },
  {
    id: "goproxy-cn",
    label: "Goproxy.cn",
    kind: "mirror",
    value: "https://goproxy.cn,direct",
    testUrl: "https://goproxy.cn/golang.org/x/text/@v/list",
    documentationUrl: "https://goproxy.cn/",
  },
];

const catalogue: Readonly<Record<string, readonly DevelopmentSourcePreset[]>> = {
  npm,
  bun: npm,
  nvm,
  corepack: npm,
  pip: pypi,
  uv: pypi,
  rustup,
  cargo,
  go,
};

export function sourcePresets(source: string): readonly DevelopmentSourcePreset[] {
  return catalogue[source] ?? [];
}

function comparableValue(value: string) {
  return value
    .split(/([,|])/)
    .map((part) => part.trim().replace(/\/+$/, ""))
    .join("");
}

/** Exact endpoint/policy match, tolerating only whitespace and trailing URL slashes. */
export function matchingSourcePreset(source: string, value: string | null | undefined) {
  if (!value) return undefined;
  return sourcePresets(source).find((preset) => comparableValue(preset.value) === comparableValue(value));
}

export const SOURCE_PRESET_CONDITIONS: Readonly<Record<string, string>> = {
  npm: "npm、pnpm 与 Yarn 1 都读 .npmrc；Yarn 2+ 使用 .yarnrc.yml，本项不覆盖。",
  bun: "此处只修改 Bun 的 npm 包仓库，不修改 Bun 自身的安装下载地址。",
  corepack: "只影响 corepack 下载 pnpm、yarn 等包管理器的来源；项目依赖仍按各自的 Registry 安装。",
  nvm: "只修改 nvm-windows 的 node_mirror；npm_mirror 不改，已开终端也不受影响，新的 nvm 命令才读新地址。自建镜像需同时提供 latest/SHASUMS256.txt，nvm install 会先取它校验，缺失时直接失败。",
  pip: "HTTP 索引会同时写入 [global] trusted-host（环境变量层写 PIP_TRUSTED_HOST）；pip 默认忽略非回环的明文源，缺这条声明时只告警并当作没有该源。",
  uv: "此处只修改 Python 包索引；不修改 Python 解释器下载镜像，后续解析依赖可能更新 uv.lock 中的源地址。",
  rustup: "只修改 Rust 工具链下载地址 RUSTUP_DIST_SERVER；rustup 自更新地址与 Cargo 包索引单独配置。",
  cargo: "Sparse 索引要求 Cargo 1.68 或以上；通过用户配置文件中的源替换指定索引和依赖下载来源。",
  go: "地址含 direct 时，前序代理返回 404/410 后可能直连源码站；私有模块仍由 GOPRIVATE 等配置控制。",
};
