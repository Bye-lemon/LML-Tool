import type { Channel } from "@tauri-apps/api/core";
import type { NativeChange } from "@/lib/generated/specta-bindings";
import { commands as spectaCommands } from "@/lib/generated/specta-bindings";
import { wrapSpecta } from "@/lib/command-error";

export function subscribeNativeWatch(scope: string, onChange: Channel<NativeChange>): Promise<number> {
  return wrapSpecta(spectaCommands.nativeWatchSubscribe(scope, onChange));
}

export function unsubscribeNativeWatch(subscription: number): Promise<void> {
  return wrapSpecta(spectaCommands.nativeWatchUnsubscribe(subscription));
}
