fn main() {
    // tauri-build 不跟踪 Windows 资源里嵌入的图标：只换 icon.ico 时 exe 会沿用旧图标。
    println!("cargo:rerun-if-changed=icons/icon.ico");
    tauri_build::build()
}
