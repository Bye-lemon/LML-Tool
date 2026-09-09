import { describe, expect, it } from "vitest";
import { installedVersionRows, parseVersionRows, versionActions } from "@/lib/development-versions";

describe("manager version evidence", () => {
  it("reads every numeric cell in nvm tables without treating warning versions as releases", () => {
    expect(
      parseVersionRows("nvm", "| CURRENT | LTS | OLD |\n| 24.1.0 | 22.2.0 | 20.3.0 |\nWarning: install 99.0.0").map(
        (row) => row.version,
      ),
    ).toEqual(["24.1.0", "22.2.0", "20.3.0"]);
  });
  it("keeps Rust toolchain identities and blocks removing default or active toolchains", () => {
    const [row] = parseVersionRows("rustup", "stable-x86_64-pc-windows-msvc (active, default)", true);
    expect(row.version).toBe("stable-x86_64-pc-windows-msvc");
    expect(versionActions("rustup", row, ["install", "upgrade", "use", "uninstall"])).toEqual(["upgrade"]);
  });
  it("accepts only supported CPython Windows version rows and deduplicates architectures", () => {
    expect(
      parseVersionRows(
        "uv",
        "cpython-3.13.2-windows-x86_64-none C:\\python\ncpython-3.13.2-windows-aarch64-none <download available>\npypy-3.10.1-windows-x86_64-none\ncpython-3.13.2+freethreaded-windows-x86_64-none",
      ).map((row) => row.version),
    ).toEqual(["3.13.2"]);
  });
  it("does not present failed installation probes as known empty or installed versions", () => {
    expect(
      installedVersionRows("fnm", [{ toolId: "fnm", label: "fnm 已安装版本", value: "v22.1.0", status: "error" }]),
    ).toEqual({ known: false, rows: [] });
  });
  it("offers installation for remote versions, and switching/removal for installed versions", () => {
    const remote = parseVersionRows("fnm", "v22.1.0")[0];
    expect(versionActions("fnm", remote, ["install", "use", "uninstall"])).toEqual(["install"]);
    expect(versionActions("fnm", { ...remote, installed: true }, ["install", "use", "uninstall"])).toEqual([
      "use",
      "uninstall",
    ]);
  });
});
