#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    let Some(_storage_session) = lml_tool_desktop_lib::storage_startup() else {
        std::process::exit(1);
    };
    let args: Vec<String> = std::env::args().collect();
    // URI handlers can receive split command-line arguments. Decide their mode
    // before any helper command can perform a side effect.
    match lml_tool_desktop_lib::parse_protocol_launch(&args) {
        Ok(Some(_)) => {
            lml_tool_desktop_lib::apply_runtime_args(&args);
            lml_tool_desktop_lib::run();
            return;
        }
        Err(_) => return,
        Ok(None) => {}
    }
    let exe_stem = std::env::current_exe()
        .ok()
        .and_then(|p| p.file_stem().map(|s| s.to_string_lossy().to_string()))
        .unwrap_or_default()
        .to_ascii_lowercase();
    let first_arg = args.get(1).map(|s| s.as_str()).unwrap_or("");
    let is_cli_cmd = matches!(first_arg, "ec2" | "network" | "proxy" | "env" | "config");
    if exe_stem == "lml-tool" || is_cli_cmd {
        let code = lml_tool_desktop_lib::cli::run_cli_from_args(args);
        std::process::exit(code);
    }

    let mut profile_id = None;
    let mut result_file = None;
    let mut interface_override = None;
    let mut expected_preview = None;
    for arg in &args[1..] {
        if let Some(s) = arg.strip_prefix("--apply-network-profile=") {
            profile_id = Some(s.to_string());
        } else if let Some(s) = arg.strip_prefix("--result-file=") {
            result_file = Some(std::path::PathBuf::from(s));
        } else if let Some(s) = arg.strip_prefix("--interface=") {
            interface_override = Some(s.to_string());
        } else if let Some(s) = arg.strip_prefix("--expected-preview=") {
            expected_preview = Some(s.to_string());
        }
    }
    if let (Some(pid), Some(path)) = (profile_id, result_file) {
        lml_tool_desktop_lib::run_apply_network_and_exit(
            pid,
            path,
            interface_override,
            expected_preview,
        );
        return;
    }
    lml_tool_desktop_lib::apply_runtime_args(&args);
    lml_tool_desktop_lib::run();
}
