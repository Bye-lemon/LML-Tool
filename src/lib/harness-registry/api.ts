import { invokeCommand } from "@/lib/command-error";

/** 一个内置 Harness 的探测结果。路径字段已并入覆盖值，没有覆盖时是默认位置。 */
export type HarnessEntry = {
  id: string;
  label: string;
  /** 可执行文件或 npm shim；探测不到为空串。 */
  exe: string;
  configDir: string;
  /** 配置目录当前是否存在；缺失时照原样显示，不回落默认路径。 */
  configExists: boolean;
  skillsDir: string;
  /** 技能目录当前是否存在。 */
  skillsExists: boolean;
  sessionsDir: string;
  /** 会话目录当前是否存在。 */
  sessionsExists: boolean;
  /** 取不到的版本为 null。 */
  version: string | null;
  /** 按可执行文件判定，与路径覆盖无关。 */
  installed: boolean;
  /** auto 表示三个路径都是默认值，override 表示至少一个被覆盖。 */
  source: "auto" | "override";
  /** 名称下方的次要说明，首个条目为静态说明，覆盖字段另追加一条。 */
  notes: string[];
};

export type HarnessPathField = "configDir" | "skillsDir" | "sessionsDir";

/** 列表视图：条目加覆盖文件读取结果。 */
export type HarnessRegistryView = {
  entries: HarnessEntry[];
  /** 覆盖文件无法解析并被备份时的提示；正常为 null。 */
  warning: string | null;
};

export const harnessRegistryApi = {
  list: () => invokeCommand<HarnessRegistryView>("harness_registry_list"),
  scan: () => invokeCommand<HarnessRegistryView>("harness_registry_scan"),
  setOverride: (id: string, field: HarnessPathField, value: string) =>
    invokeCommand<HarnessRegistryView>("harness_registry_set_override", { id, field, value }),
  reset: (id: string) => invokeCommand<HarnessRegistryView>("harness_registry_reset", { id }),
};

export const harnessRegistryQuery = {
  entries: ["harness-registry", "entries"] as const,
};
