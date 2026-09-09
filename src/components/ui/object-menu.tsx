import { useState, type ReactNode } from "react";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";

/** Context actions belong to a named object, leaving text/input context menus untouched. */
export function ObjectMenu({
  label,
  children,
  actions,
}: {
  label: string;
  children: ReactNode;
  actions: { label: string; disabled?: boolean; onSelect: () => void }[];
}) {
  const [open, setOpen] = useState(false);
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="max-w-64 truncate"
          aria-label={label}
          aria-keyshortcuts="Shift+F10"
          onContextMenu={(event) => {
            event.preventDefault();
            setOpen(true);
          }}
          onKeyDown={(event) => {
            if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
              event.preventDefault();
              setOpen(true);
            }
          }}
        >
          {children}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {actions.map((action) => (
          <DropdownMenuItem key={action.label} disabled={action.disabled} onSelect={action.onSelect}>
            {action.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
