import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, Trash2 } from "@/components/ui/fluent-icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import {
  Stepper,
  StepperContent,
  StepperIndicator,
  StepperItem,
  StepperList,
  StepperTitle,
  StepperTrigger,
} from "@/components/ui/stepper";
import { ModeMirrorFields } from "@/components/home/ModeMirrorFields";
import WifiTriggerFields from "@/components/scenarios/WifiTriggerFields";
import { useModals } from "@/components/layout/ConfirmProvider";
import { setupScriptAddressError } from "@/lib/proxy-preview";
import { formatError } from "@/lib/feedback";
import { sceneApi, type EnvironmentScene } from "@/lib/environment-scenes";
import { wifiTriggerError } from "@/lib/wifi-trigger";
import {
  getImageGenServices,
  getLlmRegistry,
  listNetworkInterfaces,
  loadEnvConfig,
  loadNetworkConfig,
  loadProxyConfig,
  type ImageGenServicesResponseDto,
  type LlmRegistryDto,
  type NetworkConfigDto,
  type ProxyConfigDto,
} from "@/lib/tauri-commands";

type EnvConfig = { managers: { manager: string; label: string; profiles: { profile_id: string; name: string }[] }[] };

const blank = (): EnvironmentScene => ({
  id: crypto.randomUUID(),
  name: "",
  environment: [],
  mirrors: [],
  proxy: null,
  network: null,
  models: null,
  triggers: [],
});

const keep = { value: "__keep", label: "不修改" };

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
    <div className="grid grid-cols-[minmax(6.5rem,10rem)_minmax(0,1fr)] items-center gap-3">
      <Label className="text-muted-foreground truncate text-xs">{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function SectionCard({
  id,
  title,
  caption,
  children,
}: {
  id: string;
  title: string;
  caption: string;
  children: ReactNode;
}) {
  return (
    <Card as="section" aria-labelledby={id} className="min-w-0 overflow-hidden">
      <header className="flex items-center gap-2 border-b px-4 py-2.5">
        <h2 id={id} className="text-[15px] leading-5 font-semibold">
          {title}
        </h2>
        <span className="text-muted-foreground ml-auto text-xs tabular-nums">{caption}</span>
      </header>
      <div className="space-y-3 p-4">{children}</div>
    </Card>
  );
}

export default function ScenarioEditor({
  variant = "page",
  sceneId,
  mode,
  onSaved,
  onBusyChange,
  onDirtyChange,
}: {
  variant?: "page" | "dialog";
  sceneId?: string;
  mode?: { id: string; name: string };
  onSaved?: () => void;
  onBusyChange?: (busy: boolean) => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const variantKind = variant;
  const [stepId, setStepId] = useState<"env" | "mirrors" | "proxy" | "network" | "models" | "triggers">("env");
  const modeId = mode?.id;
  const modeName = mode?.name;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { showConfirm } = useModals();
  const [env, setEnv] = useState<EnvConfig>({ managers: [] });
  const [proxy, setProxy] = useState<ProxyConfigDto | null>(null);
  const [network, setNetwork] = useState<NetworkConfigDto | null>(null);
  const [llm, setLlm] = useState<LlmRegistryDto | null>(null);
  const [imageGen, setImageGen] = useState<ImageGenServicesResponseDto | null>(null);
  const [interfaces, setInterfaces] = useState<string[]>([]);
  const [draft, setDraft] = useState<EnvironmentScene>(blank);
  const [baseline, setBaseline] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [reload, setReload] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [saveAsOpen, setSaveAsOpen] = useState(false);
  const [saveAsName, setSaveAsName] = useState("");
  const mounted = useRef(true);
  const lock = useRef(false);
  const dirty = baseline !== null && JSON.stringify(draft) !== baseline;
  const scriptError = draft.setup_script?.enabled ? setupScriptAddressError(draft.setup_script.url) : null;
  const triggerError = wifiTriggerError(draft.triggers ?? []);
  const runQuery = useQuery({
    queryKey: ["environment-scenes", "run"],
    queryFn: sceneApi.run,
    enabled: variantKind === "page" && loaded,
    retry: false,
  });
  const isCurrent = runQuery.data?.state === "succeeded" && runQuery.data.scene_id === draft.id;

  useEffect(() => {
    mounted.current = true;
    let disposed = false;
    Promise.all([
      sceneApi.list(),
      loadEnvConfig<EnvConfig>(),
      loadProxyConfig(),
      loadNetworkConfig(),
      listNetworkInterfaces(),
      getLlmRegistry().catch(() => null),
      getImageGenServices().catch(() => null),
    ])
      .then(([saved, envConfig, proxyConfig, networkConfig, interfaceList, llmConfig, imageGenConfig]) => {
        if (disposed) return;
        setEnv(envConfig);
        setProxy(proxyConfig);
        setNetwork(networkConfig);
        setInterfaces(interfaceList);
        setLlm(llmConfig);
        setImageGen(imageGenConfig);
        let next: EnvironmentScene;
        if (variantKind === "dialog" && modeId) {
          next = saved.scenes.find((item) => item.id === modeId) ?? {
            ...blank(),
            id: modeId,
            name: modeName ?? modeId,
          };
        } else if (sceneId) {
          const found = saved.scenes.find((item) => item.id === sceneId);
          if (!found) {
            navigate("/scenarios", { replace: true });
            return;
          }
          next = found;
        } else {
          next = blank();
        }
        next = { ...next, triggers: next.triggers ?? [] };
        setDraft(next);
        setBaseline(JSON.stringify(next));
        setLoaded(true);
      })
      .catch((reason) => {
        if (!disposed) setLoadError(formatError(reason));
      });
    return () => {
      disposed = true;
      mounted.current = false;
    };
  }, [reload, sceneId, modeId, modeName, variantKind, navigate]);

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  const edit = (next: EnvironmentScene) => {
    setDraft(next);
    setError("");
  };
  const run = async (operation: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    onBusyChange?.(true);
    setError("");
    try {
      await operation();
    } catch (reason) {
      if (mounted.current) setError(formatError(reason));
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
      onBusyChange?.(false);
    }
  };
  const save = () =>
    run(async () => {
      await sceneApi.save(draft);
      if (!mounted.current) return;
      setBaseline(JSON.stringify(draft));
      await queryClient.invalidateQueries({ queryKey: ["environment-scenes"] });
      if (variantKind === "page") {
        onDirtyChange?.(false);
        navigate("/scenarios");
      } else {
        onSaved?.();
      }
    });
  const cancel = async () => {
    if (variantKind !== "page") return;
    if (!dirty) {
      navigate("/scenarios");
      return;
    }
    const proceed = await showConfirm("放弃修改？", "当前编辑还没保存，离开后会丢失。", { confirmText: "放弃修改" });
    if (proceed) navigate("/scenarios");
  };
  const openSaveAs = () => {
    setSaveAsName(draft.name.trim() ? `${draft.name.trim()} 副本` : "");
    setSaveAsOpen(true);
  };
  const confirmSaveAs = () => {
    const name = saveAsName.trim();
    if (!name) return;
    const copy = { ...draft, id: crypto.randomUUID(), name };
    setSaveAsOpen(false);
    void run(async () => {
      await sceneApi.save(copy);
      await queryClient.invalidateQueries({ queryKey: ["environment-scenes"] });
      if (variantKind === "page") navigate("/scenarios");
      else onSaved?.();
    });
  };
  const confirmRemove = () => {
    const id = draft.id;
    setRemoveOpen(false);
    void run(async () => {
      await sceneApi.remove(id);
      await queryClient.invalidateQueries({ queryKey: ["environment-scenes"] });
      if (variantKind === "page") navigate("/scenarios", { replace: true });
      else onSaved?.();
    });
  };

  const saveDisabled = busy || !loaded || !!scriptError || !!triggerError;
  const countCaption = (count: number) => (count === 0 ? "不改动" : `${count} 项`);
  const canDelete = variantKind === "page" && !!sceneId;
  const modelCount = [
    draft.models?.llm_service_id,
    draft.models?.image_gen_service_id,
    draft.models?.voice_llm_service_id,
  ].filter((value) => value?.trim()).length;
  const llmOptions = Object.entries(llm?.services ?? {}).map(([id, svc]) => ({
    value: id,
    label: `${svc.label || id}${svc.model ? ` · ${svc.model}` : ""}`,
  }));
  const imageGenOptions = (imageGen?.services ?? []).map((svc) => ({
    value: svc.id,
    label: `${svc.label || svc.id}${svc.model ? ` · ${svc.model}` : ""}`,
  }));
  const selectedVoiceLlm = draft.models?.voice_llm_service_id
    ? llm?.services?.[draft.models.voice_llm_service_id]
    : undefined;
  const voiceUrlIncompatible = Boolean(selectedVoiceLlm?.base_url?.trim().endsWith("#"));
  const updateModelSlot = (
    field: "llm_service_id" | "image_gen_service_id" | "voice_llm_service_id",
    value: string,
  ) => {
    const next = {
      ...(draft.models ?? {}),
      [field]: value === "__keep" ? null : value,
    };
    const hasAny = Boolean(
      next.llm_service_id?.trim() || next.image_gen_service_id?.trim() || next.voice_llm_service_id?.trim(),
    );
    edit({ ...draft, models: hasAny ? next : null });
  };
  const steps: { id: "env" | "mirrors" | "proxy" | "network" | "models" | "triggers"; title: string; count: number }[] =
    [
      { id: "env", title: "环境变量", count: draft.environment.length },
      { id: "mirrors", title: "镜像源", count: draft.mirrors?.length ?? 0 },
      { id: "proxy", title: "代理", count: (draft.proxy ? 1 : 0) + (draft.setup_script ? 1 : 0) },
      { id: "network", title: "IP / DNS", count: draft.network ? 1 : 0 },
      { id: "models", title: "大模型", count: modelCount },
      {
        id: "triggers",
        title: "自动触发",
        count: (draft.triggers ?? []).filter((trigger) => trigger.enabled).length,
      },
    ];
  const activeStep = Math.max(
    0,
    steps.findIndex((item) => item.id === stepId),
  );
  const atFirst = activeStep === 0;
  const atLast = activeStep === steps.length - 1;

  return (
    <div className="@container/scenarios space-y-4">
      {variantKind === "page" && (
        <div className="space-y-2">
          <Button asChild variant="link" className="h-auto gap-1 p-0">
            <Link to="/scenarios">
              <ChevronLeft className="size-3" />
              情景模式
            </Link>
          </Button>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="sr-only">{draft.name.trim() || "新建情景"}</h1>
            <Input
              aria-label="情景名称"
              value={draft.name}
              maxLength={80}
              placeholder="情景名称"
              disabled={busy || !loaded}
              onChange={(event) => edit({ ...draft, name: event.target.value })}
              className="focus-visible:border-input focus-visible:bg-background h-9 max-w-md border-transparent bg-transparent px-0 text-xl font-semibold shadow-none focus-visible:px-2"
            />
            {isCurrent && <Badge variant="success">当前</Badge>}
            <div className="grow" />
            {canDelete && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy || !loaded}
                onClick={() => setRemoveOpen(true)}
              >
                <Trash2 className="size-4" />
                删除
              </Button>
            )}
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="text-destructive text-sm whitespace-pre-wrap">
          {error}
        </p>
      )}
      {loadError ? (
        <div role="alert" className="space-y-2 rounded-lg border p-4 text-sm">
          <p className="text-destructive">{loadError}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setLoadError("");
              setLoaded(false);
              setReload((value) => value + 1);
            }}
          >
            重新加载
          </Button>
        </div>
      ) : !loaded ? (
        <div role="status" className="text-muted-foreground flex items-center gap-2 py-6 text-sm">
          <Spinner size="sm" />
          正在读取情景…
        </div>
      ) : (
        <fieldset disabled={busy || !loaded} className="min-w-0 disabled:opacity-60">
          <Stepper
            value={stepId}
            onValueChange={(value) => setStepId(value as typeof stepId)}
            activationMode="manual"
            className="gap-3"
          >
            <StepperList aria-label="情景步骤">
              {steps.map((item) => (
                <StepperItem key={item.id} value={item.id} disabled={busy}>
                  <StepperTrigger>
                    <StepperIndicator />
                    <StepperTitle className="min-w-0 truncate">{item.title}</StepperTitle>
                    {item.count > 0 && (
                      <span className="text-muted-foreground ml-auto text-xs tabular-nums">{item.count}</span>
                    )}
                  </StepperTrigger>
                </StepperItem>
              ))}
            </StepperList>
            <StepperContent value="env">
              <SectionCard id="scene-env-heading" title="环境变量" caption={countCaption(draft.environment.length)}>
                {env.managers.length === 0 ? (
                  <Button asChild variant="link" size="sm">
                    <Link to="/env/profiles">配置环境变量 Profile</Link>
                  </Button>
                ) : (
                  <div className="space-y-2.5">
                    {env.managers.map((manager) => (
                      <Choice
                        key={manager.manager}
                        label={`环境 · ${manager.label || manager.manager}`}
                        value={
                          draft.environment.find((item) => item.manager === manager.manager)?.profile_id ?? "__keep"
                        }
                        options={[
                          keep,
                          ...manager.profiles.map((item) => ({ value: item.profile_id, label: item.name })),
                        ]}
                        onChange={(value) =>
                          edit({
                            ...draft,
                            environment: [
                              ...draft.environment.filter((item) => item.manager !== manager.manager),
                              ...(value === "__keep" ? [] : [{ manager: manager.manager, profile_id: value }]),
                            ],
                          })
                        }
                      />
                    ))}
                  </div>
                )}
              </SectionCard>
            </StepperContent>
            <StepperContent value="mirrors">
              <SectionCard id="scene-mirrors-heading" title="镜像源" caption={countCaption(draft.mirrors?.length ?? 0)}>
                <ModeMirrorFields value={draft.mirrors ?? []} onChange={(mirrors) => edit({ ...draft, mirrors })} />
              </SectionCard>
            </StepperContent>
            <StepperContent value="proxy">
              <SectionCard
                id="scene-proxy-heading"
                title="代理"
                caption={countCaption((draft.proxy ? 1 : 0) + (draft.setup_script ? 1 : 0))}
              >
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
                              sync_env: false,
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
                        ...(proxy?.server_profiles ?? []).map((item) => ({
                          value: item.profile_id,
                          label: `${item.name} · ${item.server}`,
                        })),
                      ]}
                      onChange={(value) =>
                        edit({
                          ...draft,
                          proxy: { ...draft.proxy!, server_profile_id: value === "__choose" ? "" : value },
                        })
                      }
                    />
                    {(proxy?.bypass_profiles ?? []).map((item) => (
                      <label
                        key={item.profile_id}
                        htmlFor={`scene-bypass-${item.profile_id}`}
                        className="flex items-center gap-2 text-sm"
                      >
                        <Checkbox
                          id={`scene-bypass-${item.profile_id}`}
                          checked={draft.proxy!.bypass_profile_ids.includes(item.profile_id)}
                          onCheckedChange={(checked) =>
                            edit({
                              ...draft,
                              proxy: {
                                ...draft.proxy!,
                                bypass_profile_ids: checked
                                  ? [...draft.proxy!.bypass_profile_ids, item.profile_id]
                                  : draft.proxy!.bypass_profile_ids.filter((id) => id !== item.profile_id),
                              },
                            })
                          }
                        />
                        {item.name}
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
                {draft.proxy && (
                  <div className="space-y-1.5">
                    <label className="flex items-center gap-2 text-sm">
                      <Checkbox
                        checked={draft.proxy.sync_env === true}
                        onCheckedChange={(checked) =>
                          edit({ ...draft, proxy: { ...draft.proxy!, sync_env: checked === true } })
                        }
                      />
                      同步到环境变量
                    </label>
                    <p className="text-muted-foreground text-xs">
                      写入或清空用户环境变量
                      HTTP_PROXY、HTTPS_PROXY、ALL_PROXY、NO_PROXY；仅对新开终端与新启动进程生效。
                    </p>
                  </div>
                )}
                <div className="space-y-3 border-t pt-3">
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
              </SectionCard>
            </StepperContent>
            <StepperContent value="network">
              <SectionCard id="scene-network-heading" title="IP / DNS" caption={countCaption(draft.network ? 1 : 0)}>
                <Choice
                  label="网卡配置"
                  value={draft.network?.profile_id || "__keep"}
                  options={[
                    keep,
                    ...(network?.profiles ?? []).map((item) => ({ value: item.profile_id, label: item.name })),
                  ]}
                  onChange={(value) =>
                    edit({
                      ...draft,
                      network:
                        value === "__keep" ? null : { profile_id: value, interface: draft.network?.interface ?? "" },
                    })
                  }
                />
                {draft.network && (
                  <>
                    <Choice
                      label="目标网卡"
                      value={draft.network.interface || "__choose"}
                      options={[
                        { value: "__choose", label: "请选择" },
                        ...interfaces.map((item) => ({ value: item, label: item })),
                      ]}
                      onChange={(value) =>
                        edit({
                          ...draft,
                          network: { ...draft.network!, interface: value === "__choose" ? "" : value },
                        })
                      }
                    />
                    <p className="text-muted-foreground text-xs">更改 IP 或 DNS 可能中断连接，网卡配置最后执行。</p>
                  </>
                )}
              </SectionCard>
            </StepperContent>
            <StepperContent value="models">
              <SectionCard id="scene-models-heading" title="大模型" caption={countCaption(modelCount)}>
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <Choice
                      label="模型服务（LLM）"
                      value={draft.models?.llm_service_id || "__keep"}
                      options={[keep, ...llmOptions]}
                      onChange={(value) => updateModelSlot("llm_service_id", value)}
                    />
                    {llmOptions.length === 0 ? (
                      <Button asChild variant="link" size="sm" className="h-auto p-0">
                        <Link to="/settings/ai?tab=automation">去配置模型服务</Link>
                      </Button>
                    ) : null}
                  </div>
                  <div className="space-y-1.5">
                    <Choice
                      label="图像生成服务"
                      value={draft.models?.image_gen_service_id || "__keep"}
                      options={[keep, ...imageGenOptions]}
                      onChange={(value) => updateModelSlot("image_gen_service_id", value)}
                    />
                    {imageGenOptions.length === 0 ? (
                      <Button asChild variant="link" size="sm" className="h-auto p-0">
                        <Link to="/settings/ai?tab=image">去配置图像生成服务</Link>
                      </Button>
                    ) : null}
                  </div>
                  <div className="space-y-1.5">
                    <Choice
                      label="语音服务"
                      value={draft.models?.voice_llm_service_id || "__keep"}
                      options={[keep, ...llmOptions]}
                      onChange={(value) => updateModelSlot("voice_llm_service_id", value)}
                    />
                    {voiceUrlIncompatible ? (
                      <p className="text-destructive text-xs">
                        所选服务地址以 <code className="font-mono">#</code> 结尾，不兼容 DeepSeek 语音转写。
                      </p>
                    ) : (
                      <p className="text-muted-foreground text-xs">
                        切换后将把语音服务设为「复用所选模型服务」，独立配置可在{" "}
                        <Link to="/settings/ai?tab=voice" className="underline">
                          语音服务设置
                        </Link>{" "}
                        中管理。
                      </p>
                    )}
                  </div>
                </div>
              </SectionCard>
            </StepperContent>
            <StepperContent value="triggers">
              <SectionCard
                id="scene-triggers-heading"
                title="自动触发"
                caption={`${(draft.triggers ?? []).filter((trigger) => trigger.enabled).length} 条已启用`}
              >
                <WifiTriggerFields value={draft.triggers ?? []} onChange={(triggers) => edit({ ...draft, triggers })} />
                <div className="text-muted-foreground space-y-1 border-t pt-3 text-xs">
                  <p>
                    连接 WiFi 时按当前连上的 SSID 判断；SSID 可从本机已保存或附近搜索到的 WiFi
                    里选，也可以直接输入。保存不会立即切换。
                  </p>
                  <p>
                    保存后需手动切换一次并选择「应用并记住」，触发器才能自动执行；应用需在托盘运行，多个已授权情景同时命中时不会切换。
                  </p>
                </div>
              </SectionCard>
            </StepperContent>
          </Stepper>
        </fieldset>
      )}
      {variantKind === "page" && (
        <div className="bg-card sticky bottom-0 z-10 flex flex-wrap items-center gap-2 rounded-lg border px-4 py-3 shadow-[var(--shadow-raised)]">
          <span className="text-muted-foreground text-xs">保存不会立即切换。</span>
          {triggerError && stepId !== "triggers" && (
            <span role="alert" className="text-destructive text-xs">
              自动触发：{triggerError}
            </span>
          )}
          <div className="grow" />
          <Button type="button" variant="ghost" disabled={busy} onClick={() => void cancel()}>
            取消
          </Button>
          <Button type="button" variant="outline" disabled={saveDisabled} onClick={openSaveAs}>
            另存为
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={busy || atFirst}
            onClick={() => setStepId(steps[Math.max(0, activeStep - 1)].id)}
          >
            上一步
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={busy || atLast}
            onClick={() => setStepId(steps[Math.min(steps.length - 1, activeStep + 1)].id)}
          >
            下一步
          </Button>
          <Button type="button" disabled={saveDisabled} onClick={() => void save()}>
            {busy && <Spinner size="sm" />}保存
          </Button>
        </div>
      )}
      {variantKind === "dialog" && (
        <div className="flex justify-end">
          <Button type="button" disabled={saveDisabled} onClick={() => void save()}>
            {busy && <Spinner size="sm" />}保存模式配置
          </Button>
        </div>
      )}
      <AlertDialog
        open={removeOpen}
        onOpenChange={(open) => {
          if (!open) setRemoveOpen(false);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除情景？</AlertDialogTitle>
            <AlertDialogDescription>仅删除情景定义，不改变当前已生效的环境。</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={confirmRemove}>确认删除</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <Dialog
        open={saveAsOpen}
        busy={busy}
        onOpenChange={(open) => {
          if (!open) setSaveAsOpen(false);
        }}
      >
        <DialogContent size="compact">
          <DialogHeader>
            <DialogTitle>另存为情景</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <div className="space-y-1.5">
              <Label htmlFor="scenario-save-as-name">情景名称</Label>
              <Input
                id="scenario-save-as-name"
                value={saveAsName}
                maxLength={80}
                onChange={(event) => setSaveAsName(event.target.value)}
              />
            </div>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setSaveAsOpen(false)}>
              取消
            </Button>
            <Button type="button" disabled={busy || !saveAsName.trim()} onClick={confirmSaveAs}>
              保存副本
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
