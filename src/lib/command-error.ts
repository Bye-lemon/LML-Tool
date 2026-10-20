import { invoke } from "@tauri-apps/api/core";
import type { TaskError } from "@/lib/generated/ipc-types";

export class CommandError extends Error {
  readonly code: string;
  readonly retryable: boolean;
  constructor(error: TaskError) {
    super(error.message);
    this.name = "CommandError";
    this.code = error.code;
    this.retryable = error.retryable;
  }
  override toString() {
    return this.message;
  }
}
export function asCommandError(error: unknown): CommandError {
  if (error instanceof CommandError) return error;
  if (
    error &&
    typeof error === "object" &&
    "code" in error &&
    "message" in error &&
    "retryable" in error &&
    typeof error.code === "string" &&
    typeof error.message === "string" &&
    typeof error.retryable === "boolean"
  ) {
    return new CommandError({ code: error.code, message: error.message, retryable: error.retryable });
  }
  return new CommandError({
    code: "legacy_error",
    message: error instanceof Error ? error.message : typeof error === "string" ? error : "操作失败，请查看诊断记录。",
    retryable: false,
  });
}
export async function invokeCommand<T>(
  command: string,
  args?: Record<string, unknown> | Uint8Array | ArrayBuffer,
): Promise<T> {
  try {
    return await (args === undefined ? invoke<T>(command) : invoke<T>(command, args));
  } catch (error) {
    throw asCommandError(error);
  }
}
