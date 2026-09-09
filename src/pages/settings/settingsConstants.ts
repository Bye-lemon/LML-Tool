export const GENERAL_SECTION_ID = "general";

export interface ConfigFeature {
  id: string;
  label: string;
  file: string;
  defaultSampleId: string;
}

export const CONFIG_FEATURES: ConfigFeature[] = [
  { id: "ec2", label: "租户与实例管理", file: "ec2.toml", defaultSampleId: "ec2-minimal" },
  { id: "nav", label: "链接与分组", file: "nav.toml", defaultSampleId: "nav-links" },
  { id: "network", label: "网络方案管理", file: "network.toml", defaultSampleId: "network-full" },
  { id: "proxy", label: "代理与排除规则", file: "proxy.toml", defaultSampleId: "proxy-full" },
  { id: "env-projects", label: "项目管理", file: "env-projects.toml", defaultSampleId: "env-projects-sample" },
  { id: "env", label: "Profile 管理", file: "env.toml", defaultSampleId: "env-full" },
  { id: "image-gen", label: "图像生成服务", file: "image-gen.toml", defaultSampleId: "image-gen-minimal" },
  { id: "full", label: "完整配置", file: "config.toml", defaultSampleId: "config-full" },
];

export const SETTINGS_SECTIONS = [
  { id: "general", label: "通用" },
  { id: "ai", label: "AI 与集成" },
  { id: "data", label: "数据与存储" },
  { id: "backup", label: "备份与恢复" },
  { id: "diagnostics", label: "诊断与日志" },
  { id: "about", label: "关于与更新" },
] as const;
export type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]["id"];
export function configFeature(id: string): ConfigFeature {
  const feature = CONFIG_FEATURES.find((item) => item.id === id);
  if (!feature) throw new Error(`未知配置模块：${id}`);
  return feature;
}
