import { Skeleton } from "@/components/ui/skeleton";

export function TraceLoading({ label, kind = "rows" }: { label: string; kind?: "rows" | "timeline" }) {
  return (
    <div role="status" aria-label={label} className="space-y-3 py-3">
      <span className="sr-only">{label}</span>
      {kind === "timeline" && <Skeleton className="h-36 w-full" />}
      {[0, 1, 2].map((row) => (
        <div key={row} className="flex items-center gap-3" aria-hidden="true">
          <Skeleton className="h-4 w-16" />
          <Skeleton className="h-4 flex-1" />
          <Skeleton className="h-4 w-12" />
        </div>
      ))}
    </div>
  );
}
