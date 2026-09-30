/* eslint-disable jsx-a11y/no-noninteractive-tabindex -- The bounded deletion preview is focusable for keyboard scrolling before confirmation. */
import { useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { EmbeddingModelsPanel } from "./EmbeddingModelsPanel";
import {
  removeEmbeddingModel,
  useEmbeddingModels,
  useEmbeddingOwner,
  type EmbeddingCache,
} from "@/lib/nlp-embedding-models";
import { useEmbeddingLabTask, cancelEmbeddingLabTask } from "@/lib/nlp-embedding-experiments";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";

export function EmbeddingAssets() {
  const cache = useEmbeddingModels();
  const owner = useEmbeddingOwner();
  const task = useEmbeddingLabTask();
  const [source, setSource] = useState<"hf-mirror" | "huggingface">("hf-mirror");
  const [plan, setPlan] = useState<EmbeddingCache | null>(null);
  const [error, setError] = useState("");
  return (
    <div className="space-y-3">
      <EmbeddingModelsPanel
        cache={cache}
        source={source}
        effectiveModel=""
        desktop={isTauri()}
        locked={task.running || !!owner}
        onSourceChange={setSource}
        onModelChange={() => {}}
        onError={setError}
        onDelete={setPlan}
        assetMode
      />
      {(task.detail || task.running) && (
        <div role="status" className="space-y-2 rounded border p-3 text-sm">
          <p>{task.detail || owner}</p>
          {task.progress !== undefined && <Progress value={task.progress} max={1} aria-label="Embedding 下载进度" />}
          {task.running && !task.committing && (
            <Button variant="outline" onClick={cancelEmbeddingLabTask}>
              取消任务
            </Button>
          )}
        </div>
      )}
      {(error || cache.error || task.error) && (
        <p role="alert" className="text-destructive text-sm">
          {error || cache.error || task.error}
        </p>
      )}
      <AlertDialog
        open={!!plan}
        onOpenChange={(open) => {
          if (!open) setPlan(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除 Embedding 缓存影响预览</AlertDialogTitle>
            <AlertDialogDescription>
              删除 {plan?.model} 的 {plan?.files.length} 个文件，共 {((plan?.bytes ?? 0) / 1048576).toFixed(2)}{" "}
              MiB。保留向量库；再次推理前需要重新下载。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div
            role="region"
            aria-label="将删除的 Embedding 缓存文件，可键盘滚动"
            tabIndex={0}
            className="focus-windows max-h-60 overflow-auto"
          >
            <ul className="text-xs break-all">
              {plan?.files.map((file) => (
                <li key={file}>{file}</li>
              ))}
            </ul>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (plan) void removeEmbeddingModel(plan).catch((e) => setError(String(e)));
                setPlan(null);
              }}
            >
              确认删除缓存
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
