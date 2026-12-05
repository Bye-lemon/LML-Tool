import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { uiAgent } from "@/agent";
import { SecretInput } from "@/pages/settings/config-forms/SecretInput";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("snapshots and writes a component after a person confirms", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  render(<Input aria-label="项目名称" defaultValue="Apollo" />);

  const found = uiAgent.snapshot().find((component) => component.label === "项目名称");
  expect(found?.value).toBe("Apollo");

  const result = await uiAgent.act({
    steps: [{ ref: "项目名称", action: "setValue", args: ["Atlas"] }],
  });

  expect(result.ok).toBe(true);
  expect(confirm).toHaveBeenCalledOnce();
  expect(screen.getByRole("textbox", { name: "项目名称" })).toHaveValue("Atlas");
});

it("refuses a press without data-agent-confirm", async () => {
  render(<Button>删除</Button>);
  const result = await uiAgent.act({ steps: [{ ref: "删除", action: "press" }] });
  expect(result.ok).toBe(false);
  expect(result.error?.message).toContain("refused");
});

it("redacts secret input values in the snapshot", () => {
  render(<SecretInput fieldLabel="API Key" value="sk-secret" onChange={() => {}} />);
  const found = uiAgent.snapshot().find((component) => component.label === "API Key");
  expect(found?.value).toBe("[redacted]");
});
