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
  it("preserves script preferences when profiles are edited", () => {
    const values = parseProxyFormData({
      proxy: {
        use_setup_script: true,
        setup_script_url: "https://proxy.example/config",
        server_profiles: { local: { name: "Local", server: "127.0.0.1:7890" } },
      },
    });
    values.serverProfiles[0].server = "127.0.0.1:8080";
    const saved = serializeProxyForm(values).proxy;
    expect(saved.use_setup_script).toBe(true);
    expect(saved.setup_script_url).toBe("https://proxy.example/config");
    expect(saved.server_profiles.local.server).toBe("127.0.0.1:8080");
  });
  it("keeps missing script preferences absent in legacy configurations", () => {
    const saved = serializeProxyForm(parseProxyFormData({})).proxy;
    expect(saved).not.toHaveProperty("use_setup_script");
    expect(saved).not.toHaveProperty("setup_script_url");
  });
  it("roundtrips split profile data", () => {
    const src = {
      proxy: {
        default_server_profile: "clash",
        default_bypass_profiles: ["local"],
        bypass_local: true,
        server_profiles: {
          clash: { name: "Clash", server: "127.0.0.1:7890" },
        },
        bypass_profiles: {
          local: {
            name: "本地",
            entries: [{ pattern: "localhost", comment: "本机" }],
          },
        },
      },
    };
    const values = parseProxyFormData(src);
    expect(values.serverProfiles[0].id).toBe("clash");
    expect(values.bypassProfiles[0].entries[0].pattern).toBe("localhost");
    expect(values.bypass_local).toBe(true);
    expect(serializeProxyForm(values)).toEqual(src);
  });

  it("reads legacy servers and bypass_groups keys", () => {
    const values = parseProxyFormData({
      proxy: {
        servers: { clash: { name: "Clash", server: "127.0.0.1:7890" } },
        bypass_groups: {
          local: { name: "本地", entries: [{ pattern: "127.*" }] },
        },
      },
    });
    expect(values.serverProfiles[0].server).toBe("127.0.0.1:7890");
    expect(values.bypassProfiles[0].entries[0].pattern).toBe("127.*");
  });

  it("defaults empty server profiles to clash placeholder", () => {
    const values = parseProxyFormData({});
    expect(values.serverProfiles[0].id).toBe("clash");
    expect(serializeProxyForm(values).proxy.server_profiles.clash).toBeDefined();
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
    expect(serializeEnvForm(projects).env.npm).toEqual({ ...src.env.npm, secret_vars: [] });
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
