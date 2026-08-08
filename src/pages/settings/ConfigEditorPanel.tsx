import { useCallback, useEffect, useMemo, useRef, useState, Suspense } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { oneDark } from "@codemirror/theme-one-dark";
import { EditorView } from "@codemirror/view";
import { lightSyntaxHighlighting, tomlLanguage } from "./codemirror-toml";
import { Spinner } from "@/components/ui/spinner";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { FadeIn } from "@/components/layout/motion";
import { useModals } from "@/components/layout/ConfirmProvider";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { toast } from "@/lib/toast";
import { parseTomlSafe, stringifyToml } from "@/lib/toml";
import { useResolvedEditorTheme } from "@/hooks/useResolvedEditorTheme";
import { useConfigDirQuery } from "@/hooks/useQueries";
import { useWriteConfigFileMutation } from "@/hooks/useMutations";
import * as api from "@/lib/tauri-commands";
import { CONFIG_SAVE_BAR_COLLAPSED_KEY, type ConfigFeature } from "./settingsConstants";
import { getReactConfigForm, hasReactConfigForm } from "./config-forms/registry";
import type { ConfigFormHandle } from "./config-forms/types";

interface ConfigEditorPanelProps {
  feature: ConfigFeature;
}

const RAW_MODE = "raw";
const EDITOR_MODE = "editor";

type EditorMode = typeof RAW_MODE | typeof EDITOR_MODE;

export default function ConfigEditorPanel({ feature }: ConfigEditorPanelProps) {
  const { showConfirm } = useModals();
  const writeConfig = useWriteConfigFileMutation();
  const isFullConfig = feature.id === "full";
  const useReactForm = hasReactConfigForm(feature.id);
  const ReactConfigForm = getReactConfigForm(feature.id);

  const { data: configDir = "…" } = useConfigDirQuery();
  const [mode, setMode] = useState<EditorMode>(isFullConfig ? RAW_MODE : EDITOR_MODE);
  const [rawContent, setRawContent] = useState("");
  const [lastLoadedContent, setLastLoadedContent] = useState("");
  const [saving, setSaving] = useState(false);
  const [usingDefault, setUsingDefault] = useState(false);
  const [saveBarCollapsed, setSaveBarCollapsed] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const editorTheme = useResolvedEditorTheme();

  const configFormRef = useRef<ConfigFormHandle>(null);
  const [editorMountKey, setEditorMountKey] = useState(0);

  useEffect(() => {
    try {
      const stored = localStorage.getItem(CONFIG_SAVE_BAR_COLLAPSED_KEY);
      setSaveBarCollapsed(stored == null ? true : stored === "1");
    } catch {
      setSaveBarCollapsed(true);
    }
  }, []);

  const loadContent = useCallback(async () => {
    try {
      const content = await api.readConfigFile(feature.file);
      const value = content ?? "";
      setLastLoadedContent(value);
      setRawContent(value);
      setEditorMountKey((k) => k + 1);
      setFormError(null);
    } catch (e) {
      setLastLoadedContent("");
      setRawContent("");
      toast.error("加载配置失败", String(e));
    }
  }, [feature.file]);

  useEffect(() => {
    void loadContent();
  }, [loadContent]);

  const editorInitialData = useMemo(() => {
    const data = parseTomlSafe(rawContent);
    return data && typeof data === "object" ? data : {};
  }, [rawContent]);

  const readEditorValue = useCallback((): Record<string, unknown> | null => {
    if (!configFormRef.current) return null;
    try {
      setFormError(null);
      return configFormRef.current.getValue();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setFormError(msg);
      throw e;
    }
  }, []);

  const getContentFromCurrentMode = useCallback((): string => {
    if (mode === RAW_MODE) return rawContent;
    const value = readEditorValue();
    if (value) return stringifyToml(value);
    return "";
  }, [mode, rawContent, readEditorValue]);

  const handleModeChange = (nextMode: string) => {
    const m = nextMode as EditorMode;
    if (m === mode) return;

    if (m === RAW_MODE) {
      if (mode === EDITOR_MODE && useReactForm) {
        try {
          const value = readEditorValue();
          if (value) setRawContent(stringifyToml(value));
        } catch {
          return;
        }
      }
      setMode(RAW_MODE);
    } else {
      setMode(EDITOR_MODE);
      setEditorMountKey((k) => k + 1);
      setFormError(null);
    }
  };

  const handleReset = () => {
    setRawContent(lastLoadedContent);
    if (mode === EDITOR_MODE) {
      setEditorMountKey((k) => k + 1);
    }
    setFormError(null);
    toast.info("已重置为上次加载的版本");
  };

  const handleUseDefault = async () => {
    let defaultContent = "";
    try {
      const list = await api.listConfigSamples();
      const sample = (list || []).find((s) => s.id === feature.defaultSampleId);
      defaultContent = sample ? sample.content : "";
    } catch {
      /* ignore */
    }
    if (!defaultContent) {
      toast.error("无法获取默认模板");
      return;
    }

    setUsingDefault(true);
    try {
      await writeConfig.mutateAsync({ name: feature.file, content: defaultContent, featureId: feature.id });
      setLastLoadedContent(defaultContent);
      setRawContent(defaultContent);
      toast.success(`已用默认模板写入 ${feature.file}`);
      if (mode === EDITOR_MODE) {
        setEditorMountKey((k) => k + 1);
      }
    } catch (e) {
      toast.error("写入默认模板失败", String(e));
    } finally {
      setUsingDefault(false);
    }
  };

  const handleSave = async () => {
    if (isFullConfig) {
      const ok = await showConfirm(
        "覆盖完整配置",
        "保存将覆盖整个 config.toml（包含 EC2、网络、代理等所有段）。确定继续？",
      );
      if (!ok) return;
    }

    setSaving(true);
    try {
      const content = getContentFromCurrentMode();
      await writeConfig.mutateAsync({ name: feature.file, content, featureId: feature.id });
      setLastLoadedContent(content);
      setRawContent(content);
      setFormError(null);
      toast.success("配置已保存");
    } catch (e) {
      if (e instanceof Error && e.message && mode === EDITOR_MODE) {
        toast.error("保存失败", e.message);
      } else {
        toast.error("保存失败", String(e));
      }
    } finally {
      setSaving(false);
    }
  };

  const cmExtensions = useMemo(
    () => [
      EditorView.lineWrapping,
      tomlLanguage,
      EditorView.theme({
        "&": {
          backgroundColor: "hsl(var(--card))",
          color: "hsl(var(--foreground))",
        },
        ".cm-content": {
          caretColor: "hsl(var(--primary))",
        },
        ".cm-cursor, .cm-dropCursor": {
          borderLeftColor: "hsl(var(--primary))",
        },
        "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, &.cm-focused .cm-content ::selection": {
          backgroundColor: "hsl(var(--primary) / 0.22) !important",
        },
        ".cm-gutters": {
          backgroundColor: "hsl(var(--muted))",
          color: "hsl(var(--muted-foreground))",
          borderRight: "1px solid hsl(var(--border))",
        },
        ".cm-activeLineGutter": {
          backgroundColor: "hsl(var(--muted))",
        },
      }),
      ...(editorTheme === "dark" ? [oneDark] : [lightSyntaxHighlighting]),
    ],
    [editorTheme],
  );

  const configNote = feature.id === "ec2" ? "AWS 凭证以明文保存在 config.toml，请勿共享该目录或提交到版本库。" : "";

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
      <ToolPageHead kicker={feature.file} title={title} lead={leadText} note={configNote || undefined} />

      <Tabs value={mode} onValueChange={handleModeChange} className="mb-4">
        <TabsList>
          <TabsTrigger value={RAW_MODE}>Raw</TabsTrigger>
          {!isFullConfig && useReactForm ? <TabsTrigger value={EDITOR_MODE}>Editor</TabsTrigger> : null}
        </TabsList>
      </Tabs>

      {formError && mode === EDITOR_MODE ? (
        <Alert variant="destructive" className="mb-4">
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      ) : null}

      <div
        id="config-raw-panel"
        className={mode === RAW_MODE ? "block" : "hidden"}
        role="tabpanel"
        hidden={mode !== RAW_MODE}
      >
        <FadeIn>
          <Card className="overflow-hidden">
            <CardContent className="config-codemirror-wrap p-0">
              <CodeMirror
                value={rawContent}
                height="min(60vh, 480px)"
                theme={editorTheme}
                extensions={cmExtensions}
                onChange={(value) => setRawContent(value)}
                basicSetup={{ lineNumbers: true, foldGutter: true }}
              />
            </CardContent>
          </Card>
        </FadeIn>
      </div>

      <div
        id="config-editor-panel"
        className={mode === EDITOR_MODE ? "block space-y-4" : "hidden"}
        role="tabpanel"
        hidden={mode !== EDITOR_MODE}
      >
        {mode === EDITOR_MODE && useReactForm && ReactConfigForm ? (
          <Suspense
            fallback={
              <div className="flex justify-center py-12">
                <Spinner />
              </div>
            }
          >
            <ReactConfigForm key={editorMountKey} ref={configFormRef} initialData={editorInitialData} />
          </Suspense>
        ) : null}
      </div>

      <Card className="sticky bottom-0 z-10 mt-6" id="config-save-bar">
        <CardContent className="flex flex-wrap items-center gap-3 p-4">
          <Collapsible
            open={!saveBarCollapsed}
            onOpenChange={(open) => {
              setSaveBarCollapsed(!open);
              try {
                localStorage.setItem(CONFIG_SAVE_BAR_COLLAPSED_KEY, !open ? "1" : "0");
              } catch {
                /* ignore */
              }
            }}
          >
            <CollapsibleTrigger asChild>
              <Button type="button" variant="ghost" size="sm" aria-expanded={!saveBarCollapsed}>
                {saveBarCollapsed ? "展开操作" : "收起操作"}
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent className="flex flex-wrap items-center gap-3 pt-3 data-[state=closed]:hidden">
              <Button type="button" variant="secondary" disabled={usingDefault} onClick={handleUseDefault}>
                {usingDefault ? <Spinner size="sm" /> : null}
                用默认模板创建
              </Button>
              <Button type="button" variant="outline" onClick={handleReset}>
                重置
              </Button>
            </CollapsibleContent>
          </Collapsible>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <Button type="button" disabled={saving} onClick={handleSave}>
              {saving ? <Spinner size="sm" /> : null}
              保存
            </Button>
          </div>
        </CardContent>
      </Card>
    </>
  );
}
