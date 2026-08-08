import { useCallback, useEffect, useRef, useState } from "react";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { ClipboardPaste, Copy, FileCode2, FileUp, RotateCcw, Save } from "lucide-react";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { PageShell } from "@/components/layout/PageShell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { isTauriRuntime } from "@/lib/tools";
import { cn } from "@/lib/utils";
import { LoadingOverlay, FadeIn } from "@/components/layout/motion";
import * as api from "@/lib/tauri-commands";
import {
  notifyOperationError,
  notifyOperationSuccess,
  copyTextToClipboard,
  readTextFromClipboard,
} from "@/lib/feedback";
import { base64ToUint8Array, formatFileSize, resolvePath, splitBase64Input } from "@/lib/base64";

const MIME_TO_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
  "application/pdf": "pdf",
  "text/plain": "txt",
  "application/json": "json",
};

interface DecodePreview {
  valid: boolean;
  mime?: string | null;
  size?: number;
  suggestedFilename?: string;
  error?: string;
}

function fileToBase64FromBlob(file: File, withMime: boolean): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || "");
      if (withMime) resolve(dataUrl);
      else {
        const idx = dataUrl.indexOf(",");
        resolve(idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl);
      }
    };
    reader.onerror = () => reject(reader.error || new Error("读取文件失败"));
    reader.readAsDataURL(file);
  });
}

function downloadBytes(bytes: Uint8Array, mime: string | null, filename: string) {
  const blob = new Blob([Uint8Array.from(bytes)], { type: mime || "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function suggestBase64TextFilename(name: string): string {
  const raw = String(name || "").trim();
  const base = raw ? raw.replace(/\.[^./\\]+$/, "") : "encoded";
  return `${base || "encoded"}.base64.txt`;
}

export default function FileBase64Page() {
  const decodeFileInputRef = useRef<HTMLInputElement>(null);
  const inspectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeTabRef = useRef<"encode" | "decode">("encode");

  const [activeTab, setActiveTab] = useState<"encode" | "decode">("encode");
  const [withMime, setWithMime] = useState(false);
  const [encodeDropActive, setEncodeDropActive] = useState(false);
  const [decodeDropActive, setDecodeDropActive] = useState(false);

  const [currentPath, setCurrentPath] = useState("");
  const [currentFile, setCurrentFile] = useState<File | null>(null);
  const [currentFileName, setCurrentFileName] = useState("");
  const [currentFileSize, setCurrentFileSize] = useState<number | null>(null);
  const [encoding, setEncoding] = useState(false);
  const [encodeOutput, setEncodeOutput] = useState("");

  const [decodeInput, setDecodeInput] = useState("");
  const [decodeFilename, setDecodeFilename] = useState("decoded.bin");
  const [filenameEdited, setFilenameEdited] = useState(false);
  const [decodePreview, setDecodePreview] = useState<DecodePreview | null>(null);
  const [decodeStatus, setDecodeStatus] = useState("等待输入…");

  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);

  const resetEncode = useCallback(() => {
    setCurrentPath("");
    setCurrentFile(null);
    setCurrentFileName("");
    setCurrentFileSize(null);
    setEncodeOutput("");
  }, []);

  const encodeFile = useCallback(async (path: string, file: File | null, withMimeFlag: boolean) => {
    setEncoding(true);
    setEncodeOutput("");
    try {
      let result = "";
      if (path && isTauriRuntime()) {
        await api.syncFileReadAllowlist(path);
        result = await api.encodeFileAsBase64(path, withMimeFlag);
      } else if (file) {
        result = await fileToBase64FromBlob(file, withMimeFlag);
      } else {
        throw new Error("未选择文件");
      }
      setEncodeOutput(result);
    } catch (e) {
      setEncodeOutput("");
      notifyOperationError("编码失败", e);
    } finally {
      setEncoding(false);
    }
  }, []);

  const handleWithMimeChange = useCallback(
    (checked: boolean) => {
      setWithMime(checked);
      if (currentPath || currentFile) {
        void encodeFile(currentPath, currentFile, checked);
      }
    },
    [currentPath, currentFile, encodeFile],
  );

  const loadFromPath = useCallback(
    async (pathOrRef: string | { path?: string } | null | undefined) => {
      const path = resolvePath(pathOrRef);
      if (!path.trim()) {
        notifyOperationError("路径无效", "未获得有效的文件路径。");
        return;
      }
      const name = path.split(/[/\\]/).pop() || path;
      setCurrentPath(path);
      setCurrentFile(null);
      setCurrentFileName(name);
      setCurrentFileSize(null);
      await encodeFile(path, null, withMime);
    },
    [encodeFile, withMime],
  );

  const loadFromFile = useCallback(
    async (file: File) => {
      setCurrentFile(file);
      setCurrentPath("");
      setCurrentFileName(file.name);
      setCurrentFileSize(file.size);
      await encodeFile("", file, withMime);
    },
    [encodeFile, withMime],
  );

  const openEncodeFile = useCallback(async () => {
    try {
      if (!isTauriRuntime()) {
        notifyOperationError(
          "无法打开系统文件对话框",
          "当前不在桌面端运行环境。请使用拖拽加载，或用 npm run tauri dev 启动。",
        );
        return;
      }
      let file: string | { path?: string } | null = null;
      try {
        file = await openDialog({ multiple: false, directory: false });
      } catch {
        file = null;
      }
      if (!file) file = await api.pickFileForBase64();
      if (file) await loadFromPath(file);
    } catch (e) {
      notifyOperationError("选择文件失败", e);
    }
  }, [loadFromPath]);

  const inspectDecode = useCallback(
    async (text: string) => {
      if (!text.trim()) {
        setDecodePreview(null);
        setDecodeStatus("等待输入…");
        return;
      }
      if (isTauriRuntime()) {
        try {
          const res = await api.inspectBase64Payload(text);
          setDecodePreview({
            valid: true,
            mime: res?.mime,
            size: res?.size_bytes,
            suggestedFilename: res?.suggested_filename,
          });
          setDecodeStatus("可保存");
          if (!filenameEdited && res?.suggested_filename) setDecodeFilename(res.suggested_filename);
          return;
        } catch (e) {
          setDecodePreview({ valid: false, error: String(e) });
          setDecodeStatus(String(e).replace(/^Error:\s*/, ""));
          return;
        }
      }
      const parsed = splitBase64Input(text);
      if (!parsed.valid) {
        setDecodePreview({ valid: false, error: parsed.error || "Base64 内容无效" });
        setDecodeStatus(parsed.error || "内容无效");
        return;
      }
      try {
        base64ToUint8Array(parsed.payload);
        const ext = parsed.mime ? MIME_TO_EXT[parsed.mime] || "bin" : "bin";
        setDecodePreview({
          valid: true,
          mime: parsed.mime,
          size: parsed.size,
          suggestedFilename: `decoded.${ext}`,
        });
        setDecodeStatus("可保存");
        if (!filenameEdited) setDecodeFilename(`decoded.${ext}`);
      } catch {
        setDecodePreview({ valid: false, error: "Base64 解码失败" });
        setDecodeStatus("Base64 解码失败");
      }
    },
    [filenameEdited],
  );

  const scheduleInspect = useCallback(
    (text: string) => {
      if (inspectTimerRef.current) clearTimeout(inspectTimerRef.current);
      inspectTimerRef.current = setTimeout(() => void inspectDecode(text), 280);
    },
    [inspectDecode],
  );

  const loadDecodeText = useCallback(
    (text: string) => {
      setDecodeInput(text);
      setFilenameEdited(false);
      scheduleInspect(text);
    },
    [scheduleInspect],
  );

  const openDecodeTextFile = useCallback(async () => {
    try {
      if (isTauriRuntime()) {
        let file: string | { path?: string } | null = null;
        try {
          file = await openDialog({
            multiple: false,
            directory: false,
            filters: [{ name: "文本文档", extensions: ["txt", "base64", "text", "md", "json"] }],
          });
        } catch {
          file = null;
        }
        if (!file) file = await api.pickFileForBase64();
        if (!file) return;
        const path = resolvePath(file);
        await api.syncFileReadAllowlist(path);
        const text = await api.readFileAsText(path);
        loadDecodeText(text);
        return;
      }
      decodeFileInputRef.current?.click();
    } catch (e) {
      notifyOperationError("打开文件失败", e);
    }
  }, [loadDecodeText]);

  const saveEncodedText = useCallback(async () => {
    const text = encodeOutput.trim();
    if (!text || text === "编码中…") {
      notifyOperationError("保存失败", "没有可保存的内容。");
      return;
    }
    const filename = suggestBase64TextFilename(currentFileName);
    try {
      if (isTauriRuntime()) {
        let savePath: string | null = null;
        try {
          savePath = await saveDialog({
            defaultPath: filename,
            filters: [{ name: "文本", extensions: ["txt", "base64"] }],
          });
        } catch {
          savePath = null;
        }
        if (!savePath) savePath = await api.pickSaveFileForDecode(filename);
        if (!savePath) return;
        await api.syncFileSaveAllowlist(savePath);
        await api.writeTextToFile(text, savePath);
        notifyOperationSuccess("文本已保存");
        return;
      }
      const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      notifyOperationSuccess("文本已保存", "已触发浏览器下载");
    } catch (e) {
      notifyOperationError("保存失败", e);
    }
  }, [encodeOutput, currentFileName]);

  const saveDecodedFile = useCallback(async () => {
    const text = decodeInput.trim();
    if (!text || !decodePreview?.valid) return;
    const filename = decodeFilename.trim() || "decoded.bin";
    try {
      if (isTauriRuntime()) {
        let savePath: string | null = null;
        try {
          savePath = (await saveDialog({ defaultPath: filename })) as string | null;
        } catch {
          savePath = null;
        }
        if (!savePath) savePath = await api.pickSaveFileForDecode(filename);
        if (!savePath) return;
        await api.syncFileSaveAllowlist(savePath);
        const res = await api.writeBase64ToFile(text, savePath);
        setDecodeStatus(`已保存 · ${formatFileSize(res?.size_bytes ?? 0)}`);
        notifyOperationSuccess("文件已保存");
        return;
      }
      const parsed = splitBase64Input(text);
      if (!parsed.valid) throw new Error("Base64 内容无效");
      downloadBytes(base64ToUint8Array(parsed.payload), parsed.mime, filename);
      setDecodeStatus("已触发下载");
      notifyOperationSuccess("文件已保存", "已触发浏览器下载");
    } catch (e) {
      notifyOperationError("保存失败", e);
    }
  }, [decodeInput, decodePreview, decodeFilename]);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlisten: (() => void) | undefined;
    (async () => {
      try {
        const mod = await import("@tauri-apps/api/window");
        const win = mod.getCurrentWindow?.();
        const onPaths = async (paths: string[] | undefined) => {
          if (!Array.isArray(paths) || !paths[0]) return;
          const p = String(paths[0]);
          if (activeTabRef.current === "encode") await loadFromPath(p);
          else {
            await api.syncFileReadAllowlist(p);
            const text = await api.readFileAsText(p);
            loadDecodeText(text);
          }
        };
        if (win?.onDragDropEvent) {
          unlisten = await win.onDragDropEvent(async (event) => {
            const payload = (event as { payload?: Record<string, unknown> })?.payload || event;
            const paths = (payload as { paths?: string[] })?.paths || (payload as { files?: string[] })?.files;
            const type = (payload as { type?: string })?.type;
            if (type === "drop") await onPaths(paths);
          });
        }
      } catch {
        /* ignore */
      }
    })();
    return () => unlisten?.();
  }, [loadFromPath, loadDecodeText]);

  const hasEncodeResult = !!encodeOutput && encodeOutput !== "编码中…";
  const hasSelectedFile = !!(currentPath || currentFile);

  return (
    <PageShell className="flex min-h-0 flex-1 flex-col">
      <ToolPageHead
        kicker="Codec"
        title="Base64 编解码"
        lead="文件与 Base64 文本互转。编码时可选择是否带 MIME 前缀；解码时自动识别 Data URI 并还原为文件。"
      />

      <Tabs
        value={activeTab}
        onValueChange={(v) => setActiveTab(v as "encode" | "decode")}
        className="flex min-h-0 flex-1 flex-col"
      >
        <TabsList className="mb-4 grid w-full max-w-md grid-cols-2">
          <TabsTrigger value="encode">文件 → Base64</TabsTrigger>
          <TabsTrigger value="decode">Base64 → 文件</TabsTrigger>
        </TabsList>

        <TabsContent value="encode" className="mt-0 flex-1">
          <FadeIn>
            <div className="grid gap-4 lg:grid-cols-2">
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">选择文件</CardTitle>
                  <CardDescription>支持任意类型，单文件上限 64 MB</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  {!hasSelectedFile ? (
                    <button
                      type="button"
                      aria-label="选择要编码的文件"
                      className={cn(
                        "flex min-h-[180px] w-full cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed p-6 text-center transition-colors",
                        encodeDropActive
                          ? "border-primary bg-primary/5 ring-primary/20 ring-2"
                          : "hover:border-primary/50 hover:bg-muted/30",
                      )}
                      onClick={() => void openEncodeFile()}
                      onDragEnter={(e) => {
                        e.preventDefault();
                        setEncodeDropActive(true);
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        setEncodeDropActive(true);
                      }}
                      onDragLeave={(e) => {
                        e.preventDefault();
                        setEncodeDropActive(false);
                      }}
                      onDrop={async (e) => {
                        e.preventDefault();
                        setEncodeDropActive(false);
                        const f = e.dataTransfer?.files?.[0];
                        if (!f) return;
                        try {
                          const anyFile = f as File & { path?: string };
                          if (anyFile.path && isTauriRuntime()) await loadFromPath(anyFile.path);
                          else await loadFromFile(f);
                        } catch (err) {
                          notifyOperationError("拖拽加载失败", err);
                        }
                      }}
                    >
                      <FileUp className="text-primary h-10 w-10" />
                      <strong className="text-sm">拖拽或点击选择文件</strong>
                    </button>
                  ) : (
                    <div className="bg-muted/30 flex flex-wrap items-center gap-2 rounded-lg border p-3 text-sm">
                      <Badge variant="secondary">已选文件</Badge>
                      <span className="font-medium break-all">{currentFileName || "未命名"}</span>
                      {currentFileSize != null && (
                        <span className="text-muted-foreground tabular-nums">{formatFileSize(currentFileSize)}</span>
                      )}
                      <Button type="button" variant="ghost" size="sm" className="ml-auto" onClick={resetEncode}>
                        <RotateCcw className="h-4 w-4" />
                        重选
                      </Button>
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card className="flex flex-col">
                <CardHeader>
                  <CardTitle className="text-base">Base64 输出</CardTitle>
                </CardHeader>
                <CardContent className="flex flex-1 flex-col gap-3">
                  <div className="flex items-center gap-2">
                    <Switch id="b64-with-mime" checked={withMime} onCheckedChange={handleWithMimeChange} />
                    <Label htmlFor="b64-with-mime" className="cursor-pointer text-sm">
                      包含 MIME 前缀 <code className="text-xs">data:…;base64,</code>
                    </Label>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!hasEncodeResult}
                      onClick={() => void copyTextToClipboard(encodeOutput, { emptyMessage: "没有可复制的内容" })}
                    >
                      <Copy className="h-4 w-4" />
                      复制
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!hasEncodeResult}
                      onClick={() => void saveEncodedText()}
                    >
                      <Save className="h-4 w-4" />
                      保存为文本
                    </Button>
                  </div>
                  <div className="relative min-h-[min(280px,38dvh)] flex-1">
                    <LoadingOverlay show={encoding} label="编码中…" className="rounded-md" />
                    <Textarea
                      readOnly
                      value={encoding ? "" : encodeOutput}
                      placeholder={encoding ? "正在编码…" : "选择文件后将在此显示 Base64…"}
                      className={cn(
                        "h-full min-h-[min(280px,38dvh)] font-mono text-xs transition-opacity duration-300",
                        encoding && "opacity-40",
                      )}
                      spellCheck={false}
                    />
                  </div>
                </CardContent>
              </Card>
            </div>
          </FadeIn>
        </TabsContent>

        <TabsContent value="decode" className="mt-0 flex-1">
          <FadeIn>
            <div className="grid gap-4 lg:grid-cols-2">
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">粘贴 Base64</CardTitle>
                  <CardDescription>支持纯 Base64 或 data URI，也可打开文本文件</CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" variant="outline" size="sm" onClick={() => void openDecodeTextFile()}>
                      <FileCode2 className="h-4 w-4" />
                      打开文本
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={async () => {
                        const text = await readTextFromClipboard({ successMessage: "已从剪贴板粘贴" });
                        if (text != null) loadDecodeText(text);
                      }}
                    >
                      <ClipboardPaste className="h-4 w-4" />
                      粘贴
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setDecodeInput("");
                        setDecodeFilename("decoded.bin");
                        setFilenameEdited(false);
                        setDecodePreview(null);
                        setDecodeStatus("等待输入…");
                      }}
                    >
                      清空
                    </Button>
                  </div>
                  <input
                    ref={decodeFileInputRef}
                    type="file"
                    className="hidden"
                    accept=".txt,.base64,.text,.md,.json,.csv,.log,text/plain"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      try {
                        loadDecodeText(await file.text());
                      } catch (err) {
                        notifyOperationError("读取文件失败", err);
                      } finally {
                        e.target.value = "";
                      }
                    }}
                  />
                  <Textarea
                    value={decodeInput}
                    onChange={(e) => {
                      setDecodeInput(e.target.value);
                      scheduleInspect(e.target.value);
                    }}
                    placeholder="粘贴 Base64 或 data:…;base64,… 内容"
                    className={cn(
                      "min-h-[min(280px,38dvh)] font-mono text-xs",
                      decodeDropActive && "ring-primary/30 ring-2",
                    )}
                    spellCheck={false}
                    onDragEnter={(e) => {
                      e.preventDefault();
                      setDecodeDropActive(true);
                    }}
                    onDragOver={(e) => e.preventDefault()}
                    onDragLeave={() => setDecodeDropActive(false)}
                    onDrop={async (e) => {
                      e.preventDefault();
                      setDecodeDropActive(false);
                      const f = e.dataTransfer?.files?.[0];
                      if (!f) return;
                      try {
                        const anyFile = f as File & { path?: string };
                        if (anyFile.path && isTauriRuntime()) {
                          await api.syncFileReadAllowlist(anyFile.path);
                          loadDecodeText(await api.readFileAsText(anyFile.path));
                        } else {
                          loadDecodeText(await f.text());
                        }
                      } catch (err) {
                        notifyOperationError("拖拽加载失败", String(err));
                      }
                    }}
                  />
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-base">保存为文件</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <dl className="bg-muted/20 grid gap-2 rounded-lg border p-3 text-sm">
                    <div className="flex justify-between gap-4">
                      <dt className="text-muted-foreground">状态</dt>
                      <dd
                        className={cn(
                          "text-right",
                          decodePreview?.valid && "text-emerald-600 dark:text-emerald-400",
                          decodePreview?.valid === false && "text-destructive",
                        )}
                      >
                        {decodeStatus}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-4">
                      <dt className="text-muted-foreground">MIME</dt>
                      <dd>{decodePreview?.mime || (decodePreview?.valid ? "application/octet-stream" : "—")}</dd>
                    </div>
                    <div className="flex justify-between gap-4">
                      <dt className="text-muted-foreground">大小</dt>
                      <dd className="tabular-nums">
                        {decodePreview?.valid && decodePreview.size != null ? formatFileSize(decodePreview.size) : "—"}
                      </dd>
                    </div>
                  </dl>
                  <div className="space-y-2">
                    <Label htmlFor="b64-decode-filename">文件名</Label>
                    <Input
                      id="b64-decode-filename"
                      value={decodeFilename}
                      spellCheck={false}
                      autoComplete="off"
                      onChange={(e) => {
                        setDecodeFilename(e.target.value);
                        setFilenameEdited(true);
                      }}
                    />
                  </div>
                  <Button type="button" disabled={!decodePreview?.valid} onClick={() => void saveDecodedFile()}>
                    <Save className="h-4 w-4" />
                    保存文件
                  </Button>
                  <p className="text-muted-foreground text-xs">桌面端将弹出保存对话框；浏览器环境会触发下载。</p>
                </CardContent>
              </Card>
            </div>
          </FadeIn>
        </TabsContent>
      </Tabs>
    </PageShell>
  );
}
