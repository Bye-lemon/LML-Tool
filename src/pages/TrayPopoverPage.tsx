import { useEffect, useRef, useState } from "react";
import { listenSafe } from "@/lib/tauri-events";
import { Button } from "@/components/ui/button";
import {
  Activity,
  ChevronRight,
  ExternalLink,
  Globe,
  Layers,
  LoaderCircle,
  Mic,
  Moon,
  Power,
  Server,
  Settings,
  Sun,
} from "@/components/ui/fluent-icons";
import { sceneApi, type EnvironmentScene, type ScenePreview } from "@/lib/environment-scenes";
import { STATE_COPY } from "@/lib/state-copy";
import { setWindowBackdrop } from "@/lib/tauri-commands";
import {
  describeColorMode,
  describeProxyState,
  describeVoiceState,
  hideTrayPopover,
  loadLastProxySelection,
  loadTrayPopoverSnapshot,
  openMainFromTray,
  resizeTrayPopover,
  summarizeSceneChanges,
  toggleMcpServer,
  toggleProxyFromTray,
  toggleVoiceInputFromTray,
  TRAY_POPOVER_SHOWN_EVENT,
  quitApp,
  type SavedProxySelection,
  type TrayPopoverSnapshot,
} from "@/lib/tray-popover";
import { getWindowsPreferences, setWindowsColorMode } from "@/lib/windows-native";
import "./tray-popover.css";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function BrandGlyph() {
  return (
    <svg viewBox="0 0 16 16" width="20" height="20" aria-hidden="true">
      <path
        fill="#14A89A"
        fillRule="evenodd"
        d="M8 1L14.06 4.5V11.5L8 15L1.94 11.5V4.5ZM8 4.5L11.2 7.9H9V11.6H7V7.9H4.8Z"
      />
    </svg>
  );
}

interface TileProps {
  label: string;
  value: string;
  active: boolean;
  busy?: boolean;
  icon: typeof Server;
  onClick: () => void;
  disabled?: boolean;
}

function ControlTile({ label, value, active, busy = false, icon: Icon, onClick, disabled = false }: TileProps) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="bare"
      aria-pressed={active}
      disabled={disabled || busy}
      data-active={active ? "true" : "false"}
      onClick={onClick}
      className="tray-popover-tile flex h-[68px] w-full flex-col items-start justify-between rounded-lg border px-3 py-2.5 text-left transition-colors"
    >
      <span className="flex w-full items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1.5">
          {busy ? (
            <LoaderCircle className="size-3.5 shrink-0 motion-safe:animate-spin" aria-hidden="true" />
          ) : (
            <Icon
              className={
                active ? "tray-popover-brand-accent size-3.5 shrink-0" : "tray-popover-muted size-3.5 shrink-0"
              }
              aria-hidden="true"
            />
          )}
          <span className="tray-popover-muted truncate text-xs font-medium">{label}</span>
        </span>
        <span
          aria-hidden="true"
          data-active={active ? "true" : "false"}
          className="tray-popover-dot size-1.5 shrink-0 rounded-full"
        />
      </span>
      <span className="text-foreground w-full truncate text-[15px] font-semibold tracking-tight">{value}</span>
    </Button>
  );
}

async function syncPopoverAppearance(dark: boolean) {
  document.documentElement.classList.toggle("dark", dark);
  document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
  try {
    const prefs = await getWindowsPreferences();
    const wantBackdrop = prefs.transparency && !prefs.highContrast && !prefs.batterySaver;
    const applied = await setWindowBackdrop(dark, wantBackdrop).catch(() => false);
    document.documentElement.dataset.trayBackdrop = applied ? "acrylic" : "solid";
  } catch {
    document.documentElement.dataset.trayBackdrop = "solid";
  }
}

export default function TrayPopoverPage() {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [snapshot, setSnapshot] = useState<TrayPopoverSnapshot | null>(null);
  const [savedProxy, setSavedProxy] = useState<SavedProxySelection | null>(() => loadLastProxySelection());
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingScene, setPendingScene] = useState<{ scene: EnvironmentScene; preview: ScenePreview } | null>(null);
  const [previewingSceneId, setPreviewingSceneId] = useState<string | null>(null);

  const refresh = async () => {
    const next = await loadTrayPopoverSnapshot();
    setSnapshot(next);
    setSavedProxy(loadLastProxySelection());
    await syncPopoverAppearance(next.colorMode.appsDark);
  };

  useEffect(() => {
    let disposed = false;
    void loadTrayPopoverSnapshot().then(async (next) => {
      if (disposed) return;
      setSnapshot(next);
      setSavedProxy(loadLastProxySelection());
      await syncPopoverAppearance(next.colorMode.appsDark);
    });

    const stopShown = listenSafe(TRAY_POPOVER_SHOWN_EVENT, () => {
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      setNotice(null);
      setPendingScene(null);
      void refresh();
    });

    const stopPrefs = listenSafe("windows-preferences-changed", () => {
      void refresh();
    });

    return () => {
      disposed = true;
      stopShown();
      stopPrefs();
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (pendingScene) {
        setPendingScene(null);
      } else {
        void hideTrayPopover();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pendingScene]);

  useEffect(() => {
    const element = cardRef.current;
    if (!element) return;
    const syncSize = () => {
      const measured = Math.ceil(element.getBoundingClientRect().height);
      if (measured > 0) {
        void resizeTrayPopover(measured).catch(() => {});
      }
    };
    syncSize();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(syncSize);
    observer.observe(element);
    return () => observer.disconnect();
  }, [snapshot, pendingScene, notice]);

  const handleToggleMcp = async () => {
    if (!snapshot) return;
    setBusyKey("mcp");
    setNotice(null);
    try {
      const enabled = await toggleMcpServer();
      setSnapshot((prev) => (prev ? { ...prev, mcpEnabled: enabled } : prev));
    } catch (error) {
      setNotice(`切换 MCP 服务失败：${errorMessage(error)}`);
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleProxy = async () => {
    if (!snapshot) return;
    setBusyKey("proxy");
    setNotice(null);
    try {
      const result = await toggleProxyFromTray(snapshot.proxyState, snapshot.proxyConfig);
      if (result.openProxySettings) {
        await openMainFromTray("/net/proxy");
        return;
      }
      setSavedProxy(loadLastProxySelection());
      setSnapshot((prev) => (prev ? { ...prev, proxyState: result.proxyState } : prev));
      if (result.notice) setNotice(result.notice);
    } catch (error) {
      setNotice(`切换代理失败：${errorMessage(error)}`);
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleVoice = async () => {
    if (!snapshot) return;
    setBusyKey("voice");
    setNotice(null);
    try {
      const result = await toggleVoiceInputFromTray(snapshot.voiceSettings);
      setSnapshot((prev) => (prev ? { ...prev, voiceSettings: result.settings, voiceStatus: result.status } : prev));
    } catch (error) {
      setNotice(`切换智能输入法失败：${errorMessage(error)}`);
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleColorMode = async () => {
    if (!snapshot) return;
    setBusyKey("theme");
    setNotice(null);
    try {
      const nextMode = await setWindowsColorMode(!snapshot.colorMode.appsDark);
      setSnapshot((prev) => (prev ? { ...prev, colorMode: nextMode } : prev));
      await syncPopoverAppearance(nextMode.appsDark);
    } catch (error) {
      setNotice(`切换系统深浅色失败：${errorMessage(error)}`);
    } finally {
      setBusyKey(null);
    }
  };

  const handleSelectScene = async (scene: EnvironmentScene) => {
    if (pendingScene?.scene.id === scene.id) {
      setPendingScene(null);
      return;
    }
    setPreviewingSceneId(scene.id);
    setNotice(null);
    try {
      const preview = await sceneApi.preview(scene);
      setPendingScene({ scene, preview });
    } catch (error) {
      setNotice(`预检情景模式失败：${errorMessage(error)}`);
    } finally {
      setPreviewingSceneId(null);
    }
  };

  const handleConfirmScene = async () => {
    if (!pendingScene) return;
    const target = pendingScene;
    setBusyKey("scene-apply");
    setNotice(null);
    try {
      const result = await sceneApi.apply(target.preview.token, false);
      setPendingScene(null);
      await refresh();
      if (!result.success) {
        setNotice(`「${target.scene.name}」切换未全部成功，请在主窗查看详情`);
      } else if (result.warning) {
        setNotice(result.warning);
      }
    } catch (error) {
      setNotice(`切换情景模式失败：${errorMessage(error)}`);
    } finally {
      setBusyKey(null);
    }
  };

  const colorInfo = describeColorMode(snapshot?.colorMode ?? { appsDark: false, systemDark: false });
  const proxyLabel = describeProxyState(snapshot?.proxyState ?? null, snapshot?.proxyConfig ?? null, savedProxy);
  const voiceLabel = describeVoiceState(snapshot?.voiceSettings ?? null, snapshot?.voiceStatus ?? null);
  const scenes = snapshot?.scenes ?? [];
  const activeSceneId = snapshot?.sceneRun?.state === "succeeded" ? snapshot.sceneRun.scene_id : null;
  const activeSceneName = snapshot?.sceneRun?.name ?? null;
  const previewLines = pendingScene ? summarizeSceneChanges(pendingScene.preview.items) : [];

  return (
    <div className="tray-popover-root flex min-h-screen w-full items-end justify-center p-0">
      <div
        ref={cardRef}
        className="tray-popover-card text-foreground flex w-full flex-col gap-3 rounded-xl border p-3.5"
        role="dialog"
        aria-label="英平的工具箱快捷控制"
      >
        <header className="flex items-center gap-2.5 px-0.5">
          <span className="tray-popover-icon-box flex size-8 shrink-0 items-center justify-center rounded-lg border">
            <BrandGlyph />
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm leading-tight font-semibold">英平的工具箱</div>
            <div className="tray-popover-muted font-mono text-[11px] leading-tight">
              {snapshot?.version ? `v${snapshot.version}` : "快捷控制"}
            </div>
          </div>
        </header>

        <section className="grid grid-cols-2 gap-2" aria-label="常用开关">
          <ControlTile
            label="MCP 服务"
            value={snapshot?.mcpEnabled ? "已开启" : "已关闭"}
            active={Boolean(snapshot?.mcpEnabled)}
            busy={busyKey === "mcp"}
            disabled={!snapshot}
            icon={Server}
            onClick={() => void handleToggleMcp()}
          />
          <ControlTile
            label="本地代理"
            value={proxyLabel}
            active={Boolean(snapshot?.proxyState?.enabled)}
            busy={busyKey === "proxy"}
            disabled={!snapshot}
            icon={Globe}
            onClick={() => void handleToggleProxy()}
          />
          <ControlTile
            label="智能输入法"
            value={voiceLabel}
            active={Boolean(snapshot?.voiceSettings?.enabled)}
            busy={busyKey === "voice"}
            disabled={!snapshot || !snapshot.voiceSettings}
            icon={Mic}
            onClick={() => void handleToggleVoice()}
          />
          <ControlTile
            label="系统外观"
            value={colorInfo.label}
            active={colorInfo.active}
            busy={busyKey === "theme"}
            disabled={!snapshot}
            icon={colorInfo.active ? Moon : Sun}
            onClick={() => void handleToggleColorMode()}
          />
        </section>

        <section className="flex flex-col gap-1.5" aria-label="情景模式">
          <div className="flex items-center justify-between px-0.5 text-xs">
            <span className="tray-popover-muted flex items-center gap-1.5 font-medium">
              <Layers className="size-3.5" aria-hidden="true" />
              情景模式
            </span>
            {activeSceneName ? (
              <span className="tray-popover-muted truncate text-[11px]">最近：{activeSceneName}</span>
            ) : scenes.length > 0 ? (
              <span className="tray-popover-muted text-[11px]">{scenes.length} 个预设</span>
            ) : null}
          </div>

          {scenes.length === 0 ? (
            <Button
              type="button"
              variant="ghost"
              size="bare"
              onClick={() => void openMainFromTray("/scenarios")}
              className="tray-popover-row tray-popover-muted flex w-full items-center justify-between rounded-md border px-2 py-2 text-left text-xs"
            >
              <span>
                {STATE_COPY.unconfigured.title} · {STATE_COPY.unconfigured.action}
              </span>
              <ChevronRight className="size-3.5 shrink-0" aria-hidden="true" />
            </Button>
          ) : (
            <div className="flex max-h-[126px] flex-col gap-0.5 overflow-y-auto pr-0.5">
              {scenes.slice(0, 6).map((scene) => {
                const isCurrent = activeSceneId === scene.id;
                const isSelected = pendingScene?.scene.id === scene.id;
                const isPreviewing = previewingSceneId === scene.id;
                return (
                  <Button
                    key={scene.id}
                    type="button"
                    variant="ghost"
                    size="bare"
                    disabled={busyKey === "scene-apply" || isPreviewing}
                    onClick={() => void handleSelectScene(scene)}
                    data-active={isSelected ? "true" : "false"}
                    className="tray-popover-row flex w-full items-center justify-between gap-2 rounded-md border px-2 py-2 text-left text-xs transition-colors"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        aria-hidden="true"
                        data-active={isCurrent ? "true" : "false"}
                        className="tray-popover-dot size-1.5 shrink-0 rounded-full"
                      />
                      <span className="truncate font-medium">{scene.name}</span>
                    </span>
                    <span className="tray-popover-muted flex shrink-0 items-center gap-1 text-[11px]">
                      {isPreviewing ? (
                        <LoaderCircle className="size-3 motion-safe:animate-spin" aria-hidden="true" />
                      ) : isCurrent ? (
                        "最近"
                      ) : (
                        <ChevronRight className="size-3.5" aria-hidden="true" />
                      )}
                    </span>
                  </Button>
                );
              })}
            </div>
          )}

          {pendingScene && (
            <div
              className="tray-popover-confirm flex flex-col gap-2 rounded-lg border px-2.5 py-2 text-xs"
              role="region"
              aria-label="确认切换情景模式"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-semibold">切换至「{pendingScene.scene.name}」？</span>
                <Button
                  type="button"
                  variant="link"
                  size="bare"
                  onClick={() => void openMainFromTray("/scenarios")}
                  className="flex shrink-0 items-center gap-0.5 text-[11px]"
                >
                  查看差异
                  <ExternalLink className="size-3" aria-hidden="true" />
                </Button>
              </div>
              {previewLines.length > 0 ? (
                <ul className="text-muted-foreground flex max-h-[72px] flex-col gap-0.5 overflow-y-auto text-[11px]">
                  {previewLines.slice(0, 4).map((line, index) => (
                    <li key={index} className="truncate">
                      {line}
                    </li>
                  ))}
                  {previewLines.length > 4 && <li>另有 {previewLines.length - 4} 项变更</li>}
                </ul>
              ) : (
                <p className="text-muted-foreground text-[11px]">当前环境与目标模式一致，无需变更</p>
              )}
              <div className="flex items-center justify-end gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 px-2.5 text-xs"
                  disabled={busyKey === "scene-apply"}
                  onClick={() => setPendingScene(null)}
                >
                  取消
                </Button>
                <Button
                  type="button"
                  size="sm"
                  className="h-7 px-2.5 text-xs"
                  disabled={busyKey === "scene-apply"}
                  onClick={() => void handleConfirmScene()}
                >
                  {busyKey === "scene-apply" ? "应用中…" : "确认切换"}
                </Button>
              </div>
            </div>
          )}
        </section>

        {notice && (
          <p className="text-destructive bg-destructive-surface rounded-md px-2.5 py-1.5 text-[11px]" role="alert">
            {notice}
          </p>
        )}

        <footer className="tray-popover-divider flex items-center gap-1.5 border-t pt-2.5">
          <Button
            type="button"
            className="tray-popover-primary-btn h-8 flex-1 justify-center gap-1.5 text-xs"
            onClick={() => void openMainFromTray()}
          >
            <ExternalLink className="size-3.5" aria-hidden="true" />
            打开工具箱
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="tray-popover-muted hover:text-foreground size-8"
            tooltip="健康检查"
            onClick={() => void openMainFromTray("/settings/diagnostics")}
          >
            <Activity className="size-4" aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="tray-popover-muted hover:text-foreground size-8"
            tooltip="设置"
            onClick={() => void openMainFromTray("/settings/general")}
          >
            <Settings className="size-4" aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="tray-popover-muted hover:text-destructive size-8"
            tooltip="退出"
            onClick={() => void quitApp()}
          >
            <Power className="size-4" aria-hidden="true" />
          </Button>
        </footer>
      </div>
    </div>
  );
}
