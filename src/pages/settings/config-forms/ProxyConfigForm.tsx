import { useFormArray, useValidatedForm, useFormValue } from "@/components/ui/form-model";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Form } from "@/components/ui/form";
import { FormTextField } from "@/components/ui/form-text-field";
import { BypassProfileEntries } from "@/components/proxy/BypassProfileEditor";
import { Copy, Trash2 } from "@/components/ui/fluent-icons";
import { STATE_COPY } from "@/lib/state-copy";
import { forwardRef, useState } from "react";

import {
  ConfigDetailHeader,
  ConfigFieldGroup,
  ConfigSegmentedSwitch,
  ConfigWorkbenchShell,
  type ConfigWorkbenchItem,
} from "./ConfigWorkbenchShell";
import { nextUniqueId, parseProxyFormData, serializeProxyForm } from "./serialize";
import { proxyFormSchema } from "./schemas";
import { useValidatedConfigFormRef } from "./useValidatedConfigFormRef";
import type { ConfigFormHandle, ConfigFormProps } from "./types";

type ProxyCategory = "server" | "bypass";

export const ProxyConfigForm = forwardRef<ConfigFormHandle, ConfigFormProps>(function ProxyConfigForm(
  { initialData, onDirtyChange },
  ref,
) {
  const { form, reset } = useValidatedForm({
    schema: proxyFormSchema,
    defaultValues: parseProxyFormData(initialData),
    mode: "onBlur",
  });

  const serverArray = useFormArray(form, "serverProfiles");
  const bypassArray = useFormArray(form, "bypassProfiles");
  const serverProfiles = useFormValue(form, "serverProfiles");
  const bypassProfiles = useFormValue(form, "bypassProfiles");

  const [category, setCategory] = useState<ProxyCategory>("server");
  const [selectedServer, setSelectedServer] = useState(0);
  const [selectedBypass, setSelectedBypass] = useState(0);

  useValidatedConfigFormRef(ref, form, proxyFormSchema, serializeProxyForm, reset, onDirtyChange);

  const serverItems: ConfigWorkbenchItem[] = serverArray.fields.map((field, index) => {
    const p = serverProfiles[index] ?? field;
    return {
      key: field.key,
      title: p.name?.trim() || p.id?.trim() || `代理地址 ${index + 1}`,
      subtitle: p.server?.trim() || p.id || undefined,
      badge: "代理",
      badgeVariant: "secondary",
      searchText: `${p.id} ${p.name} ${p.server}`,
    };
  });

  const bypassItems: ConfigWorkbenchItem[] = bypassArray.fields.map((field, index) => {
    const p = bypassProfiles[index] ?? field;
    const count = p.entries?.length ?? 0;
    return {
      key: field.key,
      title: p.name?.trim() || p.id?.trim() || `排除 Profile ${index + 1}`,
      subtitle: p.id || undefined,
      badge: `${count} 条`,
      badgeVariant: "default",
      searchText: `${p.id} ${p.name} ${(p.entries ?? []).map((e) => `${e.pattern} ${e.comment}`).join(" ")}`,
    };
  });

  const safeServerIndex =
    serverArray.fields.length > 0 ? Math.min(Math.max(selectedServer, 0), serverArray.fields.length - 1) : 0;
  const safeBypassIndex =
    bypassArray.fields.length > 0 ? Math.min(Math.max(selectedBypass, 0), bypassArray.fields.length - 1) : 0;

  const activeServer = serverProfiles[safeServerIndex];
  const activeServerField = serverArray.fields[safeServerIndex];
  const activeBypass = bypassProfiles[safeBypassIndex];
  const activeBypassField = bypassArray.fields[safeBypassIndex];

  const addServer = () => {
    const ids = form.getFieldValue("serverProfiles").map((s) => s.id);
    const id = nextUniqueId("server", ids);
    const nextIdx = serverArray.fields.length;
    serverArray.append({ key: crypto.randomUUID(), id, name: "", server: "" });
    setSelectedServer(nextIdx);
  };

  const duplicateServer = (index: number) => {
    const source = form.getFieldValue(`serverProfiles[${index}]`);
    const ids = form.getFieldValue("serverProfiles").map((s) => s.id);
    const id = nextUniqueId(source.id || "server", ids);
    const nextIdx = serverArray.fields.length;
    serverArray.append({
      ...source,
      key: crypto.randomUUID(),
      id,
      name: source.name ? `${source.name}（副本）` : "",
    });
    setSelectedServer(nextIdx);
  };

  const removeServer = (index: number) => {
    serverArray.remove(index);
    setSelectedServer((prev) => Math.max(0, Math.min(prev > index ? prev - 1 : prev, serverArray.fields.length - 2)));
  };

  const addBypass = () => {
    const ids = form.getFieldValue("bypassProfiles").map((p) => p.id);
    const id = nextUniqueId("bypass", ids);
    const nextIdx = bypassArray.fields.length;
    bypassArray.append({
      key: crypto.randomUUID(),
      id,
      name: "",
      entries: [{ key: crypto.randomUUID(), pattern: "", comment: "" }],
    });
    setSelectedBypass(nextIdx);
  };

  const duplicateBypass = (index: number) => {
    const source = form.getFieldValue(`bypassProfiles[${index}]`);
    const ids = form.getFieldValue("bypassProfiles").map((p) => p.id);
    const id = nextUniqueId(source.id || "bypass", ids);
    const nextIdx = bypassArray.fields.length;
    bypassArray.append({
      ...source,
      key: crypto.randomUUID(),
      id,
      name: source.name ? `${source.name}（副本）` : "",
      entries: source.entries.map((entry) => ({ ...entry, key: crypto.randomUUID() })),
    });
    setSelectedBypass(nextIdx);
  };

  const removeBypass = (index: number) => {
    bypassArray.remove(index);
    setSelectedBypass((prev) => Math.max(0, Math.min(prev > index ? prev - 1 : prev, bypassArray.fields.length - 2)));
  };

  const headerSwitch = (
    <ConfigSegmentedSwitch
      ariaLabel="代理配置类别"
      value={category}
      options={[
        { value: "server", label: `代理 (${serverArray.fields.length})` },
        { value: "bypass", label: `排除 (${bypassArray.fields.length})` },
      ]}
      onChange={setCategory}
    />
  );

  const serverDetail = activeServerField ? (
    <div key={activeServerField.key} className="space-y-5">
      <ConfigDetailHeader
        title={activeServer?.name?.trim() || activeServer?.id?.trim() || `代理地址 ${safeServerIndex + 1}`}
        subtitle={<span className="font-mono">{activeServer?.id || "—"}</span>}
        actions={
          <>
            <Button type="button" variant="ghost" size="sm" onClick={() => duplicateServer(safeServerIndex)}>
              <Copy className="mr-1 h-4 w-4" />
              复制
            </Button>
            {serverArray.fields.length > 1 ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="text-destructive hover:bg-destructive-surface hover:text-destructive"
                onClick={() => removeServer(safeServerIndex)}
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
          <FormTextField
            form={form}
            name={`serverProfiles[${safeServerIndex}].name`}
            label="显示名称"
            placeholder="Clash 本地"
          />
          <FormTextField
            form={form}
            name={`serverProfiles[${safeServerIndex}].id`}
            label="地址 ID"
            placeholder="clash"
            className="font-mono"
          />
        </div>
      </ConfigFieldGroup>

      <ConfigFieldGroup title="连接地址">
        <FormTextField
          form={form}
          name={`serverProfiles[${safeServerIndex}].server`}
          label="代理服务器"
          placeholder="127.0.0.1:7890"
          className="font-mono"
        />
      </ConfigFieldGroup>
    </div>
  ) : null;

  const bypassDetail = activeBypassField ? (
    <div key={activeBypassField.key} className="space-y-5">
      <ConfigDetailHeader
        title={activeBypass?.name?.trim() || activeBypass?.id?.trim() || `排除 Profile ${safeBypassIndex + 1}`}
        subtitle={<span className="font-mono">{activeBypass?.id || "—"}</span>}
        badge={<Badge variant="secondary">{activeBypass?.entries?.length ?? 0} 条规则</Badge>}
        actions={
          <>
            <Button type="button" variant="ghost" size="sm" onClick={() => duplicateBypass(safeBypassIndex)}>
              <Copy className="mr-1 h-4 w-4" />
              复制
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-destructive hover:bg-destructive-surface hover:text-destructive"
              onClick={() => removeBypass(safeBypassIndex)}
            >
              <Trash2 className="mr-1 h-4 w-4" />
              删除
            </Button>
          </>
        }
      />

      <ConfigFieldGroup title="基本信息">
        <div className="grid gap-3 @min-[34rem]/config:grid-cols-2">
          <FormTextField
            form={form}
            name={`bypassProfiles[${safeBypassIndex}].name`}
            label="显示名称"
            placeholder="本地网络"
          />
          <FormTextField
            form={form}
            name={`bypassProfiles[${safeBypassIndex}].id`}
            label="Profile ID"
            placeholder="local"
            className="font-mono"
          />
        </div>
      </ConfigFieldGroup>

      <ConfigFieldGroup title="排除规则">
        <BypassProfileEntries form={form} profileIndex={safeBypassIndex} />
      </ConfigFieldGroup>
    </div>
  ) : (
    <div className="text-muted-foreground flex flex-col items-center justify-center gap-3 py-10 text-sm">
      <p>{STATE_COPY.empty.title}</p>
      <Button type="button" variant="outline" size="sm" onClick={addBypass}>
        添加排除 Profile
      </Button>
    </div>
  );

  return (
    <Form form={form}>
      <ConfigWorkbenchShell
        listLabel={category === "server" ? "代理 Profile 列表" : "排除 Profile 列表"}
        header={headerSwitch}
        items={category === "server" ? serverItems : bypassItems}
        selectedIndex={category === "server" ? safeServerIndex : safeBypassIndex}
        onSelect={category === "server" ? setSelectedServer : setSelectedBypass}
        addLabel={category === "server" ? "添加代理地址" : "添加排除 Profile"}
        onAdd={category === "server" ? addServer : addBypass}
        emptyListText={STATE_COPY.empty.title}
        detailAriaLabel={
          category === "server" ? `代理 Profile ${safeServerIndex + 1}` : `排除 Profile ${safeBypassIndex + 1}`
        }
        detail={category === "server" ? serverDetail : bypassDetail}
      />
    </Form>
  );
});
