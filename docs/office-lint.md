# 文档体检（Office Lint & Fix）

入口：`/doc-lint`（侧栏「工具」→「文档体检」）。拖入文件即按勾选规则检查，可自动修复的规则生成修复副本，原文件保持不变。

## 范围与实现

- 支持 `.xlsx`、`.xlsm`、`.pptx`、`.pptm`、`.docx`、`.docm`、`.pdf`，单文件上限 50 MB。
- 文件在 WebView 本地解析：ZIP 目录 + OOXML XML（`src/lib/office-lint/`），不上传。
- 修复通过改写 OOXML 部件并重新打包 ZIP 完成；不依赖 Office 或 Python。
- 规则元数据、执行与修复入口在 `src/lib/office-lint/rules/`，页面在 `src/pages/DocLintPage.tsx`。
- 规则面板按格式/类别分组，支持关键词筛选、「仅可修复」、类别三态全选与格式分区计数；勾选结果保存在 `localStorage`，窄窗口使用右侧抽屉。
- 结果按严重度汇总（错误/警告/提示/可修复），可点击筛选；问题按规则分组折叠，显示每条规则的命中数与修复能力。
- 问题项可展开显示具体不合规值（detail），例如出现缺失空格的实际文本、字号、边距、字体名等。
- 自动修复先弹出确认预览（规则、位置、修改项），确认后才生成副本；问题分组上支持只修复这一条规则。
- 规则页签旁新增「预设」页签：内置默认/对外交付/仅格式/格式与内容/严格，可保存自定义组合。
- 检查与修复分步上报进度并支持取消；大文件 Worker 化仍受 Worker 无 DOMParser 限制，记录在 TODO。
- 检查结果可导出为 Markdown 报告（`*-lint-report.md`），包含问题清单与已应用修复。
- 已实现 94 条规则（Excel 33 / PowerPoint 26 / Word 20 / PDF 15），其中 43 条可自动修复。

## 已实现的本地规则

### Excel

| 规则 | 检查内容 | 修复 |
| --- | --- | --- |
| `xlsx-active-sheet-a1` | 打开时停留在第一个工作表，所有工作表光标在 A1 | 是 |
| `xlsx-uniform-zoom` | 所有工作表缩放比例一致 | 是 |
| `xlsx-empty-sheet` | 无数据、无绘图、无合并单元格的空白页 | 是（跳过唯一可见页与被公式引用的页） |
| `xlsx-default-sheet-name` | 不使用 Sheet1、Sheet2 等默认名 | 否 |
| `xlsx-gridlines` | 关闭默认网格线 | 是 |
| `xlsx-print-area` | 有内容的工作表设置打印范围 | 是 |
| `xlsx-cell-errors` | `#DIV/0!`、`#N/A`、`#REF!` 等错误值 | 否 |
| `xlsx-merged-cells` | 数据区域合并单元格 | 否 |
| `xlsx-hidden-content` | 隐藏工作表、隐藏行、隐藏列 | 否 |
| `xlsx-external-links` | 外部链接部件 | 否 |
| `xlsx-metadata` | 作者、最后修改者、公司、经理 | 是 |
| `xlsx-font-family` | 中文阿里巴巴普惠体，日文 Meiryo / Meiryo UI | 是（跳过符号字体） |
| `xlsx-font-size-count` | 单页不超过三种字号 | 否 |
| `xlsx-color-count` | 单页不超过三种非中性色，默认蓝色系 | 否 |
| `xlsx-alignment-number` | 文字左对齐、金额右对齐、四位数以上千分位 | 否 |
| `xlsx-fullwidth-alnum` | 全角字母与数字转半角 | 是 |
| `xlsx-cjk-latin-space` | 中日文与英文数字之间补空格 | 是（默认关闭） |
| `xlsx-number-format-consistency` | 多种货币符号、金额小数位数不一致 | 否 |
| `xlsx-date-consistency` | 多种日期写法并存 | 否 |
| `xlsx-freeze-panes` | 长表未冻结首行 | 是（冻结首行） |
| `xlsx-print-titles` | 长表未设置打印标题行 | 是（打印标题行 1） |
| `xlsx-blank-rows` | 数据区中间整行为空 | 否 |
| `xlsx-number-as-text` | 数字被存成文本 | 是（转数值，排除前导 0 与长编号） |
| `xlsx-manual-calc` | 工作簿为手动计算模式 | 是（改自动并重算） |
| `xlsx-footer-page-number` | 多页工作表页脚没有页码 | 是（默认关闭） |
| `xlsx-sensitive-info` | 邮箱/电话/公司名等客户信息（启发式） | 否 |
| `xlsx-print-area-coverage` | 打印范围没有覆盖全部已用区域 | 是（重设为 UsedRange） |
| `xlsx-cell-comments` | 遗留单元格批注/便签 | 否 |
| `xlsx-external-hyperlinks` | 指向本机文件或内网路径的超链接 | 否 |
| `xlsx-chart-title` | 图表缺少标题 | 否 |
| `xlsx-broken-defined-name` | 定义名称引用含 #REF! | 是（删除失效名称） |
| `xlsx-column-truncation` | 窄列导致数字显示为 ####（启发式） | 否（默认关闭） |
| `xlsx-confidential-mark` | 页眉页脚机密性标识 | 否（默认关闭） |

### PowerPoint

| 规则 | 检查内容 | 修复 |
| --- | --- | --- |
| `pptx-transitions` | 切换效果 | 是 |
| `pptx-animations` | 元素动画 | 是 |
| `pptx-notes` | 备注栏内容 | 是（删除备注部件与关系） |
| `pptx-unused-layout` | 未被任何幻灯片使用的版式 | 是（同步清理母版引用） |
| `pptx-alignment` | 边缘相差 1–5px 的近似对齐、超出页面 | 否 |
| `pptx-font-family` | 中文字体阿里巴巴普惠体，日文字体 Meiryo | 是（跳过符号字体） |
| `pptx-font-size-count` | 单页不超过三种字号 | 否 |
| `pptx-color-count` | 单页不超过三种非中性色，默认蓝色系 | 否 |
| `pptx-fullwidth-alnum` | 全角字母与数字转半角 | 是 |
| `pptx-cjk-latin-space` | 中日文与英文数字之间补空格 | 是（默认关闭） |
| `pptx-line-break` | 关闭的东亚换行控制（`eaLnBrk` / `hangingPunct`） | 是 |
| `pptx-text-shrink` | 文本被自动缩小 | 否 |
| `pptx-metadata` | 作者、最后修改者、公司、经理 | 是 |
| `pptx-confidential-mark` | 页面或母版机密性标识 | 否（默认关闭） |
| `pptx-empty-placeholder` | 幻灯片上的空占位符 | 是（删除空占位符） |
| `pptx-title-missing` | 幻灯片缺少非空标题 | 否 |
| `pptx-slide-number` | 3 页以上但没有页码字段 | 否 |
| `pptx-picture-weight` | 内嵌图片总体积 > 8 MB 或单张 > 2 MB | 否 |
| `pptx-theme-font` | 主题字体方案不符合中/日文字体规范 | 是 |
| `pptx-alt-text` | 图片缺少替代文字 | 否 |
| `pptx-long-text` | 单个文本框超过 200 字，建议图解化 | 否 |
| `pptx-sensitive-info` | 幻灯片正文中的邮箱/电话/公司名（启发式） | 否 |
| `pptx-shape-overlap` | 同页形状明显重叠（排除整页背景） | 否 |
| `pptx-picture-distortion` | 图片显示比例与原图不一致（拉伸变形） | 是（按原图比例居中调整） |
| `pptx-image-dpi` | 图片有效 DPI 过低（<96）或过高（>600） | 否 |
| `pptx-title-size` | 标题字号不大于正文最大字号 | 否 |

### Word

| 规则 | 检查内容 | 修复 |
| --- | --- | --- |
| `docx-metadata` | 作者、最后修改者、公司、经理 | 是 |
| `docx-font-family` | 中文阿里巴巴普惠体，日文 Meiryo / Meiryo UI | 是（跳过符号字体） |
| `docx-fullwidth-alnum` | 全角字母与数字转半角 | 是 |
| `docx-cjk-latin-space` | 中日文与英文数字之间补空格 | 是（默认关闭） |
| `docx-trailing-blank-page` | 文末多余空段落与分页符 | 是（保留 sectPr） |
| `docx-space-indent` | 用空格做段首缩进 | 是（改首行缩进并去空格） |
| `docx-toc-update` | 目录域未在打开时更新 | 是（settings.xml 的 updateFields） |
| `docx-table-header` | 跨页表格缺重复标题行、行可跨页断开 | 是 |
| `docx-comments-revisions` | 遗留批注与修订痕迹 | 否 |
| `docx-broken-reference` | 失效交叉引用（错误! 未找到引用源） | 否 |
| `docx-heading-style` | 手动加粗加大字号伪造标题 | 否 |
| `docx-caption` | 图片/表格缺少题注 | 否 |
| `docx-sensitive-info` | 正文中的邮箱/电话/公司名（启发式） | 否 |
| `docx-empty-paragraph-runs` | 连续 3 个以上空段落控制间距 | 是（折叠为 1 个空段） |
| `docx-section-margins` | 多节页边距不一致 | 是（统一为第一节） |
| `docx-table-width` | 表格宽度超出正文文本宽度 | 是（改为 100% + autofit） |
| `docx-font-size-count` | 正文字号超过 5 种 | 否 |
| `docx-page-number` | 长文档页眉页脚没有 PAGE 页码域 | 否 |
| `docx-inline-image-width` | 图片宽度超出正文文本宽度 | 是（等比缩到正文宽） |
| `docx-confidential-mark` | 页眉页脚机密性标识 | 否（默认关闭） |

### PDF

| 规则 | 检查内容 | 修复 |
| --- | --- | --- |
| `pdf-metadata` | Info 中的作者、创建者、主题、关键词 | 是（保留 Title） |
| `pdf-embedded-fonts` | 页面字体未嵌入，客户机器上会替换字体 | 否 |
| `pdf-bookmarks` | 10 页以上却没有书签目录 | 否 |
| `pdf-initial-view` | 多页文档打开时未展开书签栏 | 是（有书签时设 PageMode） |
| `pdf-annotations` | 遗留批注、高亮、便签 | 否 |
| `pdf-mixed-page-size` | 同一文档页面尺寸不一致 | 否 |
| `pdf-image-weight` | 内嵌图片单张 > 5 MB 或合计 > 16 MB | 否 |
| `pdf-encrypted` | PDF 已加密，无法可靠检查或修复 | 否 |
| `pdf-xmp-metadata` | catalog 中残留 XMP 元数据流 | 是（删除 /Metadata 引用） |
| `pdf-attachments` | 内嵌附件 | 否 |
| `pdf-javascript` | OpenAction / 页面 AA 中的 JavaScript | 否 |
| `pdf-standard-page-size` | 非 A4/Letter 标准页面尺寸 | 否 |
| `pdf-signature` | 文档已数字签名，修改副本会使签名失效 | 否 |
| `pdf-blank-page` | 空白页面 | 否 |
| `pdf-page-rotation` | 页面旋转值不一致 | 否 |

## 不在本地规则内

需要业务理解、语义判断或视觉模型的项目不做启发式自动判定，页面中已注明：

- 语义/术语一致性、别名统一、日语敬语与送假名
- 页面核心结论概括、受众与表达层级匹配
- Z 法则、文字图解化建议
- 客户信息脱敏（NER；本地只做邮箱/电话/公司名的正则启发式）
- PDF 假脱敏检测（黑框遮字、图片化文字）与 PDF 正文文本提取

## 导出健壮性

Excel 导出曾出现「文件损坏、需要修复」的问题，根因是 workbook.xml 中 mc:AlternateContent 位于 bookViews 之前，而早期按子元素顺序插入 definedNames（打印范围）时把未知的 mc:AlternateContent 当成了末尾，导致 definedNames 被插到 bookViews/sheets 之前，违反 OOXML schema，Excel 会提示修复（openpyxl 较宽容，测不出来）。

现在的保护：

- 有序插入忽略 mc:AlternateContent 这类标记兼容包装，definedNames 始终在 sheets 之后、calcPr 之前。
- 保存前规范化已有的错误顺序，并校验 workbook 与 worksheet 已知子元素顺序；顺序异常直接阻止导出。
- 只重新序列化被修改的 XML 部件，未修改的部件保留原始字节，减少 XMLSerializer 往返带来的差异。
- 保存后逐条重新解析所有 XML 部件；任一部件的 XML 无法解析时拒绝返回文件，而不是交付一个需要 Excel 修复的副本。

回归见 [office-lint-xlsx-robust.test.ts](tests/office-lint-xlsx-robust.test.ts) 与真实 Excel 文件测试。

## 后续 TODO

尚未实现的确定性规则与 PDF 文本层/假脱敏计划见 [office-lint-todo.md](./office-lint-todo.md)。

## 验证

```powershell
npx vitest run tests/office-lint-excel.test.ts tests/office-lint-excel-extra.test.ts tests/office-lint-pptx.test.ts tests/office-lint-pptx-extra.test.ts tests/office-lint-docx.test.ts tests/office-lint-pdf.test.ts tests/office-lint-sensitive-info.test.ts tests/office-lint-real-files.test.ts tests/office-lint-report.test.ts tests/office-lint-page.test.tsx
```

`tests/fixtures/office-lint/` 是 openpyxl / python-pptx 生成的真实文件，用于覆盖真实 Office 输出（deflate、共享字符串、真实版式）的读取与修复回归。
