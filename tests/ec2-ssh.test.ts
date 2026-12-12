import { describe, expect, it } from "vitest";
import { bindingBadge, bindingState, summarizeSync } from "@/lib/ec2-ssh";
import type { Ec2SshBinding, Ec2SshSyncResult } from "@/types/ec2-ssh";

const binding: Ec2SshBinding = {
  tenantId: "prod",
  machineKey: "web",
  instanceId: "i-1",
  sshHost: "prod-web",
  source: "public",
  autoSync: true,
  lastIp: "1.1.1.1",
  lastSyncedAt: 1,
};

describe("bindingState", () => {
  it("distinguishes unbound, synced, pending and stopped", () => {
    expect(bindingState(undefined, { state: "running", ip: "1.1.1.1" }, null)).toBe("unbound");
    expect(bindingState(binding, { state: "running", ip: "1.1.1.1" }, "1.1.1.1")).toBe("synced");
    expect(bindingState(binding, { state: "running", ip: "2.2.2.2" }, "1.1.1.1")).toBe("pending");
    expect(bindingState(binding, { state: "stopped", ip: "" }, "1.1.1.1")).toBe("stopped");
    expect(bindingState(binding, { state: "running", ip: "2.2.2.2" }, null)).toBe("missing");
  });

  it("maps states to badges", () => {
    expect(bindingBadge("pending").label).toBe("待同步");
    expect(bindingBadge("missing").variant).toBe("destructive");
  });
});

describe("summarizeSync", () => {
  it("counts successes and failures", () => {
    const results: Ec2SshSyncResult[] = [
      {
        sshHost: "a",
        ok: true,
        ip: "1.1.1.1",
        message: "已同步",
        oldIp: null,
        knownHostsStale: false,
        knownHostsHashed: false,
      },
      {
        sshHost: "b",
        ok: false,
        ip: "",
        message: "失败",
        oldIp: null,
        knownHostsStale: false,
        knownHostsHashed: false,
      },
    ];
    expect(summarizeSync(results)).toBe("同步 1 条，1 条失败");
    expect(summarizeSync([results[0]])).toBe("已同步 1 条");
  });
});
