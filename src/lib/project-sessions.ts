import { invokeCommand } from "@/lib/command-error";
export interface SessionProfile {
  id: string;
  name: string;
  directory: string;
  program: string;
  args: string[];
  variables: Record<string, string>;
  showConsole: boolean;
}
export interface SessionPreview {
  token: string;
  profile: SessionProfile;
}
export const listProjectSessions = () => invokeCommand<SessionProfile[]>("list_project_sessions");
export const saveProjectSession = (profile: SessionProfile) =>
  invokeCommand<SessionProfile[]>("save_project_session", { profile });
export const previewProjectSession = (profile: SessionProfile) =>
  invokeCommand<SessionPreview>("preview_project_session", { profile });
export const startProjectSession = (token: string) =>
  invokeCommand<{ pid: number }>("start_project_session", { token });
export function parseSessionVariables(text: string): Record<string, string> {
  const result: Record<string, string> = Object.create(null);
  const names = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    const equal = line.indexOf("=");
    const name = line.slice(0, equal).trim();
    if (equal < 1 || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name))
      throw new Error("环境变量每行使用 NAME=value，名称仅含字母、数字和下划线");
    if (names.has(name.toUpperCase())) throw new Error(`环境变量 ${name} 重复（名称不区分大小写）`);
    names.add(name.toUpperCase());
    result[name] = line.slice(equal + 1);
  }
  return result;
}
export function parseSessionArgs(text: string): string[] {
  let args: unknown;
  try {
    args = JSON.parse(text || "[]");
  } catch {
    throw new Error("参数必须为 JSON 字符串数组");
  }
  if (!Array.isArray(args) || args.some((a) => typeof a !== "string")) throw new Error("参数必须为 JSON 字符串数组");
  return args as string[];
}
