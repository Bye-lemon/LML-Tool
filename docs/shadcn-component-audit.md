# 前端 shadcn/ui 使用审计

审计日期：2026-09-09。范围：当前工作区 `src/**/*.tsx`，包括未提交代码。

## 实施更新

根据审计后的替换要求，已完成下列迁移；后续章节保留原始审计结论与当时的源码行号，作为变更背景。

- 84 处下拉使用新增的 shadcn NativeSelect，保留空值、禁用选项和原生选择事件。
- 37 处复选框、代理设置的单选组、10 处普通输入及 1 处多行输入使用现有 Checkbox、RadioGroup、Input、Textarea。
- 6 处 range 使用新增的 Radix Slider，包括供 15 个文件复用的 VisualParamRow；补齐高对比度与禁用语义。
- 6 处原生进度条使用 Progress；修复 value 未传入根节点的问题，支持原有 max、非法值归一化及不确定进度。
- 26 处原生表格及原先零散使用的表格子元素使用 Table 系列。增加 TableCaption 和 unwrapped 选项，保留已有滚动容器、矩阵色彩与单元格操作。
- 27 处业务原生按钮使用 Button；增加 bare 尺寸适配卡片与图表布局。另两处问号构造统一为 HelpTooltip，LabModeTabs 的一处按钮模板由 ToggleGroupItem 接管。
- TextDiffPage 使用 Tabs，保留 BLEU / ROUGE 面板挂载与历史评分；LabModeTabs 使用必选的单选 ToggleGroup，支持键盘焦点移动。
- 字体页面的块级错误提示使用 Alert。

范围边界：41 组长说明 details / summary、2 处 Windows 标题栏原生按钮保持原实现，理由见第四节。路由导航保留 NavLink；没有更改 Tauri 文件授权流程。

验证记录：新增共享控件交互测试，现有业务测试按单选组、Slider、Progress 的可访问性语义更新。最终完整测试 178 个文件全部通过，1017 项通过、3 项跳过；`npm run build`、`npm run typecheck`、`npm run lint:ci`、`npm run format:check` 均通过。浏览器核对了文本对比方向键切换、页面布局及字体滑块与数值输入同步。Windows 原生窗口与系统高对比度未进行本轮人工桌面验收。

当前候选清单是迁移后的复扫结果，原始结构化清单保存在 `output/shadcn-audit/initial-inventory.json`。

## 结论

现有组件库已覆盖大多数基础交互，主要缺口是业务页面仍直接使用原生表单控件，以及少数共享组件重复实现交互。优先处理手写 Tab 与共享参数控件，再批量收敛选择、勾选和进度显示。表格、可点击卡片、原生折叠说明应区别处理，不能把所有 HTML 标签都当作组件遗漏。

扫描 218 个 TSX 文件，排除 `src/components/ui/` 内部实现后，66 个业务文件出现候选节点。下表是源码节点数，包含 `.map()` 模板，既不是运行时控件数，也不是缺陷总数。

| 候选类型               |  数量 | 处理判断                                             |
| ---------------------- | ----: | ---------------------------------------------------- |
| 原生 select            |    84 | 应统一走 Select 或新增 NativeSelect                  |
| 原生 checkbox          |    37 | 应统一走现有 Checkbox                                |
| 原生 radio             |     1 | 一个映射模板，对应代理设置三选一；适合 RadioGroup    |
| 原生 range             |     6 | 新增 Slider；先覆盖共享 VisualParamRow               |
| 原生普通输入           |    10 | 8 个 number、2 个 text，适合现有 Input               |
| 原生 textarea          |     1 | 适合现有 Textarea                                    |
| 原生 progress          |     6 | 适合 Progress，但先修复现有封装                      |
| 原生 table             |    26 | 普通数据表迁移；矩阵/特殊滚动结构单独评估            |
| 原生 button            |    32 | 逐项区分普通操作、选择卡片、图表交互、Windows 标题栏 |
| Button 手写 role=tab   |     1 | 一个映射模板，对应文本对比五个 Tab；应使用 Tabs      |
| 原生 details / summary | 各 41 | 不计作默认缺陷；长说明符合 AGENTS.md 约定            |

## 一、优先修正交互与共享基础

### 1. 文本对比页手写 Tab：优先级高

位置：`src/pages/nlp/TextDiffPage.tsx:295`，触发器起于 310 行。

当前用 `div role="tablist"` 和 `Button role="tab"`，手动绑定 `aria-selected`、面板 ID 与点击事件，未实现 Tab 组的方向键导航和单一 Tab 停靠点。添加 ARIA 角色本身不会提供这些交互。仓库已有 Radix `Tabs / TabsList / TabsTrigger / TabsContent`，应直接复用。

迁移约束：`SingleGenerationEvaluation` 当前用 `hidden` 保持挂载，其他部分条件渲染。使用 Tabs 时需明确保留该生命周期，避免切换后清空计算结果；保持结果区独立滚动和现有粘性工具栏。

### 2. LabModeTabs 重复实现单选切换：优先级高

位置：`src/components/layout/LabModeTabs.tsx:15`。

当前是 `role="group"` + 原生 button + `aria-pressed`，通过 `labTabClass` 定义外观。它目前是按钮组语义，不能直接定性为错误的 tablist；但共享组件可以复用现有交互基础。

四个调用方：`NlpPage`、`EmbeddingLabPage`、`RegexPage`、`RegexStructureGraph`。切换内容面板的场景使用 Tabs；图形表示方式等互斥模式使用 `ToggleGroup type="single"`，并避免再次点击后清空必选值。保留各选项旁独立的 HelpTooltip，不将问号放进触发按钮。

### 3. VisualParamRow 重复实现三个基础控件：优先级高

位置：`src/components/visual/VisualParamRow.tsx:83`、97、108。

包含自制问号按钮、原生 range 和 number。15 个消费文件使用此组件，因此先在这里引入 Slider + Input + HelpTooltip，收益大于逐页修样式。组件库目前没有 Slider，需要按项目 Windows token 增加。

保留原有小数精度、最小/最大值、步长取整、输入草稿、失焦提交和 Enter 提交逻辑；Slider 的值是数组，事件签名不能照搬原生 input。提示在禁用时是否仍可阅读应明确处理。

另外五处 range：

| 文件                                              |   行 | 用途处理                  |
| ------------------------------------------------- | ---: | ------------------------- |
| `src/components/image-gen/ImageGenMaskEditor.tsx` |  200 | 蒙版编辑参数，迁移 Slider |
| `src/components/nlp/RegexStateGraph.tsx`          |   97 | 图形控制参数，迁移 Slider |
| `src/components/visual/VisualComparePreview.tsx`  |  176 | 对比位置，保留画布联动    |
| `src/pages/CvBenchPage.tsx`                       | 1190 | 实验参数，迁移 Slider     |
| `src/pages/FontLabPage.tsx`                       |   76 | 字体参数，迁移 Slider     |

### 4. Progress 现有封装需先修复：迁移前置问题

位置：`src/components/ui/progress.tsx:8`。

`value` 从 props 解构后只用于 Indicator 的 `translateX`，没有传给 `ProgressPrimitive.Root`。因此视觉上的确定进度与根节点的进度语义可能不一致。这是已有封装问题，与六处业务页尚未采用组件是两件事。

应先把值传给 Root，并明确百分比、max 与不确定进度的契约，再迁移业务调用。Radix 官方例子同时将 value 交给根节点，并据此设置 Indicator：[Radix Progress](https://www.radix-ui.com/primitives/docs/components/progress)。

## 二、明确应收敛的基础控件

### 5. 下拉选择：84 处

集中在 `TextDiffPage`（10）、`EmbeddingLabPage`（9）、`CvBenchPage`（8）、`DatasetComparison`（6）。例如 `src/pages/nlp/TextDiffPage.tsx:350` 与 `src/components/font-lab/SystemFontPicker.tsx:46`。

建议按需求分两类：少量选项且需要统一弹层外观的使用现有 Select；保留浏览器原生选择行为或大列表性能的新增 NativeSelect。shadcn 官方同时提供这两种组件，因此“使用组件”不意味着全部改为自绘弹层：[Native Select](https://ui.shadcn.com/docs/components/radix/native-select)。

SystemFontPicker 已有搜索输入与筛选，并保留被筛选掉的当前选中项。先封装 NativeSelect 即可；只有需要合并搜索与列表体验时再评估 Combobox。迁移时保留空值、禁用选项、当前选中项、类型转换及 Windows 字体路径，不能机械地把空字符串 option 转成 Radix SelectItem。

### 6. Checkbox / RadioGroup：37 + 1 处

例如 `TextDiffPage.tsx:362`、`DatasetComparison.tsx:413`、`RetrievalEvaluation.tsx:425`、`CvBenchPage.tsx:417` 使用原生 checkbox。组件库已有 Checkbox，应统一焦点、尺寸、禁用和选中状态。原生控件本身具备键盘能力，此处主要是组件与样式治理问题，不能推断全部不可访问。

代理选择 `src/pages/settings/NetworkProxySettings.tsx:77` 应使用现有 RadioGroup / RadioGroupItem，保持整张选项卡可点击、fieldset 忙碌禁用、说明关联和已保存状态更新。Checkbox 的 `onCheckedChange` 不是 DOM change 事件，二态场景要用 `checked === true`，不能直接读取 `event.target.checked`。

### 7. Input / Textarea：10 + 1 处

| 类型     | 位置                                                                                                                                                           |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| number   | `DatasetComparison.tsx:332,374,386,399`；`EmbeddingComparison.tsx:283`；`TokenizerComparison.tsx:171`；`VisualParamRow.tsx:108`；`MeasureAnnotatePage.tsx:529` |
| text     | `DatasetComparison.tsx:535`；`MeasureAnnotatePage.tsx:542`                                                                                                     |
| textarea | `src/components/image-gen/ImageGenPromptDialog.tsx:83`                                                                                                         |

均可复用现有组件，保留校验和尺寸约束。只读提示词 textarea 可继续只读、禁止手动缩放并占满弹窗剩余高度，无需引入编辑器。

### 8. Progress：6 处

| 文件                                              |  行 |
| ------------------------------------------------- | --: |
| `src/components/layout/TaskCenter.tsx`            | 120 |
| `src/components/nlp/EmbeddingComparison.tsx`      | 150 |
| `src/components/nlp/TokenizerCorpusBenchmark.tsx` | 282 |
| `src/components/nlp/VectorProjectionView.tsx`     | 573 |
| `src/pages/nlp/EmbeddingLabPage.tsx`              | 492 |
| `src/pages/nlp/TokenizerManagerPage.tsx`          | 133 |

先解决前述封装问题。多个调用使用 0–1 比例，UMAP 使用 epoch / total。若统一为 0–100，必须换算并处理 total=0；保留 aria-label 和任务文字状态，不把不确定进度伪装成 0%。

## 三、选择性收敛，避免无收益替换

### 9. 普通数据表：从 26 个候选中分批迁移

明确适合 Table 系列的代表：`src/components/development/VersionPicker.tsx:33`、`src/components/nlp/GenerationEvaluation.tsx:226`、`src/pages/nlp/TextDiffPage.tsx:900`。它们重复声明表头、行、单元格与边框样式。

`src/components/nlp/EmbeddingComparison.tsx:207` 是可点击相似度矩阵，应保留热力颜色与单元格交互，不能按普通列表的 hover、padding 批量替换。

现有 `ui/table.tsx` 会额外创建 `overflow-auto` 外层。VersionPicker 等已经有定高滚动和 sticky 表头，迁移前应统一滚动容器，避免嵌套滚动让吸顶失效。Table 不会自动替代排序、分页、虚拟化和业务筛选逻辑。

### 10. 常规按钮与帮助提示

32 处原生 button 中，普通排序/行操作可复用 Button，例如 `src/components/code-stats/CodeStatsTable.tsx:54,174`。`src/components/layout/TaskCenter.tsx:77` 可评估 Button ghost，但它位于标题栏区域，应保留现有高度与窗口拖拽边界。

`src/pages/settings/TitleWithHint.tsx:16` 已经使用 Tooltip，但仍重复构造问号按钮；可直接使用项目 HelpTooltip。它属于已有组件的重复封装，不属于完全未采用 Tooltip。

不应将图片缩略图、源码行定位、图表单元格和多行选择卡片全部改成普通 Button。`CustomSourceLibrary.tsx:127`、`SourceDownloadsPage.tsx:397`、`ToolManagementPage.tsx:618` 是选择卡片，可按一致性需求提取业务选择卡片组件；套普通按钮的固定高度/单行布局不是默认解法。

### 11. 块级错误提示可复用 Alert，行内状态保留轻量表达

`src/pages/FontLabPage.tsx:266,271` 用带边框的 `p role="alert"` 实现整块错误提示，适合 Alert / AlertDescription。普通字段错误、简短任务状态和读屏 live region 无需全部改成 Alert；保留其直接可见性与 role。

## 四、此次不列为问题的类别

- **41 组 details / summary**：AGENTS.md 明确允许长规范和多步骤说明使用 details。没有必要为了组件覆盖率统一引入 Accordion。
- **Windows 标题栏控件**：`src/components/layout/TitleBar.tsx:26,147` 涉及原生悬停/按下状态与系统菜单，保留专用实现。
- **路由导航**：例如 VisualHubLayout 的 NavLink，导航有 URL 语义；不能直接换为只切本地状态的 Tabs。
- **画布、图表、矩阵、代码编辑器**：存在独立交互与渲染需求，不能由基础 UI 组件整体替代。
- **Dialog、菜单、Tooltip、文件导入**：本轮检索未发现明确另起一套模态框或原生文件输入的遗漏；当前文件输入集中在 FileDropzone。未来迁移不得破坏 Tauri 路径授权与浏览器文件校验流程。
- **普通布局与状态文字**：不要求每个带边框 div 都变为 Card，也不要求每段状态都变为 Alert。

项目已有主题 token 和覆盖原生控件的高对比度规则（例如 `src/index.css:641` 附近），因此没有将上述候选简单归因为“完全没有主题支持”。本次关注组件契约、交互一致性与重复维护。

## 五、建议实施顺序与验收

1. **共享基础**：修复 Progress 契约；新增 Slider、NativeSelect；收敛 VisualParamRow、LabModeTabs、TitleWithHint。
2. **高密度页面**：处理 TextDiffPage、EmbeddingLabPage、DatasetComparison、CvBenchPage，再按清单覆盖其余表单与进度控件。
3. **结构优化**：普通表格、普通按钮和块级错误提示；专用卡片与矩阵保留明确例外。

验收应检查 Tab 方向键与状态保留、Checkbox 标签点击、RadioGroup 禁用、Slider 精度和输入提交、进度可访问值、Select 空值与禁用选项、表格单一滚动容器，以及浅色/深色/高对比度表现。对迁移后的业务流程运行相关交互测试、typecheck、lint 和构建。无需为每个低风险样式替换新增实现镜像测试。

## 方法与限制

本次完成全量 TSX AST 候选扫描、组件库存对照及重点源码审查，未逐页进行 Windows WebView2 / 读屏器运行验收。对布局、性能、读屏表现的风险描述是源码审查结论，不冒充已复现的运行故障。

完整 66 文件位置清单与可复跑脚本：

- [逐文件候选清单](../output/shadcn-audit/inventory.md)
- [结构化扫描数据](../output/shadcn-audit/inventory.json)
- [扫描脚本](../output/shadcn-audit/scan.mjs)：仓库根目录执行 `node output/shadcn-audit/scan.mjs`。

候选清单属于本地审计输出；源码行号会随后续修改变化。
