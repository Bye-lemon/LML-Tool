import { useFormArray, useValidatedForm, useFormValue, type FormModel } from "@/components/ui/form-model";
import { Button } from "@/components/ui/button";
import { Form, FormField, FormItem, FormControl, FormMessage } from "@/components/ui/form";
import { FormTextField } from "@/components/ui/form-text-field";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { suggestSecretVars } from "@/lib/envProjects";
import { Plus, Trash2 } from "@/components/ui/fluent-icons";
import { EmptyState } from "@/components/layout/EmptyState";
import { DrawerArt } from "@/components/layout/state-art";
import { STATE_COPY } from "@/lib/state-copy";
import { forwardRef, useRef, useState } from "react";

import {
  ConfigDetailHeader,
  ConfigFieldGroup,
  ConfigWorkbenchShell,
  type ConfigWorkbenchItem,
} from "./ConfigWorkbenchShell";
import { EditableRuleTable } from "./EditableRuleTable";
import { envProjectsFormSchema, type EnvProjectsFormValues } from "./schemas";
import { createEmptyEnvProjectDef, parseEnvProjectsFormData, serializeEnvProjectsForm } from "./serialize";
import type { ConfigFormHandle, ConfigFormProps } from "./types";
import { useValidatedConfigFormRef } from "./useValidatedConfigFormRef";

function EnvProjectVars({ form, projectIndex }: { form: FormModel<EnvProjectsFormValues>; projectIndex: number }) {
  const getValues = form.getFieldValue;
  const setValue = form.setFieldValue;
  const focusedVar = useRef<{ name: string; secret: boolean } | null>(null);

  const vars = useFormValue(form, `projects[${projectIndex}].vars`) ?? [];
  const secretVars = useFormValue(form, `projects[${projectIndex}].secretVars`) ?? [];
  const [rowIdentity, setRowIdentity] = useState(() => ({
    keys: vars.map((_, index) => index),
    next: vars.length,
  }));
  const rowKeys = rowIdentity.keys;
  if (rowKeys.length !== vars.length) {
    const added = Math.max(0, vars.length - rowKeys.length);
    setRowIdentity({
      keys: [
        ...rowKeys.slice(0, vars.length),
        ...Array.from({ length: added }, (_, index) => rowIdentity.next + index),
      ],
      next: rowIdentity.next + added,
    });
  }

  const setVarValue = (varIndex: number, value: string) => {
    setValue(`projects[${projectIndex}].vars[${varIndex}]`, value, { dontUpdateMeta: false });
  };

  const normalizeVarOnBlur = (varIndex: number, rawValue: string) => {
    const normalized = rawValue.trim().toUpperCase();
    const stored = getValues(`projects[${projectIndex}].vars[${varIndex}]`) ?? "";
    const prevNormalized = focusedVar.current?.name ?? stored.trim().toUpperCase();

    if (normalized !== stored) {
      setVarValue(varIndex, normalized);
    }

    if (prevNormalized && prevNormalized !== normalized) {
      let nextSecrets = [...(getValues(`projects[${projectIndex}].secretVars`) ?? [])];
      if (focusedVar.current?.secret || nextSecrets.includes(prevNormalized)) {
        const previousNameRemains = getValues(`projects[${projectIndex}].vars`).some(
          (name, index) => index !== varIndex && name.trim().toUpperCase() === prevNormalized,
        );
        nextSecrets = nextSecrets.filter((v) => v !== prevNormalized || previousNameRemains);
        if (normalized && !nextSecrets.includes(normalized)) nextSecrets.push(normalized);
      }
      setValue(`projects[${projectIndex}].secretVars`, nextSecrets, { dontUpdateMeta: false });
    }
    focusedVar.current = null;
  };

  const removeVar = (varIndex: number) => {
    if (vars.length <= 1) return;
    const removed = vars[varIndex]?.trim().toUpperCase() ?? "";
    const nextVars = vars.filter((_, i) => i !== varIndex);
    const nameRemains = nextVars.some((name) => name.trim().toUpperCase() === removed);
    const nextSecrets = (getValues(`projects[${projectIndex}].secretVars`) ?? []).filter(
      (v) => v !== removed || nameRemains,
    );
    setRowIdentity((previous) => ({ ...previous, keys: previous.keys.filter((_, i) => i !== varIndex) }));
    setValue(`projects[${projectIndex}].vars`, nextVars, { dontUpdateMeta: false });
    setValue(
      `projects[${projectIndex}].originalVars`,
      (getValues(`projects[${projectIndex}].originalVars`) ?? []).filter((_, i) => i !== varIndex),
      { dontUpdateMeta: false },
    );
    setValue(`projects[${projectIndex}].secretVars`, nextSecrets, { dontUpdateMeta: false });
  };

  const toggleSecret = (varName: string, enabled: boolean) => {
    const name = varName.trim().toUpperCase();
    if (!name) return;
    let nextSecrets = [...secretVars];
    if (enabled) {
      if (!nextSecrets.includes(name)) nextSecrets.push(name);
    } else {
      nextSecrets = nextSecrets.filter((v) => v !== name);
    }
    setValue(`projects[${projectIndex}].secretVars`, nextSecrets, { dontUpdateMeta: false });
  };

  const applySuggestedSecrets = () => {
    const list = getValues(`projects[${projectIndex}].vars`)
      .map((v) => v.trim().toUpperCase())
      .filter(Boolean);
    setValue(`projects[${projectIndex}].secretVars`, suggestSecretVars(list), { dontUpdateMeta: false });
  };

  const addVar = () => {
    setValue(`projects[${projectIndex}].vars`, [...vars, ""], { dontUpdateMeta: false });
    setValue(
      `projects[${projectIndex}].originalVars`,
      [...(getValues(`projects[${projectIndex}].originalVars`) ?? vars.map(() => "")), ""],
      { dontUpdateMeta: false },
    );
  };

  return (
    <ConfigFieldGroup
      title="环境变量"
      hint="勾选「凭据管理器」的变量不会以明文写入 config.toml。"
      action={
        <Button type="button" variant="outline" size="sm" onClick={applySuggestedSecrets}>
          按命名规则推荐
        </Button>
      }
    >
      <EditableRuleTable
        columns={["变量名", "存储方式", ""]}
        gridClassName="grid-cols-[minmax(0,1fr)_7.5rem_2rem]"
        addLabel="添加变量名"
        onAdd={addVar}
        footerMeta={`共 ${vars.length} 个变量`}
      >
        {vars.map((varName, vi) => {
          const normalized = (varName ?? "").trim().toUpperCase();
          const secret = secretVars.includes(normalized);
          return (
            <div
              key={rowKeys[vi]}
              className="grid gap-2 px-2.5 py-2 @min-[32rem]/rules:grid-cols-[minmax(0,1fr)_7.5rem_2rem] @min-[32rem]/rules:items-center"
            >
              <FormField
                form={form}
                name={`projects[${projectIndex}].vars[${vi}]`}
                render={({ field }) => (
                  <FormItem className="space-y-1">
                    <FormControl>
                      <Input
                        value={varName ?? ""}
                        placeholder="MY_API_KEY"
                        className="h-8 font-mono text-xs"
                        aria-label={`变量名 ${vi + 1}`}
                        onFocus={() => {
                          focusedVar.current = { name: normalized, secret };
                        }}
                        onChange={(e) => setVarValue(vi, e.target.value)}
                        onBlur={(e) => {
                          normalizeVarOnBlur(vi, e.target.value);
                          field.onBlur();
                        }}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <label
                htmlFor={`env-secret-${projectIndex}-${vi}`}
                className="flex shrink-0 items-center gap-2 text-xs whitespace-nowrap"
              >
                <Switch
                  id={`env-secret-${projectIndex}-${vi}`}
                  checked={!!normalized && secret}
                  disabled={!normalized}
                  onCheckedChange={(checked) => toggleSecret(normalized, checked)}
                />
                凭据管理器
              </label>
              <div className="flex items-center justify-end">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8"
                  disabled={vars.length <= 1}
                  aria-label="删除变量"
                  onClick={() => removeVar(vi)}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            </div>
          );
        })}
      </EditableRuleTable>
    </ConfigFieldGroup>
  );
}

export const EnvProjectsConfigForm = forwardRef<ConfigFormHandle, ConfigFormProps>(function EnvProjectsConfigForm(
  { initialData, onDirtyChange },
  ref,
) {
  const { form, reset } = useValidatedForm<EnvProjectsFormValues>({
    schema: envProjectsFormSchema,
    defaultValues: { projects: parseEnvProjectsFormData(initialData) },
    mode: "onBlur",
  });

  const { fields, append, remove } = useFormArray(form, "projects");
  const projects = useFormValue(form, "projects");
  const [selectedIndex, setSelectedIndex] = useState(0);

  useValidatedConfigFormRef(
    ref,
    form,
    envProjectsFormSchema,
    (data) => serializeEnvProjectsForm(data.projects),
    reset,
    onDirtyChange,
  );

  const addProject = () => {
    const ids = form.getFieldValue("projects").map((p) => p.id);
    const project = createEmptyEnvProjectDef(ids);
    const nextIdx = fields.length;
    append(project);
    setSelectedIndex(nextIdx);
  };

  const removeProject = (index: number) => {
    remove(index);
    setSelectedIndex((prev) => Math.max(0, Math.min(prev > index ? prev - 1 : prev, fields.length - 2)));
  };

  if (fields.length === 0) {
    return (
      <div className="space-y-4">
        <p className="text-muted-foreground text-xs">变量与凭据归属在此定义；Profile 取值在「Profile 管理」中维护。</p>
        <EmptyState
          className="py-6"
          illustration={<DrawerArt className="w-[132px]" />}
          title={STATE_COPY.empty.title}
          description="自定义项目会决定变量与凭据归属，添加一个就开始。"
          quote={STATE_COPY.empty.quote}
          quoteBy={STATE_COPY.empty.quoteBy}
          action={
            <Button type="button" variant="secondary" onClick={addProject}>
              <Plus className="mr-1 h-4 w-4" />
              添加环境变量项目
            </Button>
          }
        />
      </div>
    );
  }

  const safeIndex = Math.min(Math.max(selectedIndex, 0), fields.length - 1);
  const activeField = fields[safeIndex];
  const activeProject = projects[safeIndex];

  const items: ConfigWorkbenchItem[] = fields.map((field, index) => {
    const p = projects[index] ?? field;
    const varCount = p.vars?.length ?? 0;
    return {
      key: field.key,
      title: p.label?.trim() || p.id?.trim() || "未命名",
      subtitle: p.id || undefined,
      badge: `${varCount} 项`,
      badgeVariant: "secondary",
      searchText: `${p.id} ${p.label} ${(p.vars ?? []).join(" ")}`,
    };
  });

  return (
    <Form form={form}>
      <div className="space-y-3">
        <p className="text-muted-foreground text-xs">变量与凭据归属在此定义；Profile 取值在「Profile 管理」中维护。</p>
        <ConfigWorkbenchShell
          listLabel="环境变量项目列表"
          items={items}
          selectedIndex={safeIndex}
          onSelect={setSelectedIndex}
          addLabel="添加环境变量项目"
          onAdd={addProject}
          detailAriaLabel={activeProject?.label?.trim() || activeProject?.id || `项目 ${safeIndex + 1}`}
          detail={
            activeField ? (
              <div key={activeField.key} className="space-y-5">
                <ConfigDetailHeader
                  title={activeProject?.label?.trim() || activeProject?.id?.trim() || "未命名"}
                  subtitle={<span className="font-mono">{activeProject?.id || "—"}</span>}
                  actions={
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="text-destructive hover:bg-destructive-surface hover:text-destructive"
                      onClick={() => removeProject(safeIndex)}
                    >
                      <Trash2 className="mr-1 h-4 w-4" />
                      删除此项目
                    </Button>
                  }
                />

                <ConfigFieldGroup title="项目信息">
                  <div className="grid gap-3 @min-[34rem]/config:grid-cols-2">
                    <FormTextField
                      form={form}
                      name={`projects[${safeIndex}].label`}
                      label="显示名称"
                      placeholder="Anthropic"
                    />
                    <FormTextField
                      form={form}
                      name={`projects[${safeIndex}].id`}
                      label="项目 ID"
                      placeholder="anthropic"
                      className="font-mono"
                    />
                  </div>
                </ConfigFieldGroup>

                <EnvProjectVars form={form} projectIndex={safeIndex} />
              </div>
            ) : null
          }
        />
      </div>
    </Form>
  );
});
