import * as React from "react";
import {
  Drawer as UIDrawer,
  DrawerBackdrop as UIDrawerBackdrop,
  DrawerClose as UIDrawerClose,
  DrawerContent as UIDrawerContent,
  DrawerDescription as UIDrawerDescription,
  DrawerTitle as UIDrawerTitle,
  DrawerTrigger as UIDrawerTrigger,
} from "@ui-sdk/react/drawer";
import { cn } from "@/lib/utils";

type UIDrawerProps = React.ComponentProps<typeof UIDrawer>;
type UIDrawerBackdropProps = React.ComponentProps<typeof UIDrawerBackdrop>;
type UIDrawerCloseProps = React.ComponentProps<typeof UIDrawerClose>;
type UIDrawerContentProps = React.ComponentProps<typeof UIDrawerContent>;
type UIDrawerTriggerProps = React.ComponentProps<typeof UIDrawerTrigger>;

type DrawerSide = "top" | "bottom" | "left" | "right";

type DrawerProps = Omit<UIDrawerProps, "side" | "onOpenChange"> & {
  side?: UIDrawerProps["side"];
  /** Vaul compatibility: the old adapter exposed `direction` on the root. */
  direction?: DrawerSide;
  /** Vaul compatibility: UI SDK sheets do not scale the page behind them. */
  shouldScaleBackground?: boolean;
  /** Vaul compatibility: UI SDK focuses the first focusable element by default. */
  autoFocus?: boolean;
  onOpenChange?: (open: boolean) => void;
};

const DrawerAutoFocusContext = React.createContext(true);

function Drawer({
  direction = "bottom",
  side,
  shouldScaleBackground = true,
  autoFocus = true,
  onOpenChange,
  children,
  ...props
}: DrawerProps) {
  void shouldScaleBackground;
  return (
    <DrawerAutoFocusContext.Provider value={autoFocus}>
      <UIDrawer {...props} side={side ?? direction} onOpenChange={(next) => onOpenChange?.(next)}>
        {children}
      </UIDrawer>
    </DrawerAutoFocusContext.Provider>
  );
}
Drawer.displayName = "Drawer";

const DrawerTrigger = React.forwardRef<HTMLButtonElement, UIDrawerTriggerProps & { asChild?: boolean }>(
  ({ asChild = false, children, ...props }, ref) => {
    if (asChild && React.isValidElement(children)) {
      return <UIDrawerTrigger {...props} ref={ref} render={children} />;
    }
    return (
      <UIDrawerTrigger {...props} ref={ref}>
        {children}
      </UIDrawerTrigger>
    );
  },
);
DrawerTrigger.displayName = "DrawerTrigger";

function DrawerPortal({ children }: { children?: React.ReactNode }) {
  return <>{children}</>;
}

const DrawerClose = React.forwardRef<HTMLButtonElement, UIDrawerCloseProps & { asChild?: boolean }>(
  ({ asChild = false, children, ...props }, ref) => {
    if (asChild && React.isValidElement(children)) {
      return <UIDrawerClose {...props} ref={ref} render={children} />;
    }
    return (
      <UIDrawerClose {...props} ref={ref}>
        {children}
      </UIDrawerClose>
    );
  },
);
DrawerClose.displayName = "DrawerClose";

const DrawerOverlay = React.forwardRef<HTMLDivElement, UIDrawerBackdropProps>(({ className, ...props }, ref) => (
  <UIDrawerBackdrop
    ref={ref}
    className={cn("windows-overlay fixed inset-0 z-50 bg-[var(--overlay)]", className)}
    {...props}
  />
));
DrawerOverlay.displayName = "DrawerOverlay";

type DrawerContentProps = Omit<UIDrawerContentProps, "children"> & {
  children?: React.ReactNode;
};

const DrawerContent = React.forwardRef<HTMLDivElement, DrawerContentProps>(
  ({ className, children, initialFocus, onClick, ...props }, ref) => {
    const autoFocus = React.useContext(DrawerAutoFocusContext);
    return (
      <>
        <DrawerOverlay />
        <UIDrawerContent
          ref={ref}
          initialFocus={initialFocus ?? (autoFocus ? undefined : "none")}
          onClick={(event) => {
            event.stopPropagation();
            onClick?.(event);
          }}
          className={cn(
            "bg-background fixed inset-x-0 bottom-0 z-50 mt-24 flex h-auto flex-col rounded-t-[10px] border",
            className,
          )}
          {...props}
        >
          <div className="bg-muted mx-auto mt-4 h-2 w-[100px] rounded-full" />
          {children}
        </UIDrawerContent>
      </>
    );
  },
);
DrawerContent.displayName = "DrawerContent";

const DrawerHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("grid gap-1.5 p-4 text-center sm:text-left", className)} {...props} />
);
DrawerHeader.displayName = "DrawerHeader";

const DrawerFooter = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("mt-auto flex flex-col gap-2 p-4", className)} {...props} />
);
DrawerFooter.displayName = "DrawerFooter";

const DrawerTitle = React.forwardRef<
  HTMLHeadingElement,
  React.ComponentProps<typeof UIDrawerTitle> & { asChild?: boolean }
>(({ asChild = false, className, children, ...props }, ref) => {
  if (asChild && React.isValidElement(children)) {
    return (
      <UIDrawerTitle
        ref={ref}
        className={cn("text-lg leading-none font-semibold tracking-tight", className)}
        {...props}
        render={children}
      />
    );
  }
  return (
    <UIDrawerTitle ref={ref} className={cn("text-lg leading-none font-semibold tracking-tight", className)} {...props}>
      {children}
    </UIDrawerTitle>
  );
});
DrawerTitle.displayName = "DrawerTitle";

const DrawerDescription = React.forwardRef<
  HTMLParagraphElement,
  React.ComponentProps<typeof UIDrawerDescription> & { asChild?: boolean }
>(({ asChild = false, className, children, ...props }, ref) => {
  if (asChild && React.isValidElement(children)) {
    return (
      <UIDrawerDescription
        ref={ref}
        className={cn("text-muted-foreground text-sm", className)}
        {...props}
        render={children}
      />
    );
  }
  return (
    <UIDrawerDescription ref={ref} className={cn("text-muted-foreground text-sm", className)} {...props}>
      {children}
    </UIDrawerDescription>
  );
});
DrawerDescription.displayName = "DrawerDescription";

export {
  Drawer,
  DrawerPortal,
  DrawerOverlay,
  DrawerTrigger,
  DrawerClose,
  DrawerContent,
  DrawerHeader,
  DrawerFooter,
  DrawerTitle,
  DrawerDescription,
};
