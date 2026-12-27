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

function Collapsible({ asChild = false, children, ref, ...props }: UICollapsibleProps & { asChild?: boolean }) {
  if (asChild && React.isValidElement(children)) {
    return <UICollapsible {...props} ref={ref} render={children} />;
  }
  return (
    <UICollapsible {...props} ref={ref}>
      {children}
    </UICollapsible>
  );
}

function CollapsibleTrigger({
  asChild = false,
  children,
  ref,
  ...props
}: UICollapsibleTriggerProps & { asChild?: boolean }) {
  if (asChild && React.isValidElement(children)) {
    return <UICollapsibleTrigger {...props} ref={ref} render={children} />;
  }
  return (
    <UICollapsibleTrigger {...props} ref={ref}>
      {children}
    </UICollapsibleTrigger>
  );
}

function CollapsibleContent({
  asChild = false,
  className,
  children,
  ref,
  ...props
}: UICollapsiblePanelProps & { asChild?: boolean }) {
  if (asChild && React.isValidElement(children)) {
    return <UICollapsiblePanel {...props} ref={ref} className={className} render={children} />;
  }
  return (
    <UICollapsiblePanel {...props} ref={ref} className={className}>
      {children}
    </UICollapsiblePanel>
  );
}

export { Collapsible, CollapsibleTrigger, CollapsibleContent };
