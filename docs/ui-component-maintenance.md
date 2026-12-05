# UI 组件维护与新工作台约定

本项目使用 `src/components/ui` 作为 UI SDK 行为适配层：行为、ARIA、焦点与键盘由 `@ui-sdk/react` + `@ui-sdk/core` 提供，视觉仍由现有 Windows 语义类与 Tailwind 负责。两个包锁定同一精确 beta 版本（当前 `0.1.0-beta.24`，不使用 `^`）；组件源码受版本控制，Windows 语义颜色、焦点、禁用态与高对比度是本地产品契约。更新依赖不会自动更新这些源码。使用 SDK 前先读 `node_modules/@ui-sdk/react/docs/llms.txt` 与对应 `docs/components/<name>.md`。

## 新页面选择

- 两栏大工作台使用 `WorkbenchSplit`（内部基于 UI SDK `Resizable`），传入唯一且稳定的 `storageKey`、有意义的分隔条 `label`、两侧逻辑像素下限和默认比例。组件按实际容器宽度切换上下布局，比例仅保存于本机；不保存页面正文。默认不把用户已有比例强制改回新默认值。
- 需要 Agent 读取/选择表格行时，用 `TableAgent` 包住现有表格，传稳定行 ID 的 `items`、当前 `value` 与 `onValueChange`；不要为了 Agent 重写 TanStack 表格或暴露整张表 DOM。
- 分隔条支持指针拖动、左右方向键、Shift 加速、Home/End 到最小/最大值，Enter 或双击恢复默认比例。页面保留各自的内容滚动和 F6 分区。嵌套复杂布局前先确定唯一负责滚动的容器。
- React Hook Form 表单继续使用 `FormField`、`FormItem`、`FormControl`、`FormMessage`。简单本地状态字段使用 `Field` 包住单个控件，统一 label、说明及错误关联；`busy` 表示状态，控件自身的 `disabled` 和提交防重仍由页面负责。
- `ObjectMenu` 用于命名的业务对象：左键、右键、菜单键和 Shift+F10 打开同一组操作。它复用 UI SDK `Menu`（`MenuContextTrigger`）的焦点管理、方向键和 Escape 行为，浮层走浏览器 top layer；不要拦截文本、输入框或整个页面的系统右键菜单。破坏性操作仍走已有影响范围确认流程。
- 文件导入继续使用 `FileDropzone`。HTML File 只读取浏览器授权的字节；原生文件路径必须来自经过授权的原生选择或启动参数流程，不能通过 `File.name` 或附加的 `path` 字段获得磁盘权限。

## UI SDK 与适配层更新步骤

1. 锁定精确版本升级：同时更新 `@ui-sdk/react` 与 `@ui-sdk/core` 到同一个 beta 版本（不使用 `^`），先在临时分支验证。读 `node_modules/@ui-sdk/react/docs/llms.txt` 和受影响组件的 `docs/components/<name>.md`，记录上游版本、变更与已知问题；不要直接批量覆盖 `src/components/ui`。
2. 比较 parts 组合、`render` 合并、`data-*` 状态属性、焦点恢复、键盘语义及无障碍关联。差异在 `src/components/ui` 适配层内消化，保留 `windows-*` 类、设计 token、`press-feedback` 和公共 API；业务页面不感知 SDK props。
3. 新增能力前先检查现有 UI SDK parts 是否已提供；不新增 Radix/shadcn 依赖，不引入 `@ui-sdk/core/web.css` 或第二套视觉。浮层统一用浏览器 top layer，检查父级 `> *` / `space-y-*` / `divide-y` 选择器与事件冒泡。当前分栏组件不引入第二套布局状态库，对象菜单复用 `Menu`。
4. 运行受影响组件的定向测试和类型检查；发布前统一检查浅色、深色、高对比度、缩放/窄窗、键盘、禁用和加载状态。后台 DOM 测试不等同于 Windows 原生窗口视觉验收。
5. Beta 升级门槛：升级 PR 附上游版本与变更摘要、组件契约测试（ARIA/焦点/键盘/top layer）、主题与窄窗走查、bundle 净增记录及单适配器回滚点；任一核心交互回归就回退该版本，不在业务页面加兼容分支。无法兼容时按 Apache-2.0 打补丁或回退单个适配器。

当前接入：文本对比双输入与结果、PDF 与注释、Embedding 语料建库与模拟检索。当前对象菜单接入 PDF 文件标题，不修改注释正文的文本选择行为。
