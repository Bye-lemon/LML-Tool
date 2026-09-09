import { SettingsFormSkeleton } from "@/components/layout/PageSkeletons";
import { Suspense, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
export function SectionTabs({ items }: { items: { id: string; label: string; content: ReactNode }[] }) {
  const [params, setParams] = useSearchParams();
  const active = items.some((item) => item.id === params.get("tab")) ? params.get("tab")! : items[0].id;
  return (
    <Tabs
      value={active}
      onValueChange={(tab) =>
        setParams((previous) => {
          const next = new URLSearchParams(previous);
          next.set("tab", tab);
          return next;
        })
      }
    >
      <TabsList className="mb-5 flex h-auto w-full flex-wrap justify-start gap-1">
        {items.map((item) => (
          <TabsTrigger key={item.id} value={item.id}>
            {item.label}
          </TabsTrigger>
        ))}
      </TabsList>
      {items.map((item) => (
        <TabsContent key={item.id} value={item.id}>
          <Suspense fallback={<SettingsFormSkeleton />}>{item.content}</Suspense>
        </TabsContent>
      ))}
    </Tabs>
  );
}
