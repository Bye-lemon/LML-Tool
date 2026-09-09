import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent } from "@/components/ui/card";
import {
  listProjectSessions,
  saveProjectSession,
  previewProjectSession,
  startProjectSession,
  parseSessionArgs,
  parseSessionVariables,
  type SessionProfile,
  type SessionPreview,
} from "@/lib/project-sessions";
const blank = (): SessionProfile => ({
  id: crypto.randomUUID(),
  name: "",
  directory: "",
  program: "",
  args: [],
  variables: {},
  showConsole: true,
});
export default function ProjectSessionPanel() {
  const [saved, setSaved] = useState<SessionProfile[]>([]);
  const [profile, setProfile] = useState<SessionProfile>(blank);
  const [args, setArgs] = useState("[]");
  const [variables, setVariables] = useState("");
  const [preview, setPreview] = useState<SessionPreview | null>(null);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const revision = useRef(0);
  useEffect(() => {
    let disposed = false;
    const lifetime = { revision };
    listProjectSessions()
      .then((data) => {
        if (!disposed) setSaved(data);
      })
      .catch((e) => {
        if (!disposed) setError(String(e));
      })
      .finally(() => {
        if (!disposed) setLoading(false);
      });
    return () => {
      disposed = true;
      lifetime.revision.current++;
    };
  }, []);
  const edit = (next: Partial<SessionProfile>) => {
    revision.current++;
    setProfile((p) => ({ ...p, ...next }));
    setPreview(null);
    setStatus("");
  };
  const select = (next: SessionProfile) => {
    revision.current++;
    setProfile(next);
    setArgs(JSON.stringify(next.args));
    setVariables(
      Object.entries(next.variables)
        .map(([key, value]) => `${key}=${value}`)
        .join("\n"),
    );
    setPreview(null);
    setError("");
    setStatus("");
  };
  const getProfile = () => ({ ...profile, args: parseSessionArgs(args), variables: parseSessionVariables(variables) });
  const run = async (action: "save" | "preview" | "start") => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setStatus("");
    const current = revision.current;
    try {
      if (action === "save") {
        const next = await saveProjectSession(getProfile());
        if (current === revision.current) {
          setSaved(next);
          setStatus("会话配置已保存");
        }
      }
      if (action === "preview") {
        const next = await previewProjectSession(getProfile());
        if (current === revision.current) setPreview(next);
      }
      if (action === "start" && preview) {
        const token = preview.token;
        setPreview(null);
        const next = await startProjectSession(token);
        if (current === revision.current) setStatus(`已启动会话进程 PID ${next.pid}；环境变量仅用于该子进程及其后代。`);
      }
    } catch (e) {
      if (current === revision.current) setError(String(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  return (
    <div className="space-y-4">
      <p className="text-muted-foreground text-sm">
        会话继承应用环境，再用下方变量覆盖；不会修改用户注册表或全局
        PATH。点击确认后启动所选程序，程序自身可能修改项目文件。
      </p>
      {error && (
        <p role="alert" className="text-destructive whitespace-pre-wrap">
          {error}
        </p>
      )}
      {status && <p role="status">{status}</p>}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={busy || loading} onClick={() => select(blank())}>
          新建项目会话
        </Button>
        {saved.map((item) => (
          <Button
            key={item.id}
            variant={item.id === profile.id ? "secondary" : "outline"}
            disabled={busy}
            onClick={() => select(item)}
          >
            {item.name}
          </Button>
        ))}
      </div>
      <Card>
        <CardContent className="grid gap-4 p-4 md:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="session-name">会话名称</Label>
            <Input
              id="session-name"
              value={profile.name}
              disabled={busy}
              onChange={(e) => edit({ name: e.target.value })}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="session-directory">项目目录（绝对路径）</Label>
            <Input
              id="session-directory"
              value={profile.directory}
              disabled={busy}
              onChange={(e) => edit({ directory: e.target.value })}
            />
          </div>
          <div className="space-y-2 md:col-span-2">
            <Label htmlFor="session-program">程序（.exe 完整路径）</Label>
            <Input
              id="session-program"
              value={profile.program}
              disabled={busy}
              onChange={(e) => edit({ program: e.target.value })}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="session-args">参数（JSON 字符串数组）</Label>
            <Textarea
              id="session-args"
              value={args}
              disabled={busy}
              onChange={(e) => {
                edit({});
                setArgs(e.target.value);
              }}
            />
            <p className="text-muted-foreground text-xs">每个数组元素作为独立参数传入；不会拼接 shell 命令。</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="session-variables">环境变量（每行 NAME=value）</Label>
            <Textarea
              id="session-variables"
              value={variables}
              disabled={busy}
              onChange={(e) => {
                edit({});
                setVariables(e.target.value);
              }}
            />
            <p className="text-muted-foreground text-xs">等号后的空格按原值保留；# 开头行和空行忽略。</p>
          </div>
          <div className="flex items-center gap-2 md:col-span-2">
            <Switch
              id="session-console"
              checked={profile.showConsole}
              disabled={busy}
              onCheckedChange={(showConsole) => edit({ showConsole })}
            />
            <Label htmlFor="session-console">为控制台程序打开新窗口</Label>
          </div>
        </CardContent>
      </Card>
      <p className="text-muted-foreground text-xs">
        保存会更新当前会话配置，包含环境变量值，以本地明文写入用户应用目录的 config.toml 的 project_sessions 段。
      </p>
      <div className="flex gap-2">
        <Button variant="outline" disabled={busy || loading} onClick={() => void run("save")}>
          保存会话配置
        </Button>
        <Button disabled={busy || loading} onClick={() => void run("preview")}>
          {busy ? "处理中…" : "预览启动"}
        </Button>
      </div>
      {preview && (
        <Card>
          <CardContent className="space-y-3 p-4">
            <h3 className="font-semibold">启动前预览</h3>
            <dl className="space-y-2 text-sm">
              <div>
                <dt>目录</dt>
                <dd className="break-all">{preview.profile.directory}</dd>
              </div>
              <div>
                <dt>程序</dt>
                <dd className="break-all">{preview.profile.program}</dd>
              </div>
              <div>
                <dt>参数（逐项传入）</dt>
                <dd className="break-all">{JSON.stringify(preview.profile.args)}</dd>
              </div>
              <div>
                <dt>子进程环境覆盖</dt>
                <dd>
                  <pre className="max-h-48 overflow-auto whitespace-pre-wrap">
                    {JSON.stringify(preview.profile.variables, null, 2)}
                  </pre>
                </dd>
              </div>
            </dl>
            <p className="text-muted-foreground text-xs">
              此确认在 5 分钟内有效，启动一次后失效。关闭本页面不会结束已启动的进程。
            </p>
            <Button disabled={busy} onClick={() => void run("start")}>
              确认启动会话
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => setPreview(null)}>
              取消预览
            </Button>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
