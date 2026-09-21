import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/components/ui/table";
import { RawOutputDialog } from "@/components/development/RawOutputDialog";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import type { ManagedVersion } from "@/lib/development-versions";

export function VersionPicker({
  rows,
  value,
  onSelect,
  output,
}: {
  rows: ManagedVersion[];
  value: string;
  onSelect: (version: string) => void;
  output: string | null;
}) {
  const [search, setSearch] = useState("");
  const filtered = rows.filter((row) => row.version.toLowerCase().includes(search.toLowerCase()));
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <Input
          aria-label="筛选版本"
          placeholder="筛选版本"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        {output !== null && <RawOutputDialog title="版本查询原始输出" output={output} />}
      </div>
      <div className="max-h-[clamp(14rem,36dvh,32rem)] overflow-auto rounded-md border">
        <Table unwrapped className="w-full text-sm">
          <TableHeader className="fluent-toolbar sticky top-0">
            <TableRow>
              <TableHead className="p-2 text-left">版本</TableHead>
              <TableHead className="p-2 text-left">状态</TableHead>
              <TableHead className="p-2 text-right">选择</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.map((row) => (
              <TableRow key={row.version} className={value === row.version ? "bg-accent border-t" : "border-t"}>
                <TableCell className="p-2 font-mono">{row.version}</TableCell>
                <TableCell className="p-2">
                  {row.statusLabel ??
                    (row.installed ? "已安装" : row.detected ? "检测到 · 安装归属待核验" : "可用 · 安装状态待核验")}
                  {row.default && (
                    <Badge variant="secondary" className="ml-2">
                      默认
                    </Badge>
                  )}
                  {row.active && (
                    <Badge variant="secondary" className="ml-2">
                      当前使用
                    </Badge>
                  )}
                </TableCell>
                <TableCell className="p-2 text-right">
                  <Button
                    size="sm"
                    variant={value === row.version ? "secondary" : "outline"}
                    aria-label={`选择版本 ${row.version}`}
                    aria-pressed={value === row.version}
                    onClick={() => onSelect(row.version)}
                  >
                    选择
                  </Button>
                </TableCell>
              </TableRow>
            ))}
            {!filtered.length && (
              <TableRow>
                <TableCell colSpan={3} className="text-muted-foreground p-3">
                  {rows.length
                    ? "没有匹配的版本。"
                    : output === null
                      ? "暂无版本列表，请查询可用版本。"
                      : "未识别到版本，请检查原始输出或手动指定。"}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
