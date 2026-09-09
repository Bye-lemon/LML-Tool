fn main() {
    let Some(_storage_session) = lml_tool_desktop_lib::storage_startup() else {
        std::process::exit(1);
    };
    let code = lml_tool_desktop_lib::cli::run_cli_from_args(std::env::args().collect());
    std::process::exit(code);
}
