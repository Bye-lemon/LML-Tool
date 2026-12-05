import { FileText } from "@/components/ui/fluent-icons";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogBody,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

export function RawOutputDialog({
  title,
  output,
  label = "原始输出",
}: {
  title: string;
  output: string;
  label?: string;
}) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="text-muted-foreground h-8 shrink-0 gap-1 px-2 text-xs"
          aria-label={`查看${title}`}
        >
          <FileText className="h-3.5 w-3.5" />
          {label}
        </Button>
      </DialogTrigger>
      <DialogContent size="wide">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="sr-only">只读输出</DialogDescription>
        </DialogHeader>
        <DialogBody
          role="region"
          aria-label={`${title}正文`}
          tabIndex={output ? 0 : undefined}
          className="focus-windows"
        >
          <pre className="bg-muted/30 rounded-md p-3 font-mono text-xs break-all whitespace-pre-wrap">
            {output || "管理器未返回内容。"}
          </pre>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
