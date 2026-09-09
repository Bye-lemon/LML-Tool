import type { ImageGenTask } from "@/lib/image-gen-task";

export function ImageGenTaskStatus({ task, elapsedSeconds }: { task: ImageGenTask; elapsedSeconds: number }) {
  const submitted = task.submission;
  const running = task.state === "running" || task.state === "preparing";
  const status =
    task.state === "preparing"
      ? "准备蒙版"
      : task.state === "running"
        ? "请求处理中"
        : task.state === "succeeded"
          ? `已完成 ${task.resultCount} 张`
          : "请求失败";
  return (
    <div className="space-y-2 rounded-md border p-3 text-sm">
      <p role="status">
        {submitted.mode === "generate" ? "生成任务" : "修改任务"} · {status} · 已用时 {elapsedSeconds} 秒 ·{" "}
        {submitted.serviceLabel}
      </p>
      {running && <p className="text-muted-foreground text-xs">切换页面后任务继续运行，返回此页可查看结果。</p>}
      {task.error && (
        <p role="alert" className="text-destructive break-words whitespace-pre-wrap">
          {task.error}
        </p>
      )}
      <details>
        <summary className="text-muted-foreground cursor-pointer text-xs">本次提交参数</summary>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
          <dt>提交时间</dt>
          <dd>{new Date(task.startedAt).toLocaleString("zh-CN")}</dd>
          <dt>服务 / 模型</dt>
          <dd className="break-words">
            {submitted.serviceLabel} / {submitted.model || "服务默认"}
          </dd>
          <dt>质量 / 宽高比</dt>
          <dd>
            {submitted.quality} / {submitted.aspectRatio}
          </dd>
          <dt>数量 / 背景 / 格式</dt>
          <dd>
            {submitted.count} / {submitted.background} / {submitted.outputFormat}
          </dd>
          {submitted.imagePaths.length > 0 && (
            <>
              <dt>{submitted.mode === "generate" ? "参考图片" : "原图"}</dt>
              <dd className="break-all">{submitted.imagePaths.join("、")}</dd>
            </>
          )}
          {submitted.mode === "edit" && (
            <>
              <dt>蒙版</dt>
              <dd className="break-all">
                {submitted.maskPath ?? (submitted.maskStrokeCount > 0 ? `${submitted.maskStrokeCount} 笔画` : "未提供")}
              </dd>
            </>
          )}
          <dt>提示词</dt>
          <dd className="break-words whitespace-pre-wrap">{submitted.prompt}</dd>
        </dl>
      </details>
    </div>
  );
}
