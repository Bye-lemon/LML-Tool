import { NativeSelect } from "@/components/ui/native-select";
import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { StaggerList } from "@/components/layout/motion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FileDropzone } from "@/components/ui/file-dropzone";
import {
  cancelProjectDependencyOperation,
  dependencyStatusLabel,
  listProjectDependencyOperations,
  previewProjectDependencies,
  scanProjectDependencies,
  startProjectDependencies,
  type DependencyRequest,
  type DependencyScan,
  type DependencyPlan,
  type DependencyOperation,
} from "@/lib/project-dependencies";

export default function ProjectDependenciesPage() {
  const [request, setRequest] = useState<DependencyRequest>({
    project: "",
    python: "",
    action: "install",
    packages: "",
    requirements: "",
  });
  const [scan, setScan] = useState<DependencyScan | null>(null);
  const [plan, setPlan] = useState<DependencyPlan | null>(null);
  const [operations, setOperations] = useState<DependencyOperation[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const running = operations.some((op) => op.status === "running");
  const disabled = busy || running;
  useEffect(() => {
    let alive = true;
    const refresh = () =>
      listProjectDependencyOperations()
        .then((items) => {
          if (alive) setOperations(items);
        })
        .catch((e: unknown) => {
          if (alive) setError(String(e));
        });
    void refresh();
    const timer = window.setInterval(() => void refresh(), 1500);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);
  const change = <K extends keyof DependencyRequest>(key: K, value: DependencyRequest[K]) => {
    setRequest((old) => ({ ...old, [key]: value }));
    setPlan(null);
    if (key === "project" || key === "python") setScan(null);
  };
  const perform = async (action: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };
  const pick = (key: "project" | "python" | "requirements") =>
    perform(async () => {
      const value = await open({
        directory: key === "project",
        multiple: false,
        filters: key === "requirements" ? [{ name: "Requirements", extensions: ["txt", "in"] }] : undefined,
        title: key === "project" ? "选择项目目录" : key === "python" ? "选择 Python 解释器" : "选择 requirements 文件",
      });
      if (typeof value === "string") {
        if (key === "requirements" && !/\.(txt|in)$/i.test(value))
          throw new Error("请选择 .txt 或 .in 格式的 requirements 文件。");
        change(key, value);
      }
    });
  return (
    <>
      <ToolPageHead
        title="Python 项目依赖"
        help="解释器由绝对路径指定，不依赖终端激活状态。修改仅限虚拟环境；uv sync 限独立项目 .venv，依据已有锁文件同步，首版不支持 uv workspace。"
      />
      <div className="space-y-4">
        <section className="bg-card/60 space-y-3 rounded-md border p-4" aria-label="项目与解释器">
          {(
            [
              ["project", "项目目录"],
              ["python", "Python 解释器"],
            ] as const
          ).map(([key, label]) => (
            <div key={key} className="space-y-1">
              <label className="text-sm font-medium" htmlFor={`dependency-${key}`}>
                {label}
              </label>
              <div className="flex gap-2">
                <Input
                  id={`dependency-${key}`}
                  value={request[key]}
                  disabled={disabled}
                  onChange={(event) => change(key, event.target.value)}
                />
                <Button variant="outline" disabled={disabled} onClick={() => void pick(key)}>
                  选择
                </Button>
              </div>
            </div>
          ))}
          <Button
            disabled={disabled || !request.project || !request.python}
            onClick={() =>
              void perform(async () => {
                setScan(await scanProjectDependencies(request));
              })
            }
          >
            检查环境与依赖
          </Button>
          {scan && (
            <div className="space-y-1 text-sm break-all">
              <p>实际解释器：{scan.executable}</p>
              <p>
                环境：{scan.isVenv ? "虚拟环境" : "基础解释器（仅查看）"} · {scan.prefix}
              </p>
              <p>基础环境：{scan.basePrefix}</p>
              <p>pip check 退出码：{scan.checkExitCode ?? "不可用"}</p>
              <pre className="bg-muted overflow-auto rounded p-3 whitespace-pre-wrap">{scan.checkOutput}</pre>
            </div>
          )}
        </section>
        <section className="bg-card/60 space-y-3 rounded-md border p-4" aria-label="依赖操作">
          <label htmlFor="dependency-action" className="text-sm font-medium">
            操作
          </label>
          <NativeSelect
            id="dependency-action"
            className="bg-background w-full rounded-md border p-2 text-sm"
            value={request.action}
            disabled={disabled}
            onChange={(event) => change("action", event.target.value as DependencyRequest["action"])}
          >
            <option value="install">安装包</option>
            <option value="requirements">安装 requirements</option>
            <option value="sync">uv sync</option>
          </NativeSelect>
          {request.action === "install" && (
            <div className="space-y-1">
              <label htmlFor="dependency-packages" className="text-sm">
                包规格（包名、extras、版本约束；空格分隔）
              </label>
              <Input
                id="dependency-packages"
                disabled={disabled}
                value={request.packages}
                onChange={(event) => change("packages", event.target.value)}
              />
            </div>
          )}
          {request.action === "requirements" && (
            <>
              <FileDropzone
                label="选择 requirements 文件"
                variant="button"
                disabled={disabled}
                accept=".txt,.in"
                onNativePick={() => void pick("requirements")}
                onFiles={() => setError("浏览器拖拽无法授权磁盘路径，请使用选择文件按钮。")}
                hint="仅支持逐行包规格与注释，不支持嵌套文件、URL 或 pip 选项。"
              />
              <p className="text-sm break-all">{request.requirements || "未选择文件"}</p>
            </>
          )}
          {request.action === "sync" && (
            <p className="text-sm text-amber-700 dark:text-amber-300">
              将同步项目 .venv，可能移除锁文件未声明的包。必须先查看 dry run 并确认。
            </p>
          )}
          <Button
            disabled={disabled || !request.project || !request.python}
            onClick={() =>
              void perform(async () => {
                setPlan(null);
                setPlan(await previewProjectDependencies(request));
              })
            }
          >
            运行 Dry run
          </Button>
          {plan && (
            <div className="space-y-3 rounded-md border p-3">
              <p className="text-sm font-medium break-all">影响范围：{plan.project}</p>
              <p className="text-sm break-all">解释器：{plan.python}</p>
              <p className="text-sm">{plan.impact}</p>
              <pre className="bg-muted max-h-72 overflow-auto rounded p-3 text-xs whitespace-pre-wrap">
                {plan.dryRun}
              </pre>
              <details className="text-xs">
                <summary>执行参数</summary>
                <pre className="whitespace-pre-wrap">{JSON.stringify(plan.command, null, 2)}</pre>
              </details>
              <Button
                disabled={disabled}
                onClick={() =>
                  void perform(async () => {
                    const op = await startProjectDependencies(plan.token);
                    setOperations((items) => [op, ...items]);
                    setPlan(null);
                    setScan(null);
                  })
                }
              >
                确认上述影响并执行
              </Button>
            </div>
          )}
        </section>
        {busy && (
          <p role="status" className="text-sm">
            正在处理，依赖解析可能需要访问网络。
          </p>
        )}
        {error && (
          <p role="alert" className="text-destructive text-sm whitespace-pre-wrap">
            {error}
          </p>
        )}
        {scan && (
          <section className="rounded-md border p-4">
            <h2 className="mb-2 text-sm font-semibold">已安装包（{scan.packages.length}）</h2>
            <div className="max-h-80 overflow-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr>
                    <th>包名</th>
                    <th>版本</th>
                  </tr>
                </thead>
                <tbody>
                  {scan.packages.map((pkg) => (
                    <tr key={pkg.name}>
                      <td className="py-1">{pkg.name}</td>
                      <td>{pkg.version}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">最近 50 次操作记录</h2>
          <StaggerList className="space-y-2">
            {operations.map((op) => (
              <article key={op.id} className="space-y-2 rounded-md border p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    {dependencyStatusLabel(op.status)} · {op.action} · {new Date(op.startedAtMs).toLocaleString()}
                  </span>
                  {op.status === "running" && (
                    <Button
                      variant="outline"
                      onClick={() =>
                        void perform(async () => {
                          await cancelProjectDependencyOperation(op.id);
                        })
                      }
                    >
                      取消任务
                    </Button>
                  )}
                </div>
                <p className="break-all">{op.project}</p>
                <p>退出码：{op.exitCode ?? "未产生"}</p>
                {op.output && (
                  <pre className="bg-muted max-h-60 overflow-auto rounded p-2 text-xs whitespace-pre-wrap">
                    {op.output}
                  </pre>
                )}
              </article>
            ))}
          </StaggerList>
        </section>
      </div>
    </>
  );
}
