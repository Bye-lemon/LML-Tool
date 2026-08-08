import { forwardRef } from "react";
import { useForm, useFieldArray } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage, FormDescription } from "@/components/ui/form";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ConfigFormSection } from "./ConfigFormSection";
import { SecretInput } from "./SecretInput";
import { nextUniqueId, parseImageGenFormData, serializeImageGenForm } from "./serialize";
import { imageGenFormSchema, type ImageGenFormValues } from "./schemas";
import { useValidatedConfigFormRef } from "./useValidatedConfigFormRef";
import type { ConfigFormHandle, ConfigFormProps } from "./types";

function defaultImageGenServices(data: Record<string, unknown>): ImageGenFormValues {
  const parsed = parseImageGenFormData(data);
  if (parsed.services.length > 0) return parsed;
  const id = nextUniqueId("service", []);
  return {
    active: id,
    services: [
      {
        key: `service-${Date.now()}`,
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
  const form = useForm<ImageGenFormValues>({
    resolver: zodResolver(imageGenFormSchema),
    defaultValues: defaultImageGenServices(initialData),
    mode: "onBlur",
  });

  const { fields, append, remove } = useFieldArray({
    control: form.control,
    name: "services",
    keyName: "key",
  });

  useValidatedConfigFormRef(ref, form, imageGenFormSchema, serializeImageGenForm);

  const addService = () => {
    const ids = form.getValues("services").map((s) => s.id);
    const id = nextUniqueId("service", ids);
    append({
      key: `service-${Date.now()}`,
      id,
      label: "",
      base_url: "https://api.openai.com/v1",
      api_key: "",
      model: "gpt-image-2",
    });
    const active = form.getValues("active");
    if (!active.trim()) form.setValue("active", id);
  };

  const serviceIds = form
    .watch("services")
    .map((s) => s.id.trim())
    .filter(Boolean);

  return (
    <Form {...form}>
      <div className="space-y-4">
        <FormField
          control={form.control}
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
                    const removedId = form.getValues(`services.${si}.id`);
                    remove(si);
                    if (form.getValues("active") === removedId) {
                      const remaining = form.getValues("services");
                      form.setValue("active", remaining[0]?.id ?? "");
                    }
                  }}
                >
                  <Trash2 className="mr-1 h-4 w-4" />
                  删除服务
                </Button>
              ) : null
            }
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField
                control={form.control}
                name={`services.${si}.id`}
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>服务 ID</FormLabel>
                    <FormControl>
                      <Input placeholder="openai" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name={`services.${si}.label`}
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>显示名</FormLabel>
                    <FormControl>
                      <Input placeholder="OpenAI 官方" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name={`services.${si}.base_url`}
                render={({ field }) => (
                  <FormItem className="sm:col-span-2">
                    <FormLabel>Base URL</FormLabel>
                    <FormControl>
                      <Input placeholder="https://api.openai.com/v1" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name={`services.${si}.api_key`}
                render={({ field }) => (
                  <FormItem className="sm:col-span-2">
                    <FormLabel>API Key</FormLabel>
                    <FormControl>
                      <SecretInput value={field.value} onChange={field.onChange} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name={`services.${si}.model`}
                render={({ field }) => (
                  <FormItem className="sm:col-span-2">
                    <FormLabel>模型</FormLabel>
                    <FormControl>
                      <Input placeholder="gpt-image-2" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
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
