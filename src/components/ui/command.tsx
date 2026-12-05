import * as React from "react";
import { Search } from "@/components/ui/fluent-icons";
import {
  Command as UICommand,
  CommandEmpty as UICommandEmpty,
  CommandGroup as UICommandGroup,
  CommandGroupLabel as UICommandGroupLabel,
  CommandInput as UICommandInput,
  CommandItem as UICommandItem,
  CommandList as UICommandList,
  CommandSeparator as UICommandSeparator,
  CommandShortcut as UICommandShortcut,
} from "@ui-sdk/react/command";
import { cn } from "@/lib/utils";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

type UICommandProps = React.ComponentProps<typeof UICommand>;

type CommandInputProps = React.ComponentProps<typeof UICommandInput> & {
  /** cmdk-compatible alias for the root command query change callback. */
  onValueChange?: (value: string) => void;
};

type ControlledInput = {
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
};

/**
 * cmdk input props (`value` + `onValueChange`) drive the command query, which
 * lives on the root. Find the search field so the root can own that state.
 */
function findControlledInput(children: React.ReactNode): ControlledInput | undefined {
  if (typeof children === "function") return undefined;
  let found: ControlledInput | undefined;
  React.Children.forEach(children, (child) => {
    if (found || !React.isValidElement(child)) return;
    const element = child as React.ReactElement<{ children?: React.ReactNode }>;
    if (element.type === CommandInput) {
      const props = element.props as CommandInputProps;
      if (props.value !== undefined || props.defaultValue !== undefined || props.onValueChange) {
        found = {
          value: props.value === undefined ? undefined : String(props.value),
          defaultValue: props.defaultValue === undefined ? undefined : String(props.defaultValue),
          onValueChange: props.onValueChange,
        };
      }
      return;
    }
    if (element.props?.children !== undefined) {
      found = findControlledInput(element.props.children);
    }
  });
  return found;
}

type CommandProps = UICommandProps & {
  /** cmdk-compatible switch for the built-in filter. `false` keeps every item. */
  shouldFilter?: boolean;
};

const Command = React.forwardRef<HTMLDivElement, CommandProps>(
  ({ className, shouldFilter, filter, query, defaultQuery, onQueryChange, children, ...props }, ref) => {
    const controlled = typeof children === "function" ? undefined : findControlledInput(children);
    const inputOnValueChange = controlled?.onValueChange;
    const handleQueryChange = React.useCallback(
      (next: string, details: Parameters<NonNullable<UICommandProps["onQueryChange"]>>[1]) => {
        onQueryChange?.(next, details);
        inputOnValueChange?.(next);
      },
      [onQueryChange, inputOnValueChange],
    );
    const nextQuery = query ?? controlled?.value;
    const nextDefaultQuery = defaultQuery ?? controlled?.defaultValue;
    return (
      <UICommand
        ref={ref}
        filter={shouldFilter === false ? false : filter}
        {...(nextQuery === undefined ? {} : { query: nextQuery })}
        {...(nextDefaultQuery === undefined ? {} : { defaultQuery: nextDefaultQuery })}
        onQueryChange={handleQueryChange}
        className={cn(
          "bg-popover text-popover-foreground flex h-full min-h-0 w-full flex-col overflow-hidden rounded-md",
          className,
        )}
        {...props}
      >
        {children}
      </UICommand>
    );
  },
);
Command.displayName = "Command";

type CommandDialogProps = React.ComponentProps<typeof Dialog>;

const CommandDialog = ({ children, ...props }: CommandDialogProps) => (
  <Dialog {...props}>
    <DialogContent className="gap-0 p-0 [&>button]:hidden" aria-describedby={undefined}>
      <DialogTitle className="sr-only">搜索工具与操作</DialogTitle>
      <Command className="[&_[data-slot=command-group-label]]:text-muted-foreground [&_[data-command-input-wrapper]_svg]:h-5 [&_[data-command-input-wrapper]_svg]:w-5 [&_[data-slot=command-group-label]]:px-2 [&_[data-slot=command-group-label]]:font-medium [&_[data-slot=command-group]]:px-2 [&_[data-slot=command-group]:not([hidden])_~[data-slot=command-group]]:pt-0 [&_[data-slot=command-input]]:h-12 [&_[data-slot=command-item]]:px-2 [&_[data-slot=command-item]]:py-3 [&_[data-slot=command-item]_svg]:h-5 [&_[data-slot=command-item]_svg]:w-5">
        {children}
      </Command>
    </DialogContent>
  </Dialog>
);
CommandDialog.displayName = "CommandDialog";

const CommandInput = React.forwardRef<HTMLInputElement, CommandInputProps>(
  ({ className, value: _value, defaultValue: _defaultValue, onValueChange: _onValueChange, ...props }, ref) => (
    <div className="flex items-center border-b px-3" data-command-input-wrapper="">
      <Search className="mr-2 h-4 w-4 shrink-0 opacity-50" />
      <UICommandInput
        ref={ref}
        aria-label={props["aria-label"] ?? (props["aria-labelledby"] ? undefined : (props.placeholder ?? "搜索命令"))}
        className={cn(
          "placeholder:text-muted-foreground flex h-11 w-full rounded-md bg-transparent py-3 text-sm outline-none disabled:cursor-not-allowed disabled:opacity-50",
          className,
        )}
        {...props}
      />
    </div>
  ),
);
CommandInput.displayName = "CommandInput";

const CommandList = React.forwardRef<HTMLDivElement, React.ComponentProps<typeof UICommandList>>(
  ({ className, ...props }, ref) => (
    <UICommandList
      ref={ref}
      className={cn("max-h-[min(60vh,420px)] overflow-x-hidden overflow-y-auto", className)}
      {...props}
    />
  ),
);
CommandList.displayName = "CommandList";

const CommandEmpty = React.forwardRef<HTMLDivElement, React.ComponentProps<typeof UICommandEmpty>>(
  ({ className, ...props }, ref) => (
    <UICommandEmpty ref={ref} className={cn("py-6 text-center text-sm", className)} {...props} />
  ),
);
CommandEmpty.displayName = "CommandEmpty";

type CommandGroupProps = Omit<React.ComponentProps<typeof UICommandGroup>, "children"> & {
  children?: React.ReactNode;
  /** cmdk-compatible group label; rendered as the group label part. */
  heading?: React.ReactNode;
};

const CommandGroup = React.forwardRef<HTMLDivElement, CommandGroupProps>(
  ({ className, heading, children, ...props }, ref) => (
    <UICommandGroup
      ref={ref}
      className={cn(
        "text-foreground [&_[data-slot=command-group-label]]:text-muted-foreground overflow-hidden p-1 [&_[data-slot=command-group-label]]:px-2 [&_[data-slot=command-group-label]]:py-1.5 [&_[data-slot=command-group-label]]:text-xs [&_[data-slot=command-group-label]]:font-medium",
        className,
      )}
      {...props}
    >
      {heading ? (
        <UICommandGroupLabel className="text-muted-foreground px-2 py-1.5 text-xs font-medium">
          {heading}
        </UICommandGroupLabel>
      ) : null}
      {children}
    </UICommandGroup>
  ),
);
CommandGroup.displayName = "CommandGroup";

const CommandSeparator = React.forwardRef<HTMLDivElement, React.ComponentProps<typeof UICommandSeparator>>(
  ({ className, ...props }, ref) => (
    <UICommandSeparator ref={ref} className={cn("bg-border -mx-1 h-px", className)} {...props} />
  ),
);
CommandSeparator.displayName = "CommandSeparator";

const CommandItem = React.forwardRef<HTMLDivElement, React.ComponentProps<typeof UICommandItem>>(
  ({ className, value, label, ...props }, ref) => (
    <UICommandItem
      ref={ref}
      value={value}
      label={label ?? value}
      className={cn(
        "data-highlighted:bg-accent data-highlighted:text-accent-foreground relative flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none select-none data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
        className,
      )}
      {...props}
    />
  ),
);
CommandItem.displayName = "CommandItem";

const CommandShortcut = ({ className, ...props }: React.ComponentProps<typeof UICommandShortcut>) => (
  <UICommandShortcut className={cn("text-muted-foreground ml-auto text-xs tracking-widest", className)} {...props} />
);
CommandShortcut.displayName = "CommandShortcut";

export {
  Command,
  CommandDialog,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandShortcut,
  CommandSeparator,
};
