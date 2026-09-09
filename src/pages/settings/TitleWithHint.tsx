import { HelpTooltip } from "@/components/ui/tooltip";

interface TitleWithHintProps {
  title: string;
  hint: string;
}

export function TitleWithHint({ title, hint }: TitleWithHintProps) {
  return (
    <span className="inline-flex items-center gap-1.5">
      {title}
      {hint ? <HelpTooltip label={`${title}说明`}>{hint}</HelpTooltip> : null}
    </span>
  );
}
