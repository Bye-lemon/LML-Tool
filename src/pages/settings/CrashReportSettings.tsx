import { useEffect, useState } from "react";
import { getCrashReportDir, revealInExplorer } from "@/lib/tauri-commands";
import { Button } from "@/components/ui/button";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { Card } from "@/components/ui/card";

/** Local crash evidence only: no upload, no background collection. */
export default function CrashReportSettings() {
  const [directory, setDirectory] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [retryKey, setRetryKey] = useState(0);

  useEffect(() => {
    let alive = true;
    void getCrashReportDir()
      .then((path) => {
        if (alive) setDirectory(path);
      })
      .catch((reason) => {
        if (alive) setLoadError(reason);
      });
    return () => {
      alive = false;
    };
  }, [retryKey]);
  const loading = directory === null && !loadError;

  return (
    <Card as="section" className="space-y-3 p-4" aria-labelledby="crash-report-heading">
      <div>
        <h3 id="crash-report-heading" className="text-sm font-semibold">
          崩溃报告
        </h3>
        <p className="text-muted-foreground mt-1 text-xs">
          Rust panic 会写入文本日志；Windows 未处理异常会生成 MiniDump，并交给系统 WER
          处理。文件只保存在本机，不会自动上传。
        </p>
      </div>
      {loadError ? (
        <QueryErrorState
          title="读取崩溃目录失败"
          error={loadError}
          className="py-6"
          onRetry={() => {
            setLoadError(null);
            setRetryKey((key) => key + 1);
          }}
        />
      ) : loading ? (
        <p role="status" aria-live="polite" className="text-muted-foreground text-sm">
          正在读取崩溃目录…
        </p>
      ) : (
        <>
          <p className="text-muted-foreground font-mono text-xs break-all">{directory}</p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!directory}
            onClick={() => directory && void revealInExplorer(directory)}
          >
            打开崩溃目录
          </Button>
        </>
      )}
    </Card>
  );
}
