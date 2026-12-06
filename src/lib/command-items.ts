import { TOOLS } from "@/lib/tools";
import { ROUTES, pathFromToolId } from "@/lib/routes";
import { SIDEBAR_NAV_GROUPS } from "@/lib/nav-groups";
import { SETTINGS_NAV_GROUPS } from "@/components/settings/SettingsNav";
import { getPinnedToolIds, getRecentTools, getRecentActions } from "@/lib/toolbox-storage";

export type CommandItemKind = "navigate" | "action";

export interface CommandItemDef {
  id: string;
  label: string;
  keywords: string;
  group: string;
  kind: CommandItemKind;
  path?: string;
  actionId?: string;
}

export interface CommandActionContext {
  networkProfiles?: Array<{ profile_id: string; name: string }>;
}

/**
 * Recent actions record a completed operation, not a command. Map known records
 * to the page where the user can inspect or repeat it; an unknown record has no
 * landing page and must not become a command item that closes the palette
 * without doing anything.
 */
export function recentActionTarget(id: string): string | undefined {
  if (id.startsWith("network:apply:")) {
    return `/net/interface?profile=${encodeURIComponent(id.slice("network:apply:".length))}`;
  }
  if (id.startsWith("ec2:")) return ROUTES.ec2;
  if (id.startsWith("mode:")) return ROUTES.home;
  return undefined;
}

export function buildCommandItems(enabledToolIds: Set<string>, actionCtx: CommandActionContext = {}): CommandItemDef[] {
  const pinnedIds = getPinnedToolIds().filter((id) => id === "home" || enabledToolIds.has(id));
  const pinned: CommandItemDef[] = pinnedIds.map((id) => {
    const t = TOOLS.find((x) => x.id === id);
    return {
      id: `pin-${id}`,
      label: t?.label ?? id,
      keywords: `固定 ${t?.label ?? id}`,
      group: "固定",
      kind: "navigate",
      path: pathFromToolId(id),
    };
  });

  const recentTools: CommandItemDef[] = getRecentTools(6)
    .filter((e) => enabledToolIds.has(e.id))
    .map((e) => {
      const t = TOOLS.find((x) => x.id === e.id);
      return {
        id: `recent-tool-${e.id}`,
        label: t?.label ?? e.id,
        keywords: `最近 ${t?.label ?? e.id}`,
        group: "最近使用",
        kind: "navigate",
        path: pathFromToolId(e.id),
      };
    });

  const recentActions: CommandItemDef[] = getRecentActions(5).flatMap((e) => {
    const path = e.path || recentActionTarget(e.id);
    if (!path) return [];
    return [
      {
        id: `recent-action-${e.id}`,
        label: e.label,
        keywords: `最近操作 ${e.label}`,
        group: "最近操作",
        kind: "navigate" as const,
        path,
      },
    ];
  });

  const actions: CommandItemDef[] = (actionCtx.networkProfiles ?? []).slice(0, 6).map((p) => ({
    id: `action-net-${p.profile_id}`,
    label: `预览网络配置：${p.name}`,
    keywords: `网络 profile ${p.name} ${p.profile_id}`,
    group: "快捷操作",
    kind: "action",
    actionId: `network:apply:${p.profile_id}`,
  }));

  const tools: CommandItemDef[] = SIDEBAR_NAV_GROUPS.flatMap((g) =>
    g.items
      .filter((item) => enabledToolIds.has(item.toolId))
      .map((item) => {
        const t = TOOLS.find((x) => x.id === item.toolId);
        return {
          id: `nav-${item.id}`,
          label: `${g.title} · ${item.label}`,
          keywords: [g.title, item.label, t?.desc ?? "", ...(t?.tags ?? [])].join(" "),
          group: g.title,
          kind: "navigate" as const,
          path: item.path,
        };
      }),
  );

  const homeNav: CommandItemDef = {
    id: "tool-home",
    label: "Home",
    keywords: "Home 首页 主页",
    group: "导航",
    kind: "navigate",
    path: ROUTES.home,
  };

  const settings: CommandItemDef[] = SETTINGS_NAV_GROUPS.flatMap((g) =>
    g.items.map((item) => ({
      id: `settings-${item.id}`,
      label: item.label,
      keywords: `${item.label} ${g.title} 设置`,
      group: `设置 · ${g.title}`,
      kind: "navigate" as const,
      path: ROUTES.settingsSection(item.id),
    })),
  );

  return [...pinned, ...recentTools, ...recentActions, ...actions, homeNav, ...tools, ...settings];
}
