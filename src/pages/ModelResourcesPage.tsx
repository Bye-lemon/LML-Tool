import { CodePreview } from "@/components/ui/code-highlight";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { AssetProgress } from "@/components/asset-progress";
import { RepositoryFileActions } from "@/components/RepositoryFileActions";
import TokenizerManagerPage from "@/pages/nlp/TokenizerManagerPage";
import { EmbeddingAssets } from "@/components/nlp/EmbeddingAssets";
import { ModelInventory } from "@/components/model-inventory";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { useBlocker, useNavigate } from "react-router-dom";
import { useModals } from "@/components/layout/ConfirmProvider";
import { PageShell } from "@/components/layout/PageShell";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { StaggerList } from "@/components/layout/motion";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/lib/toast";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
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
import {
  modelResources,
  modelBenchmarkLink,
  hubSourceLabels,
  type HubSource,
  type LibraryPreview,
  type HubListing,
  type ModelRecord,
  type OllamaModel,
  type ModelProgress,
  type DeleteModelPlan,
} from "@/lib/model-resources";

const bytes = (value?: number) => (value === undefined ? "大小未知" : `${(value / 1024 / 1024).toFixed(2)} MiB`);
const panel = "space-y-3 rounded-lg border bg-card/70 p-4";
export default function ModelResourcesPage({ embedded = false }: { embedded?: boolean }) {
  const Shell = embedded ? Fragment : PageShell;
  const [mode, setMode] = useState("model");
  const [rows, setRows] = useState<Record<string, ModelProgress>>({});
  const currentFile = useRef("");
  const navigate = useNavigate();
  const [repository, setRepository] = useState("");
  const [revision, setRevision] = useState("main");
  const [source, setSource] = useState<HubSource>("huggingface");
  const [downloadEngine, setDownloadEngine] = useState<"auto" | "http">("auto");
  const [transferNote, setTransferNote] = useState("");
  const [listing, setListing] = useState<(HubListing & { repository: string }) | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const selectAllFiles = useRef<HTMLButtonElement>(null);
  const [endpoint, setEndpoint] = useState("");
  const [libraryModel, setLibraryModel] = useState("");
  const [library, setLibrary] = useState<LibraryPreview | null>(null);
  const [models, setModels] = useState<OllamaModel[] | null>(null);
  const [loadedEndpoint, setLoadedEndpoint] = useState("");
  const [records, setRecords] = useState<ModelRecord[] | null>(null);
  const [tab, setTab] = useState<"hf" | "library" | "ollama" | "records">("hf");
  const [recordsLoading, setRecordsLoading] = useState(false);
  const [recordsError, setRecordsError] = useState<unknown>(null);
  const [recordsRead, setRecordsRead] = useState(false);
  const recordsBusy = useRef(false);
  const [details, setDetails] = useState<unknown>(null);
  const [plan, setPlan] = useState<DeleteModelPlan | null>(null);
  const [busy, setBusy] = useState(false);
  const [job, setJob] = useState("");
  const activeJob = useRef("");
  const pending = useRef(false);
  const mounted = useRef(true);
  const { showConfirm } = useModals();
  const leaving = useBlocker(
    ({ currentLocation, nextLocation }) => Boolean(job) && currentLocation.pathname !== nextLocation.pathname,
  );
  const promptingLeaving = useRef(false);
  const [progress, setProgress] = useState<ModelProgress | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  function clearFileSelection() {
    if (pending.current) return;
    setSelected([]);
    selectAllFiles.current?.focus({ preventScroll: true });
  }
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const id = activeJob.current;
      if (id) void modelResources({ action: "cancel", id }).catch(() => {});
    };
  }, []);
  // 下载中离开会取消任务：先确认，确认后照常卸载并取消，已下载分片保留可恢复。
  useEffect(() => {
    if (leaving.state !== "blocked" || promptingLeaving.current) return;
    promptingLeaving.current = true;
    void showConfirm(
      "离开会取消当前下载",
      "下载尚未完成，离开会取消当前任务；已下载的分片会保留，可在「模型列表」恢复下载。",
      { confirmText: "取消下载并离开", cancelText: "留在本页", danger: true },
    ).then((leave) => {
      promptingLeaving.current = false;
      if (leaving.state !== "blocked") return;
      if (leave) leaving.proceed();
      else leaving.reset();
    });
  }, [leaving, showConfirm]);
  // 首次进入「模型列表」时才扫描本机模型目录；之后由刷新按钮或下载完成触发。
  const readRecords = useCallback(async () => {
    if (recordsBusy.current) return;
    recordsBusy.current = true;
    setRecordsLoading(true);
    setRecordsError(null);
    setRecordsRead(true);
    try {
      const next = await modelResources<ModelRecord[]>({ action: "records" });
      if (mounted.current) setRecords(next);
    } catch (e) {
      if (mounted.current) setRecordsError(e);
    } finally {
      recordsBusy.current = false;
      if (mounted.current) setRecordsLoading(false);
    }
  }, []);

  function trackJob(id: string) {
    activeJob.current = id;
    if (mounted.current) setJob(id);
  }
  function updateProgress(event: ModelProgress) {
    if (mounted.current) {
      setProgress(event);
      const key = event.digest ?? currentFile.current;
      if (key) setRows((previous) => ({ ...previous, [key]: event }));
      if (event.message && ["http-fallback", "xet-preparing", "xet-downloading"].includes(event.status)) {
        setTransferNote(event.message);
      }
    }
  }
  async function run(work: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    setProgress(null);
    currentFile.current = "";
    setTransferNote("");
    try {
      await work();
    } catch (e) {
      if (!mounted.current) return;
      const rowStatus = /^(任务已取消|已取消|已断开拉取请求)/.test(String(e instanceof Error ? e.message : e))
        ? "cancelled"
        : "failed";
      setRows((previous) =>
        Object.fromEntries(
          Object.entries(previous).map(([key, value]) => [
            key,
            value.status === "completed" ? value : { ...value, status: rowStatus },
          ]),
        ),
      );
      const text = e instanceof Error ? e.message : String(e);
      if (/^(任务已取消|已取消|已断开拉取请求)/.test(text)) {
        setProgress({ status: "cancelled" });
        setMessage(text);
      } else {
        setProgress(null);
        setMessage("");
        setError(text);
        toast.error("模型资源操作失败", text);
      }
    } finally {
      pending.current = false;
      trackJob("");
      if (mounted.current) setBusy(false);
    }
  }
  async function refreshOllama(address: string) {
    const result = await modelResources<{ models: OllamaModel[] }>({ action: "ollama-list", endpoint: address });
    setModels(result.models);
    setLoadedEndpoint(new URL(address.trim()).origin);
  }
  async function download(repo: string, sha: string, files: string[], downloadSource: HubSource = "huggingface") {
    setRows((previous) => ({ ...previous, ...Object.fromEntries(files.map((file) => [file, { status: "waiting" }])) }));
    let last: ModelRecord | undefined;
    for (const file of files) {
      if (!mounted.current) return;
      setTransferNote("");
      currentFile.current = file;
      setRows((previous) => ({ ...previous, [file]: { status: "starting" } }));
      trackJob(`${downloadSource === "modelscope" ? "modelscope:" : ""}${repo}@${sha}/${file}`);
      setMessage(`开始下载 ${file}（${hubSourceLabels[downloadSource]}）。`);
      setProgress({ status: "starting", completed: 0 });
      last = await modelResources<ModelRecord>(
        {
          action: "hf-download",
          source: downloadSource,
          repository: repo,
          revision: sha,
          file,
          downloadEngine: downloadSource === "huggingface" ? downloadEngine : "http",
        },
        updateProgress,
      );
      setRows((previous) => ({
        ...previous,
        [file]: { status: "completed", completed: last?.size, total: last?.size },
      }));
      trackJob("");
    }
    if (!mounted.current) return;
    setProgress({ status: "completed" });
    setMessage(
      `所选文件已下载并校验；通用权重不会自动成为可推理模型。${last?.snapshotDirectory ? `快照目录：${last.snapshotDirectory}` : "可在模型列表查看文件位置。"}`,
    );
    toast.success("模型文件下载完成", last?.snapshotDirectory ?? "可在模型列表查看文件位置。");
    setRecords(await modelResources<ModelRecord[]>({ action: "records" }));
  }
  async function downloadLibrary(selectedModel: string, digest: string) {
    setRows({});
    currentFile.current = "";
    trackJob(`ollama-library:${selectedModel}@${digest}`);
    setMessage(`开始从 Ollama Library 下载 ${selectedModel}，无需本机服务。`);
    setProgress({ status: "starting", completed: 0 });
    const record = await modelResources<ModelRecord>(
      { action: "library-download", model: selectedModel, digest },
      updateProgress,
    );
    trackJob("");
    if (!mounted.current) return;
    setMessage(`Library 下载完成，全部文件已校验。模型目录：${record.snapshotDirectory}`);
    setProgress({ status: "completed" });
    setRows(
      Object.fromEntries(
        (library?.layers ?? []).map((layer) => [
          layer.digest,
          { status: "completed", completed: layer.size, total: layer.size },
        ]),
      ),
    );
    toast.success("Library 下载完成", record.snapshotDirectory);
    setRecords(await modelResources<ModelRecord[]>({ action: "records" }));
  }
  return (
    <Shell>
      {!embedded && (
        <ToolPageHead
          title="模型资源"
          help="仓库文件固定到所选提交版本后下载；有 SHA-256 时校验内容，否则仅比较大小。下载不会安装或启动推理服务。"
        />
      )}
      {error && (
        <p role="alert" className="text-destructive mb-3 text-sm">
          {error}
        </p>
      )}
      <Tabs
        value={tab}
        onValueChange={(value) => {
          const next = value as typeof tab;
          setTab(next);
          // 首次进入「模型列表」时才扫描本机模型目录；之后由刷新按钮或下载完成触发。
          if (next === "records" && !recordsRead) void readRecords();
        }}
      >
        <TabsList aria-label="模型资源来源">
          <TabsTrigger value="hf">下载模型</TabsTrigger>
          <TabsTrigger value="library">Ollama Library</TabsTrigger>
          <TabsTrigger value="ollama">本机模型</TabsTrigger>
          <TabsTrigger value="records">模型列表</TabsTrigger>
        </TabsList>
        <TabsContent value="hf">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-sm">
              用途
              <NativeSelect
                aria-label="下载用途"
                value={mode}
                disabled={busy}
                onChange={(event) => setMode(event.target.value)}
              >
                <NativeSelectOption value="model">通用模型文件</NativeSelectOption>
                <NativeSelectOption value="embedding">Embedding 推理缓存</NativeSelectOption>
                <NativeSelectOption value="tokenizer">Tokenizer 下载</NativeSelectOption>
              </NativeSelect>
            </label>
          </div>
          {mode === "tokenizer" && <TokenizerManagerPage />}
          {mode === "embedding" && <EmbeddingAssets />}
          {mode === "model" && (
            <section className={panel}>
              <label className="block space-y-2 text-sm">
                下载源
                <NativeSelect
                  aria-label="模型下载源"
                  className="bg-background w-full rounded-md border p-2"
                  disabled={busy}
                  value={source}
                  onChange={(event) => {
                    const next = event.target.value as HubSource;
                    setSource(next);
                    setRevision(next === "modelscope" ? "master" : "main");
                    setListing(null);
                    setSelected([]);
                  }}
                >
                  {Object.entries(hubSourceLabels).map(([value, label]) => (
                    <NativeSelectOption key={value} value={value}>
                      {label}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </label>
              {source === "huggingface" && (
                <label className="block space-y-2 text-sm">
                  下载方式
                  <NativeSelect
                    aria-label="Hugging Face 下载方式"
                    className="bg-background w-full rounded-md border p-2"
                    disabled={busy}
                    value={downloadEngine}
                    onChange={(event) => setDownloadEngine(event.target.value as "auto" | "http")}
                  >
                    <NativeSelectOption value="auto">自动：优先官方 Xet 加速</NativeSelectOption>
                    <NativeSelectOption value="http">标准 HTTP（断点续传）</NativeSelectOption>
                  </NativeSelect>
                  <span className="text-muted-foreground text-xs">
                    Xet 不可用、已有下载进度或使用自定义代理时改用 HTTP（断点续传）。
                  </span>
                </label>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-2 text-sm">
                  仓库
                  <Input
                    value={repository}
                    disabled={busy}
                    onChange={(e) => {
                      setRepository(e.target.value);
                      setListing(null);
                    }}
                    aria-label="模型仓库"
                  />
                  <span className="text-muted-foreground text-xs">格式：组织或用户名称/仓库名称</span>
                </label>
                <label className="space-y-2 text-sm">
                  版本
                  <Input
                    value={revision}
                    disabled={busy}
                    onChange={(e) => {
                      setRevision(e.target.value);
                      setListing(null);
                    }}
                    aria-label="仓库版本"
                  />
                  <span className="text-muted-foreground text-xs">分支、标签或 40 位提交 SHA</span>
                </label>
              </div>
              <Button
                disabled={busy || !repository.trim() || !revision.trim()}
                onClick={() =>
                  void run(async () => {
                    const result = await modelResources<HubListing>({
                      action: "hf-list",
                      source,
                      repository: repository.trim(),
                      revision: revision.trim(),
                    });
                    setListing({ ...result, source, repository: repository.trim() });
                    setSelected([]);
                    setRows({});
                  })
                }
              >
                读取仓库并固定版本
              </Button>
              <p className="text-muted-foreground text-xs">
                读取和下载会向
                {source === "huggingface"
                  ? " huggingface.co"
                  : source === "hf-mirror"
                    ? " hf-mirror.com（第三方镜像）"
                    : " modelscope.cn"}
                发送仓库、版本和文件名，支持公开仓库并使用应用代理。
                {source === "modelscope" ? "ModelScope 仓库名可能与 Hugging Face 不同。" : null}
              </p>
              {listing && (
                <>
                  <p className="font-mono text-xs break-all">固定版本：{listing.sha}</p>
                  <div className="flex items-center gap-3">
                    <label className="flex items-center gap-2 text-sm">
                      <Checkbox
                        ref={selectAllFiles}
                        aria-label="全选仓库文件"
                        disabled={busy || listing.siblings.length === 0}
                        checked={
                          selected.length > 0 && selected.length < listing.siblings.length
                            ? "indeterminate"
                            : listing.siblings.length > 0 && selected.length === listing.siblings.length
                        }
                        onCheckedChange={(checked) =>
                          setSelected(checked === true ? listing.siblings.map((file) => file.rfilename) : [])
                        }
                      />
                      全选
                    </label>
                    <span className="text-muted-foreground text-xs">
                      已选 {selected.length} / {listing.siblings.length}
                    </span>
                  </div>
                  <div
                    role="region"
                    aria-label="仓库文件清单，可键盘滚动"
                    tabIndex={listing.siblings.length > 0 ? 0 : undefined}
                    className="focus-windows max-h-80 overflow-auto rounded-md border"
                  >
                    <StaggerList>
                      {listing.siblings.map((file) => (
                        <label
                          key={file.rfilename}
                          role="listitem"
                          className="flex items-start gap-2 border-b p-2 text-sm"
                        >
                          <Checkbox
                            disabled={busy}
                            checked={selected.includes(file.rfilename)}
                            onCheckedChange={(checked) =>
                              setSelected((current) =>
                                checked === true
                                  ? current.includes(file.rfilename)
                                    ? current
                                    : [...current, file.rfilename]
                                  : current.filter((name) => name !== file.rfilename),
                              )
                            }
                          />
                          <span className="min-w-0 flex-1 break-all">
                            {file.rfilename}
                            <span className="text-muted-foreground ml-2 text-xs">
                              {bytes(file.lfs?.size ?? file.size)} ·{" "}
                              {file.lfs?.sha256 ? "提供可信 SHA-256" : "仅大小校验"}
                            </span>
                            <AssetProgress label={`${file.rfilename} 下载进度`} progress={rows[file.rfilename]} />
                          </span>
                        </label>
                      ))}
                    </StaggerList>
                  </div>
                  <RepositoryFileActions
                    count={selected.length}
                    total={listing.siblings.length}
                    busy={busy}
                    onDownload={() => {
                      const files = [...selected];
                      void run(() => download(listing.repository, listing.sha, files, listing.source));
                    }}
                    onClear={clearFileSelection}
                  />
                </>
              )}
            </section>
          )}
        </TabsContent>
        <TabsContent value="library">
          <section className={panel}>
            <label className="block space-y-2 text-sm">
              Library 模型
              <Input
                aria-label="Library 模型名称"
                value={libraryModel}
                disabled={busy}
                onChange={(event) => {
                  setLibraryModel(event.target.value);
                  setLibrary(null);
                }}
              />
              <span className="text-muted-foreground text-xs">
                格式：模型名:标签或命名空间/模型名:标签；省略标签时使用 latest。
              </span>
            </label>
            <Button
              disabled={busy || !libraryModel.trim()}
              onClick={() =>
                void run(async () => {
                  setLibrary(
                    await modelResources<LibraryPreview>({ action: "library-preview", model: libraryModel.trim() }),
                  );
                  setMessage("Library 模型清单已读取，下载将使用下列固定摘要。");
                })
              }
            >
              读取 Library 模型
            </Button>
            <p className="text-muted-foreground text-xs">
              读取和下载会向 registry.ollama.ai 及其下载 CDN 发送模型名称，并使用应用代理。
            </p>
            {library && (
              <div className="space-y-2 rounded-md border p-3 text-sm">
                <p>
                  {library.model} · {bytes(library.size)} · {library.blobs} 个文件层
                </p>
                <p className="font-mono text-xs break-all">固定摘要：{library.digest}</p>
                <div
                  role="region"
                  aria-label="Ollama 文件层，可键盘滚动"
                  tabIndex={(library.layers?.length ?? 0) > 0 ? 0 : undefined}
                  className="focus-windows max-h-80 overflow-auto"
                >
                  <div role="list" className="space-y-2">
                    {library.layers?.map((layer) => (
                      <div key={layer.digest} role="listitem" className="rounded border p-2">
                        <p className="font-mono text-xs break-all">{layer.digest}</p>
                        <AssetProgress label={`${layer.digest} 下载进度`} progress={rows[layer.digest]} />
                      </div>
                    ))}
                  </div>
                </div>
                <Button disabled={busy} onClick={() => void run(() => downloadLibrary(library.model, library.digest))}>
                  直接下载 / 恢复 Library 模型
                </Button>
              </div>
            )}
            <details className="text-sm">
              <summary>下载后如何交给 Ollama 使用</summary>
              <p className="text-muted-foreground mt-2">
                完成后的记录会显示独立模型目录，其中保留 manifests 和 blobs。将该目录设为 Ollama 的 OLLAMA_MODELS
                后启动服务；下载本身不会安装、启动或替换现有服务。
              </p>
            </details>
          </section>
        </TabsContent>
        <TabsContent value="ollama">
          <section className={panel}>
            <label className="block space-y-2 text-sm">
              本机服务地址
              <Input
                value={endpoint}
                disabled={busy}
                onChange={(e) => {
                  setEndpoint(e.target.value);
                  setModels(null);
                  setDetails(null);
                }}
                aria-label="Ollama 服务地址"
              />
              <span className="text-muted-foreground text-xs">HTTP 协议，本机主机名或回环地址及端口；不含路径</span>
            </label>
            <Button disabled={busy || !endpoint.trim()} onClick={() => void run(() => refreshOllama(endpoint))}>
              检测服务并读取模型
            </Button>
            {models && (
              <>
                <p className="text-sm">已连接 · {models.length} 个模型</p>
                <StaggerList className="space-y-2">
                  {models.map((item) => (
                    <div
                      key={item.name}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3"
                    >
                      <div>
                        <p className="text-sm font-medium break-all">{item.name}</p>
                        <p className="text-muted-foreground text-xs">{bytes(item.size)}</p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="outline"
                          disabled={busy}
                          onClick={() =>
                            void run(async () => {
                              setDetails(
                                await modelResources({
                                  action: "ollama-show",
                                  endpoint: loadedEndpoint,
                                  model: item.name,
                                }),
                              );
                            })
                          }
                        >
                          信息
                        </Button>
                        <Button
                          variant="outline"
                          disabled={busy}
                          onClick={() => navigate(modelBenchmarkLink(loadedEndpoint, item.name))}
                        >
                          传递到接口压测
                        </Button>
                        <Button
                          variant="outline"
                          disabled={busy}
                          onClick={() =>
                            void run(async () => {
                              setPlan(
                                await modelResources<DeleteModelPlan>({
                                  action: "ollama-delete-plan",
                                  endpoint: loadedEndpoint,
                                  model: item.name,
                                }),
                              );
                            })
                          }
                        >
                          预览删除影响
                        </Button>
                      </div>
                    </div>
                  ))}
                </StaggerList>
              </>
            )}
            {details !== null && (
              <details open>
                <summary className="text-sm">模型信息</summary>
                <CodePreview
                  className="bg-background mt-2 max-h-80 overflow-auto rounded-md border p-3 text-xs"
                  text={JSON.stringify(details, null, 2)}
                />
              </details>
            )}
          </section>
        </TabsContent>
        <TabsContent value="records">
          {recordsError !== null ? (
            <QueryErrorState title="无法读取本机模型记录" error={recordsError} onRetry={() => void readRecords()} />
          ) : records === null ? (
            <div className="flex items-center gap-2 p-4 text-sm">
              <Spinner label="正在读取本机模型记录…" size="sm" />
            </div>
          ) : (
            <ModelInventory
              records={records}
              busy={busy || recordsLoading}
              onRefresh={() => void readRecords()}
              onBrowseDownloads={() => setTab("hf")}
              onResume={(record) =>
                void run(() =>
                  record.source === "ollama-library"
                    ? downloadLibrary(record.model ?? `${record.repository}:${record.file}`, record.revision)
                    : download(record.repository, record.revision, [record.file], record.source),
                )
              }
            />
          )}
        </TabsContent>
      </Tabs>
      {(busy || progress || message) && (
        <div role="status" className="mb-3 space-y-2 rounded-md border p-3 text-sm">
          {busy && !job && <p>正在读取或校验资源信息，请稍候。</p>}
          {message && <p className="break-all">{message}</p>}
          {transferNote && <p className="text-muted-foreground break-all">{transferNote}</p>}
          {job && (
            <Button
              variant="outline"
              onClick={() => {
                setMessage("正在取消任务，已下载内容将保留。");
                void modelResources({ action: "cancel", id: activeJob.current }).catch((e) => setError(String(e)));
              }}
            >
              取消当前任务
            </Button>
          )}
        </div>
      )}

      <AlertDialog
        open={plan !== null}
        onOpenChange={(open) => {
          if (!open) setPlan(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除 Ollama 模型</AlertDialogTitle>
            <AlertDialogDescription>
              下列影响清单来自当前服务的只读预览。确认后执行删除，操作不可撤销。
            </AlertDialogDescription>
          </AlertDialogHeader>
          {plan && (
            <div className="space-y-2 text-sm break-all">
              <p>服务：{plan.endpoint}</p>
              <p>模型：{plan.model}</p>
              <p>逻辑大小：{bytes(plan.size)}</p>
              <p>摘要：{plan.digest}</p>
              <p>{plan.effect}</p>
            </div>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (!plan) return;
                const confirmed = plan;
                setPlan(null);
                void run(async () => {
                  await modelResources({
                    action: "ollama-delete",
                    endpoint: confirmed.endpoint,
                    model: confirmed.model,
                    confirmedToken: confirmed.token,
                  });
                  await refreshOllama(confirmed.endpoint);
                  setMessage("模型已删除。");
                });
              }}
            >
              确认删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Shell>
  );
}
