import { invokeModelToolchain as invokeCommand } from "@/lib/model-toolchain-command";

export interface DependencyRequest {
  project: string;
  python: string;
  action: "install" | "requirements" | "sync";
  packages: string;
  requirements: string;
}
export interface DependencyScan {
  executable: string;
  prefix: string;
  basePrefix: string;
  isVenv: boolean;
  packages: { name: string; version: string }[];
  checkOutput: string;
  checkExitCode: number | null;
}
export interface DependencyPlan {
  token: string;
  project: string;
  python: string;
  command: string[];
  impact: string;
  dryRun: string;
}
export interface DependencyOperation {
  id: string;
  project: string;
  action: string;
  status: "running" | "succeeded" | "failed" | "cancelled" | "interrupted";
  output: string;
  exitCode: number | null;
  startedAtMs: number;
}
export const scanProjectDependencies = (request: DependencyRequest) =>
  invokeCommand<DependencyScan>("scan_project_dependencies", { request });
export const previewProjectDependencies = (request: DependencyRequest) =>
  invokeCommand<DependencyPlan>("preview_project_dependencies", { request });
export const startProjectDependencies = (token: string) =>
  invokeCommand<DependencyOperation>("start_project_dependencies", { token });
export const listProjectDependencyOperations = () =>
  invokeCommand<DependencyOperation[]>("list_project_dependency_operations");
export const cancelProjectDependencyOperation = (id: string) =>
  invokeCommand<void>("cancel_project_dependency_operation", { id });
export const dependencyStatusLabel = (status: DependencyOperation["status"]) =>
  ({ running: "运行中", succeeded: "已完成", failed: "失败", cancelled: "已取消", interrupted: "上次运行中断" })[
    status
  ];
