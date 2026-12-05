import { Button } from "@/components/ui/button";
import { FileCode } from "@/components/ui/fluent-icons";
import { VisualJsonImport } from "./VisualJsonImport";

type Action = () => void | Promise<void>;

export function VisualRecipeActions({
  onImport,
  onExportJson,
  onExportScript,
}: {
  onImport: (text: string) => void | Promise<void>;
  onExportJson: Action;
  onExportScript: Action;
}) {
  return (
    <>
      <VisualJsonImport onImport={onImport} />
      <Button type="button" variant="outline" size="sm" onClick={onExportJson}>
        导出 JSON
      </Button>
      <Button type="button" variant="outline" size="sm" onClick={onExportScript}>
        <FileCode className="mr-1.5 h-3.5 w-3.5" />
        导出 OpenCV 脚本
      </Button>
    </>
  );
}
