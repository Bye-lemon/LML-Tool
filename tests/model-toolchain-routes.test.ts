import { describe, expect, it } from "vitest";
import { getRouteTitle, pathFromToolId, toolIdFromPath } from "@/lib/routes";
import { getVisibleNavGroups } from "@/lib/nav-groups";

describe("model toolchain navigation", () => {
  it.each([
    ["assets-models", "/assets/models", "模型仓库"],
    ["assets-images", "/assets/images", "容器镜像"],
    ["assets-materials", "/assets/materials", "素材搜索"],
    ["llm-benchmark", "/tools/llm-benchmark", "接口压测"],
  ])("resolves %s to an enabled toolchain page", (id, path, title) => {
    expect(pathFromToolId(id)).toBe(path);
    expect(toolIdFromPath(path)).toBe("toolchains");
    expect(getRouteTitle(path)).toBe(title);
    expect(
      getVisibleNavGroups(new Set(["toolchains"]))
        .flatMap((g) => g.items)
        .some((i) => i.id === id),
    ).toBe(true);
    expect(
      getVisibleNavGroups(new Set())
        .flatMap((g) => g.items)
        .some((i) => i.id === id),
    ).toBe(false);
  });
});

it("keeps old model and image shortcuts pointing at the single asset entry", () => {
  expect(pathFromToolId("model-resources")).toBe("/assets/models");
  expect(pathFromToolId("podman-images")).toBe("/assets/images");
  const items = getVisibleNavGroups(new Set(["toolchains"])).flatMap((g) => g.items);
  expect(items.filter((i) => i.id.startsWith("assets-"))).toHaveLength(4);
  expect(pathFromToolId("proxy-convert")).toBe("/proxy-convert");
  expect(getRouteTitle("/proxy-convert")).toBe("获取与加速");
  expect(getRouteTitle("/assets/store")).toBe("获取与加速");
  expect(items.some((i) => ["model-resources", "podman-images"].includes(i.id))).toBe(false);
});
