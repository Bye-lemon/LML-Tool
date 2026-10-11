# 商店软件

入口：资产中心 → 商店软件（`/assets/store`）。模型仓库与容器镜像分别位于 `/assets/models`、`/assets/images`；旧 `/assets` 与 `?tab=images` 地址保留重定向。

输入 Microsoft Store HTTPS 链接或 12 位 Product ID，选择查询渠道和架构，点击“获取下载链接”，结果直接显示在工具箱中。默认官方渠道返回 Retail 最新主包；rg-adguard 渠道返回适用架构的安装包、多个版本及依赖包。支持复制下载地址、交给默认浏览器下载，并显示可用的大小、版本、有效期和服务端校验值。不会自动安装，也不会将元数据摘要当作已完成的文件校验。

## 收藏和更新

- 按 Product ID 与架构去重，最多 200 个组合，保存在 `%USERPROFILE%\.lml-tool\store-favorites.json`，使用进程内互斥与原子替换。
- 目录或分发服务不可达时仍可保存合法 ID，行内保留错误；首次成功检查建立版本基准。
- 支持单项检查、检查全部、按名称/ID 筛选、取消收藏。
- 新版本相对已确认版本判断；普通检查和重复收藏均不重置基准。主动“确认当前版本”只更新基准，不代表安装完成。
- 查询失败保留此前版本与上次成功时间，显示失败；批量检查继续处理剩余项。
- 下载地址按需重新查询，不作为长期收藏内容。首版手动检查，无定时后台任务。
- 收藏项的“获取下载链接”使用页面当前选择的渠道；收藏、版本基准和更新检查仍使用官方渠道。

## 分发链路与范围

Rust 直接请求 Store 商品目录的 `v9.0/products`，提取 `FulfillmentData.WuCategoryId`，依次调用 FE3 SOAP `GetCookie`、`SyncUpdates`、`GetExtendedUpdateInfo2`。按更新 ID 关联拆分元数据，按摘要关联文件 URL，按架构与四段数值版本筛选。HTTP 响应限制 8 MiB，连接超时 15 秒，单请求超时 45 秒。

参考公开协议示例：[GetStoreURL.ps1](https://github.com/MattiasC85/Scripts/blob/master/OSD/GetStoreURL.ps1)、[StoreLib](https://github.com/StoreDev/StoreLib)。SOAP 模板固定在 `src-tauri/src/commands/store_protocol/`；其中 cached update IDs 和设备属性属于兼容性查询条件，接口不提供稳定契约，未来可能需要调整。客户端不使用 WinGet。

rg-adguard 渠道由 Rust 直接请求 `https://store.rg-adguard.net/api/GetFiles`，以 `application/x-www-form-urlencoded` 提交 `type=ProductId`、`url=<Product ID>`、`ring=Retail`、`lang=en-US`，不依赖官方商品目录或 FE3 查询成功。协议参考公开客户端源码 [Download-AppxPackage-Function.ps1](https://github.com/Andrew-J-Larson/OS-Scripts/blob/main/Windows/Wrapper-Functions/Download-AppxPackage-Function.ps1)。查询会把 Product ID 发送给第三方。

实现位于 `src-tauri/src/commands/store_adguard.rs`。只解析返回 HTML 表格，不显示或执行 HTML；保留所选架构和 neutral 的 MSIX/AppX 包，过滤 blockmap 等辅助文件，按文件名去重，并检查下载链接属于微软分发域名。SHA-1 与官方 SHA-256 分开显示。缺失的大小或链接有效期显示为未知。响应限制 8 MiB，连接超时 15 秒，单请求超时 90 秒；接口拒绝请求、限流、人机验证、空列表和返回格式变化都显示查询错误。

支持公开 Retail 的未加密 MSIX/AppX 主包；传统 EXE/MSI、付费/私有商品、加密包、自动依赖解析、离线许可证、安装和完整下载校验不在当前范围。固定使用 US/en-us 商品目录；无法把 US 可见性当作其他地区授权。

即使商店客户端或 WinGet msstore 源不可用，商品目录、FE3 和下载 CDN 仍可能可达；这些端点全部被防火墙阻断时，本地直接解析也无法完成。错误应显示真实失败阶段。

## 验证

前端交互与 IPC 测试：`npm exec vitest -- run tests/store-apps.test.tsx tests/store-apps-api.test.ts`。

Rust：`cargo test --lib store_apps`。真实端点检查为显式忽略测试：`cargo test --lib store_apps::tests::live_codex_links -- --ignored --nocapture`，只读取文件头，不下载完整安装包。

rg-adguard 真实查询：`cargo test --lib store_apps::adguard::tests::live_links -- --ignored --nocapture`。请求真实接口并检查返回链接域名，不下载安装包。2026-10-10 的本地 HTTP 请求与 HTML 解析测试通过；真实 rg-adguard 查询在请求发送阶段失败，同环境 curl 报告 TLS 连接重置。当前在线可用性及实际安装包下载尚未验证通过。

连接错误保留底层错误链，并区分请求超时、TLS 握手失败、连接建立失败和其他发送错误。当前环境的原生 Rust 查询报告 `client error (Connect) → tls handshake eof`；直连出现连接重置，显式使用 Windows 当前代理时 CONNECT 成功，但后续 TLS 握手被提前关闭。Python 的 TLS 客户端也复现握手提前结束，而相同代理访问 GitHub 可以取得 HTTP 响应。此证据将故障定位在当前线路对该站的 HTTPS 连接阶段，尚不能确定由代理、上游网络还是站点策略造成；没有收到 rg-adguard 的 HTTP 拒绝响应，因此不能判定为接口参数错误、限流或人机验证。错误文本不包含原始请求 URL。
