import { useFormArray, useValidatedForm, type FormModel } from "@/components/ui/form-model";
import { Button } from "@/components/ui/button";
import { Form } from "@/components/ui/form";
import { FormTextField } from "@/components/ui/form-text-field";
import { Plus, Trash2 } from "@/components/ui/fluent-icons";
import { forwardRef } from "react";

import { ConfigFormSection } from "./ConfigFormSection";
import { navFormSchema, type NavFormValues } from "./schemas";
import { parseNavFormData, serializeNavForm } from "./serialize";
import type { ConfigFormHandle, ConfigFormProps } from "./types";
import { useValidatedConfigFormRef } from "./useValidatedConfigFormRef";

function defaultNavGroups(data: Record<string, unknown>) {
  const parsed = parseNavFormData(data);
  if (parsed.length > 0) return parsed;
  return [{ key: crypto.randomUUID(), name: "", links: [{ key: crypto.randomUUID(), label: "", url: "" }] }];
}

function NavGroupLinks({ form: control, groupIndex }: { form: FormModel<NavFormValues>; groupIndex: number }) {
  const { fields, append, remove } = useFormArray(control, `groups[${groupIndex}].links`);

  return (
    <div className="@container/nav-links space-y-3">
      <p className="text-sm font-medium">链接</p>
      {fields.map((link, li) => (
        <div
          key={link.key}
          className="grid gap-2 rounded-lg border p-3 @min-[32rem]/nav-links:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
        >
          <FormTextField
            form={control}
            name={`groups[${groupIndex}].links[${li}].label`}
            label="标签"
            labelClassName="text-xs"
            placeholder="GitHub"
          />
          <FormTextField
            form={control}
            name={`groups[${groupIndex}].links[${li}].url`}
            label="URL"
            labelClassName="text-xs"
            placeholder="https://github.com"
          />
          <div className="flex items-end">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              disabled={fields.length <= 1}
              aria-label="删除链接"
              onClick={() => remove(li)}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => append({ key: crypto.randomUUID(), label: "", url: "" })}
      >
        <Plus className="mr-1 h-4 w-4" />
        添加链接
      </Button>
    </div>
  );
}

export const NavConfigForm = forwardRef<ConfigFormHandle, ConfigFormProps>(function NavConfigForm(
  { initialData },
  ref,
) {
  const { form, reset } = useValidatedForm<NavFormValues>({
    schema: navFormSchema,
    defaultValues: { groups: defaultNavGroups(initialData) },
    mode: "onBlur",
  });

  const { fields, append, remove } = useFormArray(form, "groups");

  useValidatedConfigFormRef(ref, form, navFormSchema, (data) => serializeNavForm(data.groups), reset);

  const addGroup = () => {
    append({
      key: crypto.randomUUID(),
      name: "",
      links: [{ key: crypto.randomUUID(), label: "", url: "" }],
    });
  };

  return (
    <Form form={form}>
      <div className="space-y-4">
        {fields.map((group, gi) => (
          <ConfigFormSection
            key={group.key}
            title={`分组 ${gi + 1}`}
            action={
              fields.length > 1 ? (
                <Button type="button" variant="outline" size="sm" onClick={() => remove(gi)}>
                  <Trash2 className="mr-1 h-4 w-4" />
                  删除分组
                </Button>
              ) : null
            }
          >
            <FormTextField form={form} name={`groups[${gi}].name`} label="分组名称" placeholder="常用工具" />
            <NavGroupLinks form={form} groupIndex={gi} />
          </ConfigFormSection>
        ))}
        <Button type="button" variant="outline" onClick={addGroup}>
          <Plus className="mr-1 h-4 w-4" />
          添加分组
        </Button>
      </div>
    </Form>
  );
});
