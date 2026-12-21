import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();

function walk(dir: string, files: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const stat = statSync(full);
    if (stat.isDirectory()) walk(full, files);
    else if (/\.(ts|tsx)$/.test(name)) files.push(full);
  }
  return files;
}

function voiceFeatureFiles(): string[] {
  const roots = [join(root, "src", "pages"), join(root, "src", "components")];
  const all = roots.flatMap((dir) => {
    try {
      return walk(dir);
    } catch {
      return [];
    }
  });
  return all.filter((file) => {
    const rel = relative(root, file).replace(/\\/g, "/").toLowerCase();
    return rel.includes("voice") && !rel.includes("overlay");
  });
}

function read(file: string): string {
  return readFileSync(file, "utf8");
}

describe("智能输入法源码约束（AC-2 / AC-15 / AC-19）", () => {
  it("AC-2 / AC-15 页面源码不使用 NativeSelect、原生 select、引文空态、硬编码断点与旧文案", () => {
    const files = voiceFeatureFiles();
    expect(files.length).toBeGreaterThan(0);
    const forbidden: Array<[string, RegExp]> = [
      ["NativeSelect", /NativeSelect/],
      ["原生 select", /<select[\s>]/],
      ["空态引文属性", /\bquote(?:By)?\s*=/],
      ["lg: 硬编码断点", /\blg:/],
      ["固定 55vh/60vh 视口高度", /(?:55|60)vh/],
      ["text-[0.8125rem] 任意字号", /text-\[0\.8125rem\]/],
      ["页面内自写 sticky 保存栏", /sticky\s+bottom-0/],
      ["window.confirm/alert", /window\.(?:confirm|alert|prompt)\s*\(/],
    ];
    for (const file of files) {
      const source = read(file);
      for (const [label, pattern] of forbidden) {
        expect(pattern.test(source), `${relative(root, file)} 不得包含 ${label}`).toBe(false);
      }
    }
  });

  it("AC-19 页面源码复用共享控件，不直接引用 UI SDK 或第三方控件库", () => {
    const files = voiceFeatureFiles();
    const imported = new Set<string>();
    for (const file of files) {
      const source = read(file);
      expect(
        /from\s+["'](?:@ui-sdk|@radix-ui|@base-ui|lucide-react|recharts)/.test(source),
        `${relative(root, file)} 不得直接引用 UI SDK 或第三方控件库`,
      ).toBe(false);
      for (const match of source.matchAll(
        /import\s*(?:type\s*)?\{([^}]+)\}\s*from\s*["'](@\/components\/(?:ui|layout|settings)\/[^"']+)["']/g,
      )) {
        for (const specifier of match[1].split(",")) {
          const name = specifier.trim().split(/\s+as\s+/)[0];
          if (name) imported.add(name);
        }
      }
    }
    for (const name of [
      "Card",
      "Button",
      "Switch",
      "Input",
      "Textarea",
      "Select",
      "Tabs",
      "Badge",
      "HelpTooltip",
      "EmptyState",
      "Spinner",
    ]) {
      expect(imported.has(name), `未从共享组件导入 ${name}`).toBe(true);
    }
    expect(
      imported.has("ScrollArea") || imported.has("TableScrollRegion"),
      "未复用共享滚动区 ScrollArea 或 TableScrollRegion",
    ).toBe(true);
    expect(
      imported.has("SettingsRow") || imported.has("SettingsSection"),
      "未复用共享设置行 SettingsRow 或 SettingsSection",
    ).toBe(true);
  });
});

describe("智能输入法 IPC 契约（AC-17）", () => {
  it("AC-2 /smart-input 渲染 VoiceInputPage，旧路由 tools/voice-input 与 /minimax/smart-input 重定向到 /smart-input", () => {
    const source = read(join(root, "src", "main.tsx"));
    const lines = source.split(/\r?\n/);
    for (const legacyPath of ["tools/voice-input", "minimax/smart-input"]) {
      const redirect = lines.find((line) => line.includes(`path="${legacyPath}"`));
      expect(redirect, `缺少旧路由 ${legacyPath} 的重定向`).toBeTruthy();
      expect(redirect).toContain('Navigate to="/smart-input"');
      expect(redirect).toContain("replace");
    }
    const page = lines.find((line) => line.includes('path="smart-input"'));
    expect(page, "缺少 /smart-input 页面路由").toBeTruthy();
    expect(page).toContain("VoiceInputPage");
  });

  it("AC-17 src/lib/voice-input.ts 保留原有 IPC 命令名", () => {
    const source = read(join(root, "src", "lib", "voice-input.ts"));
    for (const command of [
      "voice_input_settings",
      "voice_input_save_settings",
      "voice_input_status",
      "voice_input_cancel",
      "voice_input_devices",
      "voice_input_provider_status",
      "voice_history_list",
      "voice_history_correct",
      "voice_history_delete",
      "voice_history_clear",
      "voice_history_suggestions",
    ]) {
      expect(source, `缺少 IPC 命令 ${command}`).toContain(`"${command}"`);
    }
  });
});
