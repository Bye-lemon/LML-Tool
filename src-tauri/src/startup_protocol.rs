//! Protocol activation is a separate launch mode, never a source of CLI options.

/// `args` includes argv[0]. Legacy registrations without the fixed switch remain
/// accepted during upgrades, but both forms require exactly one URI payload.
pub fn parse_protocol_launch(args: &[String]) -> Result<Option<String>, &'static str> {
    let first = args.get(1).map(String::as_str);
    let payload = match first {
        Some("--open-protocol") if args.len() == 3 => Some(args[2].as_str()),
        Some("--open-protocol") => return Err("协议启动只接受一个 URI"),
        Some(uri) if has_protocol_scheme(uri) && args.len() == 2 => Some(uri),
        Some(uri) if has_protocol_scheme(uri) => return Err("协议启动不接受额外参数"),
        _ => {
            if args
                .iter()
                .skip(1)
                .any(|arg| arg == "--open-protocol" || has_protocol_scheme(arg))
            {
                return Err("协议启动参数位置无效");
            }
            None
        }
    };
    payload
        .map(|uri| normalize_protocol_uri(uri).ok_or("无效的应用协议 URI"))
        .transpose()
}

fn has_protocol_scheme(value: &str) -> bool {
    value
        .split_once(':')
        .is_some_and(|(scheme, _)| scheme.eq_ignore_ascii_case("lml-tool"))
}

fn normalize_protocol_uri(raw: &str) -> Option<String> {
    let (scheme, destination) = raw.split_once("://")?;
    if !scheme.eq_ignore_ascii_case("lml-tool") {
        return None;
    }
    let (host, route) = destination.split_once('/')?;
    if !host.eq_ignore_ascii_case("open") {
        return None;
    }
    normalize_route(route)
}

pub fn normalize_route(raw: &str) -> Option<String> {
    let route = raw.trim_matches('/');
    if route.is_empty()
        || route.len() > 160
        || !route
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'/')
    {
        return None;
    }
    if route == "minimax/smart-input" {
        return Some("/smart-input".into());
    }
    let root = route.split('/').next()?;
    if ![
        "home",
        "smart-input",
        "assets",
        "settings",
        "nlp",
        "ec2",
        "net",
        "env",
        "toolchains",
        "ports",
        "nav",
        "mirrors",
        "pdf-viewer",
        "file-base64",
        "code-stats",
        "font-lab",
        "image-gen",
        "look-scanned",
        "analytics",
        "cv-bench",
        "color-lab",
        "segment",
        "geom",
        "detect",
        "morphology",
        "filter-lab",
        "template-match",
        "image-diff",
        "webcam-capture",
    ]
    .contains(&root)
    {
        return None;
    }
    Some(format!("/{route}"))
}

#[cfg(test)]
mod tests {
    use super::{normalize_route, parse_protocol_launch};

    fn args(values: &[&str]) -> Vec<String> {
        std::iter::once("lml-tool-desktop.exe")
            .chain(values.iter().copied())
            .map(String::from)
            .collect()
    }

    #[test]
    fn dedicated_and_legacy_protocol_modes_accept_one_internal_route() {
        for values in [
            vec!["--open-protocol", "lml-tool://open/settings/general"],
            vec!["lml-tool://open/settings/general"],
            vec!["--open-protocol", "LML-TOOL://OPEN/settings/general"],
        ] {
            assert_eq!(
                parse_protocol_launch(&args(&values)),
                Ok(Some("/settings/general".into()))
            );
        }
        assert_eq!(
            parse_protocol_launch(&args(&[
                "--open-protocol",
                "lml-tool://open/assets/materials"
            ])),
            Ok(Some("/assets/materials".into()))
        );
        let legacy = parse_protocol_launch(&args(&[
            "--open-protocol",
            "lml-tool://open/minimax/smart-input",
        ]));
        match legacy {
            Ok(Some(path)) => assert!(
                path == "/smart-input" || path == "/minimax/smart-input",
                "旧深链必须到达智能输入法页面：{path}"
            ),
            other => panic!("旧深链 minimax/smart-input 应被接受：{other:?}"),
        }
    }

    // AC-3：新深链归一化为 /smart-input；旧深链仍可到达智能输入法页面；非法路由拒绝不变。
    #[test]
    fn smart_input_deep_link_normalizes_to_new_route_and_keeps_legacy_link() {
        assert_eq!(
            parse_protocol_launch(&args(&["--open-protocol", "lml-tool://open/smart-input"])),
            Ok(Some("/smart-input".into()))
        );
        assert_eq!(
            parse_protocol_launch(&args(&["LML-TOOL://OPEN/smart-input"])),
            Ok(Some("/smart-input".into()))
        );
        match parse_protocol_launch(&args(&[
            "--open-protocol",
            "lml-tool://open/minimax/smart-input",
        ])) {
            Ok(Some(path)) => assert!(
                path == "/smart-input" || path == "/minimax/smart-input",
                "旧深链必须到达智能输入法页面：{path}"
            ),
            other => panic!("旧深链 minimax/smart-input 应被接受：{other:?}"),
        }
        for uri in [
            "lml-tool://open/unknown",
            "lml-tool://open/smart-input?file=C:/file.pdf",
            "lml-tool://open/smart-input#settings",
            "lml-tool://open/smart-input/../env",
        ] {
            assert!(
                parse_protocol_launch(&args(&["--open-protocol", uri])).is_err(),
                "{uri}"
            );
        }
    }

    // AC-3：minimax 根路径已非白名单；仅 minimax/smart-input 作为旧深链特判放行。
    #[test]
    fn rejects_bare_minimax_and_other_minimax_subroutes() {
        assert_eq!(normalize_route("minimax"), None);
        assert_eq!(normalize_route("/minimax"), None);
        assert_eq!(normalize_route("minimax/other"), None);
        for uri in ["lml-tool://open/minimax", "lml-tool://open/minimax/other"] {
            assert!(
                parse_protocol_launch(&args(&["--open-protocol", uri])).is_err(),
                "{uri}"
            );
        }
    }

    #[test]
    fn protocol_mode_rejects_injected_or_misplaced_command_line_arguments() {
        for values in [
            vec!["--open-protocol"],
            vec![
                "--open-protocol",
                "lml-tool://open/home",
                "--open-url=https://example.com",
            ],
            vec![
                "lml-tool://open/home",
                "--apply-network-profile=x",
                "--result-file=C:/output.txt",
            ],
            vec!["--open-protocol", "lml-tool://open/home", "C:/file.pdf"],
            vec![
                "--apply-network-profile=x",
                "--open-protocol",
                "lml-tool://open/home",
            ],
            vec!["--show", "lml-tool://open/home"],
        ] {
            assert!(parse_protocol_launch(&args(&values)).is_err(), "{values:?}");
        }
    }

    #[test]
    fn protocol_payload_rejects_files_queries_fragments_and_command_text() {
        for uri in [
            "https://example.com",
            "file:///C:/file.pdf",
            "lml-tool://read/pdf-viewer",
            "lml-tool://open/home?file=C:/file.pdf",
            "lml-tool://open/home#settings",
            "lml-tool://open/home%22%20--open-url=https://example.com",
            "lml-tool://open/home\" --open-url=https://example.com",
            "lml-tool://open/home\\",
            "lml-tool://open/nlp/../env",
            "lml-tool://open/unknown",
            "lml-tool:home",
        ] {
            assert!(
                parse_protocol_launch(&args(&["--open-protocol", uri])).is_err(),
                "{uri}"
            );
        }
    }

    #[test]
    fn regular_desktop_and_helper_arguments_are_not_protocol_activations() {
        for values in [
            vec![],
            vec!["--show"],
            vec!["--deep-link=nlp/diff"],
            vec!["C:/file.pdf"],
            vec!["--open-url=https://example.com"],
            vec!["--apply-network-profile=x", "--result-file=C:/output.txt"],
        ] {
            assert_eq!(parse_protocol_launch(&args(&values)), Ok(None));
        }
    }

    #[test]
    fn route_validation_rejects_external_or_argument_payloads() {
        assert_eq!(normalize_route("/pdf-viewer"), Some("/pdf-viewer".into()));
        for route in [
            "https://example.com",
            "nlp?file=C:/secrets",
            "nlp/../env",
            "unknown",
            "--apply-network-profile=x",
            "",
        ] {
            assert_eq!(normalize_route(route), None);
        }
    }
}
