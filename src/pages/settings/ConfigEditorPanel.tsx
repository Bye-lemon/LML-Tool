import { useUnsavedChanges } from "@/hooks/useUnsavedChanges";
import { useCallback, useEffect, useMemo, useRef, useState, Suspense } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { EditorView } from "@codemirror/view";
import { fluentDarkSyntaxHighlighting, lightSyntaxHighlighting, tomlLanguage } from "./codemirror-toml";
import { Spinner } from "@/components/ui/spinner";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { FadeIn } from "@/components/layout/motion";
import { useModals } from "@/components/layout/ConfirmProvider";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Copy, MoreHorizontal, RotateCcw } from "@/components/ui/fluent-icons";
import { toast } from "@/lib/toast";
import { parseTomlSafe, stringifyToml } from "@/lib/toml";
import { useResolvedEditorTheme } from "@/hooks/useResolvedEditorTheme";
import { useWriteConfigFileMutation } from "@/hooks/useMutations";
import { cn } from "@/lib/utils";
import * as api from "@/lib/tauri-commands";
import { type ConfigFeature } from "./settingsConstants";
import { REACT_CONFIG_FORM_COMPONENTS, hasReactConfigForm } from "./config-forms/registry";
import type { ConfigFormHandle } from "./config-forms/types";
import {
  parseEnvFormData,
  parseEnvProjectsFormData,
  serializeEnvForm,
  serializeEnvProjectsForm,
} from "./config-forms/serialize";

interface ConfigEditorPanelProps {
  feature: ConfigFeature;
  embedded?: boolean;
}

const RAW_MODE = "raw";
const EDITOR_MODE = "editor";

type EditorMode = typeof RAW_MODE | typeof EDITOR_MODE;

function editorDataError(content: string, featureId: string): string | null {
  const data = parseTomlSafe(content);
  if (data === null) return "TOML 语法错误，请在 TOML 中修正后再切换表单。";
  try {
    if (featureId === "env") serializeEnvForm(parseEnvFormData(data));
    if (featureId === "env-projects") serializeEnvProjectsForm(parseEnvProjectsFormData(data));
    return null;
  } catch (error) {
    return `${error instanceof Error ? error.message : String(error)}。请在 TOML 中修正。`;
  }
}

export default function ConfigEditorPanel({ feature, embedded = false }: ConfigEditorPanelProps) {
  const { showConfirm } = useModals();
  const writeConfig = useWriteConfigFileMutation();
  const isFullConfig = feature.id === "full";
  const useReactForm = hasReactConfigForm(feature.id);
  const ReactConfigForm = REACT_CONFIG_FORM_COMPONENTS[feature.id];

  const [mode, setMode] = useState<EditorMode>(isFullConfig ? RAW_MODE : EDITOR_MODE);
  const [rawContent, setRawContent] = useState("");
  const [rawDirty, setRawDirty] = useState(false);
  const [formDirty, setFormDirty] = useState(false);
  useUnsavedChanges(rawDirty);
  const hasChanges = rawDirty || formDirty;
  const [lastLoadedContent, setLastLoadedContent] = useState("");
  const [saving, setSaving] = useState(false);
  const [usingDefault, setUsingDefault] = useState(false);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">("loading");
  const editorLocked = loadState !== "ready" || usingDefault || (feature.id === "env-projects" && saving);
  const writeInFlight = useRef(false);
  const editRevision = useRef(0);
  const [formError, setFormError] = useState<string | null>(null);
  const editorTheme = useResolvedEditorTheme();

  const configFormRef = useRef<ConfigFormHandle>(null);
  const [editorMountKey, setEditorMountKey] = useState(0);
  const loadRevision = useRef({ value: 0 });
  const [previousFile, setPreviousFile] = useState(feature.file);
  if (previousFile !== feature.file) {
    setPreviousFile(feature.file);
    setLoadState("loading");
    setRawDirty(false);
    setFormDirty(false);
    setFormError(null);
  }

  const loadContent = useCallback(() => {
    const revision = ++loadRevision.current.value;
    return api
      .readConfigFile(feature.file)
      .then((content) => {
        if (revision !== loadRevision.current.value) return;
        const value = content ?? "";
        setLastLoadedContent(value);
        setRawContent(value);
        setFormDirty(false);
        const error = editorDataError(value, feature.id);
        if (error) {
          setMode(RAW_MODE);
          setFormError(error);
        } else {
          setFormError(null);
        }
        setEditorMountKey((k) => k + 1);
        setLoadState("ready");
      })
      .catch((e: unknown) => {
        if (revision !== loadRevision.current.value) return;
        setLoadState("error");
        setFormError("加载配置失败，请重试加载后再编辑或保存。");
        toast.error("加载配置失败", String(e));
      });
  }, [feature.file, feature.id]);

  useEffect(() => {
    const revisions = loadRevision.current;
    void loadContent();
    return () => {
      revisions.value++;
    };
  }, [loadContent]);

  const editorInitialData = useMemo(
    () => (editorDataError(rawContent, feature.id) ? null : parseTomlSafe(rawContent)),
    [rawContent, feature.id],
  );

  const readEditorValue = useCallback((): Record<string, unknown> | null => {
    if (!configFormRef.current) throw new Error("配置表单尚未就绪，请稍后重试。");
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
    if (editorLocked) return;
    const m = nextMode as EditorMode;
    if (m === mode) return;

    if (m === RAW_MODE) {
      if (mode === EDITOR_MODE && useReactForm) {
        try {
          const value = readEditorValue();
          if (value) {
            setRawContent(stringifyToml(value));
            if (configFormRef.current?.isDirty?.()) setRawDirty(true);
          }
        } catch {
          return;
        }
      }
      setMode(RAW_MODE);
    } else {
      const error = editorDataError(rawContent, feature.id);
      if (error) {
        setFormError(error);
        return;
      }
      setMode(EDITOR_MODE);
      setEditorMountKey((k) => k + 1);
      setFormError(null);
    }
  };

  const handleReset = async () => {
    if (
      (rawDirty || configFormRef.current?.isDirty?.()) &&
      !(await showConfirm("放弃当前修改", "将恢复为上次保存的配置，当前未保存的修改将丢失。"))
    )
      return;
    setRawDirty(false);
    setFormDirty(false);
    setRawContent(lastLoadedContent);
    const error = editorDataError(lastLoadedContent, feature.id);
    if (error) {
      setMode(RAW_MODE);
      setFormError(error);
    } else {
      setFormError(null);
    }
    if (mode === EDITOR_MODE) {
      setEditorMountKey((k) => k + 1);
    }
    toast.info("已重置为上次加载的版本");
  };

  const handleUseDefault = async () => {
    if (loadState !== "ready") return;
    if (writeInFlight.current) return;
    writeInFlight.current = true;
    setUsingDefault(true);
    try {
      const list = await api.listConfigSamples();
      const sample = (list || []).find((s) => s.id === feature.defaultSampleId);
      const defaultContent = sample?.content;
      if (!defaultContent) throw new Error("无法获取默认模板");
      const ok = await showConfirm(
        "使用默认模板",
        `将替换${feature.label}配置及当前未保存修改。${isFullConfig ? "影响全部配置段。" : "其他模块保持原配置。"}确认后写入。`,
      );
      if (!ok) return;
      await writeConfig.mutateAsync({ name: feature.file, content: defaultContent, featureId: feature.id });
      setRawDirty(false);
      setFormDirty(false);
      setLastLoadedContent(defaultContent);
      setRawContent(defaultContent);
      toast.success(`已用默认模板更新 config.toml 的${feature.label}配置`);
      if (mode === EDITOR_MODE) {
        setEditorMountKey((k) => k + 1);
      }
    } catch (e) {
      toast.error("写入默认模板失败", String(e));
    } finally {
      writeInFlight.current = false;
      setUsingDefault(false);
    }
  };

  const handleSave = async () => {
    if (loadState !== "ready") return;
    if (writeInFlight.current) return;
    writeInFlight.current = true;
    setSaving(true);
    try {
      if (isFullConfig) {
        const ok = await showConfirm(
          "覆盖完整配置",
          "保存将覆盖整个 config.toml（包含 EC2、网络、代理等所有段）。确定继续？",
        );
        if (!ok) return;
      }
      const revision = editRevision.current;
      const content = getContentFromCurrentMode();
      await writeConfig.mutateAsync({ name: feature.file, content, featureId: feature.id });
      let savedContent = content;
      if (feature.id === "env-projects") {
        const saved = parseTomlSafe(content);
        if (saved?.projects && typeof saved.projects === "object") {
          for (const section of Object.values(saved.projects)) {
            if (section && typeof section === "object") {
              delete (section as Record<string, unknown>).__source_id;
              delete (section as Record<string, unknown>).__var_renames;
            }
          }
          savedContent = stringifyToml(saved);
        }
        setRawContent(savedContent);
        setEditorMountKey((key) => key + 1);
      }
      setLastLoadedContent(savedContent);
      if (revision === editRevision.current) {
        setRawDirty(false);
        setFormDirty(false);
        configFormRef.current?.markSaved?.();
      }
      toast.success("配置已保存");
    } catch (e) {
      if (e instanceof Error && e.message && mode === EDITOR_MODE) {
        toast.error("保存失败", e.message);
      } else {
        toast.error("保存失败", String(e));
      }
    } finally {
      writeInFlight.current = false;
      setSaving(false);
    }
  };

  const handleCopyPath = async () => {
    try {
      await navigator.clipboard.writeText(configPath);
      toast.success("已复制配置路径");
    } catch (e) {
      toast.error("复制失败", String(e));
    }
  };

  const cmExtensions = useMemo(
    () => [
      EditorView.lineWrapping,
      tomlLanguage,
      EditorView.theme(
        {
          "&": {
            backgroundColor: "var(--card)",
            color: "var(--foreground)",
          },
          ".cm-content": {
            caretColor: "var(--primary)",
          },
          ".cm-cursor, .cm-dropCursor": {
            borderLeftColor: "var(--primary)",
          },
          "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, &.cm-focused .cm-content ::selection": {
            backgroundColor: "color-mix(in srgb, var(--primary) 22%, transparent) !important",
          },
          ".cm-gutters": {
            backgroundColor: "var(--muted)",
            color: "var(--muted-foreground)",
            borderRight: "1px solid var(--border)",
          },
          ".cm-activeLineGutter": {
            backgroundColor: "var(--muted)",
          },
          ".cm-activeLine": {
            backgroundColor: "color-mix(in srgb, var(--selected) 45%, transparent)",
          },
        },
        { dark: editorTheme === "dark" },
      ),
      EditorView.contentAttributes.of({
        "aria-label": isFullConfig ? "完整配置 TOML 编辑器" : `${feature.label} TOML 编辑器`,
      }),
      ...(editorTheme === "dark" ? [fluentDarkSyntaxHighlighting] : [lightSyntaxHighlighting]),
    ],
    [editorTheme, feature.label, isFullConfig],
  );

  const configPath = `~/.lml-tool/${feature.file}`;
  const configNote =
    feature.id === "ec2" ? "AWS 敏感值由 Windows 凭据管理器保存，编辑器会读取敏感值，请勿分享编辑内容。" : "";

  const leadText = isFullConfig ? "保存将覆盖 config.toml 的全部配置段。" : undefined;

  return (
    <>
      {!embedded ? <ToolPageHead headingLevel={1} title={feature.label} lead={leadText} underline /> : null}

      <Tabs value={mode} onValueChange={handleModeChange} className="mb-4">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <TabsList className="h-auto">
            {!isFullConfig && useReactForm ? <TabsTrigger value={EDITOR_MODE}>表单</TabsTrigger> : null}
            <TabsTrigger value={RAW_MODE}>TOML</TabsTrigger>
          </TabsList>

          <span
            className="border-border bg-card/60 text-muted-foreground inline-flex min-w-0 items-center gap-1.5 rounded-md border px-2.5 py-1 font-mono text-xs"
            title={configPath}
          >
            <span
              aria-hidden="true"
              className={cn(
                "h-1.5 w-1.5 shrink-0 rounded-full",
                loadState === "error" ? "bg-destructive" : hasChanges ? "bg-warning" : "bg-success",
              )}
            />
            <span className="truncate">{configPath}</span>
          </span>

          <div className="ml-auto flex items-center gap-1">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="更多操作"
                  tooltip="更多操作"
                  disabled={usingDefault}
                >
                  {usingDefault ? <Spinner size="sm" /> : <MoreHorizontal className="h-4 w-4" />}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-[11rem]">
                <DropdownMenuItem onClick={() => void handleCopyPath()}>
                  <Copy className="h-4 w-4" />
                  复制文件路径
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="text-destructive focus:text-destructive"
                  disabled={loadState !== "ready" || saving || usingDefault}
                  onClick={() => void handleUseDefault()}
                >
                  <RotateCcw className="h-4 w-4" />
                  用默认模板创建
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        {embedded && leadText ? <p className="text-muted-foreground mb-3 text-xs">{leadText}</p> : null}
        {configNote ? <p className="text-muted-foreground mb-3 text-xs">{configNote}</p> : null}

        {formError ? (
          <Alert variant="destructive" className="mb-3">
            <AlertDescription>{formError}</AlertDescription>
            {loadState === "error" && (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setLoadState("loading");
                  void loadContent();
                }}
              >
                重试加载
              </Button>
            )}
          </Alert>
        ) : null}

        {!isFullConfig && useReactForm && ReactConfigForm ? (
          <TabsContent
            value={EDITOR_MODE}
            forceMount
            className={mode === EDITOR_MODE ? "mt-0 min-w-0" : "mt-0 hidden min-w-0"}
          >
            {loadState === "loading" && (
              <div className="flex justify-center py-12">
                <Spinner />
              </div>
            )}
            {loadState === "ready" && mode === EDITOR_MODE && editorInitialData !== null ? (
              <Suspense
                fallback={
                  <div className="flex justify-center py-12">
                    <Spinner />
                  </div>
                }
              >
                <fieldset
                  className="min-w-0"
                  onChangeCapture={() => {
                    editRevision.current += 1;
                  }}
                  disabled={editorLocked}
                  inert={editorLocked}
                >
                  <ReactConfigForm
                    key={editorMountKey}
                    ref={configFormRef}
                    initialData={editorInitialData}
                    onDirtyChange={setFormDirty}
                  />
                </fieldset>
              </Suspense>
            ) : null}
          </TabsContent>
        ) : null}

        <TabsContent value={RAW_MODE} forceMount className={mode === RAW_MODE ? "mt-0 min-w-0" : "mt-0 hidden min-w-0"}>
          <FadeIn>
            <Card className="overflow-hidden">
              <CardContent className="config-codemirror-wrap p-0">
                <CodeMirror
                  value={rawContent}
                  aria-label={isFullConfig ? "完整配置 TOML 编辑器" : `${feature.label} TOML 编辑器`}
                  height={embedded ? "clamp(220px, calc(100dvh - 21rem), 520px)" : "min(62vh, 520px)"}
                  theme={editorTheme === "dark" ? "none" : "light"}
                  extensions={cmExtensions}
                  onChange={(value) => {
                    editRevision.current += 1;
                    setRawContent(value);
                    setRawDirty(value !== lastLoadedContent);
                  }}
                  editable={!editorLocked}
                  basicSetup={{ lineNumbers: true, foldGutter: true }}
                />
              </CardContent>
            </Card>
          </FadeIn>
        </TabsContent>
      </Tabs>

      <Card
        className="fluent-toolbar border-border sticky bottom-0 z-10 mt-4 shadow-[var(--shadow-raised)]"
        id="config-save-bar"
      >
        <CardContent className="flex flex-wrap items-center gap-3 px-4 py-2.5">
          <div role="status" className="text-muted-foreground flex min-w-0 items-center gap-2 text-xs">
            <span
              aria-hidden="true"
              className={cn(
                "h-2 w-2 shrink-0 rounded-full",
                usingDefault
                  ? "bg-warning"
                  : loadState === "error"
                    ? "bg-destructive"
                    : hasChanges
                      ? "bg-warning"
                      : "bg-success",
              )}
            />
            <span className={cn(hasChanges && "text-foreground font-medium")}>
              {usingDefault
                ? "正在写入默认模板…"
                : loadState === "loading"
                  ? "正在加载配置…"
                  : loadState === "error"
                    ? "加载失败"
                    : hasChanges
                      ? "有未保存更改"
                      : "已与磁盘同步"}
            </span>
          </div>

          <div className="ml-auto flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" disabled={editorLocked} onClick={handleReset}>
              重置
            </Button>
            <Button
              type="button"
              data-workbench-command="save"
              aria-keyshortcuts="Control+S"
              tooltip="保存（Ctrl+S）"
              disabled={loadState !== "ready" || saving || usingDefault}
              onClick={handleSave}
            >
              {saving ? <Spinner size="sm" /> : null}
              保存
              <kbd
                aria-hidden="true"
                className="ml-1 hidden rounded border border-current/35 px-1 text-[10px] leading-4 font-normal opacity-80 sm:inline"
              >
                Ctrl+S
              </kbd>
            </Button>
          </div>
        </CardContent>
      </Card>
    </>
  );
}
