# ReUI 六类组件实验与研判

日期：2026-10-20。范围：Filters、Tree、Number Field、Stepper、Autocomplete、Sortable。

## 结论

先验证 Stepper 与 Tree 的局部接入，再考虑需要频繁微调的 Number Field。Autocomplete 只用于允许自由输入的字段。Sortable 只在用户确实需要定义顺序时采用。Filters 从“优先接入”下调为“复杂检索需求成立后采用”。此结论基于源码依赖和隔离实验，不代表正式页面完成迁移。

## 运行与比较方法

从仓库根目录运行：

```powershell
npm install --prefix experiments/reui-eval --cache experiments/reui-eval/.npm-cache --ignore-scripts
node node_modules/vite/bin/vite.js --config experiments/reui-eval/vite.config.mjs
```

打开 http://127.0.0.1:5230/ 。六个锚点为 `#filters`、`#tree`、`#number`、`#stepper`、`#autocomplete`、`#sortable`。

左侧是用项目现有基础控件构成的代表性基线，不是正式业务页面的完整副本；右侧使用真实 ReUI registry 源码。两侧数据相同、状态独立。重置本页会同时恢复两侧。深浅主题使用项目 token；Mica 填充开关只检查 CSS 变量继承，不模拟原生 Windows 材质。无 Tauri IPC、真实配置写入或远程模型请求。

## 对比与建议

| 组件         | 本次对照                                   | 可观察结果                                     | 接入建议                                                                                 | 尚需正式验收                                                                  |
| ------------ | ------------------------------------------ | ---------------------------------------------- | ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Filters      | 固定来源/状态下拉 vs 可编辑条件标签        | 筛选条数随条件改变；可清空、移除、复制和取反   | 有条件采用。对两个固定字段，现有下拉更直接；字段多、需要保留检索条件时，标签形式更有价值 | 完整中文文案、查询树与服务端谓词一致、缺值/未知字段拒绝策略、持久化与版本兼容 |
| Tree         | details + 文件按钮 vs ReUI + Headless Tree | 展开目录、选择文件、显示选中项                 | 建议在模型仓库目录试点；层级关系成立时收益清楚                                           | 大目录虚拟化、异步加载/失败重试、多选契约、焦点恢复；不替代关系图             |
| Number Field | Input[type=number] vs 带加减按钮输入       | 增减、空值、禁用、1–16 范围                    | 优先评估高频微调字段；并非所有数字字段都值得迁移                                         | TanStack Form/Zod 转换、粘贴、整数/小数策略、中文输入法、失焦及提交边界       |
| Stepper      | 普通步骤按钮 vs 完成态步骤导航             | 未确认字段时禁止进入第三步；返回后保留字段选择 | 最适合先在三步数据集实验室试点                                                           | tab/panel 语义、错误步骤回跳、卸载/重挂载焦点、长步骤标题、运行中返回/取消    |
| Autocomplete | Input + datalist vs ReUI 自动补全          | 候选搜索与自由输入；不声称自定义仓库已验证     | 有条件采用；固定枚举继续 Select                                                          | 远程查询防抖、取消和晚到响应、IME、长仓库名、网络失败、已选值失效             |
| Sortable     | 上移/下移 vs 拖动手柄 + 相同移动按钮       | 顺序改变、首尾按钮禁用、重置；保留键盘移动入口 | 按需采用；只用于用户维护的导航/规则顺序                                                  | 实际拖动、空格/方向键排序与 Escape 取消、屏幕阅读器中文播报、保存失败回滚     |

## 源码与依赖证据

来源：ReUI 官方 `https://reui.io/r/radix-nova/<name>.json`，2026-10-20 获取。`upstream/*.json` 保存原始 registry 回应，`components/` 为实验副本。许可见 `LICENSE.reui.md`。

| 源码项                   | 文件数 | 源码 UTF-8 字节数 | 新增依赖/成本                                           |
| ------------------------ | -----: | ----------------: | ------------------------------------------------------- |
| Filters                  |     14 |           364,511 | 还要 Cascader 与基础控件适配；日期辅助模块依赖 date-fns |
| Cascader（Filters 支撑） |     11 |           318,067 | Base UI、TanStack Virtual、Radix                        |
| Tree                     |      1 |             7,050 | Headless Tree core/react、Radix Slot                    |
| Number Field             |      1 |             7,363 | Base UI Number Field                                    |
| Stepper                  |      1 |            11,990 | Radix Slot                                              |
| Autocomplete             |      1 |            11,093 | Base UI Autocomplete、项目 ScrollArea                   |
| Sortable                 |      1 |            11,782 | dnd-kit core/sortable/utilities、Radix Slot             |

这些数字是上游源码体积，包含注释；不是打包体积、下载体积或运行内存，不能用它推断性能。Filters 连带 Cascader 合计 682,578 字节，说明维护范围明显大于一个简单筛选条。

“Radix 版本就不增加 Base UI”这一假设不成立。Number Field、Autocomplete 直接使用 Base UI；Filters 支撑的 Cascader 也使用 Base UI。

## 适配边界

- `prepare.mjs` 从已保存的 registry 快照生成实验副本，重定向 Button/DropdownMenu 两个导入到实验桥接层；Radix Slot 复用项目已安装包，Base UI 的 barrel 导入改为对应子路径，其余组件逻辑保留。
- `icons.tsx` 只使用具名 Lucide 导入；不安装第二套图标。
- `button.tsx` 映射上游 `icon-sm` 尺寸，`dropdown-menu.tsx` 映射 destructive，`button-group.tsx` 是项目基础控件的轻量编排。这些适配没有修改正式组件。
- Fluent 适配只在 `style.css` 的实验作用域内处理数值输入、补全输入、树选中/焦点等。Windows 高对比度仍需实际系统验证。
- 独立 package/lock/node_modules 与 Vite 配置只服务本实验；不修改主应用依赖、正式路由、React Compiler 范围。
- Filters 当前只提供来源/状态的单值相等运算。领域求值器支持组和取反，不向用户提供未实现的数值/日期/正则操作。未填写完的草稿暂不约束结果，正式接入需显示完整性并阻止执行无效查询。
- Stepper 的运行按钮只演示流程完成状态，不执行 NLP 模型；所有数据为固定实验数据。
- Stepper 上游固定生成 `stepper-tab-<step>` / `stepper-panel-<step>` ID；本页只挂载一个 ReUI 实例并补齐 panel 关联。正式封装必须增加实例前缀，并验证多个实例及重挂载后的焦点行为。

## 验证记录

已通过独立 TypeScript 检查与实验手写代码 ESLint 检查，手写界面文件格式检查通过。预览服务已启动；入口和六类组件模块均返回 HTTP 200，并完成 Vite 转换。这只证明预览模块可提供，不证明实际浏览器交互已通过。

浏览器验收未完成：内嵌浏览器未附着；现有 Edge 的 CDP 命令连续超时；截图工具两次连接断开，没有可用于视觉判断的截图。不能给视觉评分，也不能声称拖动、键盘和 Windows Mica 已通过。

六项隔离交互检查已写入 `eval.test.tsx`。首次运行暴露实验依赖中的重复 React，随后为浏览器显式绑定主项目 React，并为测试内联相关实验依赖；后续检查停留在加载阶段，没有得到完整结果，未报告通过，也未完成连续三次验证。运行方式：`node node_modules/vitest/vitest.mjs run --config experiments/reui-eval/vitest.config.mjs`。这些检查不替代真实浏览器验收。

依赖解包完成前启动过预览，出现暂时缺失模块，完成安装后重新启动；该次启动不是组件功能失败证据。后续浏览器连接问题也不能用更改业务断言或扩大生产依赖来绕过。

## 取舍标准

只有当组件解决现有可复现问题，并通过鼠标、键盘、深浅主题、高对比度及状态契约检查时，才进入正式迁移。组件的附带技术方案服从项目：表单由 TanStack Form/Zod 管理，跨组件意图由 Store 管理，远程候选由 Query/领域 API 管理。

下一次试点应一次选择一个真实页面，并比较完成任务所需操作、错误恢复和可发现性；本次不提供没有测量依据的效率百分比或综合分数。
