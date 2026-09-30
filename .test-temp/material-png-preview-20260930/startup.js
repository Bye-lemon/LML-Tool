// Apply the saved theme before React and its styles load.
(() => {
  let theme = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  try {
    const saved = localStorage.getItem("lml-tool-theme");
    if (saved === "light" || saved === "dark") theme = saved;
    if (saved === "system") theme = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  } catch {
    /* Storage may be unavailable; use the app default. */
  }
  document.documentElement.classList.toggle("dark", theme === "dark");
  document.documentElement.style.colorScheme = theme;
  performance.mark("lml-startup-document");
  const messages = new Set();
  const write = (message) => {
    const logs = document.getElementById("startup-logs");
    if (!logs || messages.has(message)) return;
    messages.add(message);
    const line = document.createElement("p");
    line.className = "startup__line";
    line.textContent = message;
    logs.append(line);
    while (logs.children.length > 3) logs.firstElementChild.remove();
  };
  const stage = (event) => write(event.detail);
  document.addEventListener("lml-startup-stage", stage);
  const timer = setTimeout(() => {
    write("加载耗时较长，可重新加载重试");
    const recovery = document.getElementById("startup-recovery");
    if (recovery) recovery.hidden = false;
  }, 15000);
  const finish = (event) => {
    clearTimeout(timer);
    document.removeEventListener("lml-startup-stage", stage);
    document.removeEventListener("lml-startup-shell-ready", finish);
    document.removeEventListener("lml-startup-ready", finish);
    document.removeEventListener("lml-startup-error", finish);
    performance.mark("lml-startup-ready");
    performance.measure("lml-startup", "lml-startup-document", "lml-startup-ready");
    write(
      event.type === "lml-startup-error"
        ? "界面加载失败，请查看错误并重试"
        : event.type === "lml-startup-shell-ready"
          ? "应用界面已显示，页面继续加载"
          : "工具界面已就绪",
    );
    const startup = document.getElementById("startup");
    const app = document.getElementById("app");
    app?.removeAttribute("inert");
    startup?.classList.add("startup--leaving");
    // An exit transition is the only delay; never wait for the signature animation.
    setTimeout(() => startup?.remove(), matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 180);
  };
  document.addEventListener("lml-startup-shell-ready", finish);
  document.addEventListener("lml-startup-ready", finish);
  document.addEventListener("lml-startup-error", finish);
})();
