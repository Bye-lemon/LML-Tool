import { Fragment, useEffect, useRef, useState } from "react";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AssetProgress } from "@/components/asset-progress";
import {
  downloadRegistryImage,
  cancelPodmanOperation,
  type PodmanOutput,
  type PodmanResult,
} from "@/lib/podman-images";
import { toast } from "@/lib/toast";

export default function PodmanImagesPage({ embedded = false }: { embedded?: boolean }) {
  const Shell = embedded ? Fragment : PageShell;
  const [image, setImage] = useState("");
  const [platform, setPlatform] = useState("linux/amd64");
  const [job, setJob] = useState<string | null>(null);
  const jobRef = useRef<string | null>(null);
  const [layers, setLayers] = useState<Record<string, PodmanOutput>>({});
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState<PodmanResult | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const busy = job !== null;
  useEffect(
    () => () => {
      if (jobRef.current) void cancelPodmanOperation(jobRef.current).catch(() => {});
    },
    [],
  );
  async function run() {
    if (jobRef.current) return;
    const id = crypto.randomUUID();
    jobRef.current = id;
    setJob(id);
    setLayers({});
    setError("");
    setResult(null);
    setCancelling(false);
    setStatus("请选择保存位置，随后读取镜像清单。");
    try {
      const value = await downloadRegistryImage(id, image.trim(), platform, (output) => {
        if (output.digest) setLayers((previous) => ({ ...previous, [output.digest!]: output }));
        else setStatus(output.text.trim());
      });
      setResult(value);
      if (value?.cancelled || value?.error)
        setLayers((previous) =>
          Object.fromEntries(
            Object.entries(previous).map(([key, layer]) => [
              key,
              layer.phase === "completed" ? layer : { ...layer, phase: value.cancelled ? "cancelled" : "failed" },
            ]),
          ),
        );
      setStatus(
        value === null
          ? "已取消保存位置选择，未开始下载。"
          : value.cancelled
            ? "下载已取消，未发布归档。"
            : value.error
              ? "下载失败，未发布归档。"
              : "镜像下载及 SHA-256 校验完成。",
      );
      if (value?.error && !value.cancelled) setError(value.error);
      if (value && !value.cancelled && !value.error) toast.success("镜像下载完成", value.path ?? "");
    } catch (e) {
      setError(String(e));
      setLayers((previous) =>
        Object.fromEntries(
          Object.entries(previous).map(([key, layer]) => [
            key,
            layer.phase === "completed" ? layer : { ...layer, phase: "failed" },
          ]),
        ),
      );
      setStatus("下载失败");
    } finally {
      jobRef.current = null;
      setJob(null);
    }
  }
  async function cancel() {
    if (!job) return;
    try {
      if (await cancelPodmanOperation(job)) setCancelling(true);
    } catch (e) {
      setError(String(e));
    }
  }
  return (
    <Shell>
      {!embedded && <ToolPageHead title="容器镜像" />}

      <section className="bg-card/70 space-y-3 rounded-lg border p-4" aria-labelledby="registry-download-title">
        <h2 id="registry-download-title" className="text-sm font-semibold">
          公开镜像 → OCI archive
        </h2>
        <div className="space-y-2">
          <Label htmlFor="registry-reference">镜像地址</Label>
          <Input
            id="registry-reference"
            value={image}
            onChange={(event) => setImage(event.target.value)}
            disabled={busy}
            aria-describedby="registry-reference-format"
          />
          <p id="registry-reference-format" className="text-muted-foreground text-xs">
            支持镜像名、repository:tag 或 registry/repository@sha256:digest。未写 registry 时使用 Docker
            Hub；单独镜像名使用 library，未写标签使用 latest。不要包含 https://。
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-2">
            <Label htmlFor="registry-platform">镜像平台</Label>
            <Select value={platform} onValueChange={setPlatform} disabled={busy}>
              <SelectTrigger id="registry-platform" className="w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {["linux/amd64", "linux/arm64", "linux/arm/v7"].map((value) => (
                  <SelectItem key={value} value={value}>
                    {value}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button disabled={busy || !image.trim()} onClick={() => void run()}>
            下载为 OCI archive…
          </Button>
        </div>
        <p className="text-muted-foreground text-xs">
          将向所填 Registry 及其鉴权、镜像层服务发起请求，使用应用代理；不读取 Docker/Podman
          登录凭据，仅支持匿名可读镜像。校验 SHA-256 后保存本地 .tar，不导入或启动容器。
        </p>
        <details className="text-muted-foreground text-xs">
          <summary className="cursor-pointer">归档、限额与取消</summary>
          <p className="mt-2">
            仅保存所选 Linux 平台，包含配置与镜像层；可供兼容 OCI archive
            的工具导入。目标文件不覆盖，目标卷须支持硬链接。最多 256 层、单 blob 小于 8 GiB、合计 64
            GiB。失败或取消清理本次暂存归档，重试从头下载；摘要校验保证内容一致性，不等于发布者签名验证。
          </p>
        </details>
      </section>

      <section className="bg-card/70 mt-3 space-y-3 rounded-lg border p-4" aria-label="镜像文件层">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">镜像文件层</h2>
          {busy && (
            <Button variant="outline" disabled={cancelling} onClick={() => void cancel()}>
              {cancelling ? "正在取消…" : "取消任务"}
            </Button>
          )}
        </div>
        <p role="status" className="min-h-5 text-sm">
          {status}
        </p>
        <div
          role="region"
          aria-label="镜像文件层列表，可键盘滚动"
          tabIndex={Object.keys(layers).length > 0 ? 0 : undefined}
          className="focus-windows max-h-96 overflow-auto"
        >
          <div role="list" className="space-y-2">
            {Object.values(layers).map((layer) => (
              <div key={layer.digest} role="listitem" className="rounded border p-3">
                <p className="font-mono text-xs break-all">{layer.digest}</p>
                <AssetProgress
                  label={`${layer.digest} 镜像层下载进度`}
                  progress={{
                    status: layer.phase ?? "downloading",
                    completed: layer.completedBytes ?? 0,
                    total: layer.totalBytes ?? undefined,
                  }}
                />
              </div>
            ))}
            {!busy && Object.keys(layers).length === 0 && (
              <p className="text-muted-foreground rounded border border-dashed p-4 text-xs">尚未开始下载镜像层。</p>
            )}
          </div>
        </div>
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        {result?.path && <p className="text-sm break-all">归档：{result.path}</p>}
      </section>
    </Shell>
  );
}
