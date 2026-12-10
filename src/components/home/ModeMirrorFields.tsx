import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { sourcePresets } from "@/lib/development-source-presets";
import { listDevelopmentCustomSources } from "@/lib/development-workbench-api";
import type { EnvironmentScene } from "@/lib/environment-scenes";
import { isTauriRuntime } from "@/lib/tools-constants";

const sources = [
  ["npm", "npm"],
  ["bun", "Bun"],
  ["pip", "pip / PyPI"],
  ["uv", "uv / PyPI"],
  ["rustup", "Rust 工具链"],
  ["cargo", "Cargo crates.io"],
  ["go", "Go 模块"],
];
type Scope = NonNullable<EnvironmentScene["mirrors"]>[number]["scope"];
type Layers = { file: boolean; env: boolean };
const envOnly = (id: string) => id === "rustup" || id === "go";
function layersOf(scope: Scope): Layers {
  return { file: scope !== "env", env: scope !== "file" };
}
function scopeOf(layers: Layers): Scope | null {
  if (layers.file && layers.env) return "both";
  if (layers.file) return "file";
  if (layers.env) return "env";
  return null;
}
export function ModeMirrorFields({
  value = [],
  onChange,
}: {
  value: NonNullable<EnvironmentScene["mirrors"]>;
  onChange: (value: NonNullable<EnvironmentScene["mirrors"]>) => void;
}) {
  const saved = useQuery({
    queryKey: ["development-workbench", "custom-sources"],
    queryFn: listDevelopmentCustomSources,
    enabled: isTauriRuntime(),
    retry: false,
  });
  // 取消全部勾选会回到「不修改」；保留地址，便于重新勾选时不用重填。
  const [remembered, setRemembered] = useState<Record<string, string>>({});
  return (
    <div className="space-y-3">
      <p className="text-muted-foreground text-xs">
        随模式保存；同时勾选两层写入同一地址，多数工具以环境变量为准。项目或终端配置可能覆盖此处镜像。
      </p>
      {saved.isError && (
        <p role="alert" className="text-destructive text-sm">
          我的镜像未能加载；仍可选择内置地址或手动填写。
        </p>
      )}
      {sources.map(([id, label]) => {
        const current = value.find((item) => item.source === id);
        const options = [
          ...sourcePresets(id).map((item) => ({ id: "preset:" + item.id, name: item.label, value: item.value })),
          ...(saved.data ?? [])
            .filter((item) => item.source === id)
            .map((item) => ({ id: "saved:" + item.id, name: item.name, value: item.value })),
        ];
        const selected = current ? (options.find((item) => item.value === current.value)?.id ?? "custom") : "keep";
        const layers = current ? layersOf(current.scope) : { file: false, env: false };
        const address = current?.value ?? remembered[id] ?? "";
        const commit = (next: { scope: Scope; value: string } | null) => {
          const rest = value.filter((item) => item.source !== id);
          if (!next) {
            if (current) setRemembered((previous) => ({ ...previous, [id]: current.value }));
            onChange(rest);
            return;
          }
          onChange([...rest, { source: id, ...next }]);
        };
        const setLayers = (next: Layers) => {
          const scope = scopeOf(next);
          commit(scope ? { scope, value: address } : null);
        };
        return (
          <div key={id} className="space-y-1.5 border-t pt-3 first:border-t-0 first:pt-0">
            <div className="responsive-fields gap-3">
              <div className="space-y-1">
                <Label htmlFor={`mode-mirror-${id}`}>{label}</Label>
                <Select
                  value={selected}
                  onValueChange={(choice) => {
                    if (choice === "keep") {
                      commit(null);
                      return;
                    }
                    commit({
                      scope: current?.scope ?? (envOnly(id) ? "env" : "file"),
                      value: options.find((item) => item.id === choice)?.value ?? address,
                    });
                  }}
                >
                  <SelectTrigger id={`mode-mirror-${id}`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="keep">不修改</SelectItem>
                    {options.map((item) => (
                      <SelectItem key={item.id} value={item.id}>
                        {item.name}
                      </SelectItem>
                    ))}
                    <SelectItem value="custom">自定义地址</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label>写入层</Label>
                <div className="flex flex-wrap items-center gap-4 pt-1.5">
                  {!envOnly(id) && (
                    <label htmlFor={`mode-mirror-file-${id}`} className="flex items-center gap-2 text-sm">
                      <Checkbox
                        id={`mode-mirror-file-${id}`}
                        checked={layers.file}
                        onCheckedChange={(checked) => setLayers({ ...layers, file: checked === true })}
                      />
                      用户配置文件
                    </label>
                  )}
                  <label htmlFor={`mode-mirror-env-${id}`} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      id={`mode-mirror-env-${id}`}
                      checked={layers.env}
                      onCheckedChange={(checked) => setLayers({ ...layers, env: checked === true })}
                    />
                    用户环境变量
                  </label>
                </div>
              </div>
            </div>
            {current && (
              <Input
                aria-label={`${label} 镜像地址`}
                value={current.value}
                onChange={(event) => commit({ scope: current.scope, value: event.target.value })}
                className="font-mono text-xs"
              />
            )}
          </div>
        );
      })}
      <Link to="/mirrors" className="text-primary text-sm underline">
        管理我的镜像
      </Link>
    </div>
  );
}
