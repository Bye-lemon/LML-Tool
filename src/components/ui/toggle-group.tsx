import * as React from "react";
import { Toggle as UIToggle, ToggleGroup as UIToggleGroup } from "@ui-sdk/react/toggle";
import { SegmentedControl, SegmentedControlItem } from "@ui-sdk/react/segmented-control";
import { type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";
import { toggleVariants } from "@/components/ui/toggle";

type ToggleGroupMode = "single" | "multiple";

type ToggleGroupContextValue = VariantProps<typeof toggleVariants> & { mode: ToggleGroupMode };

const ToggleGroupContext = React.createContext<ToggleGroupContextValue>({
  size: "default",
  variant: "default",
  mode: "single",
});

type ToggleGroupBaseProps = Omit<
  React.ComponentProps<typeof UIToggleGroup>,
  "value" | "defaultValue" | "onValueChange" | "multiple" | "className" | "children"
> & {
  className?: string;
  children?: React.ReactNode;
} & VariantProps<typeof toggleVariants>;

type ToggleGroupSingleProps = ToggleGroupBaseProps & {
  type: "single";
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
};

type ToggleGroupMultipleProps = ToggleGroupBaseProps & {
  type: "multiple";
  value?: string[];
  defaultValue?: string[];
  onValueChange?: (value: string[]) => void;
};

type ToggleGroupProps = ToggleGroupSingleProps | ToggleGroupMultipleProps;

function toValues(value: string | string[] | undefined) {
  if (value === undefined) return undefined;
  if (Array.isArray(value)) return value;
  return value ? [value] : [];
}

const ToggleGroup = React.forwardRef<HTMLDivElement, ToggleGroupProps>(
  ({ className, variant, size, children, type, value, defaultValue, onValueChange, ...props }, ref) => {
    const context: ToggleGroupContextValue = { variant, size, mode: type };
    const content = <ToggleGroupContext.Provider value={context}>{children}</ToggleGroupContext.Provider>;

    if (type === "multiple") {
      return (
        <UIToggleGroup
          ref={ref}
          multiple
          value={toValues(value)}
          defaultValue={toValues(defaultValue)}
          onValueChange={(next) => (onValueChange as ((value: string[]) => void) | undefined)?.(next)}
          className={cn("flex flex-wrap items-center gap-1", className)}
          {...(props as React.ComponentProps<typeof UIToggleGroup>)}
        >
          {content}
        </UIToggleGroup>
      );
    }

    const singleValue = value as string | undefined;
    const singleDefault = defaultValue as string | undefined;
    return (
      <SegmentedControl
        ref={ref}
        value={singleValue === undefined ? undefined : singleValue || null}
        defaultValue={singleDefault === undefined ? undefined : singleDefault || null}
        onValueChange={(next) => (onValueChange as ((value: string) => void) | undefined)?.(next ?? "")}
        className={cn("flex flex-wrap items-center gap-1", className)}
        {...(props as React.ComponentProps<typeof SegmentedControl>)}
      >
        {content}
      </SegmentedControl>
    );
  },
);

ToggleGroup.displayName = "ToggleGroup";

type ToggleGroupItemProps = Omit<React.ComponentProps<typeof UIToggle>, "className" | "children"> & {
  className?: string;
  children?: React.ReactNode;
  value: string;
} & VariantProps<typeof toggleVariants>;

const ToggleGroupItem = React.forwardRef<HTMLButtonElement, ToggleGroupItemProps>(
  ({ className, children, variant, size, value, ...props }, ref) => {
    const context = React.useContext(ToggleGroupContext);
    const classes = cn(
      toggleVariants({
        variant: context.variant || variant,
        size: context.size || size,
      }),
      context.mode === "single" && "data-checked:bg-accent data-checked:text-accent-foreground",
      className,
    );

    if (context.mode === "single") {
      return (
        <SegmentedControlItem
          ref={ref}
          {...(props as React.ComponentProps<typeof SegmentedControlItem>)}
          value={value}
          className={classes}
        >
          {children}
        </SegmentedControlItem>
      );
    }

    return (
      <UIToggle ref={ref} value={value} className={classes} {...props}>
        {children}
      </UIToggle>
    );
  },
);

ToggleGroupItem.displayName = "ToggleGroupItem";

export { ToggleGroup, ToggleGroupItem };
