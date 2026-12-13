import { LabModeTabs } from "@/components/layout/LabModeTabs";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { HelpTooltip } from "@/components/ui/tooltip";
import { downloadBlob } from "@/lib/browser-download";
import type { RegexStructure, RegexStructureNode } from "@/lib/nlp-pattern-ast";
import { runRegexStructureWorker } from "@/lib/nlp-pattern-client";
import { useNlpResource } from "@/lib/nlp-resources";
import { useCallback, useEffect, useRef, useState } from "react";
import { RegexStateGraph } from "./RegexStateGraph";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/layout/EmptyState";
import { DrawerArt } from "@/components/layout/state-art";
import { STATE_COPY } from "@/lib/state-copy";

export function RegexStructureGraph({
  source,
  flags,
  onSelect,
}: {
  source: string;
  flags: string;
  onSelect: (start: number, end: number) => void;
}) {
  const [structure, setStructure] = useState<RegexStructure | null>(null);
  const [selected, setSelected] = useState<RegexStructureNode | null>(null);
  const [view, setView] = useState<"ast" | "nfa">("ast");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const task = useRef<AbortController | null>(null);
  useNlpResource({
    source: "正则 AST 结构",
    kind: "json",
    filename: "regex-structure.json",
    description: "真实 AST 节点及表达式位置",
    getText: useCallback(
      () => (structure ? JSON.stringify({ schema: "lml-regex-structure", version: 1, ...structure }, null, 2) : ""),
      [structure],
    ),
    enabled: !!structure,
  });
  const [previousInput, setPreviousInput] = useState({ source, flags });
  if (previousInput.source !== source || previousInput.flags !== flags) {
    setPreviousInput({ source, flags });
    setStructure(null);
    setSelected(null);
    setError("");
    setBusy(false);
  }
  useEffect(() => {
    task.current?.abort();
    return () => task.current?.abort();
  }, [source, flags]);
  async function parse() {
    task.current?.abort();
    const controller = new AbortController();
    task.current = controller;
    setBusy(true);
    setError("");
    setStructure(null);
    setSelected(null);
    try {
      const next = await runRegexStructureWorker(source, flags, controller.signal);
      if (!controller.signal.aborted) setStructure(next);
    } catch (error) {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : String(error));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  const select = (node: RegexStructureNode) => {
    setSelected(node);
    onSelect(node.start, node.end);
  };
  return (
    <Card as="section" className="space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold">正则语法结构</h2>
            <HelpTooltip label="正则语法结构说明">
              AST 表示表达式的语法层次，不是引擎执行轨迹。点击节点可定位对应表达式。
            </HelpTooltip>
          </div>
        </div>
        <Button variant="outline" disabled={busy} onClick={() => void parse()}>
          {busy ? "解析中…" : "解析结构（不执行匹配）"}
        </Button>
      </div>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {structure ? (
        <>
          <LabModeTabs
            label="可视化视图"
            value={view}
            onChange={setView}
            options={[
              { value: "ast", label: "语法树 AST" },
              { value: "nfa", label: "状态机 NFA" },
            ]}
          />
          {view === "nfa" && <RegexStateGraph nfa={structure.nfa} error={structure.nfaError} onSelect={onSelect} />}
          <div hidden={view !== "ast"} className="space-y-4">
            <p className="text-muted-foreground text-xs">
              {structure.parser} · {structure.nodes.length} 个节点
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <NativeSelect
                aria-label="选择语法节点"
                value={selected?.id ?? ""}
                className="bg-background max-w-full rounded-md border p-2 text-xs"
                onChange={(event) => {
                  const node = structure.nodes[Number(event.target.value)];
                  if (event.target.value !== "" && node) select(node);
                }}
              >
                <NativeSelectOption value="">通过列表定位语法节点…</NativeSelectOption>
                {structure.nodes.map((node) => (
                  <NativeSelectOption value={node.id} key={node.id}>
                    {node.label} · [{node.start}, {node.end})
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  downloadBlob(
                    new Blob([JSON.stringify({ schema: "lml-regex-structure", version: 1, ...structure }, null, 2)], {
                      type: "application/json",
                    }),
                    "regex-structure.json",
                  );
                }}
              >
                导出结构 JSON
              </Button>
            </div>
            <div className="max-h-[28rem] overflow-auto rounded-lg border">
              <svg
                role="img"
                aria-label="正则 AST 结构图"
                width={Math.max(600, ...structure.nodes.map((node) => node.depth * 32 + 480))}
                height={structure.nodes.length * 68 + 16}
                className="font-mono text-xs"
              >
                {structure.nodes
                  .filter((node) => node.parentId !== null)
                  .map((node) => {
                    const parent = structure.nodes[node.parentId!];
                    return (
                      <path
                        key={`edge-${node.id}`}
                        d={`M ${parent.depth * 32 + 30} ${parent.id * 68 + 60} V ${node.id * 68 + 34} H ${node.depth * 32 + 16}`}
                        fill="none"
                        stroke="currentColor"
                        opacity="0.25"
                      />
                    );
                  })}
                {structure.nodes.map((node) => (
                  <g
                    key={node.id}
                    role="button"
                    tabIndex={0}
                    aria-pressed={selected?.id === node.id}
                    aria-label={`结构节点 ${node.label}，表达式位置 ${node.start} 到 ${node.end}`}
                    onClick={() => select(node)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        select(node);
                      }
                    }}
                    className="fluent-svg-control focus:text-primary cursor-pointer"
                  >
                    <title>
                      {node.detail} · [{node.start}, {node.end}) · {node.raw}
                    </title>
                    <rect
                      x={node.depth * 32 + 16}
                      y={node.id * 68 + 8}
                      width={440}
                      height={52}
                      rx={7}
                      fill={selected?.id === node.id ? "var(--muted)" : "var(--card)"}
                      stroke="currentColor"
                      strokeOpacity={selected?.id === node.id ? 0.9 : 0.25}
                    />
                    <text x={node.depth * 32 + 28} y={node.id * 68 + 29} fill="currentColor">
                      {Array.from(node.label).length > 28
                        ? `${Array.from(node.label).slice(0, 28).join("")}…`
                        : node.label}
                    </text>
                    <text x={node.depth * 32 + 28} y={node.id * 68 + 47} fill="currentColor" opacity="0.6">
                      {node.type} · [{node.start}, {node.end})
                    </text>
                  </g>
                ))}
              </svg>
            </div>
            {selected && (
              <div className="space-y-2 border-l-2 pl-3">
                <p className="text-sm font-medium">{selected.label}</p>
                <p className="text-muted-foreground text-sm">{selected.detail}</p>
                <pre className="overflow-auto font-mono text-xs break-all whitespace-pre-wrap">
                  {source.slice(0, selected.start)}
                  <mark>{source.slice(selected.start, selected.end) || "ε"}</mark>
                  {source.slice(selected.end)}
                </pre>
              </div>
            )}
            {structure.warnings.map((warning) => (
              <p className="text-muted-foreground text-xs" key={warning}>
                {warning}
              </p>
            ))}
          </div>
        </>
      ) : (
        !busy &&
        !error && (
          <EmptyState
            className="py-6"
            illustration={<DrawerArt className="w-[160px]" />}
            title={STATE_COPY.empty.title}
            description="点上方按钮解析后，语法树会显示在这里。"
            quote={STATE_COPY.empty.quote}
            quoteBy={STATE_COPY.empty.quoteBy}
          />
        )
      )}
    </Card>
  );
}
