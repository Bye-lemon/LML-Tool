import type { WorkbenchFact } from "@/lib/generated/ipc-types";

export interface ManagedVersion {
  version: string;
  installed: boolean;
  default: boolean;
  active: boolean;
  detected?: boolean;
  statusLabel?: string;
  unmanaged?: boolean;
}

const installedLabels: Record<string, string> = {
  fnm: "fnm 已安装版本",
  nvm: "nvm 已安装版本",
  uv: "uv 已安装 Python",
  rustup: "已安装 Rust 工具链",
};

// Parse only version rows, never arbitrary version numbers in warnings or paths.
// Unrecognized output remains available in the UI as query evidence.
export function parseVersionRows(provider: string, output: string, installed = false): ManagedVersion[] {
  const rows = new Map<string, ManagedVersion>();
  for (const raw of output.split(/\r?\n/)) {
    // Manager output can contain ANSI color sequences even when captured.
    // eslint-disable-next-line no-control-regex
    const line = raw.replace(/\u001b\[[0-9;]*m/g, "").trim();
    let versions: string[] = [];
    if (provider === "nvm" && line.startsWith("|")) {
      versions = line
        .split("|")
        .map((cell) => cell.trim())
        .filter((cell) => /^\d+\.\d+\.\d+$/.test(cell));
    } else if (provider === "uv") {
      const match = line.match(/^cpython-(\d+\.\d+\.\d+)-windows-(?:x86_64|aarch64|x86)-/);
      if (match) versions = [match[1]];
    } else if (provider === "rustup") {
      const match = line.match(/^((?:stable|beta|nightly|\d+\.\d+\.\d+)(?:-[a-zA-Z0-9_-]+)?)(?:\s|$)/);
      if (match) versions = [match[1]];
    } else {
      const match = line.match(/^(?:\*\s*)?v?(\d+\.\d+(?:\.\d+)+(?:[-+][a-zA-Z0-9.-]+)?)(?:\s|$)/);
      if (match) versions = [match[1]];
    }
    for (const version of versions) {
      const previous = rows.get(version);
      rows.set(version, {
        version,
        installed,
        default: previous?.default === true || (installed && /\bdefault\b/.test(line)),
        active:
          previous?.active === true || (installed && (/^\*/.test(line) || /Currently using|\bactive\b/.test(line))),
      });
    }
  }
  return [...rows.values()];
}

export function installedVersionRows(provider: string, facts: WorkbenchFact[]) {
  const fact = facts.find((item) => item.toolId === provider && item.label === installedLabels[provider]);
  return {
    known: fact?.status === "observed",
    rows: fact?.status === "observed" ? parseVersionRows(provider, fact.value, true) : [],
  };
}

export function versionActions(provider: string, row: ManagedVersion | undefined, supported: string[]) {
  if (row?.unmanaged) return supported.filter((action) => action === "install");
  if (!row || row.detected) return supported; // Backend verifies installation ownership and scope.
  if (!row.installed)
    return supported.filter((action) => action === "install" || (provider === "winget" && action === "upgrade"));
  return supported.filter((action) => {
    if (action === "install") return false;
    if (action === "use" && (row.default || (provider === "nvm" && row.active))) return false;
    if (action === "uninstall" && provider === "rustup" && (row.default || row.active)) return false;
    return true;
  });
}
