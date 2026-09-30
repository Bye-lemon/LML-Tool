import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

interface SecretInputProps {
  id?: string;
  fieldLabel: string;
  value: string;
  placeholder?: string;
  onChange: (value: string) => void;
  autoComplete?: string;
}

export function SecretInput({ id, fieldLabel, value, placeholder, onChange, autoComplete = "off" }: SecretInputProps) {
  const [visible, setVisible] = useState(false);

  return (
    <div className="relative flex items-center gap-1">
      <Input
        id={id}
        type={visible ? "text" : "password"}
        value={value}
        placeholder={placeholder}
        autoComplete={autoComplete}
        className="pr-10"
        onChange={(e) => onChange(e.target.value)}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="absolute right-0 h-8 w-8 shrink-0"
        aria-label={`${visible ? "隐藏" : "显示"} ${fieldLabel}`}
        onClick={() => setVisible((v) => !v)}
      >
        {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </Button>
    </div>
  );
}
