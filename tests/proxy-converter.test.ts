import { describe, expect, it } from "vitest";
import {
  buildDockerConfigSnippets,
  convertDockerImage,
  convertSourceForgeUrl,
  convertUniversalProxy,
  DEFAULT_PROXY_FORMATS,
  detectProxySource,
  extractSourceForgeFilename,
  normalizeDockerImage,
  normalizeSourceForgeInput,
} from "@/lib/proxy-converter";

describe("proxy-converter universal engine", () => {
  it("detects GitHub, Docker, SourceForge, ambiguous owner/name, and manual locks", () => {
    expect(detectProxySource("docker pull nginx:latest")).toEqual({
      source: "docker",
      ambiguous: false,
      formatHint: { docker: "docker" },
    });
    expect(detectProxySource("podman pull redis:alpine")).toEqual({
      source: "docker",
      ambiguous: false,
      formatHint: { docker: "podman" },
    });
    expect(detectProxySource("nginx")).toEqual({ source: "docker", ambiguous: false });
    expect(detectProxySource("node:20-alpine")).toEqual({ source: "docker", ambiguous: false });
    expect(detectProxySource("ghcr.io/open-webui/open-webui:main")).toEqual({ source: "docker", ambiguous: false });
    expect(detectProxySource("org/app@sha256:0123456789abcdef0123456789abcdef")).toEqual({
      source: "docker",
      ambiguous: false,
    });
    expect(detectProxySource("https://gh-proxy.org/docker/nginx:latest").source).toBe("docker");

    expect(
      detectProxySource("https://sourceforge.net/projects/sevenzip/files/7-Zip/24.09/7z2409-x64.exe/download").source,
    ).toBe("sourceforge");
    expect(detectProxySource("curl -L https://gh-proxy.org/sourceforge/https://sf.net/projects/foo/bar.zip")).toEqual({
      source: "sourceforge",
      ambiguous: false,
      formatHint: { github: "curl", sourceforge: "curl" },
    });

    expect(detectProxySource("https://github.com/dyang886/Game-Cheats-Manager")).toEqual({
      source: "github",
      ambiguous: false,
    });
    expect(detectProxySource("git clone https://github.com/owner/repo.git")).toEqual({
      source: "github",
      ambiguous: false,
      formatHint: { github: "git" },
    });
    expect(detectProxySource("owner/repo/releases/latest").source).toBe("github");

    // Bare owner/name is ambiguous between GitHub repo and Docker Hub image.
    expect(detectProxySource("cleverest/crproxy")).toEqual({ source: "github", ambiguous: true });
    // Bare domain with a dot must NOT be treated as a tagless single-segment Docker image.
    expect(detectProxySource("example.com").source).toBe("github");
    // Explicit manual lock overrides auto-detection.
    expect(detectProxySource("cleverest/crproxy", "docker")).toEqual({ source: "docker", ambiguous: false });
    expect(detectProxySource("nginx:latest", "github")).toEqual({ source: "github", ambiguous: false });
  });

  it("normalizes and converts Docker images and generates live config snippets", () => {
    expect(normalizeDockerImage("docker pull --platform linux/amd64 gh-proxy.org/docker/node:20-alpine")).toBe(
      "node:20-alpine",
    );
    expect(normalizeDockerImage('podman pull "https://v4.gh-proxy.org/docker/nginx:latest"')).toBe("nginx:latest");

    const dockerResult = convertDockerImage("docker pull nginx:latest", "docker");
    expect(dockerResult.kind).toBe("links");
    if (dockerResult.kind === "links") {
      expect(dockerResult.openable).toBe(false);
      expect(dockerResult.dockerImage).toBe("nginx:latest");
      expect(dockerResult.links).toHaveLength(4);
      expect(dockerResult.links[0].command).toBe("docker pull gh-proxy.org/docker/nginx:latest");
      expect(dockerResult.links[1].node.recommended).toBe(true);
      expect(dockerResult.links[1].command).toBe("docker pull v4.gh-proxy.org/docker/nginx:latest");
    }

    const podmanResult = convertDockerImage("nginx:latest", "podman");
    expect(podmanResult.kind).toBe("links");
    if (podmanResult.kind === "links") {
      expect(podmanResult.links[0].command).toBe("podman pull gh-proxy.org/docker/nginx:latest");
    }

    const rawResult = convertDockerImage("nginx:latest", "raw");
    expect(rawResult.kind).toBe("links");
    if (rawResult.kind === "links") {
      expect(rawResult.links[0].command).toBe("gh-proxy.org/docker/nginx:latest");
    }

    expect(convertDockerImage("https://hub.docker.com/r/library/nginx", "docker").kind).toBe("error");
    expect(convertDockerImage("nginx latest", "docker").kind).toBe("error");
    expect(convertDockerImage("   ", "docker").kind).toBe("error");

    const snippets = buildDockerConfigSnippets("v4.gh-proxy.org", "node:20-alpine");
    expect(snippets.mirrorImage).toBe("v4.gh-proxy.org/docker/node:20-alpine");
    expect(snippets.dockerfile).toContain("FROM v4.gh-proxy.org/docker/node:20-alpine");
    expect(snippets.compose).toContain("image: v4.gh-proxy.org/docker/node:20-alpine");
    expect(snippets.kubernetes).toContain("image: v4.gh-proxy.org/docker/node:20-alpine");
  });

  it("extracts SourceForge filenames, normalizes URLs, and formats raw/wget/curl outputs", () => {
    const sevenZip = "https://sourceforge.net/projects/sevenzip/files/7-Zip/24.09/7z2409-x64.exe/download";
    expect(extractSourceForgeFilename(sevenZip)).toBe("7z2409-x64.exe");
    expect(extractSourceForgeFilename("https://sourceforge.net/projects/demo/files/my%20app.zip/download")).toBe(
      "my app.zip",
    );
    expect(extractSourceForgeFilename("https://sourceforge.net/projects/demo/files/app.tar.gz")).toBe("app.tar.gz");
    expect(normalizeSourceForgeInput(`wget -O foo.exe "https://v4.gh-proxy.org/sourceforge/${sevenZip}"`)).toBe(
      sevenZip,
    );
    expect(normalizeSourceForgeInput("https://example.com/file.zip")).toBe("");

    const raw = convertSourceForgeUrl(sevenZip, "raw");
    expect(raw.kind).toBe("links");
    if (raw.kind === "links") {
      expect(raw.openable).toBe(true);
      expect(raw.sourceforgeFilename).toBe("7z2409-x64.exe");
      expect(raw.links[0].command).toBe(`https://gh-proxy.org/sourceforge/${sevenZip}`);
    }

    const wget = convertSourceForgeUrl("https://sourceforge.net/projects/demo/files/my%20app.zip/download", "wget");
    expect(wget.kind).toBe("links");
    if (wget.kind === "links") {
      expect(wget.openable).toBe(false);
      expect(wget.links[0].command).toBe(
        'wget -O "my app.zip" "https://gh-proxy.org/sourceforge/https://sourceforge.net/projects/demo/files/my%20app.zip/download"',
      );
    }

    const curl = convertSourceForgeUrl(sevenZip, "curl");
    expect(curl.kind).toBe("links");
    if (curl.kind === "links") {
      expect(curl.links[0].command).toBe(`curl -L -o 7z2409-x64.exe "https://gh-proxy.org/sourceforge/${sevenZip}"`);
    }

    expect(convertSourceForgeUrl("https://example.com/file.zip", "raw").kind).toBe("error");
  });

  it("dispatches through convertUniversalProxy across all three sources", () => {
    expect(convertUniversalProxy("   ", "auto", DEFAULT_PROXY_FORMATS).kind).toBe("error");

    const repo = convertUniversalProxy("cleverest/crproxy", "auto", DEFAULT_PROXY_FORMATS);
    expect(repo).toEqual({
      kind: "github-repo",
      source: "github",
      normalizedUrl: "https://github.com/cleverest/crproxy",
      target: { owner: "cleverest", repo: "crproxy" },
      ambiguous: true,
    });

    const lockedDocker = convertUniversalProxy("cleverest/crproxy", "docker", DEFAULT_PROXY_FORMATS);
    expect(lockedDocker.kind).toBe("links");
    if (lockedDocker.kind === "links") {
      expect(lockedDocker.source).toBe("docker");
      expect(lockedDocker.ambiguous).toBe(false);
      expect(lockedDocker.links[1].command).toBe("docker pull v4.gh-proxy.org/docker/cleverest/crproxy");
    }

    const sf = convertUniversalProxy(
      "https://sourceforge.net/projects/rufus.mirror/files/v4.4/rufus-4.4.exe/download",
      "auto",
      DEFAULT_PROXY_FORMATS,
    );
    expect(sf.kind).toBe("links");
    if (sf.kind === "links") {
      expect(sf.source).toBe("sourceforge");
      expect(sf.sourceforgeFilename).toBe("rufus-4.4.exe");
    }
  });
});
