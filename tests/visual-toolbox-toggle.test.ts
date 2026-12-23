import { afterEach, describe, expect, it, vi } from "vitest";
import { TOOLS } from "@/lib/tools-constants";
import { getVisibleNavGroups, SIDEBAR_NAV_GROUPS } from "@/lib/nav-groups";
import { getRouteTitle, pathFromToolId, ROUTES, toolIdFromPath, TOOL_ROUTE } from "@/lib/routes";
import { loadEnabledTools, saveEnabledTools } from "@/lib/tools";

const NEW_VISUAL_TOOL_IDS = ["morphology", "filter-lab", "detect-lab", "webcam-capture"] as const;
const OTHER_VISUAL_TOOL_IDS = [
  "font-lab",
  "look-scanned",
  "color-lab",
  "analytics-lab",
  "segment-lab",
  "geom-lab",
  "template-match",
  "image-diff",
  "cv-bench",
] as const;

function visualGroupItems(enabled: Iterable<string>) {
  const group = getVisibleNavGroups(new Set(enabled)).find((entry) => entry.key === "visual");
  return group?.items.map((item) => item.toolId) ?? [];
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("visual toolbox new tool registration and feature toggle", () => {
  it("AC-02 registers all 4 new visual tools in the registry, routes and sidebar visual group", () => {
    const toolIds = new Set(TOOLS.map((tool) => tool.id));
    const visualGroup = SIDEBAR_NAV_GROUPS.find((group) => group.key === "visual");
    expect(visualGroup, "侧栏必须有 visual 分组").toBeDefined();
    for (const id of NEW_VISUAL_TOOL_IDS) {
      expect(toolIds.has(id), `工具注册表缺少 ${id}`).toBe(true);
      const navItem = visualGroup?.items.find((item) => item.toolId === id);
      expect(navItem, `visual 分组缺少 ${id} 的导航项`).toBeDefined();
      expect(TOOL_ROUTE[id], `TOOL_ROUTE 缺少 ${id}`).toBe(navItem!.path);
      expect(pathFromToolId(id), `pathFromToolId(${id})`).toBe(navItem!.path);
      expect(toolIdFromPath(navItem!.path), `toolIdFromPath(${navItem!.path})`).toBe(id);
      expect(getRouteTitle(navItem!.path), `路由标题 ${navItem!.path}`).toBe(navItem!.label);
    }
    expect(TOOL_ROUTE.morphology).toBe(ROUTES.morphology);
    expect(TOOL_ROUTE["filter-lab"]).toBe(ROUTES.filterLab);
    expect(TOOL_ROUTE["detect-lab"]).toBe(ROUTES.detect);
    expect(TOOL_ROUTE["webcam-capture"]).toBe(ROUTES.webcamCapture);
  });

  it("AC-02 shows the 4 new tools in the visual group when enabled and keeps other visual tools visible", () => {
    const visible = visualGroupItems([...NEW_VISUAL_TOOL_IDS, ...OTHER_VISUAL_TOOL_IDS]);
    for (const id of NEW_VISUAL_TOOL_IDS) expect(visible, `已启用时 ${id} 应出现在 visual 分组`).toContain(id);
    for (const id of OTHER_VISUAL_TOOL_IDS) expect(visible, `其他视觉工具 ${id} 不应被隐藏`).toContain(id);
  });

  it.each(NEW_VISUAL_TOOL_IDS)("AC-02 hides %s when only that tool id is removed from enabledToolIds", (disabled) => {
    const enabled = new Set<string>([...NEW_VISUAL_TOOL_IDS, ...OTHER_VISUAL_TOOL_IDS]);
    enabled.delete(disabled);
    const visible = visualGroupItems(enabled);
    expect(visible, `关闭 ${disabled} 后不应再出现`).not.toContain(disabled);
    for (const other of NEW_VISUAL_TOOL_IDS) if (other !== disabled) expect(visible).toContain(other);
    for (const other of OTHER_VISUAL_TOOL_IDS) expect(visible).toContain(other);
  });

  it("AC-02 removes all 4 new tools from navigation when none of them are enabled", () => {
    const visible = visualGroupItems(["font-lab", "cv-bench"]);
    for (const id of NEW_VISUAL_TOOL_IDS) expect(visible).not.toContain(id);
    expect(visible.sort()).toEqual(["cv-bench", "font-lab"]);
    expect(getVisibleNavGroups(new Set()).flatMap((g) => g.items)).toHaveLength(0);
  });

  it("AC-02 persists disabled new visual tools and keeps them out of the enabled set after reload", () => {
    const storage = new Map<string, string>();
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
    saveEnabledTools(["font-lab", "cv-bench"]);
    const loaded = loadEnabledTools();
    expect(loaded).toEqual(new Set(["font-lab", "cv-bench"]));
    for (const id of NEW_VISUAL_TOOL_IDS) {
      expect(loaded?.has(id), `禁用 ${id} 后 loadEnabledTools 不应再包含它`).toBe(false);
    }
    expect(visualGroupItems(loaded ?? new Set()).sort()).toEqual(["cv-bench", "font-lab"]);
  });
});
