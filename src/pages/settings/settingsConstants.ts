export const GENERAL_SECTION_ID = "general";
export const MCP_SECTION_ID = "mcp";
export const AGENT_INTEGRATION_SECTION_ID = "agent-integration";
export const FEATURE_TOGGLE_SECTION_ID = "feature-toggle";

export interface ConfigFeature {
  id: string;
  label: string;
  file: string;
  defaultSampleId: string;
}

export const CONFIG_FEATURES: ConfigFeature[] = [
  { id: "ec2", label: "EC2", file: "ec2.toml", defaultSampleId: "ec2-minimal" },
  { id: "nav", label: "网页导航", file: "nav.toml", defaultSampleId: "nav-links" },
  { id: "network", label: "网络", file: "network.toml", defaultSampleId: "network-full" },
  { id: "proxy", label: "代理", file: "proxy.toml", defaultSampleId: "proxy-full" },
  { id: "env-projects", label: "环境变量项目", file: "env-projects.toml", defaultSampleId: "env-projects-sample" },
  { id: "env", label: "环境变量", file: "env.toml", defaultSampleId: "env-full" },
  { id: "mirrors", label: "镜像", file: "mirrors.toml", defaultSampleId: "mirrors-full" },
  { id: "image-gen", label: "GPT-Image", file: "image-gen.toml", defaultSampleId: "image-gen-minimal" },
  { id: "full", label: "完整配置", file: "config.toml", defaultSampleId: "config-full" },
];

export const CONFIG_BACKUP_SECTION_ID = "config-backup";
export const ACTIVITY_LOG_SECTION_ID = "activity-log";
export const HEALTH_CHECK_SECTION_ID = "health-check";
export const CLI_PARITY_SECTION_ID = "cli-parity";

export type SettingsSectionId =
  | typeof GENERAL_SECTION_ID
  | typeof MCP_SECTION_ID
  | typeof AGENT_INTEGRATION_SECTION_ID
  | typeof FEATURE_TOGGLE_SECTION_ID
  | typeof CONFIG_BACKUP_SECTION_ID
  | typeof ACTIVITY_LOG_SECTION_ID
  | typeof HEALTH_CHECK_SECTION_ID
  | typeof CLI_PARITY_SECTION_ID
  | "nlp-cache"
  | "network-proxy"
  | "ec2"
  | "nav"
  | "network"
  | "proxy"
  | "env-projects"
  | "env"
  | "mirrors"
  | "image-gen"
  | "full";

export const CONFIG_SAVE_BAR_COLLAPSED_KEY = "lml_config_save_bar_collapsed";
