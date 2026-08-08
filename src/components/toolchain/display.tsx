import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { ToolchainPathBox } from "./ToolchainTable";

type MonospacePathProps = {
  value: string;
  className?: string;
  mode?: "truncate" | "break";
  muted?: boolean;
};

export function MonospacePath({ value, className, mode = "break", muted = true }: MonospacePathProps) {
  if (!value?.trim()) return null;

  return (
    <code
      className={cn(
        "block max-w-full min-w-0 font-mono text-[11px] leading-relaxed",
        muted ? "text-muted-foreground" : "text-foreground",
        mode === "truncate" ? "truncate" : "break-all",
        className,
      )}
      title={value}
    >
      {value}
    </code>
  );
}

export function PathField({
  label,
  value,
  empty = "—",
  truncate = false,
}: {
  label: string;
  value?: string | null;
  empty?: string;
  truncate?: boolean;
}) {
  const text = value?.trim();

  return (
    <div className="min-w-0 space-y-1 overflow-hidden">
      <span className="text-muted-foreground block text-xs">{label}</span>
      {text ? (
        <ToolchainPathBox className={truncate ? "overflow-hidden" : undefined}>
          <MonospacePath value={text} mode={truncate ? "truncate" : "break"} />
        </ToolchainPathBox>
      ) : (
        <span className="text-muted-foreground text-xs">{empty}</span>
      )}
    </div>
  );
}

export function InlineCommand({ children }: { children: ReactNode }) {
  return <code className="bg-muted/80 text-foreground rounded px-1.5 py-0.5 font-mono text-[11px]">{children}</code>;
}

export function ToolchainSuggestionBox({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="border-border/70 bg-muted/40 rounded-lg border px-4 py-3">
      <p className="text-foreground text-sm font-medium">{title}</p>
      <div className="mt-2 text-sm">{children}</div>
    </div>
  );
}
