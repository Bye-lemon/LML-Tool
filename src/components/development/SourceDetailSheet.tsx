import { useState } from "react";
import { ArrowRight, Globe } from "@/components/ui/fluent-icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Checkbox } from "@/components/ui/checkbox";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { CustomSourceLibrary } from "@/components/development/CustomSourceLibrary";
import { SourcePresetPicker } from "@/components/development/SourcePresetPicker";
import { EvidenceMark } from "@/components/development/WorkbenchStatus";
import { SOURCE_PRESET_CONDITIONS } from "@/lib/development-source-presets";
import { DOWNLOAD_STATUS } from "@/lib/development-workbench";
import * as api from "@/lib/development-workbench-api";
import type { WorkbenchDownloadTest, WorkbenchSource, WorkbenchSourceLayersPlan } from "@/lib/generated/ipc-types";

const LAYER_LABEL: Record<string, string> = {
  file: "用户配置文件",
  env: "用户环境变量",
  restore: "备份恢复",
};

function layerChoices(source: string) {
  if (source === "nvm") return [{ value: "file", label: "nvm settings.txt" }];
  return [
    ...(["rustup", "go", "corepack"].includes(source) ? [] : [{ value: "file", label: "用户配置文件" }]),
    ...(source === "cargo" ? [] : [{ value: "env", label: "用户环境变量" }]),
  ];
}

function addressHint(source: string) {
  if (source === "go") return "HTTP(S) 地址，可用逗号连接 direct 或 off。";
  if (source === "cargo") return "HTTP(S) 索引地址；Sparse 索引使用 sparse+https:// 前缀。";
  if (source === "nvm") return "镜像目录地址，nvm 从这里读 index.json 和各版本的 node.exe；不要填到具体文件。";
  if (source === "corepack") return "Registry 地址，例如 https://registry.npmjs.org；corepack 从这里下载包管理器本体。";
  return "完整 HTTP(S) 地址，不含凭据、查询参数或片段。";
}

export function SourceDetailSheet({
  source,
  onApplied,
  onClose,
}: {
  source: WorkbenchSource;
  onApplied: () => void;
  onClose: () => void;
}) {
  const [url, setUrl] = useState(source.testUrl ?? "");
  const [result, setResult] = useState<WorkbenchDownloadTest | null>(null);
  const [value, setValue] = useState("");
  const [presetId, setPresetId] = useState<string | null>(null);
  const [layers, setLayers] = useState<string[]>(() =>
    ["rustup", "go", "corepack"].includes(source.id) ? ["env"] : ["file"],
  );
  const [libraryLoaded, setLibraryLoaded] = useState(false);
  const [busy, setBusy] = useState<"test" | "preview" | "apply" | null>(null);
  const [error, setError] = useState("");
  const [testError, setTestError] = useState("");
  const [plan, setPlan] = useState<WorkbenchSourceLayersPlan | null>(null);
  const [message, setMessage] = useState("");
  const chosen = layerChoices(source.id)
    .map((item) => item.value)
    .filter((item) => layers.includes(item));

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
    setMessage("");
    try {
      setPlan(await api.previewDevelopmentSourceLayers(source.id, chosen, value.trim()));
    } catch (error) {
      setError(String(error));
    } finally {
      setBusy(null);
    }
  }
  async function apply() {
    if (!plan) return;
    setBusy("apply");
    setError("");
    try {
      setMessage(await api.applyDevelopmentSourceLayers(plan.token));
      setPlan(null);
      onApplied();
    } catch (error) {
      setError(String(error));
      setPlan(null);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-6 sm:max-w-[38rem]">
        <SheetHeader>
          <SheetTitle>{source.label}</SheetTitle>
          <SheetDescription className="flex flex-wrap items-center gap-2 text-xs">
            <EvidenceMark status={source.status} />
            <span className="text-muted-foreground">{source.origin}</span>
          </SheetDescription>
        </SheetHeader>
        <div className="mt-4 min-h-0 flex-1 space-y-5 overflow-y-auto pr-1">
          <section className="space-y-1.5" aria-labelledby="development-source-current">
            <h2 id="development-source-current" className="text-sm font-semibold">
              当前地址
            </h2>
            <p className="font-mono text-sm break-all">{source.value || "尚未确认地址"}</p>
            {source.status === "inferred" && (
              <p className="text-muted-foreground text-xs">配置推断值；项目、命令参数及包级配置可能覆盖此地址。</p>
            )}
            {source.status === "unknown" && (
              <p className="text-warning text-xs">部分检测失败，上方地址仅供参考；展开来源查看失败证据。</p>
            )}
            <details className="rounded-md border p-3">
              <summary className="cursor-pointer text-sm">来源与覆盖 · {source.layers.length}</summary>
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
            </details>
          </section>

          <section className="space-y-3" aria-labelledby="development-source-edit">
            <h2 id="development-source-edit" className="text-sm font-semibold">
              修改软件源
            </h2>
            <div role="group" aria-label="内置预设">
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
                  setPlan(null);
                  if (preset) {
                    setValue(preset.value);
                    setUrl(preset.testUrl);
                  }
                }}
              />
            </div>
            {SOURCE_PRESET_CONDITIONS[source.id] && (
              <p className="text-muted-foreground text-xs">{SOURCE_PRESET_CONDITIONS[source.id]}</p>
            )}
            <section className="space-y-2" aria-label="我的镜像">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-medium">我的镜像</h3>
                {!libraryLoaded && (
                  <Button size="sm" variant="outline" disabled={!!busy} onClick={() => setLibraryLoaded(true)}>
                    载入我的镜像
                  </Button>
                )}
              </div>
              {libraryLoaded && (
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
                    setPlan(null);
                  }}
                />
              )}
            </section>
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
                  setPlan(null);
                }}
                disabled={!!busy}
                className="font-mono text-xs"
              />
              <p className="text-muted-foreground text-xs">{addressHint(source.id)}</p>
            </div>
            <fieldset className="space-y-2">
              <legend className="text-xs font-medium">修改配置层</legend>
              <div className="flex flex-wrap items-center gap-4">
                {layerChoices(source.id).map((item) => (
                  <label
                    key={item.value}
                    htmlFor={`development-source-layer-${item.value}`}
                    className="flex items-center gap-2 text-sm"
                  >
                    <Checkbox
                      id={`development-source-layer-${item.value}`}
                      checked={layers.includes(item.value)}
                      disabled={!!busy}
                      onCheckedChange={(checked) =>
                        setLayers((current) =>
                          checked === true ? [...current, item.value] : current.filter((value) => value !== item.value),
                        )
                      }
                    />
                    {item.label}
                  </label>
                ))}
              </div>
            </fieldset>
            <details className="rounded-md border p-3">
              <summary className="cursor-pointer text-sm">连接测试</summary>
              <div className="mt-3 space-y-2">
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
                <p className="text-muted-foreground text-xs">
                  由应用客户端发起，不携带包管理器凭据，不自动跟随重定向；结果不能替代包管理器自身的下载验证。
                </p>
                <Button variant="outline" size="sm" disabled={!!busy || !url.trim()} onClick={() => void test()}>
                  {busy === "test" ? <Spinner size="sm" /> : <Globe className="h-4 w-4" />}测试此地址
                </Button>
                {result && (
                  <div className="bg-muted/20 space-y-1.5 rounded-md border p-3" role="status">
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
                      <p className="text-warning text-xs">当前输入已变化，此结果属于历史测试地址。</p>
                    )}
                  </div>
                )}
                {testError && (
                  <p role="alert" className="text-destructive text-sm">
                    {testError}
                  </p>
                )}
              </div>
            </details>
            <Button disabled={!!busy || !value.trim() || !chosen.length} onClick={() => void preview()}>
              {busy === "preview" ? <Spinner size="sm" /> : <ArrowRight className="h-4 w-4" />}预览变更
            </Button>
          </section>

          {plan && (
            <section className="space-y-3 rounded-md border p-3" aria-labelledby="development-source-plan">
              <h2 id="development-source-plan" className="text-sm font-semibold">
                变更预览
              </h2>
              <p className="font-mono text-xs break-all">{plan.value}</p>
              {plan.layers.map((layer) => (
                <div key={layer.scope} className="space-y-1.5">
                  <p className="text-xs font-medium">{LAYER_LABEL[layer.scope] ?? layer.scope}</p>
                  <p className="text-muted-foreground font-mono text-xs break-all">{layer.target}</p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div>
                      <p className="text-muted-foreground mb-1 text-xs">修改前</p>
                      <pre className="bg-muted/30 rounded p-2 font-mono text-xs break-all whitespace-pre-wrap">
                        {layer.before}
                      </pre>
                    </div>
                    <div>
                      <p className="text-muted-foreground mb-1 text-xs">修改后</p>
                      <pre className="bg-muted/30 rounded p-2 font-mono text-xs break-all whitespace-pre-wrap">
                        {layer.after}
                      </pre>
                    </div>
                  </div>
                </div>
              ))}
              <ul className="list-disc space-y-1 pl-5 text-sm">
                {plan.impact.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              <div className="flex gap-2">
                <Button variant="outline" disabled={!!busy} onClick={() => setPlan(null)}>
                  取消
                </Button>
                <Button disabled={!!busy} onClick={() => void apply()}>
                  {busy === "apply" && <Spinner size="sm" />}确认应用
                </Button>
              </div>
            </section>
          )}
          {message && (
            <Alert>
              <AlertDescription>{message}</AlertDescription>
            </Alert>
          )}
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
