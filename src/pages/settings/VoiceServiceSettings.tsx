import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { EmptyState } from "@/components/layout/EmptyState";
import { SettingsFormSkeleton } from "@/components/layout/PageSkeletons";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { SettingsSaveBar } from "@/components/settings/SettingsSaveBar";
import { STATE_COPY } from "@/lib/state-copy";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { useSaveVoiceProviderSettingsMutation, useTestVoiceProviderMutation } from "@/hooks/useMutations";
import { useLlmRegistryQuery, useVoiceProviderSettingsQuery } from "@/hooks/useQueries";
import { useUnsavedChanges } from "@/hooks/useUnsavedChanges";
import type { VoiceProviderSettingsDto } from "@/lib/tauri-commands";
import { getVoiceProviderStatus } from "@/lib/voice-input";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { ConfigFieldGroup, ConfigSegmentedSwitch } from "./config-forms/ConfigWorkbenchShell";
import { SecretInput } from "./config-forms/SecretInput";
import { llmMaskKey } from "./settingsUtils";

const EMPTY_DRAFT: VoiceProviderSettingsDto = {
  mode: "custom",
  llm_service_id: "",
  base_url: "https://api.deepseek.com/v1",
  api_key: "",
  model: "deepseek-flash",
};

function isSameDraft(a: VoiceProviderSettingsDto, b: VoiceProviderSettingsDto) {
  return (
    a.mode === b.mode &&
    a.llm_service_id === b.llm_service_id &&
    a.base_url === b.base_url &&
    a.api_key === b.api_key &&
    a.model === b.model
  );
}

export default function VoiceServiceSettings() {
  const providerQuery = useVoiceProviderSettingsQuery();
  const llmRegistryQuery = useLlmRegistryQuery();
  const statusQuery = useQuery({
    queryKey: ["voice-provider", "status"],
    queryFn: getVoiceProviderStatus,
  });
  const save = useSaveVoiceProviderSettingsMutation();
  const test = useTestVoiceProviderMutation();

  const [draft, setDraft] = useState<VoiceProviderSettingsDto>(EMPTY_DRAFT);
  const [previousData, setPreviousData] = useState<VoiceProviderSettingsDto | undefined>(undefined);
  const [testResult, setTestResult] = useState<{ ok: boolean; detail: string } | null>(null);

  if (previousData !== providerQuery.data && providerQuery.data) {
    setPreviousData(providerQuery.data);
    setDraft(providerQuery.data);
  }

  const dirty = providerQuery.data ? !isSameDraft(draft, providerQuery.data) : false;
  useUnsavedChanges(dirty);

  if (providerQuery.isLoading || llmRegistryQuery.isLoading) return <SettingsFormSkeleton />;
  if (providerQuery.isError) {
    return (
      <QueryErrorState
        title="加载语音服务配置失败"
        error={providerQuery.error}
        onRetry={() => void providerQuery.refetch()}
      />
    );
  }

  const services = Object.entries(llmRegistryQuery.data?.services ?? {});
  const selectedService = draft.llm_service_id ? llmRegistryQuery.data?.services?.[draft.llm_service_id] : undefined;
  const effectiveBaseUrl = draft.mode === "llm_service" ? (selectedService?.base_url ?? "") : draft.base_url;
  const pinnedHashError = effectiveBaseUrl.trim().endsWith("#");

  const handleSave = async () => {
    if (draft.mode === "llm_service" && !draft.llm_service_id.trim()) {
      toast.error("请选择要复用的模型服务");
      return;
    }
    try {
      await save.mutateAsync(draft);
      setPreviousData(draft);
      toast.success("语音服务配置已保存");
      void statusQuery.refetch();
    } catch (e) {
      toast.error("保存失败", String(e));
    }
  };

  const handleTest = async () => {
    try {
      const result = await test.mutateAsync(draft);
      const detail = result.detail || (result.success ? "连接与鉴权成功" : "连接失败");
      setTestResult({ ok: Boolean(result.success), detail });
      if (result.success) toast.success("语音服务连接成功", detail);
      else toast.error("语音服务连接失败", detail);
    } catch (e) {
      const msg = String(e);
      setTestResult({ ok: false, detail: msg });
      toast.error("语音服务连接失败", msg);
    }
  };

  const handleReset = () => {
    if (providerQuery.data) setDraft(providerQuery.data);
    setTestResult(null);
  };

  return (
    <div className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-muted-foreground text-xs">
          用于智能输入法的语音转写（DeepSeek <code className="font-mono">/v1/tools/asr</code>
          ）与可选听写整理；可复用已有模型服务，避免重复填写 Key。
        </p>
        {statusQuery.data ? (
          <Badge variant={statusQuery.data.ready ? "success" : "warning"}>
            {statusQuery.data.ready ? `已就绪 · ${statusQuery.data.model}` : "未就绪"}
          </Badge>
        ) : null}
      </div>

      <Card className="@container/voice max-w-3xl space-y-5 p-4">
        <ConfigFieldGroup title="凭据来源">
          <ConfigSegmentedSwitch
            ariaLabel="语音服务凭据来源"
            className="max-w-xs"
            value={draft.mode}
            options={[
              { value: "llm_service", label: "复用模型服务" },
              { value: "custom", label: "独立配置" },
            ]}
            onChange={(mode) => {
              setTestResult(null);
              if (mode === "llm_service" && !draft.llm_service_id && services.length > 0) {
                const fallbackId = llmRegistryQuery.data?.active || services[0][0];
                setDraft({ ...draft, mode, llm_service_id: fallbackId });
              } else {
                setDraft({ ...draft, mode });
              }
            }}
          />
        </ConfigFieldGroup>

        {draft.mode === "llm_service" ? (
          <ConfigFieldGroup title="选择复用的模型服务">
            {services.length === 0 ? (
              <EmptyState
                className="px-4 py-6"
                title={STATE_COPY.unconfigured.title}
                description="请先在「模型服务」中添加，或切换到「独立配置」。"
                quote={STATE_COPY.unconfigured.quote}
                quoteBy={STATE_COPY.unconfigured.quoteBy}
                action={
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setDraft({ ...draft, mode: "custom" })}
                  >
                    切换到独立配置
                  </Button>
                }
              />
            ) : (
              <div className="space-y-2.5">
                <div className="space-y-1.5">
                  <Label htmlFor="voice-llm-service">模型服务</Label>
                  <Select
                    value={draft.llm_service_id || undefined}
                    onValueChange={(value) => {
                      setDraft({ ...draft, llm_service_id: value });
                      setTestResult(null);
                    }}
                  >
                    <SelectTrigger id="voice-llm-service" className="max-w-md">
                      <SelectValue placeholder="选择一个 DeepSeek 兼容的模型服务" />
                    </SelectTrigger>
                    <SelectContent>
                      {services.map(([id, svc]) => (
                        <SelectItem key={id} value={id}>
                          {svc.label || id} · {svc.model || "未填模型"}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                {selectedService ? (
                  <p className="text-muted-foreground font-mono text-xs">
                    {selectedService.base_url || "未填接口地址"} · {selectedService.model || "deepseek-flash"}
                  </p>
                ) : (
                  <p className="text-destructive text-xs">
                    当前引用的服务 ID「{draft.llm_service_id}」不存在，请重新选择。
                  </p>
                )}
              </div>
            )}
          </ConfigFieldGroup>
        ) : (
          <ConfigFieldGroup title="独立接口与凭据">
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="voice-base-url">接口地址</Label>
                <Input
                  id="voice-base-url"
                  value={draft.base_url}
                  onChange={(e) => setDraft({ ...draft, base_url: e.target.value })}
                  placeholder="https://api.deepseek.com/v1"
                  spellCheck={false}
                  autoComplete="off"
                  className="font-mono"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="voice-api-key">API Key</Label>
                <SecretInput
                  id="voice-api-key"
                  fieldLabel="API Key"
                  value={draft.api_key}
                  onChange={(value) => setDraft({ ...draft, api_key: value })}
                  placeholder="sk-..."
                  className="font-mono"
                />
                <p className="text-muted-foreground text-xs">
                  {providerQuery.data?.api_key ? `已保存 ${llmMaskKey(providerQuery.data.api_key)}` : "未配置"} · 存于
                  Windows 凭据管理器，不写入 config.toml
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="voice-model">整理模型</Label>
                <Input
                  id="voice-model"
                  value={draft.model}
                  onChange={(e) => setDraft({ ...draft, model: e.target.value })}
                  placeholder="deepseek-flash"
                  spellCheck={false}
                  autoComplete="off"
                  className="font-mono"
                />
              </div>
            </div>
          </ConfigFieldGroup>
        )}

        {pinnedHashError ? (
          <p className="text-destructive text-xs">
            语音输入需要 API 根地址（例如 <code className="font-mono">https://api.deepseek.com</code>），不能使用以{" "}
            <code className="font-mono">#</code> 固定的完整聊天地址。
          </p>
        ) : null}

        <ConfigFieldGroup title="连通性测试">
          <div className="border-border flex flex-wrap items-center gap-3 rounded-md border bg-[var(--surface-inset)] px-3 py-2.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={test.isPending}
              onClick={() => void handleTest()}
            >
              {test.isPending ? <Spinner size="xs" /> : null}
              测试连接
            </Button>
            {testResult ? (
              <span
                role="status"
                className={cn(
                  "min-w-0 flex-1 text-xs [overflow-wrap:anywhere]",
                  testResult.ok ? "text-success" : "text-destructive",
                )}
              >
                {testResult.detail}
              </span>
            ) : (
              <span className="text-muted-foreground text-xs">
                校验地址兼容性并测试对话接口（语音转写仍需网关支持 <code className="font-mono">/v1/tools/asr</code>）。
              </span>
            )}
          </div>
        </ConfigFieldGroup>
      </Card>

      <SettingsSaveBar
        saving={save.isPending}
        onSave={() => void handleSave()}
        onCancel={dirty ? handleReset : undefined}
        cancelLabel="重置"
        saveLabel="保存语音服务"
        message={dirty ? "有未保存更改" : "已与磁盘同步"}
      />
    </div>
  );
}
