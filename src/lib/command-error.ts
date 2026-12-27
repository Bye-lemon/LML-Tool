import { invoke, type InvokeOptions } from "@tauri-apps/api/core";
import type { TaskError } from "@/lib/generated/specta-bindings";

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
export function wrapSpecta<T>(promise: Promise<T>): Promise<T> {
  return promise.catch((error) => {
    throw asCommandError(error);
  });
}
export function wrapSpectaVoid(promise: Promise<null>): Promise<void> {
  return wrapSpecta(promise).then(() => undefined);
}
export async function invokeCommand<T>(
  command: string,
  args?: Record<string, unknown> | Uint8Array | ArrayBuffer,
  options?: InvokeOptions,
): Promise<T> {
  try {
    return await (args === undefined
      ? invoke<T>(command)
      : options === undefined
        ? invoke<T>(command, args)
        : invoke<T>(command, args, options));
  } catch (error) {
    throw asCommandError(error);
  }
}
