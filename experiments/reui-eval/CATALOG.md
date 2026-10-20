# 组件选型工作台

日期：2026-10-20。入口：http://127.0.0.1:5230/ 。旧六项实验保留在 `detail.html`。

## 范围和设计

面向 lml-tool 的组件选型，沿用项目 Fluent 主题。优先让相同用途、相同数据的组件处于同一视图；首页先显示每个来源的一个候选，再显示其余项。没有另做三套品牌风格，因为本轮比较的是组件来源及行为，不改变已确定的 Windows 11 Fluent 方向。

共 12 个来源、41 项候选、24 个本地交互样本、17 个官方参考。首批默认显示 12 项，可按库、用途、搜索和本地状态筛选，继续加载其余项。并排区最多 4 项；宽屏时三项可同排，四项分两行，避免过窄影响操作。

### 本地样本

| 来源                     | 数量 | 内容                                                                        |
| ------------------------ | ---: | --------------------------------------------------------------------------- |
| 项目 shadcn/Radix 适配层 |    5 | 基础控件、搜索选择、三步按钮、数值输入、上移下移                            |
| ReUI                     |    6 | 原有 Filters、Tree、Number Field、Stepper、Autocomplete、Sortable           |
| Dice UI                  |    2 | Base UI 版本 Stepper、Sortable；registry 默认返回 Base 版本，页面说明该底层 |
| Kibo UI                  |    2 | Tree、Combobox                                                              |
| coss ui                  |    2 | Number Field、Autocomplete；配套取其 Input/ScrollArea 源码                  |
| Prompt Kit               |    2 | Prompt Input、System Message                                                |
| Magic UI                 |    3 | Number Ticker、Border Beam、Shimmer Button                                  |
| Aceternity UI            |    2 | Spotlight、Background Beams                                                 |

Intent UI、AI Elements、Animate UI、Shadcnblocks 以及部分其他候选提供官方入口；没有下载付费区块，没有用项目控件换标签冒充这些库。Animate UI 取得的 registry 内容不完整，保留快照但不导入或宣称本地可用。部分原始 GitHub 请求超时后，通过已连接 GitHub 读取了 Kibo 与 Prompt Kit 源码。

所有本地样本使用隔离数据，不调用真实模型、Tauri、远程任务或用户配置。共用项目配色；来源组件的布局、组合方式与动效尽量保留。可选 Fluent 输入边框只用于观察统一后的效果；不能据此评价各库默认整套视觉。

## 选择与持久化

- 加入候选：保存组件 ID 到当前浏览器 `lml-component-catalog-v1`；恢复时拒绝未知 ID、非字符串和重复项。
- 选择备注只保留当前页，页面旁明确说明，导出 Markdown 时一起输出。
- 存储失败直接显示错误，仍可在本页继续并导出。
- 并排、候选与浏览模式分开；同一项在同一视图只挂载一次。
- 导出结果包含来源、用途、备注以及本地/参考证据范围，不表示批准生产迁移。
- 验收时创建的候选已移除，不代替用户预选。

## 组件适配与发现

1. Dice Stepper 的默认 registry 使用 Base UI/utils。局部改写内部导入到现有方向和 Lucide 入口，没有声称它是 Radix 版本。
2. 浏览器实际复现了步骤集合引用不变导致 Next 按钮不更新，以及 completed/disabled 变化触发重复注册、改变 Map 顺序的问题。实验副本将 Map 更新改为创建新引用，并将注册生命周期限制到步骤身份；属性变化仍由原有 setStep effect 处理。验证了第一步进入第二步、未确认时禁用、确认后进入第三步。该修正不是上游已修复声明。
3. Kibo Tree 在当前样本中可选择文件，但原始节点使用 div 与 click；完整方向键和无障碍树语义仍待核查，不能因文档功能清单就认定满足生产要求。
4. Prompt Kit System Message 保留原始颜色以比较深浅色可读性；正式使用应再按项目状态 token 适配。Prompt Input 的输入法 Enter 行为仍待专项验收。
5. 展示类动效保留来源效果，并通过 MotionConfig 与减少动态效果选项观察。没有把任何持续装饰动效推荐为工具页默认样式。
6. 新增依赖仅在实验 package：`@dnd-kit/modifiers`。主应用 package、正式路由和共用主题不因本轮对比改变。

## 来源

ReUI 快照见 `upstream/`；新增来源见 `catalog-vendor/`。registry 回应与 SHA-256 见 `catalog-vendor/manifest.json`。Kibo 和 Prompt Kit 源码另外从以下仓库取得：

- https://github.com/shadcnblocks/kibo/tree/main/packages/tree
- https://github.com/shadcnblocks/kibo/tree/main/packages/combobox
- https://github.com/ibelick/prompt-kit/tree/main/components/prompt-kit

现有许可文件与新增 Kibo、Dice、Prompt Kit、Magic 许可保留在目录。其他具体组件及附带素材的分发条件仍需生产接入前逐项确认；本轮不将免费访问等同于统一 MIT 许可。

## 验证

- TypeScript、实验手写代码 ESLint、界面格式检查通过。
- `catalog.test.tsx` 4 项检查连续三次通过：4/4、4/4、4/4。覆盖选择恢复、坏数据/存储异常、导出内容及证据边界、目录唯一性与来源关联。
- 真实浏览器已检查首页浅色画面；Dice 步骤校验、排序按钮、coss 数值增减、Kibo 文件选择、候选刷新恢复、搜索用途匹配均有可观察结果。
- 原有截图脚本仍发生浏览器连接断开；本轮改用已连接的内嵌浏览器取得实际画面。
- 已核对三种数值输入的并排视图及深色画面。实际截图保存在 `evidence/catalog-overview.jpg` 和 `evidence/catalog-compare-dark.jpg`。
- 开发时热更新曾报告重复 createRoot，已为入口增加热更新卸载处理并重新载入页面。
- 完整 24 项的键盘矩阵、拖动矩阵、系统高对比度和原生 Windows Mica 不在已通过范围，不提供虚构综合分数。
- 本轮为选型浏览与比较，没有部署、生产迁移或提交。

## 运行

仓库根目录：

```powershell
node node_modules/vite/bin/vite.js --config experiments/reui-eval/vite.config.mjs
node node_modules/typescript/bin/tsc --noEmit -p experiments/reui-eval/tsconfig.json
node node_modules/vitest/vitest.mjs run --config experiments/reui-eval/catalog.vitest.config.mjs
```

如在干净环境中使用，先安装主项目依赖，再安装本实验 package。浏览器 React 显式指向主项目，避免重复实例。
