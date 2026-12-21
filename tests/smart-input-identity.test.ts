import { readFileSync } from "node:fs";
import * as ts from "typescript";
import { describe, expect, it } from "vitest";
import { LEGACY_TOOL_ID_TO_HUB, TOOLS, type ToolId } from "@/lib/tools-constants";
import { findNavItemById, getVisibleNavGroups, SIDEBAR_NAV_GROUPS } from "@/lib/nav-groups";
import { TOOL_ICONS } from "@/lib/tool-icons";
import { getRouteTitle, pathFromToolId, TOOL_ROUTE, toolIdFromPath } from "@/lib/routes";

function read(relativePath: string): string {
  return readFileSync(relativePath, "utf8");
}

// 按 TypeScript AST 读取顶层变量对象字面量的静态键名，兼容标识符键与带引号字符串键；
// 注释、字符串内容与其它对象不会进入结果。
function objectLiteralKeys(source: string, variableName: string): string[] | undefined {
  const file = ts.createSourceFile("source.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let keys: string[] | undefined;
  const visit = (node: ts.Node): void => {
    if (
      keys === undefined &&
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === variableName &&
      node.initializer &&
      ts.isObjectLiteralExpression(node.initializer)
    ) {
      keys = [];
      for (const property of node.initializer.properties) {
        if (ts.isSpreadAssignment(property)) continue;
        const name = property.name;
        if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) {
          keys.push(name.text);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return keys;
}

function routeLine(source: string, path: string): string | undefined {
  return source.split(/\r?\n/).find((line) => line.includes('path="' + path + '"') && line.includes("element="));
}

describe("AC-1 智能输入法模块身份统一", () => {
  it("ToolId 与 TOOLS 使用 smart-input 标识，不再包含 minimax", () => {
    const smartInputId: ToolId = "smart-input";
    expect(smartInputId).toBe("smart-input");
    // @ts-expect-error 旧标识 minimax 不再属于 ToolId
    const legacyId: ToolId = "minimax";
    expect(legacyId).toBe("minimax");

    const tool = TOOLS.find((entry) => entry.id === "smart-input");
    expect(tool, "TOOLS 缺少 smart-input 工具").toBeTruthy();
    expect(tool?.label).toBe("智能输入法");
    expect(
      TOOLS.some((entry) => entry.id === "minimax"),
      "TOOLS 仍包含 minimax 标识",
    ).toBe(false);
  });

  it("侧栏分组 key、标题、item 与可见性使用 smart-input", () => {
    const group = SIDEBAR_NAV_GROUPS.find((entry) => entry.key === "smart-input");
    expect(group, "缺少 smart-input 侧栏分组").toBeTruthy();
    expect(group?.title).toBe("智能输入");
    expect(group?.items).toContainEqual({
      id: "smart-input",
      toolId: "smart-input",
      label: "智能输入法",
      path: "/smart-input",
    });
    expect(SIDEBAR_NAV_GROUPS.some((entry) => entry.key === "minimax")).toBe(false);
    expect(findNavItemById("smart-input")?.toolId).toBe("smart-input");
    expect(getVisibleNavGroups(new Set(["smart-input"])).flatMap((entry) => entry.items)).toEqual([
      {
        id: "smart-input",
        toolId: "smart-input",
        label: "智能输入法",
        path: "/smart-input",
      },
    ]);
    expect(getVisibleNavGroups(new Set(["minimax"])).flatMap((entry) => entry.items)).toEqual([]);
  });

  it("图标映射以 smart-input 为键且移除 minimax 入口", () => {
    expect(TOOL_ICONS["smart-input"], "TOOL_ICONS 缺少 smart-input").toBeTruthy();
    expect(Object.keys(TOOL_ICONS)).not.toContain("minimax");

    const sidebar = read("src/components/layout/AppSidebar.tsx");
    const groupIconKeys = objectLiteralKeys(sidebar, "GROUP_ICON_MAP");
    expect(groupIconKeys, "AppSidebar 缺少 GROUP_ICON_MAP 对象字面量").toBeDefined();
    expect(groupIconKeys ?? [], 'GROUP_ICON_MAP 应以合法对象键 "smart-input" 存在').toContain("smart-input");
    expect(groupIconKeys ?? [], "GROUP_ICON_MAP 不应保留 minimax 键").not.toContain("minimax");
  });

  it("TOOL_ROUTE、pathFromToolId、toolIdFromPath 与路由标题使用 smart-input 与 /smart-input", () => {
    expect(TOOL_ROUTE["smart-input"]).toBe("/smart-input");
    expect(pathFromToolId("smart-input")).toBe("/smart-input");
    expect(toolIdFromPath("/smart-input")).toBe("smart-input");
    expect(getRouteTitle("/smart-input")).toBe("智能输入法");
    expect(getRouteTitle("/minimax/smart-input"), "旧标题键 minimax/smart-input 应被移除").not.toBe("智能输入法");
  });

  it("旧 id minimax 通过 LEGACY_TOOL_ID_TO_HUB 迁移到 smart-input", () => {
    expect(LEGACY_TOOL_ID_TO_HUB["minimax"]).toBe("smart-input");
  });
});

describe("AC-2 路由", () => {
  it("/smart-input 渲染 VoiceInputPage，旧路径重定向到 /smart-input（replace）", () => {
    const main = read("src/main.tsx");

    const pageRoute = routeLine(main, "smart-input");
    expect(pageRoute, '缺少 path="smart-input" 的主路由').toBeTruthy();
    expect(pageRoute).toContain("VoiceInputPage");

    for (const legacyPath of ["minimax/smart-input", "tools/voice-input"]) {
      const redirect = routeLine(main, legacyPath);
      expect(redirect, "缺少旧路径 " + legacyPath + " 的重定向路由").toBeTruthy();
      expect(redirect, legacyPath + " 应重定向到 /smart-input").toContain('Navigate to="/smart-input"');
      expect(redirect, legacyPath + " 重定向应使用 replace").toContain("replace");
    }
  });
});
