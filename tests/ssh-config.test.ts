import { describe, expect, it } from "vitest";
import {
  appendHost,
  buildSshDiffPreview,
  directiveOf,
  duplicateHost,
  hostBlockEnd,
  normalizeSshConfig,
  removeEmptyDirectives,
  replaceDirectiveValueAtLine,
  replaceHostPatternsAtLine,
  parsePortValue,
  parseSshConfig,
  removeHost,
  setHostField,
  setHostPatterns,
  validateSshConfig,
} from "../src/lib/ssh-config";

function hostByName(text: string, pattern: string) {
  const document = parseSshConfig(text);
  const host = document.hosts.find((entry) => entry.patterns.includes(pattern));
  if (!host) throw new Error("host not found: " + pattern);
  return host;
}

describe("parseSshConfig", () => {
  it("parses hosts, comments and directives", () => {
    const document = parseSshConfig(
      [
        "# global comment",
        "Host alpha",
        "  HostName 10.0.0.1",
        "  User root",
        "  Port 2222",
        "",
        "# note",
        "Host beta gamma",
        "  HostName beta.example.com",
        "  IdentityFile ~/.ssh/id_beta",
        "",
      ].join("\n"),
    );

    expect(document.hosts).toHaveLength(2);
    expect(document.trailingNewline).toBe(true);
    expect(document.hosts[0].patterns).toEqual(["alpha"]);
    expect(directiveOf(document.hosts[0], "hostname")?.value).toBe("10.0.0.1");
    expect(directiveOf(document.hosts[0], "user")?.value).toBe("root");
    expect(directiveOf(document.hosts[0], "port")?.line).toBe(4);
    expect(document.hosts[1].patterns).toEqual(["beta", "gamma"]);
    expect(directiveOf(document.hosts[1], "identityfile")?.value).toBe("~/.ssh/id_beta");
  });

  it("normalizes CRLF and keeps the original line ending", () => {
    const document = parseSshConfig("Host a\r\n\tHostName 1.2.3.4\r\n");
    expect(document.eol).toBe("\r\n");
    expect(document.text).toBe("Host a\n\tHostName 1.2.3.4\n");
    expect(document.hosts[0].headerLine).toBe(0);
    expect(directiveOf(document.hosts[0], "hostname")?.value).toBe("1.2.3.4");
    expect(normalizeSshConfig("Host a\r\n").eol).toBe("\r\n");
  });

  it("accepts equals separators", () => {
    const document = parseSshConfig("Host eq\n  HostName=example.com\n  User = root\n");
    const host = document.hosts[0];
    expect(directiveOf(host, "hostname")?.value).toBe("example.com");
    expect(directiveOf(host, "user")?.value).toBe("root");
  });

  it("keeps Include and Match outside the editable host list", () => {
    const document = parseSshConfig(["Include ~/.ssh/config.d/*", "Host a", "Match host b", "  User b"].join("\n"));
    expect(document.includes).toHaveLength(1);
    expect(document.includes[0].value).toBe("~/.ssh/config.d/*");
    expect(document.hosts).toHaveLength(1);
    expect(document.blocks.some((block) => block.kind === "match")).toBe(true);
  });

  it("does not treat continuation lines as directives", () => {
    const host = hostByName(
      ["Host cont", "  ProxyCommand ssh -W %h:%p \\", "    bastion", "  User root"].join("\n"),
      "cont",
    );
    expect(host.hasContinuation).toBe(true);
    expect(host.directives.map((directive) => directive.lowerKey)).toEqual(["proxycommand", "user"]);
  });

  it("tracks line numbers and trailing newline absence", () => {
    const document = parseSshConfig("Host a\n  User root");
    expect(document.trailingNewline).toBe(false);
    expect(document.lines).toHaveLength(2);
    expect(directiveOf(document.hosts[0], "user")?.line).toBe(1);
  });
});

describe("validateSshConfig", () => {
  it("warns about duplicate aliases and ignores wildcard patterns", () => {
    const document = parseSshConfig(["Host web", "  User a", "Host web", "  User b", "Host *.example.com"].join("\n"));
    const issues = validateSshConfig(document);
    expect(issues.filter((issue) => issue.code === "duplicate-alias")).toHaveLength(1);
    expect(issues.some((issue) => issue.code === "empty-host")).toBe(false);
  });

  it("warns about invalid ports and multiple identity files", () => {
    const document = parseSshConfig(
      ["Host bad", "  Port 70000", "  IdentityFile ~/.ssh/a", "  IdentityFile ~/.ssh/b"].join("\n"),
    );
    const issues = validateSshConfig(document);
    expect(issues.some((issue) => issue.code === "invalid-port" && issue.severity === "error")).toBe(true);
    expect(issues.some((issue) => issue.code === "multiple-identity")).toBe(true);
  });

  it("marks a Host line without patterns as an error", () => {
    const document = parseSshConfig("Host\n  User root\n");
    const issues = validateSshConfig(document);
    expect(issues.some((issue) => issue.code === "empty-host" && issue.severity === "error")).toBe(true);
  });

  it("validates port values", () => {
    expect(parsePortValue("22")).toBe(22);
    expect(parsePortValue("65535")).toBe(65535);
    expect(parsePortValue("0")).toBeNull();
    expect(parsePortValue("65536")).toBeNull();
    expect(parsePortValue("abc")).toBeNull();
    expect(parsePortValue("")).toBeNull();
  });
});

describe("setHostField", () => {
  it("replaces an existing directive and preserves indentation and separator", () => {
    const text = "Host a\n    User old\n";
    expect(setHostField(text, 0, "User", "new")).toBe("Host a\n    User new\n");
    expect(setHostField("Host a\n  User=old\n", 0, "User", "new")).toBe("Host a\n  User=new\n");
  });

  it("inserts a missing directive after the last directive", () => {
    const text = "Host a\n    HostName 1.2.3.4\n    User root\n";
    const next = setHostField(text, 0, "Port", "2222");
    expect(next).toBe("Host a\n    HostName 1.2.3.4\n    User root\n    Port 2222\n");
  });

  it("removes a directive when the value is cleared", () => {
    expect(setHostField("Host a\n  User root\n  Port 22\n", 0, "User", "")).toBe("Host a\n  Port 22\n");
    expect(setHostField("Host a\n  User root\n", 0, "User", "  ")).toBe("Host a\n");
  });

  it("keeps a missing trailing newline", () => {
    expect(setHostField("Host a\n  User old", 0, "User", "new")).toBe("Host a\n  User new");
  });

  it("updates or removes the selected occurrence of a duplicate directive", () => {
    const text = "Host a\n  IdentityFile ~/.ssh/a\n  IdentityFile ~/.ssh/b\n";
    expect(setHostField(text, 0, "IdentityFile", "~/.ssh/c", 1)).toBe(
      "Host a\n  IdentityFile ~/.ssh/a\n  IdentityFile ~/.ssh/c\n",
    );
    expect(setHostField(text, 0, "IdentityFile", "", 1)).toBe("Host a\n  IdentityFile ~/.ssh/a\n");
  });

  it("skips blocks containing continuation lines", () => {
    const text = "Host a\n  ProxyCommand ssh \\\n    bastion\n";
    expect(setHostField(text, 0, "User", "root")).toBe(text);
  });
});

describe("setHostPatterns", () => {
  it("rewrites only the Host line", () => {
    expect(setHostPatterns("Host a\n  User root\n", 0, ["b", "c"])).toBe("Host b c\n  User root\n");
  });

  it("rejects an empty pattern list", () => {
    const text = "Host a\n";
    expect(setHostPatterns(text, 0, [])).toBe(text);
  });
});

describe("appendHost", () => {
  it("creates a block in canonical order", () => {
    const result = appendHost("", {
      patterns: ["prod"],
      hostName: "10.0.0.1",
      user: "root",
      port: "2222",
      identityFile: "~/.ssh/id_ed25519",
      proxyJump: "bastion",
    });
    expect(result.alias).toBe("prod");
    expect(result.text).toBe(
      [
        "Host prod",
        "  HostName 10.0.0.1",
        "  User root",
        "  Port 2222",
        "  IdentityFile ~/.ssh/id_ed25519",
        "  ProxyJump bastion",
        "",
      ].join("\n"),
    );
  });

  it("separates a new block from existing content", () => {
    const result = appendHost("Host a\n  User root\n", { patterns: ["b"], hostName: "b.example.com" });
    expect(result.text).toBe("Host a\n  User root\n\nHost b\n  HostName b.example.com\n");
  });

  it("returns the original text for an empty pattern list", () => {
    expect(appendHost("Host a\n", { patterns: ["  "] }).text).toBe("Host a\n");
  });
});

describe("removeHost", () => {
  it("removes the block and preserves comments around it", () => {
    const text = ["# above a", "Host a", "  User a", "", "# above b", "Host b", "  User b", ""].join("\n");
    const next = removeHost(text, 0);
    expect(next).not.toContain("Host a");
    expect(next).not.toContain("User a");
    expect(next).toContain("# above a");
    expect(next).toContain("Host b");
  });

  it("removes the last block without leaving the file invalid", () => {
    const next = removeHost("Host a\n  User root\n", 0);
    expect(next).toBe("");
  });

  it("removes continuation lines with the block", () => {
    const text = ["Host a", "  ProxyCommand ssh -W %h:%p \\", "    bastion", "", "Host b", ""].join("\n");
    const next = removeHost(text, 0);
    expect(next).toBe("Host b\n");
    const document = parseSshConfig(text);
    expect(hostBlockEnd(document, document.hosts[0])).toBe(3);
  });

  it("replaces one known directive line without reparsing the block", () => {
    const text = ["Host a", "  HostName old.example", "  IdentityFile ~/.ssh/a", ""].join("\n");
    expect(replaceDirectiveValueAtLine(text, 1, "HostName", "new.example")).toBe(
      ["Host a", "  HostName new.example", "  IdentityFile ~/.ssh/a", ""].join("\n"),
    );
    expect(replaceDirectiveValueAtLine(text, 1, "HostName", " ")).toBe(
      ["Host a", "  HostName ", "  IdentityFile ~/.ssh/a", ""].join("\n"),
    );
    expect(replaceHostPatternsAtLine(text, 0, ["b", "c"])).toBe(
      ["Host b c", "  HostName old.example", "  IdentityFile ~/.ssh/a", ""].join("\n"),
    );
  });

  it("removes empty directive placeholders before save", () => {
    const text = ["Host a", "  HostName old.example", "  IdentityFile ", "  User root", ""].join("\n");
    expect(removeEmptyDirectives(text, "IdentityFile")).toBe(
      ["Host a", "  HostName old.example", "  User root", ""].join("\n"),
    );
    expect(removeEmptyDirectives(text, "ProxyJump")).toBe(text);
  });
});

describe("duplicateHost", () => {
  it("copies the whole block with a unique alias", () => {
    const text = ["Host a", "  HostName 1.2.3.4", "  ProxyCommand ssh -W %h:%p jump", ""].join("\n");
    const result = duplicateHost(text, 0);
    expect(result.alias).toBe("a-2");
    expect(result.text).toContain("Host a-2");
    expect(result.text).toContain("ProxyCommand ssh -W %h:%p jump");
    expect(result.text.match(/Host /g)).toHaveLength(2);
  });

  it("keeps continuation lines when duplicating a block", () => {
    const text = ["Host a", "  ProxyCommand ssh -W %h:%p \\", "    bastion", ""].join("\n");
    const result = duplicateHost(text, 0);
    expect(result.text).toContain("    bastion");
    expect(result.text).toContain("Host a-2");
  });
});

describe("buildSshDiffPreview", () => {
  it("counts added and removed lines", () => {
    const preview = buildSshDiffPreview("Host a\n  User old\n", "Host a\n  User new\n");
    expect(preview.added).toBe(1);
    expect(preview.removed).toBe(1);
    expect(preview.lines.some((line) => line.kind === "context" && line.text.includes("Host a"))).toBe(true);
    expect(preview.truncated).toBe(false);
  });

  it("truncates long previews", () => {
    const before = Array.from({ length: 20 }, (_, index) => "line " + index).join("\n");
    const after = before + "\nextra";
    const preview = buildSshDiffPreview(before, after, 5);
    expect(preview.truncated).toBe(true);
    expect(preview.lines).toHaveLength(5);
  });
});
