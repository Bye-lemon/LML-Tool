import * as React from "react";
import { X } from "@/components/ui/fluent-icons";
import {
  Dialog as UIDialog,
  DialogBackdrop as UIDialogBackdrop,
  DialogClose as UIDialogClose,
  DialogContent as UIDialogContent,
  DialogDescription as UIDialogDescription,
  DialogTitle as UIDialogTitle,
  DialogTrigger as UIDialogTrigger,
} from "@ui-sdk/react/dialog";
import { cn } from "@/lib/utils";

const DialogBusyContext = React.createContext(false);
type DialogBehavior = {
  onOpenAutoFocus?: (event: Event) => void;
  onCloseAutoFocus?: (event: Event) => void;
  onPointerDownOutside?: (event: Event) => void;
  onEscapeKeyDown?: (event: Event) => void;
};

const DialogBehaviorContext = React.createContext<React.RefObject<DialogBehavior> | null>(null);

type UIDialogProps = React.ComponentProps<typeof UIDialog>;
type UIDialogBackdropProps = React.ComponentProps<typeof UIDialogBackdrop>;
type UIDialogCloseProps = React.ComponentProps<typeof UIDialogClose>;
type UIDialogContentProps = React.ComponentProps<typeof UIDialogContent>;
type UIDialogTriggerProps = React.ComponentProps<typeof UIDialogTrigger>;

type DialogProps = Omit<UIDialogProps, "onOpenChange"> & {
  busy?: boolean;
  onOpenChange?: (open: boolean) => void;
};

type DialogContentProps = Omit<UIDialogContentProps, "children"> & {
  children?: React.ReactNode;
  size?: "compact" | "default" | "wide" | "large" | "workspace";
  onOpenAutoFocus?: (event: Event) => void;
  onCloseAutoFocus?: (event: Event) => void;
  onPointerDownOutside?: (event: Event) => void;
  onEscapeKeyDown?: (event: Event) => void;
};

function Dialog({ busy = false, open, defaultOpen = false, onOpenChange, ...props }: DialogProps) {
  const [internalOpen, setInternalOpen] = React.useState(defaultOpen);
  const behavior = React.useRef<DialogBehavior>({});
  return (
    <DialogBusyContext.Provider value={busy}>
      <DialogBehaviorContext.Provider value={behavior}>
        <UIDialog
          {...props}
          open={open ?? internalOpen}
          onOpenChange={(next, details) => {
            if (!next) {
              if (busy) {
                details.cancel();
                return;
              }
              const handler =
                details.reason === "outside-press"
                  ? behavior.current.onPointerDownOutside
                  : details.reason === "escape-key"
                    ? behavior.current.onEscapeKeyDown
                    : undefined;
              if (handler) {
                const event = new Event("cancel", { cancelable: true });
                handler(event);
                if (event.defaultPrevented) {
                  details.cancel();
                  return;
                }
              }
            }
            setInternalOpen(next);
            onOpenChange?.(next);
          }}
        />
      </DialogBehaviorContext.Provider>
    </DialogBusyContext.Provider>
  );
}

function DialogTrigger({ asChild = false, children, ref, ...props }: UIDialogTriggerProps & { asChild?: boolean }) {
  if (asChild && React.isValidElement(children)) {
    return <UIDialogTrigger {...props} ref={ref} render={children} />;
  }
  return (
    <UIDialogTrigger {...props} ref={ref}>
      {children}
    </UIDialogTrigger>
  );
}

function DialogPortal({ children }: { children?: React.ReactNode }) {
  return <>{children}</>;
}

function DialogOverlay({ className, ref, ...props }: UIDialogBackdropProps) {
  return (
    <UIDialogBackdrop
      ref={ref}
      className={cn(
        "windows-overlay duration-ui fixed inset-0 z-50 bg-[var(--overlay)] transition-opacity data-ending-style:opacity-0 data-starting-style:opacity-0",
        className,
      )}
      {...props}
    />
  );
}

function DialogClose({
  asChild = false,
  disabled,
  children,
  ref,
  ...props
}: UIDialogCloseProps & { asChild?: boolean }) {
  const busy = React.useContext(DialogBusyContext);
  if (asChild && React.isValidElement(children)) {
    return <UIDialogClose ref={ref} {...props} disabled={disabled || busy} render={children} />;
  }
  return (
    <UIDialogClose ref={ref} {...props} disabled={disabled || busy}>
      {children}
    </UIDialogClose>
  );
}

function DialogContent({
  className,
  children,
  size = "default",
  onOpenAutoFocus,
  onCloseAutoFocus,
  onPointerDownOutside,
  onEscapeKeyDown,
  initialFocus,
  finalFocus,
  onClick,
  ref,
  ...props
}: DialogContentProps) {
  const behaviorRef = React.useContext(DialogBehaviorContext);
  React.useEffect(() => {
    if (!behaviorRef) return;
    behaviorRef.current = { onPointerDownOutside, onEscapeKeyDown };
  }, [behaviorRef, onPointerDownOutside, onEscapeKeyDown]);
  const resolvedInitialFocus = onOpenAutoFocus
    ? () => {
        const event = new Event("autofocus", { cancelable: true });
        onOpenAutoFocus(event);
        return event.defaultPrevented ? (document.activeElement as HTMLElement | null) : undefined;
      }
    : initialFocus;
  const resolvedFinalFocus = onCloseAutoFocus
    ? () => {
        const event = new Event("autofocus", { cancelable: true });
        onCloseAutoFocus(event);
        return event.defaultPrevented ? (document.activeElement as HTMLElement | null) : undefined;
      }
    : finalFocus;
  return (
    <>
      <DialogOverlay />
      <UIDialogContent
        ref={ref}
        initialFocus={resolvedInitialFocus}
        finalFocus={resolvedFinalFocus}
        onClick={(event) => {
          event.stopPropagation();
          onClick?.(event);
        }}
        className={cn(
          "bg-background duration-ui ease-fluent fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] min-w-0 -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-hidden rounded-xl border p-6 shadow-[var(--shadow-modal)] transition-[opacity,transform] data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0",
          {
            compact: "max-w-md",
            default: "max-w-lg",
            wide: "max-w-2xl",
            large: "max-w-3xl",
            workspace: "max-w-[calc(100dvw-4rem)]",
          }[size],
          className,
        )}
        {...props}
      >
        {children}
        <DialogClose className="focus-windows absolute top-4 right-4 inline-flex size-8 items-center justify-center rounded-md opacity-70 transition-opacity hover:opacity-100 disabled:pointer-events-none disabled:opacity-50">
          <X className="h-4 w-4" />
          <span className="sr-only">关闭</span>
        </DialogClose>
      </UIDialogContent>
    </>
  );
}

const DialogHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("flex shrink-0 flex-col space-y-1.5 pr-6 text-left", className)} {...props} />
);

const DialogBody = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("min-h-0 min-w-0 flex-1 space-y-4 overflow-y-auto overscroll-contain", className)} {...props} />
);

const DialogFooter = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn("flex shrink-0 flex-col-reverse gap-2 border-t pt-4 sm:flex-row sm:justify-end", className)}
    {...props}
  />
);

function DialogTitle({
  asChild = false,
  className,
  children,
  ref,
  ...props
}: React.ComponentProps<typeof UIDialogTitle> & { asChild?: boolean }) {
  if (asChild && React.isValidElement(children)) {
    return (
      <UIDialogTitle
        ref={ref}
        className={cn("text-lg leading-none font-semibold tracking-tight", className)}
        {...props}
        render={children}
      />
    );
  }
  return (
    <UIDialogTitle ref={ref} className={cn("text-lg leading-none font-semibold tracking-tight", className)} {...props}>
      {children}
    </UIDialogTitle>
  );
}

function DialogDescription({
  asChild = false,
  className,
  children,
  ref,
  ...props
}: React.ComponentProps<typeof UIDialogDescription> & { asChild?: boolean }) {
  if (asChild && React.isValidElement(children)) {
    return (
      <UIDialogDescription
        ref={ref}
        className={cn("text-muted-foreground text-sm", className)}
        {...props}
        render={children}
      />
    );
  }
  return (
    <UIDialogDescription ref={ref} className={cn("text-muted-foreground text-sm", className)} {...props}>
      {children}
    </UIDialogDescription>
  );
}

export {
  Dialog,
  DialogPortal,
  DialogOverlay,
  DialogTrigger,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogBody,
  DialogFooter,
  DialogTitle,
  DialogDescription,
};
