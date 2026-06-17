import { forwardRef, useState } from "react";
import { useForm, useFieldArray, type FieldArrayPath, type UseFormReturn } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { ConfigFormSection } from "./ConfigFormSection";
import {
  createEmptyEnvProjectDef,
  parseEnvProjectsFormData,
  serializeEnvProjectsForm,
} from "./serialize";
import { envProjectsFormSchema, type EnvProjectsFormValues } from "./schemas";
import { useValidatedConfigFormRef } from "./useValidatedConfigFormRef";
import type { ConfigFormHandle, ConfigFormProps } from "./types";
import { isSecretEnvVar, suggestSecretVars } from "@/lib/envProjects";

function EnvProjectVars({
  form,
  projectIndex,
}: {
  form: UseFormReturn<EnvProjectsFormValues>;
  projectIndex: number;
}) {
  const { control, getValues, setValue } = form;
  const { fields, remove } = useFieldArray({
    control,
    name: `projects.${projectIndex}.vars` as FieldArrayPath<EnvProjectsFormValues>,
  });

  const secretVars = form.watch(`projects.${projectIndex}.secretVars`) ?? [];

  const updateVarName = (varIndex: number, value: string) => {
    const vars = [...getValues(`projects.${projectIndex}.vars`)];
    const prevName = vars[varIndex]?.trim().toUpperCase() ?? "";
    const nextName = value.trim().toUpperCase();
    vars[varIndex] = nextName;
    let nextSecrets = [...(getValues(`projects.${projectIndex}.secretVars`) ?? [])];
    if (prevName && nextSecrets.includes(prevName)) {
      nextSecrets = nextSecrets.filter((v) => v !== prevName);
      if (nextName) nextSecrets.push(nextName);
    }
    setValue(`projects.${projectIndex}.vars`, vars, { shouldDirty: true });
    setValue(`projects.${projectIndex}.secretVars`, nextSecrets, { shouldDirty: true });
  };

  const removeVar = (varIndex: number) => {
    if (fields.length <= 1) return;
    const vars = getValues(`projects.${projectIndex}.vars`);
    const removed = vars[varIndex]?.trim().toUpperCase() ?? "";
    const nextSecrets = (getValues(`projects.${projectIndex}.secretVars`) ?? []).filter((v) => v !== removed);
    remove(varIndex);
    setValue(`projects.${projectIndex}.secretVars`, nextSecrets, { shouldDirty: true });
  };

  const toggleSecret = (varName: string, enabled: boolean) => {
    const name = varName.trim().toUpperCase();
    if (!name) return;
    const vars = getValues(`projects.${projectIndex}.vars`).map((v) => v.trim().toUpperCase()).filter(Boolean);
    let nextSecrets = secretVars.length > 0 ? [...secretVars] : suggestSecretVars(vars);
    if (enabled) {
      if (!nextSecrets.includes(name)) nextSecrets.push(name);
    } else {
      nextSecrets = nextSecrets.filter((v) => v !== name);
    }
    setValue(`projects.${projectIndex}.secretVars`, nextSecrets, { shouldDirty: true });
  };

  const applySuggestedSecrets = () => {
    const vars = getValues(`projects.${projectIndex}.vars`).map((v) => v.trim().toUpperCase()).filter(Boolean);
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
        {fields.map((field, vi) => {
          const varName = form.watch(`projects.${projectIndex}.vars.${vi}`) ?? "";
          const normalized = varName.trim().toUpperCase();
          const secret =
            secretVars.length > 0 ? secretVars.includes(normalized) : isSecretEnvVar(normalized);
          return (
            <div
              key={field.id}
              className="flex flex-col gap-2 rounded-lg border p-3 sm:flex-row sm:items-center"
            >
              <FormField
                control={control}
                name={`projects.${projectIndex}.vars.${vi}`}
                render={({ field }) => (
                  <FormItem className="sm:flex-1">
                    <FormControl>
                      <Input
                        value={field.value}
                        placeholder="MY_API_KEY"
                        className="font-mono"
                        onChange={(e) => updateVarName(vi, e.target.value)}
                        onBlur={field.onBlur}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <label className="flex shrink-0 items-center gap-2 text-sm">
                <Switch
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
                disabled={fields.length <= 1}
                aria-label="删除变量"
                onClick={() => removeVar(vi)}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          );
        })}
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          const vars = [...getValues(`projects.${projectIndex}.vars`)];
          setValue(`projects.${projectIndex}.vars`, [...vars, ""], { shouldDirty: true });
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
  onIdChange,
}: {
  form: UseFormReturn<EnvProjectsFormValues>;
  projectIndex: number;
  onRemove: () => void;
  onIdChange: (oldId: string, newId: string) => void;
}) {
  const oldId = form.watch(`projects.${projectIndex}.id`);

  return (
    <div className="space-y-4">
      <ConfigFormSection
        title="项目信息"
        hint="保存后合并进 config.toml；各 Profile 的值请在「环境变量」页维护。"
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField
            control={form.control}
            name={`projects.${projectIndex}.id`}
            render={({ field }) => (
              <FormItem>
                <FormLabel>项目 ID</FormLabel>
                <FormControl>
                  <Input
                    placeholder="anthropic"
                    className="font-mono"
                    {...field}
                    onChange={(e) => {
                      field.onChange(e);
                      onIdChange(oldId, e.target.value);
                    }}
                  />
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

export const EnvProjectsConfigForm = forwardRef<ConfigFormHandle, ConfigFormProps>(
  function EnvProjectsConfigForm({ initialData }, ref) {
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

    const [activeTab, setActiveTab] = useState(fields[0]?.id ?? "__new__");

    useValidatedConfigFormRef(ref, form, envProjectsFormSchema, (data) => serializeEnvProjectsForm(data.projects));

    const addProject = () => {
      const ids = form.getValues("projects").map((p) => p.id);
      const project = createEmptyEnvProjectDef(ids);
      append(project);
      setActiveTab(project.id);
    };

    const removeProject = (index: number) => {
      const removedId = form.getValues(`projects.${index}.id`);
      remove(index);
      const remaining = form.getValues("projects");
      if (activeTab === removedId) {
        setActiveTab(remaining[0]?.id ?? "__new__");
      }
    };

    return (
      <Form {...form}>
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            在此定义自定义环境变量项目：包含哪些变量、哪些存入凭据管理器。Profile 具体取值请前往「环境变量」配置页。
          </p>

          {fields.length === 0 ? (
            <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
              尚无自定义项目。点击下方按钮创建第一个。
            </div>
          ) : (
            <Tabs value={activeTab} onValueChange={setActiveTab}>
              <TabsList className="flex h-auto flex-wrap justify-start gap-1">
                {fields.map((project, pi) => {
                  const label = form.watch(`projects.${pi}.label`);
                  const id = form.watch(`projects.${pi}.id`);
                  return (
                    <TabsTrigger key={project.key} value={id} className="text-xs sm:text-sm">
                      {label?.trim() || id || "未命名"}
                    </TabsTrigger>
                  );
                })}
              </TabsList>
              {fields.map((project, pi) => {
                const id = form.watch(`projects.${pi}.id`);
                return (
                  <TabsContent key={project.key} value={id} className="mt-4">
                    <EnvProjectPanel
                      form={form}
                      projectIndex={pi}
                      onRemove={() => removeProject(pi)}
                      onIdChange={(prevId, nextId) => {
                        if (activeTab === prevId) setActiveTab(nextId);
                      }}
                    />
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
  },
);
