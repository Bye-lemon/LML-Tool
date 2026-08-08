export type ConnectionIssue = "offline" | "auth" | "timeout" | "service" | "unknown";

export interface ParsedConnectionError {
  issue: ConnectionIssue;
  title: string;
  description: string;
}

export function parseConnectionError(
  err: unknown,
  context: "ec2" | "network" | "generic" = "generic",
): ParsedConnectionError {
  const msg = String(err ?? "").toLowerCase();

  if (
    msg.includes("network") ||
    msg.includes("fetch") ||
    msg.includes("connect") ||
    msg.includes("unreachable") ||
    msg.includes("dns") ||
    msg.includes("offline") ||
    msg.includes("timed out") ||
    msg.includes("timeout")
  ) {
    if (msg.includes("credential") || msg.includes("auth") || msg.includes("access denied") || msg.includes("403")) {
      return {
        issue: "auth",
        title: context === "ec2" ? "AWS 凭证无效或过期" : "认证失败",
        description: "请检查配置中的 Access Key / Secret Key 是否已写入 Windows 凭据管理器且仍有效。",
      };
    }
    if (msg.includes("timeout") || msg.includes("timed out")) {
      return {
        issue: "timeout",
        title: "请求超时",
        description: "网络较慢或服务无响应，请稍后重试。",
      };
    }
    return {
      issue: "offline",
      title: "网络不可用",
      description: "无法连接远程服务，请检查网络连接或代理设置。",
    };
  }

  if (msg.includes("credential") || msg.includes("unauthorized") || msg.includes("accessdenied")) {
    return {
      issue: "auth",
      title: context === "ec2" ? "AWS 凭证问题" : "权限或凭证错误",
      description: "请确认密钥、租户配置与 IAM 权限。",
    };
  }

  return {
    issue: "unknown",
    title: "操作失败",
    description: String(err ?? "未知错误"),
  };
}
