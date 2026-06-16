import { useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { TOOLS } from "@/lib/tools";
import { Home, Server, Globe, Terminal, Link2, FileText } from "lucide-react";

const ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  ec2: Server,
  net: Globe,
  env: Terminal,
  nav: Link2,
  "pdf-viewer": FileText,
};

interface HomePageProps {
  enabledToolIds: Set<string>;
  onOpenTool: (id: string) => void;
}

export default function HomePage({ enabledToolIds, onOpenTool }: HomePageProps) {
  const [search, setSearch] = useState("");
  const [tag, setTag] = useState("");

  const toolList = useMemo(
    () => TOOLS.filter((t) => t.id !== "home" && enabledToolIds.has(t.id)),
    [enabledToolIds]
  );

  const allTags = useMemo(() => [...new Set(toolList.flatMap((t) => t.tags || []))].sort(), [toolList]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return toolList.filter((t) => {
      const matchSearch = !q || [t.label, t.desc || "", ...(t.tags || [])].some((s) => s.toLowerCase().includes(q));
      const matchTag = !tag || (t.tags || []).includes(tag);
      return matchSearch && matchTag;
    });
  }, [toolList, search, tag]);

  return (
    <div className="mx-auto max-w-6xl p-6">
      <ToolPageHead kicker="Home" title="工具" lead="搜索或按标签筛选，快速打开各功能模块。" />
      <div className="relative mb-4 max-w-md">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input className="pl-9 pr-9" placeholder="搜索工具…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="搜索工具" />
        {search && (
          <Button type="button" variant="ghost" size="icon" className="absolute right-1 top-1/2 h-7 w-7 -translate-y-1/2" onClick={() => setSearch("")} aria-label="清除搜索">
            <X className="h-4 w-4" />
          </Button>
        )}
      </div>
      <div className="mb-6 flex flex-wrap gap-2">
        <Badge variant={tag === "" ? "default" : "outline"} className="cursor-pointer" onClick={() => setTag("")}>
          全部
        </Badge>
        {allTags.map((t) => (
          <Badge key={t} variant={tag === t ? "default" : "outline"} className="cursor-pointer" onClick={() => setTag(t)}>
            {t}
          </Badge>
        ))}
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {filtered.map((t) => {
          const Icon = ICONS[t.id] ?? Home;
          return (
            <Card key={t.id} className="cursor-pointer transition-colors hover:border-primary/50" onClick={() => onOpenTool(t.id)}>
              <CardHeader className="flex flex-row items-start gap-3 space-y-0">
                <div className="rounded-lg bg-primary/10 p-2 text-primary">
                  <Icon className="h-5 w-5" />
                </div>
                <div>
                  <CardTitle className="text-base">{t.label}</CardTitle>
                  {t.desc && <CardDescription className="mt-1">{t.desc}</CardDescription>}
                </div>
              </CardHeader>
              {(t.tags?.length ?? 0) > 0 && (
                <CardContent className="flex flex-wrap gap-1 pt-0">
                  {t.tags!.map((tg) => (
                    <Badge key={tg} variant="secondary" className="text-xs">
                      {tg}
                    </Badge>
                  ))}
                </CardContent>
              )}
            </Card>
          );
        })}
      </div>
    </div>
  );
}
