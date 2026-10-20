import * as Icons from "lucide-react";
import type { ComponentType, SVGProps } from "react";

// Registry icon placeholder resolved to the project's existing Lucide set.
export function IconPlaceholder({
  lucide,
  tabler: _tabler,
  hugeicons: _hugeicons,
  phosphor: _phosphor,
  remixicon: _remixicon,
  ...props
}: SVGProps<SVGSVGElement> & {
  lucide?: string;
  tabler?: string;
  hugeicons?: string;
  phosphor?: string;
  remixicon?: string;
}) {
  const Icon =
    (Icons as unknown as Record<string, ComponentType<SVGProps<SVGSVGElement>>>)[lucide ?? ""] ?? Icons.ChevronRight;
  return <Icon {...props} />;
}
