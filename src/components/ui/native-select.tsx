import * as React from "react";
import * as SelectPrimitive from "@radix-ui/react-select";
import { cn } from "@/lib/utils";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "./select";

const NativeSelectOption = (props: React.ComponentProps<"option">) => <option {...props} />;
type Option = { value: string; text: string; disabled: boolean; group?: string };

function optionText(children: React.ReactNode): string {
  return React.Children.toArray(children)
    .map((child) =>
      React.isValidElement<{ children?: React.ReactNode }>(child) ? optionText(child.props.children) : String(child),
    )
    .join("");
}

function readOptions(children: React.ReactNode, group?: string, disabled = false): Option[] {
  return React.Children.toArray(children).flatMap((child) => {
    if (!React.isValidElement<React.ComponentProps<"option"> & { label?: string }>(child)) return [];
    if (child.type === React.Fragment) return readOptions(child.props.children, group, disabled);
    if (child.type === "optgroup")
      return readOptions(child.props.children, child.props.label, disabled || !!child.props.disabled);
    if (child.type !== "option" && child.type !== NativeSelectOption) return [];
    const text = child.props.label ?? optionText(child.props.children);
    return [
      {
        value: String(child.props.value ?? optionText(child.props.children)),
        text,
        disabled: disabled || !!child.props.disabled,
        group,
      },
    ];
  });
}

// Keep the native form/value event contract for existing callers. Only the visible
// single-choice popup is replaced; multi-select/listbox semantics remain native.
const NativeSelect = React.forwardRef<HTMLSelectElement, React.ComponentProps<"select">>(
  ({ className, children, value, defaultValue, onChange, id, multiple, size, autoFocus, ...props }, ref) => {
    const nativeRef = React.useRef<HTMLSelectElement>(null);
    const triggerRef = React.useRef<HTMLButtonElement>(null);
    React.useImperativeHandle(ref, () => nativeRef.current!);
    const options = readOptions(children);
    const [draft, setDraft] = React.useState(() =>
      String(defaultValue ?? options.find((option) => !option.disabled)?.value ?? ""),
    );
    const selected = String(value ?? draft);
    const current = options.find((option) => option.value === selected) ?? options.find((option) => !option.disabled);
    // Encode every value, including empty strings, so no user value can collide
    // with Radix's reserved empty placeholder value.
    const encode = (raw: string) => `option:${raw}`;
    React.useEffect(() => {
      if (autoFocus) triggerRef.current?.focus();
    }, [autoFocus]);
    React.useEffect(() => {
      const element = nativeRef.current;
      const form = element?.form;
      const reset = () =>
        queueMicrotask(() => {
          if (element) setDraft(element.value);
        });
      form?.addEventListener("reset", reset);
      return () => form?.removeEventListener("reset", reset);
    }, []);
    if (multiple || (size && size > 1)) {
      return (
        <select
          {...props}
          ref={nativeRef}
          id={id}
          multiple={multiple}
          size={size}
          value={value}
          defaultValue={defaultValue}
          onChange={onChange}
          className={cn("windows-input focus-windows bg-control rounded-md border text-sm", className)}
        >
          {children}
        </select>
      );
    }
    return (
      <>
        <Select
          value={current ? encode(current.value) : ""}
          disabled={props.disabled}
          onValueChange={(next) => {
            const element = nativeRef.current;
            if (!element) return;
            Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set?.call(element, next.slice(7));
            element.dispatchEvent(new Event("change", { bubbles: true }));
          }}
        >
          <SelectTrigger
            ref={triggerRef}
            id={id}
            title={props.title}
            tabIndex={props.tabIndex}
            aria-label={props["aria-label"]}
            aria-labelledby={props["aria-labelledby"]}
            aria-describedby={props["aria-describedby"]}
            aria-invalid={props["aria-invalid"]}
            aria-required={props.required}
            className={cn(
              "w-auto max-w-full min-w-0 align-middle",
              className,
              "inline-flex flex-row flex-nowrap items-center justify-between",
            )}
            style={props.style}
          >
            <SelectValue>{current?.text ?? ""}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {options.map((option, index) => {
              const item = (
                <SelectItem key={option.value} value={encode(option.value)} disabled={option.disabled}>
                  {option.text}
                </SelectItem>
              );
              if (!option.group) return item;
              if (index > 0 && options[index - 1].group === option.group) return null;
              return (
                <SelectGroup key={`group:${index}`}>
                  <SelectPrimitive.Label className="text-muted-foreground px-3 py-2 text-xs">
                    {option.group}
                  </SelectPrimitive.Label>
                  {options
                    .slice(index)
                    .filter((entry) => entry.group === option.group)
                    .map((entry) => (
                      <SelectItem key={entry.value} value={encode(entry.value)} disabled={entry.disabled}>
                        {entry.text}
                      </SelectItem>
                    ))}
                </SelectGroup>
              );
            })}
          </SelectContent>
        </Select>
        <select
          {...props}
          ref={nativeRef}
          value={value}
          defaultValue={defaultValue}
          hidden
          data-native-select=""
          aria-hidden="true"
          aria-label={undefined}
          aria-labelledby={undefined}
          tabIndex={-1}
          onFocus={() => triggerRef.current?.focus()}
          onInvalid={(event) => {
            event.preventDefault();
            triggerRef.current?.focus();
            props.onInvalid?.(event);
          }}
          onChange={(event) => {
            setDraft(event.target.value);
            onChange?.(event);
          }}
        >
          {children}
        </select>
      </>
    );
  },
);
NativeSelect.displayName = "NativeSelect";
export { NativeSelect, NativeSelectOption };
