import type { LinkState, LinkTargetId, RegistryTarget, SkillClass, SkillInfo } from "@/lib/skill-registry/api";

export const CLASS_LABELS: Record<SkillClass, string> = {
  own: "自研",
  vendor: "第三方",
  local: "本地",
};

export const LINK_STATE_LABELS: Record<LinkState, string> = {
  linked: "已链接",
  missing: "未链接",
  wrong: "指向他处",
  conflict: "冲突",
  dangling: "断链",
};

export const LINK_STATE_VARIANTS: Record<LinkState, "outline" | "success" | "warning" | "destructive"> = {
  linked: "success",
  missing: "outline",
  wrong: "warning",
  conflict: "destructive",
  dangling: "warning",
};

export const LINK_ACTION_LABELS: Record<string, string> = {
  create: "创建",
  repoint: "改指",
  skip: "跳过",
  conflict: "冲突",
  remove: "移除",
  "missing-source": "源缺失",
};

export const TARGET_FALLBACK_LABELS: Record<LinkTargetId, string> = {
  ai4se: "AI4SE",
  codex: "Codex",
  claude: "Claude Code",
  workbuddy: "WorkBuddy",
  opencode: "OpenCode",
};

export function targetLabel(id: string, targets: RegistryTarget[]): string {
  return targets.find((target) => target.id === id)?.label ?? TARGET_FALLBACK_LABELS[id as LinkTargetId] ?? id;
}

/** 字节数按 1024 进制折算，保留一位小数；仅用于列表与摘要，不参与校验。 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const exponent = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** exponent;
  return `${exponent === 0 ? value : Number(value.toFixed(1))} ${units[exponent]}`;
}

/** 来源显示为上游 URL 的主机名；未登记 URL 的技能一律视为本机。 */
export function sourceOrigin(skill: SkillInfo): string {
  const url = skill.source?.url ?? null;
  if (!url) return "本机";
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export function linkStateOf(skill: SkillInfo, target: string): LinkState {
  return skill.links.find((link) => link.target === target)?.state ?? "missing";
}

/** error 级问题数；warn 只作提示，不计入「问题」。 */
export function issueTotal(skill: SkillInfo): number {
  return skill.issues;
}

export function shortDigest(value: string | null | undefined): string {
  return value ? value.slice(0, 12) : "—";
}

/** 按 source.url 聚合的一组上游来源；url 为 null 表示技能未登记上游，归入「本机」。 */
export type UpstreamGroup = {
  url: string | null;
  /** owner/repo；未登记上游时为「本机」。 */
  repository: string;
  skills: SkillInfo[];
  /** 组内出现过的许可，去重后按首次出现顺序。 */
  licenses: string[];
  /** 组内出现过的仓库内子路径，去重后按首次出现顺序；根路径不列出。 */
  paths: string[];
};

/** 仓库标识取 URL 路径末两段；git@ 写法按冒号后的路径解析，解析不出时回落为主机名。 */
export function repositoryName(url: string | null): string {
  if (!url) return "本机";
  const parsed = parseRepositoryUrl(url);
  if (!parsed) return url;
  const segments = parsed.segments
    .map((segment, index) => (index === parsed.segments.length - 1 ? segment.replace(/\.git$/, "") : segment))
    .filter(Boolean);
  if (segments.length >= 2) return segments.slice(-2).join("/");
  return segments[0] ?? parsed.host;
}

function parseRepositoryUrl(url: string): { host: string; segments: string[] } | null {
  try {
    const parsed = new URL(url);
    return { host: parsed.hostname, segments: parsed.pathname.split("/").filter(Boolean) };
  } catch {
    const scp = /^[^@/]+@([^:/]+):(.+)$/.exec(url);
    if (!scp) return null;
    return { host: scp[1], segments: scp[2].split("/").filter(Boolean) };
  }
}

/** 同一 source.url 归一组；未登记 URL 的技能合成「本机」组，排在最后。 */
export function groupUpstreams(skills: SkillInfo[]): UpstreamGroup[] {
  const groups = new Map<string, UpstreamGroup>();
  for (const skill of skills) {
    const url = skill.source?.url ?? null;
    const key = url ?? "";
    let group = groups.get(key);
    if (!group) {
      group = { url, repository: repositoryName(url), skills: [], licenses: [], paths: [] };
      groups.set(key, group);
    }
    group.skills.push(skill);
    const license = skill.source?.license?.trim();
    if (license && license !== "—" && !group.licenses.includes(license)) group.licenses.push(license);
    const path = skill.source?.path?.trim();
    if (path && path !== "." && !group.paths.includes(path)) group.paths.push(path);
  }
  const list = [...groups.values()];
  for (const group of list) group.skills.sort((left, right) => left.name.localeCompare(right.name));
  return list.sort((left, right) => {
    if (!left.url) return 1;
    if (!right.url) return -1;
    return left.repository.localeCompare(right.repository);
  });
}
