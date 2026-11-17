import { invokeCommand } from "@/lib/command-error";

/** 技能档位：自研、固定版本第三方、本机私有。 */
export type SkillClass = "own" | "vendor" | "local";

/** 分发目标即 Harness 标识，取自后端 Harness 注册表。 */
export type LinkTargetId = "ai4se" | "codex" | "claude" | "workbuddy" | "opencode";

export type LinkState = "linked" | "missing" | "wrong" | "conflict" | "dangling";

export type IssueSeverity = "error" | "warn";

export type RegistryTarget = {
  id: string;
  label: string;
  /** 该目标的技能目录；链接指向仓库内容，不复制文件。 */
  path: string;
  exists: boolean;
};

export type RegistryConfig = {
  root: string;
  rootExists: boolean;
  targets: RegistryTarget[];
};

export type SkillSource = {
  owner: string | null;
  url: string | null;
  path: string | null;
  license: string | null;
  note: string | null;
};

export type SkillLock = {
  /** lock.json 记录的摘要，算法未核实，只作展示。 */
  sha256: string;
  files: number;
  bytes: number;
  migratedAt: string | null;
  upstreamRef: string | null;
};

export type SkillLink = {
  target: LinkTargetId;
  state: LinkState;
  currentPath: string | null;
};

export type SkillInfo = {
  name: string;
  class: SkillClass;
  path: string;
  description: string | null;
  version: string | null;
  files: number;
  bytes: number;
  sha256: string;
  locked: SkillLock | null;
  /** 文件数或字节数与 lock.json 记录不一致。 */
  drift: boolean;
  source: SkillSource | null;
  links: SkillLink[];
  /** error 级问题数；warn 级另计于 warnings。 */
  issues: number;
  warnings: number;
};

export type IssueInfo = {
  /** null 表示不属于单个技能（例如 sources.json 有记录但无目录）。 */
  skill: string | null;
  code: string;
  severity: IssueSeverity;
  message: string;
};

export type SkillCounts = {
  total: number;
  own: number;
  vendor: number;
  local: number;
  linked: number;
  issues: number;
  warnings: number;
};

export type RegistrySnapshot = {
  config: RegistryConfig;
  counts: SkillCounts;
  skills: SkillInfo[];
  issues: IssueInfo[];
};

export type LinkAction = {
  skill: string;
  target: string;
  /** create | repoint | skip | conflict | remove | missing-source */
  action: string;
  ok: boolean;
  message: string;
};

export type LinkReport = {
  dryRun: boolean;
  actions: LinkAction[];
  created: number;
  repointed: number;
  skipped: number;
  /** 只含 action 为 conflict 的条目：目标未改动。 */
  conflicts: number;
  /** 非冲突且 ok=false 的条目：执行失败或源缺失。 */
  failed: number;
  removed: number;
};

export type SkillExportResult = {
  path: string;
  bytes: number;
  count: number;
};

/** 一个可导入候选：某个 Harness 技能目录下一层里含 SKILL.md 的子目录。 */
export type ImportCandidate = {
  harnessId: string;
  harnessLabel: string;
  skillsDir: string;
  name: string;
  path: string;
  hasSkillFile: boolean;
  isLink: boolean;
  linkTarget: string | null;
  files: number;
  bytes: number;
  frontmatterName: string | null;
  description: string | null;
  nameValid: boolean;
  /** 仓库任何档已有同名技能。 */
  duplicateInRegistry: boolean;
  duplicateClass: SkillClass | null;
  /** 四类拦截都不成立时才可导入；被拦下的原因见 reason。 */
  eligible: boolean;
  reason: string | null;
};

export type ImportAction = {
  name: string;
  ok: boolean;
  /** import | invalid-name | missing-source | link-source | source-in-root | duplicate-name | destination-exists | bad-frontmatter | name-mismatch | missing-description */
  action: string;
  message: string;
};

export type ImportReport = {
  dryRun: boolean;
  actions: ImportAction[];
  imported: number;
  /** 只含 duplicate-name 与 destination-exists，目标位置未改动。 */
  conflicts: number;
  failed: number;
};

type LinkRequest = {
  /** 省略或空数组表示仓库内全部技能。 */
  names?: string[];
  targets: string[];
  dryRun: boolean;
};

type PruneRequest = {
  targets: string[];
  dryRun: boolean;
};

type ImportRequest = {
  harnessId: string;
  names: string[];
  dryRun: boolean;
};

export const skillRegistryApi = {
  config: () => invokeCommand<RegistryConfig>("skill_registry_config"),
  setRoot: (root: string | null) => invokeCommand<RegistryConfig>("skill_registry_set_root", { req: { root } }),
  snapshot: (root?: string) => invokeCommand<RegistrySnapshot>("skill_registry_snapshot", { root: root ?? null }),
  link: (request: LinkRequest) =>
    invokeCommand<LinkReport>("skill_registry_link", {
      req: { names: request.names ?? null, targets: request.targets, dryRun: request.dryRun },
    }),
  unlink: (names: string[], targets: string[]) =>
    invokeCommand<LinkReport>("skill_registry_unlink", { req: { names, targets, dryRun: false } }),
  prune: (request: PruneRequest) =>
    invokeCommand<LinkReport>("skill_registry_prune", {
      req: { targets: request.targets, dryRun: request.dryRun },
    }),
  exportSkills: (names: string[], destination: string) =>
    invokeCommand<SkillExportResult>("skill_registry_export", { req: { names, destination } }),
  importCandidates: () => invokeCommand<ImportCandidate[]>("skill_registry_import_candidates"),
  importSkills: (request: ImportRequest) => invokeCommand<ImportReport>("skill_registry_import", { req: request }),
};

export const skillRegistryQuery = {
  snapshot: ["skill-registry", "snapshot"] as const,
  importCandidates: ["skill-registry", "import-candidates"] as const,
};
