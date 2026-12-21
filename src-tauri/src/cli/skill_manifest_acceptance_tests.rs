use clap::{Arg, ArgAction, Command, CommandFactory};

use super::args::Cli;

const EXPECTED_LEAF_PATHS: [&str; 34] = [
    "ec2 list-tenants",
    "ec2 list-instances",
    "ec2 start",
    "ec2 stop",
    "ec2 reboot",
    "network interfaces",
    "network profiles",
    "network apply",
    "proxy profiles",
    "proxy apply",
    "proxy disable",
    "proxy state",
    "env profiles",
    "env state",
    "env apply",
    "config path",
    "config init",
    "config export",
    "config preview",
    "config import",
    "toolchain node detect",
    "toolchain node install",
    "toolchain node nvm list",
    "toolchain node nvm use",
    "toolchain python detect",
    "toolchain python install",
    "toolchain python use",
    "toolchain bun detect",
    "toolchain git detect",
    "sources scan",
    "sources preview",
    "sources apply",
    "sources backups",
    "sources restore",
];

const EXPECTED_LINES: [&str; 34] = [
    "- `lml-tool ec2 list-tenants [--json]`",
    "- `lml-tool ec2 list-instances --tenant <value> [--json]`",
    "- `lml-tool ec2 start --tenant <value> --instance <value> [--json]`",
    "- `lml-tool ec2 stop --tenant <value> --instance <value> [--force] [--json]`",
    "- `lml-tool ec2 reboot --tenant <value> --instance <value> [--json]`",
    "- `lml-tool network interfaces [--json]`",
    "- `lml-tool network profiles [--json]`",
    "- `lml-tool network apply --profile <value> [--interface <value>] [--json]`",
    "- `lml-tool proxy profiles [--json]`",
    "- `lml-tool proxy apply --server-profile <value> [--bypass-profiles <value>]... [--bypass-local] [--json]`",
    "- `lml-tool proxy disable [--json]`",
    "- `lml-tool proxy state [--json]`",
    "- `lml-tool env profiles [--json]`",
    "- `lml-tool env state [--manager <value>] [--json]`",
    "- `lml-tool env apply --manager <value> --profile <value> [--json]`",
    "- `lml-tool config path [--json]`",
    "- `lml-tool config init [--json]`",
    "- `lml-tool config export --path <value> [--sections <value>]... [--json]`",
    "- `lml-tool config preview --path <value> [--json]`",
    "- `lml-tool config import --path <value> [--mode <value>] [--sections <value>]... [--json]`",
    "- `lml-tool toolchain node detect [--project-dir <value>] [--json]`",
    "- `lml-tool toolchain node install --tool <value> [--yes] [--json]`",
    "- `lml-tool toolchain node nvm list [--json]`",
    "- `lml-tool toolchain node nvm use --version <value> [--yes] [--json]`",
    "- `lml-tool toolchain python detect [--project-dir <value>] [--json]`",
    "- `lml-tool toolchain python install --tool <value> [--yes] [--json]`",
    "- `lml-tool toolchain python use --path <value> [--yes] [--json]`",
    "- `lml-tool toolchain bun detect [--project-dir <value>] [--json]`",
    "- `lml-tool toolchain git detect [--json]`",
    "- `lml-tool sources scan [--project-dir <value>] [--json]`",
    "- `lml-tool sources preview --source <value> [--layers <value>]... --value <value> [--json]`",
    "- `lml-tool sources apply --token <value> [--json]`",
    "- `lml-tool sources backups [--json]`",
    "- `lml-tool sources restore --id <value> [--json]`",
];

const FORMAT_RULE_EXAMPLES: [(&str, &str); 5] = [
    (
        "必填带值：--flag <value>",
        "- `lml-tool ec2 start --tenant <value> --instance <value> [--json]`",
    ),
    (
        "可选带值：[--flag <value>]",
        "- `lml-tool network apply --profile <value> [--interface <value>] [--json]`",
    ),
    (
        "可选 flag：[--flag]",
        "- `lml-tool ec2 stop --tenant <value> --instance <value> [--force] [--json]`",
    ),
    (
        "多值/可重复：[--flag <value>]...",
        "- `lml-tool config export --path <value> [--sections <value>]... [--json]`",
    ),
    (
        "全局参数：固定附加 [--json]",
        "- `lml-tool ec2 list-tenants [--json]`",
    ),
];

fn leaf_paths(command: &Command) -> Vec<String> {
    fn visit(command: &Command, path: &mut Vec<String>, out: &mut Vec<String>) {
        let subcommands: Vec<&Command> = command.get_subcommands().collect();
        if subcommands.is_empty() {
            if !path.is_empty() {
                out.push(path.join(" "));
            }
            return;
        }
        for subcommand in subcommands {
            path.push(subcommand.get_name().to_string());
            visit(subcommand, path, out);
            path.pop();
        }
    }

    let mut path = Vec::new();
    let mut out = Vec::new();
    visit(command, &mut path, &mut out);
    out
}

fn rendered_command_path(line: &str) -> String {
    let body = line
        .strip_prefix("- `lml-tool ")
        .unwrap_or_else(|| panic!("命令清单行格式应为 - `lml-tool ...`: {line}"));
    let body = body
        .strip_suffix('`')
        .unwrap_or_else(|| panic!("命令清单行应以反引号结尾: {line}"));
    let mut words = Vec::new();
    for token in body.split_whitespace() {
        if token.starts_with('-') || token.starts_with('[') {
            break;
        }
        assert!(
            token
                .chars()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-'),
            "命令路径片段异常: {token} ({line})"
        );
        words.push(token);
    }
    assert!(!words.is_empty(), "命令清单行缺少命令路径: {line}");
    words.join(" ")
}

#[test]
fn ac5b_independent_walk_enumerates_all_34_leaf_paths_in_declaration_order() {
    let walked = leaf_paths(&Cli::command());
    assert_eq!(
        walked.len(),
        34,
        "AC-3/AC-5b: 当前 clap 定义应有 34 个叶子命令，独立遍历实际得到 {}",
        walked.len()
    );
    assert_eq!(
        walked,
        EXPECTED_LEAF_PATHS.to_vec(),
        "AC-3/AC-5b: 独立遍历 clap 命令树得到的叶子路径必须与显式期望表逐项一致"
    );

    let mut unique = walked.clone();
    unique.sort();
    unique.dedup();
    assert_eq!(
        unique.len(),
        EXPECTED_LEAF_PATHS.len(),
        "AC-3/AC-5b: 叶子路径不得重复"
    );
}

#[test]
fn ac3_ac5b_rendered_lines_cover_each_leaf_once_in_declaration_order() {
    let rendered = super::render_skill_commands_markdown();
    let lines: Vec<&str> = rendered.lines().collect();
    assert_eq!(
        lines.len(),
        EXPECTED_LEAF_PATHS.len(),
        "AC-3/AC-5b: 生成清单行数必须等于叶子命令数，不能遗漏或多余"
    );
    let paths: Vec<String> = lines
        .iter()
        .map(|line| rendered_command_path(line))
        .collect();
    assert_eq!(
        paths,
        EXPECTED_LEAF_PATHS.to_vec(),
        "AC-3/AC-5b: 生成清单必须按声明顺序恰好覆盖全部叶子命令，且无多余命令行"
    );
    for line in &lines {
        assert!(
            line.starts_with("- `lml-tool ") && line.ends_with('`'),
            "AC-3/AC-5b: 生成清单每行必须是 - `lml-tool ...` 形式: {line}"
        );
    }
}

#[test]
fn ac3_ac5b_explicit_expected_table_matches_rendered_lines() {
    let rendered = super::render_skill_commands_markdown();
    let actual_lines: Vec<&str> = rendered.lines().collect();
    assert_eq!(
        actual_lines,
        EXPECTED_LINES.to_vec(),
        "AC-3/AC-5b: 生成清单必须逐行等于独立显式期望表（不复制生产渲染算法）"
    );
    assert!(!rendered.ends_with('\n'), "AC-3: 生成清单不应带尾随换行");
    assert!(
        !rendered.contains("## 使用规则") && !rendered.contains("## 常见流程"),
        "AC-2: 渲染函数只返回命令清单，不读取模板其他文字"
    );
}

#[test]
fn ac5b_format_rule_examples_cover_five_argument_categories() {
    assert_eq!(
        FORMAT_RULE_EXAMPLES.len(),
        5,
        "AC-5b: 显式期望表应覆盖五类参数格式规则"
    );
    let rendered = super::render_skill_commands_markdown();
    let actual_lines: Vec<&str> = rendered.lines().collect();
    for (rule, expected_line) in FORMAT_RULE_EXAMPLES {
        assert!(
            EXPECTED_LINES.contains(&expected_line),
            "AC-5b: 格式规则示例 {rule} 必须来自显式期望表: {expected_line}"
        );
        let count = actual_lines
            .iter()
            .filter(|line| **line == expected_line)
            .count();
        assert_eq!(
            count, 1,
            "AC-5b: 格式规则 {rule} 的期望行必须恰好出现一次: {expected_line}"
        );
    }
}

#[test]
fn ac3_proxy_apply_shows_current_parameters_without_stale_profile_flag() {
    let rendered = super::render_skill_commands_markdown();
    let lines: Vec<&str> = rendered
        .lines()
        .filter(|line| line.starts_with("- `lml-tool proxy apply "))
        .collect();
    assert_eq!(lines.len(), 1, "proxy apply 叶子命令必须恰好出现一次");
    let line = lines[0];
    assert_eq!(
        line,
        "- `lml-tool proxy apply --server-profile <value> [--bypass-profiles <value>]... [--bypass-local] [--json]`",
        "AC-3: proxy apply 必须按当前 clap 定义渲染 --server-profile/--bypass-profiles/--bypass-local"
    );
    let tokens: Vec<&str> = line
        .trim_start_matches("- `")
        .trim_end_matches('`')
        .split_whitespace()
        .collect();
    assert!(
        !tokens
            .iter()
            .any(|token| *token == "--profile" || token.starts_with("--profile=")),
        "AC-3: 旧的 proxy apply --profile 不得再出现"
    );
}

#[test]
fn ac3_drifted_commands_and_parameters_are_present() {
    let rendered = super::render_skill_commands_markdown();
    let expected_lines = [
        "- `lml-tool config export --path <value> [--sections <value>]... [--json]`",
        "- `lml-tool config preview --path <value> [--json]`",
        "- `lml-tool config import --path <value> [--mode <value>] [--sections <value>]... [--json]`",
        "- `lml-tool toolchain python use --path <value> [--yes] [--json]`",
        "- `lml-tool network apply --profile <value> [--interface <value>] [--json]`",
    ];
    let actual_lines: Vec<&str> = rendered.lines().collect();
    for expected_line in expected_lines {
        let count = actual_lines
            .iter()
            .filter(|line| **line == expected_line)
            .count();
        assert_eq!(
            count, 1,
            "AC-3: 当前 clap 定义的命令/参数必须出现在生成清单中: {expected_line}"
        );
    }
    for stale in [
        "<tenant_id>",
        "npm|pip",
        "--project-dir .",
        "file,env",
        "--profile <profile_id>",
        "--tool pnpm|corepack",
        "--tool uv",
    ] {
        assert!(
            !rendered.contains(stale),
            "AC-3/方案5: 旧的手写取值提示不得保留: {stale}"
        );
    }
}

#[test]
fn ac2_ac5c_in_memory_clap_tree_is_rendered_from_metadata_only() {
    let tiny = Command::new("lml-tool")
        .arg(
            Arg::new("quiet")
                .long("quiet")
                .global(true)
                .action(ArgAction::SetTrue),
        )
        .subcommand(
            Command::new("widgets")
                .subcommand(
                    Command::new("list")
                        .arg(
                            Arg::new("limit")
                                .long("limit")
                                .required(true)
                                .action(ArgAction::Set),
                        )
                        .arg(Arg::new("mode").long("mode").action(ArgAction::Set))
                        .arg(
                            Arg::new("dry_run")
                                .long("dry-run")
                                .action(ArgAction::SetTrue),
                        )
                        .arg(Arg::new("tag").long("tag").action(ArgAction::Append)),
                )
                .subcommand(
                    Command::new("ping")
                        .arg(Arg::new("all").long("all").action(ArgAction::SetTrue)),
                ),
        )
        .subcommand(Command::new("gadgets").subcommand(
            Command::new("run").arg(Arg::new("force").long("force").action(ArgAction::SetTrue)),
        ));

    let rendered = super::render_commands_markdown(&tiny);
    let actual_lines: Vec<&str> = rendered.lines().collect();
    assert_eq!(
        actual_lines,
        vec![
            "- `lml-tool widgets list --limit <value> [--mode <value>] [--dry-run] [--tag <value>]... [--quiet]`",
            "- `lml-tool widgets ping [--all] [--quiet]`",
            "- `lml-tool gadgets run [--force] [--quiet]`",
        ],
        "AC-5c: 小型 clap 树的渲染结果必须只来自该树的元数据"
    );
    for forbidden in [
        "ec2",
        "proxy",
        "--server-profile",
        "config export",
        "--json",
    ] {
        assert!(
            !rendered.contains(forbidden),
            "AC-2/AC-5c: 不得硬编码真实 CLI 的命令或参数: {forbidden}"
        );
    }
}
