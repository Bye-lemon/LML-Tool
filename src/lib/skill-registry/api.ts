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
  /** harnesses.json 损坏并被备份时的提示；正常为 null。 */
  warning: string | null;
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

/** 仓库地址支持 `owner/repo`、https 与 git@ 三种写法；后端归一成 https 地址后写入 sources.json。 */
export type AddUpstreamRequest = {
  url: string;
  /** 仓库内子路径；省略或 `.` 表示仓库根。 */
  path?: string | null;
  /** 技能名；省略时取子路径末段，根路径取仓库名。 */
  name?: string | null;
  /** 许可说明；省略时后端记为「见上游仓库」。 */
  license?: string | null;
  /** 分支、标签或提交；省略时用默认分支 HEAD。 */
  reference?: string | null;
};

export type AddUpstreamReport = {
  name: string;
  url: string;
  path: string;
  upstreamRef: string;
  files: number;
  bytes: number;
};

/** before_* 是 lock.json 原有记录，after_* 是本次实测值；条目失败时 after_* 为 0。 */
export type BaselineAction = {
  name: string;
  ok: boolean;
  message: string;
  beforeFiles: number;
  beforeBytes: number;
  afterFiles: number;
  afterBytes: number;
};

export type BaselineReport = {
  actions: BaselineAction[];
  recorded: number;
  failed: number;
};

/** 上游更新判定：浅克隆上游后，子路径的文件数与字节数与 lock 记录的比对结果。 */
export type UpdateStatus = "up-to-date" | "update-available" | "unknown" | "unreachable";

export type UpdateCheck = {
  url: string;
  name: string;
  status: UpdateStatus;
  /** lock.json 原值，可能是标签；未记录时为 null。 */
  localRef: string | null;
  /** 远端 HEAD 短哈希；查询失败时为 null。 */
  remoteRef: string | null;
  message: string;
};

export type UrlUpdateCounts = {
  url: string;
  total: number;
  upToDate: number;
  updateAvailable: number;
  unknown: number;
  unreachable: number;
};

/** problem 非空表示登记表读不出来，此时 checks 与 counts 为空。 */
export type UpdateReport = {
  checks: UpdateCheck[];
  counts: UrlUpdateCounts[];
  problem: string | null;
};

type ImportPathRequest = {
  /** 绝对路径；源目录须含 SKILL.md 且不在技能仓库内。 */
  source: string;
  name?: string | null;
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
  importPath: (request: ImportPathRequest) =>
    invokeCommand<ImportReport>("skill_registry_import_path", {
      req: { source: request.source, name: request.name ?? null, dryRun: request.dryRun },
    }),
  addUpstream: (request: AddUpstreamRequest) =>
    invokeCommand<AddUpstreamReport>("skill_registry_add_upstream", {
      req: {
        url: request.url,
        path: request.path ?? null,
        name: request.name ?? null,
        license: request.license ?? null,
        reference: request.reference ?? null,
      },
    }),
  recordBaseline: (names: string[]) =>
    invokeCommand<BaselineReport>("skill_registry_record_baseline", { req: { names } }),
  checkUpdates: () => invokeCommand<UpdateReport>("skill_registry_check_updates"),
};

export const skillRegistryQuery = {
  snapshot: ["skill-registry", "snapshot"] as const,
  importCandidates: ["skill-registry", "import-candidates"] as const,
};
