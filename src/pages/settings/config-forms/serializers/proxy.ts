import type { BypassEntryRow, BypassProfileRow, ProxyFormValues, ProxyServerRow } from "../types";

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
  const section = data.proxy as Record<string, unknown> | undefined;
  return {
    use_setup_script: typeof section?.use_setup_script === "boolean" ? section.use_setup_script : undefined,
    setup_script_url: typeof section?.setup_script_url === "string" ? section.setup_script_url : undefined,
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
  if (values.use_setup_script !== undefined) proxy.use_setup_script = values.use_setup_script;
  if (values.setup_script_url !== undefined) proxy.setup_script_url = values.setup_script_url;

  return { proxy };
}
