# EC2 连接入口与 AWS 凭证/角色切换方案

日期：2026-09-08。本文是方案，未实施这些 EC2 新能力，也未连接用户 AWS 环境。

## 1. EC2 连接入口

### 用途

把“查看实例 → 找地址 → 找用户名/密钥 → 打开客户端”集中到实例操作菜单，沿用应用已有租户、区域和配置实例清单。连接方式由实例操作系统及网络条件决定。

| 方式 | 适用用途 | 前提 |
| --- | --- | --- |
| SSH | Linux 命令行、部署和查看日志 | 本机 OpenSSH；正确用户名/密钥；目标地址可达；服务端允许 SSH |
| RDP | Windows 图形桌面 | 本机远程桌面客户端；Windows 实例允许远程桌面；地址可达；用户提供登录凭证 |
| SSM Session Manager | 通过 AWS 管理通道进入实例命令行 | 实例满足 SSM Agent、IAM 权限与服务连通条件；本地 CLI 启动需要 AWS CLI 和 Session Manager plugin |

AWS 支持的连接方式及操作系统条件见 [EC2 连接文档](https://docs.aws.amazon.com/us_en/AWSEC2/latest/UserGuide/connect.html)。SSM 的依赖、Agent 及权限条件见 [Session Manager prerequisites](https://docs.aws.amazon.com/en_en/systems-manager/latest/userguide/session-manager-prerequisites.html)。它不意味着所有实例无需准备即可连接。

### 用户流程

1. 在实例菜单选择“连接”。后端再次验证实例属于当前租户的配置清单，读取当前状态与地址。
2. 显示账号/区域/实例、连接方式、目标地址、端口、用户名与本机客户端准备情况。
3. 用户明确选择私网或公网地址；保存的默认方式可预选。缺少配置时定位具体字段，不自行修改安全组、启动实例或安装远端 Agent。
4. 展示连接计划，再点击打开客户端；客户端负责交互认证、SSH 主机指纹或 RDP 登录。

### 配置与代码落点

- `MachineDto` 增加可选 `connection` 配置；已有实例配置无需迁移即可继续管理。
- 配置字段：`kind`（ssh/rdp/ssm）、`address_source`（private/public）、`port`、`username`、`key_path`。只存密钥路径；密码/密钥口令不写入普通配置。
- 新增 `ec2_connection` 后端模块：实例范围校验 → 刷新实例信息 → 构造类型化连接计划 → 校验本地客户端 → 启动客户端。
- SSH/RDP 通过独立程序和参数数组启动，不拼接用户输入进 shell；SSH 保留主机身份校验。RDP 凭证交给系统客户端或现有 Credential Manager。
- SSM 第一阶段复用 AWS CLI/plugin 的交互终端；AWS SDK 的 StartSession 响应并不等于已经实现交互终端协议。使用 [官方启动流程](https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager-working-with-sessions-start.html)。
- 连接计划只向前端返回显示需要的元信息；身份凭据留在后端。CLI 所需临时凭据只注入该子进程环境，不放命令行或改变父进程环境。
- 显示“客户端已启动”和启动错误，不把创建本机进程当作远端已登录成功。

### 实施顺序与验收

第一阶段做 SSH/RDP 配置、预览和系统客户端启动；第二阶段接入 SSM 与统一身份解析。测试注入假实例读取器、客户端检测器和进程启动器，覆盖未配置实例、实例停机、私网/公网地址缺失、参数注入字符、密钥文件缺失、客户端缺失、用户取消、凭据过期与启动失败。用户本机和 EC2 不参与自动验收。

## 2. AWS 凭证与角色切换

### 用途与当前基础

当前 `ec2.rs` 直接使用租户配置中的 Access Key、Secret Key 和可选 Session Token 构造凭据。已能带临时令牌请求，但没有统一的 Profile/角色解析与有效期管理。

- **AWS Profile**：复用已配置身份；多账号使用者不必将同一份密钥重复复制到本工具。
- **AssumeRole**：用来源身份申请目标角色的临时凭据，适合开发/生产权限隔离和跨账号管理。角色存在、信任关系及调用者权限必须预先成立。
- **有效期管理**：请求前刷新可刷新的临时凭据；需重新登录或 MFA 时明确提示，不静默切换到另一身份。

AWS SDK for Rust 支持多种身份提供器，默认链会检查多个来源，因此本应用的租户应显式绑定已选来源，避免意外使用其他环境凭据。见 [Rust credential providers](https://docs.aws.amazon.com/sdk-for-rust/latest/dg/credproviders.html)。Profile 的角色配置可由 SDK 调用 STS AssumeRole 获取临时凭据，见 [Assume role provider](https://docs.aws.amazon.com/sdkref/latest/guide/access-assume-role.html)。

### 配置模型

在租户中增加明确的身份来源：

| 类型 | 配置内容 | 保存原则 |
| --- | --- | --- |
| legacy/static | 原有密钥字段或受保护的凭据引用 | 兼容现有配置；逐步将秘密迁入 Credential Manager |
| profile | `profile_name`、显式区域、可选预期账号 ID | 保存 Profile 名称，不复制 Profile 内的秘密 |
| assume_role | `source_profile`、`role_arn`、`session_name`、可选 `external_id` / 会话期限 / MFA 设备 | 保存角色参数；会话凭据只在后端内存缓存；MFA 一次性码不落盘 |

SSO/Identity Center 可作为 Profile 来源另行适配；初版复用已有登录状态，并给出过期后的明确登录指引，不在应用中重新实现身份登录系统。

### 后端实现

1. 抽出统一的异步 `AwsIdentityResolver`，所有列表、详情、开关机、重启与未来连接共用。
2. 使用匹配当前 SDK 版本的 `aws-config` 和 STS provider；保留现有 rustls-ring HTTP 方案，避免重新引入 Windows 编译依赖问题。
3. 解析指定 Profile/角色，禁止指定来源失败后静默回退默认身份链。首次显式连接/切换时用 STS `GetCallerIdentity` 确认账号和身份；若配置了预期账号则必须匹配。
4. 按来源配置版本、角色、区域等维度缓存 provider；合并并发刷新。可刷新身份交给 provider 管理；手工粘贴的临时令牌过期后需用户更新。
5. 切换身份时取消旧查询、清空实例缓存并更新身份版本。旧请求晚到不得写回新身份页面。
6. 操作前仍检查“租户配置实例清单”；Profile/角色拥有更大云权限不等于本应用允许管理全部实例。
7. 前端 DTO 改为安全摘要（身份类型、别名、账号、区域、有效状态），不再把原始密钥字段作为页面数据传递；日志只记录操作与身份摘要。

### 前端与失败处理

租户设置提供身份来源选择和显式“验证身份”。EC2 页显示当前账号/角色/区域，以及需要重新认证的状态。区分 Profile 不存在、未登录、MFA 要求、AssumeRole 被拒绝、账号不匹配、凭据过期与网络错误。

重试只自动覆盖可安全重试的身份解析/读取；对于开关机等已提交但响应不明确的动作，先查询状态，不因凭据切换而直接重复提交。

### 实施顺序与验收

先实现身份解析抽象和 legacy 兼容，再接 Profile，最后接 AssumeRole/MFA/刷新。使用 Mock 凭据提供器、Mock STS 与假时钟测试来源失败、缓存过期、并发刷新、跨身份晚响应、账号不匹配和实例范围校验。集成 SSM 时复用此身份层，避免两套身份状态不一致。

## 3. 两项的关系

连接入口解决“如何进入这台机器”，身份切换解决“以哪个 AWS 身份管理它”。SSH/RDP 可先独立落地；需要 AWS 身份的 SSM 连接应在统一身份层之后接入。若当前只有少量固定 Linux 实例，优先 SSH 入口；若主要困扰是多账号/临时权限，先做 Profile 与角色切换。
