import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import NetworkProxySettings from "@/pages/settings/NetworkProxySettings";
const mocks = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
vi.mock("@/lib/tauri-commands", () => ({ getNetworkProxy: mocks.get, setNetworkProxy: mocks.set }));
vi.mock("@/lib/tools-constants", () => ({ isTauriRuntime: () => true }));
beforeEach(() => {
  vi.clearAllMocks();
  mocks.get.mockResolvedValue({ mode: "system", address: "" });
  mocks.set.mockResolvedValue(undefined);
});
afterEach(cleanup);
it("loads settings and saves the selected proxy mode and address", async () => {
  render(<NetworkProxySettings />);
  await waitFor(() => expect(screen.getByRole("button", { name: "保存代理设置" })).toBeEnabled());
  fireEvent.click(screen.getByRole("radio", { name: /使用指定代理/ }));
  fireEvent.change(screen.getByLabelText("代理地址"), { target: { value: "socks5h://127.0.0.1:1080" } });
  fireEvent.click(screen.getByRole("button", { name: "保存代理设置" }));
  await screen.findByText(/代理设置已保存/);
  expect(mocks.set).toHaveBeenCalledWith({ mode: "custom", address: "socks5h://127.0.0.1:1080" });
  fireEvent.click(screen.getByRole("radio", { name: /不使用代理/ }));
  expect(screen.queryByText(/代理设置已保存/)).not.toBeInTheDocument();
});
it("shows a retry after the initial read fails and restores the controls when it succeeds", async () => {
  mocks.get.mockRejectedValueOnce(new Error("配置读取失败")).mockResolvedValueOnce({
    mode: "custom",
    address: "socks5h://127.0.0.1:1080",
  });
  render(<NetworkProxySettings />);
  await screen.findByText("配置读取失败");
  expect(screen.getByText("读取代理设置失败")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "保存代理设置" })).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "重试" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "保存代理设置" })).toBeEnabled());
  expect(screen.getByLabelText("代理地址")).toHaveValue("socks5h://127.0.0.1:1080");
  expect(mocks.get).toHaveBeenCalledTimes(2);
});

it("shows a loading state instead of empty proxy fields before the read settles", async () => {
  let resolve!: (value: { mode: "system"; address: string }) => void;
  mocks.get.mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  render(<NetworkProxySettings />);
  expect(screen.getByRole("status")).toHaveTextContent("正在读取代理设置…");
  expect(screen.queryByRole("radio", { name: /使用系统代理/ })).not.toBeInTheDocument();

  resolve({ mode: "system", address: "" });
  await waitFor(() => expect(screen.getByRole("button", { name: "保存代理设置" })).toBeEnabled());
});

it("uses arrow keys to select a connection mode and Ctrl+Arrow to move focus only", async () => {
  const user = userEvent.setup();
  render(<NetworkProxySettings />);
  await waitFor(() => expect(screen.getByRole("button", { name: "保存代理设置" })).toBeEnabled());

  const system = screen.getByRole("radio", { name: /使用系统代理/ });
  const custom = screen.getByRole("radio", { name: /使用指定代理/ });
  const direct = screen.getByRole("radio", { name: /不使用代理/ });
  system.focus();
  await user.keyboard("{ArrowDown}");
  expect(custom).toHaveFocus();
  expect(custom).toHaveAttribute("aria-checked", "true");

  await user.keyboard("{ArrowDown}");
  expect(direct).toHaveFocus();
  expect(direct).toHaveAttribute("aria-checked", "true");

  await user.keyboard("{Control>}{ArrowUp}{/Control}");
  expect(custom).toHaveFocus();
  expect(direct).toHaveAttribute("aria-checked", "true");
  expect(screen.getByRole("button", { name: "保存代理设置" })).toBeEnabled();
});
