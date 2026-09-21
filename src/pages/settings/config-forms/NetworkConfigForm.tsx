import { Button } from "@/components/ui/button";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { FormTextField } from "@/components/ui/form-text-field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { zodResolver } from "@hookform/resolvers/zod";
import { Plus, Trash2 } from "lucide-react";
import { forwardRef } from "react";
import { useFieldArray, useForm } from "react-hook-form";
import { ConfigFormSection } from "./ConfigFormSection";
import { networkFormSchema, type NetworkFormValues } from "./schemas";
import { nextUniqueId, parseNetworkFormData, serializeNetworkForm } from "./serialize";
import type { ConfigFormHandle, ConfigFormProps } from "./types";
import { useValidatedConfigFormRef } from "./useValidatedConfigFormRef";

function defaultNetworkProfiles(data: Record<string, unknown>) {
  const parsed = parseNetworkFormData(data);
  if (parsed.length > 0) return parsed;
  const id = nextUniqueId("profile", []);
  return [
    {
      key: `net-${Date.now()}`,
      id,
      name: "",
      mode: "dhcp" as const,
      ip: "",
      mask: "",
      gateway: "",
      dnsMode: "auto" as const,
      dns1: "",
      dns2: "",
    },
  ];
}

export const NetworkConfigForm = forwardRef<ConfigFormHandle, ConfigFormProps>(function NetworkConfigForm(
  { initialData },
  ref,
) {
  const form = useForm<NetworkFormValues>({
    resolver: zodResolver(networkFormSchema),
    defaultValues: { profiles: defaultNetworkProfiles(initialData) },
    mode: "onBlur",
  });

  const { fields, append, remove } = useFieldArray({ control: form.control, name: "profiles", keyName: "key" });

  useValidatedConfigFormRef(ref, form, networkFormSchema, (data) => serializeNetworkForm(data.profiles));

  const addProfile = () => {
    const ids = form.getValues("profiles").map((p) => p.id);
    const id = nextUniqueId("profile", ids);
    append({
      key: `net-${Date.now()}`,
      id,
      name: "",
      mode: "dhcp",
      ip: "",
      mask: "",
      gateway: "",
      dnsMode: "auto",
      dns1: "",
      dns2: "",
    });
  };

  return (
    <Form {...form}>
      <div className="space-y-4">
        {fields.map((field, index) => {
          const mode = form.watch(`profiles.${index}.mode`);
          const dnsMode = form.watch(`profiles.${index}.dnsMode`);
          return (
            <ConfigFormSection
              key={field.key}
              title={`网络配置 ${index + 1}`}
              action={
                fields.length > 1 ? (
                  <Button type="button" variant="outline" size="sm" onClick={() => remove(index)}>
                    <Trash2 className="mr-1 h-4 w-4" />
                    删除
                  </Button>
                ) : null
              }
            >
              <div className="responsive-fields gap-3">
                <FormTextField
                  control={form.control}
                  name={`profiles.${index}.id`}
                  label="配置 ID"
                  placeholder="dhcp"
                />
                <FormTextField
                  control={form.control}
                  name={`profiles.${index}.name`}
                  label="显示名称"
                  placeholder="DHCP"
                />
                <FormField
                  control={form.control}
                  name={`profiles.${index}.mode`}
                  render={({ field: f }) => (
                    <FormItem>
                      <FormLabel>模式</FormLabel>
                      <Select value={f.value} onValueChange={f.onChange}>
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          <SelectItem value="dhcp">DHCP</SelectItem>
                          <SelectItem value="static">静态 IP</SelectItem>
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                {mode === "static" ? (
                  <>
                    <FormTextField
                      control={form.control}
                      name={`profiles.${index}.ip`}
                      label="IP 地址"
                      placeholder="192.168.1.100"
                    />
                    <FormTextField
                      control={form.control}
                      name={`profiles.${index}.mask`}
                      label="子网掩码"
                      placeholder="255.255.255.0"
                    />
                    <FormTextField
                      control={form.control}
                      name={`profiles.${index}.gateway`}
                      label="网关"
                      itemClassName="col-span-full"
                      placeholder="192.168.1.1"
                    />
                  </>
                ) : null}
                <FormField
                  control={form.control}
                  name={`profiles.${index}.dnsMode`}
                  render={({ field: f }) => (
                    <FormItem>
                      <FormLabel>DNS</FormLabel>
                      <Select value={f.value} onValueChange={f.onChange}>
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          <SelectItem value="auto">自动</SelectItem>
                          <SelectItem value="manual">手动</SelectItem>
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                {dnsMode === "manual" ? (
                  <>
                    <FormTextField
                      control={form.control}
                      name={`profiles.${index}.dns1`}
                      label="DNS 1"
                      placeholder="8.8.8.8"
                    />
                    <FormTextField
                      control={form.control}
                      name={`profiles.${index}.dns2`}
                      label="DNS 2"
                      placeholder="8.8.4.4"
                    />
                  </>
                ) : null}
              </div>
            </ConfigFormSection>
          );
        })}
        <Button type="button" variant="outline" onClick={addProfile}>
          <Plus className="mr-1 h-4 w-4" />
          添加网络配置
        </Button>
      </div>
    </Form>
  );
});
