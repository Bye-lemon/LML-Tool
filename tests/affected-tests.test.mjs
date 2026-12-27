import { describe, expect, it } from "vitest";
import { classifyChanges, vitestArgs } from "../scripts/affected-tests.mjs";

describe("classifyChanges", () => {
  it("文档改动不跑前端用例", () => {
    expect(classifyChanges(["AGENTS.md", "docs/design-spec.md", "LICENSE"]).decision).toBe("none");
  });

  it("共享面、测试基础设施与共享夹具回退全量", () => {
    const files = [
      "vite.config.js",
      "package.json",
      "tests/setup.ts",
      "tests/helpers/form-control.ts",
      "src/components/ui/button.tsx",
      "src/types/ipc.ts",
      "src/lib/generated/specta-bindings.ts",
      "src/lib/utils.ts",
      "src/main.tsx",
    ];
    for (const file of files) expect(classifyChanges([file]).decision, file).toBe("full");
  });

  it("页面与单个测试文件按 import 图选子集", () => {
    expect(classifyChanges(["src/pages/settings/NetworkProxySettings.tsx"])).toMatchObject({
      decision: "subset",
      files: ["src/pages/settings/NetworkProxySettings.tsx"],
    });
    expect(classifyChanges(["tests/routes.test.ts"]).files).toEqual(["tests/routes.test.ts"]);
  });

  it("全量优先于子集，并给出触发原因", () => {
    const plan = classifyChanges(["src/pages/settings/NetworkProxySettings.tsx", "src/components/ui/button.tsx"]);
    expect(plan.decision).toBe("full");
    expect(plan.triggers.map((trigger) => trigger.path)).toEqual(["src/components/ui/button.tsx"]);
    expect(plan.triggers[0].reason).toContain("共享面");
  });

  it("文档与子集混合时只保留子集文件", () => {
    expect(classifyChanges(["src/lib/visual/workspace.ts", "README.md"])).toMatchObject({
      decision: "subset",
      files: ["src/lib/visual/workspace.ts"],
    });
  });

  it("Rust、脚本、冒烟脚本与 Python 测试不触发前端用例", () => {
    const files = [
      "src-tauri/src/commands/ec2.rs",
      "scripts/pre-commit.mjs",
      "tests/smoke/home-workbench.mjs",
      "tests/nlp-conversion.test.py",
    ];
    for (const file of files) expect(classifyChanges([file]).decision, file).toBe("none");
  });

  it("未归类路径保守回退全量", () => {
    expect(classifyChanges(["index.html"]).decision).toBe("full");
  });

  it("反斜杠路径按同一规则归一化", () => {
    expect(classifyChanges(["src\\components\\ui\\button.tsx"]).decision).toBe("full");
  });
});

describe("vitestArgs", () => {
  it("全量走 run 子命令", () => {
    const args = vitestArgs({ decision: "full", files: [], triggers: [] }, "report.json");
    expect(args[0]).toBe("run");
    expect(args).not.toContain("related");
  });

  it("子集走 related --run，并带上选中文件与 JSON 报告", () => {
    const args = vitestArgs({ decision: "subset", files: ["src/a.ts", "tests/b.test.ts"], triggers: [] }, "r.json");
    expect(args.slice(0, 2)).toEqual(["related", "--run"]);
    expect(args).toContain("--outputFile.json=r.json");
    expect(args.slice(-2)).toEqual(["src/a.ts", "tests/b.test.ts"]);
  });
});
