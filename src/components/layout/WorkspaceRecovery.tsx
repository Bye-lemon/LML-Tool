import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useWorkspaceRecovery, resolveRecovery } from "@/lib/workspace-recovery";
import { restoreNlpDrafts } from "@/lib/nlp-workspace";
import { useModals } from "@/components/layout/ConfirmProvider";

export function WorkspaceRecovery() {
  const { showConfirm } = useModals();
  const { pending, error } = useWorkspaceRecovery();
  const [message, setMessage] = useState("");
  return (
    <>
      {pending && (
        <section
          aria-label="恢复上次工作"
          className="bg-card m-3 flex flex-wrap items-center gap-3 rounded-lg border p-3"
        >
          <p className="text-sm">
            发现 {new Date(pending.savedAt).toLocaleString()} 保存的工作草稿。本次已编辑的页面输入会保留。
            {pending.tasks.length > 0 &&
              ` 上次有 ${pending.tasks.length} 项任务未记录完成，不能自动续跑；请检查输出后重新执行。`}
          </p>
          <Button
            size="sm"
            onClick={() => {
              restoreNlpDrafts(pending);
              resolveRecovery();
              setMessage("已恢复未编辑页面的草稿；历史任务未自动重启。");
            }}
          >
            恢复草稿
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={async () => {
              if (
                await showConfirm("放弃上次草稿", "上次保存的 NLP 草稿将被本次内容替换，无法撤销。本次输入不受影响。", {
                  danger: true,
                  confirmText: "放弃上次草稿",
                })
              ) {
                resolveRecovery();
                setMessage("继续使用本次工作内容。");
              }
            }}
          >
            使用本次内容
          </Button>
        </section>
      )}
      {error && (
        <p role="alert" className="text-destructive m-3 text-sm">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="text-muted-foreground m-3 text-sm">
          {message}
        </p>
      )}
    </>
  );
}
