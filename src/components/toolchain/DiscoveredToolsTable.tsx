import { Link } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { ROUTES } from "@/lib/routes";
import type { DiscoveredToolDto, ToolVisibility } from "@/types/toolchain";
import { MonospacePath } from "./display";
import {
  TableBody,
  TableHeader,
  ToolchainEmptyState,
  ToolchainPathBox,
  ToolchainTable,
  ToolchainTableCell,
  ToolchainTableHead,
  ToolchainTableHeaderRow,
  ToolchainTableRow,
} from "./ToolchainTable";

const ECOSYSTEM_LABEL: Record<string, string> = {
  node: "Node",
  python: "Python",
  bun: "Bun",
  git: "Git",
};

const ECOSYSTEM_ROUTE: Record<string, string> = {
  node: ROUTES.toolchainsNode,
  python: ROUTES.toolchainsPython,
  bun: ROUTES.toolchainsBun,
  git: ROUTES.toolchainsGit,
};

function visibilityBadge(visibility: ToolVisibility) {
  switch (visibility) {
    case "in_path":
      return (
        <Badge variant="success" className="text-[10px]">
          PATH 可用
        </Badge>
      );
    case "off_path":
      return (
        <Badge variant="warning" className="text-[10px]">
          未进 PATH
        </Badge>
      );
    default:
      return (
        <Badge variant="outline" className="text-[10px]">
          未找到
        </Badge>
      );
  }
}

export function DiscoveredToolsTable({
  tools,
  appendingTool,
  onAppendPath,
}: {
  tools: DiscoveredToolDto[];
  appendingTool?: string | null;
  onAppendPath?: (tool: DiscoveredToolDto) => void;
}) {
  if (tools.length === 0) {
    return <ToolchainEmptyState message="未检测到 CLI 工具" />;
  }

  return (
    <ToolchainTable>
      <TableHeader>
        <ToolchainTableHeaderRow>
          <ToolchainTableHead align="left" className="w-28">
            工具
          </ToolchainTableHead>
          <ToolchainTableHead className="w-24">生态</ToolchainTableHead>
          <ToolchainTableHead className="w-28">可见性</ToolchainTableHead>
          <ToolchainTableHead className="w-24">版本</ToolchainTableHead>
          <ToolchainTableHead align="left">路径</ToolchainTableHead>
          {onAppendPath ? (
            <ToolchainTableHead align="right" className="w-36">
              操作
            </ToolchainTableHead>
          ) : null}
        </ToolchainTableHeaderRow>
      </TableHeader>
      <TableBody>
        {tools.map((tool, index) => {
          const canAppend =
            tool.visibility === "off_path" && Boolean(tool.path_dir_hint?.trim() || tool.path_off_path?.trim());

          return (
            <ToolchainTableRow
              key={tool.name}
              variant={tool.visibility === "off_path" ? "warning" : "default"}
              staggerIndex={index}
            >
              <ToolchainTableCell align="left" className="font-medium">
                {tool.name}
              </ToolchainTableCell>
              <ToolchainTableCell>
                <Link
                  to={ECOSYSTEM_ROUTE[tool.ecosystem] ?? ROUTES.toolchainsDev}
                  className="text-primary text-xs font-medium underline-offset-4 hover:underline"
                >
                  {ECOSYSTEM_LABEL[tool.ecosystem] ?? tool.ecosystem}
                </Link>
              </ToolchainTableCell>
              <ToolchainTableCell>{visibilityBadge(tool.visibility)}</ToolchainTableCell>
              <ToolchainTableCell className="font-mono text-xs">{tool.version?.trim() || "—"}</ToolchainTableCell>
              <ToolchainTableCell align="left" className="min-w-0">
                {tool.path ? (
                  <div className="space-y-1.5">
                    <ToolchainPathBox>
                      <MonospacePath value={tool.path} />
                    </ToolchainPathBox>
                    {tool.visibility === "off_path" && tool.path_dir_hint ? (
                      <p className="text-muted-foreground text-[11px] leading-relaxed">
                        建议加入 PATH：<code className="font-mono">{tool.path_dir_hint}</code>
                      </p>
                    ) : null}
                  </div>
                ) : (
                  <span className="text-muted-foreground text-xs">{tool.hint ?? "—"}</span>
                )}
              </ToolchainTableCell>
              {onAppendPath ? (
                <ToolchainTableCell align="right">
                  {canAppend ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={appendingTool != null}
                      onClick={() => onAppendPath(tool)}
                    >
                      {appendingTool === tool.name ? <Spinner size="xs" /> : null}
                      加入用户 PATH
                    </Button>
                  ) : null}
                </ToolchainTableCell>
              ) : null}
            </ToolchainTableRow>
          );
        })}
      </TableBody>
    </ToolchainTable>
  );
}
