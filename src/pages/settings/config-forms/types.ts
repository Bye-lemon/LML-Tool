export interface ConfigFormHandle {
  isDirty?: () => boolean;
  markSaved?: () => void;
  getValue: () => Record<string, unknown>;
}

export interface ConfigFormProps {
  initialData: Record<string, unknown>;
}

export interface ProxyServerRow {
  key: string;
  id: string;
  name: string;
  server: string;
}

export interface BypassEntryRow {
  key: string;
  pattern: string;
  comment: string;
}

export interface BypassProfileRow {
  key: string;
  id: string;
  name: string;
  entries: BypassEntryRow[];
}

export interface ProxyFormValues {
  serverProfiles: ProxyServerRow[];
  bypassProfiles: BypassProfileRow[];
  bypass_local: boolean;
  default_server_profile: string;
  default_bypass_profiles: string[];
}

export interface NetworkProfileRow {
  key: string;
  id: string;
  name: string;
  mode: "dhcp" | "static";
  ip: string;
  mask: string;
  gateway: string;
  dnsMode: "auto" | "manual";
  dns1: string;
  dns2: string;
}

export interface NavLinkRow {
  key: string;
  label: string;
  url: string;
}

export interface NavGroupRow {
  key: string;
  name: string;
  links: NavLinkRow[];
}

export interface Ec2MachineRow {
  key: string;
  machineKey: string;
  id: string;
  alias: string;
}

export interface Ec2TenantRow {
  key: string;
  id: string;
  awsAlias: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken: string;
  machines: Ec2MachineRow[];
}

export interface EnvProfileRow {
  key: string;
  id: string;
  name: string;
  values: Record<string, string>;
}

export interface EnvProjectRow {
  key: string;
  id: string;
  label: string;
  /** 环境变量名列表；内置项目由 fields 推导 */
  vars: string[];
  /** 已解析的凭据变量列表；空数组表示明确禁用。 */
  secretVars: string[];
  active: string;
  profiles: EnvProfileRow[];
}

export interface EnvProjectDefRow {
  key: string;
  id: string;
  label: string;
  vars: string[];
  secretVars: string[];
  originalId?: string;
  originalVars?: string[];
}

export interface ImageGenServiceRow {
  key: string;
  id: string;
  label: string;
  base_url: string;
  api_key: string;
  model: string;
}
