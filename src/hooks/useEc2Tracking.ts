import { useEffect } from "react";
import { useEc2Operations, updateEc2Tracking } from "@/lib/ec2-tracking";
export function useEc2Tracking(tenantId: string) {
  const operations = useEc2Operations();
  const waiting = operations.some((op) => op.tenantId === tenantId && op.phase === "waiting");
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => updateEc2Tracking(tenantId, []), 1000);
    return () => window.clearInterval(timer);
  }, [tenantId, waiting]);
  return operations.filter((op) => op.tenantId === tenantId);
}
