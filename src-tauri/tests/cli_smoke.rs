//! CLI 冒烟：验证子命令入口与 JSON 输出不 panic。

use lml_tool_desktop_lib::cli::run_cli_from_args;

#[test]
fn config_path_json_exits_zero() {
    let code = run_cli_from_args(vec![
        "lml-tool".into(),
        "config".into(),
        "path".into(),
        "--json".into(),
    ]);
    assert_eq!(code, 0, "config path --json should succeed");
}

#[test]
fn ec2_list_tenants_json_exits_zero() {
    let code = run_cli_from_args(vec![
        "lml-tool".into(),
        "ec2".into(),
        "list-tenants".into(),
        "--json".into(),
    ]);
    assert_eq!(code, 0, "ec2 list-tenants --json should succeed");
}

#[test]
fn env_profiles_json_exits_zero() {
    let code = run_cli_from_args(vec![
        "lml-tool".into(),
        "env".into(),
        "profiles".into(),
        "--json".into(),
    ]);
    assert_eq!(code, 0, "env profiles --json should succeed");
}

#[test]
fn help_exits_zero() {
    let code = run_cli_from_args(vec!["lml-tool".into(), "--help".into()]);
    assert_eq!(code, 0);
}
