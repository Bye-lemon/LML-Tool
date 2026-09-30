import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { McpTokenActions } from "@/pages/settings/McpSettings";

afterEach(cleanup);

describe("MCP token actions", () => {
  it("names and disables copy actions without a token and reports generation in progress", () => {
    const onCopy = vi.fn();
    const onGenerate = vi.fn();
    const { rerender } = render(
      <McpTokenActions token={null} generating={false} onCopy={onCopy} onGenerate={onGenerate} />,
    );

    expect(screen.getByRole("button", { name: "复制 MCP Token（遮罩显示）" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "复制 MCP Token" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "生成新 Token" }));
    expect(onGenerate).toHaveBeenCalledOnce();

    rerender(<McpTokenActions token="full-secret-value" generating onCopy={onCopy} onGenerate={onGenerate} />);
    expect(screen.getByRole("button", { name: "复制 MCP Token" })).toBeEnabled();
    expect(screen.getByRole("button", { name: /正在生成 Token/ })).toHaveAttribute("aria-busy", "true");
    expect(screen.getByText("••••••••alue")).toBeInTheDocument();
    expect(screen.queryByText("full-secret-value")).not.toBeInTheDocument();
  });
});
