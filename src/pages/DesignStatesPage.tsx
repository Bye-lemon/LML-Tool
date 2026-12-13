import type { ComponentType } from "react";
import { EmptyState } from "@/components/layout/EmptyState";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import {
  DrawerArt,
  ErrorArt,
  LoadingArt,
  MissingArt,
  QueueArt,
  SearchArt,
  SlotArt,
  PulseArt,
} from "@/components/layout/state-art";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { STATE_COPY, type StateKind } from "@/lib/state-copy";

const STATES: { kind: StateKind; Art: ComponentType<{ className?: string }> }[] = [
  { kind: "unconfigured", Art: SlotArt },
  { kind: "empty", Art: DrawerArt },
  { kind: "no-results", Art: SearchArt },
  { kind: "loading", Art: LoadingArt },
  { kind: "running", Art: PulseArt },
  { kind: "queued", Art: QueueArt },
  { kind: "failed", Art: ErrorArt },
  { kind: "missing", Art: MissingArt },
];

export default function DesignStatesPage() {
  return (
    <PageShell wide>
      <ToolPageHead
        title="空状态规范"
        help="全站空状态只有八类：文案、引文和唯一出口来自 src/lib/state-copy.ts，插画按状态种类固定配对。本页只做对照，不新增状态或第二套插画。"
      />
      <p className="text-muted-foreground mb-3 text-xs">
        系统开启「减少动画」时，八张插画都停在第 0 帧；静止画面同样完整可读。
      </p>
      <div className="grid gap-4 @[42rem]/page:grid-cols-2">
        {STATES.map(({ kind, Art }) => {
          const copy = STATE_COPY[kind];
          return (
            <Card key={kind} as="section" className="flex flex-col p-4">
              <EmptyState
                illustration={<Art />}
                title={copy.title}
                description={copy.description}
                quote={copy.quote}
                quoteBy={copy.quoteBy}
                action={
                  copy.action ? (
                    <Button type="button" size="sm" variant="outline" disabled>
                      {copy.action}
                    </Button>
                  ) : undefined
                }
              />
              <p className="text-muted-foreground mt-3 font-mono text-[11px]">
                {kind} · {copy.title} · 来源 src/lib/state-copy.ts
              </p>
            </Card>
          );
        })}
      </div>

      <section className="mt-8">
        <h2 className="mb-1 text-sm font-semibold">窄栏里的同一套画</h2>
        <p className="text-muted-foreground mb-3 text-xs">
          左：SSH 主机列表的空态（132px）。右：任务中心面板（112px，只留标题与引文）。同一套线条，只缩尺寸，不换画。
        </p>
        <div className="flex flex-wrap items-start gap-4">
          <div className="border-border w-[300px] rounded-lg border p-3">
            <EmptyState
              className="border-0 bg-transparent px-0 py-2"
              illustration={<SlotArt className="w-[132px]" />}
              title={STATE_COPY.unconfigured.title}
              description="这里列出 ~/.ssh/config 里的 Host，选一个就能连。"
              quote={STATE_COPY.unconfigured.quote}
              quoteBy={STATE_COPY.unconfigured.quoteBy}
              action={
                <Button type="button" size="sm" disabled>
                  新建主机
                </Button>
              }
            />
          </div>
          <div className="border-border w-[300px] rounded-lg border p-3">
            <EmptyState
              className="border-0 bg-transparent px-0 py-2"
              illustration={<DrawerArt className="w-[112px]" />}
              title={STATE_COPY.empty.title}
              description="计算任务、生图请求、下载、插件安装与端口转发开始后会出现在这里。"
              quote={STATE_COPY.empty.quote}
              quoteBy={STATE_COPY.empty.quoteBy}
            />
          </div>
        </div>
      </section>
    </PageShell>
  );
}
