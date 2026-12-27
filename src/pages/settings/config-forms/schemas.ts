import { z } from "zod";

const nonEmptyId = z.string().trim().min(1, "ID 不能为空");

function uniqueFieldIds<T extends { id: string }>(items: T[], ctx: z.RefinementCtx) {
  const seen = new Set<string>();
  items.forEach((item, index) => {
    const id = item.id.trim();
    if (!id) return;
    if (seen.has(id)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `ID「${id}」重复`,
        path: [index, "id"],
      });
    }
    seen.add(id);
  });
}

function validUrl(value: string, httpOnly = true): boolean {
  try {
    const { protocol } = new URL(value);
    return !httpOnly || protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

function secureCredentialUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.username || url.password) return false;
    if (url.protocol === "https:") return true;
    if (url.protocol !== "http:") return false;
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    return host === "localhost" || host === "::1" || /^127(?:\.\d{1,3}){3}$/.test(host);
  } catch {
    return false;
  }
}

const httpUrl = z.string().trim().min(1, "URL 不能为空").refine(validUrl, "请输入有效的 http(s) URL");

export const bypassEntrySchema = z.object({
  key: z.string(),
  pattern: z.string().trim().min(1, "规则不能为空"),
  comment: z.string(),
});

export const bypassProfileSchema = z.object({
  key: z.string(),
  id: nonEmptyId,
  name: z.string().trim().min(1, "Profile 名称不能为空"),
  entries: z.array(bypassEntrySchema).min(1, "至少保留一条排除规则"),
});

export const proxyServerSchema = z.object({
  key: z.string(),
  id: nonEmptyId,
  name: z.string(),
  server: z.string().trim().min(1, "代理地址不能为空"),
});

export const proxyFormSchema = z.object({
  use_setup_script: z.boolean().optional(),
  setup_script_url: z.string().optional(),
  serverProfiles: z.array(proxyServerSchema).min(1, "至少保留一个代理 Profile").superRefine(uniqueFieldIds),
  bypassProfiles: z.array(bypassProfileSchema).superRefine(uniqueFieldIds),
  bypass_local: z.boolean(),
  default_server_profile: z.string(),
  default_bypass_profiles: z.array(z.string()),
});

export const networkProfileSchema = z
  .object({
    key: z.string(),
    id: nonEmptyId,
    name: z.string(),
    mode: z.enum(["dhcp", "static"]),
    ip: z.string(),
    mask: z.string(),
    gateway: z.string(),
    dnsMode: z.enum(["auto", "manual"]),
    dns1: z.string(),
    dns2: z.string(),
  })
  .superRefine((p, ctx) => {
    if (p.mode === "static") {
      if (!p.ip.trim()) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "静态 IP 需填写 IP 地址", path: ["ip"] });
      if (!p.mask.trim())
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "静态 IP 需填写子网掩码", path: ["mask"] });
      if (!p.gateway.trim())
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "静态 IP 需填写网关", path: ["gateway"] });
    }
    if (p.dnsMode === "manual" && !p.dns1.trim()) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "手动 DNS 需填写主 DNS", path: ["dns1"] });
    }
  });

export const networkFormSchema = z.object({
  profiles: z.array(networkProfileSchema).min(1, "至少保留一个网络配置").superRefine(uniqueFieldIds),
});

export const navLinkSchema = z.object({
  key: z.string(),
  label: z.string().trim().min(1, "链接名称不能为空"),
  url: httpUrl,
});

export const navGroupSchema = z.object({
  key: z.string(),
  name: z.string().trim().min(1, "分组名称不能为空"),
  links: z.array(navLinkSchema).min(1, "每组至少一条链接"),
});

export const navFormSchema = z.object({
  groups: z.array(navGroupSchema).min(1, "至少保留一个分组"),
});

export const ec2MachineSchema = z.object({
  key: z.string(),
  machineKey: z.string(),
  id: z.string(),
  alias: z.string(),
});

export const ec2TenantSchema = z.object({
  key: z.string(),
  id: nonEmptyId,
  awsAlias: z.string(),
  region: z.string().trim().min(1, "区域不能为空"),
  accessKeyId: z.string(),
  secretAccessKey: z.string(),
  sessionToken: z.string(),
  machines: z.array(ec2MachineSchema),
});

export const ec2FormSchema = z.object({
  tenants: z.array(ec2TenantSchema).min(1, "至少保留一个租户").superRefine(uniqueFieldIds),
});

export const imageGenServiceSchema = z
  .object({
    key: z.string(),
    id: nonEmptyId,
    label: z.string().trim().min(1, "显示名不能为空"),
    base_url: z
      .string()
      .trim()
      .min(1, "Base URL 不能为空")
      .refine((v) => validUrl(v.replace(/#$/, "")), "请输入有效的 http(s) URL"),
    api_key: z.string(),
    model: z.string().trim().min(1, "模型名称不能为空"),
  })
  .refine((service) => !service.api_key.trim() || secureCredentialUrl(service.base_url.replace(/#$/, "")), {
    message: "含 API Key 的服务须使用 HTTPS；仅允许 localhost 使用 HTTP",
    path: ["base_url"],
  });

export const imageGenFormSchema = z.object({
  active: z.string(),
  services: z.array(imageGenServiceSchema).min(1, "至少保留一个服务").superRefine(uniqueFieldIds),
});

export const envProfileSchema = z.object({
  key: z.string(),
  id: nonEmptyId,
  name: z.string(),
  values: z.record(z.string(), z.string()),
});

const envVarName = z
  .string()
  .trim()
  .min(1, "变量名不能为空")
  .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, "变量名须以字母或下划线开头，且仅包含字母、数字和下划线");
const envVars = z
  .array(envVarName)
  .min(1, "至少定义一个环境变量")
  .superRefine((vars, ctx) => {
    const seen = new Set<string>();
    vars.forEach((value, index) => {
      const normalized = value.toUpperCase();
      if (seen.has(normalized)) ctx.addIssue({ code: "custom", message: `变量名「${value}」重复`, path: [index] });
      seen.add(normalized);
    });
  });

export const envProjectSchema = z
  .object({
    key: z.string(),
    id: nonEmptyId,
    label: z.string(),
    vars: envVars,
    secretVars: z.array(z.string()),
    active: z.string(),
    profiles: z.array(envProfileSchema).min(1, "至少保留一个 Profile"),
  })
  .superRefine((project, ctx) => {
    const ids = new Set<string>();
    project.profiles.forEach((profile, index) => {
      if (ids.has(profile.id))
        ctx.addIssue({ code: "custom", message: `Profile ID「${profile.id}」重复`, path: ["profiles", index, "id"] });
      ids.add(profile.id);
    });
    if (project.active && !ids.has(project.active.trim()))
      ctx.addIssue({ code: "custom", message: "记录的 Profile 不存在，请重新选择", path: ["active"] });
  });

export const envFormSchema = z.object({
  projects: z.array(envProjectSchema).min(1, "至少保留一个项目").superRefine(uniqueFieldIds),
});

export const envProjectDefSchema = z.object({
  key: z.string(),
  id: nonEmptyId,
  label: z.string(),
  vars: envVars,
  secretVars: z.array(z.string()),
  originalId: z.string().optional(),
  originalVars: z.array(z.string()).optional(),
});

export const envProjectsFormSchema = z.object({
  projects: z.array(envProjectDefSchema).superRefine(uniqueFieldIds),
});

export const generalFormSchema = z.object({
  closeBehavior: z.enum(["to_tray", "exit"]),
  autostartEnabled: z.boolean(),
  startMinimized: z.boolean(),
  themeMode: z.enum(["light", "dark", "system"]),
  webstackMirrorUrl: z
    .string()
    .trim()
    .refine((v) => !v || validUrl(v), "请输入有效的 http(s) URL"),
  webstackSyncIntervalMinutes: z
    .number()
    .min(0)
    .max(24 * 60),
});

export const mcpSettingsFormSchema = z
  .object({
    mcpEnabled: z.boolean(),
    mcpPort: z.number().min(1, "端口范围 1–65535").max(65535, "端口范围 1–65535"),
    authEnabled: z.boolean(),
    enabledToolIds: z.array(z.string()),
  })
  .refine((values) => !values.mcpEnabled || values.authEnabled, {
    message: "启用 MCP 服务必须启用鉴权 Token",
    path: ["authEnabled"],
  });

export const llmFormSchema = z
  .object({
    base_url: z
      .string()
      .trim()
      .refine((v) => !v || validUrl(v, false), "Base URL 格式无效"),
    api_key: z.string(),
    model: z.string().trim().min(1, "模型名称不能为空"),
  })
  .refine((settings) => !settings.api_key.trim() || !settings.base_url || secureCredentialUrl(settings.base_url), {
    message: "含 API Key 的服务须使用 HTTPS；仅允许 localhost 使用 HTTP",
    path: ["base_url"],
  });

export const llmServiceRowSchema = z
  .object({
    key: z.string(),
    id: nonEmptyId,
    label: z.string().trim().min(1, "显示名不能为空"),
    base_url: z
      .string()
      .trim()
      .min(1, "接口地址不能为空")
      .refine((v) => validUrl(v.replace(/#$/, ""), false), "Base URL 格式无效"),
    api_key: z.string(),
    model: z.string().trim().min(1, "模型名称不能为空"),
  })
  .refine((service) => !service.api_key.trim() || secureCredentialUrl(service.base_url.replace(/#$/, "")), {
    message: "含 API Key 的服务须使用 HTTPS；仅允许 localhost 使用 HTTP",
    path: ["base_url"],
  });

export const llmRegistryFormSchema = z.object({
  active: z.string(),
  services: z.array(llmServiceRowSchema).min(1, "至少保留一个模型服务").superRefine(uniqueFieldIds),
});

export type LlmServiceRow = z.infer<typeof llmServiceRowSchema>;
export type LlmRegistryFormValues = z.infer<typeof llmRegistryFormSchema>;

export type ProxyFormValues = z.infer<typeof proxyFormSchema>;
export type NetworkFormValues = z.infer<typeof networkFormSchema>;
export type NavFormValues = z.infer<typeof navFormSchema>;
export type Ec2FormValues = z.infer<typeof ec2FormSchema>;
export type ImageGenFormValues = z.infer<typeof imageGenFormSchema>;
export type EnvFormValues = z.infer<typeof envFormSchema>;
export type EnvProjectsFormValues = z.infer<typeof envProjectsFormSchema>;
export const generalSettingsPageSchema = generalFormSchema.merge(llmFormSchema);

export type GeneralFormValues = z.infer<typeof generalFormSchema>;
export type GeneralSettingsPageValues = z.infer<typeof generalSettingsPageSchema>;
export type McpSettingsFormValues = z.infer<typeof mcpSettingsFormSchema>;
export type LlmFormValues = z.infer<typeof llmFormSchema>;
