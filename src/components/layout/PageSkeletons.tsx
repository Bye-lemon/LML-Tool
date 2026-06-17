import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent } from "@/components/ui/card";
import { PageShell } from "@/components/layout/PageShell";
import { cn } from "@/lib/utils";

function ToolPageHeadSkeleton() {
  return (
    <header className="mb-8 space-y-3 animate-fade-in motion-reduce:animate-none">
      <Skeleton className="h-3 w-14" />
      <div className="space-y-2.5 border-b pb-4">
        <Skeleton className="h-8 w-52 max-w-full" />
        <Skeleton className="h-4 w-full max-w-2xl" />
        <Skeleton className="h-4 w-4/5 max-w-xl" />
      </div>
    </header>
  );
}

function ProfileCardSkeleton() {
  return (
    <Card>
      <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4">
        <div className="min-w-0 flex-1 space-y-2">
          <Skeleton className="h-4 w-36" />
          <Skeleton className="h-3 w-full max-w-md" />
        </div>
        <Skeleton className="h-9 w-20 rounded-md" />
      </CardContent>
    </Card>
  );
}

export function RouteFallbackSkeleton() {
  return (
    <PageShell className="flex min-h-[50vh] flex-col justify-center">
      <ToolPageHeadSkeleton />
      <div className="space-y-3">
        <ProfileCardSkeleton />
        <ProfileCardSkeleton />
        <ProfileCardSkeleton />
      </div>
    </PageShell>
  );
}

export function ProfileCardsSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div className="space-y-3 animate-fade-in motion-reduce:animate-none">
      {Array.from({ length: count }).map((_, i) => (
        <ProfileCardSkeleton key={i} />
      ))}
    </div>
  );
}

export function TableRowsSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <Card className="overflow-hidden">
      <CardContent className="space-y-0 p-0">
        <div className="flex gap-4 border-b bg-muted/40 px-4 py-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-4 flex-1" />
          ))}
        </div>
        {Array.from({ length: rows }).map((_, row) => (
          <div key={row} className="flex gap-4 border-b px-4 py-3 last:border-0">
            {Array.from({ length: 6 }).map((_, col) => (
              <Skeleton key={col} className={cn("h-4 flex-1", col === 0 && "max-w-[120px]")} />
            ))}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

export function TablePageSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <>
      <ToolPageHeadSkeleton />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Skeleton className="h-10 w-48" />
        <Skeleton className="h-9 w-24" />
      </div>
      <Card className="overflow-hidden">
        <CardContent className="space-y-0 p-0">
          <div className="flex gap-4 border-b bg-muted/40 px-4 py-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-4 flex-1" />
            ))}
          </div>
          {Array.from({ length: rows }).map((_, row) => (
            <div key={row} className="flex gap-4 border-b px-4 py-3 last:border-0">
              {Array.from({ length: 6 }).map((_, col) => (
                <Skeleton key={col} className={cn("h-4 flex-1", col === 0 && "max-w-[120px]")} />
              ))}
            </div>
          ))}
        </CardContent>
      </Card>
    </>
  );
}

export function TabsPageSkeleton() {
  return (
    <>
      <ToolPageHeadSkeleton />
      <Skeleton className="mb-6 h-10 w-full max-w-md rounded-lg" />
      <div className="space-y-3">
        <ProfileCardSkeleton />
        <ProfileCardSkeleton />
        <ProfileCardSkeleton />
      </div>
    </>
  );
}

export function CardsPageSkeleton({ count = 3 }: { count?: number }) {
  return (
    <>
      <ToolPageHeadSkeleton />
      <div className="space-y-3">
        {Array.from({ length: count }).map((_, i) => (
          <ProfileCardSkeleton key={i} />
        ))}
      </div>
    </>
  );
}

export function SettingsFormSkeleton() {
  return (
    <>
      <ToolPageHeadSkeleton />
      <div className="space-y-6">
        <div className="space-y-3">
          <Skeleton className="h-4 w-24" />
          <div className="grid gap-3 sm:grid-cols-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} className="h-24 rounded-xl" />
            ))}
          </div>
        </div>
        <div className="space-y-3">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
        <div className="space-y-3">
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-32 w-full rounded-xl" />
        </div>
      </div>
    </>
  );
}

export function NavMirrorSkeleton() {
  return (
    <div className="space-y-6 py-2">
      {Array.from({ length: 3 }).map((_, section) => (
        <div key={section} className="space-y-3">
          <Skeleton className="h-5 w-32" />
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {Array.from({ length: 4 }).map((_, card) => (
              <Skeleton key={card} className="h-24 rounded-xl" />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function DropzoneSkeleton() {
  return (
    <Card>
      <CardContent className="flex flex-col items-center justify-center gap-3 py-20">
        <Skeleton className="h-14 w-14 rounded-2xl" />
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-4 w-64 max-w-full" />
      </CardContent>
    </Card>
  );
}
