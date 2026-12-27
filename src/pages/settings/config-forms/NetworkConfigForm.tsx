import { useFormArray, useValidatedForm, useFormValue } from "@/components/ui/form-model";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { FormTextField } from "@/components/ui/form-text-field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Copy, Trash2 } from "@/components/ui/fluent-icons";
import { forwardRef, useState } from "react";

import {
  ConfigDetailHeader,
  ConfigFieldGroup,
  ConfigWorkbenchShell,
  type ConfigWorkbenchItem,
} from "./ConfigWorkbenchShell";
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
      key: crypto.randomUUID(),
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
  { initialData, onDirtyChange },
  ref,
) {
  const { form, reset } = useValidatedForm<NetworkFormValues>({
    schema: networkFormSchema,
    defaultValues: { profiles: defaultNetworkProfiles(initialData) },
    mode: "onBlur",
  });

  const { fields, append, remove } = useFormArray(form, "profiles");
  const profiles = useFormValue(form, "profiles");
  const [selectedIndex, setSelectedIndex] = useState(0);

  useValidatedConfigFormRef(
    ref,
    form,
    networkFormSchema,
    (data) => serializeNetworkForm(data.profiles),
    reset,
    onDirtyChange,
  );

  const safeIndex = fields.length > 0 ? Math.min(Math.max(selectedIndex, 0), fields.length - 1) : 0;
  const activeField = fields[safeIndex];
  const activeProfile = profiles[safeIndex];

  const items: ConfigWorkbenchItem[] = fields.map((field, index) => {
    const p = profiles[index] ?? field;
    const isStatic = p.mode === "static";
    return {
      key: field.key,
      title: p.name?.trim() || p.id?.trim() || `网络配置 ${index + 1}`,
      subtitle: isStatic ? p.ip?.trim() || p.id : p.dnsMode === "manual" ? p.dns1?.trim() || "手动 DNS" : "自动 DNS",
      badge: isStatic ? "静态" : "DHCP",
      badgeVariant: isStatic ? "default" : "secondary",
      searchText: `${p.id} ${p.name} ${p.ip} ${p.gateway}`,
    };
  });

  const addProfile = () => {
    const ids = form.getFieldValue("profiles").map((p) => p.id);
    const id = nextUniqueId("profile", ids);
    const nextIdx = fields.length;
    append({
      key: crypto.randomUUID(),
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
    setSelectedIndex(nextIdx);
  };

  const duplicateProfile = (index: number) => {
    const current = form.getFieldValue(`profiles[${index}]`);
    const ids = form.getFieldValue("profiles").map((p) => p.id);
    const id = nextUniqueId(current.id || "profile", ids);
    const nextIdx = fields.length;
    append({
      ...current,
      key: crypto.randomUUID(),
      id,
      name: current.name ? `${current.name}（副本）` : "",
    });
    setSelectedIndex(nextIdx);
  };

  const removeProfile = (index: number) => {
    remove(index);
    setSelectedIndex((prev) => Math.max(0, Math.min(prev > index ? prev - 1 : prev, fields.length - 2)));
  };

  const mode = activeProfile?.mode ?? "dhcp";
  const dnsMode = activeProfile?.dnsMode ?? "auto";

  return (
    <Form form={form}>
      <ConfigWorkbenchShell
        listLabel="网络方案列表"
        items={items}
        selectedIndex={safeIndex}
        onSelect={setSelectedIndex}
        addLabel="添加网络配置"
        onAdd={addProfile}
        detailAriaLabel={`网络配置 ${safeIndex + 1}`}
        detail={
          activeField ? (
            <div key={activeField.key} className="space-y-5">
              <ConfigDetailHeader
                title={activeProfile?.name?.trim() || activeProfile?.id?.trim() || `网络配置 ${safeIndex + 1}`}
                subtitle={<span className="font-mono">{activeProfile?.id || "—"}</span>}
                badge={
                  <Badge variant={mode === "static" ? "default" : "secondary"}>
                    {mode === "static" ? "静态 IP" : "DHCP"}
                  </Badge>
                }
                actions={
                  <>
                    <Button type="button" variant="ghost" size="sm" onClick={() => duplicateProfile(safeIndex)}>
                      <Copy className="mr-1 h-4 w-4" />
                      复制
                    </Button>
                    {fields.length > 1 ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="text-destructive hover:bg-destructive-surface hover:text-destructive"
                        onClick={() => removeProfile(safeIndex)}
                      >
                        <Trash2 className="mr-1 h-4 w-4" />
                        删除
                      </Button>
                    ) : null}
                  </>
                }
              />

              <ConfigFieldGroup title="基本信息">
                <div className="grid gap-3 @min-[34rem]/config:grid-cols-2">
                  <FormTextField form={form} name={`profiles[${safeIndex}].name`} label="显示名称" placeholder="DHCP" />
                  <FormTextField
                    form={form}
                    name={`profiles[${safeIndex}].id`}
                    label="配置 ID"
                    placeholder="dhcp"
                    className="font-mono"
                  />
                </div>
              </ConfigFieldGroup>

              <ConfigFieldGroup title="IP 地址">
                <div
                  className={
                    mode === "static"
                      ? "grid gap-3 @min-[38rem]/config:grid-cols-[8rem_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)]"
                      : "grid gap-3 @min-[34rem]/config:grid-cols-[12rem_minmax(0,1fr)] @min-[34rem]/config:items-end"
                  }
                >
                  <FormField
                    form={form}
                    name={`profiles[${safeIndex}].mode`}
                    render={({ field: f }) => (
                      <FormItem>
                        <FormLabel>模式</FormLabel>
                        <Select
                          value={f.value}
                          onValueChange={(value) => {
                            if (value === "dhcp" || value === "static") f.onChange(value);
                          }}
                        >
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
                        form={form}
                        name={`profiles[${safeIndex}].ip`}
                        label="IP 地址"
                        placeholder="192.168.1.100"
                        className="font-mono tabular-nums"
                      />
                      <FormTextField
                        form={form}
                        name={`profiles[${safeIndex}].mask`}
                        label="子网掩码"
                        placeholder="255.255.255.0"
                        className="font-mono tabular-nums"
                      />
                      <FormTextField
                        form={form}
                        name={`profiles[${safeIndex}].gateway`}
                        label="网关"
                        placeholder="192.168.1.1"
                        className="font-mono tabular-nums"
                      />
                    </>
                  ) : (
                    <p className="text-muted-foreground pb-2 text-xs">连接网络后由路由器自动分配地址。</p>
                  )}
                </div>
              </ConfigFieldGroup>

              <ConfigFieldGroup title="DNS">
                <div
                  className={
                    dnsMode === "manual"
                      ? "grid gap-3 @min-[34rem]/config:grid-cols-[8rem_minmax(0,1fr)_minmax(0,1fr)]"
                      : "grid gap-3 @min-[34rem]/config:grid-cols-[12rem_minmax(0,1fr)] @min-[34rem]/config:items-end"
                  }
                >
                  <FormField
                    form={form}
                    name={`profiles[${safeIndex}].dnsMode`}
                    render={({ field: f }) => (
                      <FormItem>
                        <FormLabel>DNS</FormLabel>
                        <Select
                          value={f.value}
                          onValueChange={(value) => {
                            if (value === "auto" || value === "manual") f.onChange(value);
                          }}
                        >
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
                        form={form}
                        name={`profiles[${safeIndex}].dns1`}
                        label="DNS 1"
                        placeholder="8.8.8.8"
                        className="font-mono tabular-nums"
                      />
                      <FormTextField
                        form={form}
                        name={`profiles[${safeIndex}].dns2`}
                        label="DNS 2"
                        placeholder="8.8.4.4"
                        className="font-mono tabular-nums"
                      />
                    </>
                  ) : (
                    <p className="text-muted-foreground pb-2 text-xs">跟随 DHCP 或系统默认 DNS。</p>
                  )}
                </div>
              </ConfigFieldGroup>
            </div>
          ) : null
        }
      />
    </Form>
  );
});
