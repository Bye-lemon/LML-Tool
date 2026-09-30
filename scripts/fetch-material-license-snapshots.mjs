// Maintainer utility: preserve complete upstream notices without executing package code.
import { gunzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const destination = fileURLToPath(new URL("../src-tauri/resources/material-licenses/", import.meta.url));
const packages = { tabler: "@tabler/icons", lucide: "lucide-static", heroicons: "@heroicons/react" };
await mkdir(destination, { recursive: true });
const snapshots = {
  fluent: {
    sourceUrl: "https://github.com/microsoft/fluentui-system-icons/blob/main/LICENSE",
    capturedAt: "2026-09-30",
    sha256: createHash("sha256")
      .update(await readFile(`${destination}/fluent.txt`))
      .digest("hex"),
  },
};
for (const [collection, name] of Object.entries(packages)) {
  const metadata = await (
    await fetch(`https://registry.npmjs.org/${encodeURIComponent(name)}/latest`, { signal: AbortSignal.timeout(30000) })
  ).json();
  const response = await fetch(metadata.dist.tarball, { signal: AbortSignal.timeout(60000) });
  if (!response.ok) throw new Error(`Unable to download ${name}: ${response.status}`);
  const compressed = Buffer.from(await response.arrayBuffer());
  const integrity = `sha512-${createHash("sha512").update(compressed).digest("base64")}`;
  if (integrity !== metadata.dist.integrity) throw new Error(`Integrity mismatch: ${name}`);
  const archive = gunzipSync(compressed, { maxOutputLength: 128 * 1024 * 1024 });
  let license;
  for (let offset = 0; offset + 512 <= archive.length; ) {
    const filename = archive
      .subarray(offset, offset + 100)
      .toString()
      .replaceAll("\0", "");
    if (!filename) break;
    const bytes = parseInt(
      archive
        .subarray(offset + 124, offset + 136)
        .toString()
        .replaceAll("\0", "")
        .trim(),
      8,
    );
    if (!Number.isSafeInteger(bytes) || bytes < 0 || offset + 512 + bytes > archive.length)
      throw new Error("Invalid archive");
    if (/^package\/LICENSE(?:\.txt|\.md)?$/i.test(filename))
      license = archive.subarray(offset + 512, offset + 512 + bytes).toString();
    offset += 512 + Math.ceil(bytes / 512) * 512;
  }
  if (!license || !/copyright/i.test(license)) throw new Error(`No complete license found: ${name}`);
  await writeFile(`${destination}/${collection}.txt`, license, "utf8");
  snapshots[collection] = {
    package: name,
    version: metadata.version,
    tarball: metadata.dist.tarball,
    integrity,
    capturedAt: new Date().toISOString(),
  };
  console.log(`${collection}: ${name}@${metadata.version}, complete license saved`);
}
await writeFile(`${destination}/provenance.json`, `${JSON.stringify(snapshots, null, 2)}\n`, "utf8");
