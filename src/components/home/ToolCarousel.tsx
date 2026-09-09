import useEmblaCarousel from "embla-carousel-react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { FadeIn } from "@/components/layout/motion";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { ToolDef } from "@/lib/tools-constants";

interface ToolCarouselProps {
  tools: ToolDef[];
  icons: Record<string, React.ComponentType<{ className?: string }>>;
  fallbackIcon: React.ComponentType<{ className?: string }>;
  onOpen: (id: string) => void;
  className?: string;
}

export function ToolCarousel({ tools, icons, fallbackIcon: FallbackIcon, onOpen, className }: ToolCarouselProps) {
  const [emblaRef, emblaApi] = useEmblaCarousel({ align: "start", containScroll: "trimSnaps", dragFree: true });
  const [canPrev, setCanPrev] = useState(false);
  const [canNext, setCanNext] = useState(false);

  const syncButtons = useCallback(() => {
    if (!emblaApi) return;
    setCanPrev(emblaApi.canScrollPrev());
    setCanNext(emblaApi.canScrollNext());
  }, [emblaApi]);

  useEffect(() => {
    if (!emblaApi) return;
    syncButtons();
    emblaApi.on("select", syncButtons);
    emblaApi.on("reInit", syncButtons);
    return () => {
      emblaApi.off("select", syncButtons);
      emblaApi.off("reInit", syncButtons);
    };
  }, [emblaApi, syncButtons]);

  if (tools.length < 4) return null;

  return (
    <FadeIn className={cn("relative mb-6", className)}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">精选工具</p>
        <div className="flex gap-1">
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="h-8 w-8"
            disabled={!canPrev}
            onClick={() => emblaApi?.scrollPrev()}
            aria-label="上一组"
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="h-8 w-8"
            disabled={!canNext}
            onClick={() => emblaApi?.scrollNext()}
            aria-label="下一组"
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
      <div ref={emblaRef} className="-mx-1 -my-2 overflow-hidden px-1 py-2">
        <div className="flex gap-3">
          {tools.slice(0, 8).map((t) => {
            const Icon = icons[t.id] ?? FallbackIcon;
            return (
              <Button
                variant="ghost"
                size="bare"
                key={t.id}
                type="button"
                className="min-w-0 flex-[0_0_85%] text-left sm:flex-[0_0_45%] lg:flex-[0_0_32%]"
                onClick={() => onOpen(t.id)}
              >
                <Card className="interactive-card h-full">
                  <CardHeader className="flex flex-row items-start gap-3 space-y-0 pb-2">
                    <div className="bg-muted text-foreground rounded-md p-2.5">
                      <Icon className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <CardTitle className="text-base">{t.label}</CardTitle>
                      {t.desc && <CardDescription className="mt-1 line-clamp-2">{t.desc}</CardDescription>}
                    </div>
                  </CardHeader>
                  {(t.tags?.length ?? 0) > 0 && (
                    <CardContent className="flex flex-wrap gap-1.5 pt-0">
                      {t.tags!.slice(0, 2).map((tg) => (
                        <Badge key={tg} variant="secondary" className="text-xs font-normal">
                          {tg}
                        </Badge>
                      ))}
                    </CardContent>
                  )}
                </Card>
              </Button>
            );
          })}
        </div>
      </div>
    </FadeIn>
  );
}
