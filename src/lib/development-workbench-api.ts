import { isTauriRuntime } from "@/lib/tools-constants";
import type { WorkbenchActionRequest, WorkbenchCustomSourceRequest } from "@/lib/generated/specta-bindings";
import { commands as spectaCommands } from "@/lib/generated/specta-bindings";
import { wrapSpecta } from "@/lib/command-error";
function spectaCall<T>(run: () => Promise<T>): Promise<T> {
  if (!isTauriRuntime()) return Promise.reject(new Error("请在 Windows 桌面应用中读取或管理本机开发环境。"));
  return wrapSpecta(run());
}

export const checkDevelopmentInstallation = (tool: string, scope: string) =>
  spectaCall(() => spectaCommands.checkDevelopmentInstallation(tool, scope));
export const scanDevelopmentWorkbench = () => spectaCall(() => spectaCommands.scanDevelopmentWorkbench());
export const previewDevelopmentAction = (request: WorkbenchActionRequest) =>
  spectaCall(() => spectaCommands.previewDevelopmentAction(request));
export const startDevelopmentAction = (token: string) => spectaCall(() => spectaCommands.startDevelopmentAction(token));
export const listDevelopmentOperations = () => spectaCall(() => spectaCommands.listDevelopmentOperations());
export const cancelDevelopmentOperation = (id: string) =>
  spectaCall(() => spectaCommands.cancelDevelopmentOperation(id));
export const listDevelopmentVersions = (tool: string, provider: string) =>
  spectaCall(() => spectaCommands.listDevelopmentVersions(tool, provider));
export const scanDevelopmentSources = (projectDir?: string | null) =>
  spectaCall(() => spectaCommands.scanDevelopmentSources(projectDir || null));
export const getInstallConfirmToken = (tool: string) => spectaCall(() => spectaCommands.getInstallConfirmToken(tool));
export const installNodeTool = (tool: string, confirmToken: string) =>
  spectaCall(() => spectaCommands.installNodeToolCmd(tool, confirmToken));
export const testDevelopmentDownload = (url: string) => spectaCall(() => spectaCommands.testDevelopmentDownload(url));
export const previewDevelopmentSourceLayers = (source: string, layers: string[], value: string) =>
  spectaCall(() => spectaCommands.previewDevelopmentSourceLayers(source, layers, value));
export const applyDevelopmentSourceLayers = (token: string) =>
  spectaCall(() => spectaCommands.applyDevelopmentSourceLayers(token));
export const applyDevelopmentSource = (token: string) => spectaCall(() => spectaCommands.applyDevelopmentSource(token));
export const listDevelopmentBackups = () => spectaCall(() => spectaCommands.listDevelopmentBackups());
export const previewDevelopmentRestore = (id: string) => spectaCall(() => spectaCommands.previewDevelopmentRestore(id));
export const listDevelopmentCustomSources = () => spectaCall(() => spectaCommands.listDevelopmentCustomSources());
export const saveDevelopmentCustomSource = (request: WorkbenchCustomSourceRequest) =>
  spectaCall(() => spectaCommands.saveDevelopmentCustomSource(request));
export const deleteDevelopmentCustomSource = (id: string, expectedRevision: number) =>
  spectaCall(() => spectaCommands.deleteDevelopmentCustomSource(id, expectedRevision));
