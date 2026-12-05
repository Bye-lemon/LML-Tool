import * as React from "react";
import {
  Collapsible as UICollapsible,
  CollapsiblePanel as UICollapsiblePanel,
  CollapsibleTrigger as UICollapsibleTrigger,
} from "@ui-sdk/react/collapsible";

type UICollapsibleProps = Omit<React.ComponentProps<typeof UICollapsible>, "children"> & {
  children?: React.ReactNode;
};
type UICollapsibleTriggerProps = Omit<React.ComponentProps<typeof UICollapsibleTrigger>, "children"> & {
  children?: React.ReactNode;
};
type UICollapsiblePanelProps = Omit<React.ComponentProps<typeof UICollapsiblePanel>, "children"> & {
  children?: React.ReactNode;
};

const Collapsible = React.forwardRef<HTMLDivElement, UICollapsibleProps & { asChild?: boolean }>(
  ({ asChild = false, children, ...props }, ref) => {
    if (asChild && React.isValidElement(children)) {
      return <UICollapsible {...props} ref={ref} render={children} />;
    }
    return (
      <UICollapsible {...props} ref={ref}>
        {children}
      </UICollapsible>
    );
  },
);
Collapsible.displayName = "Collapsible";

const CollapsibleTrigger = React.forwardRef<HTMLButtonElement, UICollapsibleTriggerProps & { asChild?: boolean }>(
  ({ asChild = false, children, ...props }, ref) => {
    if (asChild && React.isValidElement(children)) {
      return <UICollapsibleTrigger {...props} ref={ref} render={children} />;
    }
    return (
      <UICollapsibleTrigger {...props} ref={ref}>
        {children}
      </UICollapsibleTrigger>
    );
  },
);
CollapsibleTrigger.displayName = "CollapsibleTrigger";

const CollapsibleContent = React.forwardRef<HTMLDivElement, UICollapsiblePanelProps & { asChild?: boolean }>(
  ({ asChild = false, className, children, ...props }, ref) => {
    if (asChild && React.isValidElement(children)) {
      return <UICollapsiblePanel {...props} ref={ref} className={className} render={children} />;
    }
    return (
      <UICollapsiblePanel {...props} ref={ref} className={className}>
        {children}
      </UICollapsiblePanel>
    );
  },
);
CollapsibleContent.displayName = "CollapsibleContent";

export { Collapsible, CollapsibleTrigger, CollapsibleContent };
