import * as React from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

const NativeSelect = React.forwardRef<HTMLSelectElement, React.ComponentProps<"select">>(
  ({ className, children, ...props }, ref) => (
    <span
      className={cn(
        "relative inline-grid min-w-0 items-center align-middle",
        className
          ?.split(/\s+/)
          .filter((token) => /^(?:(?:sm|md|lg|xl):)?(?:w-|min-w-|max-w-|flex-|col-|self-)/.test(token))
          .join(" "),
      )}
    >
      <select
        ref={ref}
        className={cn(
          "windows-input border-input bg-control text-foreground focus-windows disabled:bg-control-disabled disabled:text-text-disabled h-9 min-w-0 appearance-none rounded-md border py-1.5 pr-8 pl-2.5 text-sm outline-none disabled:cursor-not-allowed",
          className,
          "pr-8",
        )}
        {...props}
      >
        {children}
      </select>
      <ChevronDown aria-hidden="true" className="text-muted-foreground pointer-events-none absolute right-2 size-4" />
    </span>
  ),
);
NativeSelect.displayName = "NativeSelect";

const NativeSelectOption = (props: React.ComponentProps<"option">) => <option {...props} />;
const NativeSelectOptGroup = (props: React.ComponentProps<"optgroup">) => <optgroup {...props} />;

export { NativeSelect, NativeSelectOption, NativeSelectOptGroup };
