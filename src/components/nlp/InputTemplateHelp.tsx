import { CircleHelp } from "@/components/ui/fluent-icons";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { inputTemplateHelp, inputTemplates, type InputTemplateKind } from "@/lib/nlp-input-templates";

export function InputTemplateHelp({ kind, label }: { kind: InputTemplateKind; label: string }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="text-muted-foreground size-7 shrink-0"
          aria-label={`${label}模板与格式说明`}
        >
          <CircleHelp className="size-4" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-80 max-w-[calc(100vw-2rem)] space-y-3 text-xs"
        aria-label={`${label}输入模板`}
      >
        <p className="text-sm font-medium">下载输入模板</p>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {inputTemplates[kind].map((template) => (
            <a
              key={template.filename}
              download={template.filename}
              href={`data:${template.mime},${encodeURIComponent(template.content)}`}
              className="text-primary rounded underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2"
            >
              {template.label}
            </a>
          ))}
        </div>
        <p className="text-muted-foreground leading-relaxed">
          模板中的占位文本需替换后再实验。文件使用 UTF-8；JSONL 为每行一个 JSON 对象，不使用 JSON 数组。
        </p>
        <p className="text-muted-foreground leading-relaxed">{inputTemplateHelp[kind]}</p>
      </PopoverContent>
    </Popover>
  );
}
