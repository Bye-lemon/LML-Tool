import { useState, type ComponentPropsWithoutRef } from "react";
import { Eye, EyeOff } from "@/components/ui/fluent-icons";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface SecretInputProps extends Omit<ComponentPropsWithoutRef<typeof Input>, "type" | "value" | "onChange"> {
  fieldLabel: string;
  value: string;
  placeholder?: string;
  onChange: (value: string) => void;
  autoComplete?: string;
}

export function SecretInput({
  fieldLabel,
  value,
  placeholder,
  onChange,
  className,
  autoComplete = "off",
  ...inputProps
}: SecretInputProps) {
  const [visible, setVisible] = useState(false);

  return (
    <div className="relative flex items-center gap-1">
      <Input
        {...inputProps}
        data-agent-secret
        aria-label={inputProps["aria-label"] ?? fieldLabel}
        type={visible ? "text" : "password"}
        value={value}
        placeholder={placeholder}
        autoComplete={autoComplete}
        className={cn("pr-10", className)}
        onChange={(e) => onChange(e.target.value)}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="absolute right-0 h-8 w-8 shrink-0"
        aria-label={`${visible ? "隐藏" : "显示"} ${fieldLabel}`}
        disabled={inputProps.disabled}
        onClick={() => setVisible((v) => !v)}
      >
        {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </Button>
    </div>
  );
}
