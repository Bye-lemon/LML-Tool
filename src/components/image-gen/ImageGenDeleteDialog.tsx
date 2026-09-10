import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogBody,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import type { ImageDeletePlan } from "@/lib/image-gen-queue";

export function ImageGenDeleteDialog({
  plan,
  busy,
  onCancel,
  onConfirm,
}: {
  plan: ImageDeletePlan | null;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const lastImage = plan?.result_path && plan.remove_history;
  return (
    <AlertDialog
      open={!!plan}
      onOpenChange={(open) => {
        if (!open && !busy) onCancel();
      }}
    >
      <AlertDialogContent
        onEscapeKeyDown={(event) => {
          if (busy) event.preventDefault();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{plan?.result_path ? "删除这张图片？" : "删除这条历史？"}</AlertDialogTitle>
          <AlertDialogDescription>
            {lastImage
              ? "这是最后一张图片，删除后将一并移除该历史及本地输入快照。"
              : plan?.remove_history
                ? `将删除这条历史、${plan.image_count} 张结果图片及本地输入快照。`
                : "将删除当前结果图片，其余图片与历史保留。"}{" "}
            此操作不可撤销，已另存的文件不受影响。
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogBody>
          <details className="rounded-lg border p-3 text-xs">
            <summary className="cursor-pointer">影响范围 · {plan?.files.length ?? 0} 个本地文件</summary>
            <ul className="mt-2 max-h-44 space-y-2 overflow-y-auto overscroll-contain">
              {plan?.files.map((file) => (
                <li key={file.path} className="break-all">
                  {file.path}
                </li>
              ))}
            </ul>
          </details>
        </AlertDialogBody>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy} onClick={onCancel}>
            取消
          </AlertDialogCancel>
          <Button variant="destructive" disabled={busy} onClick={onConfirm}>
            {busy ? "删除中…" : "确认删除"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
