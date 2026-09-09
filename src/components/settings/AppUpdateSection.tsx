import { useEffect, useState } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { SettingsSection } from "@/components/settings/SettingsSection";
import { useModals } from "@/components/layout/ConfirmProvider";
import { useDesktopTask } from "@/hooks/useDesktopTask";
import { isTauriRuntime } from "@/lib/tools-constants";
import { openUrl } from "@/lib/tauri-commands";

interface UpdateInfo {
  version: string;
  notes?: string;
}
interface UpdateProgress {
  phase: "downloading" | "installing";
  downloaded: number;
  total?: number;
}
export function AppUpdateSection() {
  const [channel, setChannel] = useState<{ current_version: string; configured: boolean } | null>(null);
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [progress, setProgress] = useState<UpdateProgress | null>(null);
  const [error, setError] = useState("");
  const [checked, setChecked] = useState(false);
  const { showConfirm } = useModals();
  const percent = progress?.total ? Math.round((progress.downloaded / progress.total) * 100) : undefined;
  useDesktopTask(installing, percent);
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let active = true;
    void invoke<{ current_version: string; configured: boolean }>("get_update_channel_status")
      .then((value) => {
        if (active) setChannel(value);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  const check = async () => {
    setBusy(true);
    setUpdate(null);
    setError("");
    setChecked(false);
    try {
      setUpdate(await invoke<UpdateInfo | null>("check_app_update"));
      setChecked(true);
    } catch (error) {
      setError(String(error));
    } finally {
      setBusy(false);
    }
  };
  const install = async () => {
    if (
      !update ||
      !(await showConfirm(
        "安装更新",
        `将下载并安装 ${update.version}，应用会退出并重新启动。请先保存正在编辑的内容并等待其他任务完成。`,
      ))
    )
      return;
    setBusy(true);
    setInstalling(true);
    setError("");
    const onProgress = new Channel<UpdateProgress>();
    onProgress.onmessage = setProgress;
    try {
      await invoke("install_app_update", { version: update.version, onProgress });
    } catch (error) {
      setError(String(error));
    } finally {
      setBusy(false);
      setInstalling(false);
      setProgress(null);
    }
  };
  return (
    <SettingsSection title="应用更新" id="app-update-title">
      <div className="space-y-3">
        {channel && <p className="text-sm">当前版本 {channel.current_version}</p>}
        {channel && !channel.configured && (
          <p className="text-muted-foreground text-sm">此版本使用发布页安装包更新。</p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={!channel?.configured || busy} onClick={() => void check()}>
            {busy && !installing ? "检查中…" : "检查更新"}
          </Button>
          {update && (
            <Button type="button" disabled={busy} onClick={() => void install()}>
              下载并安装 {update.version}
            </Button>
          )}
          <Button
            type="button"
            variant="link"
            disabled={busy}
            onClick={() => void openUrl("https://github.com/Bye-lemon/lml-tookits/releases")}
          >
            发布记录
          </Button>
        </div>
        {checked && !update && (
          <p role="status" className="text-sm">
            当前已是最新版本。
          </p>
        )}
        {update?.notes && (
          <details className="text-sm">
            <summary>版本说明</summary>
            <p className="mt-2 whitespace-pre-wrap">{update.notes}</p>
          </details>
        )}
        {progress && (
          <div role="status" className="space-y-2 text-sm">
            <p>
              {progress.phase === "installing"
                ? "正在准备安装，应用即将重新启动…"
                : `正在下载更新${percent != null ? ` ${percent}%` : "…"}`}
            </p>
            <Progress value={percent} />
          </div>
        )}
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
      </div>
    </SettingsSection>
  );
}
