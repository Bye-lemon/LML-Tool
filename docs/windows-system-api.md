# Windows 系统接口

桌面主线为 React + Tauri 2。页面经 Tauri IPC 调用 Rust 业务层，系统管理直接调用 Windows API / COM / 注册表。UI 与系统能力独立，不需要第二个桌面宿主。

## 调用边界

| 功能 | 实现 | 关键行为 |
|---|---|---|
| 网卡、IP、DNS、路由快照 | `network_windows.rs`、`network_wmi.rs`，COM/WMI | 不解析本地化命令输出；COM 对象持有 apartment 生命周期，不跨线程传递 |
| 静态 IP、DHCP、网关 | WMI `Win32_NetworkAdapterConfiguration` 方法 | 保留预览、写入锁、回滚和审计 |
| DNS 设置 | IP Helper `SetInterfaceDnsSettings` | 沿用系统权限与错误返回 |
| 管理员提权 | `ShellExecuteExW` 的 `runas` | 仍需 Windows UAC；不使用 shell 脚本 |
| TCP/UDP 监听端口 | IP Helper `GetExtendedTcpTable` / `GetExtendedUdpTable` | 端口页与网络监测共用采样；TCP 仅监听状态，支持 IPv4/IPv6 和 scope ID |
| 端口进程名 | `OpenProcess` / `QueryFullProcessImageNameW` | 单个进程不可访问或退出时显示未知，不丢弃端口 |
| 结束进程 | 进程句柄、创建时间校验、`WM_CLOSE` / `TerminateProcess` | 保留预览、确认令牌、关键进程保护和 PID 重用校验 |
| 用户环境变量、PATH | 注册表 + `WM_SETTINGCHANGE` | 保留写入事务、原值快照和回滚 |
| 系统代理 | 注册表 + WinINet 通知 | 保留应用预览、配置管理和审计 |
| 工具位置查找 | Rust 文件系统查询，按当前目录、PATH、PATHEXT 顺序 | 支持多个安装位置、空格与 Unicode 路径，不启动 `where.exe` |
| 打开 PATH 目录 | `ShellExecuteExW` | 路径作为 API 数据传递，不拼接 Explorer 命令行 |
| 本地变更通知 | `ReadDirectoryChangesW`、`RegNotifyChangeKeyValue`、IP Helper 通知 | 250 ms 合并；仅传递变更范围；窗口关闭、页面隐藏或取消订阅后释放资源 |
| 系统字体 | DirectWrite `GetSystemFontCollection` | 枚举实际本地字体字面，以文件路径与 face index 标识；TTC/OTC 选择直接传给字体 Worker |
| 后台任务节能 | `SetThreadInformation(ThreadPowerThrottling)` | 仅托管计算线程使用 EcoQoS，窗口全部隐藏或最小化时启用；分词性能评估排除 |
| 资源用量 | `GetProcessTimes`、`GetProcessMemoryInfo`、`GetProcessIoCounters`、`GetThreadTimes` | 任务中心打开时每 2 秒读取进程总量；任务结束记录调度线程累计 CPU |

Git、gh、npm、pnpm、nvm、uv、Python 及用户选择的项目启动程序仍使用各自工具入口。`cmd /C nvm` 属于外部工具兼容层。测试夹具中的 PowerShell/cmd 仅用于子进程行为和 junction 测试，不进入生产系统管理路径。非 Windows 的历史条件编译分支不属于发布范围。

## 保留的后端成果

保留 Rust 网络 API、系统写入互斥、任务管理、缓存校验、模型导入与本机推理实现；恢复直接的 Tauri 命令、通道和异步运行时，移除另一宿主专用的条件编译分支。历史数据库中 `winui-import` 来源仍作为导入记录读取，避免已有记录在界面消失。

硬件探测脚本为 `scripts/test-hardware-acceleration.py`。ONNX 推理中的 OpenVINO CPU/GPU/NPU 选择和明确回退逻辑予以保留；现有实现由 Rust 启动 Python 推理工作进程。小模型探测仅验证设备调用链，不代表真实模型性能收益。本次未扩展 Tauri 的加速设备界面。

## 验证边界

端口集成测试仅在回环地址创建本测试持有的随机 TCP/UDP 端口，并验证 PID、进程名和状态。路径查找测试使用独立临时目录，不改变用户 PATH。进程结束与系统配置事务使用既有替身测试验证。

本轮不实际切换用户网卡、IP、DNS、代理、环境变量，不结束用户进程。系统写操作与 UAC 交互需要在可恢复的测试环境另行验收。

## 参考

- [GetExtendedTcpTable](https://learn.microsoft.com/en-us/windows/win32/api/iphlpapi/nf-iphlpapi-getextendedtcptable)
- [SetInterfaceDnsSettings](https://learn.microsoft.com/en-us/windows/win32/api/netioapi/nf-netioapi-setinterfacednssettings)
- [ShellExecuteExW](https://learn.microsoft.com/en-us/windows/win32/api/shellapi/nf-shellapi-shellexecuteexw)

恢复 Tauri 主线时的验证（2026-09-23，优化前）：

- `npm run typecheck`、`npm run build`、`npm run ipc:check` 通过。
- 前端测试排除待删除的专属桥接测试：首轮 200 个文件通过，6 个文件失败（5 个超时、1 个界面等待）；这 6 个文件以单 worker 复测，56 项全部通过。合计覆盖 206 个文件、1176 项通过、3 项跳过。
- Rust 单元测试 391 项通过、7 项忽略；新增 WMI 集成测试因沙箱访问限制返回 `0x80041003`，随后在普通宿主权限下单独执行并通过，合计 392 项通过。没有修改真实系统配置。
- 真实端口测试创建自己的回环 TCP/UDP socket，验证两个协议的地址、端口、PID 和进程名。测试执行时长 0.50 秒。

## Windows API 优化的行为与边界

端口采样先后读取进程创建时间与映像路径，避免把已重用 PID 的进程名配给旧端口。进程退出或不可访问只导致身份未知，不删除对应端口。原有结束进程预览、确认与权限检查不变。

通知覆盖配置文件、当前用户/系统环境变量、当前用户代理、网络接口/地址/路由、Agent Trace 已登记日志来源和图像历史任务清单。配置仅匹配 `config.toml`，图像历史仅匹配根目录 JSON 清单，避免数据库写入反复触发刷新。Trace 仅在“跟随”开启时监听；单次最多 32 个日志目录、全局最多 16 个订阅。目录通知溢出按范围重新读取，取消异步 I/O 后等待完成，再释放缓冲区。

监听失败会显示状态并每 30 秒尝试重连。Trace 恢复原有 3 秒刷新，图像队列活动时恢复 2 秒刷新；系统配置保留重新聚焦刷新与手动刷新。页面隐藏后停止 UI 订阅，重新可见并订阅成功时主动读取快照，补偿隐藏期间的变化。当前未做常驻、全磁盘日志监控。

DirectWrite 只导入可读取的本地单文件 OpenType 字体；合成粗体/斜体、远程字体和多文件旧字体不列入。字体解析、度量和导出继续使用 fontkit；可变字体命名实例未单独展开，仍可手动导入文件。

EcoQoS 作用于任务管理器的调度线程，恢复前台时在下一次任务检查点切回；任务完成、失败、取消或 panic 后恢复进入作用域前的线程状态。作用域支持 Rayon 工作窃取产生的嵌套执行，分词器性能评估不主动使用 EcoQoS。没有给整个应用进程、Python 推理进程或全部并行子线程设置低优先级；不支持该 API 时继续正常调度。

资源面板的内存、CPU、I/O 属于 Rust 应用进程，不包括 WebView 和推理子进程。任务 CPU 仅为调度线程在执行期间的增量，不是完整任务树归因，也不代表耗时；嵌套调度可能有重叠计数。不可用计数显示“不可用”。本轮未进行功耗或前后性能基准测试，不据此宣称具体加速或节能百分比。

右上角“任务资源”入口打开任务资源管理器，直接显示资源概览，并支持全部/进行中/已结束/失败筛选、执行时长与任务取消。进程 CPU 使用率及 I/O 速率按相邻原生累计计数与单调时钟差值计算；CPU 100% 代表一个逻辑核心，可超过 100%。关闭面板或文档隐藏时停止采样，恢复后重新建立速率基线；采样失败显示错误与旧数据标识。

优化验证：Rust 完整测试 397 项通过、7 项忽略；新增真实系统测试覆盖 IPv4/IPv6 TCP/UDP、DirectWrite 字体与 TTC 索引、目录通知取消、网络/注册表通知注册释放、嵌套线程 QoS 恢复和资源计数。前端相关页面、通知生命周期、资源面板与 IPC 契约共 9 个文件、76 项测试通过；`typecheck`、`lint:ci`、`build`、`ipc:check` 及本次新增/修改测试的格式检查通过。详细本次日志在本地 `output/native-optimization-*.log`。
