import { expect, it, vi } from "vitest";
import { storeQuery } from "@/lib/store-apps";
import { invoke } from "@tauri-apps/api/core";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue({ packages: [] }) }));

it("passes the selected channel to the registered Store query command", async () => {
  await storeQuery("9PLM9XGG6VKS", "arm64", "rg-adguard");
  expect(invoke).toHaveBeenLastCalledWith(
    "store_query",
    {
      input: "9PLM9XGG6VKS",
      architecture: "arm64",
      channel: "rg-adguard",
    },
    undefined,
  );
  await storeQuery("9PLM9XGG6VKS", "x64");
  expect(invoke).toHaveBeenLastCalledWith(
    "store_query",
    {
      input: "9PLM9XGG6VKS",
      architecture: "x64",
      channel: "official",
    },
    undefined,
  );
});
