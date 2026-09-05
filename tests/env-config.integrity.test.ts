import { describe, expect, it } from "vitest";
import {
  createEmptyEnvProjectDef,
  parseEnvFormData,
  parseEnvProjectsFormData,
  serializeEnvForm,
  serializeEnvProjectsForm,
} from "@/pages/settings/config-forms/serialize";
import { envFormSchema, envProjectsFormSchema } from "@/pages/settings/config-forms/schemas";

function profiles() {
  return parseEnvFormData({
    env: {
      demo: {
        vars: ["api_key", "host"],
        secret_vars: [],
        active: "one",
        profiles: { one: { api_key: "test-only", host: "localhost" } },
      },
    },
  });
}

describe("environment configuration integrity", () => {
  it("keeps a new unsaved project new across Raw round trips and further renames", () => {
    const project = createEmptyEnvProjectDef([]);
    project.vars = ["HOST"];
    const rows = parseEnvProjectsFormData(serializeEnvProjectsForm([project]));
    rows[0].id = "renamed_before_save";
    rows[0].vars = ["NEW_HOST"];
    expect(serializeEnvProjectsForm(rows)).toMatchObject({
      projects: { renamed_before_save: { __source_id: "", vars: ["NEW_HOST"] } },
    });
    expect(
      (serializeEnvProjectsForm(rows).projects as Record<string, Record<string, unknown>>).renamed_before_save
        .__var_renames,
    ).toBeUndefined();
  });
  it("preserves prototype-like IDs as ordinary own properties", () => {
    const rows = [{ key: "one", id: "__proto__", label: "Demo", vars: ["HOST"], secretVars: [] }];
    const definitions = serializeEnvProjectsForm(rows);
    expect(Object.keys(definitions.projects as object)).toEqual(["__proto__"]);
    const values = profiles();
    values[0].id = "__proto__";
    values[0].profiles[0].id = "__proto__";
    values[0].active = "__proto__";
    const out = serializeEnvForm(values) as { env: Record<string, { profiles: Record<string, unknown> }> };
    expect(Object.keys(out.env)).toEqual(["__proto__"]);
    expect(Object.keys(out.env.__proto__.profiles)).toEqual(["__proto__"]);
  });
  it("allows deleting the final project definition", () => {
    expect(envProjectsFormSchema.safeParse({ projects: [] }).success).toBe(true);
    expect(serializeEnvProjectsForm([])).toEqual({ projects: {} });
  });
  it("preserves lowercase profile values when canonicalizing names", () => {
    const rows = profiles();
    expect(rows[0].profiles[0].values).toEqual({ API_KEY: "test-only", HOST: "localhost" });
    expect(serializeEnvForm(rows)).toMatchObject({
      env: { demo: { secret_vars: [], profiles: { one: { API_KEY: "test-only", HOST: "localhost" } } } },
    });
  });
  it("rejects duplicate profile IDs at the field and serialization boundaries", () => {
    const rows = profiles();
    rows[0].profiles.push({ ...rows[0].profiles[0], key: "two", id: " one " });
    const result = envFormSchema.safeParse({ projects: rows });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues[0].path).toEqual(["projects", 0, "profiles", 1, "id"]);
    expect(() => serializeEnvForm(rows)).toThrow("Profile ID");
  });
  it.each([[""], ["HOST", "host"], ["BAD.NAME"]])("rejects invalid variable definitions %j", (...vars) => {
    const rows = [{ key: "one", id: "demo", label: "Demo", vars, secretVars: [] }];
    expect(envProjectsFormSchema.safeParse({ projects: rows }).success).toBe(false);
    expect(() => serializeEnvProjectsForm(rows)).toThrow("变量名");
  });
  it("records rename origins through Editor / Raw round trips", () => {
    const rows = parseEnvProjectsFormData({ projects: { demo: { vars: ["TOKEN"], secret_vars: ["TOKEN"] } } });
    rows[0].id = "renamed";
    rows[0].vars[0] = "NEW_TOKEN";
    rows[0].secretVars = ["NEW_TOKEN"];
    const serialized = serializeEnvProjectsForm(rows);
    expect(serialized).toMatchObject({
      projects: { renamed: { __source_id: "demo", __var_renames: { NEW_TOKEN: "TOKEN" } } },
    });
    expect(serializeEnvProjectsForm(parseEnvProjectsFormData(serialized))).toEqual(serialized);
  });
  it("retains explicit empty secret rules", () => {
    const rows = parseEnvProjectsFormData({ projects: { demo: { vars: ["API_KEY"], secret_vars: [] } } });
    expect(rows[0].secretVars).toEqual([]);
    expect(serializeEnvProjectsForm(rows)).toMatchObject({ projects: { demo: { secret_vars: [] } } });
  });
  it("rejects a dangling active record", () => {
    const rows = profiles();
    rows[0].active = "missing";
    expect(envFormSchema.safeParse({ projects: rows }).success).toBe(false);
    expect(() => serializeEnvForm(rows)).toThrow("Profile 不存在");
  });
});
