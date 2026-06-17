import { EmptyState } from "@/components/layout/EmptyState";
import { Button } from "@/components/ui/button";
import { queryErrorDescription } from "@/lib/feedback";

interface QueryErrorStateProps {
  title: string;
  error: unknown;
  onRetry?: () => void;
  className?: string;
}

/** 查询失败：EmptyState + 可选重试 */
export function QueryErrorState({ title, error, onRetry, className }: QueryErrorStateProps) {
  return (
    <EmptyState
      variant="error"
      title={title}
      description={queryErrorDescription(error)}
      className={className}
      action={
        onRetry ? (
          <Button type="button" variant="outline" size="sm" onClick={() => void onRetry()}>
            重试
          </Button>
        ) : undefined
      }
    />
  );
}
