export const EC2_TRACKING_TIMEOUT = 120_000;
export type Ec2Operation = {
  tenantId: string;
  instanceId: string;
  target: "running" | "stopped";
  startedAt: number;
  phase: "waiting" | "complete" | "timeout";
};
let operations: Ec2Operation[] = [];
const subscribers = new Set<() => void>();
function publish(next: Ec2Operation[]) {
  operations = next;
  subscribers.forEach((notify) => notify());
}
export const ec2Tracking = {
  subscribe(notify: () => void) {
    subscribers.add(notify);
    return () => {
      subscribers.delete(notify);
    };
  },
  snapshot: () => operations,
};
export function trackEc2Operation(
  tenantId: string,
  instanceId: string,
  target: Ec2Operation["target"],
  now = Date.now(),
) {
  publish([
    ...operations.filter((op) => op.tenantId !== tenantId || op.instanceId !== instanceId).slice(-49),
    { tenantId, instanceId, target, startedAt: now, phase: "waiting" },
  ]);
}
export function updateEc2Tracking(
  tenantId: string,
  rows: { id: string; state: string }[],
  now = Date.now(),
  requestStartedAt = now,
) {
  let changed = false;
  const next = operations.map((op) => {
    if (op.tenantId !== tenantId || op.phase === "complete") return op;
    // A canceled native request can still settle. Only a read begun after
    // acceptance can confirm that operation, even when the old data looks final.
    const phase =
      requestStartedAt > op.startedAt && rows.some((row) => row.id === op.instanceId && row.state === op.target)
        ? "complete"
        : now - op.startedAt >= EC2_TRACKING_TIMEOUT
          ? "timeout"
          : op.phase;
    if (phase === op.phase) return op;
    changed = true;
    return { ...op, phase } as Ec2Operation;
  });
  if (changed) publish(next);
}
export function ec2RefetchInterval(tenantId: string, now = Date.now()): number | false {
  return operations.some(
    (op) => op.tenantId === tenantId && op.phase === "waiting" && now - op.startedAt < EC2_TRACKING_TIMEOUT,
  )
    ? 3000
    : false;
}
export function clearEc2Tracking() {
  publish([]);
}
