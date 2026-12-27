import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import LicensesSettings from "@/pages/settings/LicensesSettings";
import { getThirdPartyLicenses } from "@/lib/tauri-commands";
import type { ThirdPartyLicenses } from "@/lib/generated/specta-bindings";

vi.mock("@/lib/tauri-commands", () => ({
  getThirdPartyLicenses: vi.fn(),
}));

const manifest: ThirdPartyLicenses = {
  schemaVersion: 1,
  packages: [
    {
      name: "alpha",
      version: "1.0.0",
      license: "MIT",
      licenseIds: ["mit"],
      repository: null,
    },
    {
      name: "beta",
      version: "2.1.0",
      license: "Apache-2.0 OR MIT",
      licenseIds: ["apache", "mit"],
      repository: null,
    },
    {
      name: "gamma",
      version: "0.3.0",
      license: "BSD-3-Clause",
      licenseIds: [],
      repository: "https://example.com/gamma",
    },
  ],
  licenses: [
    { id: "mit", text: "MIT License\nPermission is hereby granted to use this software." },
    { id: "apache", text: "Apache License\nVersion 2.0, January 2004." },
  ],
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("loads the bundled manifest and shows a library with its complete license text in the page", async () => {
  vi.mocked(getThirdPartyLicenses).mockResolvedValueOnce(manifest);
  render(<LicensesSettings />);

  expect(screen.getByRole("status")).toHaveTextContent("正在读取许可证清单…");
  expect(await screen.findByRole("heading", { name: "alpha" })).toBeInTheDocument();
  expect(getThirdPartyLicenses).toHaveBeenCalledTimes(1);
  expect(screen.getByText(/按文本去重后/)).toHaveTextContent(
    "共 3 个库，按文本去重后 2 份全文；其中 1 个库的发布包未附许可证文件",
  );
  expect(screen.getByText("库清单")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "alpha 1.0.0" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByText(/Permission is hereby granted to use this software\./)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /打开许可证清单|打开文件/ })).not.toBeInTheDocument();
});

it("switches libraries, shows every referenced license, and filters by name, version or declared license", async () => {
  vi.mocked(getThirdPartyLicenses).mockResolvedValue(manifest);
  const user = userEvent.setup();
  render(<LicensesSettings />);

  const beta = await screen.findByRole("button", { name: "beta 2.1.0" });
  await user.click(beta);
  expect(beta).toHaveAttribute("aria-pressed", "true");
  const detail = screen.getByRole("region", { name: "beta" });
  expect(within(detail).getByRole("heading", { name: "beta" })).toBeInTheDocument();
  expect(within(detail).getByRole("heading", { name: "许可证全文 1 / 2" })).toBeInTheDocument();
  expect(within(detail).getByRole("heading", { name: "许可证全文 2 / 2" })).toBeInTheDocument();
  expect(within(detail).getByText(/Apache License\s+Version 2\.0/)).toBeInTheDocument();
  expect(within(detail).getByText(/MIT License\s+Permission is hereby granted/)).toBeInTheDocument();
  expect(within(detail).getByText("Apache-2.0 OR MIT")).toBeInTheDocument();

  const search = screen.getByRole("searchbox", { name: "搜索第三方库" });
  await user.type(search, "gamma");
  expect(screen.getByText("显示 1 / 3 个库")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "gamma 0.3.0" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("heading", { name: "gamma" })).toBeInTheDocument();
  expect(screen.getAllByText("发布包未附许可证文件").length).toBeGreaterThan(0);
  expect(screen.getByText("https://example.com/gamma")).toBeInTheDocument();
  expect(screen.queryByText(/Apache License/)).not.toBeInTheDocument();

  await user.clear(search);
  await user.type(search, "2.1.0 apache");
  expect(screen.getByText("显示 1 / 3 个库")).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "beta" })).toBeInTheDocument();

  await user.clear(search);
  await user.type(search, "0BSD");
  expect(screen.getByText("没有匹配的库")).toBeInTheDocument();
  expect(screen.getByText("显示 0 / 3 个库")).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "alpha" })).not.toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "清除关键词" }));
  expect(screen.getByText("共 3 个库")).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "beta" })).toBeInTheDocument();
});

it("clears the search with the clear button and restores the result count", async () => {
  vi.mocked(getThirdPartyLicenses).mockResolvedValue(manifest);
  const user = userEvent.setup();
  render(<LicensesSettings />);

  const search = await screen.findByRole("searchbox", { name: "搜索第三方库" });
  await user.type(search, "alpha");
  expect(screen.getByRole("button", { name: "alpha 1.0.0" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "beta 2.1.0" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "清除搜索" }));
  expect(search).toHaveValue("");
  expect(screen.getByText("共 3 个库")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "beta 2.1.0" })).toBeInTheDocument();
});

it("shows the backend error in place and recovers after retrying", async () => {
  vi.mocked(getThirdPartyLicenses)
    .mockRejectedValueOnce(new Error("许可证清单不存在，请先运行 npm run licenses:generate"))
    .mockResolvedValueOnce(manifest);
  const user = userEvent.setup();
  render(<LicensesSettings />);

  expect(await screen.findByText("读取许可证清单失败")).toBeInTheDocument();
  expect(screen.getByText("许可证清单不存在，请先运行 npm run licenses:generate")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "打开许可证清单" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "重试" }));
  expect(await screen.findByRole("heading", { name: "alpha" })).toBeInTheDocument();
  await waitFor(() => expect(getThirdPartyLicenses).toHaveBeenCalledTimes(2));
});
