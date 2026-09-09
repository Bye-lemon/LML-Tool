import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";

/** Audited browser-only adaptations for the pinned installed distributions.
 * Keep node_modules unchanged and fail clearly if upstream changes the source
 * contract, so dependency upgrades cannot silently skip these fixes. */
export function adaptBrowserDependency(code, id) {
  if (id.startsWith("\0")) return null;
  const normalized = id.replaceAll("\\", "/").split("?")[0];
  let original;
  let replacement;
  if (normalized.endsWith("/@iarna/toml/lib/toml-parser.js")) {
    original = `eval("require('util').inspect")`;
    replacement = `{ custom: Symbol.for("nodejs.util.inspect.custom") }`;
  } else if (normalized.endsWith("/@page-agent/page-controller/dist/lib/page-controller.js")) {
    original = "const asyncFunction = eval(`(async (signal) => { ${script} })`);";
    // The app does not enable the experimental script tool. Remove its execution
    // sink as well as explicitly disabling registration in the app configuration.
    replacement = 'throw new Error("Arbitrary JavaScript execution is disabled in lml-tool");';
  } else {
    return null;
  }
  if (!code.includes(original) || code.indexOf(original) !== code.lastIndexOf(original)) {
    throw new Error(`Browser dependency adaptation needs review after an upstream change: ${normalized}`);
  }
  return code.replace(original, replacement);
}

export function assertBrowserDependencyVersion(name, actual, expected) {
  if (actual !== expected) {
    throw new Error(`Browser dependency adaptation needs review: ${name} ${actual}; audited version ${expected}`);
  }
}

export function browserDependencies() {
  const require = createRequire(import.meta.url);
  for (const [name, version, relativePackagePath] of [
    ["@iarna/toml", "2.2.5", "package.json"],
    ["@page-agent/page-controller", "1.10.0", "../../package.json"],
  ]) {
    const metadata = JSON.parse(readFileSync(resolve(dirname(require.resolve(name)), relativePackagePath), "utf8"));
    assertBrowserDependencyVersion(name, metadata.version, version);
  }
  return {
    name: "lml-browser-dependencies",
    enforce: "pre",
    transform(code, id) {
      const adapted = adaptBrowserDependency(code, id);
      return adapted === null ? null : { code: adapted, map: null };
    },
  };
}
