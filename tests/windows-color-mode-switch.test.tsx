import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WindowsColorModeSwitch } from "@/components/home/WindowsColorModeSwitch";

const mocks = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
const notifications = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@/lib/windows-native", () => ({
  getWindowsColorMode: mocks.get,
  setWindowsColorMode: mocks.set,
}));
vi.mock("@/lib/toast", () => ({ toast: notifications }));

function renderSwitch() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <WindowsColorModeSwitch />
    </QueryClientProvider>,
  );
}

describe("WindowsColorModeSwitch", () => {
  beforeEach(() => vi.resetAllMocks());
  afterEach(cleanup);

  it("writes the chosen Windows color mode and reflects the result", async () => {
    mocks.get.mockResolvedValue({ appsDark: false, systemDark: false });
    mocks.set.mockResolvedValue({ appsDark: true, systemDark: true });
    renderSwitch();
    const dark = await screen.findByRole("radio", { name: "Windows 暗色" });
    await waitFor(() => expect(dark).toBeEnabled());
    await userEvent.click(dark);
    await waitFor(() => expect(mocks.set).toHaveBeenCalledWith(true, expect.anything()));
    await waitFor(() => expect(screen.getByRole("radio", { name: "Windows 暗色" })).toBeChecked());
  });

  it("reports a failed write", async () => {
    mocks.get.mockResolvedValue({ appsDark: true, systemDark: true });
    mocks.set.mockRejectedValue(new Error("denied"));
    renderSwitch();
    const light = await screen.findByRole("radio", { name: "Windows 亮色" });
    await waitFor(() => expect(light).toBeEnabled());
    await userEvent.click(light);
    await waitFor(() => expect(notifications.error).toHaveBeenCalled());
  });
});
