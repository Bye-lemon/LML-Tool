import type { Ec2TenantRow } from "../types";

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
