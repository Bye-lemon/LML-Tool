import { useFormArray, useValidatedForm, useFormValue, type FormModel } from "@/components/ui/form-model";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { FormTextField } from "@/components/ui/form-text-field";
import { Input } from "@/components/ui/input";
import { isVarSecret, newProfileId } from "@/lib/envProjects";
import { Check, ChevronDown, ChevronRight, Copy, Plus, Search, Shield, Trash2 } from "@/components/ui/fluent-icons";
import { EmptyState } from "@/components/layout/EmptyState";
import { SlotArt } from "@/components/layout/state-art";
import { STATE_COPY } from "@/lib/state-copy";
import { cn } from "@/lib/utils";
import { Link } from "react-router-dom";
import { forwardRef, useState } from "react";

import { ConfigDetailHeader, ConfigFieldGroup } from "./ConfigWorkbenchShell";
import { envFormSchema, type EnvFormValues } from "./schemas";
import { SecretInput } from "./SecretInput";
import { parseEnvFormData, serializeEnvForm } from "./serialize";
import type { ConfigFormHandle, ConfigFormProps } from "./types";
import { useValidatedConfigFormRef } from "./useValidatedConfigFormRef";

function EnvProfileFields({
  form: control,
  projectIndex,
  profileIndex,
  vars,
  secretVars,
}: {
  form: FormModel<EnvFormValues>;
  projectIndex: number;
  profileIndex: number;
  vars: string[];
  secretVars: string[];
}) {
  return (
    <div className="divide-border divide-y">
      {vars.map((varName) => {
        const secret = isVarSecret(varName, secretVars);
        return (
          <FormField
            key={varName}
            form={control}
            name={`projects[${projectIndex}].profiles[${profileIndex}].values.${varName}`}
            render={({ field }) => (
              <FormItem className="grid gap-1.5 space-y-0 py-2.5 first:pt-0 last:pb-0 @min-[36rem]/config:grid-cols-[minmax(0,13.5rem)_minmax(0,1fr)] @min-[36rem]/config:items-start @min-[36rem]/config:gap-3">
                <div className="min-w-0 space-y-0.5 @min-[36rem]/config:pt-1.5">
                  <FormLabel className="block truncate font-mono text-xs">{varName}</FormLabel>
                  <span className="text-muted-foreground flex items-center gap-1 text-[11px]">
                    {secret ? (
                      <>
                        <Shield className="h-3 w-3 shrink-0" />
                        凭据管理器
                      </>
                    ) : (
                      "明文配置"
                    )}
                  </span>
                </div>
                <div className="min-w-0 space-y-1">
                  <FormControl>
                    {secret ? (
                      <SecretInput
                        fieldLabel={varName}
                        value={field.value ?? ""}
                        placeholder="留空=应用时清除"
                        className="font-mono text-sm"
                        onChange={field.onChange}
                        onBlur={field.onBlur}
                      />
                    ) : (
                      <Input
                        value={field.value ?? ""}
                        placeholder="留空=应用时清除"
                        className="font-mono text-sm"
                        onChange={field.onChange}
                        onBlur={field.onBlur}
                      />
                    )}
                  </FormControl>
                  <FormMessage />
                </div>
              </FormItem>
            )}
          />
        );
      })}
    </div>
  );
}

export const EnvConfigForm = forwardRef<ConfigFormHandle, ConfigFormProps>(function EnvConfigForm(
  { initialData, onDirtyChange },
  ref,
) {
  const { form, reset } = useValidatedForm<EnvFormValues>({
    schema: envFormSchema,
    defaultValues: { projects: parseEnvFormData(initialData) },
    mode: "onBlur",
  });

  const { fields: projectFields } = useFormArray(form, "projects");
  const projects = useFormValue(form, "projects");

  const [activeProjectId, setActiveProjectId] = useState(projectFields[0]?.id ?? "");
  const [selectedByProject, setSelectedByProject] = useState<Record<string, number>>({});
  const [query, setQuery] = useState("");
  const [expandedOverrides, setExpandedOverrides] = useState<Record<string, boolean>>({});

  useValidatedConfigFormRef(ref, form, envFormSchema, (data) => serializeEnvForm(data.projects), reset, onDirtyChange);

  if (projectFields.length === 0) {
    return (
      <EmptyState
        className="py-6"
        illustration={<SlotArt className="w-[132px]" />}
        title={STATE_COPY.unconfigured.title}
        description="先在「项目管理」里建一个项目，或从右上角更多菜单中「用默认模板创建」。"
        quote={STATE_COPY.unconfigured.quote}
        quoteBy={STATE_COPY.unconfigured.quoteBy}
        action={
          <Button asChild>
            <Link to="/env/projects">{STATE_COPY.unconfigured.action}</Link>
          </Button>
        }
      />
    );
  }

  const projectIndex = Math.max(
    0,
    projects.findIndex((p) => p.id === activeProjectId),
  );
  const project = projects[projectIndex] ?? projects[0];
  const projectId = project?.id ?? "";
  const projectLabel = project?.label || projectId;
  const vars = (project?.vars ?? []).filter(Boolean);
  const secretVars = project?.secretVars ?? [];
  const profiles = project?.profiles ?? [];
  const activeProfileId = project?.active ?? "";

  const selectedIndex = Math.min(Math.max(selectedByProject[projectId] ?? 0, 0), Math.max(profiles.length - 1, 0));
  const activeProfile = profiles[selectedIndex];

  const totalProfiles = projects.reduce((sum, p) => sum + (p.profiles?.length ?? 0), 0);
  const defaultExpandAll = projects.length <= 4 && totalProfiles <= 12;
  const trimmed = query.trim().toLowerCase();
  const showSearch = projects.length > 1 || totalProfiles >= 4;

  const isGroupExpanded = (id: string) => {
    if (trimmed) return true;
    if (id in expandedOverrides) return expandedOverrides[id];
    return defaultExpandAll || id === projectId;
  };

  const toggleGroup = (id: string) => {
    const current = isGroupExpanded(id);
    setExpandedOverrides((prev) => ({ ...prev, [id]: !current }));
  };

  const selectProfile = (targetProjectId: string, profileIdx: number) => {
    setActiveProjectId(targetProjectId);
    setSelectedByProject((prev) => ({ ...prev, [targetProjectId]: profileIdx }));
    setExpandedOverrides((prev) => ({ ...prev, [targetProjectId]: true }));
  };

  const addProfileToProject = (targetProjectIndex: number) => {
    const target = form.getFieldValue(`projects[${targetProjectIndex}]`);
    if (!target) return;
    const targetVars = (target.vars ?? []).filter(Boolean);
    const current = target.profiles ?? [];
    const id = newProfileId(
      "env_",
      current.map((p) => p.id),
    );
    const values = Object.fromEntries(targetVars.map((v) => [v, ""]));
    form.setFieldValue(
      `projects[${targetProjectIndex}].profiles`,
      [...current, { key: `profile-${id}`, id, name: "", values }],
      { dontUpdateMeta: false },
    );
    selectProfile(target.id, current.length);
  };

  const duplicateProfile = (pi: number) => {
    const current = form.getFieldValue(`projects[${projectIndex}].profiles`);
    const source = current[pi];
    if (!source) return;
    const id = newProfileId(
      `${source.id || "env"}_`,
      current.map((p) => p.id),
    );
    form.setFieldValue(
      `projects[${projectIndex}].profiles`,
      [
        ...current,
        {
          key: `profile-${id}`,
          id,
          name: source.name ? `${source.name}（副本）` : "",
          values: { ...source.values },
        },
      ],
      { dontUpdateMeta: false },
    );
    selectProfile(projectId, current.length);
  };

  const removeProfile = (pi: number) => {
    const current = form.getFieldValue(`projects[${projectIndex}].profiles`);
    if (current.length <= 1) return;
    const removedId = current[pi]?.id;
    if (form.getFieldValue(`projects[${projectIndex}].active`) === removedId) {
      form.setFieldValue(`projects[${projectIndex}].active`, "", { dontUpdateMeta: false });
    }
    form.setFieldValue(
      `projects[${projectIndex}].profiles`,
      current.filter((_, idx) => idx !== pi),
      { dontUpdateMeta: false },
    );
    setSelectedByProject((prev) => ({
      ...prev,
      [projectId]: Math.max(0, Math.min(selectedIndex > pi ? selectedIndex - 1 : selectedIndex, current.length - 2)),
    }));
  };

  const filteredGroups = projects
    .map((proj, pIdx) => {
      const pLabel = proj.label?.trim() || proj.id;
      const projMatches = !trimmed || `${pLabel} ${proj.id}`.toLowerCase().includes(trimmed);
      const visibleProfiles = (proj.profiles ?? [])
        .map((prof, idx) => ({ prof, idx }))
        .filter(({ prof }) => {
          if (projMatches) return true;
          return `${prof.name ?? ""} ${prof.id ?? ""}`.toLowerCase().includes(trimmed);
        });
      return { proj, pIdx, pLabel, visibleProfiles };
    })
    .filter((group) => !trimmed || group.visibleProfiles.length > 0);

  const isCurrentActive = Boolean(activeProfile?.id?.trim()) && activeProfileId === activeProfile?.id;

  return (
    <Form form={form}>
      <div className="@container/config min-w-0">
        <div className="grid min-w-0 gap-3 @min-[44rem]/config:grid-cols-[15.5rem_minmax(0,1fr)] @min-[44rem]/config:items-start @min-[64rem]/config:grid-cols-[17rem_minmax(0,1fr)]">
          <aside
            aria-label="项目与 Profile 列表"
            className="border-border bg-card/70 flex max-h-[18rem] min-w-0 flex-col overflow-hidden rounded-lg border @min-[44rem]/config:sticky @min-[44rem]/config:top-3 @min-[44rem]/config:max-h-[calc(100dvh-13rem)]"
          >
            {showSearch ? (
              <div className="border-border border-b p-2">
                <div className="relative flex items-center">
                  <Search className="text-muted-foreground pointer-events-none absolute left-2.5 h-3.5 w-3.5" />
                  <Input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="筛选项目或 Profile…"
                    aria-label="筛选项目或 Profile"
                    className="h-8 pl-8 text-xs"
                  />
                </div>
              </div>
            ) : null}

            <div className="flex min-h-[4rem] flex-1 flex-col gap-1 overflow-y-auto p-1.5">
              {filteredGroups.length === 0 ? (
                <p className="text-muted-foreground px-3 py-5 text-center text-xs">{STATE_COPY["no-results"].title}</p>
              ) : (
                filteredGroups.map(({ proj, pIdx, pLabel, visibleProfiles }) => {
                  const expanded = isGroupExpanded(proj.id);
                  const isActiveGroup = proj.id === projectId;
                  const count = proj.profiles?.length ?? 0;
                  return (
                    <div key={projectFields[pIdx]?.key ?? proj.id} className="min-w-0">
                      <div
                        className={cn("flex min-w-0 items-center gap-0.5 rounded-md", isActiveGroup && "bg-muted/60")}
                      >
                        {/* Collapsible tree group header (design-spec §6.8) */}
                        <button
                          type="button"
                          aria-expanded={expanded}
                          onClick={() => toggleGroup(proj.id)}
                          className="focus-windows hover:bg-accent/70 flex min-h-8 min-w-0 flex-1 items-center gap-1.5 rounded-md px-1.5 py-1 text-left transition-colors"
                        >
                          {expanded ? (
                            <ChevronDown className="text-muted-foreground h-3.5 w-3.5 shrink-0" />
                          ) : (
                            <ChevronRight className="text-muted-foreground h-3.5 w-3.5 shrink-0" />
                          )}
                          <span className="min-w-0 flex-1 truncate text-xs font-semibold">{pLabel}</span>
                          <span className="text-muted-foreground shrink-0 text-[11px] tabular-nums">{count}</span>
                        </button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="text-muted-foreground hover:text-foreground h-7 w-7 shrink-0"
                          aria-label={`给 ${pLabel} 添加 Profile`}
                          tooltip={`给 ${pLabel} 添加 Profile`}
                          onClick={() => addProfileToProject(pIdx)}
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </Button>
                      </div>

                      {expanded ? (
                        <div className="border-border mt-0.5 ml-2.5 flex flex-col gap-0.5 border-l pl-2">
                          {visibleProfiles.map(({ prof, idx }) => {
                            const selected = isActiveGroup && idx === selectedIndex;
                            const isRecorded = Boolean(prof.id?.trim()) && proj.active === prof.id;
                            return (
                              // Selectable tree leaf row (design-spec §6.8)
                              <button
                                key={prof.key}
                                type="button"
                                aria-current={selected ? "true" : undefined}
                                onClick={() => selectProfile(proj.id, idx)}
                                className={cn(
                                  "focus-windows relative flex w-full min-w-0 flex-col gap-0.5 rounded-md border px-2 py-1.5 text-left transition-colors",
                                  selected
                                    ? "bg-selected border-primary/40 text-foreground"
                                    : "text-foreground hover:bg-accent/70 border-transparent",
                                )}
                              >
                                {selected ? (
                                  <span
                                    aria-hidden="true"
                                    className="bg-primary absolute top-1.5 bottom-1.5 left-0.5 w-[3px] rounded-full"
                                  />
                                ) : null}
                                <div className="flex min-w-0 items-center justify-between gap-1.5 pl-1.5">
                                  <span className="truncate text-[12.5px] font-medium">
                                    {prof.name?.trim() || prof.id?.trim() || `Profile ${idx + 1}`}
                                  </span>
                                  {isRecorded ? (
                                    <Badge variant="success" className="shrink-0 px-1.5 py-0 text-[10.5px]">
                                      当前
                                    </Badge>
                                  ) : null}
                                </div>
                                {prof.id ? (
                                  <span className="text-muted-foreground truncate pl-1.5 font-mono text-[11px]">
                                    {prof.id}
                                  </span>
                                ) : null}
                              </button>
                            );
                          })}
                        </div>
                      ) : null}
                    </div>
                  );
                })
              )}
            </div>

            <div className="border-border border-t p-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-full justify-center"
                onClick={() => addProfileToProject(projectIndex)}
              >
                <Plus className="mr-1 h-4 w-4 shrink-0" />
                <span className="truncate">
                  {projects.length > 1 ? `给 ${projectLabel} 添加 Profile` : "添加 Profile"}
                </span>
              </Button>
            </div>
          </aside>

          <Card
            as="section"
            aria-label={`${projectLabel} Profile ${selectedIndex + 1}`}
            className="@container/config min-w-0 space-y-5 p-4"
          >
            {activeProfile ? (
              <div key={`${projectId}-${activeProfile.key}`} className="space-y-5">
                <ConfigDetailHeader
                  title={activeProfile.name?.trim() || activeProfile.id?.trim() || `Profile ${selectedIndex + 1}`}
                  subtitle={
                    <span>
                      <span className="font-mono">{activeProfile.id || "—"}</span>
                      {" · "}
                      {projectLabel}（项目定义在「项目管理」中维护）
                    </span>
                  }
                  badge={isCurrentActive ? <Badge variant="success">当前记录</Badge> : undefined}
                  actions={
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={!activeProfile.id?.trim()}
                        onClick={() =>
                          form.setFieldValue(
                            `projects[${projectIndex}].active`,
                            isCurrentActive ? "" : activeProfile.id,
                            { dontUpdateMeta: false },
                          )
                        }
                      >
                        {isCurrentActive ? (
                          "取消记录"
                        ) : (
                          <>
                            <Check className="mr-1 h-4 w-4" />
                            设为当前记录
                          </>
                        )}
                      </Button>
                      <Button type="button" variant="ghost" size="sm" onClick={() => duplicateProfile(selectedIndex)}>
                        <Copy className="mr-1 h-4 w-4" />
                        复制
                      </Button>
                      {profiles.length > 1 ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="text-destructive hover:bg-destructive-surface hover:text-destructive"
                          onClick={() => removeProfile(selectedIndex)}
                        >
                          <Trash2 className="mr-1 h-4 w-4" />
                          删除
                        </Button>
                      ) : null}
                    </>
                  }
                />

                <ConfigFieldGroup title="基本信息">
                  <div className="grid gap-3 @min-[34rem]/config:grid-cols-2">
                    <FormTextField
                      form={form}
                      name={`projects[${projectIndex}].profiles[${selectedIndex}].name`}
                      label="显示名称"
                      placeholder="可选"
                    />
                    <FormField
                      form={form}
                      name={`projects[${projectIndex}].profiles[${selectedIndex}].id`}
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Profile ID</FormLabel>
                          <FormControl>
                            <Input
                              placeholder="official"
                              className="font-mono"
                              {...field}
                              onChange={(e) => {
                                if (form.getFieldValue(`projects[${projectIndex}].active`) === field.value)
                                  form.setFieldValue(`projects[${projectIndex}].active`, e.target.value, {
                                    dontUpdateMeta: false,
                                  });
                                field.onChange(e);
                              }}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>
                </ConfigFieldGroup>

                <ConfigFieldGroup title="环境变量值" hint="留空表示应用时清除。">
                  {vars.length === 0 ? (
                    <p className="text-muted-foreground text-xs">当前项目未定义变量，请前往「项目管理」添加。</p>
                  ) : (
                    <EnvProfileFields
                      form={form}
                      projectIndex={projectIndex}
                      profileIndex={selectedIndex}
                      vars={vars}
                      secretVars={secretVars}
                    />
                  )}
                </ConfigFieldGroup>
              </div>
            ) : null}
          </Card>
        </div>
      </div>
    </Form>
  );
});
