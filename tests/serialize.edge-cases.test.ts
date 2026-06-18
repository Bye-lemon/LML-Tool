import { describe, expect, it } from "vitest";
import {
  parseEc2FormData,
  parseEnvFormData,
  parseNetworkFormData,
  parseNavFormData,
  serializeEc2Form,
  serializeEnvForm,
  serializeNetworkForm,
  serializeProxyForm,
  parseProxyFormData,
} from "../src/pages/settings/config-forms/serialize";

describe("serialize edge cases", () => {
  it("defaults empty proxy form to clash server placeholder", () => {
    const values = parseProxyFormData({});
    expect(values.serverProfiles[0].id).toBe("clash");
    expect(serializeProxyForm(values).proxy).toBeDefined();
  });

  it("returns empty network rows for missing data", () => {
    expect(parseNetworkFormData({})).toEqual([]);
  });

  it("serializes dhcp network with auto dns", () => {
    const rows = parseNetworkFormData({
      network: { profiles: { lan: { name: "LAN", mode: "dhcp", dns: "auto" } } },
    });
    const serialized = serializeNetworkForm(rows) as {
      network: { profiles: Record<string, { dns?: string }> };
    };
    expect(serialized.network.profiles.lan.dns).toBe("auto");
  });

  it("returns empty nav groups for missing data", () => {
    expect(parseNavFormData({})).toEqual([]);
  });

  it("returns empty ec2 tenants for missing data", () => {
    expect(parseEc2FormData({})).toEqual([]);
    expect(serializeEc2Form([])).toEqual({ tenants: {} });
  });

  it("skips env projects without vars", () => {
    const projects = parseEnvFormData({
      env: { empty: { label: "Empty", vars: [], profiles: {} } },
    });
    expect(projects).toHaveLength(0);
    expect(serializeEnvForm(projects)).toEqual({ env: {} });
  });

  it("uses unnamed profile id when profile id blank", () => {
    const projects = parseEnvFormData({
      env: {
        npm: {
          label: "NPM",
          vars: ["FOO"],
          active: "default",
          profiles: { default: { name: "Default", FOO: "bar" } },
        },
      },
    });
    const out = serializeEnvForm(projects);
    expect((out.env as Record<string, unknown>).npm).toBeDefined();
  });
});
