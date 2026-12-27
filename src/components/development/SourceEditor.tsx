import { useState } from "react";
import { ArrowRight, Globe } from "@/components/ui/fluent-icons";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { HelpTooltip } from "@/components/ui/tooltip";
import { CustomSourceLibrary } from "@/components/development/CustomSourceLibrary";
import { SourcePresetPicker } from "@/components/development/SourcePresetPicker";
import { WorkbenchListRow } from "@/components/development/WorkbenchListRow";
import { EvidenceMark } from "@/components/development/WorkbenchStatus";
import { writeTargetOf } from "@/components/development/workbench-model";
import { SOURCE_PRESET_CONDITIONS } from "@/lib/development-source-presets";
import { DOWNLOAD_STATUS } from "@/lib/development-workbench";
import * as api from "@/lib/development-workbench-api";
import type {
  WorkbenchDownloadTest_Serialize as WorkbenchDownloadTest,
  WorkbenchSource_Serialize as WorkbenchSource,
  WorkbenchSourceLayersPlan,
} from "@/lib/generated/specta-bindings";

type SourceTab = "config" | "library" | "evidence";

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
  if (source === "nvm") return "镜像目录地址，不要填到具体文件。";
  if (source === "corepack") return "Registry 地址，例如 https://registry.npmjs.org。";
  return "完整 HTTP(S) 地址，不含凭据、查询参数或片段。";
}

/** 软件源编辑区：配置 / 我的镜像 / 证据 三页签，与工具详情节奏一致。 */
export function SourceEditor({ source, onApplied }: { source: WorkbenchSource; onApplied: () => void }) {
  const [tab, setTab] = useState<SourceTab>("config");
  const [libraryVisited, setLibraryVisited] = useState(false);
  const [url, setUrl] = useState(source.testUrl ?? "");
  const [result, setResult] = useState<WorkbenchDownloadTest | null>(null);
  const [value, setValue] = useState("");
  const [presetId, setPresetId] = useState<string | null>(null);
  const [layers, setLayers] = useState<string[]>(() =>
    ["rustup", "go", "corepack"].includes(source.id) ? ["env"] : ["file"],
  );
  const [busy, setBusy] = useState<"test" | "preview" | "apply" | null>(null);
  const [error, setError] = useState("");
  const [testError, setTestError] = useState("");
  const [plan, setPlan] = useState<WorkbenchSourceLayersPlan | null>(null);
  const [message, setMessage] = useState("");
  const chosen = layerChoices(source.id)
    .map((item) => item.value)
    .filter((item) => layers.includes(item));

  const condition = SOURCE_PRESET_CONDITIONS[source.id];

  async function test() {
    setBusy("test");
    setTestError("");
    try {
      setResult(await api.testDevelopmentDownload(url.trim()));
    } catch (cause) {
      setTestError(String(cause));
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
    } catch (cause) {
      setError(String(cause));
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
    } catch (cause) {
      setError(String(cause));
      setPlan(null);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card as="section" className="@container/source min-w-0 space-y-4 p-4" aria-label={`${source.label} 软件源`}>
      <header className="border-border space-y-1 border-b pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-[15px] leading-6 font-semibold">{source.label}</h2>
          <EvidenceMark status={source.status} />
          {condition ? <HelpTooltip label={`${source.label}说明`}>{condition}</HelpTooltip> : null}
        </div>
        <p className="text-foreground font-mono text-xs break-all">{source.value ?? "地址待确认"}</p>
        {source.status === "unknown" && (
          <p className="text-warning text-xs">部分检测失败，地址仅供参考；请到「证据」查看详情。</p>
        )}
      </header>

      <Tabs
        value={tab}
        onValueChange={(next) => {
          const value = next as SourceTab;
          setTab(value);
          if (value === "library") setLibraryVisited(true);
        }}
        className="space-y-4"
      >
        <TabsList aria-label="软件源详情" className="w-full justify-start">
          <TabsTrigger value="config">配置</TabsTrigger>
          <TabsTrigger value="library">我的镜像</TabsTrigger>
          <TabsTrigger value="evidence">证据</TabsTrigger>
        </TabsList>

        <TabsContent value="config" className="mt-0 space-y-4">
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

          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5">
              <Label htmlFor="development-source-value">新地址</Label>
              <HelpTooltip label="地址格式说明">{addressHint(source.id)}</HelpTooltip>
            </div>
            <Input
              id="development-source-value"
              value={value}
              placeholder="选择预设或输入地址"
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
          </div>

          <fieldset className="space-y-1.5">
            <legend className="text-muted-foreground text-xs">修改配置层</legend>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              {layerChoices(source.id).map((item) => (
                <label
                  key={item.value}
                  htmlFor={`development-source-layer-${source.id}-${item.value}`}
                  className="flex items-center gap-2 text-sm"
                >
                  <Checkbox
                    id={`development-source-layer-${source.id}-${item.value}`}
                    checked={layers.includes(item.value)}
                    disabled={!!busy}
                    onCheckedChange={(checked) =>
                      setLayers((current) =>
                        checked === true ? [...current, item.value] : current.filter((entry) => entry !== item.value),
                      )
                    }
                  />
                  {item.label}
                </label>
              ))}
            </div>
          </fieldset>

          {plan && (
            <section
              className="border-primary/40 bg-selected/30 space-y-3 rounded-md border p-3"
              aria-labelledby="development-source-plan"
            >
              <h3 id="development-source-plan" className="text-sm font-semibold">
                变更预览
              </h3>
              <p className="font-mono text-xs break-all">{plan.value}</p>
              {plan.layers.map((layer) => (
                <div key={`${layer.scope}-${layer.target}`} className="space-y-1.5">
                  <p className="text-xs font-medium">{LAYER_LABEL[layer.scope] ?? layer.scope}</p>
                  <p className="text-muted-foreground font-mono text-xs break-all">{layer.target}</p>
                  <div className="grid gap-2 @min-[34rem]/source:grid-cols-2">
                    <div>
                      <p className="text-muted-foreground mb-1 text-xs">修改前</p>
                      <pre className="bg-card rounded border p-2 font-mono text-xs break-all whitespace-pre-wrap">
                        {layer.before}
                      </pre>
                    </div>
                    <div>
                      <p className="text-muted-foreground mb-1 text-xs">修改后</p>
                      <pre className="bg-card rounded border p-2 font-mono text-xs break-all whitespace-pre-wrap">
                        {layer.after}
                      </pre>
                    </div>
                  </div>
                </div>
              ))}
              <ul className="list-disc space-y-1 pl-5 text-xs">
                {plan.impact.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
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

          <footer className="border-border flex flex-wrap items-center justify-end gap-2 border-t pt-3">
            {plan ? (
              <>
                <Button variant="outline" disabled={!!busy} onClick={() => setPlan(null)}>
                  取消
                </Button>
                <Button disabled={!!busy} onClick={() => void apply()}>
                  {busy === "apply" && <Spinner size="sm" />}确认应用
                </Button>
              </>
            ) : (
              <Button disabled={!!busy || !value.trim() || !chosen.length} onClick={() => void preview()}>
                {busy === "preview" ? <Spinner size="sm" /> : <ArrowRight className="h-4 w-4" />}预览变更
              </Button>
            )}
          </footer>
        </TabsContent>

        <TabsContent value="library" className="mt-0">
          {libraryVisited ? (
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
                setTab("config");
              }}
            />
          ) : null}
        </TabsContent>

        <TabsContent value="evidence" className="mt-0 space-y-5">
          <section className="space-y-2" aria-labelledby="development-source-layers">
            <h3 id="development-source-layers" className="text-muted-foreground text-xs font-semibold">
              来源与覆盖 · {source.layers.length}
            </h3>
            <div className="border-border space-y-2 rounded-md border bg-[var(--surface-inset)] p-3">
              <div className="text-muted-foreground flex flex-wrap items-baseline gap-2 text-xs">
                <span className="shrink-0">写入位置</span>
                <span className="text-foreground font-mono break-all">{writeTargetOf(source)}</span>
              </div>
              {source.layers.length ? (
                <div className="border-border border-t pt-2">
                  {source.layers.map((layer, index) => (
                    <WorkbenchListRow
                      key={`${layer.label}-${index}`}
                      title={<span className="text-muted-foreground text-xs">{layer.label}</span>}
                      description={layer.value}
                      descriptionClassName="max-h-40 overflow-auto break-all whitespace-pre-wrap font-normal"
                    />
                  ))}
                </div>
              ) : (
                <p className="text-muted-foreground text-xs">未读取到显式配置，使用默认地址。</p>
              )}
            </div>
          </section>

          <section className="space-y-2" aria-labelledby="development-source-test">
            <div className="flex items-center gap-1.5">
              <h3 id="development-source-test" className="text-muted-foreground text-xs font-semibold">
                连接测试
              </h3>
              <HelpTooltip label="连接测试说明">
                由应用客户端发起，不携带包管理器凭据，不自动跟随重定向；结果不能替代包管理器自身的下载验证。
              </HelpTooltip>
            </div>
            <div className="border-border space-y-2.5 rounded-md border bg-[var(--surface-inset)] p-3">
              <div className="space-y-1.5">
                <Label htmlFor="development-test-url">待测地址</Label>
                <div className="flex flex-wrap gap-2">
                  <Input
                    id="development-test-url"
                    value={url}
                    onChange={(event) => {
                      setUrl(event.target.value);
                      setTestError("");
                    }}
                    disabled={!!busy}
                    className="min-w-0 flex-1 font-mono text-xs"
                  />
                  <Button variant="outline" size="sm" disabled={!!busy || !url.trim()} onClick={() => void test()}>
                    {busy === "test" ? <Spinner size="sm" /> : <Globe className="h-4 w-4" />}测试此地址
                  </Button>
                </div>
              </div>
              {result && (
                <div className="bg-card space-y-1.5 rounded-md border p-3" role="status">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={result.status === "reachable" ? "success" : "warning"}>
                      {DOWNLOAD_STATUS[result.status] ?? result.status}
                    </Badge>
                    <span className="text-muted-foreground text-xs">
                      {result.elapsedMs} ms{result.httpStatus !== null ? ` · HTTP ${result.httpStatus}` : ""}
                    </span>
                  </div>
                  <p className="text-muted-foreground font-mono text-xs break-all">
                    {result.url} · {new Date(result.checkedAtMs).toLocaleString()}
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
          </section>
        </TabsContent>
      </Tabs>
    </Card>
  );
}
