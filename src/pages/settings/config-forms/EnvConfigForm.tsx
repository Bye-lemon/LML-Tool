import { useFormArray, useValidatedForm, useFormValue, type FormModel } from "@/components/ui/form-model";
import { Button } from "@/components/ui/button";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { FormTextField } from "@/components/ui/form-text-field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { isVarSecret, newProfileId } from "@/lib/envProjects";
import { Plus, Trash2 } from "@/components/ui/fluent-icons";
import { EmptyState } from "@/components/layout/EmptyState";
import { SlotArt } from "@/components/layout/state-art";
import { STATE_COPY } from "@/lib/state-copy";
import { Link } from "react-router-dom";
import { forwardRef, useState } from "react";

import { ConfigFormSection } from "./ConfigFormSection";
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
    <div className="responsive-fields gap-3">
      {vars.map((varName) => {
        const secret = isVarSecret(varName, secretVars);
        return (
          <FormField
            key={varName}
            form={control}
            name={`projects[${projectIndex}].profiles[${profileIndex}].values.${varName}`}
            render={({ field }) => (
              <FormItem>
                <FormLabel>{varName}</FormLabel>
                <FormControl>
                  {secret ? (
                    <SecretInput
                      fieldLabel={varName}
                      value={field.value ?? ""}
                      placeholder="留空=应用时清除"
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
              </FormItem>
            )}
          />
        );
      })}
    </div>
  );
}

function EnvProjectProfiles({ form, projectIndex }: { form: FormModel<EnvFormValues>; projectIndex: number }) {
  const control = form;
  const getValues = form.getFieldValue;
  const { fields, append, remove } = useFormArray(control, `projects[${projectIndex}].profiles`);

  const project = useFormValue(control, `projects[${projectIndex}]`);
  const vars = (project?.vars ?? []).filter(Boolean);
  const secretVars = project?.secretVars ?? [];
  const label = project?.label;
  const projectId = project?.id;
  const profiles = project?.profiles ?? [];
  const profileIdOptions = [...new Set(profiles.map((p) => p.id?.trim()).filter(Boolean))];

  const addProfile = () => {
    const profiles = getValues(`projects[${projectIndex}].profiles`);
    const existingIds = profiles.map((p) => p.id);
    const id = newProfileId("env_", existingIds);
    const values = Object.fromEntries(vars.map((v) => [v, ""]));
    append({ key: `profile-${id}`, id, name: "", values });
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
        <div className="mt-1 text-xs">项目定义请在「项目管理」页编辑。</div>
      </div>

      <div className="bg-muted/20 flex flex-wrap items-center gap-3 rounded-lg border px-4 py-3">
        <FormField
          form={control}
          name={`projects[${projectIndex}].active`}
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
                    getValues(`projects[${projectIndex}].active`) ===
                    getValues(`projects[${projectIndex}].profiles[${pi}].id`)
                  )
                    form.setFieldValue(`projects[${projectIndex}].active`, "", { dontUpdateMeta: false });
                  remove(pi);
                }}
              >
                <Trash2 className="mr-1 h-4 w-4" />
                删除
              </Button>
            ) : null
          }
        >
          <div className="responsive-fields gap-3">
            <FormField
              form={control}
              name={`projects[${projectIndex}].profiles[${pi}].id`}
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Profile ID</FormLabel>
                  <FormControl>
                    <Input
                      placeholder="official"
                      {...field}
                      onChange={(e) => {
                        if (getValues(`projects[${projectIndex}].active`) === field.value)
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
            <FormTextField
              form={control}
              name={`projects[${projectIndex}].profiles[${pi}].name`}
              label="显示名称"
              placeholder="可选"
            />
          </div>
          <EnvProfileFields
            form={control}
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
  const { form, reset } = useValidatedForm<EnvFormValues>({
    schema: envFormSchema,
    defaultValues: { projects: parseEnvFormData(initialData) },
    mode: "onBlur",
  });

  const { fields } = useFormArray(form, "projects");
  const projects = useFormValue(form, "projects");

  const [activeTab, setActiveTab] = useState(fields[0]?.id ?? "");

  useValidatedConfigFormRef(ref, form, envFormSchema, (data) => serializeEnvForm(data.projects), reset);

  if (fields.length === 0) {
    return (
      <EmptyState
        className="py-6"
        illustration={<SlotArt className="w-[132px]" />}
        title={STATE_COPY.unconfigured.title}
        description="先在「项目管理」里建一个项目，或点下方「用默认模板创建」。"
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

  const tabValue = activeTab || fields[0]?.id;

  return (
    <Form form={form}>
      <div className="space-y-4">
        <Tabs value={tabValue} onValueChange={setActiveTab}>
          <TabsList className="flex h-auto flex-wrap justify-start gap-1">
            {fields.map((project, pi) => {
              const label = projects[pi]?.label;
              const id = projects[pi]?.id ?? project.id;
              return (
                <TabsTrigger key={project.key} value={id} className="text-xs sm:text-sm">
                  {label || id}
                </TabsTrigger>
              );
            })}
          </TabsList>
          {fields.map((project, pi) => {
            const id = projects[pi]?.id ?? project.id;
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
