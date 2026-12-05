import * as React from "react";
import {
  AlertDialog as UIAlertDialog,
  AlertDialogBackdrop as UIAlertDialogBackdrop,
  AlertDialogClose as UIAlertDialogClose,
  AlertDialogContent as UIAlertDialogContent,
  AlertDialogDescription as UIAlertDialogDescription,
  AlertDialogTitle as UIAlertDialogTitle,
  AlertDialogTrigger as UIAlertDialogTrigger,
} from "@ui-sdk/react/alert-dialog";
import { cn } from "@/lib/utils";
import { DialogBody as AlertDialogBody } from "@/components/ui/dialog";
import { buttonVariants } from "@/components/ui/button";

type UIAlertDialogProps = React.ComponentProps<typeof UIAlertDialog>;
type UIAlertDialogBackdropProps = React.ComponentProps<typeof UIAlertDialogBackdrop>;
type UIAlertDialogCloseProps = React.ComponentProps<typeof UIAlertDialogClose>;
type UIAlertDialogContentProps = React.ComponentProps<typeof UIAlertDialogContent>;
type UIAlertDialogTriggerProps = React.ComponentProps<typeof UIAlertDialogTrigger>;

const AlertDialogBehaviorContext = React.createContext<React.MutableRefObject<{
  onEscapeKeyDown?: (event: Event) => void;
}> | null>(null);

type AlertDialogProps = Omit<UIAlertDialogProps, "onOpenChange"> & {
  onOpenChange?: (open: boolean) => void;
};

/** Radix-style escape guard kept in the adapter; UI SDK reports refused dismissals. */
type AlertDialogContentProps = Omit<UIAlertDialogContentProps, "onEscapeKeyDown" | "children"> & {
  children?: React.ReactNode;
  onEscapeKeyDown?: (event: Event) => void;
};

function AlertDialog({ onOpenChange, ...props }: AlertDialogProps) {
  const behaviorRef = React.useRef<{ onEscapeKeyDown?: (event: Event) => void }>({});
  return (
    <AlertDialogBehaviorContext.Provider value={behaviorRef}>
      <UIAlertDialog
        {...props}
        onOpenChange={(next, details) => {
          if (!next && details.reason === "escape-key") {
            const handler = behaviorRef.current.onEscapeKeyDown;
            if (handler) {
              const event = {
                defaultPrevented: false,
                preventDefault() {
                  event.defaultPrevented = true;
                },
              };
              handler(event as unknown as Event);
              if (event.defaultPrevented) {
                details.cancel();
                return;
              }
            }
          }
          onOpenChange?.(next);
        }}
      />
    </AlertDialogBehaviorContext.Provider>
  );
}
AlertDialog.displayName = "AlertDialog";

const AlertDialogTrigger = React.forwardRef<HTMLButtonElement, UIAlertDialogTriggerProps & { asChild?: boolean }>(
  ({ asChild = false, children, ...props }, ref) => {
    if (asChild && React.isValidElement(children)) {
      return <UIAlertDialogTrigger {...props} ref={ref} render={children} />;
    }
    return (
      <UIAlertDialogTrigger {...props} ref={ref}>
        {children}
      </UIAlertDialogTrigger>
    );
  },
);
AlertDialogTrigger.displayName = "AlertDialogTrigger";

function AlertDialogPortal({ children }: { children?: React.ReactNode }) {
  return <>{children}</>;
}

const AlertDialogOverlay = React.forwardRef<HTMLDivElement, UIAlertDialogBackdropProps>(
  ({ className, ...props }, ref) => (
    <UIAlertDialogBackdrop
      ref={ref}
      className={cn(
        "windows-overlay duration-ui fixed inset-0 z-50 bg-[var(--overlay)] transition-opacity data-ending-style:opacity-0 data-starting-style:opacity-0",
        className,
      )}
      {...props}
    />
  ),
);
AlertDialogOverlay.displayName = "AlertDialogOverlay";

const AlertDialogContent = React.forwardRef<HTMLDivElement, AlertDialogContentProps>(
  ({ className, onEscapeKeyDown, onClick, ...props }, ref) => {
    const behaviorRef = React.useContext(AlertDialogBehaviorContext);
    React.useEffect(() => {
      if (!behaviorRef) return;
      behaviorRef.current = { onEscapeKeyDown };
      return () => {
        behaviorRef.current = {};
      };
    }, [behaviorRef, onEscapeKeyDown]);
    return (
      <>
        <AlertDialogOverlay />
        <UIAlertDialogContent
          ref={ref}
          onClick={(event) => {
            event.stopPropagation();
            onClick?.(event);
          }}
          className={cn(
            "bg-background duration-ui ease-fluent fixed top-[50%] left-[50%] z-50 flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg min-w-0 -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-hidden rounded-xl border p-6 shadow-[var(--shadow-modal)] transition-[opacity,transform] data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0",
            className,
          )}
          {...props}
        />
      </>
    );
  },
);
AlertDialogContent.displayName = "AlertDialogContent";

const AlertDialogHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("flex shrink-0 flex-col space-y-2 text-left", className)} {...props} />
);

const AlertDialogFooter = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn("flex shrink-0 flex-col-reverse gap-2 border-t pt-4 sm:flex-row sm:justify-end", className)}
    {...props}
  />
);

const AlertDialogTitle = React.forwardRef<
  HTMLHeadingElement,
  React.ComponentProps<typeof UIAlertDialogTitle> & { asChild?: boolean }
>(({ asChild = false, className, children, ...props }, ref) => {
  if (asChild && React.isValidElement(children)) {
    return (
      <UIAlertDialogTitle ref={ref} className={cn("text-lg font-semibold", className)} {...props} render={children} />
    );
  }
  return (
    <UIAlertDialogTitle ref={ref} className={cn("text-lg font-semibold", className)} {...props}>
      {children}
    </UIAlertDialogTitle>
  );
});
AlertDialogTitle.displayName = "AlertDialogTitle";

const AlertDialogDescription = React.forwardRef<
  HTMLParagraphElement,
  React.ComponentProps<typeof UIAlertDialogDescription> & { asChild?: boolean }
>(({ asChild = false, className, children, ...props }, ref) => {
  if (asChild && React.isValidElement(children)) {
    return (
      <UIAlertDialogDescription
        ref={ref}
        className={cn("text-muted-foreground text-sm", className)}
        {...props}
        render={children}
      />
    );
  }
  return (
    <UIAlertDialogDescription ref={ref} className={cn("text-muted-foreground text-sm", className)} {...props}>
      {children}
    </UIAlertDialogDescription>
  );
});
AlertDialogDescription.displayName = "AlertDialogDescription";

const AlertDialogAction = React.forwardRef<HTMLButtonElement, UIAlertDialogCloseProps & { asChild?: boolean }>(
  ({ asChild = false, className, children, ...props }, ref) => {
    if (asChild && React.isValidElement(children)) {
      return (
        <UIAlertDialogClose
          ref={ref}
          className={cn(buttonVariants(), className)}
          {...props}
          value="confirm"
          render={children}
        />
      );
    }
    return (
      <UIAlertDialogClose ref={ref} className={cn(buttonVariants(), className)} {...props} value="confirm">
        {children}
      </UIAlertDialogClose>
    );
  },
);
AlertDialogAction.displayName = "AlertDialogAction";

const AlertDialogCancel = React.forwardRef<HTMLButtonElement, UIAlertDialogCloseProps & { asChild?: boolean }>(
  ({ asChild = false, className, children, ...props }, ref) => {
    if (asChild && React.isValidElement(children)) {
      return (
        <UIAlertDialogClose
          ref={ref}
          className={cn(buttonVariants({ variant: "outline" }), "mt-2 sm:mt-0", className)}
          {...props}
          render={children}
        />
      );
    }
    return (
      <UIAlertDialogClose
        ref={ref}
        className={cn(buttonVariants({ variant: "outline" }), "mt-2 sm:mt-0", className)}
        {...props}
      >
        {children}
      </UIAlertDialogClose>
    );
  },
);
AlertDialogCancel.displayName = "AlertDialogCancel";

export {
  AlertDialog,
  AlertDialogPortal,
  AlertDialogOverlay,
  AlertDialogTrigger,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogBody,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogAction,
  AlertDialogCancel,
};
