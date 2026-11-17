import type { ResourceMapRendererProps } from "@/lib/agent-trace/resource-map";

/** Business-flow tests use this adapter; Canvas rendering has separate browser coverage. */
export function ResourceMapTestRenderer({
  items,
  counts,
  onChoose,
  onExpand,
  selectedId,
  layoutMode,
}: ResourceMapRendererProps) {
  return (
    <div role="group" aria-label="资源地图" data-layout={layoutMode}>
      {items.map((item) => (
        <div key={item.branch.id}>
          <button
            type="button"
            aria-pressed={item.branch.resource?.id === selectedId}
            aria-label={`${item.branch.label}，${counts.get(item.branch.id) ?? 0} 条关联`}
            onClick={() => onChoose(item.branch)}
          >
            {item.branch.label}
          </button>
          {item.branch.children.length > 0 && (
            <button
              type="button"
              aria-label={`${item.shown ? "收起" : "展开"}${item.branch.label}`}
              onClick={() => onExpand(item)}
            />
          )}
        </div>
      ))}
    </div>
  );
}
