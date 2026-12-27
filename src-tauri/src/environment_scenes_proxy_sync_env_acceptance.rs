//! 验收测试（黑盒）：环境场景「代理步骤同步环境变量」契约（rev 2）。
//! 依赖契约明确的公共模型（Scene / ProxySelection / Scenes）与本源内不触碰系统的最小边界：
//!   - ProxySelection.sync_env: bool（#[serde(default, skip_serializing_if = "std::ops::Not::not")]）
//!   - environment_scenes::proxy_env_changes(selection: &ProxySelection, server: &str, bypass_patterns: &[String]) -> Vec<(String, Option<String>)>
//!     调用方（environment_scenes_windows::prepare）按既有规则解析 server 与所选 bypass profile 的条目，
//!     已按 selection.bypass_profile_ids 顺序收集 patterns（含 selection.bypass_local 时追加 "<local>"）。
//!     派生函数再 trim、拆分 ";"、过滤空串、展开 "<local>"、去重、按 "," 连接。
//!     语义约定：sync_env=false 返回空 vec；enabled=false && sync_env=true 返回 4 项 (name, None)。
//!   - environment_scenes::merge_proxy_env_changes(changes: &mut Vec<(String, Option<String>)>, proxy_changes: &[(String, Option<String>)]) -> Result<(), String>
//!   - environment_scenes::redact_proxy_env_value(value: &str) -> &str
//!
//! 不触碰真实 HKCU\Environment 与 WinINet 系统代理。
//!
//! 条款映射：AC-01/AC-02/AC-03/AC-04/AC-05/AC-06/AC-07/AC-08/AC-09。

use super::*;
use std::collections::HashMap;

type EnvChanges = Vec<(String, Option<String>)>;
const PROXY_KEYS: [&str; 4] = ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY"];

/// 测试夹具：把 profile id 映射为 server 或 patterns，避免依赖真实配置目录。
#[derive(Default)]
struct Fixture {
    servers: HashMap<String, String>,
    bypass: HashMap<String, Vec<String>>,
}

impl Fixture {
    fn server(mut self, id: &str, server: &str) -> Self {
        self.servers.insert(id.into(), server.into());
        self
    }
    fn bypass(mut self, id: &str, patterns: &[&str]) -> Self {
        self.bypass.insert(
            id.into(),
            patterns.iter().map(|item| item.to_string()).collect(),
        );
        self
    }
    fn patterns_for(&self, ids: &[&str], bypass_local: bool) -> Vec<String> {
        let mut patterns = Vec::new();
        for id in ids {
            for pattern in self.bypass.get(*id).cloned().unwrap_or_default() {
                if !patterns.contains(&pattern) {
                    patterns.push(pattern);
                }
            }
        }
        if bypass_local {
            patterns.push("<local>".into());
        }
        patterns
    }
}

fn selection(
    enabled: bool,
    sync_env: bool,
    server_profile_id: &str,
    bypass_profile_ids: &[&str],
    bypass_local: bool,
) -> ProxySelection {
    ProxySelection {
        enabled,
        server_profile_id: server_profile_id.into(),
        bypass_profile_ids: bypass_profile_ids.iter().map(|id| id.to_string()).collect(),
        bypass_local,
        sync_env,
    }
}

fn derive(selection: &ProxySelection, fixture: &Fixture) -> EnvChanges {
    let server = fixture
        .servers
        .get(&selection.server_profile_id)
        .cloned()
        .unwrap_or_default();
    let patterns = fixture.patterns_for(
        &selection
            .bypass_profile_ids
            .iter()
            .map(String::as_str)
            .collect::<Vec<_>>(),
        selection.bypass_local,
    );
    proxy_env_changes(selection, &server, &patterns)
}

fn value_of<'a>(changes: &'a EnvChanges, name: &str) -> Option<Option<&'a str>> {
    changes
        .iter()
        .find(|(key, _)| key.eq_ignore_ascii_case(name))
        .map(|(_, value)| value.as_deref())
}

// ---------------------------------------------------------------------------
// AC-01: 反序列化兼容旧配置；sync_env = false 时序列化省略；授权指纹不变
// ---------------------------------------------------------------------------
#[test]
fn ac_01_proxy_selection_defaults_sync_env_false_and_roundtrips_legacy_shape() {
    let legacy = r#"{"id":"old","name":"旧场景","environment":[],"mirrors":[],"proxy":{"enabled":true,"server_profile_id":"p","bypass_profile_ids":["b"],"bypass_local":true},"network":null}"#;
    let scene: Scene = serde_json::from_str(legacy).unwrap();
    let proxy = scene.proxy.as_ref().unwrap();
    assert!(!proxy.sync_env, "缺省 sync_env 必须为 false");
    assert_eq!(
        serde_json::to_string(&scene).unwrap(),
        legacy,
        "sync_env=false 时序列化必须省略该字段并保持旧输出不变"
    );

    let enabled_on: Scene = serde_json::from_str(
        r#"{"id":"on","name":"新场景","environment":[],"mirrors":[],"proxy":{"enabled":true,"server_profile_id":"p","bypass_profile_ids":[],"bypass_local":false,"sync_env":true},"network":null}"#,
    )
    .unwrap();
    assert!(enabled_on.proxy.as_ref().unwrap().sync_env);
    assert!(serde_json::to_string(&enabled_on)
        .unwrap()
        .contains("\"sync_env\":true"));

    // 授权指纹：sync_env 由 false 改为 true 必须变化；false 场景保持旧指纹输入
    let fp_legacy =
        crate::environment_scenes::target_fingerprint(&[serde_json::to_string(&scene).unwrap()])
            .unwrap();
    let saved = Scenes {
        scenes: vec![scene.clone()],
        approvals: [(scene.id.clone(), fp_legacy.clone())].into(),
    };
    assert!(crate::environment_scenes::is_approved(
        &scene, &fp_legacy, &saved
    ));

    let mut toggled = scene.clone();
    toggled.proxy.as_mut().unwrap().sync_env = true;
    let fp_toggled =
        crate::environment_scenes::target_fingerprint(&[serde_json::to_string(&toggled).unwrap()])
            .unwrap();
    assert_ne!(
        fp_legacy, fp_toggled,
        "sync_env 变化必须改变 target_fingerprint"
    );
    assert!(!crate::environment_scenes::is_approved(
        &toggled, &fp_legacy, &saved
    ));
}

// ---------------------------------------------------------------------------
// AC-02: sync_env = false 或 proxy = None 时不派生任何代理环境变量
// ---------------------------------------------------------------------------
#[test]
fn ac_02_sync_env_false_and_proxy_none_derive_no_proxy_env() {
    let fixture = Fixture::default()
        .server("p", "127.0.0.1:7890")
        .bypass("b", &["<local>"]);
    let disabled = selection(true, false, "p", &["b"], true);
    let changes = derive(&disabled, &fixture);
    assert!(
        changes.is_empty(),
        "sync_env=false 不应派生任何代理环境变量: {changes:?}"
    );

    let mut changes: EnvChanges = vec![(
        "NPM_CONFIG_REGISTRY".into(),
        Some("https://registry.example/".into()),
    )];
    let before = changes.clone();
    merge_proxy_env_changes(&mut changes, &[]).unwrap();
    assert_eq!(
        changes, before,
        "proxy=None 时无派生项，不应改变既有变更列表"
    );
}

// ---------------------------------------------------------------------------
// AC-03: 启用 + sync_env 时 server 规范化与三项写入
// ---------------------------------------------------------------------------
#[test]
fn ac_03_enabled_server_is_trimmed_and_defaults_to_http_while_keeping_existing_scheme() {
    let fixture = Fixture::default().server("p", "127.0.0.1:7890");
    let enabled = selection(true, true, "p", &[], false);
    let changes = derive(&enabled, &fixture);
    for name in ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"] {
        assert_eq!(
            value_of(&changes, name),
            Some(Some("http://127.0.0.1:7890")),
            "{name}"
        );
    }
    assert_eq!(
        value_of(&changes, "NO_PROXY"),
        Some(None),
        "无排除项时须产生删除项 (\"NO_PROXY\", None)"
    );

    let fixture = Fixture::default().server("p", "  socks5://10.0.0.2:1080  ");
    let changes = derive(&enabled, &fixture);
    for name in ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"] {
        assert_eq!(
            value_of(&changes, name),
            Some(Some("socks5://10.0.0.2:1080")),
            "{name}"
        );
    }

    let fixture = Fixture::default().server("p", "HtTpS://Proxy.Example:8443");
    let changes = derive(&enabled, &fixture);
    for name in ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"] {
        assert_eq!(
            value_of(&changes, name),
            Some(Some("HtTpS://Proxy.Example:8443")),
            "{name}"
        );
    }
}

// ---------------------------------------------------------------------------
// AC-04: NO_PROXY 生成规则（顺序来自 bypass_profile_ids，bypass_local 追加 <local>）
// ---------------------------------------------------------------------------
#[test]
fn ac_04_no_proxy_collects_splits_expands_dedups_and_joins_by_comma() {
    let fixture = Fixture::default()
        .server("p", "127.0.0.1:7890")
        .bypass("a", &["*.company.com", "10.*", "<local>", "127.*"])
        .bypass("b", &["127.*", "localhost", " "]);
    let enabled = selection(true, true, "p", &["a", "b"], false);
    let changes = derive(&enabled, &fixture);
    assert_eq!(
        value_of(&changes, "NO_PROXY"),
        Some(Some("*.company.com,10.*,localhost,127.0.0.1,::1,127.*")),
        "应展开 <local>、按顺序去重并省略空串"
    );

    let fixture = Fixture::default()
        .server("p", "127.0.0.1:7890")
        .bypass("s", &[" 10.* ; ;*.corp.com ", "*.corp.com"]);
    let changes = derive(&selection(true, true, "p", &["s"], false), &fixture);
    assert_eq!(
        value_of(&changes, "NO_PROXY"),
        Some(Some("10.*,*.corp.com"))
    );

    let fixture = Fixture::default()
        .server("p", "127.0.0.1:7890")
        .bypass("s", &["<LOCAL>"]);
    let changes = derive(&selection(true, true, "p", &["s"], false), &fixture);
    assert_eq!(
        value_of(&changes, "NO_PROXY"),
        Some(Some("localhost,127.0.0.1,::1")),
        "条目含 <local>（忽略大小写）应展开"
    );

    let fixture = Fixture::default()
        .server("p", "127.0.0.1:7890")
        .bypass("s", &["<local>"]);
    let changes = derive(&selection(true, true, "p", &["s"], true), &fixture);
    assert_eq!(
        value_of(&changes, "NO_PROXY"),
        Some(Some("localhost,127.0.0.1,::1")),
        "bypass_local=true 与 <local> 同时存在时应去重"
    );

    let fixture = Fixture::default().server("p", "127.0.0.1:7890");
    let changes = derive(&selection(true, true, "p", &[], true), &fixture);
    assert_eq!(
        value_of(&changes, "NO_PROXY"),
        Some(Some("localhost,127.0.0.1,::1")),
        "bypass_local=true 应追加展开项"
    );

    let fixture = Fixture::default().server("p", "127.0.0.1:7890");
    let changes = derive(&selection(true, true, "p", &[], false), &fixture);
    assert_eq!(
        value_of(&changes, "NO_PROXY"),
        Some(None),
        "结果为空时须产生删除项 (\"NO_PROXY\", None)"
    );
    assert!(
        changes
            .iter()
            .any(|(name, _)| name.eq_ignore_ascii_case("NO_PROXY")),
        "NO_PROXY 为空时仍应产生删除项: {changes:?}"
    );
}

// ---------------------------------------------------------------------------
// AC-05: 关闭 + sync_env 时 4 项均为 None
// ---------------------------------------------------------------------------
#[test]
fn ac_05_disabled_with_sync_env_clears_all_four_proxy_env_vars() {
    let fixture = Fixture::default();
    let changes = derive(&selection(false, true, "", &[], false), &fixture);
    assert_eq!(changes.len(), 4, "关闭并同步时应产生 4 项清空: {changes:?}");
    for name in PROXY_KEYS {
        assert_eq!(value_of(&changes, name), Some(None), "{name} 应清空");
    }
}

// ---------------------------------------------------------------------------
// AC-06: 仅写 4 个大写键名
// ---------------------------------------------------------------------------
#[test]
fn ac_06_only_uppercase_proxy_env_names_are_derived() {
    let fixture = Fixture::default()
        .server("p", "127.0.0.1:7890")
        .bypass("b", &["<local>"]);
    let changes = derive(&selection(true, true, "p", &["b"], false), &fixture);
    let names: Vec<&str> = changes.iter().map(|(name, _)| name.as_str()).collect();
    assert_eq!(
        names,
        ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY"]
    );
    for lowercase in ["http_proxy", "https_proxy", "all_proxy", "no_proxy"] {
        assert!(
            !changes.iter().any(|(name, _)| name == lowercase),
            "不应写入 {lowercase}: {changes:?}"
        );
    }
}

// ---------------------------------------------------------------------------
// AC-07: 与同场景 environment / mirrors 冲突检测
// ---------------------------------------------------------------------------
#[test]
fn ac_07_same_value_dedups_and_any_difference_blocks_with_variable_name() {
    let fixture = Fixture::default().server("p", "127.0.0.1:7890");
    let proxy_changes = derive(&selection(true, true, "p", &[], false), &fixture);

    // 同值：去重为一条变更，不报错（忽略大小写同名）
    let mut changes: EnvChanges = vec![("http_proxy".into(), Some("http://127.0.0.1:7890".into()))];
    merge_proxy_env_changes(&mut changes, &proxy_changes).unwrap();
    let count = changes
        .iter()
        .filter(|(name, _)| name.eq_ignore_ascii_case("HTTP_PROXY"))
        .count();
    assert_eq!(count, 1, "同值应去重为一条: {changes:?}");
    assert_eq!(
        value_of(&changes, "HTTP_PROXY"),
        Some(Some("http://127.0.0.1:7890"))
    );

    // Some(v) vs Some(不同) 冲突：报错并点明变量名
    let mut changes: EnvChanges = vec![("HTTP_PROXY".into(), Some("http://10.9.9.9:8888".into()))];
    let before = changes.clone();
    let error = merge_proxy_env_changes(&mut changes, &proxy_changes).unwrap_err();
    assert!(
        error.contains("HTTP_PROXY"),
        "错误信息须点明冲突变量名: {error}"
    );
    assert_eq!(changes, before, "冲突时不得写入派生值: {changes:?}");
    let mut changes: EnvChanges = vec![("http_proxy".into(), Some("http://10.9.9.9:8888".into()))];
    let error = merge_proxy_env_changes(&mut changes, &proxy_changes).unwrap_err();
    assert!(
        error.contains("HTTP_PROXY") || error.contains("http_proxy"),
        "错误信息须点明冲突变量名: {error}"
    );

    // Some(v) vs None 冲突：报错并点明变量名
    let fixture_local = Fixture::default()
        .server("p", "127.0.0.1:7890")
        .bypass("b", &["<local>"]);
    let no_proxy_some = derive(&selection(true, true, "p", &["b"], false), &fixture_local);
    let mut changes: EnvChanges = vec![("NO_PROXY".into(), None)];
    let error = merge_proxy_env_changes(&mut changes, &no_proxy_some).unwrap_err();
    assert!(
        error.contains("NO_PROXY"),
        "错误信息须点明冲突变量名: {error}"
    );
    assert_eq!(changes, vec![("NO_PROXY".into(), None)]);

    let clear_no_proxy: EnvChanges = vec![("NO_PROXY".into(), None)];
    let mut changes: EnvChanges = vec![("NO_PROXY".into(), Some("*.corp.com".into()))];
    let error = merge_proxy_env_changes(&mut changes, &clear_no_proxy).unwrap_err();
    assert!(
        error.contains("NO_PROXY"),
        "错误信息须点明冲突变量名: {error}"
    );

    // 同为 None：去重通过
    let mut changes: EnvChanges = vec![("NO_PROXY".into(), None)];
    merge_proxy_env_changes(&mut changes, &clear_no_proxy).unwrap();
    assert_eq!(changes.len(), 1);
    assert_eq!(value_of(&changes, "NO_PROXY"), Some(None));
}

// ---------------------------------------------------------------------------
// AC-08: 预览脱敏（@ 值经 redact_proxy 隐藏；派生值保留原值供写入/指纹）
// ---------------------------------------------------------------------------
#[test]
fn ac_08_preview_redaction_helper_hides_credentials() {
    assert_eq!(
        redact_proxy_env_value("http://user:secret@10.0.0.2:8080"),
        "[含身份信息的值已隐藏]"
    );
    assert_eq!(
        redact_proxy_env_value("http://127.0.0.1:7890"),
        "http://127.0.0.1:7890"
    );

    let fixture = Fixture::default().server("p", "http://user:secret@10.0.0.2:8080");
    let changes = derive(&selection(true, true, "p", &[], false), &fixture);
    assert_eq!(
        value_of(&changes, "HTTP_PROXY"),
        Some(Some("http://user:secret@10.0.0.2:8080")),
        "派生变更必须保留原值，供实际写入与指纹计算"
    );
}

// ---------------------------------------------------------------------------
// AC-09: 反向回滚顺序与授权指纹变化（纯步骤模型，不触碰系统）
// ---------------------------------------------------------------------------
struct RecordingExecutor {
    events: Vec<String>,
    fail_at: Option<usize>,
}

impl SceneExecutor for RecordingExecutor {
    fn apply(&mut self, index: usize) -> Result<String, String> {
        self.events.push(format!("apply-{index}"));
        if self.fail_at == Some(index) {
            Err("injected failure".into())
        } else {
            Ok("applied".into())
        }
    }
    fn restore(&mut self, index: usize) -> Option<Result<(), String>> {
        self.events.push(format!("restore-{index}"));
        Some(Ok(()))
    }
}

#[test]
fn ac_09_failed_proxy_or_network_restores_env_step_first_in_reverse_order() {
    for (fail_at, expected) in [
        (1usize, vec!["apply-0", "apply-1", "restore-1", "restore-0"]),
        (
            2usize,
            vec![
                "apply-0",
                "apply-1",
                "apply-2",
                "restore-2",
                "restore-1",
                "restore-0",
            ],
        ),
    ] {
        let mut executor = RecordingExecutor {
            events: vec![],
            fail_at: Some(fail_at),
        };
        let result = execute(
            &mut executor,
            &[
                "用户环境变量".into(),
                "Windows 用户系统代理".into(),
                "网卡 Ethernet（最后执行）".into(),
            ],
        );
        assert!(!result.success);
        assert_eq!(executor.events, expected, "fail_at={fail_at}");
        assert_eq!(result.steps[0].status, "restored");
    }
}

#[test]
fn ac_09_scene_change_and_serialization_distinguish_sync_env() {
    let base = Scene {
        id: "acceptance".into(),
        name: "验收场景".into(),
        environment: vec![],
        mirrors: vec![],
        proxy: Some(selection(true, false, "p", &[], false)),
        setup_script: None,
        network: None,
        models: None,
        triggers: vec![],
    };
    let mut on = base.clone();
    on.proxy.as_mut().unwrap().sync_env = true;
    assert_ne!(base, on, "sync_env 必须在 PartialEq 上区分");

    let fixture = Fixture::default().server("p", "127.0.0.1:7890");
    let fp_off = crate::environment_scenes::target_fingerprint(&[
        serde_json::to_string(&base).unwrap(),
        serde_json::to_string(&derive(&selection(true, false, "p", &[], false), &fixture)).unwrap(),
    ])
    .unwrap();
    let fp_on = crate::environment_scenes::target_fingerprint(&[
        serde_json::to_string(&on).unwrap(),
        serde_json::to_string(&derive(&selection(true, true, "p", &[], false), &fixture)).unwrap(),
    ])
    .unwrap();
    assert_ne!(fp_off, fp_on, "sync_env 变化时 target_fingerprint 必然变化");
    let saved = Scenes {
        scenes: vec![base.clone()],
        approvals: [(base.id.clone(), fp_off.clone())].into(),
    };
    assert!(crate::environment_scenes::is_approved(
        &base, &fp_off, &saved
    ));
    assert!(!crate::environment_scenes::is_approved(
        &on, &fp_off, &saved
    ));
}
