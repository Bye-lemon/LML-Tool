import { describe, expect, it } from "vitest";
import { queryKeys } from "../src/lib/query-client";

describe("queryKeys", () => {
  it("builds stable ec2 instance keys", () => {
    expect(queryKeys.ec2.instances("prod")).toEqual(["ec2", "instances", "prod"]);
  });

  it("builds config file keys", () => {
    expect(queryKeys.config.file("proxy.toml")).toEqual(["config", "file", "proxy.toml"]);
  });

  it("exposes readonly tuple keys", () => {
    expect(queryKeys.settings.general).toEqual(["settings", "general"]);
    expect(queryKeys.nav.webstack).toEqual(["nav", "webstack"]);
  });
});
