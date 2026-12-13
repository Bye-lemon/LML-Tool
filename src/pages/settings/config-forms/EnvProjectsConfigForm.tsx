import { useFormArray, useValidatedForm, useFormValue, type FormModel } from "@/components/ui/form-model";
import { useWindowsReducedMotion } from "@/hooks/useWindowsReducedMotion";
import { Button } from "@/components/ui/button";
import { Form, FormField, FormItem, FormControl, FormMessage } from "@/components/ui/form";
import { FormTextField } from "@/components/ui/form-text-field";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { suggestSecretVars } from "@/lib/envProjects";
import { DURATION, EASE } from "@/lib/motion-tokens";
import { Plus, Trash2 } from "@/components/ui/fluent-icons";
import { EmptyState } from "@/components/layout/EmptyState";
import { DrawerArt } from "@/components/layout/state-art";
import { STATE_COPY } from "@/lib/state-copy";
import { AnimatePresence, motion } from "motion/react";
import { forwardRef, useRef, useState } from "react";

import { ConfigFormSection } from "./ConfigFormSection";
import { envProjectsFormSchema, type EnvProjectsFormValues } from "./schemas";
import { createEmptyEnvProjectDef, parseEnvProjectsFormData, serializeEnvProjectsForm } from "./serialize";
import type { ConfigFormHandle, ConfigFormProps } from "./types";
import { useValidatedConfigFormRef } from "./useValidatedConfigFormRef";

function EnvProjectVars({ form, projectIndex }: { form: FormModel<EnvProjectsFormValues>; projectIndex: number }) {
  const getValues = form.getFieldValue;
  const setValue = form.setFieldValue;
  const focusedVar = useRef<{ name: string; secret: boolean } | null>(null);
  const reduceMotion = useWindowsReducedMotion();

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
    const vars = getValues(`projects[${projectIndex}].vars`)
      .map((v) => v.trim().toUpperCase())
      .filter(Boolean);
    setValue(`projects[${projectIndex}].secretVars`, suggestSecretVars(vars), { dontUpdateMeta: false });
  };

  return (
    <ConfigFormSection
      title="环境变量"
      hint="勾选「凭据管理器」的变量不会以明文写入 config.toml。"
      action={
        <Button type="button" variant="outline" size="sm" onClick={applySuggestedSecrets}>
          按命名规则推荐
        </Button>
      }
    >
      <div className="space-y-3">
        <AnimatePresence initial={false}>
          {vars.map((varName, vi) => {
            const normalized = (varName ?? "").trim().toUpperCase();
            const secret = secretVars.includes(normalized);
            const row = (
              <div className="flex flex-col gap-2 rounded-lg border p-3 sm:flex-row sm:items-center">
                <FormField
                  form={form}
                  name={`projects[${projectIndex}].vars[${vi}]`}
                  render={({ field }) => (
                    <FormItem className="sm:flex-1">
                      <FormControl>
                        <Input
                          value={varName ?? ""}
                          placeholder="MY_API_KEY"
                          className="font-mono"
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
                  className="flex shrink-0 items-center gap-2 text-sm"
                >
                  <Switch
                    id={`env-secret-${projectIndex}-${vi}`}
                    checked={!!normalized && secret}
                    disabled={!normalized}
                    onCheckedChange={(checked) => toggleSecret(normalized, checked)}
                  />
                  凭据管理器
                </label>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={vars.length <= 1}
                  aria-label="删除变量"
                  onClick={() => removeVar(vi)}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            );

            if (reduceMotion) {
              return <div key={rowKeys[vi]}>{row}</div>;
            }

            return (
              <motion.div
                key={rowKeys[vi]}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, height: 0, marginTop: 0, marginBottom: 0, overflow: "hidden" }}
                transition={{ duration: DURATION.ui, ease: EASE.expoOut }}
              >
                {row}
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          setValue(`projects[${projectIndex}].vars`, [...vars, ""], { dontUpdateMeta: false });
          setValue(
            `projects[${projectIndex}].originalVars`,
            [...(getValues(`projects[${projectIndex}].originalVars`) ?? vars.map(() => "")), ""],
            { dontUpdateMeta: false },
          );
        }}
      >
        <Plus className="mr-1 h-4 w-4" />
        添加变量名
      </Button>
    </ConfigFormSection>
  );
}

function EnvProjectPanel({
  form,
  projectIndex,
  onRemove,
}: {
  form: FormModel<EnvProjectsFormValues>;
  projectIndex: number;
  onRemove: () => void;
}) {
  return (
    <div className="space-y-4">
      <ConfigFormSection title="项目信息">
        <div className="responsive-fields gap-3">
          <FormTextField
            form={form}
            name={`projects[${projectIndex}].id`}
            label="项目 ID"
            placeholder="anthropic"
            className="font-mono"
          />
          <FormTextField
            form={form}
            name={`projects[${projectIndex}].label`}
            label="显示名称"
            placeholder="Anthropic"
          />
        </div>
      </ConfigFormSection>

      <EnvProjectVars form={form} projectIndex={projectIndex} />

      <Button type="button" variant="outline" size="sm" onClick={onRemove}>
        <Trash2 className="mr-1 h-4 w-4" />
        删除此项目
      </Button>
    </div>
  );
}

export const EnvProjectsConfigForm = forwardRef<ConfigFormHandle, ConfigFormProps>(function EnvProjectsConfigForm(
  { initialData },
  ref,
) {
  const { form, reset } = useValidatedForm<EnvProjectsFormValues>({
    schema: envProjectsFormSchema,
    defaultValues: { projects: parseEnvProjectsFormData(initialData) },
    mode: "onBlur",
  });

  const { fields, append, remove } = useFormArray(form, "projects");

  const [activeTab, setActiveTab] = useState("0");
  const projects = useFormValue(form, "projects");

  useValidatedConfigFormRef(ref, form, envProjectsFormSchema, (data) => serializeEnvProjectsForm(data.projects), reset);

  const addProject = () => {
    const ids = form.getFieldValue("projects").map((p) => p.id);
    const project = createEmptyEnvProjectDef(ids);
    append(project);
    setActiveTab(String(fields.length));
  };

  const removeProject = (index: number) => {
    remove(index);
    const remaining = form.getFieldValue("projects");
    const selected = Number(activeTab);
    setActiveTab(String(Math.max(0, Math.min(selected > index ? selected - 1 : selected, remaining.length - 1))));
  };

  return (
    <Form form={form}>
      <div className="space-y-4">
        <p className="text-muted-foreground text-sm">变量与凭据归属在此定义；Profile 取值在「Profile 管理」中维护。</p>

        {fields.length === 0 ? (
          <EmptyState
            className="py-6"
            illustration={<DrawerArt className="w-[132px]" />}
            title={STATE_COPY.empty.title}
            description="自定义项目会决定变量与凭据归属，添加一个就开始。"
            quote={STATE_COPY.empty.quote}
            quoteBy={STATE_COPY.empty.quoteBy}
          />
        ) : (
          <Tabs value={activeTab} onValueChange={setActiveTab}>
            <TabsList className="flex h-auto flex-wrap justify-start gap-1">
              {fields.map((project, pi) => {
                const label = projects[pi]?.label;
                const id = projects[pi]?.id;
                return (
                  <TabsTrigger key={project.key} value={String(pi)} className="text-xs sm:text-sm">
                    {label?.trim() || id || "未命名"}
                  </TabsTrigger>
                );
              })}
            </TabsList>
            {fields.map((project, pi) => {
              return (
                <TabsContent key={project.key} value={String(pi)} className="mt-4">
                  <EnvProjectPanel form={form} projectIndex={pi} onRemove={() => removeProject(pi)} />
                </TabsContent>
              );
            })}
          </Tabs>
        )}

        <Button type="button" variant="secondary" onClick={addProject}>
          <Plus className="mr-1 h-4 w-4" />
          添加环境变量项目
        </Button>
      </div>
    </Form>
  );
});
