import { forwardRef, useState } from "react";
import { useForm, useFieldArray, type Control, type UseFormReturn } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { ConfigFormSection } from "./ConfigFormSection";
import { SecretInput } from "./SecretInput";
import { parseEnvFormData, serializeEnvForm } from "./serialize";
import { envFormSchema, type EnvFormValues } from "./schemas";
import { useValidatedConfigFormRef } from "./useValidatedConfigFormRef";
import type { ConfigFormHandle, ConfigFormProps } from "./types";
import { isVarSecret, newProfileId } from "@/lib/envProjects";

function EnvProfileFields({
  control,
  projectIndex,
  profileIndex,
  vars,
  secretVars,
}: {
  control: Control<EnvFormValues>;
  projectIndex: number;
  profileIndex: number;
  vars: string[];
  secretVars: string[];
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {vars.map((varName) => {
        const secret = isVarSecret(varName, secretVars);
        return (
          <FormField
            key={varName}
            control={control}
            name={`projects.${projectIndex}.profiles.${profileIndex}.values.${varName}`}
            render={({ field }) => (
              <FormItem>
                <FormLabel>{varName}</FormLabel>
                <FormControl>
                  {secret ? (
                    <SecretInput value={field.value ?? ""} placeholder="留空=应用时清除" onChange={field.onChange} />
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
              </FormItem>
            )}
          />
        );
      })}
    </div>
  );
}

function EnvProjectProfiles({ form, projectIndex }: { form: UseFormReturn<EnvFormValues>; projectIndex: number }) {
  const { control, getValues } = form;
  const { fields, append, remove } = useFieldArray({
    control,
    name: `projects.${projectIndex}.profiles`,
    keyName: "key",
  });

  const vars = (form.watch(`projects.${projectIndex}.vars`) ?? []).filter(Boolean);
  const secretVars = form.watch(`projects.${projectIndex}.secretVars`) ?? [];
  const label = form.watch(`projects.${projectIndex}.label`);
  const projectId = form.watch(`projects.${projectIndex}.id`);

  const profiles = form.watch(`projects.${projectIndex}.profiles`) ?? [];
  const profileIdOptions = [...new Set(profiles.map((p) => p.id?.trim()).filter(Boolean))];

  const addProfile = () => {
    const profiles = getValues(`projects.${projectIndex}.profiles`);
    const existingIds = profiles.map((p) => p.id);
    const id = newProfileId("env_", existingIds);
    const values = Object.fromEntries(vars.map((v) => [v, ""]));
    append({ key: `profile-${Date.now()}`, id, name: "", values });
  };

  return (
    <div className="space-y-4">
      <div className="bg-muted/20 text-muted-foreground rounded-lg border px-4 py-3 text-sm">
        <div>
          <span className="text-foreground font-medium">{label || projectId}</span>
          {" · "}
          变量：{vars.join("、") || "—"}
        </div>
        <div className="mt-1">凭据管理器：{vars.filter((v) => isVarSecret(v, secretVars)).join("、") || "无"}</div>
        <div className="mt-1 text-xs">项目定义请在「环境变量项目」页编辑。</div>
      </div>

      <div className="bg-muted/20 flex flex-wrap items-center gap-3 rounded-lg border px-4 py-3">
        <FormField
          control={control}
          name={`projects.${projectIndex}.active`}
          render={({ field }) => (
            <FormItem className="flex flex-row items-center gap-3 space-y-0">
              <FormLabel className="shrink-0">记录的 Profile</FormLabel>
              <Select
                value={field.value ? `profile:${field.value}` : "__none__"}
                onValueChange={(value) => field.onChange(value === "__none__" ? "" : value.slice("profile:".length))}
              >
                <FormControl>
                  <SelectTrigger className="w-[220px]">
                    <SelectValue placeholder="（未记录）" />
                  </SelectTrigger>
                </FormControl>
                <SelectContent>
                  <SelectItem value="__none__">（未记录）</SelectItem>
                  {profileIdOptions.map((id) => (
                    <SelectItem key={id} value={`profile:${id}`}>
                      {id}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FormMessage />
            </FormItem>
          )}
        />
      </div>

      {fields.map((profile, pi) => (
        <ConfigFormSection
          key={profile.key}
          title={`Profile ${pi + 1}`}
          action={
            fields.length > 1 ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  if (
                    getValues(`projects.${projectIndex}.active`) ===
                    getValues(`projects.${projectIndex}.profiles.${pi}.id`)
                  )
                    form.setValue(`projects.${projectIndex}.active`, "", { shouldDirty: true });
                  remove(pi);
                }}
              >
                <Trash2 className="mr-1 h-4 w-4" />
                删除
              </Button>
            ) : null
          }
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField
              control={control}
              name={`projects.${projectIndex}.profiles.${pi}.id`}
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Profile ID</FormLabel>
                  <FormControl>
                    <Input
                      placeholder="official"
                      {...field}
                      onChange={(e) => {
                        if (getValues(`projects.${projectIndex}.active`) === field.value)
                          form.setValue(`projects.${projectIndex}.active`, e.target.value, { shouldDirty: true });
                        field.onChange(e);
                      }}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={control}
              name={`projects.${projectIndex}.profiles.${pi}.name`}
              render={({ field }) => (
                <FormItem>
                  <FormLabel>显示名称</FormLabel>
                  <FormControl>
                    <Input placeholder="可选" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>
          <EnvProfileFields
            control={control}
            projectIndex={projectIndex}
            profileIndex={pi}
            vars={vars}
            secretVars={secretVars}
          />
        </ConfigFormSection>
      ))}

      <Button type="button" variant="outline" onClick={addProfile}>
        <Plus className="mr-1 h-4 w-4" />
        添加 Profile
      </Button>
    </div>
  );
}

export const EnvConfigForm = forwardRef<ConfigFormHandle, ConfigFormProps>(function EnvConfigForm(
  { initialData },
  ref,
) {
  const form = useForm<EnvFormValues>({
    resolver: zodResolver(envFormSchema),
    defaultValues: { projects: parseEnvFormData(initialData) },
    mode: "onBlur",
  });

  const { fields } = useFieldArray({ control: form.control, name: "projects", keyName: "key" });

  const [activeTab, setActiveTab] = useState(fields[0]?.id ?? "");

  useValidatedConfigFormRef(ref, form, envFormSchema, (data) => serializeEnvForm(data.projects));

  if (fields.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        尚无环境变量项目。请先在「环境变量项目」中创建项目（或使用默认模板初始化配置）。
      </p>
    );
  }

  const tabValue = activeTab || fields[0]?.id;

  return (
    <Form {...form}>
      <div className="space-y-4">
        <p className="text-muted-foreground text-sm">
          维护各项目 Profile 的环境变量取值；项目列表与变量定义均来自配置文件，可在「环境变量项目」页增删改。
        </p>

        <Tabs value={tabValue} onValueChange={setActiveTab}>
          <TabsList className="flex h-auto flex-wrap justify-start gap-1">
            {fields.map((project, pi) => {
              const label = form.watch(`projects.${pi}.label`);
              const id = form.watch(`projects.${pi}.id`);
              return (
                <TabsTrigger key={project.key} value={id} className="text-xs sm:text-sm">
                  {label || id}
                </TabsTrigger>
              );
            })}
          </TabsList>
          {fields.map((project, pi) => {
            const id = form.watch(`projects.${pi}.id`);
            return (
              <TabsContent key={project.key} value={id} className="mt-4">
                <EnvProjectProfiles form={form} projectIndex={pi} />
              </TabsContent>
            );
          })}
        </Tabs>
      </div>
    </Form>
  );
});
