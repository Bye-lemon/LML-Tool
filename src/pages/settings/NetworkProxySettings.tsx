import { useUnsavedChanges } from "@/hooks/useUnsavedChanges";
import { useEffect, useState } from "react";
import { isTauriRuntime as isTauri } from "@/lib/tools-constants";
import { getNetworkProxy, setNetworkProxy, type NetworkProxyConfig as Settings } from "@/lib/tauri-commands";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { QueryErrorState } from "@/components/layout/QueryErrorState";

export default function NetworkProxySettings() {
  const [settings, setSettings] = useState<Settings>({ mode: "system", address: "" });
  const [initial, setInitial] = useState<Settings | null>(null);
  useUnsavedChanges(initial !== null && JSON.stringify(initial) !== JSON.stringify(settings));
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState<unknown>(null);
  const [retryKey, setRetryKey] = useState(0);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    let alive = true;
    if (!isTauri()) return;
    void getNetworkProxy()
      .then((value) => {
        if (alive) {
          setSettings(value);
          setInitial(value);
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
  const loading = isTauri() && !ready && !loadError;
  async function save() {
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      await setNetworkProxy(settings);
      setInitial(settings);
      setSaved(true);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="space-y-4">
      {!isTauri() && (
        <Alert>
          <AlertDescription>请在桌面应用中配置网络代理。</AlertDescription>
        </Alert>
      )}
      {loadError ? (
        <QueryErrorState
          title="读取代理设置失败"
          error={loadError}
          onRetry={() => {
            setLoadError(null);
            setRetryKey((key) => key + 1);
          }}
        />
      ) : loading ? (
        <p role="status" aria-live="polite" className="text-muted-foreground text-sm">
          正在读取代理设置…
        </p>
      ) : (
        <fieldset disabled={!ready || busy} className="space-y-4">
          <legend className="text-sm font-semibold">连接方式</legend>
          <RadioGroup
            aria-label="连接方式"
            value={settings.mode}
            disabled={!ready || busy}
            onValueChange={(mode) => {
              setSettings({ ...settings, mode: mode as Settings["mode"] });
              setSaved(false);
            }}
          >
            {(
              [
                ["system", "使用系统代理", "自动读取系统代理设置及代理环境变量；不支持 PAC 自动配置脚本。"],
                ["custom", "使用指定代理", ""],
                ["direct", "不使用代理（直连）", "忽略系统代理和代理环境变量，直接连接下载源。"],
              ] as const
            ).map(([mode, label, description]) => (
              <label
                key={mode}
                htmlFor={`proxy-${mode}`}
                aria-label={label}
                className="flex cursor-pointer items-start gap-3 rounded-lg border p-4"
              >
                <RadioGroupItem
                  id={`proxy-${mode}`}
                  value={mode}
                  aria-describedby={description ? `proxy-${mode}-description` : undefined}
                  className="mt-1"
                />
                <span>
                  <span className="text-sm font-medium">{label}</span>
                  {description ? (
                    <span id={`proxy-${mode}-description`} className="text-muted-foreground mt-0.5 block text-xs">
                      {description}
                    </span>
                  ) : null}
                </span>
              </label>
            ))}
          </RadioGroup>
          {settings.mode === "custom" && (
            <div className="space-y-2">
              <label htmlFor="network-proxy-address" className="text-sm font-medium">
                代理地址
              </label>
              <Input
                id="network-proxy-address"
                value={settings.address}
                placeholder="http://127.0.0.1:7890"
                onChange={(e) => {
                  setSettings({ ...settings, address: e.target.value });
                  setSaved(false);
                }}
              />
              <p className="text-muted-foreground text-xs leading-relaxed">
                支持 HTTP、HTTPS、SOCKS5、SOCKS5H，例如 socks5h://127.0.0.1:1080。暂不支持需要账号密码的代理。
              </p>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-muted-foreground text-xs">保存后对新下载生效，进行中的下载继续使用原连接。</span>
            <Button onClick={() => void save()} disabled={busy || !ready}>
              {busy ? "保存中…" : "保存代理设置"}
            </Button>
          </div>
        </fieldset>
      )}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {saved && (
        <Alert>
          <AlertDescription>代理设置已保存，下次 Tokenizer 与 Embedding 模型下载将使用此设置。</AlertDescription>
        </Alert>
      )}
    </section>
  );
}
