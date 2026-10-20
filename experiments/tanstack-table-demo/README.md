# TanStack Table 样例

## ReUI 并排对比

打开 http://127.0.0.1:5220/compare.html 。左侧为自定义表格渲染，右侧采用 ReUI 真实 DataGrid/Table/Virtual 组件；共享数据、列定义、搜索与状态筛选，排序和选择独立。支持 12 条与 10,000 条合成记录。普通模式两侧分页，大数据模式左侧 50 条分页、右侧虚拟滚动，不用于比较包体积或帧率。

ReUI 可拖动表头边界调整列宽、恢复列宽、切换固定名称列。源码和许可见 `reui/README.md`、`reui/LICENSE.md`。没有修改生产路由、基础控件或编译配置，也没有安装额外 npm 依赖。

验证：独立样例 TypeScript 检查通过；浏览器连续三轮验证共享筛选（两侧各 1 条）、一万条模式（左侧 50 行、右侧 21 行挂载）、空结果和切换恢复。列宽实际拖动从 270 增至 330；键盘可滚到第 10,000 条，末尾挂载 19 行。已检查桌面、窄屏及深色截图，并修正深色搜索框可读性。局部自检，未进行独立视觉评审或原生 Tauri 验收。

截图位于本次可视化目录 `reui-comparison/`。浅色及最终深色截图均成功产图且页面检查通过，但工具清理临时 Chrome 目录时返回 EBUSY；图片已实际查看。

## 原始 Table 样例

独立试用 TanStack Table 9.3.1，复用项目 Fluent / shadcn 控件，不接入生产路由或业务服务。12 条模型记录为演示数据；大小仅用于测试数值排序，不代表实际模型下载量。

```powershell
npx vite --config experiments/tanstack-table-demo/vite.config.mjs
npx tsc --noEmit -p experiments/tanstack-table-demo/tsconfig.json
npx vitest run --config experiments/tanstack-table-demo/vitest.config.mjs
```

入口：http://127.0.0.1:5220/

设计：保留 Fluent 中性色、紧凑工具栏与稳定行高。主要任务是搜索、比较、选择模型。支持列排序、名称搜索、状态筛选、列显隐、当前页全选、跨页选择和分页。显示列偏好独立保存在浏览器，保存失败直接提示；搜索和选择属于临时操作。名称列不能隐藏。筛选后保留原选择，并同时报告总选中数和筛选内数量。

窄屏仅表格内部横向滚动；原生表头按钮、复选框与下拉框支持键盘。行悬停、行选择、按钮状态均复用颜色过渡，尊重减少动态效果设置。无批量删除等未接入业务动作；未提供列宽拖动、虚拟化或后端分页，12 行样例不需要它们。

实现使用 v9 `tableFeatures` / `useTable`，按需注册行模型。官方参考：https://tanstack.com/table/latest/docs/framework/react/quick-start

## 本轮验收

主 Agent 已在真实浏览器独立确认：跨页选择与筛选内计数、列显隐刷新恢复、第二页搜索无结果后自动回到第一页、清除筛选恢复列表。桌面和窄屏截图已查看；修复了独立入口 Tailwind 扫描缺失，以及热更新重复创建 React root。

行为测试曾执行 2/3 通过；数值排序断言已按默认先降序修正，分页重置断言已改为等待实际界面更新。后续重跑受到 Vitest 工作进程启动超时影响，因此不报告该测试文件全通过或连续三轮通过。该限制不影响独立预览操作，但仍需补一次完整自动化验收。

最终截图位于本次可视化目录的 `tanstack-table-final/page-1440x900.png` 和 `page-500x720.png`。截图检查无页面控制台错误、横向溢出或图片加载失败；截图工具清理临时 Chrome 目录时遇到 EBUSY，生成的图片已实际确认。
