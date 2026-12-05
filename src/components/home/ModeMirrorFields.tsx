import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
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
  return (
    <div className="space-y-3">
      <p className="text-muted-foreground text-xs">随模式保存；项目或终端配置可能覆盖此处镜像。</p>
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
        const update = (change: Partial<NonNullable<EnvironmentScene["mirrors"]>[number]> | null) =>
          onChange([
            ...value.filter((item) => item.source !== id),
            ...(change
              ? [
                  {
                    source: id,
                    scope: current?.scope ?? (id === "rustup" || id === "go" ? "env" : "file"),
                    value: current?.value ?? "",
                    ...change,
                  },
                ]
              : []),
          ]);
        return (
          <div key={id} className="space-y-1.5 border-t pt-3 first:border-t-0 first:pt-0">
            <div className="responsive-fields gap-3">
              <div className="space-y-1">
                <Label htmlFor={`mode-mirror-${id}`}>{label}</Label>
                <Select
                  value={selected}
                  onValueChange={(choice) =>
                    update(
                      choice === "keep" ? null : { value: options.find((item) => item.id === choice)?.value ?? "" },
                    )
                  }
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
              {current && (
                <div className="space-y-1">
                  <Label htmlFor={`mode-mirror-scope-${id}`}>写入层</Label>
                  <Select value={current.scope} onValueChange={(scope) => update({ scope: scope as "env" | "file" })}>
                    <SelectTrigger id={`mode-mirror-scope-${id}`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {!["rustup", "go"].includes(id) && <SelectItem value="file">用户配置文件</SelectItem>}
                      <SelectItem value="env">用户环境变量</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>
            {current && (
              <Input
                aria-label={`${label} 镜像地址`}
                value={current.value}
                onChange={(event) => update({ value: event.target.value })}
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
