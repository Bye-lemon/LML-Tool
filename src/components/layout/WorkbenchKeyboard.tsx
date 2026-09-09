import { useEffect } from "react";
import { handleWorkbenchKey } from "@/lib/workbench-keyboard";

export function WorkbenchKeyboard() {
  useEffect(() => {
    document.addEventListener("keydown", handleWorkbenchKey);
    return () => document.removeEventListener("keydown", handleWorkbenchKey);
  }, []);
  return null;
}
