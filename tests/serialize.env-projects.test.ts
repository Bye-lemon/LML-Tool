import { describe, expect, it } from "vitest";
import {
  createEmptyEnvProjectDef,
  nextUniqueId,
  parseEnvProjectsFormData,
  serializeEnvProjectsForm,
} from "../src/pages/settings/config-forms/serialize";

describe("env-projects serialize", () => {
  it("roundtrips project definitions", () => {
    const src = {
      projects: {
        anthropic: {
          label: "Anthropic",
          vars: ["ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL"],
          secret_vars: ["ANTHROPIC_API_KEY"],
        },
      },
    };
    const rows = parseEnvProjectsFormData(src);
    expect(rows).toHaveLength(1);
    expect(rows[0].vars).toEqual(["ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL"]);
    expect(rows[0].secretVars).toEqual(["ANTHROPIC_API_KEY"]);
    expect(serializeEnvProjectsForm(rows)).toEqual(src);
  });

  it("uppercases vars on parse", () => {
    const rows = parseEnvProjectsFormData({
      projects: { demo: { label: "Demo", vars: ["foo_bar"] } },
    });
    expect(rows[0].vars).toEqual(["FOO_BAR"]);
  });

  it("skips projects without vars on serialize", () => {
    const out = serializeEnvProjectsForm([
      { key: "1", id: "empty", label: "Empty", vars: [""], secretVars: [] },
    ]);
    expect(out).toEqual({ projects: {} });
  });
});

describe("nextUniqueId", () => {
  it("finds first unused suffix", () => {
    expect(nextUniqueId("item_", ["item_0", "item_1"])).toBe("item_2");
  });
});

describe("createEmptyEnvProjectDef", () => {
  it("creates unique project id", () => {
    const row = createEmptyEnvProjectDef(["project_0"]);
    expect(row.id).toBe("project_1");
    expect(row.vars).toEqual([""]);
  });
});
