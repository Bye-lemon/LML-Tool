import { useFormArray, useFormStatus, useFormValue, useValidatedForm, validateForm } from "@/components/ui/form-model";
import { disposeHomePageAgent } from "@/app/page-agent";
import { SettingsFormSkeleton } from "@/components/layout/PageSkeletons";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { SettingsSaveBar } from "@/components/settings/SettingsSaveBar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { FormTextField } from "@/components/ui/form-text-field";
import { Spinner } from "@/components/ui/spinner";
import { useLlmTestMutation, useSaveLlmRegistryMutation } from "@/hooks/useMutations";
import { useLlmRegistryQuery } from "@/hooks/useQueries";
import { useUnsavedChanges } from "@/hooks/useUnsavedChanges";
import type { LlmRegistryDto } from "@/lib/tauri-commands";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { Check, Copy, Trash2 } from "@/components/ui/fluent-icons";
import { useEffect, useState } from "react";

import {
  ConfigDetailHeader,
  ConfigFieldGroup,
  ConfigWorkbenchShell,
  type ConfigWorkbenchItem,
} from "./config-forms/ConfigWorkbenchShell";
import { llmRegistryFormSchema, type LlmRegistryFormValues, type LlmServiceRow } from "./config-forms/schemas";
import { SecretInput } from "./config-forms/SecretInput";
import { nextUniqueId } from "./config-forms/serialize";
import { llmMaskKey } from "./settingsUtils";

function registryDtoToFormValues(dto: LlmRegistryDto): LlmRegistryFormValues {
  const entries = Object.entries(dto.services ?? {});
  if (entries.length === 0) {
    return {
      active: "default",
      services: [
        {
          key: "llm-default",
          id: "default",
          label: "默认模型",
          base_url: "https://api.deepseek.com/v1",
          api_key: "",
          model: "deepseek-flash",
        },
      ],
    };
  }
  const services: LlmServiceRow[] = entries.map(([id, svc]) => ({
    key: `llm-${id}`,
    id,
    label: svc.label?.trim() || id,
    base_url: svc.base_url ?? "",
    api_key: svc.api_key ?? "",
    model: svc.model ?? "",
  }));
  const active = services.some((s) => s.id === dto.active) ? dto.active : (services[0]?.id ?? "");
  return { active, services };
}

function formValuesToRegistryDto(values: LlmRegistryFormValues): LlmRegistryDto {
  const services: LlmRegistryDto["services"] = {};
  for (const row of values.services) {
    const id = row.id.trim();
    if (!id) continue;
    services[id] = {
      label: row.label.trim() || id,
      base_url: row.base_url.trim(),
      api_key: row.api_key.trim(),
      model: row.model.trim(),
    };
  }
  const ids = Object.keys(services);
  const active = values.active.trim();
  return {
    active: active && ids.includes(active) ? active : (ids[0] ?? ""),
    services,
  };
}

export default function LlmSettings() {
  const query = useLlmRegistryQuery();
  const save = useSaveLlmRegistryMutation();
  const test = useLlmTestMutation();
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [testResults, setTestResults] = useState<Record<string, { ok: boolean; detail: string }>>({});
  const [savedKeys, setSavedKeys] = useState<Record<string, string>>({});
  const [previousData, setPreviousData] = useState(query.data);

  const { form, reset } = useValidatedForm<LlmRegistryFormValues>({
    schema: llmRegistryFormSchema,
    defaultValues: {
      active: "default",
      services: [
        {
          key: "llm-init",
          id: "default",
          label: "默认模型",
          base_url: "",
          api_key: "",
          model: "",
        },
      ],
    },
    mode: "onBlur",
  });

  const { fields, append, remove } = useFormArray(form, "services");
  const services = useFormValue(form, "services");
  const activeId = useFormValue(form, "active");
  const formStatus = useFormStatus(form);

  if (previousData !== query.data) {
    setPreviousData(query.data);
    if (query.data && !formStatus.isDirty) {
      const nextKeys: Record<string, string> = {};
      for (const [id, svc] of Object.entries(query.data.services ?? {})) {
        nextKeys[id] = svc.api_key ?? "";
      }
      setSavedKeys(nextKeys);
    }
  }

  useEffect(() => {
    if (!query.data || !form.state.isDefaultValue) return;
    reset(registryDtoToFormValues(query.data));
  }, [query.data, form, reset]);

  useUnsavedChanges(formStatus.isDirty);

  if (query.isLoading) return <SettingsFormSkeleton />;
  if (query.isError)
    return <QueryErrorState title="加载模型设置失败" error={query.error} onRetry={() => void query.refetch()} />;

  const safeIndex = fields.length > 0 ? Math.min(Math.max(selectedIndex, 0), fields.length - 1) : 0;
  const activeField = fields[safeIndex];
  const current = services[safeIndex];
  const isDefault = Boolean(current?.id?.trim()) && activeId === current?.id;
  const currentSavedKey = current?.id ? (savedKeys[current.id] ?? "") : "";
  const currentTestResult = activeField ? testResults[activeField.key] : undefined;

  const items: ConfigWorkbenchItem[] = fields.map((field, index) => {
    const svc = services[index] ?? field;
    const isDef = Boolean(svc.id?.trim()) && activeId === svc.id;
    return {
      key: field.key,
      title: svc.label?.trim() || svc.id?.trim() || `模型服务 ${index + 1}`,
      subtitle: svc.model?.trim() || svc.id || undefined,
      badge: isDef ? "默认" : undefined,
      badgeVariant: "success",
      searchText: `${svc.id} ${svc.label} ${svc.model} ${svc.base_url}`,
    };
  });

  const addService = () => {
    const ids = form.getFieldValue("services").map((s) => s.id);
    const id = nextUniqueId("model", ids);
    const nextIdx = fields.length;
    append({
      key: crypto.randomUUID(),
      id,
      label: "",
      base_url: "https://api.deepseek.com/v1",
      api_key: "",
      model: "",
    });
    if (!form.getFieldValue("active").trim()) {
      form.setFieldValue("active", id, { dontUpdateMeta: false });
    }
    setSelectedIndex(nextIdx);
  };

  const duplicateService = (index: number) => {
    const source = form.getFieldValue(`services[${index}]`);
    const ids = form.getFieldValue("services").map((s) => s.id);
    const id = nextUniqueId(source.id || "model", ids);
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
      form.setFieldValue("active", remaining[0]?.id ?? "", { dontUpdateMeta: false });
    }
    setSelectedIndex((prev) => Math.max(0, Math.min(prev > index ? prev - 1 : prev, fields.length - 2)));
  };

  const handleTestCurrent = async () => {
    if (!current || !activeField) return;
    if (!(await validateForm(form))) {
      toast.error("请先修正表单校验错误");
      return;
    }
    try {
      const result = await test.mutateAsync({
        base_url: current.base_url.trim(),
        api_key: current.api_key.trim(),
        model: current.model.trim(),
      });
      const detail = result.detail || (result.success ? "连接与鉴权成功" : "连接失败");
      setTestResults((prev) => ({
        ...prev,
        [activeField.key]: { ok: Boolean(result.success), detail },
      }));
      if (result.success) toast.success("LLM 连接成功", detail);
      else toast.error("LLM 连接失败", detail);
    } catch (e) {
      const msg = String(e);
      setTestResults((prev) => ({ ...prev, [activeField.key]: { ok: false, detail: msg } }));
      toast.error("LLM 连接失败", msg);
    }
  };

  const handleSave = () =>
    form.handleSubmit(async (values) => {
      try {
        const dto = formValuesToRegistryDto(values);
        await save.mutateAsync(dto);
        reset(registryDtoToFormValues(dto));
        const nextKeys: Record<string, string> = {};
        for (const [id, svc] of Object.entries(dto.services)) {
          nextKeys[id] = svc.api_key ?? "";
        }
        setSavedKeys(nextKeys);
        disposeHomePageAgent();
        toast.success("模型配置已保存");
      } catch (e) {
        toast.error("保存失败", String(e));
      }
    });

  const handleReset = () => {
    if (!query.data) return;
    reset(registryDtoToFormValues(query.data));
    setTestResults({});
  };

  return (
    <Form form={form}>
      <fieldset disabled={formStatus.isSubmitting || save.isPending} className="min-w-0 space-y-3">
        <p className="text-muted-foreground text-xs">
          页面自动化等对话能力使用标记为「默认」的模型服务；语音输入在「语音服务」标签页单独配置或选择复用。
        </p>

        <ConfigWorkbenchShell
          listLabel="模型服务列表"
          items={items}
          selectedIndex={safeIndex}
          onSelect={setSelectedIndex}
          addLabel="添加模型服务"
          onAdd={addService}
          detailAriaLabel={`模型服务 ${safeIndex + 1}`}
          detail={
            activeField ? (
              <div key={activeField.key} className="space-y-5">
                <ConfigDetailHeader
                  title={current?.label?.trim() || current?.id?.trim() || `模型服务 ${safeIndex + 1}`}
                  subtitle={<span className="font-mono">{current?.id || "—"}</span>}
                  badge={isDefault ? <Badge variant="success">默认模型</Badge> : undefined}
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
                      name={`services[${safeIndex}].label`}
                      label="显示名称"
                      placeholder="DeepSeek 官方"
                    />
                    <FormTextField
                      form={form}
                      name={`services[${safeIndex}].id`}
                      label="服务 ID"
                      placeholder="deepseek"
                      className="font-mono"
                    />
                  </div>
                </ConfigFieldGroup>

                <ConfigFieldGroup title="接口与凭据">
                  <div className="space-y-3">
                    <FormTextField
                      form={form}
                      name={`services[${safeIndex}].base_url`}
                      label="接口地址"
                      type="url"
                      placeholder="https://api.deepseek.com/v1"
                      spellCheck={false}
                      autoComplete="off"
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
                              placeholder="sk-..."
                              className="font-mono"
                              onChange={field.onChange}
                              onBlur={field.onBlur}
                            />
                          </FormControl>
                          <p className="text-muted-foreground text-xs">
                            {currentSavedKey ? `已保存 ${llmMaskKey(currentSavedKey)}` : "未配置"} · 存于 Windows
                            凭据管理器，不写入 config.toml
                          </p>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormTextField
                      form={form}
                      name={`services[${safeIndex}].model`}
                      label="模型"
                      type="text"
                      placeholder="deepseek-flash"
                      spellCheck={false}
                      autoComplete="off"
                      className="font-mono"
                    />
                  </div>
                </ConfigFieldGroup>

                <ConfigFieldGroup title="连通性测试">
                  <div className="border-border flex flex-wrap items-center gap-3 rounded-md border bg-[var(--surface-inset)] px-3 py-2.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={test.isPending}
                      onClick={() => void handleTestCurrent()}
                    >
                      {test.isPending ? <Spinner size="xs" /> : null}
                      测试连接
                    </Button>
                    {currentTestResult ? (
                      <span
                        role="status"
                        className={cn(
                          "min-w-0 flex-1 text-xs [overflow-wrap:anywhere]",
                          currentTestResult.ok ? "text-success" : "text-destructive",
                        )}
                      >
                        {currentTestResult.detail}
                      </span>
                    ) : (
                      <span className="text-muted-foreground text-xs">只测试当前选中的模型服务对话接口。</span>
                    )}
                  </div>
                </ConfigFieldGroup>
              </div>
            ) : null
          }
        />

        <SettingsSaveBar
          saving={formStatus.isSubmitting || save.isPending}
          onSave={() => void handleSave()}
          onCancel={formStatus.isDirty ? handleReset : undefined}
          cancelLabel="重置"
          saveLabel="保存模型配置"
          message={formStatus.isDirty ? "有未保存更改" : "已与磁盘同步"}
        />
      </fieldset>
    </Form>
  );
}
