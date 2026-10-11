import { expect, it, vi } from "vitest";
import { storeQuery } from "@/lib/store-apps";
import { invokeCommand } from "@/lib/command-error";

vi.mock("@/lib/command-error", () => ({ invokeCommand: vi.fn().mockResolvedValue({ packages: [] }) }));

it("passes the selected channel to the registered Store query command", async () => {
  await storeQuery("9PLM9XGG6VKS", "arm64", "rg-adguard");
  expect(invokeCommand).toHaveBeenLastCalledWith("store_query", {
    input: "9PLM9XGG6VKS",
    architecture: "arm64",
    channel: "rg-adguard",
  });
  await storeQuery("9PLM9XGG6VKS", "x64");
  expect(invokeCommand).toHaveBeenLastCalledWith("store_query", {
    input: "9PLM9XGG6VKS",
    architecture: "x64",
    channel: "official",
  });
});
