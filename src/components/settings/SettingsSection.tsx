import type { ReactNode } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { TitleWithHint } from "@/pages/settings/TitleWithHint";

interface SettingsSectionProps {
  id?: string;
  title: string;
  hint?: string;
  note?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}

export function SettingsSection({ id, title, hint, note, footer, children }: SettingsSectionProps) {
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base font-semibold" id={id}>
          <TitleWithHint title={title} hint={hint ?? ""} />
        </CardTitle>
        {note ? <CardDescription className="text-sm">{note}</CardDescription> : null}
      </CardHeader>
      <CardContent className="space-y-4">{children}</CardContent>
      {footer ? (
        <div className="text-muted-foreground border-t px-6 py-3.5 text-xs leading-relaxed">{footer}</div>
      ) : null}
    </Card>
  );
}
