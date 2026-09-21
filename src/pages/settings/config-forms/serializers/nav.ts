import type { NavGroupRow } from "../types";

export function parseNavFormData(data: Record<string, unknown>): NavGroupRow[] {
  const groupsRaw = data.groups;
  if (!Array.isArray(groupsRaw)) return [];
  return groupsRaw.map((group, gi) => {
    const g = group as Record<string, unknown>;
    const linksRaw = g.links;
    const links = Array.isArray(linksRaw)
      ? linksRaw.map((link, li) => {
          const l = link as Record<string, unknown>;
          return {
            key: `nav-${gi}-${li}`,
            label: String(l.label ?? ""),
            url: String(l.url ?? ""),
          };
        })
      : [];
    return {
      key: `nav-group-${gi}`,
      name: String(g.name ?? ""),
      links,
    };
  });
}

export function serializeNavForm(groups: NavGroupRow[]): Record<string, unknown> {
  return {
    groups: groups.map((group) => ({
      name: group.name.trim(),
      links: group.links
        .filter((l) => l.label.trim() || l.url.trim())
        .map((l) => {
          const label = l.label.trim();
          const url = l.url.trim();
          return { label: label || url, url };
        }),
    })),
  };
}
