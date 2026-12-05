import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { open } from "@tauri-apps/plugin-dialog";
import { FolderOpen, RefreshCw, Globe, History, ArrowRight } from "@/components/ui/fluent-icons";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { StaggerList } from "@/components/layout/motion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { CustomSourceLibrary } from "@/components/development/CustomSourceLibrary";
import { SourcePresetPicker } from "@/components/development/SourcePresetPicker";
import { developmentKeys } from "@/hooks/useDevelopmentWorkbench";
import { SOURCE_PRESET_CONDITIONS } from "@/lib/development-source-presets";
import { DOWNLOAD_STATUS, SOURCE_STATUS } from "@/lib/development-workbench";
import * as api from "@/lib/development-workbench-api";
import type { WorkbenchConfigPlan, WorkbenchDownloadTest, WorkbenchSource } from "@/lib/generated/ipc-types";

function SourceDetail({
  source,
  onPreview,
}: {
  source: WorkbenchSource;
  onPreview: (plan: WorkbenchConfigPlan) => void;
}) {
  const [panel, setPanel] = useState<"layers" | "test" | null>(null);
  const [libraryLoaded, setLibraryLoaded] = useState(false);
  const [url, setUrl] = useState(source.testUrl ?? "");
  const [result, setResult] = useState<WorkbenchDownloadTest | null>(null);
  const [value, setValue] = useState("");
  const [presetId, setPresetId] = useState<string | null>(null);
  const [scope, setScope] = useState(["rustup", "go"].includes(source.id) ? "env" : "file");
  const [busy, setBusy] = useState<"test" | "preview" | null>(null);
  const [error, setError] = useState("");
  const [testError, setTestError] = useState("");
  async function test() {
    setBusy("test");
    setTestError("");
    try {
      setResult(await api.testDevelopmentDownload(url.trim()));
    } catch (error) {
      setTestError(String(error));
    } finally {
      setBusy(null);
    }
  }
  async function preview() {
    setBusy("preview");
    setError("");
    try {
      onPreview(await api.previewDevelopmentSource(source.id, scope, value.trim()));
    } catch (error) {
      setError(String(error));
    } finally {
      setBusy(null);
    }
  }
  return (
    <div className="@container/source space-y-3">
      <div className="space-y-2 rounded-md border p-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold">{source.label}</h2>
          {source.status === "verified" || source.status === "observed" ? (
            <span className="text-muted-foreground text-xs">{SOURCE_STATUS[source.status] ?? source.status}</span>
          ) : (
            <Badge className="shrink-0 whitespace-nowrap" variant={source.status === "unknown" ? "warning" : "outline"}>
              {SOURCE_STATUS[source.status] ?? source.status}
            </Badge>
          )}
          <Button className="ml-auto" size="sm" variant="ghost" onClick={() => setPanel("layers")}>
            来源与覆盖
          </Button>
        </div>
        <p className="font-mono text-sm break-all">{source.value || "尚未确认地址"}</p>
        {source.status === "inferred" && (
          <p className="text-warning text-xs">配置推断值；项目、命令参数及包级配置可能覆盖此地址。</p>
        )}
        {source.status === "unknown" && (
          <p className="text-warning text-xs">部分检测失败，上方地址仅供参考。请展开来源查看失败证据。</p>
        )}
        <Dialog
          open={panel === "layers"}
          onOpenChange={(open) => {
            if (!open) setPanel(null);
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>配置来源与覆盖线索</DialogTitle>
              <DialogDescription>{source.origin}</DialogDescription>
            </DialogHeader>
            <DialogBody>
              <div className="mt-3 space-y-3">
                {source.layers.length ? (
                  source.layers.map((layer, index) => (
                    <div key={`${layer.label}-${index}`} className="border-l-2 pl-3">
                      <p className="text-muted-foreground text-xs break-all">{layer.label}</p>
                      <pre className="mt-1 max-h-40 overflow-auto font-mono text-xs break-all whitespace-pre-wrap">
                        {layer.value}
                      </pre>
                    </div>
                  ))
                ) : (
                  <p className="text-muted-foreground text-sm">未读取到显式配置，使用工具默认地址作为参考。</p>
                )}
              </div>
            </DialogBody>
          </DialogContent>
        </Dialog>
      </div>
      <section className="space-y-2 rounded-md border p-3" aria-label="修改软件源">
        <div className="responsive-panels items-start gap-3">
          <section aria-label="内置预设" className="min-w-0 space-y-2">
            <h3 className="text-sm font-semibold">内置预设</h3>
            <SourcePresetPicker
              source={source.id}
              currentValue={source.value}
              selectedId={presetId}
              disabled={!!busy}
              onError={setError}
              onSelect={(preset) => {
                setPresetId(preset?.id ?? "custom");
                setError("");
                setTestError("");
                if (preset) {
                  setValue(preset.value);
                  setUrl(preset.testUrl);
                  if (source.id === "cargo") setScope("file");
                }
              }}
            />
          </section>
          <section aria-label="我的镜像" className="bg-muted/10 min-w-0 space-y-2 rounded-md border p-3">
            <h3 className="text-sm font-semibold">我的镜像</h3>
            {libraryLoaded ? (
              <CustomSourceLibrary
                source={source.id}
                selectedId={presetId}
                value={value}
                testUrl={value ? url : ""}
                disabled={!!busy}
                onSelect={(item) => {
                  setPresetId(`user:${item.id}`);
                  setValue(item.value);
                  setUrl(item.testUrl ?? "");
                  setError("");
                  setTestError("");
                }}
              />
            ) : (
              <Button size="sm" variant="outline" disabled={!!busy} onClick={() => setLibraryLoaded(true)}>
                载入我的镜像
              </Button>
            )}
          </section>
        </div>
        {SOURCE_PRESET_CONDITIONS[source.id] && (
          <p className="text-muted-foreground text-xs">{SOURCE_PRESET_CONDITIONS[source.id]}</p>
        )}
        <div className="grid items-start gap-3 @min-[36rem]/source:grid-cols-[minmax(0,1fr)_200px]">
          <div className="space-y-2 @min-[36rem]/source:order-2">
            <Label htmlFor="development-source-scope">修改一层配置</Label>
            <Select value={scope} onValueChange={setScope} disabled={!!busy}>
              <SelectTrigger id="development-source-scope">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {!["rustup", "go"].includes(source.id) && <SelectItem value="file">用户配置文件</SelectItem>}
                {source.id !== "cargo" && <SelectItem value="env">Windows 用户环境变量</SelectItem>}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="development-source-value">新地址</Label>
            <Input
              id="development-source-value"
              value={value}
              onChange={(event) => {
                setValue(event.target.value);
                setPresetId("custom");
                setUrl("");
                setTestError("");
              }}
              disabled={!!busy}
              className="font-mono text-xs"
            />
            <p className="text-muted-foreground text-xs">
              {source.id === "go"
                ? "HTTP(S) 地址，可用逗号连接 direct 或 off。"
                : source.id === "cargo"
                  ? "HTTP(S) 索引地址；Sparse 索引使用 sparse+https:// 前缀。"
                  : "完整 HTTP(S) 地址，不含凭据、查询参数或片段。"}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={!!busy}
            onClick={() => {
              setTestError("");
              setPanel("test");
            }}
          >
            <Globe className="h-4 w-4" />
            连接测试
          </Button>
          <Button disabled={!!busy || !value.trim()} onClick={() => void preview()}>
            {busy === "preview" ? <Spinner size="sm" /> : <ArrowRight className="h-4 w-4" />}预览变更
          </Button>
        </div>
      </section>
      <Dialog
        open={panel === "test"}
        busy={busy === "test"}
        onOpenChange={(open) => {
          if (!open) {
            setPanel(null);
            setTestError("");
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>下载地址测试</DialogTitle>
            <DialogDescription>测试由应用客户端发起，结果不能替代包管理器自身的下载验证。</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <div className="space-y-2">
              <Label htmlFor="development-test-url">待测地址</Label>
              <Input
                id="development-test-url"
                value={url}
                onChange={(event) => {
                  setUrl(event.target.value);
                  setTestError("");
                }}
                disabled={!!busy}
                className="font-mono text-xs"
              />
              <p className="text-muted-foreground text-xs">只发送测试请求，不携带包管理器凭据，不自动跟随重定向。</p>
            </div>
            <Button variant="outline" disabled={!!busy || !url.trim()} onClick={() => void test()}>
              {busy === "test" ? <Spinner size="sm" /> : <Globe className="h-4 w-4" />}测试此地址
            </Button>
            {result && (
              <div className="bg-muted/20 space-y-2 rounded-md border p-3" role="status">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={result.status === "reachable" ? "success" : "warning"}>
                    {DOWNLOAD_STATUS[result.status] ?? result.status}
                  </Badge>
                  <span className="text-muted-foreground text-xs">
                    {result.elapsedMs} ms{result.httpStatus !== null ? ` · HTTP ${result.httpStatus}` : ""}
                  </span>
                </div>
                <p className="text-muted-foreground font-mono text-xs break-all">
                  上次测试：{result.url} · {new Date(result.checkedAtMs).toLocaleString()}
                </p>
                <p className="text-sm">{result.detail}</p>
                {url.trim() !== result.url && (
                  <p className="text-warning text-xs">当前输入已变化，此结果属于上方记录的历史测试地址。</p>
                )}
              </div>
            )}
            {testError && (
              <p role="alert" className="text-destructive text-sm">
                {testError}
              </p>
            )}
          </DialogBody>
        </DialogContent>
      </Dialog>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}

export default function SourceDownloadsPage() {
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const ecosystem = params.get("ecosystem") || "all";
  const [directory, setDirectory] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [plan, setPlan] = useState<WorkbenchConfigPlan | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [backupsOpen, setBackupsOpen] = useState(false);
  const query = useQuery({
    queryKey: developmentKeys.sources(directory),
    queryFn: () => api.scanDevelopmentSources(directory),
    staleTime: 60_000,
    retry: false,
  });
  const backups = useQuery({ queryKey: developmentKeys.backups, queryFn: api.listDevelopmentBackups, retry: false });
  const sources = query.data?.filter((source) => ecosystem === "all" || source.ecosystem === ecosystem) ?? [];
  const selected = sources.find((source) => source.id === selectedId) ?? sources[0];
  async function chooseDirectory() {
    setError("");
    try {
      const path = await open({ directory: true, multiple: false });
      if (typeof path === "string") setDirectory(path);
    } catch (error) {
      setError(String(error));
    }
  }
  async function apply() {
    if (!plan) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      setMessage(await api.applyDevelopmentSource(plan.token));
      setPlan(null);
      await Promise.all([
        client.invalidateQueries({ queryKey: ["development-workbench", "sources"] }),
        client.invalidateQueries({ queryKey: developmentKeys.backups }),
        client.invalidateQueries({ queryKey: ["mirrors"] }),
      ]);
    } catch (error) {
      setError(String(error));
      setPlan(null);
    } finally {
      setBusy(false);
    }
  }
  async function restore(id: string) {
    setBusy(true);
    setError("");
    try {
      setPlan(await api.previewDevelopmentRestore(id));
      setBackupsOpen(false);
    } catch (error) {
      setError(String(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <PageShell className="lg:p-4">
      <ToolPageHead
        title="软件源与下载"
        help="先检查来源和失败证据，再修改单层配置。HTTP 测试使用应用客户端，不能替代包管理器自身的下载验证。Rust 工具链下载源与 Cargo 包索引分开管理。"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" disabled={query.isFetching} onClick={() => void chooseDirectory()}>
              <FolderOpen className="h-4 w-4" />
              诊断目录
            </Button>
            <Button variant="outline" size="sm" onClick={() => setBackupsOpen(true)}>
              <History className="h-4 w-4" />
              备份与恢复
            </Button>
            <Button size="sm" variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
              {query.isFetching ? <Spinner size="sm" /> : <RefreshCw className="h-4 w-4" />}重新扫描
            </Button>
          </div>
        }
      />
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <Select value={ecosystem} onValueChange={(value) => setParams(value === "all" ? {} : { ecosystem: value })}>
            <SelectTrigger aria-label="筛选生态" className="w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部生态</SelectItem>
              <SelectItem value="javascript">JavaScript</SelectItem>
              <SelectItem value="python">Python</SelectItem>
              <SelectItem value="rust">Rust</SelectItem>
              <SelectItem value="go">Go</SelectItem>
            </SelectContent>
          </Select>
          <span className="text-muted-foreground min-w-0 flex-1 truncate text-xs" title={directory ?? undefined}>
            {directory ?? "在用户目录读取配置；修改只写用户层。"}
          </span>
          {directory && (
            <Button variant="ghost" size="sm" onClick={() => setDirectory(null)}>
              清除目录
            </Button>
          )}
        </div>
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {message && (
          <Alert>
            <AlertDescription>{message}</AlertDescription>
          </Alert>
        )}
        {query.isPending && (
          <div role="status" className="flex items-center gap-3 p-6">
            <Spinner />
            正在读取软件源…
          </div>
        )}
        {query.error && (
          <QueryErrorState title="软件源扫描失败" error={query.error} onRetry={() => void query.refetch()} />
        )}
        {query.data && (
          <div className="grid items-start gap-4 @min-[48rem]/page:grid-cols-[200px_minmax(0,1fr)] @min-[90rem]/page:grid-cols-[260px_minmax(0,1fr)]">
            <StaggerList className="responsive-cards gap-2 @min-[48rem]/page:grid-cols-1">
              {sources.map((source) => (
                <Button
                  variant="ghost"
                  size="bare"
                  key={source.id}
                  type="button"
                  aria-pressed={selected?.id === source.id}
                  onClick={() => setSelectedId(source.id)}
                  className={`interactive-card w-full space-y-1 rounded-md border p-2 text-left ${selected?.id === source.id ? "border-primary bg-primary/5" : "bg-card"}`}
                >
                  <span className="flex items-center justify-between gap-1">
                    <span className="min-w-0 truncate text-sm font-medium" title={source.label}>
                      {source.label}
                    </span>
                    {source.status === "verified" || source.status === "observed" ? (
                      <span className="text-muted-foreground shrink-0 text-xs whitespace-nowrap">
                        {SOURCE_STATUS[source.status]}
                      </span>
                    ) : (
                      <Badge
                        className="shrink-0 whitespace-nowrap"
                        variant={source.status === "unknown" ? "warning" : "outline"}
                      >
                        {SOURCE_STATUS[source.status]}
                      </Badge>
                    )}
                  </span>
                  <span className="text-muted-foreground block truncate font-mono text-xs">
                    {source.value ?? "地址待确认"}
                  </span>
                </Button>
              ))}
            </StaggerList>
            <div className="min-w-0">
              {selected ? (
                <SourceDetail key={`${selected.id}-${directory ?? ""}`} source={selected} onPreview={setPlan} />
              ) : (
                <p className="text-muted-foreground rounded-md border p-6 text-sm">此筛选范围没有可配置的软件源。</p>
              )}
            </div>
          </div>
        )}
        <Dialog open={backupsOpen} onOpenChange={setBackupsOpen}>
          <DialogContent size="wide">
            <DialogHeader>
              <DialogTitle>配置备份与恢复</DialogTitle>
              <DialogDescription>恢复前生成变更预览，确认后执行。</DialogDescription>
            </DialogHeader>
            <DialogBody>
              <div className="mt-4 space-y-3">
                <p className="text-muted-foreground text-xs">
                  显示最近 50 条工作台备份。恢复前检查配置是否有后续改动；备份不会自动删除。
                </p>
                {backups.error && (
                  <QueryErrorState title="备份读取失败" error={backups.error} onRetry={() => void backups.refetch()} />
                )}
                {backups.data?.length === 0 && <p className="text-muted-foreground text-sm">尚无工作台配置备份。</p>}
                {backups.data?.map((backup) => (
                  <div
                    key={backup.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-sm">
                        {backup.source} · {new Date(backup.createdAtMs).toLocaleString()}
                      </p>
                      <p className="text-muted-foreground mt-1 font-mono text-xs break-all">{backup.target}</p>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy || backup.restored}
                      onClick={() => void restore(backup.id)}
                    >
                      {backup.restored ? "已恢复" : "预览恢复"}
                    </Button>
                  </div>
                ))}
              </div>
            </DialogBody>
          </DialogContent>
        </Dialog>
      </div>
      <Dialog
        open={!!plan}
        busy={busy}
        onOpenChange={(open) => {
          if (!open) setPlan(null);
        }}
      >
        <DialogContent size="wide">
          <DialogHeader>
            <DialogTitle>配置变更预览</DialogTitle>
            <DialogDescription>只执行本次预览中的变更。原值在确认前变化时，操作会拒绝执行。</DialogDescription>
          </DialogHeader>
          <DialogBody>
            {plan && (
              <>
                <p className="font-mono text-xs break-all">{plan.target}</p>
                <div className="responsive-fields gap-3">
                  <div className="rounded-md border p-3">
                    <p className="text-muted-foreground mb-2 text-xs">修改前</p>
                    <pre className="font-mono text-xs break-all whitespace-pre-wrap">{plan.before}</pre>
                  </div>
                  <div className="rounded-md border p-3">
                    <p className="text-muted-foreground mb-2 text-xs">修改后</p>
                    <pre className="font-mono text-xs break-all whitespace-pre-wrap">{plan.after}</pre>
                  </div>
                </div>
                <ul className="list-disc space-y-2 pl-5 text-sm">
                  {plan.impact.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </>
            )}
          </DialogBody>
          {plan && (
            <DialogFooter>
              <Button variant="outline" disabled={busy} onClick={() => setPlan(null)}>
                取消
              </Button>
              <Button disabled={busy} onClick={() => void apply()}>
                {busy && <Spinner size="sm" />}确认应用
              </Button>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
    </PageShell>
  );
}
