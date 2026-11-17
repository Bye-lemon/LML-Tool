import type { ReactNode } from "react";
import { Send } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { MonospacePath } from "@/components/ui/path-display";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import type { IssueInfo, RegistryTarget, SkillInfo } from "@/lib/skill-registry/api";
import { cn } from "@/lib/utils";
import {
  CLASS_LABELS,
  LINK_STATE_LABELS,
  LINK_STATE_VARIANTS,
  formatBytes,
  linkStateOf,
  shortDigest,
  sourceOrigin,
} from "@/pages/agent/skills/labels";

interface SkillDetailSheetProps {
  skill: SkillInfo | null;
  issues: IssueInfo[];
  targets: RegistryTarget[];
  onClose: () => void;
  onDistribute: (name: string) => void;
  onUnlink: (skill: SkillInfo) => void;
  onRecordBaseline: (skill: SkillInfo) => void;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function Fact({ label, value, mono }: { label: string; value: ReactNode; mono?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-muted-foreground shrink-0 text-xs">{label}</dt>
      <dd className={cn("min-w-0 truncate text-right text-xs", mono && "font-mono tabular-nums")}>{value}</dd>
    </div>
  );
}

export function SkillDetailSheet({
  skill,
  issues,
  targets,
  onClose,
  onDistribute,
  onUnlink,
  onRecordBaseline,
}: SkillDetailSheetProps) {
  const removable = skill ? skill.links.filter((link) => link.state !== "missing") : [];

  return (
    <Sheet
      open={skill !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {skill && (
        <SheetContent side="right" aria-describedby={undefined} className="w-full sm:max-w-xl">
          <div className="flex h-full min-h-0 flex-col gap-4">
            <SheetHeader className="pr-8">
              <div className="flex flex-wrap items-center gap-2">
                <SheetTitle className="text-base">{skill.name}</SheetTitle>
                <Badge variant="outline">{CLASS_LABELS[skill.class]}</Badge>
                {skill.drift && <Badge variant="warning">与 lock 不一致</Badge>}
              </div>
              <MonospacePath value={skill.path} />
            </SheetHeader>
            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain pr-1">
              {skill.description && <p className="text-sm leading-relaxed break-words">{skill.description}</p>}

              <Section title="内容">
                <dl className="grid gap-1">
                  <Fact label="文件数" value={skill.files} mono />
                  <Fact label="体积" value={formatBytes(skill.bytes)} mono />
                  <Fact label="内容 SHA-256" value={shortDigest(skill.sha256)} mono />
                  <Fact label="版本" value={skill.version ?? "SKILL.md 未声明"} />
                </dl>
              </Section>

              <Section title="来源与版本记录">
                {skill.source ? (
                  <dl className="grid gap-1">
                    <Fact label="来源" value={sourceOrigin(skill)} />
                    <Fact label="上游 URL" value={skill.source.url ?? "—"} mono />
                    <Fact label="上游路径" value={skill.source.path ?? "—"} mono />
                    <Fact label="许可证" value={skill.source.license ?? "—"} />
                    {skill.source.note && <Fact label="备注" value={skill.source.note} />}
                  </dl>
                ) : (
                  <p className="text-muted-foreground text-xs">sources.json 未登记该技能，来源按本机处理。</p>
                )}
                {skill.locked ? (
                  <div className="space-y-2">
                    <dl className="grid gap-1">
                      <Fact label="lock 记录摘要" value={shortDigest(skill.locked.sha256)} mono />
                      <Fact label="lock 文件数" value={skill.locked.files} mono />
                      <Fact label="lock 体积" value={formatBytes(skill.locked.bytes)} mono />
                      <Fact label="登记时间" value={skill.locked.migratedAt ?? "—"} mono />
                      <Fact label="上游 ref" value={skill.locked.upstreamRef ?? "—"} mono />
                    </dl>
                    <p className={cn("text-xs", skill.drift ? "text-warning" : "text-muted-foreground")}>
                      {skill.drift
                        ? "文件数或字节数与 lock 记录不一致，分发前确认版本。"
                        : "文件数与字节数与 lock 记录一致。"}
                    </p>
                  </div>
                ) : (
                  <p className="text-muted-foreground text-xs">lock.json 未登记该技能，无法比对版本。</p>
                )}
              </Section>

              <Section title="分发目标">
                <div className="space-y-2">
                  {targets.map((target) => {
                    const link = skill.links.find((item) => item.target === target.id);
                    const state = linkStateOf(skill, target.id);
                    return (
                      <div
                        key={target.id}
                        className="flex items-start justify-between gap-3 rounded-md border px-3 py-2"
                      >
                        <div className="min-w-0 space-y-1">
                          <p className="text-sm font-medium">{target.label}</p>
                          {link?.currentPath ? (
                            <MonospacePath value={link.currentPath} mode="truncate" />
                          ) : (
                            <p className="text-muted-foreground text-xs">
                              目标目录 <span className="font-mono">{target.path}</span>
                            </p>
                          )}
                        </div>
                        <Badge variant={LINK_STATE_VARIANTS[state]}>{LINK_STATE_LABELS[state]}</Badge>
                      </div>
                    );
                  })}
                </div>
              </Section>

              <Section title={`校验问题（${issues.length}）`}>
                {issues.length > 0 ? (
                  <ul className="space-y-1.5">
                    {issues.map((issue) => (
                      <li key={`${issue.code}:${issue.message}`} className="flex items-start gap-2 text-xs">
                        <Badge variant={issue.severity === "error" ? "destructive" : "warning"}>
                          {issue.severity === "error" ? "错误" : "警告"}
                        </Badge>
                        <span className="min-w-0 break-words">{issue.message}</span>
                        <span className="text-muted-foreground ml-auto shrink-0 font-mono">{issue.code}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-muted-foreground text-xs">仓库校验未报告问题。</p>
                )}
              </Section>
            </div>
            <div className="flex flex-wrap gap-2 border-t pt-3">
              <Button type="button" size="sm" onClick={() => onDistribute(skill.name)}>
                <Send className="size-4" />
                分发到…
              </Button>
              {skill.drift && (
                <Button type="button" size="sm" variant="outline" onClick={() => onRecordBaseline(skill)}>
                  记录基线
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={removable.length === 0}
                onClick={() => onUnlink(skill)}
              >
                撤销链接
              </Button>
            </div>
          </div>
        </SheetContent>
      )}
    </Sheet>
  );
}
