import * as React from "react";
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemIndicator,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuShortcut,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger,
} from "@ui-sdk/react/menu";
import { Check, ChevronRight } from "@/components/ui/fluent-icons";
import { cn } from "@/lib/utils";

type MenuTriggerProps = Omit<React.ComponentProps<typeof MenuTrigger>, "children"> & {
  asChild?: boolean;
  children?: React.ReactNode;
};
type MenuContentProps = Omit<React.ComponentProps<typeof MenuContent>, "children"> & {
  position?: string;
  children?: React.ReactNode;
};
type MenuItemProps = Omit<React.ComponentProps<typeof MenuItem>, "children"> & {
  asChild?: boolean;
  inset?: boolean;
  children?: React.ReactNode;
};
type MenuCheckboxItemProps = Omit<React.ComponentProps<typeof MenuCheckboxItem>, "children"> & {
  asChild?: boolean;
  children?: React.ReactNode;
};
type MenuSubTriggerProps = Omit<React.ComponentProps<typeof MenuSubTrigger>, "children"> & {
  inset?: boolean;
  children?: React.ReactNode;
};

const DropdownMenu = Menu;
const DropdownMenuGroup = MenuGroup;
const DropdownMenuSub = MenuSub;
const DropdownMenuRadioGroup = MenuRadioGroup;

function DropdownMenuPortal({ children }: { children?: React.ReactNode }) {
  return <>{children}</>;
}

function DropdownMenuTrigger({ asChild = false, children, ref, ...props }: MenuTriggerProps) {
  if (asChild && React.isValidElement(children)) {
    return <MenuTrigger {...props} ref={ref} render={children} />;
  }
  return (
    <MenuTrigger {...props} ref={ref}>
      {children}
    </MenuTrigger>
  );
}

function DropdownMenuSubTrigger({ className, inset, children, ref, ...props }: MenuSubTriggerProps) {
  return (
    <MenuSubTrigger
      ref={ref}
      className={cn(
        "windows-menu-item focus:bg-accent data-open:bg-accent flex min-h-8 cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none select-none [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
        inset && "pl-8",
        className,
      )}
      {...props}
    >
      {children}
      <ChevronRight className="ml-auto" />
    </MenuSubTrigger>
  );
}

function DropdownMenuSubContent({ className, onClick, ref, ...props }: React.ComponentProps<typeof MenuSubContent>) {
  return (
    <MenuSubContent
      ref={ref}
      onClick={(event) => {
        event.stopPropagation();
        onClick?.(event);
      }}
      className={cn(
        "windows-flyout bg-popover text-popover-foreground z-[60] max-h-[var(--available-height)] min-w-[8rem] overflow-y-auto rounded-xl border p-1 shadow-[var(--shadow-popover)]",
        className,
      )}
      {...props}
    />
  );
}

function DropdownMenuContent({
  className,
  sideOffset = 4,
  position: _position,
  onClick,
  ref,
  ...props
}: MenuContentProps) {
  return (
    <MenuContent
      ref={ref}
      sideOffset={sideOffset}
      onClick={(event) => {
        event.stopPropagation();
        onClick?.(event);
      }}
      className={cn(
        "windows-flyout bg-popover text-popover-foreground z-[60] max-h-[var(--available-height)] min-w-[8rem] overflow-x-hidden overflow-y-auto rounded-xl border p-1 shadow-[var(--shadow-popover)]",
        className,
      )}
      {...props}
    />
  );
}

function DropdownMenuItem({ className, inset, asChild = false, children, ref, ...props }: MenuItemProps) {
  return (
    <MenuItem
      ref={ref}
      className={cn(
        "windows-menu-item focus:bg-accent focus:text-accent-foreground relative flex min-h-8 cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-sm transition-colors outline-none select-none data-disabled:pointer-events-none data-disabled:opacity-50 [&>svg]:size-4 [&>svg]:shrink-0",
        inset && "pl-8",
        className,
      )}
      {...props}
      {...(asChild && React.isValidElement(children) ? { render: children } : {})}
    >
      {asChild ? undefined : children}
    </MenuItem>
  );
}

function DropdownMenuCheckboxItem({
  className,
  asChild = false,
  children,
  checked,
  ref,
  ...props
}: MenuCheckboxItemProps) {
  return (
    <MenuCheckboxItem
      ref={ref}
      className={cn(
        "windows-menu-item focus:bg-accent focus:text-accent-foreground relative flex min-h-8 cursor-default items-center rounded-md py-1.5 pr-2 pl-8 text-sm transition-colors outline-none select-none data-disabled:pointer-events-none data-disabled:opacity-50",
        className,
      )}
      checked={checked}
      {...props}
      {...(asChild && React.isValidElement(children) ? { render: children } : {})}
    >
      {asChild ? undefined : (
        <>
          <span className="absolute left-2 flex h-3.5 w-3.5 items-center justify-center">
            <MenuItemIndicator>
              <Check className="h-4 w-4" />
            </MenuItemIndicator>
          </span>
          {children}
        </>
      )}
    </MenuCheckboxItem>
  );
}

function DropdownMenuRadioItem({
  className,
  children,
  ref,
  ...props
}: Omit<React.ComponentProps<typeof MenuRadioItem>, "children"> & { children?: React.ReactNode }) {
  return (
    <MenuRadioItem
      ref={ref}
      className={cn(
        "windows-menu-item focus:bg-accent focus:text-accent-foreground relative flex min-h-8 cursor-default items-center rounded-md py-1.5 pr-2 pl-8 text-sm transition-colors outline-none select-none data-disabled:pointer-events-none data-disabled:opacity-50",
        className,
      )}
      {...props}
    >
      <span className="absolute left-2 flex h-3.5 w-3.5 items-center justify-center">
        <MenuItemIndicator>
          <span aria-hidden="true" className="size-2 rounded-full bg-current" />
        </MenuItemIndicator>
      </span>
      {children}
    </MenuRadioItem>
  );
}

function DropdownMenuLabel({
  className,
  inset,
  ref,
  ...props
}: React.ComponentProps<typeof MenuGroupLabel> & { inset?: boolean }) {
  return (
    <MenuGroupLabel
      ref={ref}
      className={cn("px-2 py-1.5 text-sm font-semibold", inset && "pl-8", className)}
      {...props}
    />
  );
}

function DropdownMenuSeparator({ className, ref, ...props }: React.ComponentProps<typeof MenuSeparator>) {
  return <MenuSeparator ref={ref} className={cn("bg-muted -mx-1 my-1 h-px", className)} {...props} />;
}

function DropdownMenuShortcut({ className, ref, ...props }: React.ComponentProps<typeof MenuShortcut>) {
  return <MenuShortcut ref={ref} className={cn("ml-auto text-xs tracking-widest opacity-60", className)} {...props} />;
}

export {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuRadioItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuGroup,
  DropdownMenuPortal,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuRadioGroup,
};
