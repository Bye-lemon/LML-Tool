use crate::ports::dto::KillProcessResultDto;
use crate::toolchain::run_command;

const MIN_KILLABLE_PID: u32 = 100;

pub fn kill_process(pid: u32, force: bool) -> Result<KillProcessResultDto, String> {
    if pid < MIN_KILLABLE_PID {
        return Err(format!(
            "拒绝结束系统关键进程 (PID {pid} < {MIN_KILLABLE_PID})"
        ));
    }

    let pid_str = pid.to_string();
    let mut args = vec!["/PID", pid_str.as_str()];
    if force {
        args.push("/F");
    }
    let out = run_command("taskkill", &args)?;
    if out.success {
        Ok(KillProcessResultDto {
            success: true,
            pid,
            message: format!("已结束进程 PID {pid}"),
        })
    } else {
        let detail = if !out.stderr.trim().is_empty() {
            out.stderr.trim().to_string()
        } else {
            out.stdout.trim().to_string()
        };
        Err(if detail.is_empty() {
            format!("taskkill 失败 (PID {pid})")
        } else {
            detail
        })
    }
}
