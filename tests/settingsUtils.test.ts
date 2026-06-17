import { describe, expect, it } from "vitest";
import { getDefaultMcpToolIdsFromLegacy, llmMaskKey } from "../src/pages/settings/settingsUtils";

describe("llmMaskKey", () => {
  it("masks keys by length", () => {
    expect(llmMaskKey("")).toBe("（未设置）");
    expect(llmMaskKey("short")).toBe("••••");
    expect(llmMaskKey("sk-abcdefghijklmnop")).toBe("••••mnop");
  });
});

describe("getDefaultMcpToolIdsFromLegacy", () => {
  it("includes tools when legacy flags are true or undefined", () => {
    const ids = getDefaultMcpToolIdsFromLegacy({});
    expect(ids).toContain("ec2_list_tenants");
    expect(ids).toContain("proxy_apply");
  });

  it("excludes disabled legacy tool groups", () => {
    const ids = getDefaultMcpToolIdsFromLegacy({
      mcp_tools_ec2: false,
      mcp_tools_network: false,
      mcp_tools_proxy: false,
    });
    expect(ids).toHaveLength(12);
    expect(ids).toContain("ec2_list_tenants");
  });
});
