import type { EnvironmentScene } from "@/lib/environment-scenes";

export const WORKBENCH_MODES = [
  { id: "workbench-work", name: "工作模式", kind: "work" },
  { id: "workbench-home", name: "居家模式", kind: "home" },
] as const;

export function modeSummary(scene: EnvironmentScene) {
  return [
    { label: "环境变量", value: scene.environment.length ? `${scene.environment.length} 个项目` : "不修改" },
    { label: "镜像源", value: scene.mirrors?.length ? `${scene.mirrors.length} 类软件源` : "不修改" },
    { label: "手动代理", value: scene.proxy ? (scene.proxy.enabled ? "启用" : "关闭") : "不修改" },
    { label: "PAC 脚本", value: scene.setup_script ? (scene.setup_script.enabled ? "启用" : "关闭") : "不修改" },
    { label: "IP / DNS", value: scene.network?.interface || "不修改" },
  ];
}

export function proxyDisplay(server: string) {
  return server.includes("@") ? "已配置服务器（身份信息已隐藏）" : server;
}
