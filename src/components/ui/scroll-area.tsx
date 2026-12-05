import * as React from "react";
import {
  ScrollArea as UIScrollArea,
  ScrollAreaContent,
  ScrollAreaCorner,
  ScrollAreaScrollbar,
  ScrollAreaThumb,
  ScrollAreaViewport,
} from "@ui-sdk/react/scroll-area";
import { cn } from "@/lib/utils";
import { useSyncExternalStore } from "react";

function useAlwaysVisibleScrollbars() {
  return useSyncExternalStore(
    (notify) => {
      const observer = new MutationObserver(notify);
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-windows-scrollbars"] });
      return () => observer.disconnect();
    },
    () => document.documentElement.dataset.windowsScrollbars === "always",
    () => false,
  );
}

type ScrollAreaProps = Omit<React.ComponentProps<typeof UIScrollArea>, "className" | "children" | "type"> & {
  className?: string;
  children?: React.ReactNode;
  type?: "hover" | "scroll" | "auto" | "always";
};

const ScrollArea = React.forwardRef<HTMLDivElement, ScrollAreaProps>(({ className, children, type, ...props }, ref) => {
  const always = useAlwaysVisibleScrollbars();
  return (
    <UIScrollArea
      ref={ref}
      type={always ? "always" : (type ?? "hover")}
      className={cn("relative overflow-hidden", className)}
      {...props}
    >
      <ScrollAreaViewport className="h-full w-full rounded-[inherit]">
        <ScrollAreaContent>{children}</ScrollAreaContent>
      </ScrollAreaViewport>
      <ScrollBar />
      <ScrollAreaCorner />
    </UIScrollArea>
  );
});
ScrollArea.displayName = "ScrollArea";

type ScrollBarProps = Omit<React.ComponentProps<typeof ScrollAreaScrollbar>, "className" | "orientation"> & {
  className?: string;
  orientation?: "horizontal" | "vertical";
};

const ScrollBar = React.forwardRef<HTMLDivElement, ScrollBarProps>(
  ({ className, orientation = "vertical", ...props }, ref) => (
    <ScrollAreaScrollbar
      ref={ref}
      orientation={orientation}
      className={cn(
        "fluent-scrollbar flex touch-none opacity-0 transition-opacity select-none data-visible:opacity-100",
        orientation === "vertical" && "h-full w-2.5 border-l border-l-transparent p-px",
        orientation === "horizontal" && "h-2.5 flex-col border-t border-t-transparent p-px",
        className,
      )}
      {...props}
    >
      <ScrollAreaThumb className="bg-muted-foreground/60 hover:bg-foreground/70 relative flex-1 rounded-full" />
    </ScrollAreaScrollbar>
  ),
);
ScrollBar.displayName = "ScrollBar";

export { ScrollArea, ScrollBar };
