// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { getRouteTitle, pathFromToolId, readHashPath, ROUTES, toolIdFromPath } from "../src/lib/routes";

describe("toolIdFromPath", () => {
  it("maps known routes", () => {
    expect(toolIdFromPath("/ec2")).toBe("ec2");
    expect(toolIdFromPath("/settings/general")).toBe("settings");
    expect(toolIdFromPath("/pdf-viewer")).toBe("pdf-viewer");
    expect(toolIdFromPath("/code-stats")).toBe("code-stats");
    expect(toolIdFromPath("/font-lab")).toBe("font-lab");
  });

  it("falls back to home for unknown paths", () => {
    expect(toolIdFromPath("/unknown")).toBe("home");
    expect(toolIdFromPath("/")).toBe("home");
  });
});

describe("pathFromToolId", () => {
  it("maps tool ids to paths", () => {
    expect(pathFromToolId("ec2")).toBe(ROUTES.ec2);
    expect(pathFromToolId("nav")).toBe(ROUTES.nav);
    expect(pathFromToolId("code-stats")).toBe(ROUTES.codeStats);
    expect(pathFromToolId("font-lab")).toBe(ROUTES.fontLab);
    expect(pathFromToolId("net")).toBe(ROUTES.netProxy);
    expect(pathFromToolId("missing")).toBe(ROUTES.home);
  });
});

describe("getRouteTitle", () => {
  it("returns tool titles", () => {
    expect(getRouteTitle("/ec2")).toBe("EC2 机器");
    expect(getRouteTitle("/home")).toBe("Home");
    expect(getRouteTitle("/code-stats")).toBe("代码量统计");
    expect(getRouteTitle("/font-lab")).toBe("字体排版实验室");
  });

  it("resolves tool management subpage titles", () => {
    expect(getRouteTitle("/net/proxy/manage")).toBe("本地代理 · 代理与排除规则");
    expect(getRouteTitle("/env/projects")).toBe("环境变量 · 项目管理");
    expect(getRouteTitle("/nav/sync")).toBe("网页导航 · 在线同步");
  });

  it("returns settings section titles", () => {
    expect(getRouteTitle("/settings/data")).toBe("设置 · 数据与存储");
    expect(getRouteTitle("/settings/custom-section")).toBe("设置 · custom-section");
  });
});

describe("readHashPath", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("parses hash deep links", () => {
    vi.stubGlobal("window", { location: { hash: "#/ec2" } });
    expect(readHashPath()).toBe("/ec2");

    vi.stubGlobal("window", { location: { hash: "#ec2" } });
    expect(readHashPath()).toBe("/ec2");
  });

  it("returns null for empty hash", () => {
    vi.stubGlobal("window", { location: { hash: "" } });
    expect(readHashPath()).toBeNull();

    vi.stubGlobal("window", { location: { hash: "#/" } });
    expect(readHashPath()).toBeNull();
  });
});
