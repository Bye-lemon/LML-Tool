import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REGISTRY_BLOCK = `
[registries.rsproxy-sparse]
index = "sparse+https://rsproxy.cn/index/"
`.trim();

const MIRROR_CONFIG = `# rsproxy mirror (managed by lml-tool scripts/ensure-cargo-mirror.mjs)
[source.crates-io]
replace-with = "rsproxy-sparse"

[source.rsproxy-sparse]
registry = "sparse+https://rsproxy.cn/index/"

${REGISTRY_BLOCK}

[net]
git-fetch-with-cli = true
`;

function cargoHome() {
  return process.env.CARGO_HOME ?? path.join(homedir(), ".cargo");
}

export function ensureCargoMirrorConfig() {
  const home = cargoHome();
  const configPath = path.join(home, "config.toml");

  if (!existsSync(home)) {
    mkdirSync(home, { recursive: true });
  }

  if (!existsSync(configPath)) {
    writeFileSync(configPath, `${MIRROR_CONFIG}\n`, "utf8");
    console.log(`Created ${configPath} with rsproxy-sparse registry.`);
    return;
  }

  const existing = readFileSync(configPath, "utf8");
  if (existing.includes("[registries.rsproxy-sparse]")) {
    return;
  }

  writeFileSync(configPath, `${existing.trimEnd()}\n\n${REGISTRY_BLOCK}\n`, "utf8");
  console.log(`Appended [registries.rsproxy-sparse] to ${configPath}.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  ensureCargoMirrorConfig();
}
