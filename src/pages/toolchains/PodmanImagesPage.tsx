import { createStore, useSelector } from "@tanstack/react-store";
import { Fragment, useState } from "react";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { EmptyState } from "@/components/layout/EmptyState";
import { DrawerArt } from "@/components/layout/state-art";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AssetProgress } from "@/components/asset-progress";
import { setDesktopTask } from "@/lib/desktop-tasks";
import {
  downloadRegistryImage,
  cancelPodmanOperation,
  type PodmanOutput,
  type PodmanResult,
} from "@/lib/podman-images";
import { toast } from "@/lib/toast";
import { STATE_COPY } from "@/lib/state-copy";
import { Card } from "@/components/ui/card";

interface PodmanTask {
  job: string | null;
  layers: Record<string, PodmanOutput>;
  status: string;
  error: string;
  result: PodmanResult | null;
  cancelling: boolean;
}

const IDLE_TASK: PodmanTask = { job: null, layers: {}, status: "", error: "", result: null, cancelling: false };
// 任务状态放在模块级：路由切换会卸载组件，但数 GB 的下载不能跟着被取消。
// 卸载时什么都不做；只有用户点"取消任务"才调用 cancelPodmanOperation。
const TASKBAR_TASK_ID = "podman-registry-image";
const taskStore = createStore<PodmanTask>(IDLE_TASK);

function updateTask(patch: Partial<PodmanTask>) {
  taskStore.setState((state) => ({ ...state, ...patch }));
}

function finishTask(patch: Partial<PodmanTask>) {
  updateTask({ ...patch, job: null, cancelling: false });
  setDesktopTask(TASKBAR_TASK_ID, null);
}

/** 只把没完成的层标成取消/失败，已完成的层保留原状态。 */
function markPendingLayers(phase: "cancelled" | "failed") {
  updateTask({
    layers: Object.fromEntries(
      Object.entries(taskStore.state.layers).map(([key, layer]) => [
        key,
        layer.phase === "completed" ? layer : { ...layer, phase },
      ]),
    ),
  });
}

async function startDownload(id: string, image: string, platform: string) {
  updateTask({
    job: id,
    layers: {},
    status: "请选择保存位置，随后读取镜像清单。",
    error: "",
    result: null,
    cancelling: false,
  });
  setDesktopTask(TASKBAR_TASK_ID, { state: "running" });
  try {
    const value = await downloadRegistryImage(id, image, platform, (output) => {
      if (output.digest) updateTask({ layers: { ...taskStore.state.layers, [output.digest]: output } });
      else updateTask({ status: output.text.trim() });
    });
    if (value?.cancelled || value?.error) markPendingLayers(value.cancelled ? "cancelled" : "failed");
    finishTask({
      result: value,
      status:
        value === null
          ? "已取消保存位置选择，未开始下载。"
          : value.cancelled
            ? "下载已取消，未发布归档。"
            : value.error
              ? "下载失败，未发布归档。"
              : "镜像下载及 SHA-256 校验完成。",
      error: value?.error && !value.cancelled ? value.error : "",
    });
    if (value && !value.cancelled && !value.error) toast.success("镜像下载完成", value.path ?? "");
  } catch (cause) {
    markPendingLayers("failed");
    finishTask({ result: null, error: String(cause), status: "下载失败" });
  }
}

export default function PodmanImagesPage({ embedded = false }: { embedded?: boolean }) {
  const Shell = embedded ? Fragment : PageShell;
  const [image, setImage] = useState("");
  const [platform, setPlatform] = useState("linux/amd64");
  const { job, layers, status, error, result, cancelling } = useSelector(taskStore, (state) => state);
  const busy = job !== null;
  function run() {
    // 模块级任务还在跑时，重复点击不另开新任务。
    if (taskStore.state.job) return;
    void startDownload(crypto.randomUUID(), image.trim(), platform);
  }
  async function cancel() {
    if (!job) return;
    try {
      if (await cancelPodmanOperation(job)) updateTask({ cancelling: true });
    } catch (cause) {
      updateTask({ error: String(cause) });
    }
  }
  return (
    <Shell>
      {!embedded && <ToolPageHead title="容器镜像" />}

      <Card as="section" className="space-y-3 p-4" aria-labelledby="registry-download-title">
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
            切换页面不会取消下载，任务在后台继续，可回到本页点"取消任务"。
          </p>
        </details>
      </Card>

      <Card as="section" className="mt-3 space-y-3 p-4" aria-label="镜像文件层">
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
          </div>
          {!busy && Object.keys(layers).length === 0 && (
            <EmptyState
              className="py-6"
              illustration={<DrawerArt className="w-[160px]" />}
              title={STATE_COPY.empty.title}
              description="开始下载后，镜像层会逐层列在这里。"
              quote={STATE_COPY.empty.quote}
              quoteBy={STATE_COPY.empty.quoteBy}
            />
          )}
        </div>
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        {result?.path && <p className="text-sm break-all">归档：{result.path}</p>}
      </Card>
    </Shell>
  );
}
