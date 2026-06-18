import { spawnSync } from "node:child_process";
import { platform } from "node:os";
import { ensureCargoMirrorConfig } from "./ensure-cargo-mirror.mjs";

function hasSccache() {
  return spawnSync("sccache", ["--version"], { stdio: "pipe", shell: true }).status === 0;
}

function run(command, args, options = {}) {
  return spawnSync(command, args, { stdio: "inherit", shell: true, ...options });
}

if (hasSccache()) {
  console.log("sccache is already available on PATH.");
  process.exit(0);
}

ensureCargoMirrorConfig();

console.log(
  "Installing sccache via rsproxy-sparse (--registry requires [registries.*] in CARGO_HOME/config.toml).",
);
const cargo = run(
  "cargo",
  ["install", "sccache", "--locked", "--registry", "rsproxy-sparse"],
  { env: { ...process.env, RUSTC_WRAPPER: "" } },
);

if (cargo.status === 0) {
  process.exit(0);
}

if (platform() === "win32") {
  console.log("cargo install failed; trying winget (Mozilla.sccache)...");
  const winget = run("winget", [
    "install",
    "Mozilla.sccache",
    "--source",
    "winget",
    "--accept-package-agreements",
    "--accept-source-agreements",
  ]);
  process.exit(winget.status ?? 1);
}

process.exit(cargo.status ?? 1);
