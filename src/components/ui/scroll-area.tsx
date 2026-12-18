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
  /** Applied to the native scrolling viewport, where focus and keyboard scrolling happen. */
  viewportClassName?: string;
  viewportRef?: React.Ref<HTMLDivElement>;
};

/**
 * Focus utilities belong on the viewport: the overflow-hidden root is not the
 * scroller and must not become an extra tab stop. The viewport also draws its
 * focus ring inward (see scroll-area-inset-focus in index.css) so the clipped
 * root cannot cut the ring off.
 */
function splitFocusClasses(className?: string): { root: string; viewport: string } {
  const root: string[] = [];
  const viewport: string[] = [];
  for (const token of (className ?? "").split(/\s+/)) {
    if (!token) continue;
    if (/^focus(?:-|:|$)/.test(token)) viewport.push(token);
    else root.push(token);
  }
  return { root: root.join(" "), viewport: viewport.join(" ") };
}

const ScrollArea = React.forwardRef<HTMLDivElement, ScrollAreaProps>(
  (
    {
      className,
      children,
      type,
      viewportClassName,
      viewportRef,
      role,
      tabIndex,
      "aria-label": ariaLabel,
      "aria-labelledby": ariaLabelledBy,
      "aria-describedby": ariaDescribedBy,
      ...props
    },
    ref,
  ) => {
    const always = useAlwaysVisibleScrollbars();
    const classes = splitFocusClasses(className);
    return (
      <UIScrollArea
        ref={ref}
        type={always ? "always" : (type ?? "hover")}
        className={cn("relative overflow-hidden", classes.root)}
        {...props}
      >
        <ScrollAreaViewport
          ref={viewportRef}
          role={role}
          tabIndex={tabIndex}
          aria-label={ariaLabel}
          aria-labelledby={ariaLabelledBy}
          aria-describedby={ariaDescribedBy}
          className={cn("scroll-area-inset-focus h-full w-full rounded-[inherit]", classes.viewport, viewportClassName)}
        >
          <ScrollAreaContent>{children}</ScrollAreaContent>
        </ScrollAreaViewport>
        <ScrollBar />
        <ScrollAreaCorner />
      </UIScrollArea>
    );
  },
);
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
