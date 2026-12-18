import { EmptyState } from "@/components/layout/EmptyState";
import { Button } from "@/components/ui/button";
import { queryErrorDescription } from "@/lib/feedback";

interface QueryErrorStateProps {
  title: string;
  error: unknown;
  /** 覆盖错误原文：失败原因已知、需要给出恢复方式时使用。 */
  description?: string;
  onRetry?: () => void;
  retryLabel?: string;
  className?: string;
}

/** 查询失败：EmptyState + 可选重试 */
export function QueryErrorState({
  title,
  error,
  description,
  onRetry,
  retryLabel = "重试",
  className,
}: QueryErrorStateProps) {
  return (
    <EmptyState
      variant="error"
      title={title}
      description={description ?? queryErrorDescription(error)}
      className={className}
      action={
        onRetry ? (
          <Button type="button" variant="outline" size="sm" onClick={() => void onRetry()}>
            {retryLabel}
          </Button>
        ) : undefined
      }
    />
  );
}
