import { CodePreview } from "@/components/ui/code-highlight";
import { useState } from "react";
import { AudioLines, FileAudio, FileText, RefreshCw, Download, CheckCircle2 } from "lucide-react";
import { VoicePicker } from "./VoicePicker";
import { SpeechPlayer } from "./SpeechPlayer";
import { QuotaChart } from "./QuotaChart";
import { useWindowsReducedMotion } from "@/hooks/useWindowsReducedMotion";
import { skipToken, useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { StaggerList } from "@/components/layout/motion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { NativeSelect } from "@/components/ui/native-select";
import { FileDropzone } from "@/components/ui/file-dropzone";
import { downloadBlob } from "@/lib/browser-download";
import { minimaxStatus, minimaxVoices, minimaxSynthesize, minimaxTranscribe, speechBlob } from "@/lib/minimax";

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const panel = "bg-card rounded-xl border p-5 space-y-4 min-w-0";
const quotaTime = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value > 0 && !Number.isNaN(new Date(value).getTime())
    ? new Date(value).toLocaleString()
    : "未提供";

export function MiniMaxSubscriptionPage() {
  const reduced = useWindowsReducedMotion();
  const status = useQuery({
    queryKey: ["minimax", "status"],
    queryFn: minimaxStatus,
    retry: false,
    refetchOnWindowFocus: true,
    staleTime: 60_000,
    refetchInterval: 60_000,
  });
  const data = status.data;
  const quota = data?.quota;
  const rows = Array.isArray(quota?.model_remains) ? (quota.model_remains as Record<string, unknown>[]) : [];
  return (
    <PageShell>
      <ToolPageHead
        title="MiniMax 工作台 · 订阅状态"
        actions={
          <Button variant="outline" disabled={status.isFetching} onClick={() => void status.refetch()}>
            <RefreshCw aria-hidden="true" className={`size-4 ${status.isFetching && !reduced ? "animate-spin" : ""}`} />
            刷新状态
          </Button>
        }
      />
      {status.isPending && <p role="status">正在读取认证与订阅状态…</p>}
      {status.error && (
        <p role="alert" className="text-destructive">
          {message(status.error)}
        </p>
      )}
      {data && (
        <StaggerList className="space-y-4">
          <section className={panel}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-semibold">认证状态</h2>
              <p className="flex items-center gap-2 text-sm font-medium">
                {data.authenticated && <CheckCircle2 className="text-primary size-5" aria-hidden="true" />}
                {data.authenticated ? "已认证" : "认证未确认"}
              </p>
            </div>
            <div className="text-muted-foreground flex flex-wrap justify-between gap-2 text-sm">
              <p className="min-w-0 break-words">
                {data.version}
                {data.method ? ` · ${data.method}` : ""}
                {data.account ? ` · ${data.account}` : ""}
              </p>
              <p>上次成功查询：{new Date(status.dataUpdatedAt).toLocaleString()}</p>
            </div>
            {!data.authenticated && (
              <p>
                请在终端运行 <code>mmx auth status</code> 检查认证；尚未登录时运行 <code>mmx auth login</code>
                ，然后刷新状态。
              </p>
            )}
          </section>
          {data.quotaError && (
            <p role="alert" className="text-destructive">
              配额查询失败：{data.quotaError}
            </p>
          )}
          {quota && (
            <section className={panel}>
              <h2 className="font-semibold">{quota.available_amount !== undefined ? "账户余额" : "订阅配额"}</h2>
              {quota.available_amount !== undefined && (
                <p className="text-3xl font-semibold tabular-nums">
                  可用余额：{String(quota.available_amount)}
                  {quota.currency ? ` ${String(quota.currency)}` : "（接口未提供币种）"}
                </p>
              )}
              {rows.map((row, index) => {
                return (
                  <div className="border-b py-3 last:border-b-0" key={`${String(row.model_name)}-${index}`}>
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <h3 className="font-medium">
                        {row.model_name === "general" ? "统一订阅额度" : String(row.model_name ?? "未命名额度")}
                      </h3>
                      <span className="text-muted-foreground text-sm">接口未提供额度单位</span>
                    </div>
                    <div className="grid gap-x-8 @min-[720px]/page:grid-cols-2">
                      <QuotaChart
                        label="当前周期"
                        raw={row.current_interval_usage_count}
                        total={row.current_interval_total_count}
                        percent={row.current_interval_remaining_percent}
                        reset={quotaTime(row.end_time)}
                        unavailable={row.current_interval_status === 3 && row.current_interval_total_count === 0}
                      />
                      <QuotaChart
                        label="本周"
                        raw={row.current_weekly_usage_count}
                        total={row.current_weekly_total_count}
                        percent={row.current_weekly_remaining_percent}
                        reset={quotaTime(row.weekly_end_time)}
                        unavailable={row.current_weekly_status === 3 && row.current_weekly_total_count === 0}
                      />
                    </div>
                  </div>
                );
              })}
              <p className="text-muted-foreground text-sm">套餐及有效期请在账户官网查看；配额重置不代表订阅到期。</p>
              <details>
                <summary className="cursor-pointer">接口返回详情</summary>
                <CodePreview
                  className="max-h-96 overflow-auto text-xs break-all whitespace-pre-wrap"
                  text={JSON.stringify(quota, null, 2)}
                />
              </details>
            </section>
          )}
        </StaggerList>
      )}
    </PageShell>
  );
}

export function MiniMaxTranscribePage() {
  const queryClient = useQueryClient();
  const saved = useQuery<{ text: string; format: string; name: string } | null>({
    queryKey: ["minimax", "transcript"],
    queryFn: skipToken,
    initialData: null,
    enabled: false,
    gcTime: Infinity,
  });
  const result = saved.data;
  const setResult = (value: typeof result) => queryClient.setQueryData(["minimax", "transcript"], value);
  const [file, setFile] = useState<File | null>(null);
  const [language, setLanguage] = useState("");
  const [format, setFormat] = useState("json");
  const [fileError, setFileError] = useState("");
  const mutation = useMutation({
    mutationKey: ["minimax", "transcribe"],
    mutationFn: ({ file, language, format }: { file: File; language: string; format: string }) =>
      minimaxTranscribe(file, language, format),
    retry: false,
    onSuccess: (text, input) =>
      queryClient.setQueryData(["minimax", "transcript"], { text, format: input.format, name: input.file.name }),
  });
  const busy = useIsMutating({ mutationKey: ["minimax", "transcribe"] }) > 0;
  const receive = (files: File[]) => {
    const next = files[0];
    if (!next) return;
    if (!next.size || next.size > 50 * 1024 * 1024) {
      setFileError("音频必须非空且不超过 50 MB。");
      return;
    }
    setFileError("");
    setFile(next);
    mutation.reset();
  };
  return (
    <PageShell>
      <ToolPageHead
        title="MiniMax 工作台 · 语音转录"
        help="音频最多 50 MB、500 秒。文件将上传至 MiniMax；超过时长限制时服务端会拒绝。"
      />
      <StaggerList className="grid gap-5 @min-[880px]/page:grid-cols-2" itemClassName="min-w-0">
        <section className={panel}>
          <h2 className="flex items-center gap-2 font-semibold">
            <FileAudio className="text-primary size-5" aria-hidden="true" />
            音频输入
          </h2>
          <FileDropzone
            label={file ? `音频：${file.name}` : "选择音频"}
            accept=".mp3,.wav,.m4a,.flac,.aac,.opus,.ogg,.aiff"
            disabled={busy}
            onFiles={receive}
            hint="最多 50 MB、500 秒"
          />
          {file && <p className="text-muted-foreground text-sm">{(file.size / 1024 / 1024).toFixed(2)} MB</p>}
          {fileError && (
            <p role="alert" className="text-destructive">
              {fileError}
            </p>
          )}
          <label className="block space-y-1">
            <span className="block">识别语言</span>
            <NativeSelect
              className="w-full"
              value={language}
              disabled={busy}
              onChange={(event) => setLanguage(event.target.value)}
            >
              <option value="">自动识别</option>
              <option value="zh">中文</option>
              <option value="en">英文</option>
              <option value="ja">日文</option>
            </NativeSelect>
          </label>
          <label className="block space-y-1">
            <span className="block">结果格式</span>
            <NativeSelect
              className="w-full"
              value={format}
              disabled={busy}
              onChange={(event) => setFormat(event.target.value)}
            >
              <option value="json">文本</option>
              <option value="verbose_json">分段 JSON</option>
              <option value="srt">SRT 字幕</option>
              <option value="vtt">VTT 字幕</option>
            </NativeSelect>
          </label>
          <p className="text-muted-foreground text-sm">提交后音频将上传至 MiniMax，并使用账户配额或余额。</p>
          <Button
            disabled={!file || busy}
            onClick={() => {
              if (file) mutation.mutate({ file, language, format });
            }}
          >
            <FileText className="size-4" aria-hidden="true" />
            开始转录
          </Button>
          {busy && <p role="status">正在上传并转录，请等待…</p>}
          {mutation.error && (
            <p role="alert" className="text-destructive">
              {message(mutation.error)}
            </p>
          )}
        </section>
        <section className={panel}>
          <h2 className="flex items-center gap-2 font-semibold">
            <FileText className="text-primary size-5" aria-hidden="true" />
            转录结果
          </h2>
          {result ? (
            <>
              <p className="text-muted-foreground text-sm break-words">
                结果来源：{result.name} · {result.format}
              </p>
              <Textarea
                aria-label="转录结果"
                className="min-h-72 font-mono"
                value={result.text}
                onChange={(event) => setResult({ ...result, text: event.target.value })}
              />
              <Button
                variant="outline"
                onClick={() =>
                  void downloadBlob(
                    new Blob([result.text], { type: "text/plain;charset=utf-8" }),
                    `transcript.${result.format === "json" ? "txt" : result.format === "verbose_json" ? "json" : result.format}`,
                  )
                }
              >
                <Download className="size-4" aria-hidden="true" />
                导出结果
              </Button>
            </>
          ) : (
            <div className="text-muted-foreground flex min-h-72 flex-col items-center justify-center gap-3">
              <FileText className="size-10 opacity-60" aria-hidden="true" />
              <p className="text-sm">尚无转录结果。</p>
            </div>
          )}
        </section>
      </StaggerList>
    </PageShell>
  );
}

export function MiniMaxSynthesizePage() {
  const queryClient = useQueryClient();
  const saved = useQuery<{ blob: Blob; voice: string; format: string; text: string; speed?: number } | null>({
    queryKey: ["minimax", "speech"],
    queryFn: skipToken,
    initialData: null,
    enabled: false,
    gcTime: Infinity,
  });
  const result = saved.data;
  const [text, setText] = useState("");
  const [voice, setVoice] = useState("");
  const [speed, setSpeed] = useState("1");
  const [format, setFormat] = useState("mp3");
  const voices = useQuery({
    queryKey: ["minimax", "voices"],
    queryFn: minimaxVoices,
    retry: false,
    staleTime: 300_000,
  });
  const mutation = useMutation({
    mutationKey: ["minimax", "synthesize"],
    mutationFn: (input: Parameters<typeof minimaxSynthesize>[0]) => minimaxSynthesize(input),
    retry: false,
    onSuccess: (output, input) =>
      queryClient.setQueryData(["minimax", "speech"], {
        blob: speechBlob(output),
        voice: input.voice,
        text: input.text,
        format: output.format,
        speed: input.speed,
      }),
  });
  const busy = useIsMutating({ mutationKey: ["minimax", "synthesize"] }) > 0;
  const count = Array.from(text).length;
  const valid = text.trim().length > 0 && count <= 10_000 && voice.trim() && Number(speed) >= 0.5 && Number(speed) <= 2;
  return (
    <PageShell>
      <ToolPageHead
        title="MiniMax 工作台 · 语音合成"
        help="输入 1–10000 个字符，语速为 0.5–2 倍。声音列表读取自当前账户。"
      />
      <StaggerList className="grid gap-5 @min-[880px]/page:grid-cols-2" itemClassName="min-w-0">
        <section className={panel}>
          <h2 className="flex items-center gap-2 font-semibold">
            <FileText className="text-primary size-5" aria-hidden="true" />
            配音设置
          </h2>
          <label className="block space-y-1">
            <span className="block">配音文本</span>
            <Textarea
              value={text}
              disabled={busy}
              className="min-h-52"
              onChange={(event) => setText(event.target.value)}
            />
          </label>
          <p
            className={
              count > 10_000 ? "text-destructive text-sm tabular-nums" : "text-muted-foreground text-sm tabular-nums"
            }
          >
            {count} / 10000 字符
          </p>
          <VoicePicker
            value={voice}
            onChange={setVoice}
            ids={voices.data ?? []}
            loading={voices.isFetching}
            error={voices.error ? message(voices.error) : undefined}
            refresh={() => void voices.refetch()}
            disabled={busy}
          />
          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="block">语速</span>
              <Input
                type="number"
                min="0.5"
                max="2"
                step="0.1"
                value={speed}
                disabled={busy}
                onChange={(event) => setSpeed(event.target.value)}
              />
            </label>
            <label className="block space-y-1">
              <span className="block">音频格式</span>
              <NativeSelect
                className="w-full"
                value={format}
                disabled={busy}
                onChange={(event) => setFormat(event.target.value)}
              >
                <option value="mp3">MP3</option>
                <option value="wav">WAV</option>
                <option value="flac">FLAC</option>
              </NativeSelect>
            </label>
          </div>
          <p className="text-muted-foreground text-sm">提交后文本将发送至 MiniMax，并使用账户配额或余额。</p>
          <Button
            disabled={!valid || busy}
            onClick={() => mutation.mutate({ text, voice, speed: Number(speed), format })}
          >
            <AudioLines className="size-4" aria-hidden="true" />
            生成配音
          </Button>
          {busy && <p role="status">正在生成配音，请等待…</p>}
          {mutation.error && (
            <p role="alert" className="text-destructive">
              {message(mutation.error)}
            </p>
          )}
        </section>
        <section className={panel}>
          <h2 className="flex items-center gap-2 font-semibold">
            <AudioLines className="text-primary size-5" aria-hidden="true" />
            配音结果
          </h2>
          {result ? (
            <>
              <p className="text-muted-foreground text-sm break-words">
                结果声音：{result.voice} · {result.format}
              </p>
              {(text !== result.text ||
                voice !== result.voice ||
                format !== result.format ||
                Number(speed) !== result.speed) && (
                <p className="text-muted-foreground text-sm">当前显示的是上次生成结果。</p>
              )}
              <SpeechPlayer key={saved.dataUpdatedAt} blob={result.blob} />
              <details id="minimax-spoken-text">
                <summary>配音原文</summary>
                <p className="break-all whitespace-pre-wrap">{result.text}</p>
              </details>
              <Button variant="outline" onClick={() => void downloadBlob(result.blob, `speech.${result.format}`)}>
                <Download className="size-4" aria-hidden="true" />
                保存音频
              </Button>
            </>
          ) : (
            <div className="text-muted-foreground flex min-h-72 flex-col items-center justify-center gap-3">
              <AudioLines className="size-10 opacity-60" aria-hidden="true" />
              <p className="text-sm">尚无配音结果。</p>
            </div>
          )}
        </section>
      </StaggerList>
    </PageShell>
  );
}
