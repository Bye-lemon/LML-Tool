import { forwardRef } from "react";
import { useForm, useFieldArray } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { ConfigFormSection } from "./ConfigFormSection";
import { nextUniqueId, parseNetworkFormData, serializeNetworkForm } from "./serialize";
import { networkFormSchema, type NetworkFormValues } from "./schemas";
import { useValidatedConfigFormRef } from "./useValidatedConfigFormRef";
import type { ConfigFormHandle, ConfigFormProps } from "./types";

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
              <div className="grid gap-3 sm:grid-cols-2">
                <FormField
                  control={form.control}
                  name={`profiles.${index}.id`}
                  render={({ field: f }) => (
                    <FormItem>
                      <FormLabel>配置 ID</FormLabel>
                      <FormControl>
                        <Input placeholder="dhcp" {...f} />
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
                        <Input placeholder="DHCP" {...f} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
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
                    <FormField
                      control={form.control}
                      name={`profiles.${index}.ip`}
                      render={({ field: f }) => (
                        <FormItem>
                          <FormLabel>IP 地址</FormLabel>
                          <FormControl>
                            <Input placeholder="192.168.1.100" {...f} />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={form.control}
                      name={`profiles.${index}.mask`}
                      render={({ field: f }) => (
                        <FormItem>
                          <FormLabel>子网掩码</FormLabel>
                          <FormControl>
                            <Input placeholder="255.255.255.0" {...f} />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={form.control}
                      name={`profiles.${index}.gateway`}
                      render={({ field: f }) => (
                        <FormItem className="sm:col-span-2">
                          <FormLabel>网关</FormLabel>
                          <FormControl>
                            <Input placeholder="192.168.1.1" {...f} />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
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
                    <FormField
                      control={form.control}
                      name={`profiles.${index}.dns1`}
                      render={({ field: f }) => (
                        <FormItem>
                          <FormLabel>DNS 1</FormLabel>
                          <FormControl>
                            <Input placeholder="8.8.8.8" {...f} />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={form.control}
                      name={`profiles.${index}.dns2`}
                      render={({ field: f }) => (
                        <FormItem>
                          <FormLabel>DNS 2</FormLabel>
                          <FormControl>
                            <Input placeholder="8.8.4.4" {...f} />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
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
