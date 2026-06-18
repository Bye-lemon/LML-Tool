import type { ReactNode } from "react";
import { Spinner } from "@/components/ui/spinner";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

interface ActionProfileCardProps {
  name: string;
  summary: string;
  actionLabel?: string;
  loadingLabel?: string;
  loading?: boolean;
  disabled?: boolean;
  active?: boolean;
  badge?: ReactNode;
  onAction: () => void;
  className?: string;
}

export function ActionProfileCard({
  name,
  summary,
  actionLabel = "应用",
  loadingLabel = "应用中…",
  loading = false,
  disabled = false,
  active = false,
  badge,
  onAction,
  className,
}: ActionProfileCardProps) {
  return (
    <Card
      className={cn("hover:border-primary/40 transition-colors", active && "border-primary/50 bg-primary/5", className)}
    >
      <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="leading-none font-medium">{name}</p>
            {active && (
              <Badge variant="success" className="text-[10px]">
                当前
              </Badge>
            )}
            {badge}
          </div>
          <p className="text-muted-foreground text-sm">{summary}</p>
        </div>
        <Button
          type="button"
          disabled={disabled || loading}
          onClick={onAction}
          className="shrink-0 transition-transform active:scale-[0.98]"
        >
          {loading ? (
            <>
              <Spinner size="sm" />
              {loadingLabel}
            </>
          ) : (
            actionLabel
          )}
        </Button>
      </CardContent>
    </Card>
  );
}
