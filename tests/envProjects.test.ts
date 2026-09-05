import { describe, expect, it } from "vitest";
import {
  colorForEnvProject,
  isSecretEnvVar,
  isVarSecret,
  newProfileId,
  newProjectId,
  suggestSecretVars,
} from "../src/lib/envProjects";

describe("isSecretEnvVar", () => {
  it("detects common secret patterns", () => {
    expect(isSecretEnvVar("AWS_SECRET_ACCESS_KEY")).toBe(true);
    expect(isSecretEnvVar("DB_PASSWORD")).toBe(true);
    expect(isSecretEnvVar("GITHUB_TOKEN")).toBe(true);
    expect(isSecretEnvVar("OPENAI_API_KEY")).toBe(true);
    expect(isSecretEnvVar("MY_KEY")).toBe(true);
  });

  it("returns false for plain vars", () => {
    expect(isSecretEnvVar("NPM_CONFIG_REGISTRY")).toBe(false);
    expect(isSecretEnvVar("PATH")).toBe(false);
  });
});

describe("isVarSecret", () => {
  it("uses explicit secret_vars when provided", () => {
    expect(isVarSecret("FOO", ["FOO"])).toBe(true);
    expect(isVarSecret("API_KEY", ["OTHER"])).toBe(false);
    expect(isVarSecret("REGISTRY", [])).toBe(false);
  });

  it("uses heuristics only when secret_vars is omitted", () => {
    expect(isVarSecret("API_KEY")).toBe(true);
    expect(isVarSecret("API_KEY", [])).toBe(false);
    expect(isVarSecret("REGISTRY", [])).toBe(false);
  });
});

describe("suggestSecretVars", () => {
  it("filters blank and suggests secret-like names", () => {
    expect(suggestSecretVars(["", "  ", "TOKEN", "HOST"])).toEqual(["TOKEN"]);
  });
});

describe("newProfileId / newProjectId", () => {
  it("increments until unique", () => {
    expect(newProfileId("p", ["p0", "p1"])).toBe("p2");
    expect(newProjectId(["project_0", "project_1"])).toBe("project_2");
  });
});

describe("colorForEnvProject", () => {
  it("is stable for same id", () => {
    expect(colorForEnvProject("npm")).toBe(colorForEnvProject("npm"));
  });

  it("differs for different ids", () => {
    expect(colorForEnvProject("npm")).not.toBe(colorForEnvProject("pip"));
  });
});
