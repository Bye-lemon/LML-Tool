import { forwardRef, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useForm, useFieldArray, type UseFormReturn } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { ConfigFormSection } from "./ConfigFormSection";
import { createEmptyEnvProjectDef, parseEnvProjectsFormData, serializeEnvProjectsForm } from "./serialize";
import { envProjectsFormSchema, type EnvProjectsFormValues } from "./schemas";
import { useValidatedConfigFormRef } from "./useValidatedConfigFormRef";
import type { ConfigFormHandle, ConfigFormProps } from "./types";
import { suggestSecretVars } from "@/lib/envProjects";
import { DURATION, EASE } from "@/lib/motion-tokens";

function createRowKey() {
  return globalThis.crypto?.randomUUID?.() ?? `row-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function EnvProjectVars({ form, projectIndex }: { form: UseFormReturn<EnvProjectsFormValues>; projectIndex: number }) {
  const { getValues, setValue } = form;
  const rowKeysRef = useRef<string[]>([]);
  const focusedVar = useRef<{ name: string; secret: boolean } | null>(null);
  const reduceMotion = useReducedMotion();

  const vars = form.watch(`projects.${projectIndex}.vars`) ?? [];
  const secretVars = form.watch(`projects.${projectIndex}.secretVars`) ?? [];

  const rowKeys = rowKeysRef.current;
  while (rowKeys.length < vars.length) rowKeys.push(createRowKey());
  while (rowKeys.length > vars.length) rowKeys.pop();

  const setVarValue = (varIndex: number, value: string) => {
    setValue(`projects.${projectIndex}.vars.${varIndex}`, value, { shouldDirty: true });
  };

  const normalizeVarOnBlur = (varIndex: number, rawValue: string) => {
    const normalized = rawValue.trim().toUpperCase();
    const stored = getValues(`projects.${projectIndex}.vars.${varIndex}`) ?? "";
    const prevNormalized = focusedVar.current?.name ?? stored.trim().toUpperCase();

    if (normalized !== stored) {
      setVarValue(varIndex, normalized);
    }

    if (prevNormalized && prevNormalized !== normalized) {
      let nextSecrets = [...(getValues(`projects.${projectIndex}.secretVars`) ?? [])];
      if (focusedVar.current?.secret || nextSecrets.includes(prevNormalized)) {
        nextSecrets = nextSecrets.filter((v) => v !== prevNormalized);
        if (normalized) nextSecrets.push(normalized);
      }
      setValue(`projects.${projectIndex}.secretVars`, nextSecrets, { shouldDirty: true });
    }
    focusedVar.current = null;
  };

  const removeVar = (varIndex: number) => {
    if (vars.length <= 1) return;
    const removed = vars[varIndex]?.trim().toUpperCase() ?? "";
    const nextSecrets = (getValues(`projects.${projectIndex}.secretVars`) ?? []).filter((v) => v !== removed);
    const nextVars = vars.filter((_, i) => i !== varIndex);
    rowKeysRef.current = rowKeysRef.current.filter((_, i) => i !== varIndex);
    setValue(`projects.${projectIndex}.vars`, nextVars, { shouldDirty: true });
    setValue(
      `projects.${projectIndex}.originalVars`,
      (getValues(`projects.${projectIndex}.originalVars`) ?? []).filter((_, i) => i !== varIndex),
      { shouldDirty: true },
    );
    setValue(`projects.${projectIndex}.secretVars`, nextSecrets, { shouldDirty: true });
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
    setValue(`projects.${projectIndex}.secretVars`, nextSecrets, { shouldDirty: true });
  };

  const applySuggestedSecrets = () => {
    const vars = getValues(`projects.${projectIndex}.vars`)
      .map((v) => v.trim().toUpperCase())
      .filter(Boolean);
    setValue(`projects.${projectIndex}.secretVars`, suggestSecretVars(vars), { shouldDirty: true });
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
                <div className="sm:flex-1">
                  <Input
                    value={varName ?? ""}
                    placeholder="MY_API_KEY"
                    className="font-mono"
                    aria-label={`变量名 ${vi + 1}`}
                    onFocus={() => {
                      focusedVar.current = { name: normalized, secret };
                    }}
                    onChange={(e) => setVarValue(vi, e.target.value)}
                    onBlur={(e) => normalizeVarOnBlur(vi, e.target.value)}
                  />
                  {form.formState.errors.projects?.[projectIndex]?.vars?.[vi]?.message && (
                    <p className="text-destructive text-sm" role="alert">
                      {form.formState.errors.projects[projectIndex]?.vars?.[vi]?.message}
                    </p>
                  )}
                </div>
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
          rowKeysRef.current.push(createRowKey());
          setValue(`projects.${projectIndex}.vars`, [...vars, ""], { shouldDirty: true });
          setValue(
            `projects.${projectIndex}.originalVars`,
            [...(getValues(`projects.${projectIndex}.originalVars`) ?? vars.map(() => "")), ""],
            { shouldDirty: true },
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
  form: UseFormReturn<EnvProjectsFormValues>;
  projectIndex: number;
  onRemove: () => void;
}) {
  return (
    <div className="space-y-4">
      <ConfigFormSection title="项目信息" hint="保存后合并进 config.toml；各 Profile 的值请在「环境变量」页维护。">
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField
            control={form.control}
            name={`projects.${projectIndex}.id`}
            render={({ field }) => (
              <FormItem>
                <FormLabel>项目 ID</FormLabel>
                <FormControl>
                  <Input placeholder="anthropic" className="font-mono" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name={`projects.${projectIndex}.label`}
            render={({ field }) => (
              <FormItem>
                <FormLabel>显示名称</FormLabel>
                <FormControl>
                  <Input placeholder="Anthropic" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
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
  const form = useForm<EnvProjectsFormValues>({
    resolver: zodResolver(envProjectsFormSchema),
    defaultValues: { projects: parseEnvProjectsFormData(initialData) },
    mode: "onBlur",
  });

  const { fields, append, remove } = useFieldArray({
    control: form.control,
    name: "projects",
    keyName: "key",
  });

  const [activeTab, setActiveTab] = useState("0");

  useValidatedConfigFormRef(ref, form, envProjectsFormSchema, (data) => serializeEnvProjectsForm(data.projects));

  const addProject = () => {
    const ids = form.getValues("projects").map((p) => p.id);
    const project = createEmptyEnvProjectDef(ids);
    append(project);
    setActiveTab(String(fields.length));
  };

  const removeProject = (index: number) => {
    remove(index);
    const remaining = form.getValues("projects");
    const selected = Number(activeTab);
    setActiveTab(String(Math.max(0, Math.min(selected > index ? selected - 1 : selected, remaining.length - 1))));
  };

  return (
    <Form {...form}>
      <div className="space-y-4">
        <p className="text-muted-foreground text-sm">
          在此定义自定义环境变量项目：包含哪些变量、哪些存入凭据管理器。Profile 具体取值请前往「环境变量」配置页。
        </p>

        {fields.length === 0 ? (
          <div className="text-muted-foreground rounded-lg border border-dashed p-8 text-center text-sm">
            尚无自定义项目。点击下方按钮创建第一个。
          </div>
        ) : (
          <Tabs value={activeTab} onValueChange={setActiveTab}>
            <TabsList className="flex h-auto flex-wrap justify-start gap-1">
              {fields.map((project, pi) => {
                const label = form.watch(`projects.${pi}.label`);
                const id = form.watch(`projects.${pi}.id`);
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
