import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  skillQuery: vi.fn(),
  mcpQuery: vi.fn(),
  skillMutate: vi.fn(),
  mcpMutate: vi.fn(),
}));

vi.mock("@/hooks/useQueries", () => ({
  useSkillIntegrationTargetsQuery: mocks.skillQuery,
  useMcpIntegrationTargetsQuery: mocks.mcpQuery,
}));

vi.mock("@/hooks/useMutations", () => ({
  useSkillIntegrationMutation: () => ({ mutateAsync: mocks.skillMutate }),
  useMcpIntegrationMutation: () => ({ mutateAsync: mocks.mcpMutate }),
}));

vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import AgentIntegrationSettings from "@/pages/settings/AgentIntegrationSettings";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("external client integration settings", () => {
  it("prevents a second row action while another integration write is pending", async () => {
    mocks.skillQuery.mockReturnValue({
      data: [
        { id: "codex", name: "Codex", skill_path: "C:/codex/skills", integrated: false },
        { id: "claude", name: "Claude Code", skill_path: "C:/claude/skills", integrated: false },
      ],
      isLoading: false,
      error: null,
    });
    mocks.mcpQuery.mockReturnValue({
      data: [{ id: "cursor-mcp", name: "Cursor", config_path: "C:/cursor/mcp.json", integrated: false }],
      isLoading: false,
      error: null,
    });

    let resolveMutation!: () => void;
    mocks.skillMutate.mockReturnValue(new Promise<void>((resolve) => (resolveMutation = resolve)));
    render(<AgentIntegrationSettings />);

    fireEvent.click(screen.getAllByRole("button", { name: "集成 Skill" })[0]!);
    const skillActions = screen.getAllByRole("button", { name: /集成 Skill/ });
    expect(skillActions).toHaveLength(2);
    expect(skillActions[0]).toBeDisabled();
    expect(skillActions[1]).toBeDisabled();

    await userEvent.click(screen.getByRole("tab", { name: "MCP 一键集成" }));
    expect(screen.getByRole("button", { name: "集成" })).toBeDisabled();

    resolveMutation();
    await waitFor(() => expect(screen.getByRole("button", { name: "集成" })).not.toBeDisabled());
  });
});
