import { ActionBar, ActionBarGroup, ActionBarItem, ActionBarSelection } from "@/components/ui/action-bar";

export function RepositoryFileActions({
  count,
  total,
  busy,
  onDownload,
  onClear,
}: {
  count: number;
  total: number;
  busy: boolean;
  onDownload: () => void;
  onClear: () => void;
}) {
  return (
    <ActionBar
      inline
      open={count > 0}
      aria-label="仓库文件批量操作"
      onOpenChange={(open) => {
        if (!open && !busy) onClear();
      }}
      onEscapeKeyDown={(event) => {
        if (busy) event.preventDefault();
      }}
      className="mt-2 flex-wrap justify-between gap-3 px-3 py-2"
    >
      <ActionBarSelection aria-live="polite">
        已选 {count} / {total} 个文件
      </ActionBarSelection>
      <ActionBarGroup className="flex-wrap">
        <ActionBarItem
          variant="default"
          disabled={busy || count === 0}
          data-agent-confirm={`下载 / 恢复所选 ${count} 个文件`}
          onSelect={(event) => {
            event.preventDefault();
            onDownload();
          }}
        >
          下载 / 恢复所选文件（{count}）
        </ActionBarItem>
        <ActionBarItem
          variant="ghost"
          disabled={busy}
          data-agent-confirm="清除当前仓库文件选择"
          onSelect={(event) => {
            event.preventDefault();
            onClear();
          }}
        >
          清除选择
        </ActionBarItem>
      </ActionBarGroup>
    </ActionBar>
  );
}
