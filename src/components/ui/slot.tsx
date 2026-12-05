import * as React from "react";
import { cn } from "@/lib/utils";

function mergeRefs<T>(...refs: Array<React.Ref<T> | undefined>): React.Ref<T> | undefined {
  const active = refs.filter(Boolean) as React.Ref<T>[];
  if (active.length === 0) return undefined;
  if (active.length === 1) return active[0];
  return (node: T) => {
    for (const ref of active) {
      if (typeof ref === "function") ref(node);
      else (ref as React.MutableRefObject<T | null>).current = node;
    }
  };
}

type SlotProps = React.HTMLAttributes<HTMLElement> & { children?: React.ReactNode };

/** Minimal Slot: merge the wrapper props and ref into its single child. */
export const Slot = React.forwardRef<HTMLElement, SlotProps>(({ children, ...props }, ref) => {
  if (!React.isValidElement(children)) return null;
  const child = children as React.ReactElement<Record<string, unknown> & { ref?: React.Ref<unknown> }>;
  const childProps = child.props;
  return React.cloneElement(child, {
    ...props,
    ...childProps,
    className: cn(props.className, childProps.className as string | undefined),
    style: { ...props.style, ...(childProps.style as React.CSSProperties | undefined) },
    ref: mergeRefs(ref as React.Ref<unknown>, childProps.ref),
  } as never);
});
Slot.displayName = "Slot";
