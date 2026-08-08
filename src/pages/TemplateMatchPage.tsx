import { useCallback, useEffect, useMemo, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { Download, FileCode, RotateCcw } from "lucide-react";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { VisualCanvasPreview } from "@/components/visual/VisualCanvasPreview";
import { VisualImageDropzone } from "@/components/visual/VisualImageDropzone";
import { pickSavePath } from "@/components/image-gen/downloadImage";
import { resolvePath } from "@/lib/base64";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import {
  buildTemplateMatchOpenCvScript,
  defaultTemplateMatchScales,
  drawMatchRectangle,
  isHigherBetterMethod,
  matchTemplate,
  matchTemplateMultiscale,
  scoreMapToHeatmap,
  TEMPLATE_MATCH_METHOD_LABELS,
  TEMPLATE_MATCH_METHODS,
  type MatchTemplateResult,
  type MultiscaleMatchResult,
  type TemplateMatchMethod,
} from "@/lib/template-match";
import * as api from "@/lib/tauri-commands";
import { isTauriRuntime } from "@/lib/tools";
import {
  basenameFromPath,
  bytesToBase64,
  classifyImageName,
  downloadBytes,
  imageDataToPngBytes,
  VISUAL_IMAGE_EXTENSIONS,
} from "@/lib/visual/image-io";
import { base64ToUint8Array } from "@/lib/base64";
import { exportOpenCvScript } from "@/lib/visual/export-script";
import { useAsyncPreview } from "@/lib/visual/use-async-preview";
import { loadVisualImage, type LoadedVisualImage } from "@/lib/visual/visual-worker-client";
import { yieldToMain } from "@/lib/visual/yield-main";

type PreviewMode = "overlay" | "heatmap";

async function readPathBytes(path: string): Promise<Uint8Array> {
  await api.syncFileReadAllowlist(path);
  const b64 = await api.encodeFileAsBase64(path, false);
  return base64ToUint8Array(b64);
}

function formatScore(method: TemplateMatchMethod, score: number): string {
  if (!Number.isFinite(score)) return "—";
  const label = isHigherBetterMethod(method) ? "越大越好" : "越小越好";
  return `${score.toFixed(4)}（${label}）`;
}

function matchScale(result: MatchTemplateResult | MultiscaleMatchResult): number {
  return "scale" in result ? (result as MultiscaleMatchResult).scale : 1;
}

interface MatchPreview {
  preview: ImageData | null;
  matchResult: MatchTemplateResult | MultiscaleMatchResult | null;
  heatmap: ImageData | null;
}

export default function TemplateMatchPage() {
  const [method, setMethod] = useState<TemplateMatchMethod>("ccoeff_normed");
  const [multiscale, setMultiscale] = useState(false);
  const [previewMode, setPreviewMode] = useState<PreviewMode>("overlay");
  const [haystack, setHaystack] = useState<LoadedVisualImage | null>(null);
  const [needle, setNeedle] = useState<LoadedVisualImage | null>(null);
  const [loadingHay, setLoadingHay] = useState(false);
  const [loadingNeedle, setLoadingNeedle] = useState(false);
  const [hayDropActive, setHayDropActive] = useState(false);
  const [needleDropActive, setNeedleDropActive] = useState(false);
  const [status, setStatus] = useState("加载主图与模板开始");

  const scales = useMemo(() => defaultTemplateMatchScales(), []);

  const { result: matchData, loading: previewLoading } = useAsyncPreview<MatchPreview>(
    () => {
      if (!haystack?.preview || !needle?.preview) return null;
      if (needle.preview.width > haystack.preview.width || needle.preview.height > haystack.preview.height) {
        return { preview: null, matchResult: null, heatmap: null };
      }
      const matchResult = multiscale
        ? matchTemplateMultiscale(haystack.preview, needle.preview, method, scales)
        : matchTemplate(haystack.preview, needle.preview, method);
      const heatmap =
        matchResult.width >= 1 ? scoreMapToHeatmap(matchResult.scoreMap, matchResult.width, matchResult.height, method) : null;
      const scale = matchScale(matchResult);
      const nw = Math.round(needle.preview.width * scale);
      const nh = Math.round(needle.preview.height * scale);
      const overlay = drawMatchRectangle(haystack.preview, matchResult.bestX, matchResult.bestY, nw, nh);
      const preview = previewMode === "heatmap" ? heatmap : overlay;
      return { preview, matchResult, heatmap };
    },
    [haystack, needle, method, multiscale, scales, previewMode],
  );

  const preview = matchData?.preview ?? null;
  const matchResult = matchData?.matchResult ?? null;
  const heatmap = matchData?.heatmap ?? null;

  const matchedNeedleSize = useMemo(() => {
    if (!needle || !matchResult) return null;
    const scale = matchScale(matchResult);
    return {
      width: Math.round(needle.preview.width * scale),
      height: Math.round(needle.preview.height * scale),
      scale,
    };
  }, [needle, matchResult]);

  useEffect(() => {
    if (!haystack || !needle) {
      setStatus("加载主图与模板开始");
      return;
    }
    if (needle.preview.width > haystack.preview.width || needle.preview.height > haystack.preview.height) {
      setStatus("模板尺寸不能大于主图");
      return;
    }
    if (!matchResult) {
      setStatus("无法匹配");
      return;
    }
    const scaleText = matchedNeedleSize && matchedNeedleSize.scale !== 1 ? ` · 尺度 ${matchedNeedleSize.scale.toFixed(1)}` : "";
    setStatus(
      `最佳位置 (${matchResult.bestX}, ${matchResult.bestY}) · 分数 ${formatScore(method, matchResult.bestScore)}${scaleText}`,
    );
  }, [haystack, needle, matchResult, matchedNeedleSize, method]);

  const loadImage = useCallback(async (target: "hay" | "needle", bytes: Uint8Array, name: string) => {
    const setLoading = target === "hay" ? setLoadingHay : setLoadingNeedle;
    const setImage = target === "hay" ? setHaystack : setNeedle;
    setLoading(true);
    await yieldToMain();
    try {
      const loaded = await loadVisualImage(bytes, name, 960);
      await yieldToMain();
      setImage(loaded);
    } catch (e) {
      notifyOperationError("加载失败", e);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadFiles = useCallback(
    async (fileList: FileList | File[], target: "hay" | "needle") => {
      const file = Array.from(fileList)[0];
      if (!file) return;
      if (!classifyImageName(file.name)) {
        notifyOperationError("不支持的文件", "请选择图片");
        return;
      }
      try {
        await loadImage(target, new Uint8Array(await file.arrayBuffer()), file.name);
      } catch (e) {
        notifyOperationError("加载失败", e);
      }
    },
    [loadImage],
  );

  const pickNative = useCallback(
    async (target: "hay" | "needle") => {
      if (!isTauriRuntime()) return;
      try {
        const picked = await openDialog({
          multiple: false,
          filters: [{ name: "图片", extensions: [...VISUAL_IMAGE_EXTENSIONS] }],
        });
        if (!picked) return;
        const path = resolvePath(picked);
        const bytes = await readPathBytes(path);
        const name = basenameFromPath(path);
        await loadImage(target, bytes, name);
      } catch (e) {
        notifyOperationError("打开失败", e);
      }
    },
    [loadImage],
  );

  const clearAll = useCallback(() => {
    setHaystack(null);
    setNeedle(null);
    setStatus("加载主图与模板开始");
  }, []);

  const exportHeatmap = useCallback(async () => {
    if (!haystack || !needle) return;
    try {
      const fullMatch = multiscale
        ? matchTemplateMultiscale(haystack.full, needle.full, method, scales)
        : matchTemplate(haystack.full, needle.full, method);
      const fullHeatmap = scoreMapToHeatmap(fullMatch.scoreMap, fullMatch.width, fullMatch.height, method);
      const bytes = await imageDataToPngBytes(fullHeatmap);
      const name = `${(haystack.label || "match").replace(/\.[^.]+$/, "")}-heatmap.png`;
      if (isTauriRuntime()) {
        const savePath = await pickSavePath(name, ["png"]);
        if (!savePath) return;
        await api.writeBase64ToFile(bytesToBase64(bytes), savePath.includes(".") ? savePath : `${savePath}.png`);
        notifyOperationSuccess("已保存", name);
      } else {
        downloadBytes(bytes, "image/png", name);
        notifyOperationSuccess("已下载", name);
      }
    } catch (e) {
      notifyOperationError("导出失败", e);
    }
  }, [haystack, needle, method, multiscale, scales]);

  const exportJson = useCallback(async () => {
    if (!matchResult) return;
    const payload: Record<string, unknown> = {
      bestX: matchResult.bestX,
      bestY: matchResult.bestY,
      bestScore: matchResult.bestScore,
      method,
    };
    if ("scale" in matchResult) payload.scale = matchResult.scale;

    const text = JSON.stringify(payload, null, 2);
    const name = "template-match-result.json";
    try {
      if (isTauriRuntime()) {
        const savePath = await pickSavePath(name, ["json"]);
        if (!savePath) return;
        const finalPath = savePath.includes(".") ? savePath : `${savePath}.json`;
        await api.syncFileSaveAllowlist(finalPath);
        await api.writeTextToFile(text, finalPath);
        notifyOperationSuccess("结果已保存");
      } else {
        downloadBytes(new TextEncoder().encode(text), "application/json", name);
        notifyOperationSuccess("已下载", name);
      }
    } catch (e) {
      notifyOperationError("保存结果失败", e);
    }
  }, [matchResult, method]);

  const slotLoading = loadingHay || loadingNeedle;
  const canvasLoading = slotLoading || previewLoading;
  const loadingText = slotLoading ? "解码中…" : "计算预览…";

  return (
    <PageShell wide className="flex min-h-0 flex-1 flex-col">
      <ToolPageHead
        kicker="Visual"
        title="模板匹配"
        lead="在主图中搜索模板位置，支持 OpenCV 风格归一化 SQDIFF / CCORR / CCOEFF，可选多尺度匹配与热力图预览。"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" disabled={!haystack && !needle} onClick={clearAll}>
              <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
              清除
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={!matchResult} onClick={() => void exportJson()}>
              导出 JSON
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                void exportOpenCvScript("template-match.py", buildTemplateMatchOpenCvScript(method, multiscale))
              }
            >
              <FileCode className="mr-1.5 h-3.5 w-3.5" />
              导出 OpenCV 脚本
            </Button>
            <Button type="button" size="sm" disabled={!heatmap} onClick={() => void exportHeatmap()}>
              <Download className="mr-1.5 h-3.5 w-3.5" />
              导出热力图
            </Button>
          </div>
        }
      />

      <div className="mt-4 grid min-h-0 flex-1 gap-4 lg:grid-cols-[minmax(18rem,22rem)_1fr]">
        <Card className="h-fit">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">输入与参数</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <Label className="text-muted-foreground text-xs">主图（搜索范围）</Label>
              <VisualImageDropzone
                active={hayDropActive}
                hasImage={!!haystack}
                label={haystack?.label ?? null}
                hint="拖拽或点击选择主图"
                useNativePicker={isTauriRuntime()}
                onNativePick={() => void pickNative("hay")}
                onDragState={setHayDropActive}
                onFiles={(f) => void loadFiles(f, "hay")}
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label className="text-muted-foreground text-xs">模板</Label>
              <VisualImageDropzone
                active={needleDropActive}
                hasImage={!!needle}
                label={needle?.label ?? null}
                hint="拖拽或点击选择模板"
                useNativePicker={isTauriRuntime()}
                onNativePick={() => void pickNative("needle")}
                onDragState={setNeedleDropActive}
                onFiles={(f) => void loadFiles(f, "needle")}
              />
            </div>

            <div className="flex flex-col gap-2">
              <Label className="text-muted-foreground text-xs">匹配方法</Label>
              <Select value={method} onValueChange={(v) => setMethod(v as TemplateMatchMethod)}>
                <SelectTrigger className="h-9">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TEMPLATE_MATCH_METHODS.map((id) => (
                    <SelectItem key={id} value={id}>
                      {TEMPLATE_MATCH_METHOD_LABELS[id]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-center justify-between gap-2">
              <Label className="text-muted-foreground text-xs">多尺度（0.5–1.5，步长 0.1）</Label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7"
                onClick={() => setMultiscale((v) => !v)}
              >
                {multiscale ? "已启用" : "关闭"}
              </Button>
            </div>

            <div className="flex items-center justify-between gap-2">
              <Label className="text-muted-foreground text-xs">预览模式</Label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7"
                onClick={() => setPreviewMode((m) => (m === "overlay" ? "heatmap" : "overlay"))}
              >
                {previewMode === "overlay" ? "主图 + 框" : "热力图"}
              </Button>
            </div>

            {matchResult ? (
              <div className="bg-muted/30 rounded-md px-3 py-2 text-xs leading-relaxed">
                <div>
                  最佳位置：
                  <span className="tabular-nums">
                    ({matchResult.bestX}, {matchResult.bestY})
                  </span>
                </div>
                <div>分数：{formatScore(method, matchResult.bestScore)}</div>
                {"scale" in matchResult && matchScale(matchResult) !== 1 ? (
                  <div>匹配尺度：{matchScale(matchResult).toFixed(1)}</div>
                ) : null}
              </div>
            ) : null}

            <p className="text-muted-foreground text-xs">{status}</p>
          </CardContent>
        </Card>

        <Card className="flex min-h-0 flex-col">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">预览</CardTitle>
          </CardHeader>
          <CardContent className="flex min-h-0 flex-1 flex-col">
            <VisualCanvasPreview
              imageData={preview}
              emptyText={haystack && needle ? "正在计算匹配…" : "加载主图与模板后显示预览"}
              loading={canvasLoading}
              loadingText={loadingText}
            />
          </CardContent>
        </Card>
      </div>
    </PageShell>
  );
}
