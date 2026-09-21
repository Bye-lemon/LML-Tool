import type { EnvProfileRow, EnvProjectDefRow, EnvProjectRow } from "../types";
import { suggestSecretVars } from "@/lib/envProjects";
import { nextUniqueId } from "./ids";

function validateEnvRows(projects: EnvProjectRow[] | EnvProjectDefRow[], profiles: boolean) {
  const ids = new Set<string>();
  for (const project of projects) {
    const id = project.id.trim();
    if (!id || ids.has(id)) throw new Error("项目 ID 不能为空或重复");
    ids.add(id);
    const vars = project.vars.map((v) => v.trim().toUpperCase());
    if (!vars.length || vars.some((v) => !/^[A-Z_][A-Z0-9_]*$/.test(v)) || new Set(vars).size !== vars.length)
      throw new Error("变量名不能为空、重复或包含非法字符");
    if (profiles && "profiles" in project) {
      const profileIds = project.profiles.map((p) => p.id.trim());
      if (!profileIds.length || profileIds.some((id) => !id) || new Set(profileIds).size !== profileIds.length)
        throw new Error("Profile ID 不能为空或重复");
      if (project.active.trim() && !profileIds.includes(project.active.trim()))
        throw new Error("记录的 Profile 不存在");
    }
  }
}

function readEnvRoot(data: Record<string, unknown>): Record<string, unknown> {
  const env = data.env;
  if (!env || typeof env !== "object" || Array.isArray(env)) return {};
  return env as Record<string, unknown>;
}

function parseProfilesFromSection(
  section: Record<string, unknown> | undefined,
  valueKeys: string[],
  defaultProfileId: string,
): EnvProfileRow[] {
  const profilesRaw = section?.profiles;
  const profiles =
    profilesRaw && typeof profilesRaw === "object" && !Array.isArray(profilesRaw)
      ? (profilesRaw as Record<string, Record<string, unknown>>)
      : {};
  const ids = Object.keys(profiles);
  const profileIds = ids.length > 0 ? ids : [defaultProfileId];
  return profileIds.map((id, index) => {
    const profile = profiles[id] ?? {};
    const values: Record<string, string> = {};
    for (const key of valueKeys) {
      const matches = Object.keys(profile).filter(
        (name) => name !== "name" && name.toUpperCase() === key.toUpperCase(),
      );
      if (matches.length > 1) throw new Error(`变量「${key}」存在大小写冲突`);
      const value = matches.length ? profile[matches[0]] : undefined;
      values[key] = value == null ? "" : String(value);
    }
    return {
      key: `profile-${id}-${index}`,
      id,
      name: String(profile.name ?? ""),
      values,
    };
  });
}

function parseSecretVars(section: Record<string, unknown>, vars: string[]): string[] {
  const raw = section.secret_vars;
  if (Array.isArray(raw)) {
    return raw.map((v) => String(v).trim().toUpperCase()).filter((v) => vars.includes(v));
  }
  return suggestSecretVars(vars);
}

function parseEnvProject(id: string, section: Record<string, unknown>): EnvProjectRow | null {
  const varsRaw = section.vars;
  const vars = Array.isArray(varsRaw) ? varsRaw.map((v) => String(v).trim().toUpperCase()) : [];
  if (vars.length === 0) return null;
  const secretVars = parseSecretVars(section, vars);
  const profiles = parseProfilesFromSection(section, vars, "default");
  return {
    key: `env-project-${id}`,
    id,
    label: String(section.label ?? id),
    vars,
    secretVars,
    active: String(section.active ?? ""),
    profiles,
  };
}

export function parseEnvFormData(data: Record<string, unknown>): EnvProjectRow[] {
  const envRoot = readEnvRoot(data);
  const projects: EnvProjectRow[] = [];
  for (const [id, raw] of Object.entries(envRoot)) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const project = parseEnvProject(id, raw as Record<string, unknown>);
    if (project) projects.push(project);
  }
  projects.sort((a, b) => (a.label || a.id).localeCompare(b.label || b.id, "en", { sensitivity: "base" }));
  return projects;
}

function serializeProfiles(project: EnvProjectRow): Record<string, unknown> {
  const profilesOut: Record<string, unknown> = Object.create(null);
  for (const profile of project.profiles) {
    const profileId = profile.id.trim();
    const entry: Record<string, unknown> = {};
    const name = profile.name.trim();
    if (name) entry.name = name;
    for (const key of project.vars) {
      const matches = Object.keys(profile.values).filter((name) => name.toUpperCase() === key.toUpperCase());
      if (matches.length > 1) throw new Error(`变量「${key}」存在大小写冲突`);
      entry[key.toUpperCase()] = matches.length ? profile.values[matches[0]] : "";
    }
    profilesOut[profileId] = entry;
  }
  return profilesOut;
}

export function serializeEnvForm(projects: EnvProjectRow[]): Record<string, unknown> {
  validateEnvRows(projects, true);
  const envOut: Record<string, unknown> = Object.create(null);
  for (const project of projects) {
    const projectId = project.id.trim();
    if (!projectId) continue;
    const vars = project.vars.map((v) => v.trim().toUpperCase()).filter(Boolean);
    if (vars.length === 0) continue;
    const active = project.active.trim();
    const profilesOut = serializeProfiles(project);
    const section: Record<string, unknown> = {
      label: project.label.trim() || projectId,
      vars,
      profiles: profilesOut,
    };
    const secrets = project.secretVars.filter((v) => vars.includes(v));
    section.secret_vars = secrets;
    if (active) section.active = active;
    envOut[projectId] = section;
  }
  return { env: envOut };
}

function readProjectsRoot(data: Record<string, unknown>): Record<string, Record<string, unknown>> {
  const root = data.projects;
  if (!root || typeof root !== "object" || Array.isArray(root)) return {};
  return root as Record<string, Record<string, unknown>>;
}

export function parseEnvProjectsFormData(data: Record<string, unknown>): EnvProjectDefRow[] {
  const projects = readProjectsRoot(data);
  return Object.entries(projects)
    .map(([id, section], index) => {
      const vars = Array.isArray(section.vars) ? section.vars.map((v) => String(v).trim().toUpperCase()) : [];
      return {
        key: `env-project-def-${id}-${index}`,
        id,
        label: String(section.label ?? id),
        vars,
        secretVars: parseSecretVars(section, vars),
        originalId: String(section.__source_id ?? id),
        originalVars: vars.map((v, i) =>
          String((section.__var_renames as Record<string, unknown> | undefined)?.[v] ?? (section.vars as unknown[])[i]),
        ),
      };
    })
    .sort((a, b) => (a.label || a.id).localeCompare(b.label || b.id, "en", { sensitivity: "base" }));
}

export function serializeEnvProjectsForm(projects: EnvProjectDefRow[]): Record<string, unknown> {
  validateEnvRows(projects, false);
  const projectsOut: Record<string, unknown> = Object.create(null);
  for (const project of projects) {
    const id = project.id.trim();
    if (!id) continue;
    const vars = project.vars.map((v) => v.trim().toUpperCase()).filter(Boolean);
    if (vars.length === 0) continue;
    const entry: Record<string, unknown> = {
      label: project.label.trim() || id,
      vars,
    };
    const secrets = project.secretVars.filter((v) => vars.includes(v));
    entry.secret_vars = secrets;
    if (project.originalId !== undefined && project.originalId !== id) entry.__source_id = project.originalId;
    const renames: Record<string, string> = {};
    vars.forEach((name, index) => {
      const original = project.originalVars?.[index];
      if (project.originalId !== "" && original && original !== name) renames[name] = original;
    });
    if (Object.keys(renames).length) entry.__var_renames = renames;
    projectsOut[id] = entry;
  }
  return { projects: projectsOut };
}

export function createEmptyEnvProjectDef(existingIds: string[]): EnvProjectDefRow {
  const id = nextUniqueId("project_", existingIds);
  return {
    key: `env-project-def-${Date.now()}`,
    id,
    originalId: "",
    label: "",
    vars: [""],
    secretVars: [],
  };
}
