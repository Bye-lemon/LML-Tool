import { useCallback, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PageShell } from "@/components/layout/PageShell";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { SettingsSaveBar } from "@/components/settings/SettingsSaveBar";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Spinner } from "@/components/ui/spinner";
import { useUnsavedChanges } from "@/hooks/useUnsavedChanges";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import {
  cancelVoiceInput,
  getVoiceDevices,
  getVoiceProviderStatus,
  getVoiceStatus,
  loadVoiceSettings,
  saveVoiceSettings,
  type VoiceDevice,
  type VoiceSettings,
  type VoiceStatus,
} from "@/lib/voice-input";
import { VoiceHistoryPanel } from "@/pages/voice-history/VoiceHistoryPanel";
import { VoiceConsoleTab } from "@/pages/voice-input/VoiceConsoleTab";
import { VoiceDictionaryTab } from "@/pages/voice-input/VoiceDictionaryTab";
import { VoiceSettingsTab } from "@/pages/voice-input/VoiceSettingsTab";
import { appRuleError, isVoiceSettingsDirty, messageOf, voiceSaveBlocker } from "@/pages/voice-input/voice-model";
import { emptyDictionaryDraft, type DictionaryDraft } from "@/pages/voice-input/VoiceDictionaryTab";

export { isVoiceSettingsDirty };

const PAGE_HELP = "录音经 DeepSeek 转写后写入原输入位置；只在原输入框写入文字，不发送消息或执行命令。";

export default function VoiceInputPage() {
  const settings = useQuery({
    queryKey: ["voice-settings"],
    queryFn: loadVoiceSettings,
    refetchOnWindowFocus: false,
  });
  const devices = useQuery({ queryKey: ["voice-devices"], queryFn: getVoiceDevices, retry: false });
  const status = useQuery({
    queryKey: ["voice-status"],
    queryFn: getVoiceStatus,
    refetchInterval: 500,
    retry: false,
  });
  const providerStatus = useQuery({
    queryKey: ["voice-provider", "status"],
    queryFn: getVoiceProviderStatus,
    retry: false,
    refetchOnMount: "always",
  });

  if (settings.isPending) {
    return (
      <PageShell>
        <ToolPageHead title="智能输入法" help={PAGE_HELP} />
        <div className="py-8">
          <Spinner label="正在读取输入设置…" />
        </div>
      </PageShell>
    );
  }
  if (settings.error) {
    return (
      <PageShell>
        <ToolPageHead title="智能输入法" help={PAGE_HELP} />
        <QueryErrorState
          title="读取输入设置失败"
          error={settings.error}
          onRetry={() => void settings.refetch()}
          retryLabel="重新读取"
        />
      </PageShell>
    );
  }
  if (!settings.data) return null;
  return (
    <PageShell>
      <ToolPageHead title="智能输入法" help={PAGE_HELP} />
      <InputWorkbench
        initial={settings.data}
        devices={devices.data ?? []}
        devicesError={devices.error}
        status={status.data}
        statusError={status.error}
        providerReady={providerStatus.data?.ready === true}
        providerModel={providerStatus.data?.model ?? ""}
        providerProblem={providerStatus.data?.problem ?? null}
        checking={providerStatus.isFetching}
        providerError={providerStatus.error}
        refreshProvider={() => void providerStatus.refetch()}
      />
    </PageShell>
  );
}

function InputWorkbench({
  initial,
  devices,
  devicesError,
  status,
  statusError,
  providerReady,
  providerModel,
  providerProblem,
  checking,
  providerError,
  refreshProvider,
}: {
  initial: VoiceSettings;
  devices: VoiceDevice[];
  devicesError: unknown;
  status?: VoiceStatus;
  statusError: unknown;
  providerReady: boolean;
  providerModel: string;
  providerProblem: string | null;
  checking: boolean;
  providerError: unknown;
  refreshProvider: () => void;
}) {
  const client = useQueryClient();
  const [settings, setSettings] = useState(initial);
  const [tab, setTab] = useState("input");
  const [dictionaryDraft, setDictionaryDraft] = useState<DictionaryDraft>(emptyDictionaryDraft);
  const [saveHint, setSaveHint] = useState("");
  const dirty = isVoiceSettingsDirty(settings, initial);
  useUnsavedChanges(dirty);
  const ruleError = appRuleError(settings.app_rules);
  const saveBlocker = voiceSaveBlocker(settings, providerReady);
  const save = useMutation({
    mutationFn: saveVoiceSettings,
    onSuccess: (_, value) => {
      client.setQueryData(["voice-settings"], value);
      setSettings(value);
      setSaveHint("");
      notifyOperationSuccess("保存成功", "智能输入法设置已保存");
    },
    onError: (error) => {
      notifyOperationError("保存失败", error);
    },
  });
  const resetSave = save.reset;
  const cancel = useMutation({ mutationFn: cancelVoiceInput });
  const patch = useCallback(
    (updater: (current: VoiceSettings) => VoiceSettings) => {
      resetSave();
      setSaveHint("");
      setSettings(updater);
    },
    [resetSave],
  );
  const set = <K extends keyof VoiceSettings>(key: K, value: VoiceSettings[K]) => {
    save.reset();
    setSaveHint("");
    setSettings((current) => ({ ...current, [key]: value }));
  };
  const saveNow = () => {
    const blocker = voiceSaveBlocker(settings, providerReady);
    if (blocker) {
      setSaveHint(blocker);
      return;
    }
    setSaveHint("");
    save.mutate({ ...settings, provider: "deepseek" });
  };
  const undo = () => {
    save.reset();
    setSaveHint("");
    setSettings(initial);
    setDictionaryDraft(emptyDictionaryDraft());
  };
  const saveDisabled = save.isPending || Boolean(saveBlocker);

  return (
    <>
      <Tabs value={tab} onValueChange={setTab} activationMode="manual">
        <TabsList aria-label="智能输入法">
          <TabsTrigger value="input">输入</TabsTrigger>
          <TabsTrigger value="dictionary">词典与规则</TabsTrigger>
          <TabsTrigger value="history">听写历史</TabsTrigger>
          <TabsTrigger value="settings">设置</TabsTrigger>
        </TabsList>
        <TabsContent value="input">
          <VoiceConsoleTab
            settings={settings}
            status={status}
            statusError={statusError}
            providerReady={providerReady}
            providerModel={providerModel}
            providerProblem={providerProblem}
            checking={checking}
            providerError={providerError}
            refreshProvider={refreshProvider}
            savePending={save.isPending}
            dirty={dirty}
            onSetEnabled={(value) => set("enabled", value)}
            onSaveNow={saveNow}
            onCancel={() => cancel.mutate()}
            cancelPending={cancel.isPending}
            cancelError={cancel.error}
            saveBlockError={saveHint}
          />
        </TabsContent>
        <TabsContent value="dictionary">
          <VoiceDictionaryTab
            settings={settings}
            patch={patch}
            ruleError={ruleError}
            draft={dictionaryDraft}
            onDraftChange={(changes) => setDictionaryDraft((current) => ({ ...current, ...changes }))}
          />
        </TabsContent>
        <TabsContent value="history">
          {tab === "history" ? (
            <VoiceHistoryPanel
              settings={settings}
              saveHistory={settings.save_history ?? false}
              onSaveHistoryChange={(value) => set("save_history", value)}
              saving={save.isPending}
              onSaveLearned={async (next) => {
                const blocker = voiceSaveBlocker(next, providerReady);
                if (blocker) throw new Error(blocker);
                await save.mutateAsync({ ...next, provider: "deepseek" });
              }}
            />
          ) : null}
        </TabsContent>
        <TabsContent value="settings">
          <VoiceSettingsTab
            settings={settings}
            set={set}
            devices={devices}
            devicesError={devicesError}
            status={status}
          />
        </TabsContent>
      </Tabs>
      {dirty ? (
        <SettingsSaveBar
          saving={save.isPending}
          disabled={saveDisabled}
          onSave={saveNow}
          saveLabel="保存设置"
          message="有未保存的更改"
          onCancel={undo}
          cancelLabel="撤销更改"
          cancelDisabled={save.isPending}
          error={save.error ? messageOf(save.error) : undefined}
        />
      ) : null}
    </>
  );
}
