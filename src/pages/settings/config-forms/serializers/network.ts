import type { NetworkProfileRow } from "../types";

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
