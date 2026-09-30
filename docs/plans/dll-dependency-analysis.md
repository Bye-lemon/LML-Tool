# DLL 依赖分析实现计划与交付范围

## 目标

在 Windows 桌面端提供 PE 文件静态依赖分析。分析文件时只读取文件数据，不启动或加载目标程序。

## 阶段一：MVP

- 通过 Windows 文件选择器选择 EXE、DLL、SYS、OCX 或 PYD。
- 解析 PE32/PE32+ 的 x86、x64、ARM64 架构，普通导入和延迟导入。
- 递归解析入口目录、用户附加目录和 Windows 系统目录中的依赖。
- 检查已解析 DLL 的具名与序号导入，标记缺失符号、缺失模块与架构不匹配。
- 限制单文件大小、节点数与递归深度；按路径去重，防止异常输入造成无界扫描。
- 显示依赖列表并导出 JSON。

## 阶段二：Windows 解析规则

- 从当前 Windows 的 `System32\\apisetschema.dll` 读取 API Set v6 映射，并按导入模块别名选择 host。
- 读取导出转发项，将被转发到的模块纳入递归扫描。
- 检查外置应用 manifest 声明的私有 assembly 目录与 `probing privatePath`。
- 提供显式工作目录，加入 DLL 解析目录顺序；支持 F5 重新扫描。
- 检测 CLR PE 并枚举 AssemblyRef 名称、版本、区域性与公钥/令牌信息。
- 在结果中解释系统映射来源和静态分析边界。

## 接入与验收边界

- 路由位于工具链下的「DLL 依赖分析」，Rust 命令负责 PE 读取与扫描，React 页面只展示结构化结果。
- 缺失结果表示当前扫描目录和已支持的重定向规则内未找到文件；它不是对任意目标进程 loader 状态的断言。
- CLR AssemblyRef 是元数据中的静态程序集引用，不保证该程序集会在当前运行路径中加载，也不模拟 GAC、binding redirect、`.deps.json` 或自定义 `AssemblyLoadContext` 的解析规则。
- 本次实现不包含运行时 `LoadLibrary` 跟踪、嵌入式 manifest、应用包依赖图、已加载模块状态或完整 Windows 搜索顺序模拟。
