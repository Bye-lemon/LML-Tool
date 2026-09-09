import { cn } from "@/lib/utils";

/** Windows ships Fluent Icons; Windows 10 falls back to the matching MDL2 glyphs. */
export function WindowsGlyph({
  glyph,
  className,
}: {
  glyph: "home" | "settings" | "minimize" | "maximize" | "restore" | "close";
  className?: string;
}) {
  const glyphs = {
    home: "\uE80F",
    settings: "\uE713",
    minimize: "\uE921",
    maximize: "\uE922",
    restore: "\uE923",
    close: "\uE8BB",
  };
  return (
    <span
      aria-hidden="true"
      className={cn("windows-glyph inline-flex shrink-0 items-center justify-center text-[20px]", className)}
    >
      {glyphs[glyph]}
    </span>
  );
}

export function WindowsHomeIcon({ className }: { className?: string }) {
  return <WindowsGlyph glyph="home" className={className} />;
}
export function WindowsSettingsIcon({ className }: { className?: string }) {
  return <WindowsGlyph glyph="settings" className={className} />;
}
