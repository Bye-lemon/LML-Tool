import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Moon, Sun } from "@/components/ui/fluent-icons";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { getWindowsColorMode, setWindowsColorMode, type WindowsColorMode } from "@/lib/windows-native";
import { formatError } from "@/lib/feedback";
import { toast } from "@/lib/toast";

const QUERY_KEY = ["workbench-home", "windows-color-mode"];

/** 一键切换 Windows 全局（应用 + 系统）亮色/暗色。 */
export function WindowsColorModeSwitch() {
  const client = useQueryClient();
  const mode = useQuery({ queryKey: QUERY_KEY, queryFn: getWindowsColorMode, staleTime: 30_000, retry: false });
  const change = useMutation({
    mutationFn: setWindowsColorMode,
    onSuccess: (next: WindowsColorMode) => client.setQueryData(QUERY_KEY, next),
    onError: (error) => toast.error("切换 Windows 亮暗色失败", formatError(error)),
  });
  // 应用与系统开关被分别设置时以「应用」为准展示。
  const value = mode.data ? (mode.data.appsDark ? "dark" : "light") : "";
  return (
    <ToggleGroup
      type="single"
      size="sm"
      value={value}
      aria-label="Windows 亮色/暗色"
      disabled={!mode.data || change.isPending}
      onValueChange={(next) => {
        if (!next || next === value) return;
        change.mutate(next === "dark");
      }}
    >
      <ToggleGroupItem value="light" aria-label="Windows 亮色">
        <Sun className="h-4 w-4" />
        亮色
      </ToggleGroupItem>
      <ToggleGroupItem value="dark" aria-label="Windows 暗色">
        <Moon className="h-4 w-4" />
        暗色
      </ToggleGroupItem>
    </ToggleGroup>
  );
}
