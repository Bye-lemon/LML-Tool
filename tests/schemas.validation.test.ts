import { describe, expect, it } from "vitest";
import {
  ec2FormSchema,
  envFormSchema,
  envProjectsFormSchema,
  generalFormSchema,
  imageGenFormSchema,
  llmFormSchema,
  mcpSettingsFormSchema,
  networkFormSchema,
} from "../src/pages/settings/config-forms/schemas";

const networkRow = (overrides: Record<string, unknown> = {}) => ({
  key: "1",
  id: "office",
  name: "Office",
  mode: "dhcp" as const,
  ip: "",
  mask: "",
  gateway: "",
  dnsMode: "auto" as const,
  dns1: "",
  dns2: "",
  ...overrides,
});

const ec2Row = (overrides: Record<string, unknown> = {}) => ({
  key: "1",
  id: "prod",
  awsAlias: "prod",
  region: "us-east-1",
  accessKeyId: "",
  secretAccessKey: "",
  sessionToken: "",
  machines: [],
  ...overrides,
});

describe("networkFormSchema", () => {
  it("requires static ip fields", () => {
    const result = networkFormSchema.safeParse({
      profiles: [networkRow({ mode: "static", ip: "", mask: "", gateway: "" })],
    });
    expect(result.success).toBe(false);
  });

  it("requires manual dns primary", () => {
    const result = networkFormSchema.safeParse({
      profiles: [networkRow({ dnsMode: "manual", dns1: "" })],
    });
    expect(result.success).toBe(false);
  });
});

describe("ec2FormSchema", () => {
  it("rejects duplicate tenant ids", () => {
    const result = ec2FormSchema.safeParse({
      tenants: [ec2Row({ id: "prod" }), ec2Row({ key: "2", id: "prod" })],
    });
    expect(result.success).toBe(false);
  });
});

describe("envFormSchema", () => {
  it("rejects duplicate project ids", () => {
    const project = {
      key: "1",
      id: "npm",
      label: "NPM",
      vars: ["FOO"],
      secretVars: [],
      active: "default",
      profiles: [{ key: "p", id: "default", name: "Default", values: { FOO: "bar" } }],
    };
    const result = envFormSchema.safeParse({
      projects: [project, { ...project, key: "2" }],
    });
    expect(result.success).toBe(false);
  });
});

describe("envProjectsFormSchema", () => {
  it("rejects duplicate project ids", () => {
    const row = { key: "1", id: "custom", label: "Custom", vars: ["FOO"], secretVars: [] };
    const result = envProjectsFormSchema.safeParse({ projects: [row, { ...row, key: "2" }] });
    expect(result.success).toBe(false);
  });
});

describe("generalFormSchema", () => {
  it("rejects invalid webstack mirror url", () => {
    const base = {
      closeBehavior: "to_tray" as const,
      autostartEnabled: false,
      startMinimized: false,
      themeMode: "system" as const,
      webstackSyncIntervalMinutes: 0,
    };
    expect(generalFormSchema.safeParse({ ...base, webstackMirrorUrl: "ftp://bad" }).success).toBe(false);
    expect(generalFormSchema.safeParse({ ...base, webstackMirrorUrl: "" }).success).toBe(true);
  });
});

describe("mcpSettingsFormSchema", () => {
  it("validates port range", () => {
    expect(
      mcpSettingsFormSchema.safeParse({ mcpEnabled: true, mcpPort: 0, authEnabled: false, enabledToolIds: [] }).success,
    ).toBe(false);
    expect(
      mcpSettingsFormSchema.safeParse({ mcpEnabled: true, mcpPort: 12806, authEnabled: false, enabledToolIds: [] })
        .success,
    ).toBe(false);
    expect(
      mcpSettingsFormSchema.safeParse({ mcpEnabled: true, mcpPort: 12806, authEnabled: true, enabledToolIds: [] })
        .success,
    ).toBe(true);
  });
});

describe("llmFormSchema", () => {
  it("requires model name", () => {
    expect(llmFormSchema.safeParse({ base_url: "", api_key: "", model: "" }).success).toBe(false);
    expect(llmFormSchema.safeParse({ base_url: "https://api.example.com", api_key: "k", model: "gpt-4" }).success).toBe(
      true,
    );
    expect(llmFormSchema.safeParse({ base_url: "http://api.example.com", api_key: "k", model: "gpt-4" }).success).toBe(
      false,
    );
    expect(
      llmFormSchema.safeParse({ base_url: "http://127.0.0.1:1234/v1", api_key: "k", model: "gpt-4" }).success,
    ).toBe(true);
    expect(
      llmFormSchema.safeParse({ base_url: "http://api.example.com/v1", api_key: "", model: "gpt-4" }).success,
    ).toBe(true);
  });
});

const imageGenServiceRow = (overrides: Record<string, unknown> = {}) => ({
  key: "1",
  id: "openai",
  label: "OpenAI",
  base_url: "https://api.openai.com/v1",
  api_key: "",
  model: "gpt-image-2",
  ...overrides,
});

describe("imageGenFormSchema", () => {
  it("rejects duplicate service ids", () => {
    const result = imageGenFormSchema.safeParse({
      active: "openai",
      services: [imageGenServiceRow(), imageGenServiceRow({ key: "2" })],
    });
    expect(result.success).toBe(false);
  });

  it("requires valid base url", () => {
    const result = imageGenFormSchema.safeParse({
      active: "openai",
      services: [imageGenServiceRow({ base_url: "not-a-url" })],
    });
    expect(result.success).toBe(false);
  });

  it("requires HTTPS for configured API keys but keeps keyless HTTP gateways usable", () => {
    expect(
      imageGenFormSchema.safeParse({
        active: "openai",
        services: [imageGenServiceRow({ base_url: "http://api.example/v1", api_key: "secret" })],
      }).success,
    ).toBe(false);
    expect(
      imageGenFormSchema.safeParse({
        active: "openai",
        services: [imageGenServiceRow({ base_url: "http://localhost:8080/v1", api_key: "secret" })],
      }).success,
    ).toBe(true);
    expect(
      imageGenFormSchema.safeParse({
        active: "openai",
        services: [imageGenServiceRow({ base_url: "http://api.example/v1", api_key: "" })],
      }).success,
    ).toBe(true);
  });
});
