import type { WifiSsidOperator, WifiTrigger, WifiTriggerAttempt } from "./environment-scenes";

export const WIFI_OPERATOR_LABELS: Record<WifiSsidOperator, string> = {
  equals: "等于",
  not_equals: "不等于",
  in: "属于",
  not_in: "不属于",
};

export const WIFI_OPERATOR_OPTIONS: { value: WifiSsidOperator; label: string }[] = (
  Object.keys(WIFI_OPERATOR_LABELS) as WifiSsidOperator[]
).map((value) => ({ value, label: WIFI_OPERATOR_LABELS[value] }));

export function isSingleSsidOperator(operator: WifiSsidOperator) {
  return operator === "equals" || operator === "not_equals";
}

export function newWifiTrigger(): WifiTrigger {
  return { enabled: true, operator: "in", ssids: [""] };
}

function hasControlCharacter(value: string) {
  return Array.from(value).some((character) => {
    const code = character.codePointAt(0) ?? 0;
    return code <= 0x1f || (code >= 0x7f && code <= 0x9f);
  });
}

/** 与后端 validate_wifi_triggers 保持同一组约束，让编辑时就能看到原因。 */
export function wifiTriggerError(triggers: WifiTrigger[]): string | null {
  if (triggers.length > 16) return "一个情景最多包含 16 个 WiFi 触发器";
  for (let index = 0; index < triggers.length; index += 1) {
    const trigger = triggers[index];
    const position = index + 1;
    if (trigger.ssids.length === 0) return `第 ${position} 个 WiFi 触发器还没有填写 SSID`;
    if (isSingleSsidOperator(trigger.operator) && trigger.ssids.length !== 1) {
      return `第 ${position} 个 WiFi 触发器的「等于/不等于」只能填写一个 SSID`;
    }
    if (trigger.ssids.length > 32) return `第 ${position} 个 WiFi 触发器最多填写 32 个 SSID`;
    const seen = new Set<string>();
    for (const ssid of trigger.ssids) {
      const bytes = new TextEncoder().encode(ssid).length;
      if (bytes === 0 || bytes > 32) return `第 ${position} 个 WiFi 触发器的 SSID 须为 1–32 字节`;
      if (ssid.trim() !== ssid || hasControlCharacter(ssid)) {
        return `第 ${position} 个 WiFi 触发器的 SSID 不能包含控制字符或首尾空白`;
      }
      if (seen.has(ssid)) return `第 ${position} 个 WiFi 触发器的 SSID 重复：${ssid}`;
      seen.add(ssid);
    }
  }
  return null;
}

export function formatWifiTrigger(trigger: WifiTrigger) {
  const names = trigger.ssids.filter(Boolean).join("、") || "未填写 SSID";
  return `${trigger.enabled ? "" : "已停用 · "}连接 WiFi · SSID ${WIFI_OPERATOR_LABELS[trigger.operator]} ${names}`;
}

export function wifiTriggerSummary(triggers: WifiTrigger[] | undefined) {
  const total = triggers?.length ?? 0;
  if (total === 0) return "未设置";
  const enabled = triggers?.filter((trigger) => trigger.enabled).length ?? 0;
  return `${enabled} 条启用 / 共 ${total} 条`;
}

export function wifiTriggerOutcomeLabel(outcome: WifiTriggerAttempt["outcome"]) {
  switch (outcome) {
    case "applied":
      return "已自动切换";
    case "warning":
      return "已切换，有告警";
    case "failed":
      return "切换失败";
    case "needs_confirmation":
      return "未授权，未切换";
    case "conflict":
      return "多个情景同时命中";
    case "skipped":
      return "已跳过";
  }
}

export function wifiTriggerAttemptTitle(attempt: WifiTriggerAttempt) {
  return `连接 WiFi · ${attempt.ssid || "未知 SSID"}`;
}
