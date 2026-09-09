# 应用配置统一存储

应用设置和用户保存的预设统一写入 `%USERPROFILE%\.lml-tool\config.toml`。设置页的 `general.toml`、`env.toml` 等名称是后端分段编辑接口的标识，不会生成对应的物理配置文件；界面显示实际的 `config.toml` 路径。

| 配置内容                    | config.toml 根节点         | 原独立文件                 |
| --------------------------- | -------------------------- | -------------------------- |
| 命名软件源镜像              | `development_sources`      | `development-sources.json` |
| 应用下载代理                | `network_proxy`            | `network-proxy.json`       |
| NLP 缓存目录                | `nlp_cache`                | `nlp-cache.json`           |
| 项目会话预设                | `project_sessions`（数组） | `project-sessions.json`    |
| 工作 / 居家模式与环境场景   | `environment_scenes`       | 无                        |
| 通用、MCP、网络、环境变量等 | 保持各自既有配置段         | 已经使用 config.toml       |

读取相应设置、打开完整配置编辑器或导出配置备份时，会先校验并迁移旧 JSON。规则如下：

1. config.toml 中已经存在的配置段优先，旧 JSON 不参与后续覆盖。
2. 新配置段不存在时，读取并校验对应旧文件，然后在同一事务中合并写入。不会删除旧文件，不访问镜像或启动工具。
3. `config_migrations` 记录已完成的迁移，避免删除某一配置段后旧文件再次导入；该段由应用维护。
4. 解析、校验或写入失败时返回错误；不覆盖损坏文件，不用默认值伪装成功。
5. 所有设置写入共用进程内锁、跨进程 `config.lock` 和原子替换。更新某一段保留其他配置段；镜像编辑和删除额外检查记录版本。

建议通过“软件源与下载 → 我的镜像”、网络代理设置、NLP 缓存设置、项目会话界面进行编辑。完整配置编辑器可检查合并结果；保存完整配置将替换所有配置段，保存后刷新各功能的查询缓存。

镜像段的空库形式：

```toml
[development_sources]
schema = 1
items = []
```

实际记录保存在 `[[development_sources.items]]`，包括 `id`、`source`、`name`、`value`、可选 `testUrl`、`note` 和 `revision`。不应手动伪造记录 ID 或回退版本号。

应用下载代理示例：

```toml
[network_proxy]
mode = "system"
address = ""
```

缓存目录未指定时使用应用默认位置；若存在 `[nlp_cache]`，其 `directory` 必须为绝对路径。修改实际缓存目录仍通过原有预览、复制和校验流程完成，配置统一不会移动模型文件。

配置备份包含“自定义软件源、应用下载代理、NLP 缓存目录、项目会话预设、环境场景”可选段，完整备份也包含这些内容。旧 JSON 仅作为迁移输入和恢复副本，不再写入。

日志、执行历史、模型缓存、配置备份以及窗口/最近访问运行状态属于运行数据，保持独立文件。Windows 凭据管理器继续保存既有受保护的敏感值。npm、pip、Cargo 等外部工具仍读取自身要求的 `.npmrc`、`pip.ini`、`.cargo/config.toml` 等文件；应用配置统一不会改变外部工具的协议。
