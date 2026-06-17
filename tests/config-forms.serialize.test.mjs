import { describe, it, expect } from "vitest";
import {
  parseProxyFormData,
  serializeProxyForm,
  parseNetworkFormData,
  serializeNetworkForm,
  parseNavFormData,
  serializeNavForm,
  parseEc2FormData,
  serializeEc2Form,
  parseEnvFormData,
  serializeEnvForm,
} from "../src/pages/settings/config-forms/serialize.ts";

describe("proxy config serialize", () => {
  it("roundtrips profile data", () => {
    const src = {
      proxy: {
        profiles: {
          clash: { name: "Clash", server: "127.0.0.1:7890", bypass: "localhost", bypass_local: true },
        },
      },
    };
    const rows = parseProxyFormData(src);
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe("clash");
    expect(serializeProxyForm(rows)).toEqual(src);
  });

  it("defaults empty profiles to clash placeholder", () => {
    const rows = parseProxyFormData({});
    expect(rows[0].id).toBe("clash");
    expect(serializeProxyForm(rows).proxy.profiles.clash).toBeDefined();
  });
});

describe("network config serialize", () => {
  it("roundtrips static profile with manual dns", () => {
    const src = {
      network: {
        profiles: {
          office: {
            name: "Office",
            mode: "static",
            ip: "10.0.0.2",
            mask: "255.255.255.0",
            gateway: "10.0.0.1",
            dns: ["8.8.8.8", "8.8.4.4"],
          },
        },
      },
    };
    const rows = parseNetworkFormData(src);
    expect(rows[0].mode).toBe("static");
    expect(rows[0].dnsMode).toBe("manual");
    expect(serializeNetworkForm(rows)).toEqual(src);
  });

  it("serializes dhcp with auto dns", () => {
    const rows = parseNetworkFormData({
      network: { profiles: { dhcp: { name: "DHCP", mode: "dhcp", dns: "auto" } } },
    });
    expect(serializeNetworkForm(rows).network.profiles.dhcp.dns).toBe("auto");
  });
});

describe("nav config serialize", () => {
  it("filters empty links and keeps label fallback", () => {
    const rows = parseNavFormData({
      groups: [{ name: "Tools", links: [{ label: "", url: "https://example.com" }] }],
    });
    const out = serializeNavForm(rows);
    expect(out.groups[0].links[0].label).toBe("https://example.com");
  });
});

describe("ec2 config serialize", () => {
  it("roundtrips tenant with machines", () => {
    const src = {
      tenants: {
        prod: {
          aws: {
            alias: "prod-aws",
            region: "us-west-2",
            access_key_id: "AKIA",
            secret_access_key: "secret",
          },
          machines: { web: { id: "i-abc", alias: "Web" } },
        },
      },
    };
    const rows = parseEc2FormData(src);
    expect(rows[0].machines[0].machineKey).toBe("web");
    expect(serializeEc2Form(rows)).toEqual(src);
  });
});

describe("env config serialize", () => {
  it("roundtrips npm project with vars", () => {
    const src = {
      env: {
        npm: {
          label: "NPM",
          vars: ["NPM_CONFIG_REGISTRY"],
          active: "mirror",
          profiles: {
            mirror: { name: "Mirror", NPM_CONFIG_REGISTRY: "https://registry.npmmirror.com" },
          },
        },
      },
    };
    const projects = parseEnvFormData(src);
    const npm = projects.find((p) => p.id === "npm");
    expect(npm?.profiles[0].values.NPM_CONFIG_REGISTRY).toBe("https://registry.npmmirror.com");
    expect(serializeEnvForm(projects).env.npm).toEqual(src.env.npm);
  });

  it("roundtrips custom env project", () => {
    const src = {
      env: {
        anthropic: {
          label: "Anthropic",
          vars: ["ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL"],
          secret_vars: ["ANTHROPIC_API_KEY"],
          active: "work",
          profiles: {
            work: {
              name: "Work",
              ANTHROPIC_API_KEY: "sk-test",
              ANTHROPIC_BASE_URL: "https://api.anthropic.com",
            },
          },
        },
      },
    };
    const projects = parseEnvFormData(src);
    const custom = projects.find((p) => p.id === "anthropic");
    expect(custom?.vars).toEqual(["ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL"]);
    expect(serializeEnvForm(projects).env.anthropic).toEqual(src.env.anthropic);
  });
});
