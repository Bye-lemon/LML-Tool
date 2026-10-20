import { useEffect, useState } from "react";
import { MoreHorizontal, Moon, Sun, Power, Search } from "lucide-react";
import { Ec2InstanceTable, type Ec2InstanceRow } from "@/components/ec2/Ec2InstanceTable";
import { CodeStatsTable } from "@/components/code-stats/CodeStatsTable";
import { VersionPicker } from "@/components/development/VersionPicker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import type { CodeStatsReport } from "@/types/code-stats";

const initial: Ec2InstanceRow[] = Array.from({ length: 12 }, (_, index) => ({
  key: `config-${index}`,
  id: `i-0a71b29c${String(index).padStart(8, "0")}`,
  alias: ["应用服务", "后台任务", "开发环境", "数据分析"][index % 4] + `-${index + 1}`,
  state: index % 3 === 0 ? "stopped" : "running",
  type: index % 2 ? "t3.large" : "t3.micro",
  ip: index % 3 === 0 ? "" : `10.20.1.${index + 10}`,
}));
const files = Array.from({ length: 105 }, (_, index) => ({
  path: `src/modules/module-${index + 1}.ts`,
  language: index % 2 ? "TypeScript" : "Rust",
  code: 100 + index,
  comments: 20,
  blanks: 10,
  lines: 130 + index,
}));
const report: CodeStatsReport = {
  root: "D:\\workspace",
  options: { path: "D:\\workspace", excludes: [], includeHidden: false, respectIgnore: true },
  files,
  filesTruncated: false,
  warnings: [],
  elapsedMs: 1200,
  scannedAt: "2026-10-19T10:00:00Z",
  languages: [
    { language: "TypeScript", files: 52, code: 7800, comments: 1040, blanks: 520, lines: 9360 },
    { language: "Rust", files: 53, code: 8160, comments: 1060, blanks: 530, lines: 9750 },
  ],
  totals: { files: 105, code: 15960, comments: 2100, blanks: 1050, lines: 19110 },
};

export function MigrationPreview() {
  const [tab, setTab] = useState("ec2");
  const [dark, setDark] = useState(new URLSearchParams(location.search).get("theme") === "dark");
  const [instances, setInstances] = useState(initial);
  const [query, setQuery] = useState("");
  const [large, setLarge] = useState(false);
  const [language, setLanguage] = useState("");
  const [version, setVersion] = useState("22.14.0");
  const [status, setStatus] = useState("");
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);
  const rows = large
    ? Array.from({ length: 10000 }, (_, index) => ({
        ...initial[index % initial.length],
        key: `large-${index}`,
        alias: `计算节点-${String(index + 1).padStart(5, "0")}`,
      }))
    : instances;
  const filtered = rows.filter((row) =>
    [row.alias, row.id, row.type, row.ip, row.state].some((value) => value.toLowerCase().includes(query.toLowerCase())),
  );
  const action = (row: Ec2InstanceRow, next: string) => {
    setInstances((current) => current.map((item) => (item.key === row.key ? { ...item, state: next } : item)));
    setStatus(`${row.alias} · ${next === "running" ? "运行中" : "已停止"}`);
  };
  return (
    <main className="mx-auto max-w-[1440px] space-y-5 p-5">
      <header className="flex items-center justify-between border-b pb-4">
        <h1 className="text-xl font-semibold">DataGrid</h1>
        <Button variant="ghost" size="icon" tooltip={dark ? "切换浅色" : "切换深色"} onClick={() => setDark(!dark)}>
          {dark ? <Sun /> : <Moon />}
        </Button>
      </header>
      <nav className="flex flex-wrap gap-2" aria-label="数据视图">
        {[
          ["ec2", "EC2 实例"],
          ["code", "代码统计"],
          ["versions", "工具版本"],
        ].map(([value, label]) => (
          <Button
            key={value}
            variant={tab === value ? "secondary" : "ghost"}
            aria-pressed={tab === value}
            onClick={() => setTab(value)}
          >
            {label}
          </Button>
        ))}
      </nav>
      <section className="bg-card overflow-hidden rounded-lg border p-4">
        {tab === "ec2" ? (
          <>
            <div className="mb-4 flex flex-wrap items-center gap-3">
              <h2 className="mr-auto text-base font-semibold">实例列表</h2>
              <Button
                size="sm"
                variant={!large ? "secondary" : "ghost"}
                onClick={() => {
                  setLarge(false);
                  setQuery("");
                }}
              >
                12 台
              </Button>
              <Button
                size="sm"
                variant={large ? "secondary" : "ghost"}
                onClick={() => {
                  setLarge(true);
                  setQuery("");
                }}
              >
                10,000 台
              </Button>
              <div className="relative">
                <Search className="text-muted-foreground absolute top-2.5 left-2.5 size-4" />
                <Input
                  aria-label="搜索实例"
                  className="pl-9"
                  placeholder="搜索实例"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </div>
            </div>
            <Ec2InstanceTable
              instances={filtered}
              renderStatus={(row) => (
                <Badge variant={row.state === "running" ? "secondary" : "outline"}>
                  {row.state === "running" ? "运行中" : "已停止"}
                </Badge>
              )}
              renderActions={(row) => (
                <div className="inline-flex items-center gap-1.5">
                  {row.state === "stopped" && (
                    <Button size="sm" className="h-8 px-2.5" disabled={large} onClick={() => action(row, "running")}>
                      <Power className="size-3.5" />
                      开机
                    </Button>
                  )}
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button size="icon" variant="outline" className="size-8" aria-label={`${row.alias}更多操作`}>
                        <MoreHorizontal />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => setStatus(`${row.alias} · ${row.id}`)}>详情</DropdownMenuItem>
                      {row.state === "running" && (
                        <DropdownMenuItem disabled={large} onSelect={() => action(row, "stopped")}>
                          关机
                        </DropdownMenuItem>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              )}
            />
            <div className="text-muted-foreground mt-3 flex justify-between text-xs">
              <span>共 {filtered.length.toLocaleString()} 台实例</span>
              <span role="status">{status}</span>
            </div>
          </>
        ) : tab === "code" ? (
          <CodeStatsTable report={report} language={language} onLanguageChange={setLanguage} />
        ) : (
          <VersionPicker
            value={version}
            onSelect={setVersion}
            output={null}
            rows={["24.1.0", "22.14.0", "20.19.0"].map((value) => ({
              version: value,
              installed: value !== "24.1.0",
              active: value === "22.14.0",
              default: value === "22.14.0",
            }))}
          />
        )}
      </section>
    </main>
  );
}
