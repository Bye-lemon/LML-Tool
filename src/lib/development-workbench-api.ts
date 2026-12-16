import { invokeCommand } from "@/lib/command-error";
import { isTauriRuntime } from "@/lib/tools-constants";
import type {
  WorkbenchScan,
  WorkbenchInstallationCheck,
  WorkbenchActionRequest,
  WorkbenchPlan,
  WorkbenchOperation,
  WorkbenchSource,
  WorkbenchDownloadTest,
  WorkbenchSourceLayersPlan,
  WorkbenchConfigBackup,
  WorkbenchCustomSource,
  WorkbenchCustomSourceRequest,
  InstallResultDto,
} from "@/lib/generated/ipc-types";

function invoke<T>(command: string, args?: Record<string, unknown>) {
  if (!isTauriRuntime()) return Promise.reject(new Error("请在 Windows 桌面应用中读取或管理本机开发环境。"));
  return invokeCommand<T>(command, args);
}
export const checkDevelopmentInstallation = (tool: string, scope: string) =>
  invoke<WorkbenchInstallationCheck>("check_development_installation", { tool, scope });
export const scanDevelopmentWorkbench = () => invoke<WorkbenchScan>("scan_development_workbench");
export const previewDevelopmentAction = (request: WorkbenchActionRequest) =>
  invoke<WorkbenchPlan>("preview_development_action", { request });
export const startDevelopmentAction = (token: string) =>
  invoke<WorkbenchOperation>("start_development_action", { token });
export const listDevelopmentOperations = () => invoke<WorkbenchOperation[]>("list_development_operations");
export const cancelDevelopmentOperation = (id: string) => invoke<void>("cancel_development_operation", { id });
export const listDevelopmentVersions = (tool: string, provider: string) =>
  invoke<string>("list_development_versions", { tool, provider });
export const scanDevelopmentSources = (projectDir?: string | null) =>
  invoke<WorkbenchSource[]>("scan_development_sources", { projectDir: projectDir || null });
export const getInstallConfirmToken = (tool: string) => invoke<string>("get_install_confirm_token", { tool });
export const installNodeTool = (tool: string, confirmToken: string) =>
  invoke<InstallResultDto>("install_node_tool_cmd", { tool, confirmToken });
export const testDevelopmentDownload = (url: string) =>
  invoke<WorkbenchDownloadTest>("test_development_download", { url });
export const previewDevelopmentSourceLayers = (source: string, layers: string[], value: string) =>
  invoke<WorkbenchSourceLayersPlan>("preview_development_source_layers", { source, layers, value });
export const applyDevelopmentSourceLayers = (token: string) =>
  invoke<string>("apply_development_source_layers", { token });
export const applyDevelopmentSource = (token: string) => invoke<string>("apply_development_source", { token });
export const listDevelopmentBackups = () => invoke<WorkbenchConfigBackup[]>("list_development_backups");
export const previewDevelopmentRestore = (id: string) =>
  invoke<WorkbenchSourceLayersPlan>("preview_development_restore", { id });
export const listDevelopmentCustomSources = () => invoke<WorkbenchCustomSource[]>("list_development_custom_sources");
export const saveDevelopmentCustomSource = (request: WorkbenchCustomSourceRequest) =>
  invoke<WorkbenchCustomSource>("save_development_custom_source", { request });
export const deleteDevelopmentCustomSource = (id: string, expectedRevision: number) =>
  invoke<void>("delete_development_custom_source", { id, expectedRevision });
