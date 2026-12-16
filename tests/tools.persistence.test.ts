// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ENABLED_TOOLS_KEY, SIDEBAR_EXPANDED_KEY } from "../src/lib/tools-constants";

import {
  loadEnabledTools,
  loadSidebarExpanded,
  saveEnabledTools,
  saveSidebarExpanded,
  syncThemeColorMeta,
} from "../src/lib/tools";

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
        "minimax",
        "code-stats",
        "font-lab",
        "ssh-config",
        "port-forward",
        "dsh-plugins",
        "doc-lint",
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

  it("preserves explicitly selected tools without re-enabling upgrade defaults", () => {
    saveEnabledTools(new Set(["ec2", "env"]));

    expect(loadEnabledTools()).toEqual(new Set(["ec2", "env"]));
  });

  it("preserves an explicitly empty selection across restart", () => {
    saveEnabledTools([]);
    expect(loadEnabledTools()).toEqual(new Set());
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
