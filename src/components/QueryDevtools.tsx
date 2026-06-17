import { lazy, Suspense } from "react";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";

const ReactQueryDevtoolsPanel = lazy(() =>
  import("@tanstack/react-query-devtools").then((mod) => ({
    default: mod.ReactQueryDevtoolsPanel,
  })),
);

interface QueryDevtoolsProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function QueryDevtools({ open, onOpenChange }: QueryDevtoolsProps) {
  if (!import.meta.env.DEV) return null;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="h-[min(70vh,720px)] gap-0 p-0 sm:max-w-none">
        <SheetHeader className="sr-only">
          <SheetTitle>TanStack Query 调试</SheetTitle>
        </SheetHeader>
        {open && (
          <Suspense fallback={null}>
            <ReactQueryDevtoolsPanel
              style={{ height: "100%", width: "100%" }}
              onClose={() => onOpenChange(false)}
            />
          </Suspense>
        )}
      </SheetContent>
    </Sheet>
  );
}
