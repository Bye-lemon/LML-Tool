interface TitleWithHintProps {
  title: string;
  hint: string;
}

export function TitleWithHint({ title, hint }: TitleWithHintProps) {
  return (
    <span>
      {title}
      {hint ? (
        <abbr className="hint-trigger" title={hint} aria-label="说明">
          ?
        </abbr>
      ) : null}
    </span>
  );
}
