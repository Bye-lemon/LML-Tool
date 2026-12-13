import type { ReactNode } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ModeMirrorFields } from "@/components/home/ModeMirrorFields";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/lib/query-client";
import { DialogBody, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogBody,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "@/components/ui/alert-dialog";
import { sceneApi, type EnvironmentScene, type ScenePreview, type SceneResult } from "@/lib/environment-scenes";
import {
  loadEnvConfig,
  loadNetworkConfig,
  loadProxyConfig,
  listNetworkInterfaces,
  type NetworkConfigDto,
  type ProxyConfigDto,
} from "@/lib/tauri-commands";
import { formatError } from "@/lib/feedback";
import { setupScriptAddressError } from "@/lib/proxy-preview";
import { useModals } from "@/components/layout/ConfirmProvider";
import { EmptyState } from "@/components/layout/EmptyState";
import { DrawerArt } from "@/components/layout/state-art";
import { STATE_COPY } from "@/lib/state-copy";

type EnvConfig = { managers: { manager: string; label: string; profiles: { profile_id: string; name: string }[] }[] };
const blank = (): EnvironmentScene => ({
  id: crypto.randomUUID(),
  name: "",
  environment: [],
  proxy: null,
  network: null,
});
function Choice({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <div className="space-y-1">
      <Label>{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
function ModeGroup({ mode, value, children }: { mode: boolean; value: string; children: ReactNode }) {
  return mode ? (
    <TabsContent value={value} className="space-y-3">
      {children}
    </TabsContent>
  ) : (
    <div className="space-y-3">{children}</div>
  );
}
export default function EnvironmentScenesPanel({
  mode,
  onSaved,
  onBusyChange,
  onDirtyChange,
}: {
  mode?: { id: string; name: string };
  onSaved?: () => void;
  onBusyChange?: (busy: boolean) => void;
  /** Reports whether the editor holds changes that have not been saved yet. */
  onDirtyChange?: (dirty: boolean) => void;
} = {}) {
  const modeId = mode?.id;
  const modeName = mode?.name;
  const queryClient = useQueryClient();
  const { showConfirm } = useModals();
  const [scenes, setScenes] = useState<EnvironmentScene[]>([]);
  const [env, setEnv] = useState<EnvConfig>({ managers: [] });
  const [proxy, setProxy] = useState<ProxyConfigDto | null>(null);
  const [network, setNetwork] = useState<NetworkConfigDto | null>(null);
  const [interfaces, setInterfaces] = useState<string[]>([]);
  const [draft, setDraft] = useState(() => ({ ...blank(), ...(mode ?? {}) }));
  const [baseline, setBaseline] = useState<EnvironmentScene | null>(() => (mode ? null : structuredClone(draft)));
  const [preview, setPreview] = useState<ScenePreview | null>(null);
  const [removeId, setRemoveId] = useState<string | null>(null);
  const [result, setResult] = useState<SceneResult | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [reload, setReload] = useState(0);
  const lock = useRef(false);
  const confirming = useRef(false);
  const version = useRef(0);
  const mounted = useRef(true);
  const [request, setRequest] = useState({ reload, modeId, modeName });
  if (request.reload !== reload || request.modeId !== modeId || request.modeName !== modeName) {
    setRequest({ reload, modeId, modeName });
    setReady(false);
  }
  useEffect(() => {
    mounted.current = true;
    let disposed = false;
    Promise.all([
      sceneApi.list(),
      loadEnvConfig<EnvConfig>(),
      loadProxyConfig(),
      loadNetworkConfig(),
      listNetworkInterfaces(),
    ])
      .then(([saved, e, p, n, i]) => {
        if (disposed) return;
        setScenes(saved.scenes);
        if (modeId && modeName) {
          const next = saved.scenes.find((scene) => scene.id === modeId) ?? { ...blank(), id: modeId, name: modeName };
          setDraft(next);
          setBaseline(structuredClone(next));
        }
        setEnv(e);
        setProxy(p);
        setNetwork(n);
        setInterfaces(i);
        setError("");
        setReady(true);
      })
      .catch((e) => {
        if (!disposed) setError(formatError(e));
      });
    return () => {
      disposed = true;
      mounted.current = false;
    };
  }, [reload, modeId, modeName]);
  const dirty = useMemo(
    () => baseline !== null && JSON.stringify(draft) !== JSON.stringify(baseline),
    [baseline, draft],
  );
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
  const edit = (next: EnvironmentScene) => {
    version.current++;
    setDraft(next);
    setPreview(null);
    setResult(null);
    setNotice("");
  };
  const switchTo = async (next: EnvironmentScene) => {
    if (confirming.current) return;
    if (dirty) {
      confirming.current = true;
      try {
        const proceed = await showConfirm(
          "切换环境场景",
          "当前编辑尚未保存，切换后将丢失名称、环境变量、镜像源、代理和网卡配置的修改。",
          { confirmText: "放弃修改并切换" },
        );
        if (!proceed) return;
      } finally {
        confirming.current = false;
      }
    }
    edit(structuredClone(next));
    setBaseline(structuredClone(next));
  };
  const run = async (operation: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    onBusyChange?.(true);
    setError("");
    try {
      await operation();
    } catch (e) {
      if (mounted.current) setError(formatError(e));
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
      onBusyChange?.(false);
    }
  };
  const save = () =>
    run(async () => {
      await sceneApi.save(draft);
      const saved = await sceneApi.list();
      if (!mounted.current) return;
      setScenes(saved.scenes);
      setNotice("场景已保存");
      setBaseline(structuredClone(draft));
      void queryClient.invalidateQueries({ queryKey: ["environment-scenes"] });
      onSaved?.();
    });
  const requestPreview = () =>
    run(async () => {
      const current = version.current;
      setResult(null);
      const value = await sceneApi.preview(draft);
      if (mounted.current && version.current === current) setPreview(value);
    });
  const apply = () => {
    const token = preview?.token;
    if (!token) return;
    setPreview(null);
    void run(async () => {
      try {
        setResult(await sceneApi.apply(token));
      } finally {
        await Promise.all(
          [queryKeys.env.states, queryKeys.net.proxyState, queryKeys.net.networkBundle].map((queryKey) =>
            queryClient.invalidateQueries({ queryKey }),
          ),
        );
      }
    });
  };
  const confirmRemove = () => {
    const id = removeId;
    setRemoveId(null);
    if (!id) return;
    void run(async () => {
      await sceneApi.remove(id);
      setScenes((await sceneApi.list()).scenes);
      if (draft.id === id) {
        const next = blank();
        edit(next);
        setBaseline(structuredClone(next));
      }
    });
  };
  const keep = { value: "__keep", label: "不修改" };
  const scriptError = draft.setup_script?.enabled ? setupScriptAddressError(draft.setup_script.url) : null;
  const Body = mode ? DialogBody : "div";
  return (
    <>
      <Body className="@container/scenes space-y-4">
        <p className="text-muted-foreground text-sm">
          更改 IP 或 DNS 可能中断连接。网卡配置最后执行，失败时尝试恢复此前步骤。
        </p>
        {error && (
          <div role="alert" className="text-destructive flex items-center gap-2 text-sm">
            <span>{error}</span>
            {!ready && (
              <Button variant="outline" onClick={() => setReload((n) => n + 1)}>
                重新加载
              </Button>
            )}
          </div>
        )}
        {notice && (
          <p role="status" className="text-sm">
            {notice}
          </p>
        )}
        <div className={mode ? "" : "grid gap-4 @min-[48rem]/scenes:grid-cols-[240px_minmax(0,1fr)]"}>
          {!mode && (
            <div className="space-y-2">
              <Button variant="outline" disabled={busy} onClick={() => void switchTo(blank())}>
                新建场景
              </Button>
              {!scenes.length && (
                <EmptyState
                  className="py-6"
                  illustration={<DrawerArt className="w-[132px]" />}
                  title={STATE_COPY.empty.title}
                  description="点「新建场景」保存一套变量与环境设置。"
                  quote={STATE_COPY.empty.quote}
                  quoteBy={STATE_COPY.empty.quoteBy}
                />
              )}
              {scenes.map((scene) => (
                <Card key={scene.id}>
                  <CardContent className="flex items-center justify-between gap-2 p-3">
                    <Button
                      variant="ghost"
                      className="min-w-0 flex-1 justify-start truncate"
                      disabled={busy}
                      onClick={() => void switchTo(scene)}
                    >
                      {scene.name}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`删除场景 ${scene.name}`}
                      disabled={busy}
                      onClick={() => setRemoveId(scene.id)}
                    >
                      删除
                    </Button>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
          <fieldset disabled={busy || !ready} className="space-y-4 disabled:opacity-60">
            {!mode && (
              <div className="space-y-1">
                <Label htmlFor="scene-name">场景名称</Label>
                <Input
                  id="scene-name"
                  value={draft.name}
                  maxLength={80}
                  onChange={(e) => edit({ ...draft, name: e.target.value })}
                />
              </div>
            )}
            <Tabs defaultValue="environment">
              {mode && (
                <TabsList>
                  <TabsTrigger value="environment">环境变量</TabsTrigger>
                  <TabsTrigger value="mirrors">镜像源</TabsTrigger>
                  <TabsTrigger value="proxy">代理</TabsTrigger>
                  <TabsTrigger value="network">IP / DNS</TabsTrigger>
                </TabsList>
              )}
              <ModeGroup mode={!!mode} value="environment">
                <div className="responsive-fields gap-3">
                  {env.managers.map((manager) => (
                    <Choice
                      key={manager.manager}
                      label={`环境 · ${manager.label || manager.manager}`}
                      value={draft.environment.find((e) => e.manager === manager.manager)?.profile_id ?? "__keep"}
                      options={[keep, ...manager.profiles.map((p) => ({ value: p.profile_id, label: p.name }))]}
                      onChange={(value) =>
                        edit({
                          ...draft,
                          environment: [
                            ...draft.environment.filter((e) => e.manager !== manager.manager),
                            ...(value === "__keep" ? [] : [{ manager: manager.manager, profile_id: value }]),
                          ],
                        })
                      }
                    />
                  ))}
                </div>
                {!env.managers.length && (
                  <Button variant="link" asChild>
                    <Link to="/env/profiles">配置环境变量 Profile</Link>
                  </Button>
                )}
              </ModeGroup>
              <ModeGroup mode={!!mode} value="mirrors">
                <ModeMirrorFields value={draft.mirrors ?? []} onChange={(mirrors) => edit({ ...draft, mirrors })} />
              </ModeGroup>
              <ModeGroup mode={!!mode} value="proxy">
                <Choice
                  label="手动代理"
                  value={draft.proxy === null ? "__keep" : draft.proxy.enabled ? "enable" : "disable"}
                  options={[keep, { value: "disable", label: "关闭" }, { value: "enable", label: "启用指定配置" }]}
                  onChange={(value) =>
                    edit({
                      ...draft,
                      proxy:
                        value === "__keep"
                          ? null
                          : {
                              enabled: value === "enable",
                              server_profile_id: "",
                              bypass_profile_ids: [],
                              bypass_local: false,
                            },
                    })
                  }
                />
                {draft.proxy?.enabled && (
                  <div className="space-y-3 rounded-lg border p-3">
                    <Choice
                      label="代理服务器"
                      value={draft.proxy.server_profile_id || "__choose"}
                      options={[
                        { value: "__choose", label: "请选择" },
                        ...(proxy?.server_profiles ?? []).map((p) => ({
                          value: p.profile_id,
                          label: `${p.name} · ${p.server}`,
                        })),
                      ]}
                      onChange={(value) =>
                        edit({
                          ...draft,
                          proxy: { ...draft.proxy!, server_profile_id: value === "__choose" ? "" : value },
                        })
                      }
                    />
                    {(proxy?.bypass_profiles ?? []).map((p) => (
                      <label
                        key={p.profile_id}
                        htmlFor={`scene-bypass-${p.profile_id}`}
                        className="flex items-center gap-2 text-sm"
                      >
                        <Checkbox
                          id={`scene-bypass-${p.profile_id}`}
                          checked={draft.proxy!.bypass_profile_ids.includes(p.profile_id)}
                          onCheckedChange={(checked) =>
                            edit({
                              ...draft,
                              proxy: {
                                ...draft.proxy!,
                                bypass_profile_ids: checked
                                  ? [...draft.proxy!.bypass_profile_ids, p.profile_id]
                                  : draft.proxy!.bypass_profile_ids.filter((id) => id !== p.profile_id),
                              },
                            })
                          }
                        />
                        {p.name}
                      </label>
                    ))}
                    <label htmlFor="scene-bypass-local" className="flex items-center gap-2 text-sm">
                      <Checkbox
                        id="scene-bypass-local"
                        checked={draft.proxy.bypass_local}
                        onCheckedChange={(checked) =>
                          edit({ ...draft, proxy: { ...draft.proxy!, bypass_local: checked === true } })
                        }
                      />
                      本地地址不走代理
                    </label>
                  </div>
                )}
                <div className="space-y-3 border-t pt-4">
                  <Choice
                    label="PAC 设置脚本"
                    value={!draft.setup_script ? "__keep" : draft.setup_script.enabled ? "enable" : "disable"}
                    options={[keep, { value: "disable", label: "关闭" }, { value: "enable", label: "启用指定脚本" }]}
                    onChange={(value) =>
                      edit({
                        ...draft,
                        setup_script:
                          value === "__keep"
                            ? null
                            : {
                                enabled: value === "enable",
                                url: draft.setup_script?.url ?? proxy?.setup_script_url ?? "",
                              },
                      })
                    }
                  />
                  {draft.setup_script?.enabled && (
                    <div className="space-y-2">
                      <Label htmlFor="scene-script-url">脚本地址</Label>
                      <Input
                        id="scene-script-url"
                        type="url"
                        value={draft.setup_script.url}
                        placeholder="HTTP 或 HTTPS 地址"
                        aria-invalid={!!scriptError}
                        aria-describedby={scriptError ? "scene-script-error" : undefined}
                        onChange={(event) =>
                          edit({ ...draft, setup_script: { enabled: true, url: event.target.value } })
                        }
                      />
                      {scriptError && (
                        <p id="scene-script-error" className="text-destructive text-sm">
                          {scriptError}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </ModeGroup>
              <ModeGroup mode={!!mode} value="network">
                <Choice
                  label="网卡配置"
                  value={draft.network?.profile_id || "__keep"}
                  options={[keep, ...(network?.profiles ?? []).map((p) => ({ value: p.profile_id, label: p.name }))]}
                  onChange={(value) =>
                    edit({
                      ...draft,
                      network:
                        value === "__keep" ? null : { profile_id: value, interface: draft.network?.interface ?? "" },
                    })
                  }
                />
                {draft.network && (
                  <Choice
                    label="目标网卡"
                    value={draft.network.interface || "__choose"}
                    options={[
                      { value: "__choose", label: "请选择" },
                      ...interfaces.map((i) => ({ value: i, label: i })),
                    ]}
                    onChange={(value) =>
                      edit({ ...draft, network: { ...draft.network!, interface: value === "__choose" ? "" : value } })
                    }
                  />
                )}
              </ModeGroup>
            </Tabs>
            {!mode && (
              <div className="flex gap-2">
                <Button variant="outline" disabled={!!scriptError} onClick={() => void save()}>
                  保存场景
                </Button>
                <Button disabled={!!scriptError} onClick={() => void requestPreview()}>
                  预览变更
                </Button>
              </div>
            )}
          </fieldset>
        </div>
        {result && (
          <div role="status" className="space-y-2 rounded-lg border p-4">
            <p className={result.success ? "font-medium" : "text-destructive font-medium"}>
              {result.success ? "场景已应用" : "场景未完整应用，请核实各步骤结果"}
            </p>
            {result.warning && <p className="text-destructive text-sm">{result.warning}</p>}
            {result.steps.map((step, i) => (
              <p key={i} className="text-sm whitespace-pre-wrap">
                {step.label}：{step.message}
              </p>
            ))}
          </div>
        )}
        <AlertDialog
          open={preview !== null}
          onOpenChange={(open) => {
            if (!open) setPreview(null);
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>确认场景变更 · {preview?.name}</AlertDialogTitle>
              <AlertDialogDescription>
                此预览 {preview?.expires_in_seconds}{" "}
                秒内有效。环境变量和代理先执行，网卡最后执行；网络变更可能中断远程连接，届时会请求管理员权限。
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogBody>
              <div className="space-y-3">
                {preview?.items.map((item, i) => (
                  <div key={i} className="rounded border p-3 text-sm">
                    <p className="font-medium">{item.label}</p>
                    <p className="break-all">当前：{item.before}</p>
                    <p className="break-all">目标：{item.after}</p>
                  </div>
                ))}
              </div>
            </AlertDialogBody>
            <AlertDialogFooter>
              <AlertDialogCancel>取消</AlertDialogCancel>
              <AlertDialogAction onClick={apply}>确认应用</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        <AlertDialog
          open={removeId !== null}
          onOpenChange={(open) => {
            if (!open) setRemoveId(null);
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>删除场景配置？</AlertDialogTitle>
              <AlertDialogDescription>仅删除所选场景定义，不改变当前环境变量、代理和网卡状态。</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>取消</AlertDialogCancel>
              <AlertDialogAction onClick={confirmRemove}>确认删除</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </Body>
      {mode && (
        <DialogFooter>
          <Button disabled={busy || !ready || !!scriptError} onClick={() => void save()}>
            保存模式配置
          </Button>
        </DialogFooter>
      )}
    </>
  );
}
