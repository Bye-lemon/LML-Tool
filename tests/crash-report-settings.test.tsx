import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import CrashReportSettings from "@/pages/settings/CrashReportSettings";
import { getCrashReportDir, revealInExplorer } from "@/lib/tauri-commands";

vi.mock("@/lib/tauri-commands", () => ({
  getCrashReportDir: vi.fn(),
  revealInExplorer: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("shows the local crash directory and opens it without uploading", async () => {
  vi.mocked(getCrashReportDir).mockResolvedValueOnce("C:\\Users\\me\\.lml-tool\\crashes");
  render(<CrashReportSettings />);
  expect(await screen.findByText("C:\\Users\\me\\.lml-tool\\crashes")).toBeInTheDocument();
  expect(screen.getByText(/不会自动上传/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "打开崩溃目录" }));
  await waitFor(() => expect(revealInExplorer).toHaveBeenCalledWith("C:\\Users\\me\\.lml-tool\\crashes"));
});
