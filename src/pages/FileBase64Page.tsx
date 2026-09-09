import Base64TextPanel from "@/components/Base64TextPanel";
import { normalizeBase64Payload, formatBase64Payload } from "@/lib/base64-codec";
import { FileDropzone } from "@/components/ui/file-dropzone";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { ClipboardPaste, Copy, RotateCcw, Save } from "lucide-react";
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

function normalizeDecodeInput(text: string): string {
  const parsed = splitBase64Input(text);
  if (!parsed.valid) throw new Error(parsed.error || "Base64 内容为空");
  const normalized = normalizeBase64Payload(parsed.payload);
  return parsed.mime ? "data:" + parsed.mime + ";base64," + normalized : normalized;
}

export const MAX_BASE64_FILE_BYTES = 64 * 1024 * 1024;
export const BASE64_PREVIEW_CHARS = 32_768;

function validateFileSize(file: File) {
  if (file.size > MAX_BASE64_FILE_BYTES) throw new Error("文件过大（超过 64 MB）");
}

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

function fileToBase64FromBlob(file: File, trackReader: (reader: FileReader) => void): Promise<string> {
  validateFileSize(file);
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    trackReader(reader);
    reader.onload = () => {
      const dataUrl = String(reader.result || "");
      resolve(dataUrl);
    };
    reader.onerror = () => reject(reader.error || new Error("读取文件失败"));
    reader.onabort = () => reject(new Error("读取已取消"));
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
  const inspectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const encodeRevision = useRef(0);
  const decodeRevision = useRef(0);
  const filenameEditedRef = useRef(false);
  const encodeReader = useRef<FileReader | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    const tasks = { encode: encodeRevision, decode: decodeRevision, reader: encodeReader };
    return () => {
      mounted.current = false;
      tasks.encode.current++;
      tasks.reader.current?.abort();
      tasks.decode.current++;
      if (inspectTimerRef.current) clearTimeout(inspectTimerRef.current);
    };
  }, []);

  const [activeTab, setActiveTab] = useState<"encode" | "decode" | "text">("encode");
  const [withMime, setWithMime] = useState(false);
  const [urlSafe, setUrlSafe] = useState(false);
  const [padding, setPadding] = useState(true);
  const [encodeDropActive, setEncodeDropActive] = useState(false);
  const [decodeDropActive, setDecodeDropActive] = useState(false);

  const [currentPath, setCurrentPath] = useState("");
  const [currentFile, setCurrentFile] = useState<File | null>(null);
  const [currentFileName, setCurrentFileName] = useState("");
  const [currentFileSize, setCurrentFileSize] = useState<number | null>(null);
  const [encoding, setEncoding] = useState(false);
  const [encodedDataUrl, setEncodeOutput] = useState("");
  const encodeOutput = useMemo(() => {
    if (withMime) return encodedDataUrl;
    const comma = encodedDataUrl.indexOf(",");
    return formatBase64Payload(comma < 0 ? encodedDataUrl : encodedDataUrl.slice(comma + 1), urlSafe, padding);
  }, [encodedDataUrl, withMime, urlSafe, padding]);

  const [decodeInput, setDecodeInput] = useState("");
  const [decodeFilename, setDecodeFilename] = useState("decoded.bin");
  const [decodePreview, setDecodePreview] = useState<DecodePreview | null>(null);
  const [decodeStatus, setDecodeStatus] = useState("等待输入…");

  const resetEncode = useCallback(() => {
    encodeRevision.current++;
    encodeReader.current?.abort();
    setEncoding(false);
    setCurrentPath("");
    setCurrentFile(null);
    setCurrentFileName("");
    setCurrentFileSize(null);
    setEncodeOutput("");
  }, []);

  const encodeFile = useCallback(async (path: string, file: File | null) => {
    const revision = ++encodeRevision.current;
    encodeReader.current?.abort();
    setEncoding(true);
    setEncodeOutput("");
    try {
      let result = "";
      if (path && isTauriRuntime()) {
        await api.syncFileReadAllowlist(path);
        if (revision !== encodeRevision.current) return;
        result = await api.encodeFileAsBase64(path, true);
      } else if (file) {
        result = await fileToBase64FromBlob(file, (reader) => {
          encodeReader.current = reader;
        });
      } else {
        throw new Error("未选择文件");
      }
      if (revision === encodeRevision.current) setEncodeOutput(result);
    } catch (e) {
      if (revision !== encodeRevision.current) return;
      setEncodeOutput("");
      notifyOperationError("编码失败", e);
    } finally {
      if (revision === encodeRevision.current) setEncoding(false);
    }
  }, []);

  const handleWithMimeChange = (checked: boolean) => {
    setWithMime(checked);
    if (checked) {
      setUrlSafe(false);
      setPadding(true);
    }
  };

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
      await encodeFile(path, null);
    },
    [encodeFile],
  );

  const loadFromFile = useCallback(
    async (file: File) => {
      validateFileSize(file);
      setCurrentFile(file);
      setCurrentPath("");
      setCurrentFileName(file.name);
      setCurrentFileSize(file.size);
      await encodeFile("", file);
    },
    [encodeFile],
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
        file = await api.pickFileForBase64();
      }
      if (file && mounted.current) await loadFromPath(file);
    } catch (e) {
      notifyOperationError("选择文件失败", e);
    }
  }, [loadFromPath]);

  const inspectDecode = useCallback(async (text: string, revision: number) => {
    if (revision !== decodeRevision.current) return;
    if (!text.trim()) {
      setDecodePreview(null);
      setDecodeStatus("等待输入…");
      return;
    }
    let normalized: string;
    try {
      normalized = normalizeDecodeInput(text);
    } catch (error) {
      setDecodePreview({ valid: false, error: String(error) });
      setDecodeStatus(String(error).replace(/^Error:\s*/, ""));
      return;
    }
    if (isTauriRuntime()) {
      try {
        const res = await api.inspectBase64Payload(normalized);
        if (revision !== decodeRevision.current) return;
        setDecodePreview({
          valid: true,
          mime: res?.mime,
          size: res?.size_bytes,
          suggestedFilename: res?.suggested_filename,
        });
        setDecodeStatus("可保存");
        if (!filenameEditedRef.current && res?.suggested_filename) setDecodeFilename(res.suggested_filename);
        return;
      } catch (e) {
        if (revision !== decodeRevision.current) return;
        setDecodePreview({ valid: false, error: String(e) });
        setDecodeStatus(String(e).replace(/^Error:\s*/, ""));
        return;
      }
    }
    const parsed = splitBase64Input(normalized);
    if (!parsed.valid) {
      setDecodePreview({ valid: false, error: parsed.error || "Base64 内容无效" });
      setDecodeStatus(parsed.error || "内容无效");
      return;
    }
    try {
      if (parsed.size > MAX_BASE64_FILE_BYTES) throw new Error("解码后文件过大（超过 64 MB）");
      base64ToUint8Array(parsed.payload);
      const ext = parsed.mime ? MIME_TO_EXT[parsed.mime] || "bin" : "bin";
      setDecodePreview({
        valid: true,
        mime: parsed.mime,
        size: parsed.size,
        suggestedFilename: `decoded.${ext}`,
      });
      setDecodeStatus("可保存");
      if (!filenameEditedRef.current) setDecodeFilename(`decoded.${ext}`);
    } catch (error) {
      const message = String(error).replace(/^Error:\s*/, "");
      setDecodePreview({ valid: false, error: message });
      setDecodeStatus(message);
    }
  }, []);

  const scheduleInspect = useCallback(
    (text: string) => {
      const revision = ++decodeRevision.current;
      setDecodePreview(null);
      setDecodeStatus(text.trim() ? "检查中…" : "等待输入…");
      if (inspectTimerRef.current) clearTimeout(inspectTimerRef.current);
      if (text.trim()) inspectTimerRef.current = setTimeout(() => void inspectDecode(text, revision), 280);
    },
    [inspectDecode],
  );

  const loadDecodeText = useCallback(
    (text: string) => {
      setDecodeInput(text);
      filenameEditedRef.current = false;
      scheduleInspect(text);
    },
    [scheduleInspect],
  );

  const beginDecodeImport = useCallback(() => {
    const revision = ++decodeRevision.current;
    if (inspectTimerRef.current) clearTimeout(inspectTimerRef.current);
    setDecodePreview(null);
    setDecodeStatus("读取中…");
    return revision;
  }, []);

  const loadDecodeFile = useCallback(
    async (file: File) => {
      validateFileSize(file);
      const revision = beginDecodeImport();
      try {
        const path = (file as File & { path?: string }).path;
        let text: string;
        if (path && isTauriRuntime()) {
          await api.syncFileReadAllowlist(path);
          if (revision !== decodeRevision.current) return;
          text = await api.readFileAsText(path);
        } else text = await file.text();
        if (revision === decodeRevision.current) loadDecodeText(text);
      } catch (error) {
        if (revision !== decodeRevision.current) return;
        setDecodeStatus("读取失败");
        notifyOperationError("读取文件失败", error);
      }
    },
    [beginDecodeImport, loadDecodeText],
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
          file = await api.pickFileForBase64();
        }
        if (!file || !mounted.current) return;
        const revision = beginDecodeImport();
        const path = resolvePath(file);
        await api.syncFileReadAllowlist(path);
        if (revision !== decodeRevision.current) return;
        const text = await api.readFileAsText(path);
        if (revision === decodeRevision.current) loadDecodeText(text);
        return;
      }
    } catch (e) {
      notifyOperationError("打开文件失败", e);
    }
  }, [loadDecodeText, beginDecodeImport]);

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
          savePath = await api.pickSaveFileForDecode(filename);
        }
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
    const revision = decodeRevision.current;
    const text = decodeInput.trim();
    if (!text || !decodePreview?.valid) return;
    const filename = decodeFilename.trim() || "decoded.bin";
    try {
      if (isTauriRuntime()) {
        let savePath: string | null = null;
        try {
          savePath = (await saveDialog({ defaultPath: filename })) as string | null;
        } catch {
          savePath = await api.pickSaveFileForDecode(filename);
        }
        if (!savePath) return;
        await api.syncFileSaveAllowlist(savePath);
        const res = await api.writeBase64ToFile(normalizeDecodeInput(text), savePath);
        if (revision === decodeRevision.current) setDecodeStatus(`已保存 · ${formatFileSize(res?.size_bytes ?? 0)}`);
        notifyOperationSuccess("文件已保存");
        return;
      }
      const parsed = splitBase64Input(normalizeDecodeInput(text));
      if (!parsed.valid) throw new Error("Base64 内容无效");
      downloadBytes(base64ToUint8Array(parsed.payload), parsed.mime, filename);
      setDecodeStatus("已触发下载");
      notifyOperationSuccess("文件已保存", "已触发浏览器下载");
    } catch (e) {
      notifyOperationError("保存失败", e);
    }
  }, [decodeInput, decodePreview, decodeFilename]);

  const hasEncodeResult = !!encodeOutput && encodeOutput !== "编码中…";
  const hasSelectedFile = !!(currentPath || currentFile);

  return (
    <PageShell className="flex min-h-0 flex-1 flex-col">
      <ToolPageHead kicker="Codec" title="Base64 编解码" />

      <Tabs
        value={activeTab}
        onValueChange={(v) => setActiveTab(v as "encode" | "decode" | "text")}
        className="flex min-h-0 flex-1 flex-col"
      >
        <TabsList className="mb-4 grid w-full max-w-2xl grid-cols-3">
          <TabsTrigger value="encode">文件 → Base64</TabsTrigger>
          <TabsTrigger value="decode">Base64 → 文件</TabsTrigger>
          <TabsTrigger value="text">UTF-8 文本</TabsTrigger>
        </TabsList>

        <TabsContent value="text">
          <Base64TextPanel />
        </TabsContent>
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
                    <FileDropzone
                      label="选择要编码的文件"
                      disabled={encoding}
                      active={encodeDropActive}
                      onDragState={setEncodeDropActive}
                      onNativePick={isTauriRuntime() ? () => void openEncodeFile() : undefined}
                      onFiles={async (files) => {
                        const f = files[0];
                        if (!f) return;
                        try {
                          validateFileSize(f);
                          const path = (f as File & { path?: string }).path;
                          if (path && isTauriRuntime()) await loadFromPath(path);
                          else await loadFromFile(f);
                        } catch (err) {
                          notifyOperationError("文件加载失败", err);
                        }
                      }}
                    />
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
                  <div className="flex flex-wrap gap-4">
                    <div className="flex items-center gap-2">
                      <Switch id="file-url-safe" checked={urlSafe} disabled={withMime} onCheckedChange={setUrlSafe} />
                      <Label htmlFor="file-url-safe">URL-safe 输出</Label>
                    </div>
                    <div className="flex items-center gap-2">
                      <Switch id="file-padding" checked={padding} disabled={withMime} onCheckedChange={setPadding} />
                      <Label htmlFor="file-padding">保留 = 填充</Label>
                    </div>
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
                  {encodeOutput.length > BASE64_PREVIEW_CHARS && (
                    <p role="status" className="text-muted-foreground text-xs">
                      仅预览前 {BASE64_PREVIEW_CHARS.toLocaleString()} 个字符；复制和保存包含完整内容。
                    </p>
                  )}
                  <div className="relative min-h-[min(280px,38dvh)] flex-1">
                    <LoadingOverlay show={encoding} label="编码中…" className="rounded-md" />
                    <Textarea
                      readOnly
                      value={encoding ? "" : encodeOutput.slice(0, BASE64_PREVIEW_CHARS)}
                      aria-label="Base64 输出预览"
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
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={async () => {
                        const revision = beginDecodeImport();
                        const text = await readTextFromClipboard({ successMessage: "已从剪贴板粘贴" });
                        if (revision === decodeRevision.current) loadDecodeText(text ?? "");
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
                        loadDecodeText("");
                        setDecodeFilename("decoded.bin");
                        filenameEditedRef.current = false;
                        setDecodePreview(null);
                        setDecodeStatus("等待输入…");
                      }}
                    >
                      清空
                    </Button>
                  </div>
                  <FileDropzone
                    label="导入 Base64 文本"
                    accept=".txt,.base64,.text,.md,.json,.csv,.log,text/plain"
                    onNativePick={isTauriRuntime() ? () => void openDecodeTextFile() : undefined}
                    onFiles={async (files) => {
                      const file = files[0];
                      if (!file) return;
                      try {
                        await loadDecodeFile(file);
                      } catch (err) {
                        notifyOperationError("读取文件失败", err);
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
                        await loadDecodeFile(f);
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
                          decodePreview?.valid && "text-success",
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
                        filenameEditedRef.current = true;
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
