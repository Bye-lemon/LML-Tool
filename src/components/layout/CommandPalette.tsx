import { useCallback, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "@/components/ui/command";
import { buildCommandItems, type CommandItemDef } from "@/lib/command-items";
import { useNetworkBundleQuery } from "@/hooks/useQueries";
import { applyNetworkProfile } from "@/lib/tauri-commands";
import { toast } from "@/lib/toast";
import { recordRecentAction } from "@/lib/toolbox-storage";

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  enabledToolIds: Set<string>;
}

export function CommandPalette({ open, onOpenChange, enabledToolIds }: CommandPaletteProps) {
  const navigate = useNavigate();
  const { data: networkBundle } = useNetworkBundleQuery(open);
  const networkConfig = networkBundle?.network;

  const items = useMemo(
    () =>
      buildCommandItems(enabledToolIds, {
        networkProfiles: networkConfig?.profiles?.map((p) => ({
          profile_id: p.profile_id,
          name: p.name,
        })),
      }),
    [enabledToolIds, networkConfig],
  );

  const groups = useMemo(() => {
    const map = new Map<string, CommandItemDef[]>();
    for (const item of items) {
      const list = map.get(item.group) ?? [];
      list.push(item);
      map.set(item.group, list);
    }
    return [...map.entries()];
  }, [items]);

  const runAction = useCallback(async (actionId: string) => {
    if (actionId.startsWith("network:apply:")) {
      const profileId = actionId.slice("network:apply:".length);
      try {
        const iface = networkConfig?.default_interface ?? "";
        const msg = await applyNetworkProfile(profileId, iface);
        recordRecentAction({ id: actionId, label: `应用网络 ${profileId}` });
        toast.success(msg || "网络 profile 已应用");
      } catch (e) {
        toast.error(String(e));
      }
    }
  }, [networkConfig?.default_interface]);

  const run = useCallback(
    (item: CommandItemDef) => {
      onOpenChange(false);
      if (item.kind === "action" && item.actionId) {
        void runAction(item.actionId);
        return;
      }
      if (item.path) navigate(item.path);
    },
    [navigate, onOpenChange, runAction],
  );

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange}>
      <CommandInput placeholder="搜索工具、设置、快捷操作…" />
      <CommandList>
        <CommandEmpty>未找到匹配项</CommandEmpty>
        {groups.map(([group, groupItems], index) => (
          <div key={group}>
            {index > 0 && <CommandSeparator />}
            <CommandGroup heading={group}>
              {groupItems.map((item) => (
                <CommandItem
                  key={item.id}
                  value={`${item.label} ${item.keywords}`}
                  onSelect={() => run(item)}
                >
                  <span>{item.label}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </div>
        ))}
      </CommandList>
      <div className="text-muted-foreground border-t px-3 py-2 text-xs">
        <CommandShortcut className="mr-2 inline">↑↓</CommandShortcut>
        导航
        <CommandShortcut className="mx-2 inline">↵</CommandShortcut>
        打开
        <CommandShortcut className="mx-2 inline">Esc</CommandShortcut>
        关闭
      </div>
    </CommandDialog>
  );
}
