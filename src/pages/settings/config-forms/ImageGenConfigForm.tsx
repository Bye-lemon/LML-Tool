import { useFormArray, useValidatedForm, useFormValue } from "@/components/ui/form-model";
import { Button } from "@/components/ui/button";
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { FormTextField } from "@/components/ui/form-text-field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Plus, Trash2 } from "@/components/ui/fluent-icons";
import { forwardRef } from "react";

import { ConfigFormSection } from "./ConfigFormSection";
import { imageGenFormSchema, type ImageGenFormValues } from "./schemas";
import { SecretInput } from "./SecretInput";
import { nextUniqueId, parseImageGenFormData, serializeImageGenForm } from "./serialize";
import type { ConfigFormHandle, ConfigFormProps } from "./types";
import { useValidatedConfigFormRef } from "./useValidatedConfigFormRef";

function defaultImageGenServices(data: Record<string, unknown>): ImageGenFormValues {
  const parsed = parseImageGenFormData(data);
  if (parsed.services.length > 0) return parsed;
  const id = nextUniqueId("service", []);
  return {
    active: id,
    services: [
      {
        key: crypto.randomUUID(),
        id,
        label: "OpenAI 官方",
        base_url: "https://api.openai.com/v1",
        api_key: "",
        model: "gpt-image-2",
      },
    ],
  };
}

export const ImageGenConfigForm = forwardRef<ConfigFormHandle, ConfigFormProps>(function ImageGenConfigForm(
  { initialData },
  ref,
) {
  const { form, reset } = useValidatedForm<ImageGenFormValues>({
    schema: imageGenFormSchema,
    defaultValues: defaultImageGenServices(initialData),
    mode: "onBlur",
  });

  const { fields, append, remove } = useFormArray(form, "services");

  useValidatedConfigFormRef(ref, form, imageGenFormSchema, serializeImageGenForm, reset);

  const addService = () => {
    const ids = form.getFieldValue("services").map((s) => s.id);
    const id = nextUniqueId("service", ids);
    append({
      key: crypto.randomUUID(),
      id,
      label: "",
      base_url: "https://api.openai.com/v1",
      api_key: "",
      model: "gpt-image-2",
    });
    const active = form.getFieldValue("active");
    if (!active.trim()) form.setFieldValue("active", id);
  };

  const serviceIds = useFormValue(form, "services")
    .map((s) => s.id.trim())
    .filter(Boolean);

  return (
    <Form form={form}>
      <div className="space-y-4">
        <FormField
          form={form}
          name="active"
          render={({ field }) => (
            <FormItem className="max-w-md">
              <FormLabel>默认服务</FormLabel>
              <Select value={field.value} onValueChange={field.onChange}>
                <FormControl>
                  <SelectTrigger>
                    <SelectValue placeholder="选择默认服务" />
                  </SelectTrigger>
                </FormControl>
                <SelectContent>
                  {serviceIds.map((id) => (
                    <SelectItem key={id} value={id}>
                      {id}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FormDescription>工具页下拉框的默认选中项</FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />

        {fields.map((service, si) => (
          <ConfigFormSection
            key={service.key}
            title={`服务 ${si + 1}`}
            action={
              fields.length > 1 ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    const removedId = form.getFieldValue(`services[${si}].id`);
                    remove(si);
                    if (form.getFieldValue("active") === removedId) {
                      const remaining = form.getFieldValue("services");
                      form.setFieldValue("active", remaining[0]?.id ?? "");
                    }
                  }}
                >
                  <Trash2 className="mr-1 h-4 w-4" />
                  删除服务
                </Button>
              ) : null
            }
          >
            <div className="responsive-fields gap-3">
              <FormTextField form={form} name={`services[${si}].id`} label="服务 ID" placeholder="openai" />
              <FormTextField form={form} name={`services[${si}].label`} label="显示名" placeholder="OpenAI 官方" />
              <FormTextField
                form={form}
                name={`services[${si}].base_url`}
                label="Base URL"
                itemClassName="col-span-full"
                placeholder="https://api.openai.com/v1"
              />
              <FormField
                form={form}
                name={`services[${si}].api_key`}
                render={({ field }) => (
                  <FormItem className="col-span-full">
                    <FormLabel>API Key</FormLabel>
                    <FormControl>
                      <SecretInput
                        fieldLabel="API Key"
                        value={field.value}
                        onChange={field.onChange}
                        onBlur={field.onBlur}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormTextField
                form={form}
                name={`services[${si}].model`}
                label="模型"
                itemClassName="col-span-full"
                placeholder="gpt-image-2"
              />
            </div>
          </ConfigFormSection>
        ))}

        <Button type="button" variant="outline" onClick={addService}>
          <Plus className="mr-1 h-4 w-4" />
          添加服务
        </Button>
      </div>
    </Form>
  );
});
