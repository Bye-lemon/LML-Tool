#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let mut profile_id = None;
    let mut result_file = None;
    let mut interface_override = None;
    for arg in &args[1..] {
        if let Some(s) = arg.strip_prefix("--apply-network-profile=") {
            profile_id = Some(s.to_string());
        } else if let Some(s) = arg.strip_prefix("--result-file=") {
            result_file = Some(std::path::PathBuf::from(s));
        } else if let Some(s) = arg.strip_prefix("--interface=") {
            interface_override = Some(s.to_string());
        }
    }
    if let (Some(pid), Some(path)) = (profile_id, result_file) {
        lml_tool_desktop_lib::run_apply_network_and_exit(pid, path, interface_override);
        return;
    }
    lml_tool_desktop_lib::run()
}
