# 资产中心：容器镜像

入口为资产中心 → 容器镜像（`/assets?tab=images`）。使用 HTTP Registry V2 将公开镜像保存为 OCI archive，不需要本机容器服务；Podman 原生检测、拉取和导出界面及 IPC 已移除。

## 直接下载

地址支持单独镜像名、`repository:tag`、`registry/repository:tag` 或 `registry/repository@sha256:digest`。未写 registry 时使用 Docker Hub，单独名称归入 `library/`，未写 tag 时使用 `latest`；Docker Hub API 解析为 `registry-1.docker.io`。界面不预填演示镜像。

1. 选择 Linux amd64、arm64 或 arm/v7 并点击下载，在原生保存对话框中选择 `.tar` 目标。
2. 在目标目录创建独占随机暂存文件，先探测硬链接能力；失败时尚未下载。已有文件立即拒绝覆盖。
3. 读取 manifest/index。如服务器返回 Bearer challenge，向 HTTPS realm 请求仅含当前 repository `pull` scope 的匿名 token。不读取 Docker/Podman 凭据，仅支持匿名可读镜像。
4. 按平台选取 manifest，支持嵌套 OCI index、缺少 JSON mediaType 时回退 HTTP/父 descriptor、amd64/v1 与 arm64/v8 基线兼容。未找到平台时不下载其他平台的镜像层。
5. 验证源 manifest、config、各层的 SHA-256 和声明大小，流式写入 OCI archive：`oci-layout`、`index.json`、OCI manifest、config 与去重的 `blobs/sha256/*`。Docker Schema 2 媒体类型转换为 OCI，config/层字节保持原样。
6. 全部验证通过并完成落盘后原子硬链接发布，发布时出现同名文件也拒绝覆盖；清理本次暂存文件。归档不会自动导入或启动容器。

源 manifest 摘要记录在 `io.lml-tool.source.digest` annotation 中，转换生成的 OCI manifest 有新的摘要，日志显示两者。**摘要校验验证内容一致性，不等于发布者签名验证**；不解包镜像层，也不执行其中的文件。

网络遵循应用代理，TLS 始终开启。Registry、鉴权和重定向只接受无内嵌凭据的 HTTPS；最多 5 次重定向。Bearer token 只发送给原 Registry origin，跨 origin CDN 不携带 token。401/403、404、429 分别提示权限、资源不存在、匿名访问限流，不自动重试。

文件层列表按 SHA-256 摘要保留每层字节进度和状态；解析、归档、取消和失败状态保留在列表内固定位置。完成路径显示在列表底部。取消中断 HTTP 等待，在发布前检查取消状态并清理本次暂存归档；暂不支持断点恢复，重试从头下载。

边界：最多 256 层；单 blob 小于 8 GiB，合计最多 64 GiB；manifest 4 MiB、config 16 MiB；平台检索最多 32 个 manifest、3 层 index；连接 15 秒、读空闲 90 秒、整次 2 小时超时。支持 OCI tar/gzip/zstd 和 Docker Schema 2，不支持 Windows 平台、Schema 1、foreign/external URL 层、加密层或发布者签名验证。目标卷须支持硬链接，推荐 NTFS；空间不足明确失败，不覆盖已有文件。

## 官方参数核验

核验日期：2026-09-23。未在开发机器执行真实 pull、save、machine start 或镜像删除。

- [Registry HTTP API V2](https://distribution.github.io/distribution/spec/api/)、[Bearer Token Authentication](https://distribution.github.io/distribution/spec/auth/token/)：manifest/blob、摘要、鉴权 scope、重定向和错误码。
- [OCI Image Layout](https://github.com/opencontainers/image-spec/blob/main/image-layout.md)、[OCI Manifest](https://github.com/opencontainers/image-spec/blob/main/manifest.md)、[OCI Index](https://github.com/opencontainers/image-spec/blob/main/image-index.md)：归档布局、媒体类型与平台选择。

## 验收

`cargo test --lib commands::podman_images` 覆盖地址与平台约束、真实回环 HTTP fixture：匿名 Bearer 鉴权只申请 pull、嵌套 index、媒体类型回退、平台选择、完整 OCI tar 的 header/checksum/内容；Docker Schema 2 转换与 CDN 不泄漏 token；损坏层/传输取消不发布且清理暂存；已有目标与发布竞态拒绝覆盖。

前端测试覆盖无需 Podman 的直接下载、原生入口移除、逐层字节进度、取消、保存对话框取消、错误及完成路径 toast。测试没有执行真实公网镜像层下载、容器运行、machine 启动或镜像删除。
