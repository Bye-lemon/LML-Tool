import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { matchRoutes } from "react-router-dom";
import { MANAGED_ROUTE_ENTRIES, MANAGED_TOOL_ROUTES } from "../src/lib/managed-tool-routes";
import { SIDEBAR_NAV_GROUPS, getVisibleNavGroups } from "../src/lib/nav-groups";
import { getRouteTitle, pathFromToolId, ROUTES, toolIdFromPath } from "../src/lib/routes";

describe("cloud, system and tools route metadata", () => {
  it("keeps the managed public paths, titles, feature owners and sidebar order consistent", () => {
    expect(MANAGED_ROUTE_ENTRIES.map((entry) => entry.path)).toEqual([
      "/ec2",
      "/net/proxy",
      "/net/interface",
      "/env",
      "/ports",
      "/ssh",
      "/ssh/forward",
      "/nav",
      "/pdf-viewer",
      "/file-base64",
      "/code-stats",
      "/image-gen",
      "/dsh-plugins",
    ]);
    for (const [key, entry] of Object.entries(MANAGED_TOOL_ROUTES)) {
      expect(ROUTES[key as keyof typeof MANAGED_TOOL_ROUTES]).toBe(entry.path);
      expect(getRouteTitle(entry.path)).toBe(entry.label);
      expect(pathFromToolId(entry.id)).toBe(entry.path);
      expect(toolIdFromPath(entry.path)).toBe(entry.toolId);
      const { group, ...navEntry } = entry;
      expect(SIDEBAR_NAV_GROUPS.find((item) => item.key === group)?.items).toContainEqual(navEntry);
    }
    expect(new Set(MANAGED_ROUTE_ENTRIES.map((entry) => entry.path)).size).toBe(13);
    expect(new Set(MANAGED_ROUTE_ENTRIES.map((entry) => entry.id)).size).toBe(13);
  });

  it("registers each audited page using its shared route constant", () => {
    const main = readFileSync("src/main.tsx", "utf8");
    for (const key of Object.keys(MANAGED_TOOL_ROUTES)) {
      expect(main).toContain(`path={ROUTES.${key}}`);
    }
    // Absolute child routes retain the NetLayout and resolve the existing hashes.
    const routes = [
      { path: "/", children: [{ path: "net", children: [{ path: ROUTES.netProxy }, { path: ROUTES.netInterface }] }] },
    ];
    expect(matchRoutes(routes, "/net/proxy")).toHaveLength(3);
    expect(matchRoutes(routes, "/net/interface")).toHaveLength(3);
  });

  it("shows both network pages under one feature flag and hides unrelated tools", () => {
    const visible = getVisibleNavGroups(new Set(["net"]));
    expect(visible).toHaveLength(1);
    expect(visible[0].items.map((entry) => entry.path)).toEqual(["/net/proxy", "/net/interface"]);
    expect(pathFromToolId("net")).toBe("/net/proxy");
    expect(getRouteTitle("/net/unknown")).toBe("网络");
    expect(toolIdFromPath("/unknown")).toBe("home");
  });
});
