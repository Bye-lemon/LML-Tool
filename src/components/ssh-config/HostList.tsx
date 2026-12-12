import { AlertTriangle, KeyRound, Plus, Search } from "@/components/ui/fluent-icons";
import { EmptyState } from "@/components/layout/EmptyState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { directiveOf, hostLabel, isWildcardPattern, type SshHostBlock, type SshIssue } from "@/lib/ssh-config";
import { cn } from "@/lib/utils";

interface SshHostListProps {
  hosts: SshHostBlock[];
  selectedId: string | null;
  issues: SshIssue[];
  search: string;
  onSearchChange: (value: string) => void;
  onSelect: (host: SshHostBlock) => void;
  onAdd: () => void;
}

function hostTarget(host: SshHostBlock): string {
  const hostname = directiveOf(host, "hostname")?.value;
  const user = directiveOf(host, "user")?.value;
  const port = directiveOf(host, "port")?.value;
  const target = hostname ?? host.patterns[0] ?? "未命名";
  return (user ? user + "@" : "") + target + (port ? ":" + port : "");
}

export function SshHostList({ hosts, selectedId, issues, search, onSearchChange, onSelect, onAdd }: SshHostListProps) {
  const query = search.trim().toLowerCase();
  const filtered = query
    ? hosts.filter((host) =>
        [
          host.patterns.join(" "),
          directiveOf(host, "hostname")?.value,
          directiveOf(host, "user")?.value,
          directiveOf(host, "port")?.value,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase()
          .includes(query),
      )
    : hosts;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex shrink-0 items-center justify-between gap-2">
        <div className="flex items-baseline gap-2">
          <h2 className="text-sm font-semibold">主机</h2>
          <span className="text-muted-foreground text-xs tabular-nums">{hosts.length} 个 Host 块</span>
        </div>
        <Button type="button" size="sm" variant="outline" onClick={onAdd}>
          <Plus />
          新建
        </Button>
      </div>

      <div className="relative shrink-0">
        <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
        <Input
          value={search}
          onChange={(event) => onSearchChange(event.target.value)}
          placeholder="搜索别名、主机名或用户"
          aria-label="搜索 SSH 主机"
          className="pl-8"
        />
      </div>

      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
        {hosts.length === 0 ? (
          <EmptyState
            icon={KeyRound}
            title="还没有主机"
            action={
              <Button type="button" size="sm" onClick={onAdd}>
                <Plus />
                新建主机
              </Button>
            }
          />
        ) : filtered.length === 0 ? (
          <p className="text-muted-foreground px-2 py-8 text-center text-sm">没有匹配的主机。</p>
        ) : (
          filtered.map((host) => {
            const hostIssues = issues.filter(
              (issue) => issue.line != null && issue.line >= host.startLine + 1 && issue.line <= host.endLine,
            );
            const active = host.id === selectedId;
            return (
              <button
                key={host.id}
                type="button"
                aria-pressed={active}
                onClick={() => onSelect(host)}
                className={cn(
                  "focus-windows w-full rounded-lg border px-3 py-2 text-left transition-colors",
                  active ? "border-primary/50 bg-accent" : "hover:bg-accent/50",
                )}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span className="truncate text-sm font-medium">{hostLabel(host)}</span>
                  {host.patterns.some(isWildcardPattern) && (
                    <span className="text-muted-foreground shrink-0 rounded border px-1 text-[10px] leading-4">
                      模式
                    </span>
                  )}
                  {hostIssues.length > 0 && (
                    <AlertTriangle
                      className="text-warning size-3.5 shrink-0"
                      role="img"
                      aria-label="此主机有配置提示"
                    />
                  )}
                </span>
                <span className="text-muted-foreground mt-0.5 block truncate font-mono text-xs">
                  {hostTarget(host)}
                </span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
