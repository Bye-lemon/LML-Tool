import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import CodeMirror from "@uiw/react-codemirror";
import { oneDark } from "@codemirror/theme-one-dark";
import { EditorView } from "@codemirror/view";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { LML_CONFIG_CHANGED_EVENT } from "@/lib/tools";
import { parseTomlSafe, stringifyToml } from "../../config-editor/toml.js";
import { renderFormEditor, RAW_MODE, EDITOR_MODE } from "../../config-editor.js";
import { CONFIG_SAVE_BAR_COLLAPSED_KEY, type ConfigFeature } from "./settingsConstants";

interface ConfigEditorPanelProps {
  feature: ConfigFeature;
}

interface ConfigSample {
  id: string;
  content: string;
}

type EditorMode = typeof RAW_MODE | typeof EDITOR_MODE;

export default function ConfigEditorPanel({ feature }: ConfigEditorPanelProps) {
  const isFullConfig = feature.id === "full";
  const [configDir, setConfigDir] = useState("…");
  const [mode, setMode] = useState<EditorMode>(RAW_MODE);
  const [rawContent, setRawContent] = useState("");
  const [lastLoadedContent, setLastLoadedContent] = useState("");
  const [saveStatus, setSaveStatus] = useState("");
  const [saveStatusColor, setSaveStatusColor] = useState("");
  const [saving, setSaving] = useState(false);
  const [usingDefault, setUsingDefault] = useState(false);
  const [saveBarCollapsed, setSaveBarCollapsed] = useState(true);
  const [cmTheme, setCmTheme] = useState<"light" | "dark">(() =>
    document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light"
  );

  const editorPanelRef = useRef<HTMLDivElement>(null);
  const formGetValueRef = useRef<(() => Record<string, unknown>) | null>(null);
  const [editorMountKey, setEditorMountKey] = useState(0);

  useEffect(() => {
    invoke<string>("get_config_dir")
      .then((path) => setConfigDir(path))
      .catch(() => {});
  }, []);

  useEffect(() => {
    try {
      const stored = localStorage.getItem(CONFIG_SAVE_BAR_COLLAPSED_KEY);
      setSaveBarCollapsed(stored == null ? true : stored === "1");
    } catch {
      setSaveBarCollapsed(true);
    }
  }, []);

  useEffect(() => {
    const updateTheme = () => {
      const isDark = document.documentElement.getAttribute("data-theme") === "dark";
      const skin = document.documentElement.getAttribute("data-skin") || "industrial";
      setCmTheme(isDark || skin === "dracula" ? "dark" : "light");
    };
    document.addEventListener("lml-theme-change", updateTheme);
    document.addEventListener("lml-skin-change", updateTheme);
    return () => {
      document.removeEventListener("lml-theme-change", updateTheme);
      document.removeEventListener("lml-skin-change", updateTheme);
    };
  }, []);

  const loadContent = useCallback(async () => {
    try {
      const content = await invoke<string>("read_config_file", { name: feature.file });
      const value = content ?? "";
      setLastLoadedContent(value);
      setRawContent(value);
      setSaveStatus("");
      setMode(RAW_MODE);
      setEditorMountKey((k) => k + 1);
      formGetValueRef.current = null;
    } catch (e) {
      setLastLoadedContent("");
      setRawContent("");
      setSaveStatus(String(e));
      setSaveStatusColor("var(--color-danger)");
    }
  }, [feature.file]);

  useEffect(() => {
    loadContent();
  }, [loadContent]);

  const mountFormEditor = useCallback(
    (data: Record<string, unknown> | null) => {
      const panel = editorPanelRef.current;
      if (!panel) return;
      panel.innerHTML = "";
      const root = document.createElement("div");
      root.className = "config-form-root";
      panel.appendChild(root);
      const result = renderFormEditor(root, feature.id, data);
      formGetValueRef.current = result.getValue as () => Record<string, unknown>;
    },
    [feature.id]
  );

  useEffect(() => {
    if (mode !== EDITOR_MODE) return;
    const data = parseTomlSafe(rawContent);
    mountFormEditor(data && typeof data === "object" ? (data as Record<string, unknown>) : {});
    return () => {
      if (editorPanelRef.current) editorPanelRef.current.innerHTML = "";
      formGetValueRef.current = null;
    };
  }, [mode, mountFormEditor, editorMountKey]);

  const getContentFromCurrentMode = useCallback((): string => {
    if (mode === RAW_MODE) return rawContent;
    if (mode === EDITOR_MODE && formGetValueRef.current) {
      return stringifyToml(formGetValueRef.current());
    }
    return "";
  }, [mode, rawContent]);

  const handleModeChange = (nextMode: string) => {
    const m = nextMode as EditorMode;
    if (m === mode) return;

    if (m === RAW_MODE) {
      if (mode === EDITOR_MODE && formGetValueRef.current) {
        try {
          setRawContent(stringifyToml(formGetValueRef.current()));
        } catch {
          /* keep raw */
        }
      }
      setMode(RAW_MODE);
    } else {
      setMode(EDITOR_MODE);
      setEditorMountKey((k) => k + 1);
    }
  };

  const handleReset = () => {
    setRawContent(lastLoadedContent);
    if (mode === EDITOR_MODE) {
      setEditorMountKey((k) => k + 1);
    }
    setSaveStatus("已重置为上次加载的版本");
    setSaveStatusColor("var(--color-success)");
    setTimeout(() => setSaveStatus(""), 2000);
  };

  const handleUseDefault = async () => {
    let defaultContent = "";
    try {
      const list = await invoke<ConfigSample[]>("list_config_samples");
      const sample = (list || []).find((s) => s.id === feature.defaultSampleId);
      defaultContent = sample ? sample.content : "";
    } catch {
      /* ignore */
    }
    if (!defaultContent) {
      setSaveStatus("无法获取默认模板");
      setSaveStatusColor("var(--color-danger)");
      return;
    }

    setUsingDefault(true);
    try {
      await invoke("write_config_file", { name: feature.file, content: defaultContent });
      setLastLoadedContent(defaultContent);
      setRawContent(defaultContent);
      setSaveStatus(`已用默认模板写入 ${feature.file}`);
      setSaveStatusColor("var(--color-success)");
      document.dispatchEvent(
        new CustomEvent(LML_CONFIG_CHANGED_EVENT, { detail: { featureId: feature.id } })
      );
      if (mode === EDITOR_MODE) {
        setEditorMountKey((k) => k + 1);
      }
    } catch (e) {
      setSaveStatus(String(e));
      setSaveStatusColor("var(--color-danger)");
    } finally {
      setUsingDefault(false);
    }
  };

  const handleSave = async () => {
    if (isFullConfig) {
      const ok = window.confirm(
        "保存将覆盖整个 config.toml（包含 EC2、网络、代理等所有段）。确定继续？"
      );
      if (!ok) return;
    }

    setSaving(true);
    setSaveStatus("");
    try {
      const content = getContentFromCurrentMode();
      await invoke("write_config_file", { name: feature.file, content });
      setLastLoadedContent(content);
      setRawContent(content);
      setSaveStatus("已保存");
      setSaveStatusColor("var(--color-success)");
      document.dispatchEvent(
        new CustomEvent(LML_CONFIG_CHANGED_EVENT, { detail: { featureId: feature.id } })
      );
    } catch (e) {
      setSaveStatus(String(e));
      setSaveStatusColor("var(--color-danger)");
    } finally {
      setSaving(false);
    }
  };

  const toggleSaveBar = () => {
    const next = !saveBarCollapsed;
    setSaveBarCollapsed(next);
    try {
      localStorage.setItem(CONFIG_SAVE_BAR_COLLAPSED_KEY, next ? "1" : "0");
    } catch {
      /* ignore */
    }
  };

  const cmExtensions = useMemo(
    () => [EditorView.lineWrapping, ...(cmTheme === "dark" ? [oneDark] : [])],
    [cmTheme]
  );

  const configNote =
    feature.id === "ec2"
      ? "AWS 凭证以明文保存在 config.toml，请勿共享该目录或提交到版本库。"
      : "";

  const title = `${feature.label} 配置`;
  const leadText = isFullConfig ? (
    <>
      目录 <code>{configDir}</code> · 编辑完整 <strong>{feature.file}</strong>
      （保存将覆盖全部配置段，建议优先使用分模块编辑器）
    </>
  ) : (
    <>
      目录 <code>{configDir}</code> · 编辑 <strong>{feature.file}</strong> 对应片段（合并写入 config.toml）
    </>
  );

  return (
    <>
      <header className="settings-console-head config-feature-head">
        <span className="settings-console-kicker">{feature.file}</span>
        <h1 className="settings-page-title">{title}</h1>
        <p className="settings-console-lead">{leadText}</p>
        {configNote ? <p className="settings-console-note">{configNote}</p> : null}
      </header>

      <div className="toolbar config-toolbar settings-console-toolbar">
        <Tabs value={mode} onValueChange={handleModeChange}>
          <TabsList className="net-tabs config-editor-tabs h-auto bg-transparent p-0">
            <TabsTrigger value={RAW_MODE} className="net-tab data-[state=active]:active">
              Raw
            </TabsTrigger>
            {!isFullConfig ? (
              <TabsTrigger value={EDITOR_MODE} className="net-tab data-[state=active]:active">
                Editor
              </TabsTrigger>
            ) : null}
          </TabsList>
        </Tabs>
      </div>

      <div
        id="config-raw-panel"
        className={`config-panel config-panel-raw net-tab-panel ${mode === RAW_MODE ? "" : "net-tab-panel-hidden"}`}
        role="tabpanel"
        hidden={mode !== RAW_MODE}
      >
        <div className="config-raw-wrap min-h-[320px] overflow-hidden rounded-md border">
          <CodeMirror
            value={rawContent}
            height="min(60vh, 480px)"
            extensions={cmExtensions}
            onChange={(value) => setRawContent(value)}
            basicSetup={{ lineNumbers: true }}
          />
        </div>
      </div>

      <div
        id="config-editor-panel"
        ref={editorPanelRef}
        className={`config-panel config-panel-editor net-tab-panel ${mode === EDITOR_MODE ? "" : "net-tab-panel-hidden"}`}
        role="tabpanel"
        hidden={mode !== EDITOR_MODE}
      />

      <div
        className={`toolbar config-save-bar settings-console-foot ${saveBarCollapsed ? "is-collapsed" : ""}`}
        id="config-save-bar"
      >
        <Button
          type="button"
          variant="link"
          className="config-save-toggle h-auto p-0"
          aria-expanded={!saveBarCollapsed}
          title={saveBarCollapsed ? "展开底部工具条" : "折叠底部工具条"}
          onClick={toggleSaveBar}
        >
          <span className="config-save-toggle-icon" aria-hidden="true">
            {saveBarCollapsed ? "▸" : "▾"}
          </span>
          <span className="config-save-toggle-text">{saveBarCollapsed ? "展开" : "收起"}</span>
        </Button>
        <div className="config-save-content">
          <div className="config-save-actions">
            <Button type="button" variant="secondary" disabled={usingDefault} onClick={handleUseDefault}>
              {usingDefault ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : null}
              用默认模板创建
            </Button>
            <Button type="button" variant="link" className="h-auto p-0" title="重置为上次加载的版本" onClick={handleReset}>
              重置
            </Button>
          </div>
          <div className="config-save-actions">
            <Button type="button" disabled={saving} onClick={handleSave}>
              {saving ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : null}
              保存
            </Button>
            <span className="settings-save-status" style={{ color: saveStatusColor || undefined }}>
              {saveStatus}
            </span>
          </div>
        </div>
      </div>
    </>
  );
}
