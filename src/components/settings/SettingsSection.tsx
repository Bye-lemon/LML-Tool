import type { ReactNode } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { StaggerList } from "@/components/layout/motion";
import { TitleWithHint } from "./TitleWithHint";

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
        {note ? <CardDescription className="text-xs">{note}</CardDescription> : null}
      </CardHeader>
      <CardContent>
        <StaggerList className="space-y-4">{children}</StaggerList>
      </CardContent>
      {footer ? (
        <div className="text-muted-foreground bg-muted/30 border-t px-4 py-3 text-xs leading-relaxed">{footer}</div>
      ) : null}
    </Card>
  );
}
