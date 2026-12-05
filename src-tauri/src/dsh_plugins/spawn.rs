//! Windows 进程启动：一律不出现控制台窗口。

use std::process::Command;

/// 把一个程序名或完整路径变成"可以不闪窗口地跑起来"的命令。
///
/// Windows 上的 pnpm / npx 往往是 .cmd 批处理垫片，直接 CreateProcessW 启动会经过
/// 命令解释器并闪出控制台窗口。因此：
/// - .cmd / .bat：交给 cmd.exe /C，并带上 CREATE_NO_WINDOW；
/// - 其它程序：直接启动并带 CREATE_NO_WINDOW。
pub(crate) fn hidden_command(program: &str) -> Command {
    if is_batch(program) {
        let mut command = Command::new("cmd.exe");
        command.arg("/C").arg(program);
        set_hidden(&mut command);
        return command;
    }
    let mut command = Command::new(program);
    set_hidden(&mut command);
    command
}

pub(crate) fn is_batch(program: &str) -> bool {
    let lower = program.to_ascii_lowercase();
    lower.ends_with(".cmd") || lower.ends_with(".bat")
}

fn set_hidden(command: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
}
