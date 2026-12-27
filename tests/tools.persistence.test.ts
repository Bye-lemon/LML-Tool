// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ENABLED_TOOLS_KEY, SIDEBAR_EXPANDED_KEY, SIDEBAR_GROUPS_KEY } from "../src/lib/tools-constants";

import {
  loadEnabledTools,
  loadSidebarExpanded,
  loadSidebarGroupsExpanded,
  saveEnabledTools,
  saveSidebarExpanded,
  saveSidebarGroupsExpanded,
  syncThemeColorMeta,
} from "../src/lib/tools";
import { getPinnedToolIds, getRecentTools } from "../src/lib/toolbox-storage";

const UPGRADE_TOOL_IDS = ["toolchains", "ports"] as const;

describe("tools persistence", () => {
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

  it("loadEnabledTools filters invalid tool ids and migrates upgrade defaults", () => {
    storage.set(ENABLED_TOOLS_KEY, JSON.stringify(["ec2", "invalid", "nav"]));

    expect(loadEnabledTools()).toEqual(
      new Set([
        "ec2",
        "nav",
        "smart-input",
        "code-stats",
        "font-lab",
        "ssh-config",
        "port-forward",
        "dsh-plugins",
        "doc-lint",
        "proxy-convert",
        "scenarios",
        ...UPGRADE_TOOL_IDS,
      ]),
    );
  });

  it("migrates the retired software-source switch into the development workbench", () => {
    storage.set(ENABLED_TOOLS_KEY, JSON.stringify(["ec2", "mirrors"]));

    expect(loadEnabledTools()?.has("toolchains")).toBe(true);
  });

  it("returns null when storage missing or invalid", () => {
    expect(loadEnabledTools()).toBeNull();

    storage.set(ENABLED_TOOLS_KEY, "not-json");

    expect(loadEnabledTools()).toBeNull();
  });

  it("introduces code stats once and preserves an explicit disable", () => {
    storage.set(ENABLED_TOOLS_KEY, JSON.stringify(["ec2"]));
    expect(loadEnabledTools()?.has("code-stats")).toBe(true);
    saveEnabledTools(["ec2"]);
    expect(loadEnabledTools()?.has("code-stats")).toBe(false);
  });

  it("introduces port forwarding once and preserves an explicit disable", () => {
    storage.set(ENABLED_TOOLS_KEY, JSON.stringify(["ec2"]));
    expect(loadEnabledTools()?.has("port-forward")).toBe(true);
    saveEnabledTools(["ec2"]);
    expect(loadEnabledTools()?.has("port-forward")).toBe(false);
  });

  it("introduces dsh plugins once and preserves an explicit disable", () => {
    storage.set(ENABLED_TOOLS_KEY, JSON.stringify(["ec2"]));
    expect(loadEnabledTools()?.has("dsh-plugins")).toBe(true);
    saveEnabledTools(["ec2"]);
    expect(loadEnabledTools()?.has("dsh-plugins")).toBe(false);
  });

  it("introduces font lab once and preserves an explicit disable", () => {
    storage.set(ENABLED_TOOLS_KEY, JSON.stringify(["ec2"]));
    expect(loadEnabledTools()?.has("font-lab")).toBe(true);
    saveEnabledTools(["ec2"]);
    expect(loadEnabledTools()?.has("font-lab")).toBe(false);
  });

  it("introduces SSH config once and preserves an explicit disable", () => {
    storage.set(ENABLED_TOOLS_KEY, JSON.stringify(["ec2"]));
    expect(loadEnabledTools()?.has("ssh-config")).toBe(true);
    saveEnabledTools(["ec2"]);
    expect(loadEnabledTools()?.has("ssh-config")).toBe(false);
  });

  it("introduces scenarios once and preserves an explicit disable", () => {
    storage.set(ENABLED_TOOLS_KEY, JSON.stringify(["ec2"]));
    expect(loadEnabledTools()?.has("scenarios")).toBe(true);
    saveEnabledTools(["ec2"]);
    expect(loadEnabledTools()?.has("scenarios")).toBe(false);
  });

  it("introduces proxy-convert once and preserves an explicit disable", () => {
    storage.set(ENABLED_TOOLS_KEY, JSON.stringify(["ec2"]));
    expect(loadEnabledTools()?.has("proxy-convert")).toBe(true);
    saveEnabledTools(["ec2"]);
    expect(loadEnabledTools()?.has("proxy-convert")).toBe(false);
  });

  it("preserves explicitly selected tools without re-enabling upgrade defaults", () => {
    saveEnabledTools(new Set(["ec2", "env"]));

    expect(loadEnabledTools()).toEqual(new Set(["ec2", "env"]));
  });

  it("preserves an explicitly empty selection across restart", () => {
    saveEnabledTools([]);
    expect(loadEnabledTools()).toEqual(new Set());
  });

  it("AC-4 migrates an enabled legacy minimax id to smart-input and keeps it", () => {
    saveEnabledTools(["ec2"]);
    storage.set(ENABLED_TOOLS_KEY, JSON.stringify(["ec2", "minimax"]));

    const loaded = loadEnabledTools();

    expect(loaded?.has("smart-input")).toBe(true);
    expect(loaded?.has("minimax")).toBe(false);
    expect(loaded?.has("ec2")).toBe(true);
    const saved = JSON.parse(storage.get(ENABLED_TOOLS_KEY) ?? "[]") as string[];
    expect(saved).toContain("smart-input");
    expect(saved).not.toContain("minimax");
  });

  it("AC-4 migrates pinned and recent legacy minimax ids to smart-input", () => {
    storage.set("lml-pinned-tools", JSON.stringify(["minimax", "ec2"]));
    expect(getPinnedToolIds()).toEqual(["smart-input", "ec2"]);
    expect(storage.get("lml-pinned-tools")).not.toContain("minimax");

    storage.set(
      "lml-recent-tools",
      JSON.stringify([
        { id: "minimax", at: 100 },
        { id: "ec2", at: 200 },
      ]),
    );
    expect(getRecentTools()).toEqual([
      { id: "smart-input", at: 100 },
      { id: "ec2", at: 200 },
    ]);
    expect(storage.get("lml-recent-tools")).not.toContain("minimax");
  });

  it("AC-4 keeps smart-input disabled when the legacy discovery marker exists", () => {
    storage.set(ENABLED_TOOLS_KEY, JSON.stringify(["ec2"]));
    storage.set("lml-tool-minimax-discovered", "1");

    const loaded = loadEnabledTools();

    expect(loaded?.has("smart-input"), "旧发现标记存在时不得重新启用 smart-input").toBe(false);
    expect(loaded?.has("minimax")).toBe(false);
    const saved = JSON.parse(storage.get(ENABLED_TOOLS_KEY) ?? "[]") as string[];
    expect(saved).not.toContain("smart-input");
    expect(saved).not.toContain("minimax");
  });

  it("AC-4 migrates the sidebar group expanded key from minimax to smart-input", () => {
    storage.set(SIDEBAR_GROUPS_KEY, JSON.stringify({ minimax: false, tools: true }));

    const loaded = loadSidebarGroupsExpanded();

    expect(loaded).toEqual({ "smart-input": false, tools: true });
    expect(loaded).not.toHaveProperty("minimax");

    saveSidebarGroupsExpanded(loaded);
    expect(storage.get(SIDEBAR_GROUPS_KEY)).not.toContain("minimax");
    expect(JSON.parse(storage.get(SIDEBAR_GROUPS_KEY) ?? "{}")).toEqual({ "smart-input": false, tools: true });
  });

  it("AC-4 new saves contain no minimax identifier", () => {
    saveEnabledTools(["ec2", "smart-input"]);
    expect(storage.get(ENABLED_TOOLS_KEY)).not.toContain("minimax");
    for (const key of storage.keys()) {
      expect(key, "新写入的本地存储键仍含 minimax 标识").not.toContain("minimax");
    }

    saveSidebarGroupsExpanded({ "smart-input": false });
    expect(storage.get(SIDEBAR_GROUPS_KEY)).not.toContain("minimax");
  });

  it("loadSidebarExpanded reads flag", () => {
    expect(loadSidebarExpanded()).toBe(false);

    storage.set(SIDEBAR_EXPANDED_KEY, "1");

    expect(loadSidebarExpanded()).toBe(true);
  });

  it("saveSidebarExpanded persists flag", () => {
    saveSidebarExpanded(true);

    expect(storage.get(SIDEBAR_EXPANDED_KEY)).toBe("1");

    saveSidebarExpanded(false);

    expect(storage.get(SIDEBAR_EXPANDED_KEY)).toBe("0");
  });
});

describe("syncThemeColorMeta", () => {
  let content: string | null;

  beforeEach(() => {
    content = null;

    vi.stubGlobal("document", {
      querySelector: () => ({
        setAttribute: (_name: string, value: string) => {
          content = value;
        },
      }),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sets Windows theme-color for dark mode", () => {
    syncThemeColorMeta("dark");

    expect(content).toBe("#202020");
  });

  it("sets Windows theme-color for light mode", () => {
    syncThemeColorMeta("light");

    expect(content).toBe("#F3F3F3");
  });
});
