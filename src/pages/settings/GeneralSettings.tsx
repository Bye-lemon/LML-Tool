import { useCallback, useEffect, useState } from "react";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { isEnabled as isAutostartEnabled } from "@tauri-apps/plugin-autostart";
import { toast } from "@/lib/toast";
import { Spinner } from "@/components/ui/spinner";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { SettingsFormSkeleton } from "@/components/layout/PageSkeletons";
import { SettingsSection } from "@/components/settings/SettingsSection";
import { RadioOptionGroup } from "@/components/settings/RadioOptionGroup";
import { SettingsSaveBar } from "@/components/settings/SettingsSaveBar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { SecretInput } from "@/pages/settings/config-forms/SecretInput";
import { useAppTheme } from "@/components/theme-provider";
import { useGeneralSettingsQuery, useLlmSettingsQuery } from "@/hooks/useQueries";
import {
  useLlmTestMutation,
  useSaveLlmSettingsMutation,
  useSyncAutostartMutation,
  useSyncWebstackMutation,
  useUpdateGeneralSettingsMutation,
} from "@/hooks/useMutations";
import { generalSettingsPageSchema, type GeneralSettingsPageValues } from "@/pages/settings/config-forms/schemas";
import { DEFAULT_WEBSTACK_MIRROR_URL, LML_WEBSTACK_MIRROR_UPDATED } from "@/app/webstack";
import { disposeHomePageAgent } from "@/app/page-agent";
import { defaultGeneralSettings, llmMaskKey } from "./settingsUtils";
import { generalFormToPayloadPatch, readLlmFromPageForm, toGeneralSettingsPageForm } from "./generalFormMappers";
import { isTauriRuntime, type ThemeMode } from "@/lib/tools";
import { getAlwaysShowTableActions, setAlwaysShowTableActions } from "@/lib/toolbox-storage";
import * as api from "@/lib/tauri-commands";
import { loadAccentMode, saveAccentMode } from "@/lib/windows-appearance";
import { AppUpdateSection } from "@/components/settings/AppUpdateSection";
import { WorkspaceRecoverySettings } from "@/components/settings/WorkspaceRecoverySettings";

type CloseBehavior = GeneralSettingsPageValues["closeBehavior"];

const defaultPageForm: GeneralSettingsPageValues = {
  closeBehavior: "to_tray",
  autostartEnabled: false,
  startMinimized: false,
  themeMode: "system",
  webstackMirrorUrl: DEFAULT_WEBSTACK_MIRROR_URL,
  webstackSyncIntervalMinutes: 0,
  base_url: "",
  api_key: "",
  model: "",
};

export default function GeneralSettings() {
  const { setThemeMode: applyThemeMode } = useAppTheme();
  const {
    data: generalData,
    isLoading: generalLoading,
    isError: generalError,
    error: generalErr,
    refetch: refetchGeneral,
  } = useGeneralSettingsQuery();
  const {
    data: llmData,
    isLoading: llmLoading,
    isError: llmError,
    error: llmErr,
    refetch: refetchLlm,
  } = useLlmSettingsQuery();

  const updateGeneral = useUpdateGeneralSettingsMutation();
  const saveLlm = useSaveLlmSettingsMutation();
  const syncAutostart = useSyncAutostartMutation();
  const syncWebstack = useSyncWebstackMutation();
  const llmTest = useLlmTestMutation();

  const [actualAutostart, setActualAutostart] = useState<boolean | null>(null);
  const [systemAccent, setSystemAccent] = useState(() => loadAccentMode() === "system");
  const [savedApiKey, setSavedApiKey] = useState("");
  const [alwaysShowActions, setAlwaysShowActions] = useState(() => getAlwaysShowTableActions());

  const form = useForm<GeneralSettingsPageValues>({
    resolver: zodResolver(generalSettingsPageSchema),
    defaultValues: defaultPageForm,
    mode: "onBlur",
  });

  const loading = generalLoading || llmLoading;
  const saving = updateGeneral.isPending || saveLlm.isPending || syncAutostart.isPending;
  const webstackSyncing = syncWebstack.isPending;
  const llmTesting = llmTest.isPending;
  const autostartEnabled = form.watch("autostartEnabled");

  useEffect(() => {
    if (!generalData || typeof generalData !== "object") return;
    const pageForm = toGeneralSettingsPageForm(generalData, llmData);
    form.reset(pageForm);
    setSavedApiKey(pageForm.api_key || "");
  }, [generalData, llmData, form]);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    void isAutostartEnabled()
      .then(setActualAutostart)
      .catch(() => setActualAutostart(null));
  }, [generalData]);

  const applyThemeChange = useCallback(
    (mode: ThemeMode) => {
      applyThemeMode(mode);
      form.setValue("themeMode", mode, { shouldDirty: true });
    },
    [applyThemeMode, form],
  );

  const handleLlmTest = async () => {
    const valid = await form.trigger(["base_url", "api_key", "model"]);
    if (!valid) return;
    const loadingId = toast.loading("正在测试 LLM 连接…");
    try {
      const res = await llmTest.mutateAsync(readLlmFromPageForm(form.getValues()) as Record<string, unknown>);
      toast.dismiss(loadingId);
      if (res.success) {
        toast.success("LLM 连接成功", res.detail);
      } else {
        toast.error("LLM 连接失败", res.detail);
      }
    } catch (e) {
      toast.dismiss(loadingId);
      toast.error("LLM 连接失败", String(e));
    }
  };

  const handleWebstackSyncNow = async () => {
    const valid = await form.trigger(["webstackMirrorUrl", "webstackSyncIntervalMinutes"]);
    if (!valid) return;

    const values = form.getValues();
    const loadingId = toast.loading("正在同步在线镜像…");
    try {
      const current = await api.getGeneralSettings().catch(() => defaultGeneralSettings());
      const merged = generalFormToPayloadPatch(values, current);
      await updateGeneral.mutateAsync(merged);
      await syncWebstack.mutateAsync();
      toast.dismiss(loadingId);
      toast.success("在线镜像已同步", "镜像 URL 与间隔已写入配置");
      document.dispatchEvent(new CustomEvent(LML_WEBSTACK_MIRROR_UPDATED));
    } catch (e) {
      toast.dismiss(loadingId);
      toast.error("同步失败", String(e));
    }
  };

  const handleSave = async () => {
    const valid = await form.trigger();
    if (!valid) {
      toast.error("配置不完整", "请检查表单中的必填项与格式");
      return;
    }

    const values = form.getValues();
    const theme_mode = values.themeMode === "light" || values.themeMode === "dark" ? values.themeMode : "system";
    applyThemeMode(theme_mode);

    try {
      const current = await api.getGeneralSettings().catch(() => defaultGeneralSettings());
      const merged = generalFormToPayloadPatch(values, current);
      await updateGeneral.mutateAsync(merged);
      await saveLlm.mutateAsync(readLlmFromPageForm(values) as Record<string, unknown>);
      disposeHomePageAgent();
      setSavedApiKey(values.api_key);

      if (isTauriRuntime()) {
        try {
          await syncAutostart.mutateAsync(values.autostartEnabled);
          const enabled = await isAutostartEnabled();
          setActualAutostart(enabled);
        } catch (e) {
          toast.error("自启动更新失败", `配置已保存，但系统自启动状态未更新：${String(e)}`);
          return;
        }
      }

      toast.success("通用设置已保存");
    } catch (e) {
      toast.error("保存失败", String(e));
    }
  };

  if (loading) {
    return <SettingsFormSkeleton />;
  }

  if (generalError || llmError) {
    return (
      <QueryErrorState
        title="加载设置失败"
        error={generalErr ?? llmErr}
        onRetry={() => {
          void refetchGeneral();
          void refetchLlm();
        }}
      />
    );
  }

  const themeOptions: { value: ThemeMode; key: string; desc: string }[] = [
    { value: "light", key: "亮色模式", desc: "浅色背景，适合白天环境" },
    { value: "dark", key: "暗色模式", desc: "深色背景，适合夜间或低光环境" },
    { value: "system", key: "跟随系统", desc: "随系统外观自动切换亮暗主题" },
  ];

  const closeOptions: { value: CloseBehavior; key: string; desc: string }[] = [
    { value: "to_tray", key: "收起到托盘", desc: "窗口关闭后保持在托盘，可再次打开" },
    { value: "exit", key: "直接退出", desc: "完全退出进程" },
  ];

  return (
    <>
      <ToolPageHead kicker="General" title="通用" />

      <Form {...form}>
        <div className="space-y-4">
          <SettingsSection
            id="general-theme-title"
            title="外观主题"
            hint="Windows 高对比度开启时，优先使用系统对比色并关闭 Mica。"
            footer="切换后立即生效，并记住当前主题模式。"
          >
            <Controller
              control={form.control}
              name="themeMode"
              render={({ field }) => (
                <RadioOptionGroup
                  name="general-theme"
                  aria-label="外观主题"
                  value={field.value}
                  onChange={applyThemeChange}
                  options={themeOptions.map((opt) => ({
                    value: opt.value,
                    label: opt.key,
                    description: opt.desc,
                  }))}
                />
              )}
            />
            <div className="mt-4 flex items-center justify-between gap-4 rounded-lg border px-3 py-2">
              <Label htmlFor="windows-system-accent">跟随 Windows 强调色</Label>
              <Switch
                id="windows-system-accent"
                checked={systemAccent}
                onCheckedChange={(value) => {
                  setSystemAccent(value);
                  saveAccentMode(value ? "system" : "blue");
                }}
              />
            </div>
          </SettingsSection>

          <SettingsSection
            id="general-close-title"
            title="关闭行为"
            hint="点关闭按钮时：收起到托盘或直接退出。"
            footer="托盘菜单中仍可随时选择「退出」。"
          >
            <Controller
              control={form.control}
              name="closeBehavior"
              render={({ field }) => (
                <RadioOptionGroup
                  name="close-behavior"
                  aria-label="关闭行为"
                  value={field.value}
                  onChange={field.onChange}
                  options={closeOptions.map((opt) => ({
                    value: opt.value,
                    label: opt.key,
                    description: opt.desc,
                  }))}
                />
              )}
            />
          </SettingsSection>

          <SettingsSection id="general-accessibility-title" title="界面与无障碍" hint="改善表格等密集界面的可操作性。">
            <div className="flex items-center justify-between gap-4 rounded-lg border px-3 py-2">
              <div>
                <p className="text-sm font-medium">始终显示表格操作按钮</p>
                <p className="text-muted-foreground text-xs">关闭后 EC2 等表格仅在行 hover 时显示操作（默认）。</p>
              </div>
              <Switch
                checked={alwaysShowActions}
                onCheckedChange={(checked) => {
                  setAlwaysShowActions(checked);
                  setAlwaysShowTableActions(checked);
                }}
                aria-label="始终显示表格操作按钮"
              />
            </div>
          </SettingsSection>

          <SettingsSection
            id="general-credentials-title"
            title="敏感信息与凭据"
            hint="Secret Key、API Key、环境变量密钥等保存时会写入 Windows 凭据管理器，TOML 中不落明文。"
            footer="可在「设置 → 系统 → 健康检查」查看各凭据项是否已存储。"
          >
            <p className="text-muted-foreground text-sm">
              本应用使用 Windows Credential Manager（服务名 <code>lml-tool</code>
              ）存储敏感字段。配置备份与诊断包导出均经过脱敏处理。
            </p>
          </SettingsSection>

          <SettingsSection
            id="general-autostart-title"
            title="开机自启动"
            hint="登录系统时是否自动启动本应用。"
            footer={
              actualAutostart == null
                ? "无法检测系统自启动注册状态。"
                : actualAutostart
                  ? "当前：已注册"
                  : "当前：未注册"
            }
          >
            <div className="space-y-4">
              <FormField
                control={form.control}
                name="autostartEnabled"
                render={({ field }) => (
                  <FormItem className="flex items-center gap-3 rounded-lg border p-3">
                    <FormControl>
                      <Switch
                        id="general-autostart"
                        checked={field.value}
                        onCheckedChange={(checked) => {
                          field.onChange(checked);
                          if (!checked) {
                            form.setValue("startMinimized", false, { shouldDirty: true });
                          }
                        }}
                      />
                    </FormControl>
                    <Label htmlFor="general-autostart" className="cursor-pointer font-medium">
                      开机自启动
                    </Label>
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="startMinimized"
                render={({ field }) => (
                  <FormItem className="flex items-center gap-3 rounded-lg border p-3 pl-6">
                    <FormControl>
                      <Switch
                        id="general-start-minimized"
                        checked={field.value}
                        disabled={!autostartEnabled}
                        onCheckedChange={field.onChange}
                      />
                    </FormControl>
                    <Label htmlFor="general-start-minimized" className="text-muted-foreground cursor-pointer text-sm">
                      启动时最小化（仅托盘，不弹窗）
                    </Label>
                  </FormItem>
                )}
              />
            </div>
          </SettingsSection>

          <SettingsSection
            id="general-llm-title"
            title="页面自动化 LLM"
            hint="OpenAI 兼容接口，供侧栏「页面自动化」使用；保存后写入 config.toml 的 [llm] 段。"
          >
            <div className="space-y-4">
              <FormField
                control={form.control}
                name="base_url"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>接口地址</FormLabel>
                    <FormControl>
                      <Input
                        type="url"
                        placeholder="https://api.deepseek.com/v1"
                        spellCheck={false}
                        autoComplete="off"
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="api_key"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>API Key</FormLabel>
                    <FormControl>
                      <SecretInput value={field.value} placeholder="sk-..." onChange={field.onChange} />
                    </FormControl>
                    <p className="text-muted-foreground text-xs">
                      {savedApiKey ? `已保存 ${llmMaskKey(savedApiKey)}` : "未配置"}
                    </p>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="model"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>模型</FormLabel>
                    <FormControl>
                      <Input type="text" placeholder="deepseek-chat" spellCheck={false} autoComplete="off" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={llmTesting}
                  onClick={() => void handleLlmTest()}
                >
                  {llmTesting ? <Spinner size="xs" /> : null}
                  测试连接
                </Button>
              </div>
              <p className="text-muted-foreground text-xs">
                API Key 保存在 Windows 凭据管理器，不会写入 config.toml 明文。
              </p>
            </div>
          </SettingsSection>

          <SettingsSection
            id="general-webstack-title"
            title="在线导航镜像"
            hint="从 webstack 风格 YAML 同步「网页导航 → 在线导航镜像」卡片；请填写可直链下载的 raw 地址。"
            footer="与 MCP 等选项保存在 config.toml 的 [general] 段；保存本页时会合并当前已有配置。"
          >
            <div className="space-y-4">
              <FormField
                control={form.control}
                name="webstackMirrorUrl"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel htmlFor="general-webstack-url">镜像 URL</FormLabel>
                    <FormControl>
                      <Input id="general-webstack-url" type="text" spellCheck={false} autoComplete="off" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="webstackSyncIntervalMinutes"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel htmlFor="general-webstack-sync">同步间隔（分钟）</FormLabel>
                    <FormControl>
                      <Input
                        id="general-webstack-sync"
                        type="number"
                        className="max-w-[160px]"
                        min={0}
                        max={10080}
                        step={1}
                        value={field.value}
                        onChange={(e) => field.onChange(parseInt(e.target.value, 10) || 0)}
                        onBlur={field.onBlur}
                      />
                    </FormControl>
                    <p className="text-muted-foreground text-xs">0 表示不自动拉取，需手动同步</p>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={webstackSyncing}
                  onClick={() => void handleWebstackSyncNow()}
                >
                  {webstackSyncing ? <Spinner size="xs" /> : null}
                  立即同步在线导航
                </Button>
              </div>
            </div>
          </SettingsSection>
        </div>
      </Form>

      <SettingsSaveBar saving={saving} onSave={() => void handleSave()} />
      <AppUpdateSection />
      <WorkspaceRecoverySettings />
    </>
  );
}
