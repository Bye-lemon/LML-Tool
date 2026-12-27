import { useFormArray, useValidatedForm, useFormValue } from "@/components/ui/form-model";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { FormTextField } from "@/components/ui/form-text-field";
import { Check, Copy, Trash2 } from "@/components/ui/fluent-icons";
import { forwardRef, useState } from "react";

import {
  ConfigDetailHeader,
  ConfigFieldGroup,
  ConfigWorkbenchShell,
  type ConfigWorkbenchItem,
} from "./ConfigWorkbenchShell";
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
  { initialData, onDirtyChange },
  ref,
) {
  const { form, reset } = useValidatedForm<ImageGenFormValues>({
    schema: imageGenFormSchema,
    defaultValues: defaultImageGenServices(initialData),
    mode: "onBlur",
  });

  const { fields, append, remove } = useFormArray(form, "services");
  const services = useFormValue(form, "services");
  const activeId = useFormValue(form, "active");
  const [selectedIndex, setSelectedIndex] = useState(0);

  useValidatedConfigFormRef(ref, form, imageGenFormSchema, serializeImageGenForm, reset, onDirtyChange);

  const safeIndex = fields.length > 0 ? Math.min(Math.max(selectedIndex, 0), fields.length - 1) : 0;
  const activeField = fields[safeIndex];
  const current = services[safeIndex];
  const isDefault = Boolean(current?.id?.trim()) && activeId === current?.id;

  const items: ConfigWorkbenchItem[] = fields.map((field, index) => {
    const s = services[index] ?? field;
    const isDef = Boolean(s.id?.trim()) && activeId === s.id;
    return {
      key: field.key,
      title: s.label?.trim() || s.id?.trim() || `服务 ${index + 1}`,
      subtitle: s.model?.trim() || s.id || undefined,
      badge: isDef ? "默认" : undefined,
      badgeVariant: "success",
      searchText: `${s.id} ${s.label} ${s.model} ${s.base_url}`,
    };
  });

  const addService = () => {
    const ids = form.getFieldValue("services").map((s) => s.id);
    const id = nextUniqueId("service", ids);
    const nextIdx = fields.length;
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
    setSelectedIndex(nextIdx);
  };

  const duplicateService = (index: number) => {
    const source = form.getFieldValue(`services[${index}]`);
    const ids = form.getFieldValue("services").map((s) => s.id);
    const id = nextUniqueId(source.id || "service", ids);
    const nextIdx = fields.length;
    append({
      ...source,
      key: crypto.randomUUID(),
      id,
      label: source.label ? `${source.label}（副本）` : "",
    });
    setSelectedIndex(nextIdx);
  };

  const removeService = (index: number) => {
    const removedId = form.getFieldValue(`services[${index}].id`);
    remove(index);
    if (form.getFieldValue("active") === removedId) {
      const remaining = form.getFieldValue("services");
      form.setFieldValue("active", remaining[0]?.id ?? "");
    }
    setSelectedIndex((prev) => Math.max(0, Math.min(prev > index ? prev - 1 : prev, fields.length - 2)));
  };

  return (
    <Form form={form}>
      <ConfigWorkbenchShell
        listLabel="图像生成服务列表"
        items={items}
        selectedIndex={safeIndex}
        onSelect={setSelectedIndex}
        addLabel="添加服务"
        onAdd={addService}
        detailAriaLabel={`服务 ${safeIndex + 1}`}
        detail={
          activeField ? (
            <div key={activeField.key} className="space-y-5">
              <ConfigDetailHeader
                title={current?.label?.trim() || current?.id?.trim() || `服务 ${safeIndex + 1}`}
                subtitle={<span className="font-mono">{current?.id || "—"}</span>}
                badge={isDefault ? <Badge variant="success">默认服务</Badge> : undefined}
                actions={
                  <>
                    {!isDefault && current?.id?.trim() ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => form.setFieldValue("active", current.id, { dontUpdateMeta: false })}
                      >
                        <Check className="mr-1 h-4 w-4" />
                        设为默认
                      </Button>
                    ) : null}
                    <Button type="button" variant="ghost" size="sm" onClick={() => duplicateService(safeIndex)}>
                      <Copy className="mr-1 h-4 w-4" />
                      复制
                    </Button>
                    {fields.length > 1 ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="text-destructive hover:bg-destructive-surface hover:text-destructive"
                        onClick={() => removeService(safeIndex)}
                      >
                        <Trash2 className="mr-1 h-4 w-4" />
                        删除服务
                      </Button>
                    ) : null}
                  </>
                }
              />

              <ConfigFieldGroup title="基本信息">
                <div className="grid gap-3 @min-[34rem]/config:grid-cols-2">
                  <FormTextField
                    form={form}
                    name={`services[${safeIndex}].label`}
                    label="显示名"
                    placeholder="OpenAI 官方"
                  />
                  <FormTextField
                    form={form}
                    name={`services[${safeIndex}].id`}
                    label="服务 ID"
                    placeholder="openai"
                    className="font-mono"
                  />
                </div>
              </ConfigFieldGroup>

              <ConfigFieldGroup title="接口与模型">
                <div className="space-y-3">
                  <FormTextField
                    form={form}
                    name={`services[${safeIndex}].base_url`}
                    label="Base URL"
                    placeholder="https://api.openai.com/v1"
                    className="font-mono"
                  />
                  <FormField
                    form={form}
                    name={`services[${safeIndex}].api_key`}
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>API Key</FormLabel>
                        <FormControl>
                          <SecretInput
                            fieldLabel="API Key"
                            value={field.value}
                            onChange={field.onChange}
                            onBlur={field.onBlur}
                            className="font-mono"
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormTextField
                    form={form}
                    name={`services[${safeIndex}].model`}
                    label="模型"
                    placeholder="gpt-image-2"
                    className="font-mono"
                  />
                </div>
              </ConfigFieldGroup>
            </div>
          ) : null
        }
      />
    </Form>
  );
});
