import { AlertTriangle } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { PathAwareText } from "@/lib/modal-message";

type AlertVariant = "default" | "warning" | "destructive";

export function ToolchainWarningsAlert({
  warnings,
  title = "检测提示",
  variant = "warning",
}: {
  warnings: string[];
  title?: string;
  variant?: AlertVariant;
}) {
  if (warnings.length === 0) return null;

  return (
    <Alert variant={variant === "default" ? "default" : variant}>
      <AlertTriangle className="h-4 w-4" />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription className="text-foreground">
        <ul className="mt-2 space-y-2">
          {warnings.map((w) => (
            <li
              key={w}
              className="border-border/60 bg-background/60 text-foreground min-w-0 overflow-hidden rounded-md border px-3 py-2.5 text-sm leading-relaxed"
            >
              <PathAwareText>{w}</PathAwareText>
            </li>
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  );
}
