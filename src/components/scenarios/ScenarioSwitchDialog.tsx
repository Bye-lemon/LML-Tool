import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { ScenePreview } from "@/lib/environment-scenes";

const GROUPS = [
  { key: "env", title: "环境变量", match: (label: string) => label.includes("环境变量") && !label.includes("软件源") },
  { key: "mirrors", title: "镜像源", match: (label: string) => label.includes("软件源") },
  { key: "proxy", title: "代理", match: (label: string) => label.includes("代理") },
  { key: "network", title: "IP · DNS", match: (label: string) => label.includes("网卡") || label.includes("DNS") },
] as const;

export default function ScenarioSwitchDialog({
  sceneName,
  currentName,
  preview,
  busy,
  onCancel,
  onApply,
}: {
  sceneName: string;
  currentName: string | null;
  preview: ScenePreview;
  busy: boolean;
  onCancel: () => void;
  onApply: (remember: boolean) => void;
}) {
  const grouped = GROUPS.map((group) => ({
    ...group,
    items: preview.items.filter((item) => group.match(item.label)),
  }));
  const assigned = new Set(
    grouped.flatMap((group) => group.items.map((item) => item.label + item.before + item.after)),
  );
  const other = preview.items.filter((item) => !assigned.has(item.label + item.before + item.after));
  const sections = other.length ? [...grouped, { key: "other" as const, title: "其他", items: other }] : grouped;
  return (
    <Dialog
      open
      busy={busy}
      onOpenChange={(open) => {
        if (!open && !busy) onCancel();
      }}
    >
      <DialogContent size="wide">
        <DialogHeader>
          <DialogTitle>切换到 {sceneName}</DialogTitle>
          <DialogDescription>
            当前 {currentName ?? "—"} · {preview.items.length} 项将改变
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {sections.map((section) => (
            <section key={section.key} className="space-y-1.5">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold">{section.title}</h3>
                <span className="text-muted-foreground text-xs tabular-nums">{section.items.length} 项</span>
              </div>
              {section.items.length ? (
                <ul className="overflow-hidden rounded-md border">
                  {section.items.map((item, index) => (
                    <li
                      key={`${item.label}-${index}`}
                      className="grid gap-x-3 gap-y-1 border-t px-3 py-2 text-sm first:border-t-0 @min-[36rem]/page:grid-cols-[minmax(0,9rem)_minmax(0,1fr)_auto_minmax(0,1fr)]"
                    >
                      <span className="font-medium break-words">{item.label}</span>
                      <span className="text-muted-foreground font-mono text-xs break-all">{item.before}</span>
                      <span aria-hidden="true" className="text-muted-foreground">
                        →
                      </span>
                      <span className="text-primary font-mono text-xs break-all">{item.after}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-muted-foreground rounded-md border px-3 py-2 text-xs">
                  {section.key === "network" ? "不改动，切换不会断网。" : "不改动"}
                </p>
              )}
              {section.key === "network" && section.items.length > 0 && (
                <p className="text-warning text-xs">网卡与 DNS 最后执行，可能中断连接并请求管理员授权。</p>
              )}
            </section>
          ))}
        </DialogBody>
        <DialogFooter className="items-center gap-2">
          <span className="text-muted-foreground mr-auto text-xs">应用后新开终端才生效</span>
          <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>
            取消
          </Button>
          <Button type="button" variant="outline" disabled={busy} onClick={() => onApply(false)}>
            {busy && <Spinner size="sm" />}仅应用本次
          </Button>
          <Button type="button" disabled={busy} onClick={() => onApply(true)}>
            应用并记住
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
