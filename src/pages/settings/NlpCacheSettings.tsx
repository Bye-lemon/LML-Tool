import { useUnsavedChanges } from "@/hooks/useUnsavedChanges";
/* eslint-disable jsx-a11y/no-noninteractive-tabindex -- The bounded migration file list needs a keyboard scroll target before changing cache location. */
import { useEffect, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { FolderOpen, Info } from "@/components/ui/fluent-icons";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  getNlpCacheSettings,
  previewNlpCacheMigration,
  applyNlpCacheMigration,
  type NlpCacheMigrationPlan,
} from "@/lib/tauri-commands";

export default function NlpCacheSettings() {
  const [current, setCurrent] = useState("");
  const [directory, setDirectory] = useState("");
  const [plan, setPlan] = useState<NlpCacheMigrationPlan | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [retryKey, setRetryKey] = useState(0);
  const lock = useRef(false);
  useUnsavedChanges(!!current && directory !== current);
  useEffect(() => {
    let alive = true;
    void getNlpCacheSettings()
      .then((settings) => {
        if (alive) {
          setCurrent(settings.directory);
          setDirectory(settings.directory);
          setReady(true);
        }
      })
      .catch((e) => {
        if (alive) setLoadError(e);
      });
    return () => {
      alive = false;
    };
  }, [retryKey]);
  const loading = !ready && !loadError;
  const loadErrorMessage = loadError instanceof Error ? loadError.message : String(loadError ?? "");
  const desktopRequired = loadErrorMessage.includes("桌面应用");
  const retryLoad = () => {
    setLoadError(null);
    setRetryKey((key) => key + 1);
  };
  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setSuccess(false);
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPlan(null);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <div className="space-y-4">
      {error && (
        <Alert variant={error.includes("桌面应用") ? "default" : "destructive"}>
          <Info className="size-4" />
          <AlertTitle>{error.includes("桌面应用") ? "需要桌面应用" : "无法完成操作"}</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {success && (
        <Alert variant="success">
          <AlertTitle>缓存目录已切换</AlertTitle>
          <AlertDescription>已复制并校验，后续模型下载使用新目录；原目录副本仍保留。</AlertDescription>
        </Alert>
      )}
      {loadError ? (
        desktopRequired ? (
          <Alert>
            <Info className="size-4" />
            <AlertTitle>需要桌面应用</AlertTitle>
            <AlertDescription>{loadErrorMessage}</AlertDescription>
          </Alert>
        ) : (
          <QueryErrorState title="读取缓存设置失败" error={loadError} onRetry={retryLoad} />
        )
      ) : loading ? (
        <p role="status" aria-live="polite" className="text-muted-foreground text-sm">
          正在读取缓存设置…
        </p>
      ) : (
        <>
          <div className="space-y-1">
            <p className="text-muted-foreground text-xs">当前目录</p>
            <p className="text-muted-foreground font-mono text-sm break-all">{current || "尚未读取"}</p>
          </div>
          <div className="space-y-2">
            <label htmlFor="nlp-cache-directory" className="text-sm font-medium">
              新缓存目录
            </label>
            <div className="flex gap-2">
              <Input
                id="nlp-cache-directory"
                value={directory}
                disabled={busy || !current}
                onChange={(e) => {
                  setDirectory(e.target.value);
                  setPlan(null);
                  setSuccess(false);
                }}
              />
              <Button
                variant="outline"
                disabled={busy || !current}
                onClick={() =>
                  void run(async () => {
                    const value = await open({ directory: true, multiple: false, title: "选择 NLP 缓存目录" });
                    if (typeof value === "string") {
                      setDirectory(value);
                      setPlan(null);
                    }
                  })
                }
              >
                <FolderOpen className="size-4" />
                选择文件夹
              </Button>
            </div>
            <p className="text-muted-foreground text-xs leading-relaxed">
              先预览文件清单再确认；不会覆盖目标目录中内容不同的文件，原目录保留副本，迁移失败时继续使用原缓存。
            </p>
          </div>
          <Button
            disabled={busy || !current || !directory.trim() || directory === current}
            onClick={() =>
              void run(async () => {
                setPlan(await previewNlpCacheMigration(directory.trim()));
              })
            }
          >
            {busy ? "正在处理…" : "预览迁移范围"}
          </Button>
          {plan && (
            <section className="space-y-4 rounded-lg border p-4" aria-label="迁移预览">
              <h3 className="text-sm font-semibold">迁移范围</h3>
              <dl className="space-y-2 text-sm">
                <div>
                  <dt className="text-muted-foreground text-xs">来源</dt>
                  <dd className="font-mono text-xs break-all">{plan.source}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground text-xs">目标</dt>
                  <dd className="font-mono text-xs break-all">{plan.destination}</dd>
                </div>
              </dl>
              <p className="text-sm tabular-nums">
                {plan.files.length} 个文件 · {(plan.bytes / 1048576).toFixed(2)} MiB
              </p>
              {plan.files.length ? (
                <div
                  role="region"
                  aria-label="NLP 缓存迁移文件清单，可键盘滚动"
                  tabIndex={0}
                  className="focus-windows max-h-56 overflow-auto"
                >
                  <ul className="space-y-1 font-mono text-xs break-all">
                    {plan.files.map((file) => (
                      <li key={file}>{file}</li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p role="status" className="text-muted-foreground text-sm">
                  没有现有缓存，仅切换后续缓存位置。
                </p>
              )}
              <Button
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const result = await applyNlpCacheMigration(plan.destination, plan.digest);
                    setCurrent(result.directory);
                    setDirectory(result.directory);
                    setPlan(null);
                    setSuccess(true);
                  })
                }
              >
                {busy ? "正在迁移并校验…" : "确认迁移并切换目录"}
              </Button>
            </section>
          )}
        </>
      )}
    </div>
  );
}
