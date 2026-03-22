fn main() {
    let code = lml_tool_desktop_lib::cli::run_cli_from_args(std::env::args().collect());
    std::process::exit(code);
}

