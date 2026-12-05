import * as React from "react";
import {
  createTabsController,
  Tabs as UITabs,
  TabsList as UITabsList,
  TabsPanel as UITabsPanel,
  TabsTab as UITabsTab,
  type TabsController,
} from "@ui-sdk/react/tabs";
import { cn } from "@/lib/utils";

const TabsControllerContext = React.createContext<TabsController | null>(null);

type TabsProps = Omit<React.ComponentProps<typeof UITabs>, "value" | "defaultValue" | "onValueChange" | "children"> & {
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  /** Radix naming kept for callers; maps onto the SDK activation mode. */
  activationMode?: "automatic" | "manual";
  /** Radix naming kept for callers; renders the child element as the root. */
  asChild?: boolean;
  children?: React.ReactNode;
};

const Tabs = React.forwardRef<HTMLDivElement, TabsProps>(
  ({ activationMode, activation, controller, onValueChange, asChild, children, ...props }, ref) => {
    const [internalController] = React.useState(() => createTabsController());
    const activeController = controller ?? internalController;
    const child = asChild && React.isValidElement<{ children?: React.ReactNode }>(children) ? children : null;
    return (
      <TabsControllerContext.Provider value={activeController}>
        <UITabs
          ref={ref}
          controller={activeController}
          activation={activation ?? activationMode}
          onValueChange={
            onValueChange
              ? (value) => {
                  if (value !== null) onValueChange(value);
                }
              : undefined
          }
          {...(child ? { render: child } : {})}
          {...props}
        >
          {child ? child.props.children : children}
        </UITabs>
      </TabsControllerContext.Provider>
    );
  },
);
Tabs.displayName = "Tabs";

type TabsListProps = Omit<React.ComponentProps<typeof UITabsList>, "className"> & { className?: string };

const TabsList = React.forwardRef<HTMLDivElement, TabsListProps>(({ className, ...props }, ref) => (
  <UITabsList
    ref={ref}
    className={cn(
      "text-muted-foreground bg-muted inline-flex h-auto min-h-10 max-w-full shrink-0 flex-wrap items-center justify-start gap-0.5 self-start rounded-md p-1",
      className,
    )}
    {...props}
  />
));
TabsList.displayName = "TabsList";

type TabsTriggerProps = Omit<React.ComponentProps<typeof UITabsTab>, "className" | "render"> & { className?: string };

const TabsTrigger = React.forwardRef<HTMLButtonElement, TabsTriggerProps>(({ className, value, ...props }, ref) => {
  const controller = React.useContext(TabsControllerContext);
  return (
    <UITabsTab
      ref={ref}
      value={value}
      className={cn(
        "data-selected:bg-background data-selected:text-foreground hover:bg-background/50 hover:text-foreground focus-windows disabled:text-text-disabled data-disabled:text-text-disabled inline-flex items-center justify-center rounded-md px-3 py-1.5 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-none disabled:pointer-events-none disabled:opacity-100 data-disabled:pointer-events-none data-disabled:opacity-100 [&_svg]:size-4 [&_svg]:shrink-0",
        className,
      )}
      {...props}
      render={(partProps, state) => (
        <button
          {...partProps}
          data-state={state.selected ? "active" : "inactive"}
          disabled={state.disabled || undefined}
          onMouseDown={(event) => {
            (partProps.onMouseDown as ((mouseEvent: React.MouseEvent<HTMLButtonElement>) => void) | undefined)?.(event);
            if (event.defaultPrevented || event.button !== 0 || event.ctrlKey) return;
            if (state.disabled) return;
            controller?.select(value);
          }}
          onKeyDown={(event) => {
            (partProps.onKeyDown as ((keyEvent: React.KeyboardEvent<HTMLButtonElement>) => void) | undefined)?.(event);
            if (event.defaultPrevented || (event.key !== "Enter" && event.key !== " ")) return;
            event.preventDefault();
            if (!state.disabled) controller?.select(value);
          }}
        />
      )}
    />
  );
});
TabsTrigger.displayName = "TabsTrigger";

type TabsContentProps = Omit<React.ComponentProps<typeof UITabsPanel>, "className" | "value"> & {
  className?: string;
  value: string;
  /** Radix naming kept for callers; keeps the panel mounted while unselected. */
  forceMount?: boolean;
};

const TabsContent = React.forwardRef<HTMLDivElement, TabsContentProps>(({ className, forceMount, ...props }, ref) => (
  <UITabsPanel
    ref={ref}
    keepMounted={forceMount}
    className={cn(
      "data-selected:animate-fade-in focus-windows mt-4 min-w-0 focus-visible:outline-none motion-reduce:data-selected:animate-none",
      className,
    )}
    {...props}
  />
));
TabsContent.displayName = "TabsContent";

export { Tabs, TabsList, TabsTrigger, TabsContent };
