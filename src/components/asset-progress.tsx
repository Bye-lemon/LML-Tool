import { modelProgressLabel, type ModelProgress } from "@/lib/model-resources";

/** A stable row slot keeps downloads from moving the form above the file list. */
export function AssetProgress({ progress, label }: { progress?: ModelProgress; label: string }) {
  const total = progress?.total;
  const completed = progress?.completed ?? 0;
  return (
    <div className="mt-2 min-h-9 space-y-1 text-xs" aria-live="polite">
      <div className="text-muted-foreground">
        {progress ? modelProgressLabel(progress.status) : "等待下载"}
        {progress &&
          total !== undefined &&
          ` · ${(completed / 1048576).toFixed(2)} / ${(total / 1048576).toFixed(2)} MiB`}
      </div>
      <progress
        className="accent-primary h-1.5 w-full"
        aria-label={label}
        value={
          progress?.status === "completed"
            ? 1
            : total
              ? Math.min(1, completed / total)
              : progress && !["failed", "cancelled", "waiting"].includes(progress.status)
                ? undefined
                : 0
        }
        max={1}
      />
    </div>
  );
}
