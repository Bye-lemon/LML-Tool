import { useEffect, useState } from "react";
import { getCrashReportDir, revealInExplorer } from "@/lib/tauri-commands";
import { Button } from "@/components/ui/button";

/** Local crash evidence only: no upload, no background collection. */
export default function CrashReportSettings() {
  const [directory, setDirectory] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void getCrashReportDir()
      .then(setDirectory)
      .catch((reason) => setError(String(reason)));
  }, []);

  return (
    <section className="bg-card space-y-3 rounded-xl border p-4" aria-labelledby="crash-report-heading">
      <div>
        <h3 id="crash-report-heading" className="text-sm font-semibold">
          崩溃报告
        </h3>
        <p className="text-muted-foreground mt-1 text-xs">
          Rust panic 会写入文本日志；Windows 未处理异常会生成 MiniDump，并交给系统 WER
          处理。文件只保存在本机，不会自动上传。
        </p>
      </div>
      <p className="text-muted-foreground font-mono text-xs break-all">{directory ?? "正在读取崩溃目录…"}</p>
      {error && <p className="text-destructive text-xs">{error}</p>}
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={!directory}
        onClick={() => directory && void revealInExplorer(directory)}
      >
        打开崩溃目录
      </Button>
    </section>
  );
}
