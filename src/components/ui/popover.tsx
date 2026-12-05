import * as React from "react";
import {
  Popover as UIPopover,
  PopoverContent as UIPopoverContent,
  PopoverTrigger as UIPopoverTrigger,
} from "@ui-sdk/react/popover";
import { cn } from "@/lib/utils";

type UIPopoverProps = React.ComponentProps<typeof UIPopover>;
type UIPopoverTriggerProps = React.ComponentProps<typeof UIPopoverTrigger>;
type UIPopoverContentProps = React.ComponentProps<typeof UIPopoverContent>;

const TABBABLE_SELECTOR = [
  "a",
  "button:not([disabled])",
  "input:not([disabled]):not([type=hidden])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
  "[contenteditable='true']",
].join(",");

/** Radix focused the first non-link candidate, else the content itself. */
function radixAutoFocusTarget(content: HTMLElement | null): HTMLElement | null {
  if (!content) return null;
  const candidates = Array.from(content.querySelectorAll<HTMLElement>(TABBABLE_SELECTOR)).filter(
    (element) =>
      element.getAttribute("aria-hidden") !== "true" && !element.hasAttribute("hidden") && !element.closest("[hidden]"),
  );
  return candidates.find((element) => element.tagName !== "A") ?? null;
}

type PopoverAnchorContextValue = {
  id: string;
  hasAnchor: boolean;
  setHasAnchor: (present: boolean) => void;
};

const PopoverAnchorContext = React.createContext<PopoverAnchorContextValue | null>(null);

function Popover({ children, ...props }: UIPopoverProps) {
  const id = React.useId();
  const [hasAnchor, setHasAnchor] = React.useState(false);
  const context = React.useMemo<PopoverAnchorContextValue>(() => ({ id, hasAnchor, setHasAnchor }), [id, hasAnchor]);
  return (
    <PopoverAnchorContext.Provider value={context}>
      <UIPopover {...props}>{children}</UIPopover>
    </PopoverAnchorContext.Provider>
  );
}
Popover.displayName = "Popover";

const PopoverTrigger = React.forwardRef<HTMLButtonElement, UIPopoverTriggerProps & { asChild?: boolean }>(
  ({ asChild = false, children, ...props }, ref) => {
    if (asChild && React.isValidElement(children)) {
      return <UIPopoverTrigger {...props} ref={ref} render={children} />;
    }
    return (
      <UIPopoverTrigger {...props} ref={ref}>
        {children}
      </UIPopoverTrigger>
    );
  },
);
PopoverTrigger.displayName = "PopoverTrigger";

/** Radix-style anchor part: UI SDK positions against an `anchor` selector. */
const PopoverAnchor = React.forwardRef<HTMLDivElement, React.ComponentPropsWithoutRef<"div"> & { asChild?: boolean }>(
  ({ asChild = false, children, ...props }, ref) => {
    const context = React.useContext(PopoverAnchorContext);
    const setHasAnchor = context?.setHasAnchor;
    React.useEffect(() => {
      setHasAnchor?.(true);
      return () => setHasAnchor?.(false);
    }, [setHasAnchor]);
    const anchorAttrs = context ? { "data-popover-anchor": context.id } : {};
    if (asChild && React.isValidElement(children)) {
      const child = children as React.ReactElement<Record<string, unknown>>;
      return <>{React.cloneElement(child, { ...props, ...anchorAttrs, ...child.props } as never)}</>;
    }
    return (
      <div ref={ref} {...props} {...anchorAttrs}>
        {children}
      </div>
    );
  },
);
PopoverAnchor.displayName = "PopoverAnchor";

const PopoverContent = React.forwardRef<HTMLDivElement, UIPopoverContentProps>(
  (
    { className, align = "center", sideOffset = 4, collisionPadding = 16, anchor, initialFocus, onClick, ...props },
    ref,
  ) => {
    const context = React.useContext(PopoverAnchorContext);
    const contentRef = React.useRef<HTMLDivElement | null>(null);
    const setRef = React.useCallback(
      (node: HTMLDivElement | null) => {
        contentRef.current = node;
        if (typeof ref === "function") ref(node);
        else if (ref) (ref as React.MutableRefObject<HTMLDivElement | null>).current = node;
      },
      [ref],
    );
    return (
      <UIPopoverContent
        ref={setRef}
        align={align}
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        anchor={anchor ?? (context?.hasAnchor ? `[data-popover-anchor="${context.id}"]` : undefined)}
        initialFocus={initialFocus ?? (() => radixAutoFocusTarget(contentRef.current))}
        onClick={(event) => {
          event.stopPropagation();
          onClick?.(event);
        }}
        className={cn(
          "windows-flyout bg-popover text-popover-foreground duration-ui ease-fluent z-[60] max-h-[var(--radix-popover-content-available-height)] w-72 max-w-[calc(100dvw-2rem)] origin-(--transform-origin) overflow-y-auto overscroll-contain rounded-xl border p-4 shadow-[var(--shadow-popover)] transition-[opacity,transform] outline-none [--radix-popover-content-available-height:var(--available-height)] data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0 motion-reduce:transition-none",
          className,
        )}
        {...props}
      />
    );
  },
);
PopoverContent.displayName = "PopoverContent";

export { Popover, PopoverTrigger, PopoverContent, PopoverAnchor };
