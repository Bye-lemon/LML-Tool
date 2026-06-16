import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  enable as enableAutostart,
  disable as disableAutostart,
  isEnabled as isAutostartEnabled,
} from "@tauri-apps/plugin-autostart";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  UI_SKINS,
  getThemeMode,
  getUiSkin,
  isTauriRuntime,
  setThemeMode,
  setUiSkin,
  type SkinId,
  type ThemeMode,
} from "@/lib/tools";
import { DEFAULT_WEBSTACK_MIRROR_URL, LML_WEBSTACK_MIRROR_UPDATED } from "@/app/webstack.js";
import { disposeHomePageAgent, normalizeLlmSettings } from "@/app/page-agent.js";
import { TitleWithHint } from "./TitleWithHint";
import { defaultGeneralSettings, llmMaskKey, type GeneralSettingsPayload } from "./settingsUtils";

type CloseBehavior = "to_tray" | "exit";

interface LlmSettings {
  base_url: string;
  api_key: string;
  model: string;
}

interface GeneralFormState {
  closeBehavior: CloseBehavior;
  autostartEnabled: boolean;
  startMinimized: boolean;
  themeMode: ThemeMode;
  uiSkin: SkinId;
  webstackMirrorUrl: string;
  webstackSyncIntervalMinutes: number;
}

function readLlmForm(llm: LlmSettings) {
  return normalizeLlmSettings({
    base_url: llm.base_url.trim(),
    api_key: llm.api_key.trim(),
    model: llm.model.trim(),
  });
}

export default function GeneralSettings() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveStatus, setSaveStatus] = useState("");
  const [saveStatusColor, setSaveStatusColor] = useState("");
  const [actualAutostart, setActualAutostart] = useState<boolean | null>(null);
  const [llmTestDetail, setLlmTestDetail] = useState("");
  const [llmTestColor, setLlmTestColor] = useState("");
  const [llmTesting, setLlmTesting] = useState(false);
  const [webstackSyncStatus, setWebstackSyncStatus] = useState("");
  const [webstackSyncColor, setWebstackSyncColor] = useState("");
  const [webstackSyncing, setWebstackSyncing] = useState(false);
  const [savedApiKey, setSavedApiKey] = useState("");
  const [form, setForm] = useState<GeneralFormState>({
    closeBehavior: "to_tray",
    autostartEnabled: false,
    startMinimized: false,
    themeMode: getThemeMode(),
    uiSkin: getUiSkin(),
    webstackMirrorUrl: DEFAULT_WEBSTACK_MIRROR_URL,
    webstackSyncIntervalMinutes: 0,
  });
  const [llm, setLlm] = useState<LlmSettings>({ base_url: "", api_key: "", model: "" });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      let settings: GeneralFormState = {
        closeBehavior: "to_tray",
        autostartEnabled: false,
        startMinimized: false,
        themeMode: getThemeMode(),
        uiSkin: getUiSkin(),
        webstackMirrorUrl: DEFAULT_WEBSTACK_MIRROR_URL,
        webstackSyncIntervalMinutes: 0,
      };
      let llmCfg: LlmSettings = { base_url: "", api_key: "", model: "" };

      try {
        const cfg = await invoke<GeneralSettingsPayload>("get_general_settings");
        if (cfg && typeof cfg === "object") {
          settings = {
            closeBehavior: cfg.close_behavior === "exit" ? "exit" : "to_tray",
            autostartEnabled: !!cfg.autostart_enabled,
            startMinimized: !!cfg.start_minimized,
            themeMode:
              getThemeMode() !== "system"
                ? getThemeMode()
                : cfg.theme_mode === "light" || cfg.theme_mode === "dark" || cfg.theme_mode === "system"
                  ? cfg.theme_mode
                  : getThemeMode(),
            uiSkin: getUiSkin(),
            webstackMirrorUrl:
              typeof cfg.webstack_mirror_url === "string" && cfg.webstack_mirror_url.trim()
                ? cfg.webstack_mirror_url.trim()
                : DEFAULT_WEBSTACK_MIRROR_URL,
            webstackSyncIntervalMinutes:
              typeof cfg.webstack_sync_interval_minutes === "number" ? cfg.webstack_sync_interval_minutes : 0,
          };
        }
      } catch {
        /* keep defaults */
      }

      try {
        const raw = await invoke<Record<string, unknown>>("get_llm_settings");
        llmCfg = normalizeLlmSettings(raw) as LlmSettings;
      } catch {
        /* keep empty */
      }

      if (isTauriRuntime()) {
        try {
          const enabled = await isAutostartEnabled();
          if (!cancelled) setActualAutostart(enabled);
        } catch {
          if (!cancelled) setActualAutostart(null);
        }
      }

      if (!cancelled) {
        setForm(settings);
        setLlm(llmCfg);
        setSavedApiKey(llmCfg.api_key || "");
        setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const applyThemeChange = useCallback((mode: ThemeMode) => {
    const resolved = setThemeMode(mode);
    document.dispatchEvent(new CustomEvent("lml-theme-change", { detail: { theme: resolved } }));
    setForm((f) => ({ ...f, themeMode: mode }));
  }, []);

  const applySkinChange = useCallback((skin: SkinId) => {
    const applied = setUiSkin(skin);
    document.dispatchEvent(new CustomEvent("lml-skin-change", { detail: { skin: applied } }));
    setForm((f) => ({ ...f, uiSkin: applied }));
  }, []);

  const handleLlmTest = async () => {
    setLlmTesting(true);
    setLlmTestDetail("测试中…");
    setLlmTestColor("");
    try {
      const res = await invoke<{ success?: boolean; detail?: string }>("llm_test_connection", {
        cfg: readLlmForm(llm),
      });
      setLlmTestDetail(res.detail || (res.success ? "连接成功" : "连接失败"));
      setLlmTestColor(res.success ? "var(--color-success)" : "var(--color-danger)");
    } catch (e) {
      setLlmTestDetail(String(e));
      setLlmTestColor("var(--color-danger)");
    } finally {
      setLlmTesting(false);
    }
  };

  const handleWebstackSyncNow = async () => {
    setWebstackSyncing(true);
    setWebstackSyncStatus("同步中…");
    setWebstackSyncColor("");
    try {
      const urlRaw = form.webstackMirrorUrl.trim() || DEFAULT_WEBSTACK_MIRROR_URL;
      const syncN = Math.min(10080, Math.max(0, form.webstackSyncIntervalMinutes || 0));
      const current = await invoke<GeneralSettingsPayload>("get_general_settings").catch(() => ({}));
      const merged =
        current && typeof current === "object" ? { ...current } : defaultGeneralSettings();
      merged.webstack_mirror_url = urlRaw;
      merged.webstack_sync_interval_minutes = syncN;
      await invoke("update_general_settings", { cfg: merged });
      await invoke("sync_webstack_mirror");
      setWebstackSyncStatus("已同步（镜像 URL 与间隔已写入配置）");
      setWebstackSyncColor("var(--color-success)");
      document.dispatchEvent(new CustomEvent(LML_WEBSTACK_MIRROR_UPDATED));
    } catch (e) {
      setWebstackSyncStatus(String(e));
      setWebstackSyncColor("var(--color-danger)");
    } finally {
      setWebstackSyncing(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setSaveStatus("");
    setSaveStatusColor("");

    const theme_mode =
      form.themeMode === "light" || form.themeMode === "dark" ? form.themeMode : "system";
    const ui_skin = UI_SKINS.some((s) => s.id === form.uiSkin) ? form.uiSkin : "industrial";
    const resolved = setThemeMode(theme_mode);
    const appliedSkin = setUiSkin(ui_skin);
    document.dispatchEvent(new CustomEvent("lml-theme-change", { detail: { theme: resolved } }));
    document.dispatchEvent(new CustomEvent("lml-skin-change", { detail: { skin: appliedSkin } }));

    try {
      const current = await invoke<GeneralSettingsPayload>("get_general_settings").catch(() => ({}));
      const merged =
        current && typeof current === "object" ? { ...current } : defaultGeneralSettings();
      merged.close_behavior = form.closeBehavior;
      merged.autostart_enabled = form.autostartEnabled;
      merged.start_minimized = form.startMinimized;
      merged.theme_mode = theme_mode;
      merged.ui_skin = ui_skin;
      merged.webstack_mirror_url = form.webstackMirrorUrl.trim() || DEFAULT_WEBSTACK_MIRROR_URL;
      merged.webstack_sync_interval_minutes = Math.min(
        10080,
        Math.max(0, form.webstackSyncIntervalMinutes || 0)
      );

      await invoke("update_general_settings", { cfg: merged });
      await invoke("save_llm_settings", { cfg: readLlmForm(llm) });
      disposeHomePageAgent();
      setSavedApiKey(llm.api_key);

      if (isTauriRuntime()) {
        try {
          if (form.autostartEnabled) await enableAutostart();
          else await disableAutostart();
        } catch (e) {
          setSaveStatus(`已保存配置，但更新系统自启动状态失败：${String(e)}`);
          setSaveStatusColor("var(--color-danger)");
          setSaving(false);
          return;
        }
      }

      setSaveStatus("已保存");
      setSaveStatusColor("var(--color-success)");
    } catch (e) {
      setSaveStatus(String(e));
      setSaveStatusColor("var(--color-danger)");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <p className="loading">
        <span className="spinner" />
        加载中…
      </p>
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
      <header className="settings-console-head general-page-head">
        <span className="settings-console-kicker">general</span>
        <h1 className="settings-page-title">通用</h1>
        <p className="settings-console-lead general-page-hint">关闭行为与自启动，系统级配置。</p>
      </header>

      <div className="general-blocks">
        <section className="general-block" aria-labelledby="general-theme-title">
          <h2 id="general-theme-title" className="general-block-title">
            <TitleWithHint title="外观主题" hint="应用使用亮色、暗色，或跟随系统主题。" />
          </h2>
          <div className="general-option-list" role="radiogroup" aria-label="外观主题">
            {themeOptions.map((opt) => (
              <label
                key={opt.value}
                className={`general-option-row ${form.themeMode === opt.value ? "is-selected" : ""}`}
              >
                <input
                  type="radio"
                  name="general-theme"
                  value={opt.value}
                  checked={form.themeMode === opt.value}
                  className="general-option-radio"
                  onChange={() => applyThemeChange(opt.value)}
                />
                <span className="general-option-key">{opt.key}</span>
                <span className="general-option-desc">{opt.desc}</span>
              </label>
            ))}
          </div>
          <p className="general-block-note">切换后立即生效，并记住当前主题模式。</p>
        </section>

        <section className="general-block" aria-labelledby="general-skin-title">
          <h2 id="general-skin-title" className="general-block-title">
            <TitleWithHint
              title="界面皮肤"
              hint="工业默认、终端神社、Dracula 三套可选。NEON SHRINE 与 Dracula 推荐搭配暗色模式。"
            />
          </h2>
          <div className="general-option-list" role="radiogroup" aria-label="界面皮肤">
            {UI_SKINS.map((skin) => (
              <label
                key={skin.id}
                className={`general-option-row ${form.uiSkin === skin.id ? "is-selected" : ""}`}
              >
                <input
                  type="radio"
                  name="general-skin"
                  value={skin.id}
                  checked={form.uiSkin === skin.id}
                  className="general-option-radio"
                  onChange={() => applySkinChange(skin.id)}
                />
                <span className="skin-preview-row">
                  <span className={`skin-preview skin-preview-${skin.id}`} aria-hidden="true" />
                  <span className="skin-option-text">
                    <span className="general-option-key">{skin.label}</span>
                    <span className="skin-option-subtitle">{skin.subtitle}</span>
                    <span className="general-option-desc">{skin.desc}</span>
                  </span>
                </span>
              </label>
            ))}
          </div>
          <p className="general-block-note">切换后立即预览；点击「保存」写入 config.toml 的 ui_skin 字段。</p>
        </section>

        <section className="general-block" aria-labelledby="general-close-title">
          <h2 id="general-close-title" className="general-block-title">
            <TitleWithHint title="关闭行为" hint="点关闭按钮时：收起到托盘或直接退出。" />
          </h2>
          <div className="general-option-list" role="radiogroup" aria-label="关闭行为">
            {closeOptions.map((opt) => (
              <label
                key={opt.value}
                className={`general-option-row ${form.closeBehavior === opt.value ? "is-selected" : ""}`}
              >
                <input
                  type="radio"
                  name="close-behavior"
                  value={opt.value}
                  checked={form.closeBehavior === opt.value}
                  className="general-option-radio"
                  onChange={() => setForm((f) => ({ ...f, closeBehavior: opt.value }))}
                />
                <span className="general-option-key">{opt.key}</span>
                <span className="general-option-desc">{opt.desc}</span>
              </label>
            ))}
          </div>
          <p className="general-block-note">托盘菜单中仍可随时选择「退出」。</p>
        </section>

        <section className="general-block" aria-labelledby="general-autostart-title">
          <h2 id="general-autostart-title" className="general-block-title">
            <TitleWithHint title="开机自启动" hint="登录系统时是否自动启动本应用。" />
          </h2>
          <div className="general-switch-rows">
            <div className="general-switch-row flex items-center gap-3">
              <Switch
                id="general-autostart"
                checked={form.autostartEnabled}
                onCheckedChange={(checked) =>
                  setForm((f) => ({
                    ...f,
                    autostartEnabled: checked,
                    startMinimized: checked ? f.startMinimized : false,
                  }))
                }
              />
              <Label htmlFor="general-autostart" className="general-option-key cursor-pointer">
                开机自启动
              </Label>
            </div>
            <div className="general-switch-row general-switch-row-sub flex items-center gap-3">
              <Switch
                id="general-start-minimized"
                checked={form.startMinimized}
                disabled={!form.autostartEnabled}
                onCheckedChange={(checked) => setForm((f) => ({ ...f, startMinimized: checked }))}
              />
              <Label htmlFor="general-start-minimized" className="general-option-desc cursor-pointer">
                启动时最小化（仅托盘，不弹窗）
              </Label>
            </div>
          </div>
          <p className="general-block-note">
            {actualAutostart == null
              ? "无法检测系统自启动注册状态。"
              : actualAutostart
                ? "当前：已注册"
                : "当前：未注册"}
          </p>
        </section>

        <section className="general-block" aria-labelledby="general-llm-title">
          <h2 id="general-llm-title" className="general-block-title">
            <TitleWithHint
              title="页面自动化 LLM"
              hint="OpenAI 兼容接口，供侧栏「页面自动化」使用；保存后写入 config.toml 的 [llm] 段。"
            />
          </h2>
          <div className="general-webstack-field">
            <Label className="general-webstack-label" htmlFor="general-llm-base-url">
              接口地址
            </Label>
            <Input
              type="url"
              id="general-llm-base-url"
              className="general-webstack-input"
              placeholder="https://api.deepseek.com/v1"
              value={llm.base_url}
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => setLlm((l) => ({ ...l, base_url: e.target.value }))}
            />
          </div>
          <div className="general-webstack-field">
            <Label className="general-webstack-label" htmlFor="general-llm-api-key">
              API Key
            </Label>
            <div className="general-llm-input-col">
              <Input
                type="password"
                id="general-llm-api-key"
                className="general-webstack-input"
                placeholder="sk-..."
                value={llm.api_key}
                autoComplete="off"
                onChange={(e) => setLlm((l) => ({ ...l, api_key: e.target.value }))}
              />
              <span className="general-webstack-suffix">
                {savedApiKey ? `已保存 ${llmMaskKey(savedApiKey)}` : "未配置"}
              </span>
            </div>
          </div>
          <div className="general-webstack-field">
            <Label className="general-webstack-label" htmlFor="general-llm-model">
              模型
            </Label>
            <Input
              type="text"
              id="general-llm-model"
              className="general-webstack-input"
              placeholder="deepseek-chat"
              value={llm.model}
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => setLlm((l) => ({ ...l, model: e.target.value }))}
            />
          </div>
          <div className="general-webstack-field general-webstack-sync-row">
            <span className="general-webstack-label">连接测试</span>
            <div className="general-webstack-sync-actions">
              <Button type="button" variant="outline" size="sm" disabled={llmTesting} onClick={handleLlmTest}>
                {llmTesting ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : null}
                测试连接
              </Button>
              <span
                id="general-llm-test-detail"
                className="general-webstack-sync-now-status"
                style={{ color: llmTestColor || undefined }}
                aria-live="polite"
              >
                {llmTestDetail}
              </span>
            </div>
          </div>
          <p className="settings-console-note">
            API Key 以明文写入 <code>config.toml</code> 的 <code>[llm]</code>{" "}
            段，请勿共享配置文件或提交到版本库；本机请限制对{" "}
            <code>%USERPROFILE%\.lml-tool</code> 的访问权限。
          </p>
        </section>

        <section className="general-block" aria-labelledby="general-webstack-title">
          <h2 id="general-webstack-title" className="general-block-title">
            <TitleWithHint
              title="在线导航镜像"
              hint="从 webstack 风格 YAML 同步「网页导航 → 在线导航镜像」卡片；请填写可直链下载的 raw 地址（不要用 GitHub blob 网页链接）。"
            />
          </h2>
          <div className="general-webstack-field">
            <Label className="general-webstack-label" htmlFor="general-webstack-url">
              镜像 URL
            </Label>
            <Input
              type="text"
              id="general-webstack-url"
              className="general-webstack-input"
              value={form.webstackMirrorUrl}
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => setForm((f) => ({ ...f, webstackMirrorUrl: e.target.value }))}
            />
          </div>
          <div className="general-webstack-field">
            <Label className="general-webstack-label" htmlFor="general-webstack-sync">
              同步间隔（分钟）
            </Label>
            <Input
              type="number"
              id="general-webstack-sync"
              className="general-webstack-input general-webstack-input-narrow"
              min={0}
              max={10080}
              step={1}
              value={form.webstackSyncIntervalMinutes}
              onChange={(e) =>
                setForm((f) => ({
                  ...f,
                  webstackSyncIntervalMinutes: parseInt(e.target.value, 10) || 0,
                }))
              }
            />
            <span className="general-webstack-suffix">0 表示不自动拉取，需点击下方按钮手动同步</span>
          </div>
          <div className="general-webstack-field general-webstack-sync-row">
            <span className="general-webstack-label">镜像数据</span>
            <div className="general-webstack-sync-actions">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={webstackSyncing}
                onClick={handleWebstackSyncNow}
              >
                {webstackSyncing ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : null}
                立即同步在线导航
              </Button>
              <span
                className="general-webstack-sync-now-status"
                style={{ color: webstackSyncColor || undefined }}
                aria-live="polite"
              >
                {webstackSyncStatus}
              </span>
            </div>
          </div>
          <p className="general-block-note">
            与 MCP 等选项保存在 config.toml 的 [general] 段；保存本页时会合并当前已有配置，不会清空其他段。
          </p>
        </section>
      </div>

      <div className="general-save-row settings-console-foot">
        <Button type="button" disabled={saving} onClick={handleSave}>
          {saving ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : null}
          保存
        </Button>
        <span className="settings-save-status" style={{ color: saveStatusColor || undefined }}>
          {saveStatus}
        </span>
      </div>
    </>
  );
}
