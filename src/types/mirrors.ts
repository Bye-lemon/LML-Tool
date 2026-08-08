export type MirrorApplyScope = "env" | "file" | "both";

export interface MirrorPresetOptionDto {
  id: string;
  label?: string | null;
  url: string;
}

export interface MirrorSnapshotDto {
  ecosystem: string;
  label: string;
  current_url?: string | null;
  current_source: string;
  expected_preset_id?: string | null;
  expected_url?: string | null;
  drifted: boolean;
  writable: boolean;
}

export interface MirrorBackupEntryDto {
  id: string;
  ecosystem: string;
  original_path: string;
  backup_path: string;
  created_at: string;
  size_bytes: number;
}

export interface ApplyMirrorStepDto {
  layer: string;
  action: string;
  detail: string;
  success: boolean;
}

export interface ApplyMirrorReportDto {
  ecosystem: string;
  preset_id: string;
  scope: MirrorApplyScope;
  steps: ApplyMirrorStepDto[];
  message: string;
}

export interface MirrorsConfigStatusDto {
  has_presets: boolean;
  has_active: boolean;
  has_env_goproxy: boolean;
  has_env_npm: boolean;
  has_env_pip: boolean;
  has_env_uv: boolean;
  missing: string[];
  message: string;
}

/** 各生态可选 preset（与 presets.rs BUILTIN 一致） */
export const ECOSYSTEM_MIRROR_PRESETS: Record<string, MirrorPresetOptionDto[]> = {
  npm: [
    { id: "npm_official", label: "官方 npm", url: "https://registry.npmjs.org" },
    { id: "npm_npmmirror", label: "npmmirror", url: "https://registry.npmmirror.com" },
  ],
  bun: [
    { id: "bun_official", label: "官方 npm", url: "https://registry.npmjs.org" },
    { id: "bun_npmmirror", label: "npmmirror", url: "https://registry.npmmirror.com" },
  ],
  pip: [
    { id: "pip_official", label: "官方 PyPI", url: "https://pypi.org/simple" },
    { id: "pip_tuna", label: "清华 TUNA", url: "https://pypi.tuna.tsinghua.edu.cn/simple" },
    { id: "pip_aliyun", label: "阿里云 PyPI", url: "https://mirrors.aliyun.com/pypi/simple/" },
    { id: "pip_trusted_tuna", label: "TUNA trusted-host", url: "pypi.tuna.tsinghua.edu.cn" },
  ],
  uv: [
    { id: "pip_official", label: "官方 PyPI", url: "https://pypi.org/simple" },
    { id: "pip_tuna", label: "清华 TUNA", url: "https://pypi.tuna.tsinghua.edu.cn/simple" },
  ],
  goproxy: [
    { id: "goproxy_official", label: "官方 proxy.golang.org", url: "https://proxy.golang.org,direct" },
    { id: "goproxy_cn", label: "goproxy.cn", url: "https://goproxy.cn,direct" },
  ],
  rustup: [
    { id: "rustup_official", label: "官方 static.rust-lang.org", url: "(环境变量 RUSTUP_*)" },
    { id: "rustup_rsproxy", label: "RsProxy", url: "https://rsproxy.cn" },
  ],
  cargo: [
    { id: "cargo_official", label: "官方 crates.io", url: "https://github.com/rust-lang/crates.io-index" },
    { id: "cargo_rsproxy", label: "RsProxy sparse", url: "sparse+https://rsproxy.cn/index/" },
  ],
  maven: [
    { id: "maven_central", label: "Maven Central", url: "https://repo1.maven.org/maven2" },
    { id: "maven_aliyun", label: "阿里云 Maven", url: "https://maven.aliyun.com/repository/public" },
  ],
  gradle: [
    { id: "maven_central", label: "Maven Central（init.gradle）", url: "https://repo1.maven.org/maven2" },
    { id: "maven_aliyun", label: "阿里云 Maven", url: "https://maven.aliyun.com/repository/public" },
  ],
};

export function presetsForEcosystem(ecosystem: string): MirrorPresetOptionDto[] {
  return ECOSYSTEM_MIRROR_PRESETS[ecosystem] ?? [];
}

/** 一键国内源默认 preset（与 mirrors.md 示例一致） */
export const DOMESTIC_MIRROR_PRESETS: Array<{ ecosystem: string; presetId: string }> = [
  { ecosystem: "npm", presetId: "npm_npmmirror" },
  { ecosystem: "bun", presetId: "bun_npmmirror" },
  { ecosystem: "pip", presetId: "pip_tuna" },
  { ecosystem: "uv", presetId: "pip_tuna" },
  { ecosystem: "goproxy", presetId: "goproxy_cn" },
  { ecosystem: "cargo", presetId: "cargo_rsproxy" },
  { ecosystem: "maven", presetId: "maven_aliyun" },
];

export const OFFICIAL_MIRROR_PRESETS: Record<string, string> = {
  npm: "npm_official",
  bun: "bun_official",
  pip: "pip_official",
  uv: "pip_official",
  goproxy: "goproxy_official",
  rustup: "rustup_official",
  cargo: "cargo_official",
  maven: "maven_central",
  gradle: "maven_central",
};
