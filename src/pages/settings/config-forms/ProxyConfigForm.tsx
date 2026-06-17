import { forwardRef } from "react";
import { useForm, useFieldArray } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { ConfigFormSection } from "./ConfigFormSection";
import { nextUniqueId, parseProxyFormData, serializeProxyForm } from "./serialize";
import { proxyFormSchema, type ProxyFormValues } from "./schemas";
import { useValidatedConfigFormRef } from "./useValidatedConfigFormRef";
import type { ConfigFormHandle, ConfigFormProps } from "./types";

export const ProxyConfigForm = forwardRef<ConfigFormHandle, ConfigFormProps>(function ProxyConfigForm(
  { initialData },
  ref,
) {
  const form = useForm<ProxyFormValues>({
    resolver: zodResolver(proxyFormSchema),
    defaultValues: { profiles: parseProxyFormData(initialData) },
    mode: "onBlur",
  });

  const { fields, append, remove } = useFieldArray({ control: form.control, name: "profiles", keyName: "key" });

  useValidatedConfigFormRef(ref, form, proxyFormSchema, (data) => serializeProxyForm(data.profiles));

  const addProfile = () => {
    const ids = form.getValues("profiles").map((p) => p.id);
    const id = nextUniqueId("profile", ids);
    append({ key: `proxy-${Date.now()}`, id, name: "", server: "", bypass: "", bypass_local: true });
  };

  return (
    <Form {...form}>
      <div className="space-y-4">
        {fields.map((field, index) => (
          <ConfigFormSection
            key={field.key}
            title={`代理配置 ${index + 1}`}
            action={
              fields.length > 1 ? (
                <Button type="button" variant="outline" size="sm" onClick={() => remove(index)}>
                  <Trash2 className="mr-1 h-4 w-4" />
                  删除
                </Button>
              ) : null
            }
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField
                control={form.control}
                name={`profiles.${index}.id`}
                render={({ field: f }) => (
                  <FormItem>
                    <FormLabel>配置 ID</FormLabel>
                    <FormControl>
                      <Input placeholder="clash" {...f} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name={`profiles.${index}.name`}
                render={({ field: f }) => (
                  <FormItem>
                    <FormLabel>显示名称</FormLabel>
                    <FormControl>
                      <Input placeholder="Clash" {...f} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name={`profiles.${index}.server`}
                render={({ field: f }) => (
                  <FormItem className="sm:col-span-2">
                    <FormLabel>代理服务器</FormLabel>
                    <FormControl>
                      <Input placeholder="127.0.0.1:7890" {...f} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name={`profiles.${index}.bypass`}
                render={({ field: f }) => (
                  <FormItem className="sm:col-span-2">
                    <FormLabel>绕过列表</FormLabel>
                    <FormControl>
                      <Input placeholder="localhost;127.*;10.*" {...f} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name={`profiles.${index}.bypass_local`}
                render={({ field: f }) => (
                  <FormItem className="flex flex-row items-center gap-2 sm:col-span-2">
                    <FormControl>
                      <Switch checked={f.value} onCheckedChange={f.onChange} />
                    </FormControl>
                    <FormLabel className="!mt-0 font-normal">本地(Intranet)地址不走代理</FormLabel>
                  </FormItem>
                )}
              />
            </div>
          </ConfigFormSection>
        ))}
        <Button type="button" variant="outline" onClick={addProfile}>
          <Plus className="mr-1 h-4 w-4" />
          添加代理配置
        </Button>
      </div>
    </Form>
  );
});
