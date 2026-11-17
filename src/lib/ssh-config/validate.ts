import {
  type SshConfigDocument,
  type SshHostBlock,
  type SshIssue,
  directiveOf,
  directivesOf,
  isWildcardPattern,
  parsePortValue,
} from "./model";

/** 只报告影响编辑或最常见的手写错误；不试图复刻 ssh 的完整解析语义。 */
export function validateSshConfig(document: SshConfigDocument): SshIssue[] {
  const issues: SshIssue[] = [];
  const byAlias = new Map<string, SshHostBlock[]>();

  for (const host of document.hosts) {
    const line = host.headerLine + 1;

    if (!host.patterns.length) {
      issues.push({
        code: "empty-host",
        severity: "error",
        message: "第 " + line + " 行的 Host 没有模式，无法作为主机使用。",
        line,
      });
    }

    if (host.hasContinuation) {
      issues.push({
        code: "continuation",
        severity: "warning",
        message: "第 " + line + " 行所在的主机包含反斜杠续行；为避免拆散续行，表单编辑已禁用，请使用原文模式。",
        line,
      });
    }

    const port = directiveOf(host, "port");
    if (port && parsePortValue(port.value) === null) {
      issues.push({
        code: "invalid-port",
        severity: "error",
        message: "第 " + (port.line + 1) + " 行的 Port 不是 1–65535 的整数。",
        line: port.line + 1,
      });
    }

    const identities = directivesOf(host, "identityfile");
    if (identities.length > 1) {
      issues.push({
        code: "multiple-identity",
        severity: "warning",
        message:
          "第 " +
          line +
          " 行所在的主机有 " +
          identities.length +
          " 个 IdentityFile；可在表单中选择其中一个编辑，其余保持原文。",
        line,
      });
    }

    for (const pattern of host.patterns) {
      if (isWildcardPattern(pattern)) continue;
      const alias = pattern.toLowerCase();
      const existing = byAlias.get(alias);
      if (existing) existing.push(host);
      else byAlias.set(alias, [host]);
    }
  }

  for (const [alias, hosts] of byAlias) {
    if (hosts.length < 2) continue;
    const lines = hosts.map((host) => host.headerLine + 1).join("、");
    issues.push({
      code: "duplicate-alias",
      severity: "warning",
      message: "别名 " + alias + " 重复出现在第 " + lines + " 行；SSH 只使用第一个匹配。",
      line: hosts[0].headerLine + 1,
    });
  }

  return issues;
}
