# Fluent 迁移清理与 Code Review

日期：2026-09-21。状态：用户已确认全部清理与修复范围，清单已执行。以下问题描述保留为修复前证据。

## 审查范围与方法

- 当前工作区的 Fluent/Mica 主题、共享 UI/layout/settings 组件及直接调用位置。
- 使用 oil-frontend 的组件归属、旧实现清理和视觉工程规则；共享组件另做无历史上下文独立审查。
- 使用 TypeScript AST 提取公开声明，再用仓库文本搜索核对调用和导入。单次字符串命中仅作为候选线索，不作为删除 IPC、Rust 命令或数据兼容逻辑的依据。
- 未提交的 Agent Trace 业务改动保留；没有执行 git reset、清空目录或删除用户数据。

## 已修复的功能问题

### P1：动态切换减少动画会重新挂载页面

`src/components/layout/PageTransition.tsx:15` 在普通 div 与 AnimatePresence/motion.div 子树之间切换。Windows 偏好由 MutationObserver 实时更新，组件类型变化会卸载现有 Outlet 子树；页面级本地草稿、展开状态和运行中的局部状态可能丢失。PageEnter、FadeIn 和 StaggerList 存在同类结构切换。

建议：保持组件类型、key 和包裹结构不变，只根据偏好改变动画参数；在已有动效测试中补一个输入草稿在偏好切换后仍保留的行为测试。

### P2：减少动画分支丢弃列表布局约束

`src/components/layout/motion.tsx:68` 直接返回 items，普通分支则用带 itemClassName 的 motion.div 包裹每个子项。FontLab、NavPage、TextDiffPage、ToolManagementPage 和 SourcePresetPicker 传入的 min-w-0 因而在减少动画模式失效，长内容可能撑开栅格。减少动画应只影响动画，保留列表包裹和布局类。

### P2：动画存在两个定义来源

`src/index.css` 同时在 @theme 和全局维护 spin、shimmer、fade-in、fade-in-up、pulse-soft 的 keyframes/动画声明；fade-in 为 180ms 与 150ms 两套，fade-in-up 为 180ms 与 200ms 两套，spin 为 0.8s 与 1s 两套。全局规则覆盖工具类，改 token 不一定改变实际效果。

建议：统一到 @theme 的动画 token；保留 shimmer 所需的背景图和 background-size；保留系统减少动画覆盖。此项属于有行为影响的归并，不与零行为变化的死代码删除混为一项。

## 已执行的删除清单（原 Dry run）

| 路径 | 拟清理内容 | 引用证据 / 影响 |
| --- | --- | --- |
| src/lib/canvas-theme.ts | 删除整个文件 | 唯一函数 canvasThemeColor 没有调用，模块没有导入；不改实际 Canvas 绘制逻辑 |
| src/components/layout/PageShell.tsx | noEnter 属性及过时兼容注释 | 实现不读取该属性 |
| src/pages/agent-trace/CodexTracePage.tsx | 唯一 noEnter 传参 | 同步删除失效调用，不改 Trace 业务 |
| src/components/settings/SettingsSection.tsx | settings-section 类名 | 无对应选择器或消费位置 |
| src/components/ui/native-select.tsx | NativeSelectOptGroup 声明与导出 | 无导入或调用；保留 NativeSelectOption |
| src/lib/motion-tokens.ts | DURATION.panel | 没有消费位置；保留 micro/ui |
| public/startup.css | startup-cursor keyframes、最后一行 ::after 动效覆盖 | 已不再生成对应光标伪元素 |
| src/index.css | env-stagger-item 选择器 | 源码没有使用；保留 stagger-item |
| src/lib/cv-bench/ops.ts | CvOpBase 类型 | 无使用位置 |
| src/lib/nav-groups.ts | getVisibleNavItems | 无调用；保留实际侧栏使用的 getVisibleNavGroups |
| src/lib/nlp-embedding-experiments.ts | saveSearchSnapshot | 无调用；保留历史搜索数据读取、序列化与兼容路径 |
| src/lib/nlp-retrieval-evaluation.ts | compactHits 及随之失效的 VectorHit 类型导入 | 无调用；保留实际检索评测流程 |
| src/lib/toolbox-storage.ts | isToolPinned、togglePinnedTool、formatRelativeTime | 无调用；保留当前置顶读取、事件常量及存储兼容逻辑 |
| src/lib/visual/compare.ts | composeCompare | 无调用；保留实际使用的分模式图像合成函数 |
| package.json、package-lock.json | @codemirror/theme-one-dark 直接依赖和不再需要的锁文件记录 | src/tests/scripts 无引用；锁文件只移除失去依赖关系的项，不升级其他依赖 |

## 保留与边界

- PageEnter、FadeIn、StaggerListCss、LoadingOverlay 仍有调用，不删除。
- Geist Sans 仍用于 FontLab 的真实字体文件测试与演示资源，不删除依赖。
- Rust VectorFilter 仍用于命令参数；前端同名类型需要另行核对接口所有权，本轮不删除。
- 未被前端调用的 Tauri 封装不等于无效后端命令，不连带删除命令注册或能力声明。
- SOURCE_PRESETS_REVIEWED_AT 是审核元数据，暂不因无运行时调用而删除。
- PageShell.wide 当前仅生成标记类，跨页调用较多；单独处理接口收敛，不扩大本轮保守清理。

## 修复结果

- PageTransition、PageEnter、FadeIn、StaggerList、LoadingOverlay 保持稳定组件结构；减少动画只改变初始值、延迟和时长。
- StaggerList 的 itemClassName 在两种偏好下均保留。
- CSS 的五组 keyframes 与动画时长统一到 @theme，删除全局重复定义和 ease-geist 旧别名；shimmer 背景与减少动画覆盖仍保留。
- 独立复核发现原生减少动画规则仍保留 CSS stagger 延迟；已统一清零 animation-delay 和 transition-delay，避免残留等待。
- 清理清单所有项已完成。theme-one-dark 仍是 @uiw/react-codemirror 的传递依赖，因此仅删除直接声明及锁文件根依赖，不删除仍必要的包记录。

## 验证

本轮关键测试共 18 项通过：windows-motion 7 项、mica-backdrop 7 项、shadcn-controls.interaction 4 项。新增 5 项行为回归覆盖 PageTransition / PageEnter / FadeIn / StaggerList 在系统偏好双向切换时的 DOM 与草稿保留，以及减少动画初始状态和切换后的列表布局约束。

类型检查、修改文件 ESLint、生产构建均通过。构建产物中 spin、shimmer、fade-in、fade-in-up、pulse-soft 的 keyframes 各一份。git diff --check 通过。

未验证：未运行全量测试或 Rust 测试；未重新打开原生桌面窗口验证 Mica、Snap 或实际视觉。
