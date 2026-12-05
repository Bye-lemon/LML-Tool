"use strict";

// DSH Windows 沙箱禁止带管道捕获的子进程。Vite 会在第一次
// windowsSafeRealPathSync() 时执行 `net use` 探测网络驱动器；这里只在
// DSH 会话中把该探测替换为“无网络映射”，让 Vite 回退到 fs.realpathSync.native。
// 普通终端不加载补丁行为，Vite 保持原生网络盘处理。
const childProcess = require("node:child_process");

const inDsh = Boolean(process.env.DSH_SESSION_ID || process.env.DSH_SHELL);
if (process.platform === "win32" && inDsh && !childProcess.__lmlViteSandboxShim) {
  const originalExec = childProcess.exec;
  childProcess.__lmlViteSandboxShim = true;
  childProcess.exec = function exec(command, options, callback) {
    if (command === "net use") {
      const done = typeof options === "function" ? options : callback;
      if (typeof done === "function") process.nextTick(() => done(null, "", ""));
      return { on() {}, kill() {}, pid: 0 };
    }
    return originalExec.apply(this, arguments);
  };
}