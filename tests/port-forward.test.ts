import { describe, expect, it } from "vitest";
import {
  buildCommand,
  draftFromTunnel,
  emptyDraft,
  filterByTab,
  formatDuration,
  nextFreePort,
  runningCount,
  sameDraft,
  validateDraft,
} from "@/lib/port-forward";
import type { PortForwardDraft, PortForwardTunnel } from "@/types/port-forward";

function tunnel(overrides: Partial<PortForwardTunnel> = {}): PortForwardTunnel {
  return {
    id: "pf-1",
    name: "Jupyter",
    direction: "L",
    hostAlias: "prod-web",
    listenAddress: "127.0.0.1",
    listenPort: 8080,
    targetHost: "localhost",
    targetPort: 8888,
    ephemeral: false,
    autoReconnect: true,
    autoStart: false,
    status: "stopped",
    message: null,
    pid: null,
    startedAt: null,
    command: "ssh -N -L 127.0.0.1:8080:localhost:8888 prod-web",
    log: [],
    ...overrides,
  };
}

function draft(overrides: Partial<PortForwardDraft> = {}): PortForwardDraft {
  return {
    name: "Jupyter",
    direction: "L",
    hostAlias: "prod-web",
    listenAddress: "127.0.0.1",
    listenPort: 8080,
    targetHost: "localhost",
    targetPort: 8888,
    autoReconnect: true,
    autoStart: false,
    ephemeral: false,
    ...overrides,
  };
}

describe("validateDraft", () => {
  it("accepts a normal tunnel", () => {
    expect(validateDraft(draft(), [])).toEqual({});
  });

  it("rejects empty name and bad ports", () => {
    expect(validateDraft(draft({ name: "  " }), []).name).toBe("名称不能为空");
    expect(validateDraft(draft({ listenPort: 0 }), []).listenPort).toContain("1–65535");
    expect(validateDraft(draft({ targetPort: 70000 }), []).targetPort).toContain("1–65535");
  });

  it("rejects hosts with spaces and aliases with shell characters", () => {
    expect(validateDraft(draft({ targetHost: "local host" }), []).targetHost).toContain("空格");
    expect(validateDraft(draft({ hostAlias: "prod;rm" }), []).hostAlias).toBeTruthy();
  });

  it("reports a running clash differently for -L and -R", () => {
    const running = tunnel({ status: "running" });
    expect(validateDraft(draft({ id: "pf-2", listenPort: 8080 }), [running]).listenPort).toContain("本机");

    const remote = tunnel({ id: "pf-3", direction: "R", status: "running", listenPort: 9000 });
    expect(
      validateDraft(draft({ id: "pf-4", direction: "R", listenPort: 9000, hostAlias: "prod-web" }), [remote])
        .listenPort,
    ).toContain("prod-web");
  });

  it("ignores its own tunnel when editing", () => {
    const running = tunnel({ status: "running" });
    expect(validateDraft(draft({ id: "pf-1" }), [running])).toEqual({});
  });
});

describe("buildCommand", () => {
  it("keeps the executed arguments in the shown command", () => {
    const command = buildCommand(draft());
    expect(command).toContain("-L 127.0.0.1:8080:localhost:8888");
    expect(command).toContain("ExitOnForwardFailure=yes");
    expect(command).toContain("BatchMode=yes");
    expect(command.endsWith("prod-web")).toBe(true);
  });

  it("switches the flag for reverse tunnels", () => {
    const command = buildCommand(draft({ direction: "R", listenPort: 9000, targetPort: 5173 }));
    expect(command).toContain("-R 127.0.0.1:9000:localhost:5173");
  });
});

describe("tab filtering", () => {
  const tunnels = [
    tunnel({ id: "a", direction: "L" }),
    tunnel({ id: "b", direction: "R" }),
    tunnel({ id: "c", direction: "L", ephemeral: true }),
  ];

  it("splits saved tunnels from temporary ones", () => {
    expect(filterByTab(tunnels, "L").map((entry) => entry.id)).toEqual(["a"]);
    expect(filterByTab(tunnels, "R").map((entry) => entry.id)).toEqual(["b"]);
    expect(filterByTab(tunnels, "T").map((entry) => entry.id)).toEqual(["c"]);
  });

  it("counts running tunnels across directions", () => {
    expect(runningCount([...tunnels, tunnel({ id: "d", status: "running" })])).toBe(1);
  });
});

describe("nextFreePort", () => {
  it("skips ports already used in the same direction", () => {
    expect(nextFreePort([tunnel({ listenPort: 8080 })], "L")).toBe(8081);
    expect(nextFreePort([tunnel({ listenPort: 8080, direction: "R" })], "L")).toBe(8080);
  });
});

describe("drafts", () => {
  it("round-trips a tunnel into a draft", () => {
    const source = tunnel();
    expect(sameDraft(draftFromTunnel(source), draft({ id: "pf-1" }))).toBe(true);
    expect(sameDraft(draftFromTunnel(source), draft({ id: "pf-1", listenPort: 8081 }))).toBe(false);
  });

  it("marks a new draft dirty by having no id", () => {
    const created = emptyDraft("R", true, 8080);
    expect(created.id).toBeUndefined();
    expect(created.ephemeral).toBe(true);
    expect(created.direction).toBe("R");
    expect(created.targetPort).toBe(5173);
  });

  it("formats a running duration", () => {
    expect(formatDuration(Date.now() - 37 * 60000)).toBe("已运行 37 分钟");
    expect(formatDuration(Date.now() - 2 * 3600_000)).toContain("2 小时");
    expect(formatDuration(null)).toBe("");
  });
});
