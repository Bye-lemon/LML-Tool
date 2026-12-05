/* eslint-disable jsx-a11y/no-noninteractive-tabindex -- The bounded migration file preview is focusable for keyboard scrolling before confirmation. */
import { useEffect, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { FolderOpen, RefreshCw } from "@/components/ui/fluent-icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { HelpTooltip } from "@/components/ui/tooltip";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogBody,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
} from "@/components/ui/alert-dialog";
import {
  getStorageReport,
  previewStorageMigration,
  scheduleStorageMigration,
  cancelStorageMigration,
  previewStorageBackupCleanup,
  cleanupStorageBackup,
  previewImageGenStorageOptimization,
  optimizeImageGenStorage,
  type StorageReport,
  type StorageRoot,
  type StorageMigrationPlan,
  type StorageCleanupPlan,
  type GalleryOptimizationPlan,
} from "@/lib/tauri-commands";

function bytes(value: number) {
  if (value < 1024) return `${value} B`;
  const unit = Math.min(3, Math.floor(Math.log(value) / Math.log(1024)));
  return `${(value / 1024 ** unit).toFixed(1)} ${["B", "KiB", "MiB", "GiB"][unit]}`;
}
type Confirmation =
  | { kind: "migration"; plan: StorageMigrationPlan }
  | { kind: "cleanup"; plan: StorageCleanupPlan }
  | { kind: "optimize"; plan: GalleryOptimizationPlan };

function RootUsage({ root }: { root: StorageRoot }) {
  return (
    <section className="space-y-3 rounded-xl border p-4" aria-label={root.label}>
      <div className="flex flex-wrap justify-between gap-2">
        <h3 className="text-sm font-semibold">{root.label}</h3>
        <span className="text-sm tabular-nums">
          {bytes(root.bytes)} · {root.files.toLocaleString()} 个文件
        </span>
      </div>
      <p className="text-muted-foreground text-xs break-all">{root.path}</p>
      {root.linked && <p className="text-muted-foreground text-xs break-all">实际位置：{root.physical_path}</p>}
      {root.groups.map((group) => (
        <div key={group.id} className="space-y-1">
          <div className="flex justify-between gap-3 text-sm">
            <span>{group.label}</span>
            <span className="tabular-nums">{bytes(group.bytes)}</span>
          </div>
          <div
            className="bg-muted h-1.5 overflow-hidden rounded-full"
            role="meter"
            aria-label={group.label}
            aria-valuemin={0}
            aria-valuemax={root.bytes || 1}
            aria-valuenow={group.bytes}
            aria-valuetext={bytes(group.bytes)}
          >
            <div
              className="bg-primary h-full rounded-full"
              style={{ width: `${root.bytes ? (group.bytes / root.bytes) * 100 : 0}%` }}
            />
          </div>
        </div>
      ))}
      {root.warnings.length > 0 && (
        <div role="alert" className="text-destructive space-y-1 text-xs">
          <p>以下项目未完整统计，占用为已扫描部分：</p>
          {root.warnings.map((warning, index) => (
            <p key={index} className="break-all">
              {warning}
            </p>
          ))}
        </div>
      )}
      {root.largest.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer">最大的 {root.largest.length} 个文件</summary>
          <ul className="mt-3 space-y-2">
            {root.largest.map((file) => (
              <li key={file.path} className="flex justify-between gap-3">
                <span className="min-w-0 break-all">{file.path}</span>
                <span className="shrink-0 tabular-nums">{bytes(file.bytes)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

export default function StorageSettings() {
  const [report, setReport] = useState<StorageReport | null>(null);
  const [gallery, setGallery] = useState<GalleryOptimizationPlan | null>(null);
  const [directory, setDirectory] = useState("");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const lock = useRef(false);
  useEffect(() => {
    let alive = true;
    void Promise.allSettled([getStorageReport(), previewImageGenStorageOptimization()]).then(([usage, cache]) => {
      if (!alive) return;
      if (usage.status === "fulfilled") setReport(usage.value);
      else setError(String(usage.reason));
      if (cache.status === "fulfilled") setGallery(cache.value);
      else setError((value) => [...new Set([value, String(cache.reason)].filter(Boolean))].join("\n"));
      setBusy(false);
    });
    return () => {
      alive = false;
    };
  }, []);
  async function refresh() {
    const [usage, cache] = await Promise.allSettled([getStorageReport(), previewImageGenStorageOptimization()]);
    if (usage.status === "fulfilled") setReport(usage.value);
    if (cache.status === "fulfilled") setGallery(cache.value);
    const errors = [usage, cache]
      .filter((result) => result.status === "rejected")
      .map((result) => String((result as PromiseRejectedResult).reason));
    if (errors.length) throw new Error(errors.join("\n"));
  }
  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await action();
    } catch (reason) {
      setError(String(reason));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const data = report?.roots.find((root) => root.id === "data");
  const migration = report?.migration;
  const pending = migration?.phase === "pending";
  const retained = !!migration?.retained_paths.length;
  const confirm = async () => {
    if (!confirmation) return;
    const action = confirmation;
    await run(async () => {
      try {
        if (action.kind === "migration") {
          await scheduleStorageMigration(action.plan);
          setMessage(
            "已安排下次启动迁移。请等待任务结束，从托盘菜单退出桌面应用，退出 CLI 后重新启动。迁移期间首次打开可能较慢。",
          );
        } else if (action.kind === "optimize") {
          const freed = await optimizeImageGenStorage(action.plan);
          setMessage(`生图缓存已优化，本次释放 ${bytes(freed)}。后续查看 Gallery 会按需重新生成缩略图。`);
        } else {
          const freed = await cleanupStorageBackup(action.plan);
          setMessage(`迁移副本已清理，释放 ${bytes(freed)}。`);
        }
        await refresh();
      } finally {
        setConfirmation(null);
      }
    });
  };
  return (
    <div className="space-y-4">
      {error && (
        <Alert variant="destructive">
          <AlertTitle>存储操作未完成</AlertTitle>
          <AlertDescription className="break-all whitespace-pre-wrap">{error}</AlertDescription>
        </Alert>
      )}
      {message && (
        <Alert>
          <AlertDescription>{message}</AlertDescription>
        </Alert>
      )}
      {busy && (
        <p role="status" className="text-muted-foreground text-sm">
          正在读取或处理存储，请稍候…
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3">
        <div className="min-w-0">
          <span className="text-muted-foreground inline-flex items-center gap-1.5 text-xs">
            已统计文件大小
            <HelpTooltip label="文件大小统计口径">
              按文件长度统计，不等于磁盘已分配空间；硬链接可能重复计数，内部目录联接不跟随。
            </HelpTooltip>
          </span>
          <p className="mt-0.5 font-mono text-2xl font-semibold tabular-nums">
            {report ? bytes(report.total_bytes) : "—"}
          </p>
        </div>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => void run(refresh)}>
          <RefreshCw className="size-4" />
          重新分析
        </Button>
      </div>
      {report && (
        <>
          {report.warnings.map((warning, index) => (
            <p key={index} role="alert" className="text-destructive text-sm break-all">
              {warning}
            </p>
          ))}
          <div className="responsive-panels items-start">
            {report.roots.map((root) => (
              <RootUsage key={root.id} root={root} />
            ))}
          </div>
        </>
      )}
      <section className="space-y-3 rounded-xl border p-4" aria-label="存储优化">
        <h3 className="text-sm font-semibold">存储优化</h3>
        {gallery && (
          <p className="text-muted-foreground text-sm">
            生图缩略图 {gallery.thumbnail_count} 张 · {bytes(gallery.thumbnail_bytes)}；数据库空闲页{" "}
            {bytes(gallery.unused_page_bytes)}。
          </p>
        )}
        <p className="text-muted-foreground text-xs leading-relaxed">
          删除可重建的缩略图并压缩 Gallery
          数据库；收藏、历史、原图与蒙版保留。共享图片暂存可能仍被草稿引用，需在对应功能中处理。
        </p>
        <Button
          variant="outline"
          disabled={busy || !gallery || (!gallery.thumbnail_count && !gallery.unused_page_bytes)}
          onClick={() =>
            void run(async () =>
              setConfirmation({ kind: "optimize", plan: await previewImageGenStorageOptimization() }),
            )
          }
        >
          预览生图缓存优化
        </Button>
        {retained && (
          <Button
            variant="outline"
            disabled={busy}
            onClick={() =>
              void run(async () => setConfirmation({ kind: "cleanup", plan: await previewStorageBackupCleanup() }))
            }
          >
            预览迁移副本清理
          </Button>
        )}
      </section>
      <section className="space-y-4 rounded-xl border p-4" aria-label="存储位置">
        <h3 className="text-sm font-semibold">存储位置</h3>
        <p className="text-muted-foreground text-xs leading-relaxed">
          迁移配置、历史、模型与备份；独立 NLP 缓存、系统缓存和 WebView 数据保持原位置。原 .lml-tool 路径改为 Windows
          目录联接后，CLI 与旧路径继续可用。
        </p>
        {data && (
          <dl className="space-y-2 text-sm">
            <div>
              <dt className="text-muted-foreground text-xs">兼容路径</dt>
              <dd className="font-mono text-xs break-all">{data.path}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground text-xs">实际位置</dt>
              <dd className="font-mono text-xs break-all">{data.physical_path}</dd>
            </div>
          </dl>
        )}
        {migration && (
          <Alert variant={migration.phase === "failed" ? "destructive" : "default"}>
            <AlertTitle>
              {pending
                ? "待迁移"
                : migration.phase === "complete"
                  ? "迁移完成"
                  : migration.phase === "cancelled"
                    ? "迁移已取消"
                    : "迁移状态"}
            </AlertTitle>
            <AlertDescription className="space-y-2">
              <p>{migration.message}</p>
              {pending && <p className="break-all">目标：{migration.plan.destination}</p>}
              {pending && <p>等待任务结束后，从托盘菜单退出桌面应用，退出其他 CLI 实例，再重新启动。</p>}
              {retained && <p className="break-all">保留副本：{migration.retained_paths.join("；")}</p>}
            </AlertDescription>
          </Alert>
        )}
        {pending ? (
          <Button
            variant="outline"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await cancelStorageMigration();
                await refresh();
              })
            }
          >
            取消待执行迁移
          </Button>
        ) : (
          <>
            <label htmlFor="storage-directory" className="block text-sm font-medium">
              新数据目录（必须尚不存在）
            </label>
            <div className="flex gap-2">
              <Input
                id="storage-directory"
                value={directory}
                disabled={busy || retained}
                onChange={(event) => setDirectory(event.target.value)}
              />
              <Button
                variant="outline"
                disabled={busy || retained}
                onClick={() =>
                  void run(async () => {
                    const folder = await open({ directory: true, multiple: false, title: "选择新数据目录的父文件夹" });
                    if (typeof folder === "string") setDirectory(`${folder.replace(/[\\/]+$/, "")}\\lml-tool-data`);
                  })
                }
              >
                <FolderOpen className="size-4" />
                选择父目录
              </Button>
            </div>
            {retained && (
              <p className="text-muted-foreground text-sm">再次迁移前，请先确认并清理上次迁移保留的副本。</p>
            )}
            <Button
              disabled={busy || !data || !directory.trim() || retained}
              onClick={() =>
                void run(async () =>
                  setConfirmation({ kind: "migration", plan: await previewStorageMigration(directory.trim()) }),
                )
              }
            >
              预览迁移范围
            </Button>
          </>
        )}
      </section>
      <AlertDialog
        open={!!confirmation}
        onOpenChange={(value) => {
          if (!value && !busy) setConfirmation(null);
        }}
      >
        <AlertDialogContent
          onEscapeKeyDown={(event) => {
            if (busy) event.preventDefault();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirmation?.kind === "migration"
                ? "确认存储迁移范围"
                : confirmation?.kind === "cleanup"
                  ? "确认清理迁移副本"
                  : "确认生图缓存优化"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirmation?.kind === "migration"
                ? "下次启动前复制整个数据目录，逐文件校验后切换。退出前新增或修改的数据也会迁移。旧目录保留为备份，默认路径改为目录联接。"
                : confirmation?.kind === "cleanup"
                  ? "永久删除下列迁移副本，当前使用的数据不受影响。此操作不可撤销。"
                  : "删除可重建的缩略图并压缩数据库。收藏、历史记录、结果图片、原图和蒙版保留；后续预览会重新生成缩略图。"}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogBody>
            {confirmation?.kind === "migration" && (
              <div className="space-y-3 text-sm">
                <p className="break-all">来源：{confirmation.plan.source}</p>
                <p className="break-all">目标：{confirmation.plan.destination}</p>
                <p>
                  {confirmation.plan.file_count} 个文件 · {bytes(confirmation.plan.bytes)}
                </p>
                <p>目标可用：{bytes(confirmation.plan.available_bytes)}</p>
                <details>
                  <summary className="cursor-pointer">
                    文件清单
                    {confirmation.plan.file_count > confirmation.plan.files.length
                      ? `（前 ${confirmation.plan.files.length} 项）`
                      : ""}
                  </summary>
                  <div
                    role="region"
                    aria-label="迁移预览文件清单，可键盘滚动"
                    tabIndex={0}
                    className="focus-windows mt-2 max-h-40 overflow-y-auto"
                  >
                    <ul>
                      {confirmation.plan.files.map((file) => (
                        <li key={file} className="break-all">
                          {file}
                        </li>
                      ))}
                    </ul>
                  </div>
                </details>
              </div>
            )}
            {confirmation?.kind === "cleanup" && (
              <div className="space-y-2 text-sm">
                {confirmation.plan.paths.map((path) => (
                  <p key={path} className="break-all">
                    {path}
                  </p>
                ))}
                <p>
                  {confirmation.plan.files} 个文件 · {bytes(confirmation.plan.bytes)}
                </p>
              </div>
            )}
            {confirmation?.kind === "optimize" && (
              <div className="space-y-2 text-sm">
                <p className="break-all">{confirmation.plan.path}</p>
                <p>
                  清理 {confirmation.plan.thumbnail_count} 张缩略图 · {bytes(confirmation.plan.thumbnail_bytes)}
                </p>
                <p>数据库空闲页 {bytes(confirmation.plan.unused_page_bytes)}，实际释放以完成结果为准。</p>
              </div>
            )}
          </AlertDialogBody>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>取消</AlertDialogCancel>
            <Button disabled={busy} onClick={() => void confirm()}>
              {busy
                ? "正在处理…"
                : confirmation?.kind === "migration"
                  ? "确认，安排下次启动迁移"
                  : confirmation?.kind === "cleanup"
                    ? "确认删除迁移副本"
                    : "确认优化生图缓存"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
