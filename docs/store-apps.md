# 商店软件

入口：资产中心 → 商店软件（`/assets/store`）。模型仓库与容器镜像分别位于 `/assets/models`、`/assets/images`；旧 `/assets` 与 `?tab=images` 地址保留重定向。

输入 Microsoft Store HTTPS 链接或 12 位 Product ID，选择架构后取得 Retail 主安装包的微软临时下载地址。支持复制地址、交给默认浏览器下载，以及显示大小、版本、有效期和服务端 SHA-256 元数据。不会自动安装，也不会将元数据摘要当作已完成的文件校验。

## 收藏和更新

- 按 Product ID 与架构去重，最多 200 个组合，保存在 `%USERPROFILE%\.lml-tool\store-favorites.json`，使用进程内互斥与原子替换。
- 目录或分发服务不可达时仍可保存合法 ID，行内保留错误；首次成功检查建立版本基准。
- 支持单项检查、检查全部、按名称/ID 筛选、取消收藏。
- 新版本相对已确认版本判断；普通检查和重复收藏均不重置基准。主动“确认当前版本”只更新基准，不代表安装完成。
- 查询失败保留此前版本与上次成功时间，显示失败；批量检查继续处理剩余项。
- 下载地址按需重新查询，不作为长期收藏内容。首版手动检查，无定时后台任务。

## 分发链路与范围

Rust 直接请求 Store 商品目录的 `v9.0/products`，提取 `FulfillmentData.WuCategoryId`，依次调用 FE3 SOAP `GetCookie`、`SyncUpdates`、`GetExtendedUpdateInfo2`。按更新 ID 关联拆分元数据，按摘要关联文件 URL，按架构与四段数值版本筛选。HTTP 响应限制 8 MiB，连接超时 15 秒，单请求超时 45 秒。

参考公开协议示例：[GetStoreURL.ps1](https://github.com/MattiasC85/Scripts/blob/master/OSD/GetStoreURL.ps1)、[StoreLib](https://github.com/StoreDev/StoreLib)。SOAP 模板固定在 `src-tauri/src/commands/store_protocol/`；其中 cached update IDs 和设备属性属于兼容性查询条件，接口不提供稳定契约，未来可能需要调整。客户端不使用 WinGet、不调用 rg-adguard。

支持公开 Retail 的未加密 MSIX/AppX 主包；传统 EXE/MSI、付费/私有商品、加密包、自动依赖解析、离线许可证、安装和完整下载校验不在当前范围。固定使用 US/en-us 商品目录；无法把 US 可见性当作其他地区授权。

即使商店客户端或 WinGet msstore 源不可用，商品目录、FE3 和下载 CDN 仍可能可达；这些端点全部被防火墙阻断时，本地直接解析也无法完成。错误应显示真实失败阶段。

## 验证

前端交互测试：`npm test -- tests/store-apps.test.tsx tests/model-toolchain-routes.test.ts tests/asset-center-loading.test.tsx tests/asset-center.test.tsx`。

Rust：`cargo test --lib store_apps`。真实端点检查为显式忽略测试：`cargo test --lib store_apps::tests::live_codex_links -- --ignored --nocapture`，只读取文件头，不下载完整安装包。
