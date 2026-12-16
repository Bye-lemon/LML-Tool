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
            { name: "recharts", message: "统计图表使用项目 TanStack Charts 入口；Recharts 仅供历史对照夹具。" },
            { name: "lucide-react", message: "图标统一从 src/components/ui/fluent-icons.tsx 具名导入。" },
          ],
          patterns: [
            {
              group: ["recharts/*"],
              message: "统计图表使用项目 TanStack Charts 入口。",
            },
            {
              group: ["@radix-ui/*", "@base-ui/*"],
              message: "通用控件只使用 src/components/ui 的 UI SDK 适配层；不引入第二套通用控件库。",
            },
          ],
        },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector: 'JSXOpeningElement[name.name="input"] > JSXAttribute[name.name="type"][value.value="file"]',
          message: "文件导入统一使用 src/components/ui/file-dropzone.tsx，隐藏原生文件输入。",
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
            { name: "lucide-react", message: "图标统一从 src/components/ui/fluent-icons.tsx 具名导入。" },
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
          patterns: [
            { group: ["recharts/*"], message: "生产统计图表使用项目 TanStack Charts 入口。" },
            {
              group: ["@radix-ui/*", "@base-ui/*"],
              message: "通用控件只使用 src/components/ui 的 UI SDK 适配层；不引入第二套通用控件库。",
            },
            {
              group: ["@ui-sdk/react", "@ui-sdk/react/*", "@ui-sdk/core", "@ui-sdk/core/*"],
              message: "业务页面只从 src/components/ui 导入控件，不直接引用 UI SDK parts。",
            },
          ],
        },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector: 'JSXOpeningElement[name.name="input"] > JSXAttribute[name.name="type"][value.value="file"]',
          message: "文件导入统一使用 src/components/ui/file-dropzone.tsx，隐藏原生文件输入。",
        },
        {
          selector: 'JSXOpeningElement[name.name="input"] > JSXAttribute[name.name="type"][value.value="checkbox"]',
          message: "普通复选框使用项目 Checkbox，保留键盘、禁用和 indeterminate 状态。",
        },
        {
          selector: 'CallExpression[callee.object.name="window"][callee.property.name=/^(confirm|alert|prompt)$/]',
          message: "确认使用 ConfirmProvider/useModals，反馈使用 feedback/toast；禁止浏览器原生确认框。",
        },
        {
          selector: 'CallExpression[callee.name="alert"]',
          message: "反馈使用 src/lib/feedback.ts 或 toast，禁止 window.alert。",
        },
        {
          selector: 'JSXOpeningElement[name.name="input"] > JSXAttribute[name.name="type"][value.value="radio"]',
          message: "单选使用项目 RadioGroup，保留方向键、标签关联与禁用状态。",
        },
        {
          selector:
            'JSXOpeningElement[name.name="input"] > JSXAttribute[name.name="type"][value.value=/^(text|number|search|email|url|tel|password)$/]',
          message: "文本框使用项目 Input，沿用统一的高度、边框与焦点样式。",
        },
      ],
    },
  },
  {
    files: ["src/pages/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: 'JSXOpeningElement[name.name="input"] > JSXAttribute[name.name="type"][value.value="file"]',
          message: "文件导入统一使用 src/components/ui/file-dropzone.tsx，隐藏原生文件输入。",
        },
        {
          selector: 'JSXOpeningElement[name.name="input"] > JSXAttribute[name.name="type"][value.value="checkbox"]',
          message: "普通复选框使用项目 Checkbox，保留键盘、禁用和 indeterminate 状态。",
        },
        {
          selector: 'CallExpression[callee.object.name="window"][callee.property.name=/^(confirm|alert|prompt)$/]',
          message: "确认使用 ConfirmProvider/useModals，反馈使用 feedback/toast；禁止浏览器原生确认框。",
        },
        {
          selector: 'CallExpression[callee.name="alert"]',
          message: "反馈使用 src/lib/feedback.ts 或 toast，禁止 window.alert。",
        },
        {
          selector: 'JSXOpeningElement[name.name="select"]',
          message: "选择器使用项目 Select / NativeSelect，不新增裸 <select>。",
        },
        {
          selector: 'JSXOpeningElement[name.name="input"] > JSXAttribute[name.name="type"][value.value="radio"]',
          message: "单选使用项目 RadioGroup，保留方向键、标签关联与禁用状态。",
        },
        {
          selector:
            'JSXOpeningElement[name.name="input"] > JSXAttribute[name.name="type"][value.value=/^(text|number|search|email|url|tel|password)$/]',
          message: "文本框使用项目 Input，沿用统一的高度、边框与焦点样式。",
        },
      ],
    },
  },
  {
    files: ["src/components/ui/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            { name: "recharts", message: "统计图表使用项目 TanStack Charts 入口。" },
            { name: "lucide-react", message: "图标统一使用 fluent-icons。" },
          ],
          patterns: [
            { group: ["recharts/*"], message: "统计图表使用项目 TanStack Charts 入口。" },
            {
              group: ["@radix-ui/*", "@base-ui/*"],
              message: "不引入第二套通用控件库；UI SDK 适配层是唯一入口。",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/components/development/**/*.{ts,tsx}", "src/pages/toolchains/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: 'JSXOpeningElement[name.name="button"]',
          message: "开发环境与工具链页面使用 Button 或 WorkbenchListRow，不手写按钮结构。",
        },
      ],
    },
  },
  {
    files: ["src/components/ui/file-dropzone.tsx"],
    rules: { "no-restricted-syntax": "off" },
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
