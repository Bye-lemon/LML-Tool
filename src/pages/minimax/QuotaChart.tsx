import { quotaCounts } from "@/lib/minimax";
import { useWindowsReducedMotion } from "@/hooks/useWindowsReducedMotion";
import { motion } from "motion/react";
import { DURATION, EASE } from "@/lib/motion-tokens";
import { HelpTooltip } from "@/components/ui/tooltip";

export function QuotaChart({
  label,
  raw,
  total,
  percent,
  reset,
  unavailable,
}: {
  label: string;
  raw: unknown;
  total: unknown;
  percent: unknown;
  reset: string;
  unavailable: boolean;
}) {
  const reduced = useWindowsReducedMotion();
  const valid = typeof percent === "number" && Number.isFinite(percent) && percent >= 0 && percent <= 100;
  const remaining = valid ? percent : null;
  const counts = quotaCounts(raw, total, percent);
  const circumference = 2 * Math.PI * 42;
  return (
    <div className="flex min-w-0 items-center gap-5 py-4">
      <div className="relative size-28 shrink-0">
        <svg
          viewBox="0 0 100 100"
          className="size-full -rotate-90"
          role="img"
          aria-label={`${label}：${unavailable ? "套餐不包含" : remaining === null ? "剩余比例未提供" : `剩余比例：${remaining}%`}`}
        >
          <circle cx="50" cy="50" r="42" fill="none" className="stroke-border" strokeWidth="7" />
          {!unavailable && remaining !== null && (
            <motion.circle
              cx="50"
              cy="50"
              r="42"
              fill="none"
              className="stroke-primary"
              strokeWidth="7"
              strokeLinecap="round"
              strokeDasharray={circumference}
              initial={reduced ? false : { strokeDashoffset: circumference }}
              animate={{ strokeDashoffset: circumference * (1 - remaining / 100) }}
              transition={{ duration: reduced ? 0 : DURATION.ui, ease: EASE.expoOut }}
            />
          )}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-2xl font-semibold tabular-nums">
            {unavailable || remaining === null ? "—" : `${Number(remaining.toFixed(1))}%`}
          </span>
          <span className="text-muted-foreground text-sm">{unavailable ? "未包含" : "剩余"}</span>
        </div>
      </div>
      <div className="min-w-0 space-y-1 text-sm">
        <div className="flex items-center gap-1.5">
          <h4 className="font-medium">{label}</h4>
          <HelpTooltip label={`${label}额度口径`}>
            额度按账户接口的统计周期返回；重置时间表示配额重新计算，不代表订阅到期。接口未提供单位时，不能将额度换算为可生成的时长或字符数。
          </HelpTooltip>
        </div>
        {typeof total === "number" && Number.isFinite(total) && total > 0 ? (
          <p>
            总额度：
            <span className="tabular-nums">
              {typeof total === "number" && Number.isFinite(total) ? total.toLocaleString() : "未提供"}
            </span>
          </p>
        ) : (
          <p className="text-muted-foreground">接口未提供总额度</p>
        )}
        <p className="text-muted-foreground">
          {counts ? (
            <>
              已用：{counts?.used.toLocaleString() ?? "未提供"} · 剩余：{counts?.remaining.toLocaleString() ?? "未提供"}
            </>
          ) : remaining !== null && !unavailable ? (
            <>
              已用：{Number((100 - remaining).toFixed(1))}% · 剩余：{Number(remaining.toFixed(1))}%
            </>
          ) : (
            <>已用：未提供 · 剩余：未提供</>
          )}
        </p>
        <p className="text-muted-foreground">{unavailable ? "当前套餐不包含此能力。" : `重置：${reset}`}</p>
      </div>
    </div>
  );
}
