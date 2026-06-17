import { forwardRef } from "react";
import { useForm, useFieldArray, type Control } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { ConfigFormSection } from "./ConfigFormSection";
import { SecretInput } from "./SecretInput";
import { nextUniqueId, parseEc2FormData, serializeEc2Form } from "./serialize";
import { ec2FormSchema, type Ec2FormValues } from "./schemas";
import { useValidatedConfigFormRef } from "./useValidatedConfigFormRef";
import type { ConfigFormHandle, ConfigFormProps } from "./types";

function defaultEc2Tenants(data: Record<string, unknown>) {
  const parsed = parseEc2FormData(data);
  if (parsed.length > 0) return parsed;
  const id = nextUniqueId("tenant", []);
  return [
    {
      key: `tenant-${Date.now()}`,
      id,
      awsAlias: "",
      region: "us-east-1",
      accessKeyId: "",
      secretAccessKey: "",
      sessionToken: "",
      machines: [{ key: `m-${Date.now()}`, machineKey: "", id: "", alias: "" }],
    },
  ];
}

function TenantMachines({ control, tenantIndex }: { control: Control<Ec2FormValues>; tenantIndex: number }) {
  const { fields, append, remove } = useFieldArray({
    control,
    name: `tenants.${tenantIndex}.machines`,
    keyName: "key",
  });

  return (
    <div className="space-y-3 pt-2">
      <p className="text-sm font-medium">机器映射</p>
      {fields.map((machine, mi) => (
        <div key={machine.key} className="grid gap-2 rounded-lg border p-3 sm:grid-cols-3">
          <FormField
            control={control}
            name={`tenants.${tenantIndex}.machines.${mi}.machineKey`}
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs">键名</FormLabel>
                <FormControl>
                  <Input placeholder="web" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={control}
            name={`tenants.${tenantIndex}.machines.${mi}.id`}
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs">实例 ID</FormLabel>
                <FormControl>
                  <Input placeholder="i-0123456789abcdef0" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <div className="flex gap-2">
            <FormField
              control={control}
              name={`tenants.${tenantIndex}.machines.${mi}.alias`}
              render={({ field }) => (
                <FormItem className="flex-1">
                  <FormLabel className="text-xs">别名</FormLabel>
                  <FormControl>
                    <Input placeholder="生产 Web" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <div className="flex items-end">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                disabled={fields.length <= 1}
                aria-label="删除机器"
                onClick={() => remove(mi)}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => append({ key: `m-${Date.now()}`, machineKey: "", id: "", alias: "" })}
      >
        <Plus className="mr-1 h-4 w-4" />
        添加机器
      </Button>
    </div>
  );
}

export const Ec2ConfigForm = forwardRef<ConfigFormHandle, ConfigFormProps>(function Ec2ConfigForm(
  { initialData },
  ref,
) {
  const form = useForm<Ec2FormValues>({
    resolver: zodResolver(ec2FormSchema),
    defaultValues: { tenants: defaultEc2Tenants(initialData) },
    mode: "onBlur",
  });

  const { fields, append, remove } = useFieldArray({ control: form.control, name: "tenants", keyName: "key" });

  useValidatedConfigFormRef(ref, form, ec2FormSchema, (data) => serializeEc2Form(data.tenants));

  const addTenant = () => {
    const ids = form.getValues("tenants").map((t) => t.id);
    const id = nextUniqueId("tenant", ids);
    append({
      key: `tenant-${Date.now()}`,
      id,
      awsAlias: "",
      region: "us-east-1",
      accessKeyId: "",
      secretAccessKey: "",
      sessionToken: "",
      machines: [{ key: `m-${Date.now()}`, machineKey: "", id: "", alias: "" }],
    });
  };

  return (
    <Form {...form}>
      <div className="space-y-4">
        {fields.map((tenant, ti) => (
          <ConfigFormSection
            key={tenant.key}
            title={`租户 ${ti + 1}`}
            action={
              fields.length > 1 ? (
                <Button type="button" variant="outline" size="sm" onClick={() => remove(ti)}>
                  <Trash2 className="mr-1 h-4 w-4" />
                  删除租户
                </Button>
              ) : null
            }
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField
                control={form.control}
                name={`tenants.${ti}.id`}
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>租户 ID</FormLabel>
                    <FormControl>
                      <Input placeholder="default" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name={`tenants.${ti}.awsAlias`}
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>AWS 别名</FormLabel>
                    <FormControl>
                      <Input placeholder="my-aws" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name={`tenants.${ti}.region`}
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>区域</FormLabel>
                    <FormControl>
                      <Input placeholder="us-east-1" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name={`tenants.${ti}.accessKeyId`}
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Access Key ID</FormLabel>
                    <FormControl>
                      <Input autoComplete="off" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name={`tenants.${ti}.secretAccessKey`}
                render={({ field }) => (
                  <FormItem className="sm:col-span-2">
                    <FormLabel>Secret Access Key</FormLabel>
                    <FormControl>
                      <SecretInput value={field.value} onChange={field.onChange} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name={`tenants.${ti}.sessionToken`}
                render={({ field }) => (
                  <FormItem className="sm:col-span-2">
                    <FormLabel>Session Token（可选）</FormLabel>
                    <FormControl>
                      <SecretInput value={field.value} onChange={field.onChange} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
            <TenantMachines control={form.control} tenantIndex={ti} />
          </ConfigFormSection>
        ))}
        <Button type="button" variant="outline" onClick={addTenant}>
          <Plus className="mr-1 h-4 w-4" />
          添加租户
        </Button>
      </div>
    </Form>
  );
});
