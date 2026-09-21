import { describe, expect, it } from "vitest";
import {
  proxyFormSchema,
  networkFormSchema,
  ec2FormSchema,
  imageGenFormSchema,
  envFormSchema,
  envProjectsFormSchema,
} from "@/pages/settings/config-forms/schemas";
import {
  parseProxyFormData,
  parseNetworkFormData,
  parseEc2FormData,
  parseImageGenFormData,
  parseEnvFormData,
  parseEnvProjectsFormData,
} from "@/pages/settings/config-forms/serialize";

describe("configuration IDs", () => {
  const proxy = parseProxyFormData({ proxy: { server_profiles: { one: { server: "localhost:8080" } } } });
  const bypass = {
    key: "one",
    id: "one",
    name: "Local",
    entries: [{ key: "entry", pattern: "localhost", comment: "" }],
  };
  const cases = [
    [proxyFormSchema, "serverProfiles", proxy.serverProfiles[0], proxy],
    [proxyFormSchema, "bypassProfiles", bypass, proxy],
    [networkFormSchema, "profiles", parseNetworkFormData({ network: { profiles: { one: {} } } })[0], {}],
    [ec2FormSchema, "tenants", parseEc2FormData({ tenants: { one: {} } })[0], {}],
    [
      imageGenFormSchema,
      "services",
      parseImageGenFormData({ image_gen: { services: { one: { base_url: "https://example.com" } } } }).services[0],
      { active: "one" },
    ],
    [envFormSchema, "projects", parseEnvFormData({ env: { one: { vars: ["HOST"] } } })[0], {}],
    [envProjectsFormSchema, "projects", parseEnvProjectsFormData({ projects: { one: { vars: ["HOST"] } } })[0], {}],
  ] as const;

  it.each(cases)("attaches duplicate IDs to the owning array field (%#)", (schema, field, row, defaults) => {
    const single = { ...defaults, [field]: [row] };
    expect(schema.safeParse(single).success).toBe(true);
    const result = schema.safeParse({ ...single, [field]: [row, { ...row, key: "two", id: " one " }] });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues).toEqual([
        expect.objectContaining({ path: [field, 1, "id"], message: "ID「one」重复" }),
      ]);
    }
  });
});
