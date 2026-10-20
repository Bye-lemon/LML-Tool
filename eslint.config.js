import eslint from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import jsxA11y from "eslint-plugin-jsx-a11y";
import { REACT_COMPILER_FILES } from "./scripts/react-compiler-scope.mjs";

export default tseslint.config(
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["src/**/*.{ts,tsx}", "tests/**/*.{ts,tsx}"],
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
      "jsx-a11y": jsxA11y,
    },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      ...jsxA11y.configs.recommended.rules,
      "jsx-a11y/heading-has-content": "off",
      "jsx-a11y/click-events-have-key-events": "error",
      "jsx-a11y/no-noninteractive-element-interactions": "warn",
      "jsx-a11y/label-has-associated-control": [
        "warn",
        {
          controlComponents: ["Input", "Textarea", "NativeSelect", "Checkbox", "RadioGroupItem"],
          depth: 3,
        },
      ],
      "jsx-a11y/no-autofocus": "warn",
      "react-refresh/only-export-components": "off",
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
    },
  },
  {
    files: REACT_COMPILER_FILES,
    rules: reactHooks.configs.flat.recommended.rules,
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            { name: "recharts", message: "生产统计图表使用项目 TanStack Charts 入口；Recharts 仅供历史对照夹具。" },
          ],
          patterns: ["recharts/*"],
        },
      ],
    },
  },
  {
    files: ["src/pages/**/*.{ts,tsx}", "src/components/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            { name: "recharts", message: "生产统计图表使用项目 TanStack Charts 入口。" },
            {
              name: "@tauri-apps/api/core",
              importNames: ["invoke"],
              message: "视图调用类型化领域 API；原始 IPC 在 lib 领域边界封装。",
            },
            {
              name: "@/lib/command-error",
              importNames: ["invokeCommand"],
              message: "视图调用类型化领域 API，不直接拼接 IPC 命令名。",
            },
          ],
          patterns: ["recharts/*"],
        },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector: 'JSXOpeningElement[name.name="input"] > JSXAttribute[name.name="type"][value.value="checkbox"]',
          message: "普通复选框使用项目 Checkbox，保留键盘、禁用和 indeterminate 状态。",
        },
      ],
    },
  },
  {
    files: ["src/**/*.{js,mjs}", "tests/**/*.mjs"],
    languageOptions: {
      globals: {
        document: "readonly",
        window: "readonly",
      },
    },
    rules: {
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
    },
  },
  {
    ignores: ["dist/**", "src-tauri/**", "node_modules/**"],
  },
);
