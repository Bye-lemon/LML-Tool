import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import type { WifiTriggerStatus } from "@/lib/environment-scenes";
import { wifiTriggerAttemptTitle, wifiTriggerOutcomeLabel } from "@/lib/wifi-trigger";
import { formatScenarioTime } from "@/components/scenarios/scenario-format";

export default function WifiTriggerStatusCard({
  status,
  enabledCount,
}: {
  status: WifiTriggerStatus;
  enabledCount: number;
}) {
  return (
    <Card as="section" aria-labelledby="wifi-trigger-status-heading" className="p-3.5">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="wifi-trigger-status-heading" className="text-sm font-semibold">
          WiFi 触发器
        </h2>
        <Badge variant={status.available ? "success" : "secondary"}>{status.available ? "监听中" : "不可用"}</Badge>
        <span className="text-muted-foreground text-xs tabular-nums">{enabledCount} 条已启用</span>
        <span className="text-muted-foreground ml-auto text-xs">
          {status.connected ? `当前：已连接 ${status.ssid ?? "WiFi"}` : "当前：未连接 WiFi"}
        </span>
      </div>
      {status.message && <p className="text-warning mt-2 text-xs">{status.message}</p>}
      {status.last ? (
        <p className="mt-2 text-xs break-words">
          <span className="text-muted-foreground">最近触发 {formatScenarioTime(status.last.at_ms)}：</span>
          {wifiTriggerAttemptTitle(status.last)} →{" "}
          <span className="font-medium">{wifiTriggerOutcomeLabel(status.last.outcome)}</span>
          {"；"}
          {status.last.message}
        </p>
      ) : (
        <p className="text-muted-foreground mt-2 text-xs">
          尚未触发过。应用在托盘运行时会监听 WiFi；自动切换只执行已授权且预检通过的情景。
        </p>
      )}
    </Card>
  );
}
