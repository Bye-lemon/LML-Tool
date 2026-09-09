import { useEffect, useSyncExternalStore } from "react";
import { ec2Tracking, updateEc2Tracking } from "@/lib/ec2-tracking";
export function useEc2Tracking(tenantId: string) {
  const operations = useSyncExternalStore(ec2Tracking.subscribe, ec2Tracking.snapshot);
  const waiting = operations.some((op) => op.tenantId === tenantId && op.phase === "waiting");
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => updateEc2Tracking(tenantId, []), 1000);
    return () => window.clearInterval(timer);
  }, [tenantId, waiting]);
  return operations.filter((op) => op.tenantId === tenantId);
}
