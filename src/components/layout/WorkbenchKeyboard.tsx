import { useAppShortcut } from "@/hooks/useAppShortcut";
import { handleWorkbenchKey } from "@/lib/workbench-keyboard";

export function WorkbenchKeyboard() {
  useAppShortcut("region-next", handleWorkbenchKey, { allowInputs: true });
  useAppShortcut("region-previous", handleWorkbenchKey, { allowInputs: true });
  useAppShortcut("open-file", handleWorkbenchKey, { allowInputs: true });
  useAppShortcut("save-result", handleWorkbenchKey, { allowInputs: true });
  return null;
}
