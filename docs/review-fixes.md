# 仓库审查修复与验证

本轮修复针对当前工作区的配置一致性、备份完整性、MCP 边界、子进程生命周期、Unicode 和接口地址问题。

## 配置与凭据

- `unified_config::update_config` 对完整读改写持有进程内互斥量和 `config.lock` 文件锁。锁随句柄关闭释放，不删除锁文件。
- 所有运行时配置修改，包括 Python 偏好、环境变量 active、代理选择和备份导入，都通过统一事务入口。
- 每次写入使用唯一临时文件，完成写入及 `sync_all` 后替换目标。凭据快照覆盖 EC2、LLM、ImageGen、MCP 和 env，失败时尝试恢复全部键并汇总回滚错误。
- 编辑器拿到的是已补全凭据的配置。保存时非空值表示设置，空值或移除字段表示删除；程序只更新部分业务字段时必须使用 `update_config`，不要直接写入磁盘占位空值。
- 诊断包使用 `scrub_root` 纯内存脱敏，禁止使用会持久化凭据的 `redact_root`。
- 文件与凭据库属于两个存储系统，当前实现提供进程存活期间的失败补偿；不应将其描述为断电级原子事务。

## 备份与恢复

- 加密配置备份覆盖 `general`、`llm`、`tenants`、`nav`、`network`、`proxy`、`env`、`mirrors`、`image_gen`、`toolchain`，以及“其他扩展配置”中的未知根节点。
- env 迁移元数据随 env 段一起备份，完整备份可以往返恢复未知扩展段。
- 导入前备份与导入写入处于同一事务锁内；自动备份文件名附带随机标识，避免同一秒多次导入互相覆盖。
- 合并只更新所选段；替换会移除未选段，原配置保存在导入前完整备份中。
- 这里的备份对象是统一的 `config.toml` 和其引用的凭据，不包括 Tokenizer 文件缓存、生成图片、网络代理及缓存目录的独立 JSON 设置。

## MCP 与子进程

- MCP token 保存在 Windows 凭据管理器；`general.mcp_auth_required` 记录鉴权要求。凭据读取失败或要求鉴权但凭据缺失时，服务不会以无鉴权模式启动。
- 关闭鉴权通过设置页保存空 token，删除凭据并持久化关闭标记。旧版含空 token 的配置仍按“引用已有凭据”解释。
- HTTP 接口校验 Host 和 Origin；无 Origin 的本地客户端仍受 token 校验。拒绝重复 Host、非本机 Origin、无效 Content-Length 和不支持的 Transfer-Encoding。
- 服务最多持有 64 个连接，读取超时 15 秒，连接任务总时限 180 秒；关闭服务会取消尚未完成的连接任务。
- `process::run` 并行读取且限制输出保留量，管理 Windows Job，超时终止命令及其受管理子进程并回收句柄。探测默认 10 秒，安装和 NLP 转换 600 秒。
- 安装与备份命令在阻塞任务池运行，避免占用 UI 线程。

## NLP 与页面自动化

- 单次 Tokenizer 下载使用固定代理快照，下载客户端与 uv 子进程使用相同自定义代理；显式代理覆盖继承的 bypass，直连清除继承代理。
- PageAgent 的实际请求地址和 Rust 连接测试共用 `tests/fixtures/openai-urls.json` 契约用例，支持根地址、`/v1`、完整 endpoint、自定义路径及 `#` 精确地址。
- `text::truncate` / `text::mask` 按字符处理文本，不在 UTF-8 字节中间切片。

## 回归命令

```powershell
npm run typecheck
npm run lint:ci
npm run format:check
npm test
npm run build
cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --lib --tests -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml --lib
uv run --offline --no-project --isolated --python 3.12 --with transformers==4.57.6 --with sentencepiece==0.2.1 --with protobuf==6.33.5 python tests/nlp-conversion.test.py
```

最后一条需要预先缓存 Python 与指定依赖；首次准备环境可去掉 `--offline`。生产包的 WebView2 验收应另行执行：检查 PageAgent 与 CSP、文件选择及写出、备份恢复、密钥清空、MCP 重启，以及新机器上的 Tokenizer 下载。前端构建成功不能替代这些桌面场景。
