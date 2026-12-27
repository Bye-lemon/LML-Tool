import { useFormArray, useValidatedForm, useFormValue, type FormModel } from "@/components/ui/form-model";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { FormTextField } from "@/components/ui/form-text-field";
import { Input } from "@/components/ui/input";
import { Copy, Trash2 } from "@/components/ui/fluent-icons";
import { forwardRef, useState } from "react";

import {
  ConfigDetailHeader,
  ConfigFieldGroup,
  ConfigWorkbenchShell,
  type ConfigWorkbenchItem,
} from "./ConfigWorkbenchShell";
import { EditableRuleTable } from "./EditableRuleTable";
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
    <ConfigFieldGroup title="机器映射">
      <EditableRuleTable
        columns={["键名", "实例 ID", "别名", ""]}
        gridClassName="grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)_minmax(0,1fr)_2rem]"
        addLabel="添加机器"
        onAdd={() => append({ key: crypto.randomUUID(), machineKey: "", id: "", alias: "" })}
        footerMeta={`共 ${fields.length} 台机器`}
        ariaLabel={`租户 ${tenantIndex + 1} 的机器映射`}
      >
        {fields.map((machine, mi) => (
          <div
            key={machine.key}
            role="group"
            aria-label={`租户 ${tenantIndex + 1} 的机器映射第 ${mi + 1} 项`}
            className="grid gap-2 px-2.5 py-2 @min-[32rem]/rules:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)_minmax(0,1fr)_2rem] @min-[32rem]/rules:items-start"
          >
            <FormField
              form={control}
              name={`tenants[${tenantIndex}].machines[${mi}].machineKey`}
              render={({ field }) => (
                <FormItem className="space-y-1">
                  <FormLabel className="text-xs @min-[32rem]/rules:sr-only">键名</FormLabel>
                  <FormControl>
                    <Input {...field} placeholder="web" className="h-8 font-mono text-xs" />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              form={control}
              name={`tenants[${tenantIndex}].machines[${mi}].id`}
              render={({ field }) => (
                <FormItem className="space-y-1">
                  <FormLabel className="text-xs @min-[32rem]/rules:sr-only">实例 ID</FormLabel>
                  <FormControl>
                    <Input {...field} placeholder="i-0123456789abcdef0" className="h-8 font-mono text-xs" />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              form={control}
              name={`tenants[${tenantIndex}].machines[${mi}].alias`}
              render={({ field }) => (
                <FormItem className="space-y-1">
                  <FormLabel className="text-xs @min-[32rem]/rules:sr-only">别名</FormLabel>
                  <FormControl>
                    <Input {...field} placeholder="生产 Web" className="h-8 text-xs" />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <div className="flex items-center justify-end @min-[32rem]/rules:pt-0.5">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8"
                disabled={fields.length <= 1}
                aria-label={`删除租户 ${tenantIndex + 1} 的机器映射第 ${mi + 1} 项`}
                onClick={() => remove(mi)}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          </div>
        ))}
      </EditableRuleTable>
    </ConfigFieldGroup>
  );
}

export const Ec2ConfigForm = forwardRef<ConfigFormHandle, ConfigFormProps>(function Ec2ConfigForm(
  { initialData, onDirtyChange },
  ref,
) {
  const { form, reset } = useValidatedForm<Ec2FormValues>({
    schema: ec2FormSchema,
    defaultValues: { tenants: defaultEc2Tenants(initialData) },
    mode: "onBlur",
  });

  const { fields, append, remove } = useFormArray(form, "tenants");
  const tenants = useFormValue(form, "tenants");
  const [selectedIndex, setSelectedIndex] = useState(0);

  useValidatedConfigFormRef(ref, form, ec2FormSchema, (data) => serializeEc2Form(data.tenants), reset, onDirtyChange);

  const safeIndex = fields.length > 0 ? Math.min(Math.max(selectedIndex, 0), fields.length - 1) : 0;
  const activeField = fields[safeIndex];
  const activeTenant = tenants[safeIndex];

  const items: ConfigWorkbenchItem[] = fields.map((field, index) => {
    const t = tenants[index] ?? field;
    const machineCount = t.machines?.length ?? 0;
    return {
      key: field.key,
      title: t.awsAlias?.trim() || t.id?.trim() || `租户 ${index + 1}`,
      subtitle: `${t.region || "—"} · ${t.id || "—"}`,
      badge: `${machineCount} 台`,
      badgeVariant: "secondary",
      searchText: `${t.id} ${t.awsAlias} ${t.region}`,
    };
  });

  const addTenant = () => {
    const ids = form.getFieldValue("tenants").map((t) => t.id);
    const id = nextUniqueId("tenant", ids);
    const nextIdx = fields.length;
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
    setSelectedIndex(nextIdx);
  };

  const duplicateTenant = (index: number) => {
    const source = form.getFieldValue(`tenants[${index}]`);
    const ids = form.getFieldValue("tenants").map((t) => t.id);
    const id = nextUniqueId(source.id || "tenant", ids);
    const nextIdx = fields.length;
    append({
      ...source,
      key: crypto.randomUUID(),
      id,
      awsAlias: source.awsAlias ? `${source.awsAlias}（副本）` : "",
      machines: source.machines.map((m) => ({ ...m, key: crypto.randomUUID() })),
    });
    setSelectedIndex(nextIdx);
  };

  const removeTenant = (index: number) => {
    remove(index);
    setSelectedIndex((prev) => Math.max(0, Math.min(prev > index ? prev - 1 : prev, fields.length - 2)));
  };

  return (
    <Form form={form}>
      <ConfigWorkbenchShell
        listLabel="租户列表"
        items={items}
        selectedIndex={safeIndex}
        onSelect={setSelectedIndex}
        addLabel="添加租户"
        onAdd={addTenant}
        detailAriaLabel={`租户 ${safeIndex + 1}`}
        detail={
          activeField ? (
            <div key={activeField.key} className="space-y-5">
              <ConfigDetailHeader
                title={activeTenant?.awsAlias?.trim() || activeTenant?.id?.trim() || `租户 ${safeIndex + 1}`}
                subtitle={<span className="font-mono">{activeTenant?.id || "—"}</span>}
                badge={<Badge variant="secondary">{activeTenant?.region || "未填区域"}</Badge>}
                actions={
                  <>
                    <Button type="button" variant="ghost" size="sm" onClick={() => duplicateTenant(safeIndex)}>
                      <Copy className="mr-1 h-4 w-4" />
                      复制
                    </Button>
                    {fields.length > 1 ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="text-destructive hover:bg-destructive-surface hover:text-destructive"
                        aria-label={`删除租户 ${safeIndex + 1}`}
                        onClick={() => removeTenant(safeIndex)}
                      >
                        <Trash2 className="mr-1 h-4 w-4" />
                        删除租户
                      </Button>
                    ) : null}
                  </>
                }
              />

              <ConfigFieldGroup title="基本信息">
                <div className="grid gap-3 @min-[34rem]/config:grid-cols-3">
                  <FormTextField
                    form={form}
                    name={`tenants[${safeIndex}].id`}
                    label="租户 ID"
                    placeholder="default"
                    className="font-mono"
                  />
                  <FormTextField
                    form={form}
                    name={`tenants[${safeIndex}].awsAlias`}
                    label="AWS 别名"
                    placeholder="my-aws"
                  />
                  <FormTextField
                    form={form}
                    name={`tenants[${safeIndex}].region`}
                    label="区域"
                    placeholder="us-east-1"
                    className="font-mono"
                  />
                </div>
              </ConfigFieldGroup>

              <ConfigFieldGroup title="AWS 凭据">
                <div className="space-y-3">
                  <FormTextField
                    form={form}
                    name={`tenants[${safeIndex}].accessKeyId`}
                    label="Access Key ID"
                    autoComplete="off"
                    className="font-mono"
                  />
                  <FormField
                    form={form}
                    name={`tenants[${safeIndex}].secretAccessKey`}
                    render={({ field }) => (
                      <FormItem className="min-w-0">
                        <FormLabel>Secret Access Key</FormLabel>
                        <FormControl>
                          <SecretInput
                            fieldLabel="Secret Access Key"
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
                  <FormField
                    form={form}
                    name={`tenants[${safeIndex}].sessionToken`}
                    render={({ field }) => (
                      <FormItem className="min-w-0">
                        <FormLabel>Session Token（可选）</FormLabel>
                        <FormControl>
                          <SecretInput
                            fieldLabel="Session Token"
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
                </div>
              </ConfigFieldGroup>

              <TenantMachines form={form} tenantIndex={safeIndex} />
            </div>
          ) : null
        }
      />
    </Form>
  );
});
