// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ENABLED_TOOLS_KEY, SIDEBAR_GROUPS_KEY } from "../src/lib/tools-constants";
import { loadEnabledTools, loadSidebarGroupsExpanded, saveEnabledTools } from "../src/lib/tools";
import { getPinnedToolIds, getRecentTools } from "../src/lib/toolbox-storage";

const SMART_INPUT_DISCOVERED_KEY = "lml-tool-smart-input-discovered";
const LEGACY_MINIMAX_DISCOVERED_KEY = "lml-tool-minimax-discovered";

describe("smart-input legacy state migration", () => {
  const storage = new Map<string, string>();

  beforeEach(() => {
    storage.clear();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, value);
      },
      removeItem: (key: string) => {
        storage.delete(key);
      },
      clear: () => storage.clear(),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("deduplicates legacy minimax and smart-input enabled ids and writes only the new id", () => {
    saveEnabledTools(["ec2"]);
    storage.set(ENABLED_TOOLS_KEY, JSON.stringify(["minimax", "smart-input", "ec2"]));

    const loaded = loadEnabledTools();

    expect(loaded?.has("smart-input")).toBe(true);
    expect(loaded?.has("minimax")).toBe(false);
    const saved = JSON.parse(storage.get(ENABLED_TOOLS_KEY) ?? "[]") as string[];
    expect(saved.filter((id) => id === "smart-input")).toHaveLength(1);
    expect(saved).not.toContain("minimax");
  });

  it("writes only the new discovery key and treats either discovery key as discovered", () => {
    saveEnabledTools(["ec2"]);
    for (const key of storage.keys()) {
      expect(key).not.toContain("minimax");
    }
    expect(storage.get(SMART_INPUT_DISCOVERED_KEY)).toBe("1");

    for (const key of [SMART_INPUT_DISCOVERED_KEY, LEGACY_MINIMAX_DISCOVERED_KEY]) {
      storage.clear();
      storage.set(ENABLED_TOOLS_KEY, JSON.stringify(["ec2"]));
      storage.set(key, "1");

      expect(loadEnabledTools()?.has("smart-input")).toBe(false);
    }
  });

  it("prefers the new sidebar group key when both new and legacy keys exist", () => {
    storage.set(SIDEBAR_GROUPS_KEY, JSON.stringify({ minimax: true, "smart-input": false, tools: true }));

    const loaded = loadSidebarGroupsExpanded();

    expect(loaded).toEqual({ "smart-input": false, tools: true });
    expect(loaded).not.toHaveProperty("minimax");
  });

  it("deduplicates pinned and recent entries that contain both legacy and new ids", () => {
    storage.set("lml-pinned-tools", JSON.stringify(["minimax", "smart-input", "ec2"]));
    expect(getPinnedToolIds()).toEqual(["smart-input", "ec2"]);

    storage.set(
      "lml-recent-tools",
      JSON.stringify([
        { id: "minimax", at: 300 },
        { id: "smart-input", at: 200 },
        { id: "ec2", at: 100 },
      ]),
    );
    expect(getRecentTools()).toEqual([
      { id: "smart-input", at: 300 },
      { id: "ec2", at: 100 },
    ]);
  });
});
