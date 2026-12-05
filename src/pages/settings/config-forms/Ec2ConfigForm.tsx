import { useFormArray, useValidatedForm, type FormModel } from "@/components/ui/form-model";
import { Button } from "@/components/ui/button";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { FormTextField } from "@/components/ui/form-text-field";
import { Plus, Trash2 } from "@/components/ui/fluent-icons";
import { forwardRef } from "react";

import { ConfigFormSection } from "./ConfigFormSection";
import { ec2FormSchema, type Ec2FormValues } from "./schemas";
import { SecretInput } from "./SecretInput";
import { nextUniqueId, parseEc2FormData, serializeEc2Form } from "./serialize";
import type { ConfigFormHandle, ConfigFormProps } from "./types";
import { useValidatedConfigFormRef } from "./useValidatedConfigFormRef";

function defaultEc2Tenants(data: Record<string, unknown>) {
  const parsed = parseEc2FormData(data);
  if (parsed.length > 0) return parsed;
  const id = nextUniqueId("tenant", []);
  return [
    {
      key: crypto.randomUUID(),
      id,
      awsAlias: "",
      region: "us-east-1",
      accessKeyId: "",
      secretAccessKey: "",
      sessionToken: "",
      machines: [{ key: crypto.randomUUID(), machineKey: "", id: "", alias: "" }],
    },
  ];
}

function TenantMachines({ form: control, tenantIndex }: { form: FormModel<Ec2FormValues>; tenantIndex: number }) {
  const { fields, append, remove } = useFormArray(control, `tenants[${tenantIndex}].machines`);

  return (
    <div className="space-y-3 pt-2" role="group" aria-label={`租户 ${tenantIndex + 1} 的机器映射`}>
      <p className="text-sm font-medium">机器映射</p>
      {fields.map((machine, mi) => (
        <div
          key={machine.key}
          role="group"
          aria-label={`租户 ${tenantIndex + 1} 的机器映射第 ${mi + 1} 项`}
          className="responsive-fields gap-2 rounded-lg border p-3"
        >
          <FormTextField
            form={control}
            name={`tenants[${tenantIndex}].machines[${mi}].machineKey`}
            label="键名"
            labelClassName="text-xs"
            placeholder="web"
          />
          <FormTextField
            form={control}
            name={`tenants[${tenantIndex}].machines[${mi}].id`}
            label="实例 ID"
            labelClassName="text-xs"
            placeholder="i-0123456789abcdef0"
          />
          <div className="flex gap-2">
            <FormTextField
              form={control}
              name={`tenants[${tenantIndex}].machines[${mi}].alias`}
              label="别名"
              itemClassName="flex-1"
              labelClassName="text-xs"
              placeholder="生产 Web"
            />
            <div className="flex items-end">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                disabled={fields.length <= 1}
                aria-label={`删除租户 ${tenantIndex + 1} 的机器映射第 ${mi + 1} 项`}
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
        onClick={() => append({ key: crypto.randomUUID(), machineKey: "", id: "", alias: "" })}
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
  const { form, reset } = useValidatedForm<Ec2FormValues>({
    schema: ec2FormSchema,
    defaultValues: { tenants: defaultEc2Tenants(initialData) },
    mode: "onBlur",
  });

  const { fields, append, remove } = useFormArray(form, "tenants");

  useValidatedConfigFormRef(ref, form, ec2FormSchema, (data) => serializeEc2Form(data.tenants), reset);

  const addTenant = () => {
    const ids = form.getFieldValue("tenants").map((t) => t.id);
    const id = nextUniqueId("tenant", ids);
    append({
      key: crypto.randomUUID(),
      id,
      awsAlias: "",
      region: "us-east-1",
      accessKeyId: "",
      secretAccessKey: "",
      sessionToken: "",
      machines: [{ key: crypto.randomUUID(), machineKey: "", id: "", alias: "" }],
    });
  };

  return (
    <Form form={form}>
      <div className="space-y-4">
        {fields.map((tenant, ti) => (
          <ConfigFormSection
            key={tenant.key}
            title={`租户 ${ti + 1}`}
            action={
              fields.length > 1 ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label={`删除租户 ${ti + 1}`}
                  onClick={() => remove(ti)}
                >
                  <Trash2 className="mr-1 h-4 w-4" />
                  删除租户
                </Button>
              ) : null
            }
          >
            <div className="responsive-fields gap-3">
              <FormTextField form={form} name={`tenants[${ti}].id`} label="租户 ID" placeholder="default" />
              <FormTextField form={form} name={`tenants[${ti}].awsAlias`} label="AWS 别名" placeholder="my-aws" />
              <FormTextField form={form} name={`tenants[${ti}].region`} label="区域" placeholder="us-east-1" />
              <FormTextField form={form} name={`tenants[${ti}].accessKeyId`} label="Access Key ID" autoComplete="off" />
              <FormField
                form={form}
                name={`tenants[${ti}].secretAccessKey`}
                render={({ field }) => (
                  <FormItem className="min-w-0">
                    <FormLabel>Secret Access Key</FormLabel>
                    <FormControl>
                      <SecretInput
                        fieldLabel="Secret Access Key"
                        value={field.value}
                        onChange={field.onChange}
                        onBlur={field.onBlur}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                form={form}
                name={`tenants[${ti}].sessionToken`}
                render={({ field }) => (
                  <FormItem className="min-w-0">
                    <FormLabel>Session Token（可选）</FormLabel>
                    <FormControl>
                      <SecretInput
                        fieldLabel="Session Token"
                        value={field.value}
                        onChange={field.onChange}
                        onBlur={field.onBlur}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
            <TenantMachines form={form} tenantIndex={ti} />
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
