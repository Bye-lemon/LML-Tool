import { suggestSecretVars } from "@/lib/envProjects";
import type {
  BypassEntryRow,
  BypassProfileRow,
  Ec2TenantRow,
  EnvProfileRow,
  EnvProjectDefRow,
  EnvProjectRow,
  ImageGenServiceRow,
  NavGroupRow,
  NetworkProfileRow,
  ProxyFormValues,
  ProxyServerRow,
} from "./types";

export function nextUniqueId(prefix: string, existing: string[]): string {
  let n = 0;
  while (existing.includes(`${prefix}${n}`)) n += 1;
  return `${prefix}${n}`;
}

function readSubMap(
  data: Record<string, unknown>,
  section: string,
  subKey: string,
): Record<string, Record<string, unknown>> {
  const sectionObj = data[section];
  if (!sectionObj || typeof sectionObj !== "object") return {};
  const sub = (sectionObj as Record<string, unknown>)[subKey];
  if (!sub || typeof sub !== "object" || Array.isArray(sub)) return {};
  return sub as Record<string, Record<string, unknown>>;
}

function parseBypassEntries(raw: unknown): BypassEntryRow[] {
  if (typeof raw === "string" && raw.trim()) {
    const entries = raw
      .split(";")
      .map((part, index) => {
        const pattern = part.trim();
        if (!pattern || pattern === "<local>") return null;
        return { key: `entry-${index}`, pattern, comment: "" };
      })
      .filter((e): e is BypassEntryRow => e !== null);
    return entries.length > 0 ? entries : [{ key: `entry-${Date.now()}`, pattern: "", comment: "" }];
  }
  if (!Array.isArray(raw)) return [{ key: `entry-${Date.now()}`, pattern: "", comment: "" }];
  const entries = raw
    .map((item, index) => {
      if (!item || typeof item !== "object") return null;
      const row = item as Record<string, unknown>;
      const pattern = String(row.pattern ?? "").trim();
      if (!pattern) return null;
      return {
        key: `entry-${index}`,
        pattern,
        comment: String(row.comment ?? ""),
      };
    })
    .filter((e): e is BypassEntryRow => e !== null);
  return entries.length > 0 ? entries : [{ key: `entry-${Date.now()}`, pattern: "", comment: "" }];
}

function parseServerProfiles(data: Record<string, unknown>): ProxyServerRow[] {
  let serversMap = readSubMap(data, "proxy", "server_profiles");
  if (Object.keys(serversMap).length === 0) {
    serversMap = readSubMap(data, "proxy", "servers");
  }
  const ids = Object.keys(serversMap);
  if (ids.length === 0) {
    return [{ key: "server-0", id: "clash", name: "", server: "" }];
  }
  return ids.map((id, index) => {
    const row = serversMap[id] ?? {};
    return {
      key: `server-${id}-${index}`,
      id,
      name: String(row.name ?? ""),
      server: String(row.server ?? ""),
    };
  });
}

function parseProxyRoot(data: Record<string, unknown>) {
  const proxy = data.proxy;
  if (!proxy || typeof proxy !== "object") {
    return {
      bypass_local: false,
      default_server_profile: "",
      default_bypass_profiles: [] as string[],
    };
  }
  const section = proxy as Record<string, unknown>;
  const defaultBypassProfiles = section.default_bypass_profiles;
  let default_bypass_profiles: string[] = [];
  if (Array.isArray(defaultBypassProfiles)) {
    default_bypass_profiles = defaultBypassProfiles.map((id) => String(id).trim()).filter(Boolean);
  } else if (section.default_bypass_profile) {
    const single = String(section.default_bypass_profile).trim();
    if (single) default_bypass_profiles = [single];
  }
  return {
    bypass_local: section.bypass_local === true,
    default_server_profile: String(section.default_server_profile ?? section.default_profile ?? ""),
    default_bypass_profiles,
  };
}

function parseBypassProfiles(data: Record<string, unknown>): BypassProfileRow[] {
  let profilesMap = readSubMap(data, "proxy", "bypass_profiles");
  if (Object.keys(profilesMap).length === 0) {
    profilesMap = readSubMap(data, "proxy", "bypass_groups");
  }
  return Object.entries(profilesMap).map(([id, profile], index) => ({
    key: `bypass-${id}-${index}`,
    id,
    name: String(profile.name ?? ""),
    entries: parseBypassEntries(profile.entries ?? profile.bypass),
  }));
}

export function parseProxyFormData(data: Record<string, unknown>): ProxyFormValues {
  const root = parseProxyRoot(data);
  return {
    serverProfiles: parseServerProfiles(data),
    bypassProfiles: parseBypassProfiles(data),
    bypass_local: root.bypass_local,
    default_server_profile: root.default_server_profile,
    default_bypass_profiles: root.default_bypass_profiles,
  };
}

export function serializeProxyForm(values: ProxyFormValues): Record<string, unknown> {
  const serverProfilesOut: Record<string, unknown> = {};
  for (const server of values.serverProfiles) {
    const profileId = server.id.trim() || "unnamed";
    serverProfilesOut[profileId] = {
      name: server.name.trim() || profileId,
      server: server.server.trim(),
    };
  }

  const bypassProfilesOut: Record<string, unknown> = {};
  for (const profile of values.bypassProfiles) {
    const profileId = profile.id.trim();
    if (!profileId) continue;
    const entries = profile.entries
      .map((e) => {
        const pattern = e.pattern.trim();
        if (!pattern) return null;
        const entry: Record<string, unknown> = { pattern };
        const comment = e.comment.trim();
        if (comment) entry.comment = comment;
        return entry;
      })
      .filter((e): e is Record<string, unknown> => e !== null);
    if (entries.length === 0) continue;
    bypassProfilesOut[profileId] = {
      name: profile.name.trim() || profileId,
      entries,
    };
  }

  const proxy: Record<string, unknown> = {
    server_profiles: serverProfilesOut,
    bypass_profiles: bypassProfilesOut,
    bypass_local: values.bypass_local,
    default_server_profile: values.default_server_profile.trim(),
    default_bypass_profiles: values.default_bypass_profiles.map((id) => id.trim()).filter(Boolean),
  };

  return { proxy };
}

export function parseNetworkFormData(data: Record<string, unknown>): NetworkProfileRow[] {
  const network = data.network;
  if (!network || typeof network !== "object") return [];
  const profiles = (network as { profiles?: Record<string, Record<string, unknown>> }).profiles ?? {};
  return Object.entries(profiles).map(([id, profile], index) => {
    const dnsRaw = profile.dns;
    let dnsMode: "auto" | "manual" = "auto";
    let dns1 = "";
    let dns2 = "";
    if (Array.isArray(dnsRaw)) {
      dnsMode = "manual";
      dns1 = String(dnsRaw[0] ?? "");
      dns2 = String(dnsRaw[1] ?? "");
    } else if (dnsRaw === "manual") {
      dnsMode = "manual";
    }
    return {
      key: `network-${id}-${index}`,
      id,
      name: String(profile.name ?? ""),
      mode: profile.mode === "static" ? "static" : "dhcp",
      ip: String(profile.ip ?? ""),
      mask: String(profile.mask ?? ""),
      gateway: String(profile.gateway ?? ""),
      dnsMode,
      dns1,
      dns2,
    };
  });
}

export function serializeNetworkForm(profiles: NetworkProfileRow[]): Record<string, unknown> {
  const profilesOut: Record<string, unknown> = {};
  for (const profile of profiles) {
    const profileId = profile.id.trim() || "unnamed";
    const entry: Record<string, unknown> = {
      name: profile.name.trim() || profileId,
      mode: profile.mode,
    };
    if (profile.mode === "static") {
      entry.ip = profile.ip.trim();
      entry.mask = profile.mask.trim();
      entry.gateway = profile.gateway.trim();
    }
    if (profile.dnsMode === "manual") {
      const dns = [profile.dns1.trim(), profile.dns2.trim()].filter(Boolean);
      entry.dns = dns.length ? dns : "manual";
    } else {
      entry.dns = "auto";
    }
    profilesOut[profileId] = entry;
  }
  return { network: { profiles: profilesOut } };
}

export function parseNavFormData(data: Record<string, unknown>): NavGroupRow[] {
  const groupsRaw = data.groups;
  if (!Array.isArray(groupsRaw)) return [];
  return groupsRaw.map((group, gi) => {
    const g = group as Record<string, unknown>;
    const linksRaw = g.links;
    const links = Array.isArray(linksRaw)
      ? linksRaw.map((link, li) => {
          const l = link as Record<string, unknown>;
          return {
            key: `nav-${gi}-${li}`,
            label: String(l.label ?? ""),
            url: String(l.url ?? ""),
          };
        })
      : [];
    return {
      key: `nav-group-${gi}`,
      name: String(g.name ?? ""),
      links,
    };
  });
}

export function serializeNavForm(groups: NavGroupRow[]): Record<string, unknown> {
  return {
    groups: groups.map((group) => ({
      name: group.name.trim(),
      links: group.links
        .filter((l) => l.label.trim() || l.url.trim())
        .map((l) => {
          const label = l.label.trim();
          const url = l.url.trim();
          return { label: label || url, url };
        }),
    })),
  };
}

export function parseEc2FormData(data: Record<string, unknown>): Ec2TenantRow[] {
  const tenantsRaw = data.tenants;
  if (!tenantsRaw || typeof tenantsRaw !== "object" || Array.isArray(tenantsRaw)) return [];
  return Object.entries(tenantsRaw as Record<string, Record<string, unknown>>).map(([id, tenant], ti) => {
    const aws = (tenant.aws ?? {}) as Record<string, unknown>;
    const machinesRaw = tenant.machines;
    const machines =
      machinesRaw && typeof machinesRaw === "object" && !Array.isArray(machinesRaw)
        ? Object.entries(machinesRaw as Record<string, Record<string, unknown>>).map(([mk, m], mi) => ({
            key: `ec2-${ti}-${mi}`,
            machineKey: mk,
            id: String(m.id ?? ""),
            alias: String(m.alias ?? ""),
          }))
        : [];
    return {
      key: `ec2-tenant-${ti}`,
      id,
      awsAlias: String(aws.alias ?? id),
      region: String(aws.region ?? "us-east-1"),
      accessKeyId: String(aws.access_key_id ?? ""),
      secretAccessKey: String(aws.secret_access_key ?? ""),
      sessionToken: String(aws.session_token ?? ""),
      machines,
    };
  });
}

export function serializeEc2Form(tenants: Ec2TenantRow[]): Record<string, unknown> {
  const tenantsOut: Record<string, unknown> = {};
  for (const row of tenants) {
    const tenantId = row.id.trim();
    if (!tenantId) continue;
    const machines: Record<string, unknown> = {};
    for (const m of row.machines) {
      const mk = m.machineKey.trim() || m.id.trim() || "machine";
      machines[mk] = {
        id: m.id.trim(),
        alias: m.alias.trim() || undefined,
      };
    }
    tenantsOut[tenantId] = {
      aws: {
        alias: row.awsAlias.trim() || undefined,
        region: row.region.trim() || "us-east-1",
        access_key_id: row.accessKeyId.trim(),
        secret_access_key: row.secretAccessKey.trim(),
        session_token: row.sessionToken.trim() || undefined,
      },
      machines: Object.keys(machines).length ? machines : undefined,
    };
  }
  return { tenants: tenantsOut };
}

function validateEnvRows(projects: EnvProjectRow[] | EnvProjectDefRow[], profiles: boolean) {
  const ids = new Set<string>();
  for (const project of projects) {
    const id = project.id.trim();
    if (!id || ids.has(id)) throw new Error("项目 ID 不能为空或重复");
    ids.add(id);
    const vars = project.vars.map((v) => v.trim().toUpperCase());
    if (!vars.length || vars.some((v) => !/^[A-Z_][A-Z0-9_]*$/.test(v)) || new Set(vars).size !== vars.length)
      throw new Error("变量名不能为空、重复或包含非法字符");
    if (profiles && "profiles" in project) {
      const profileIds = project.profiles.map((p) => p.id.trim());
      if (!profileIds.length || profileIds.some((id) => !id) || new Set(profileIds).size !== profileIds.length)
        throw new Error("Profile ID 不能为空或重复");
      if (project.active.trim() && !profileIds.includes(project.active.trim()))
        throw new Error("记录的 Profile 不存在");
    }
  }
}

function readEnvRoot(data: Record<string, unknown>): Record<string, unknown> {
  const env = data.env;
  if (!env || typeof env !== "object" || Array.isArray(env)) return {};
  return env as Record<string, unknown>;
}

function parseProfilesFromSection(
  section: Record<string, unknown> | undefined,
  valueKeys: string[],
  defaultProfileId: string,
): EnvProfileRow[] {
  const profilesRaw = section?.profiles;
  const profiles =
    profilesRaw && typeof profilesRaw === "object" && !Array.isArray(profilesRaw)
      ? (profilesRaw as Record<string, Record<string, unknown>>)
      : {};
  const ids = Object.keys(profiles);
  const profileIds = ids.length > 0 ? ids : [defaultProfileId];
  return profileIds.map((id, index) => {
    const profile = profiles[id] ?? {};
    const values: Record<string, string> = {};
    for (const key of valueKeys) {
      const matches = Object.keys(profile).filter(
        (name) => name !== "name" && name.toUpperCase() === key.toUpperCase(),
      );
      if (matches.length > 1) throw new Error(`变量「${key}」存在大小写冲突`);
      const value = matches.length ? profile[matches[0]] : undefined;
      values[key] = value == null ? "" : String(value);
    }
    return {
      key: `profile-${id}-${index}`,
      id,
      name: String(profile.name ?? ""),
      values,
    };
  });
}

function parseSecretVars(section: Record<string, unknown>, vars: string[]): string[] {
  const raw = section.secret_vars;
  if (Array.isArray(raw)) {
    return raw.map((v) => String(v).trim().toUpperCase()).filter((v) => vars.includes(v));
  }
  return suggestSecretVars(vars);
}

function parseEnvProject(id: string, section: Record<string, unknown>): EnvProjectRow | null {
  const varsRaw = section.vars;
  const vars = Array.isArray(varsRaw) ? varsRaw.map((v) => String(v).trim().toUpperCase()) : [];
  if (vars.length === 0) return null;
  const secretVars = parseSecretVars(section, vars);
  const profiles = parseProfilesFromSection(section, vars, "default");
  return {
    key: `env-project-${id}`,
    id,
    label: String(section.label ?? id),
    vars,
    secretVars,
    active: String(section.active ?? ""),
    profiles,
  };
}

export function parseEnvFormData(data: Record<string, unknown>): EnvProjectRow[] {
  const envRoot = readEnvRoot(data);
  const projects: EnvProjectRow[] = [];
  for (const [id, raw] of Object.entries(envRoot)) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const project = parseEnvProject(id, raw as Record<string, unknown>);
    if (project) projects.push(project);
  }
  projects.sort((a, b) => (a.label || a.id).localeCompare(b.label || b.id, "en", { sensitivity: "base" }));
  return projects;
}

function serializeProfiles(project: EnvProjectRow): Record<string, unknown> {
  const profilesOut: Record<string, unknown> = Object.create(null);
  for (const profile of project.profiles) {
    const profileId = profile.id.trim();
    const entry: Record<string, unknown> = {};
    const name = profile.name.trim();
    if (name) entry.name = name;
    for (const key of project.vars) {
      const matches = Object.keys(profile.values).filter((name) => name.toUpperCase() === key.toUpperCase());
      if (matches.length > 1) throw new Error(`变量「${key}」存在大小写冲突`);
      entry[key.toUpperCase()] = matches.length ? profile.values[matches[0]] : "";
    }
    profilesOut[profileId] = entry;
  }
  return profilesOut;
}

export function serializeEnvForm(projects: EnvProjectRow[]): Record<string, unknown> {
  validateEnvRows(projects, true);
  const envOut: Record<string, unknown> = Object.create(null);
  for (const project of projects) {
    const projectId = project.id.trim();
    if (!projectId) continue;
    const vars = project.vars.map((v) => v.trim().toUpperCase()).filter(Boolean);
    if (vars.length === 0) continue;
    const active = project.active.trim();
    const profilesOut = serializeProfiles(project);
    const section: Record<string, unknown> = {
      label: project.label.trim() || projectId,
      vars,
      profiles: profilesOut,
    };
    const secrets = project.secretVars.filter((v) => vars.includes(v));
    section.secret_vars = secrets;
    if (active) section.active = active;
    envOut[projectId] = section;
  }
  return { env: envOut };
}

function readProjectsRoot(data: Record<string, unknown>): Record<string, Record<string, unknown>> {
  const root = data.projects;
  if (!root || typeof root !== "object" || Array.isArray(root)) return {};
  return root as Record<string, Record<string, unknown>>;
}

export function parseEnvProjectsFormData(data: Record<string, unknown>): EnvProjectDefRow[] {
  const projects = readProjectsRoot(data);
  return Object.entries(projects)
    .map(([id, section], index) => {
      const vars = Array.isArray(section.vars) ? section.vars.map((v) => String(v).trim().toUpperCase()) : [];
      return {
        key: `env-project-def-${id}-${index}`,
        id,
        label: String(section.label ?? id),
        vars,
        secretVars: parseSecretVars(section, vars),
        originalId: String(section.__source_id ?? id),
        originalVars: vars.map((v, i) =>
          String((section.__var_renames as Record<string, unknown> | undefined)?.[v] ?? (section.vars as unknown[])[i]),
        ),
      };
    })
    .sort((a, b) => (a.label || a.id).localeCompare(b.label || b.id, "en", { sensitivity: "base" }));
}

export function serializeEnvProjectsForm(projects: EnvProjectDefRow[]): Record<string, unknown> {
  validateEnvRows(projects, false);
  const projectsOut: Record<string, unknown> = Object.create(null);
  for (const project of projects) {
    const id = project.id.trim();
    if (!id) continue;
    const vars = project.vars.map((v) => v.trim().toUpperCase()).filter(Boolean);
    if (vars.length === 0) continue;
    const entry: Record<string, unknown> = {
      label: project.label.trim() || id,
      vars,
    };
    const secrets = project.secretVars.filter((v) => vars.includes(v));
    entry.secret_vars = secrets;
    if (project.originalId !== undefined && project.originalId !== id) entry.__source_id = project.originalId;
    const renames: Record<string, string> = {};
    vars.forEach((name, index) => {
      const original = project.originalVars?.[index];
      if (project.originalId !== "" && original && original !== name) renames[name] = original;
    });
    if (Object.keys(renames).length) entry.__var_renames = renames;
    projectsOut[id] = entry;
  }
  return { projects: projectsOut };
}

export function createEmptyEnvProjectDef(existingIds: string[]): EnvProjectDefRow {
  const id = (() => {
    let n = 0;
    while (existingIds.includes(`project_${n}`)) n += 1;
    return `project_${n}`;
  })();
  return {
    key: `env-project-def-${Date.now()}`,
    id,
    originalId: "",
    label: "",
    vars: [""],
    secretVars: [],
  };
}

export function parseImageGenFormData(data: Record<string, unknown>): {
  active: string;
  services: ImageGenServiceRow[];
} {
  const root = data.image_gen;
  if (!root || typeof root !== "object" || Array.isArray(root)) {
    return { active: "", services: [] };
  }
  const section = root as Record<string, unknown>;
  const active = String(section.active ?? "");
  const servicesRaw = section.services;
  if (!servicesRaw || typeof servicesRaw !== "object" || Array.isArray(servicesRaw)) {
    return { active, services: [] };
  }
  const services = Object.entries(servicesRaw as Record<string, Record<string, unknown>>).map(([id, svc], index) => ({
    key: `image-gen-${index}`,
    id,
    label: String(svc.label ?? id),
    base_url: String(svc.base_url ?? ""),
    api_key: String(svc.api_key ?? ""),
    model: String(svc.model ?? "gpt-image-2"),
  }));
  return { active, services };
}

export function serializeImageGenForm(data: {
  active: string;
  services: ImageGenServiceRow[];
}): Record<string, unknown> {
  const servicesOut: Record<string, unknown> = {};
  for (const row of data.services) {
    const id = row.id.trim();
    if (!id) continue;
    servicesOut[id] = {
      label: row.label.trim() || id,
      base_url: row.base_url.trim(),
      api_key: row.api_key.trim(),
      model: row.model.trim() || "gpt-image-2",
    };
  }
  const ids = Object.keys(servicesOut);
  const active = data.active.trim();
  return {
    image_gen: {
      active: active && ids.includes(active) ? active : (ids[0] ?? ""),
      services: servicesOut,
    },
  };
}
