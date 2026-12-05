import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { X } from "@/components/ui/fluent-icons";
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

type SheetSide = "top" | "right" | "bottom" | "left";

type UIDrawerProps = React.ComponentProps<typeof UIDrawer>;
type UIDrawerBackdropProps = React.ComponentProps<typeof UIDrawerBackdrop>;
type UIDrawerCloseProps = React.ComponentProps<typeof UIDrawerClose>;
type UIDrawerContentProps = React.ComponentProps<typeof UIDrawerContent>;
type UIDrawerTriggerProps = React.ComponentProps<typeof UIDrawerTrigger>;

type SheetProps = Omit<UIDrawerProps, "side" | "onOpenChange"> & {
  side?: SheetSide;
  onOpenChange?: (open: boolean) => void;
};

function sideOfSheetContent(children: React.ReactNode): SheetSide | undefined {
  for (const child of React.Children.toArray(children)) {
    if (!React.isValidElement(child) || child.type !== SheetContent) continue;
    const side = (child.props as { side?: SheetSide }).side;
    if (side) return side;
  }
  return undefined;
}

/** The drawer root owns the edge, so the content side is lifted to it. */
function Sheet({ side, children, onOpenChange, ...props }: SheetProps) {
  const resolvedSide = side ?? sideOfSheetContent(children) ?? "right";
  return (
    <UIDrawer {...props} side={resolvedSide} onOpenChange={(next) => onOpenChange?.(next)}>
      {children}
    </UIDrawer>
  );
}
Sheet.displayName = "Sheet";

const SheetTrigger = React.forwardRef<HTMLButtonElement, UIDrawerTriggerProps & { asChild?: boolean }>(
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
SheetTrigger.displayName = "SheetTrigger";

function SheetPortal({ children }: { children?: React.ReactNode }) {
  return <>{children}</>;
}

const SheetClose = React.forwardRef<HTMLButtonElement, UIDrawerCloseProps & { asChild?: boolean }>(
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
SheetClose.displayName = "SheetClose";

const SheetOverlay = React.forwardRef<HTMLDivElement, UIDrawerBackdropProps>(({ className, ...props }, ref) => (
  <UIDrawerBackdrop
    ref={ref}
    className={cn("windows-overlay fixed inset-0 z-50 bg-[var(--overlay)]", className)}
    {...props}
  />
));
SheetOverlay.displayName = "SheetOverlay";

const sheetVariants = cva("bg-background fixed z-50 gap-4 p-6 shadow-[var(--shadow-modal)]", {
  variants: {
    side: {
      top: "inset-x-0 top-0 border-b",
      bottom: "inset-x-0 bottom-0 border-t",
      left: "inset-y-0 left-0 h-full w-3/4 border-r sm:max-w-sm",
      right: "inset-y-0 right-0 h-full w-3/4 border-l sm:max-w-sm",
    },
  },
  defaultVariants: { side: "right" },
});

interface SheetContentProps extends Omit<UIDrawerContentProps, "children">, VariantProps<typeof sheetVariants> {
  children?: React.ReactNode;
}

const SheetContent = React.forwardRef<HTMLDivElement, SheetContentProps>(
  ({ side = "right", className, children, onClick, ...props }, ref) => (
    <>
      <SheetOverlay />
      <UIDrawerContent
        ref={ref}
        onClick={(event) => {
          event.stopPropagation();
          onClick?.(event);
        }}
        className={cn(sheetVariants({ side }), className)}
        {...props}
      >
        <UIDrawerClose className="focus-windows absolute top-4 right-4 inline-flex size-8 items-center justify-center rounded-md opacity-70 transition-opacity hover:opacity-100 disabled:pointer-events-none">
          <X className="h-4 w-4" />
          <span className="sr-only">关闭</span>
        </UIDrawerClose>
        {children}
      </UIDrawerContent>
    </>
  ),
);
SheetContent.displayName = "SheetContent";

const SheetHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("flex flex-col space-y-2 pr-6 text-center sm:text-left", className)} {...props} />
);

const SheetTitle = React.forwardRef<
  HTMLHeadingElement,
  React.ComponentProps<typeof UIDrawerTitle> & { asChild?: boolean }
>(({ asChild = false, className, children, ...props }, ref) => {
  if (asChild && React.isValidElement(children)) {
    return (
      <UIDrawerTitle
        ref={ref}
        className={cn("text-foreground text-lg font-semibold", className)}
        {...props}
        render={children}
      />
    );
  }
  return (
    <UIDrawerTitle ref={ref} className={cn("text-foreground text-lg font-semibold", className)} {...props}>
      {children}
    </UIDrawerTitle>
  );
});
SheetTitle.displayName = "SheetTitle";

const SheetDescription = React.forwardRef<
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
SheetDescription.displayName = "SheetDescription";

export {
  Sheet,
  SheetPortal,
  SheetOverlay,
  SheetTrigger,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
};
