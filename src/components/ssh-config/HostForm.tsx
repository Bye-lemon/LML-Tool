import { useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { AlertTriangle, Copy, FileText, FolderOpen, Network, Terminal, Trash2 } from "@/components/ui/fluent-icons";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { notifyOperationError } from "@/lib/feedback";
import { openSshSession } from "@/lib/ssh-session-api";
import { DiagnosticsDialog } from "@/components/diagnostics/DiagnosticsDialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  directiveOf,
  directivesOf,
  hostLabel,
  isWildcardPattern,
  parsePortValue,
  splitPatterns,
  type SshHostBlock,
  type SshIssue,
} from "@/lib/ssh-config";

const FIELD_DIRECTIVES = {
  hostName: "HostName",
  user: "User",
  port: "Port",
  identityFile: "IdentityFile",
  proxyJump: "ProxyJump",
} as const;

const MANAGED_LOWERCASE_KEYS = new Set(["hostname", "user", "port", "identityfile", "proxyjump"]);

type DraftField = keyof typeof FIELD_DIRECTIVES;

interface HostDraft {
  patterns: string;
  hostName: string;
  user: string;
  port: string;
  identityFile: string;
  proxyJump: string;
}

const DRAFT_FIELDS = ["patterns", "hostName", "user", "port", "identityFile", "proxyJump"] as const;

/** 表单上次对齐的原文值；用于只同步用户没在表单里改过的字段。 */
interface HostBaseline {
  id: string;
  values: HostDraft;
}

interface SshHostFormProps {
  host: SshHostBlock;
  issues: SshIssue[];
  onChangeField: (key: string, value: string, occurrenceIndex?: number, targetLine?: number) => void;
  onChangePatterns: (patterns: string[], headerLine?: number) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onShowSource: () => void;
}

function readDraft(host: SshHostBlock, identityIndex = 0): HostDraft {
  return {
    patterns: host.patterns.join(" "),
    hostName: directiveOf(host, "hostname")?.value ?? "",
    user: directiveOf(host, "user")?.value ?? "",
    port: directiveOf(host, "port")?.value ?? "",
    identityFile: directivesOf(host, "identityfile")[identityIndex]?.value ?? "",
    proxyJump: directiveOf(host, "proxyjump")?.value ?? "",
  };
}

function sameDraft(left: HostDraft, right: HostDraft) {
  return DRAFT_FIELDS.every((field) => left[field] === right[field]);
}

/** 原文在表单外被改动时，只覆盖表单里还没偏离上次原文的字段，避免打断正在输入的内容。 */
function mergeDraft(draft: HostDraft, baseline: HostDraft, next: HostDraft): HostDraft {
  const merged = { ...next };
  for (const field of DRAFT_FIELDS) {
    if (draft[field] !== baseline[field]) merged[field] = draft[field];
  }
  return merged;
}

export function SshHostForm({
  host,
  issues,
  onChangeField,
  onChangePatterns,
  onDuplicate,
  onDelete,
  onShowSource,
}: SshHostFormProps) {
  const [draft, setDraft] = useState<HostDraft>(() => readDraft(host));
  const [baseline, setBaseline] = useState<HostBaseline>(() => ({ id: host.id, values: readDraft(host) }));
  const [identityIndex, setIdentityIndex] = useState(0);

  // 行号不变、字段被原文改掉时 host.id 也不变，所以以字段值作为重置依据。
  const hostValues = readDraft(host, identityIndex);
  if (baseline.id !== host.id) {
    const initial = readDraft(host);
    setBaseline({ id: host.id, values: initial });
    setDraft(initial);
    setIdentityIndex(0);
  } else if (!sameDraft(hostValues, baseline.values)) {
    const merged = mergeDraft(draft, baseline.values, hostValues);
    setBaseline({ id: host.id, values: hostValues });
    if (!sameDraft(merged, draft)) setDraft(merged);
  }

  const locked = host.hasContinuation;
  const identityFiles = directivesOf(host, "identityfile");
  const identityCount = identityFiles.length;

  if (identityIndex > 0 && identityIndex >= identityCount) {
    const nextIndex = Math.max(0, identityCount - 1);
    setIdentityIndex(nextIndex);
    setDraft((previous) => ({ ...previous, identityFile: identityFiles[nextIndex]?.value ?? "" }));
  }
  const hostIssues = issues.filter(
    (issue) => issue.line != null && issue.line >= host.startLine + 1 && issue.line <= host.endLine,
  );
  const hasError = hostIssues.some((issue) => issue.severity === "error");
  const portInvalid = draft.port.trim() !== "" && parsePortValue(draft.port) === null;
  const otherDirectives = host.directives.filter((directive) => !MANAGED_LOWERCASE_KEYS.has(directive.lowerKey));

  const update = (field: DraftField, value: string) => {
    setDraft((previous) => ({ ...previous, [field]: value }));
    const directiveKey = FIELD_DIRECTIVES[field];
    const occurrence = field === "identityFile" ? identityIndex : 0;
    const target = directivesOf(host, directiveKey.toLowerCase())[occurrence];
    // IdentityFile 清空时先保留空行，避免多私钥选择在输入过程中被重置。
    const keepLine = field === "identityFile" || value.trim().length > 0;
    onChangeField(
      directiveKey,
      value,
      field === "identityFile" ? identityIndex : undefined,
      keepLine ? target?.line : undefined,
    );
  };

  const terminalAlias = host.patterns.find((pattern) => !isWildcardPattern(pattern)) ?? null;
  const [diagOpen, setDiagOpen] = useState(false);

  const selectIdentity = (value: string) => {
    const nextIndex = Number(value);
    setIdentityIndex(nextIndex);
    setDraft((previous) => ({ ...previous, identityFile: identityFiles[nextIndex]?.value ?? "" }));
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="truncate text-sm font-semibold">{hostLabel(host)}</h2>
            {host.patterns.some(isWildcardPattern) && <Badge variant="outline">模式</Badge>}
            {hostIssues.length > 0 && (
              <Badge variant={hasError ? "destructive" : "warning"}>{hostIssues.length} 个提示</Badge>
            )}
          </div>
          <p className="text-muted-foreground text-xs">
            第 {host.startLine + 1}–{host.endLine} 行 · {host.directives.length} 条指令
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" disabled={!terminalAlias} onClick={() => setDiagOpen(true)}>
            <Network />
            远程诊断
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!terminalAlias}
            onClick={() => {
              if (!terminalAlias) return;
              void openSshSession(terminalAlias).catch((error) => notifyOperationError("打开终端失败", error));
            }}
          >
            <Terminal />
            打开终端
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={onShowSource}>
            <FileText />
            原文
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={onDuplicate}>
            <Copy />
            复制
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="text-destructive hover:text-destructive"
            onClick={onDelete}
          >
            <Trash2 />
            删除
          </Button>
        </div>
      </div>

      {hostIssues.length > 0 && (
        <Alert variant={hasError ? "destructive" : "warning"}>
          <AlertTriangle />
          <AlertTitle>需要留意</AlertTitle>
          <AlertDescription>
            <ul className="list-disc space-y-1 pl-4">
              {hostIssues.map((issue, index) => (
                <li key={issue.code + "-" + index}>{issue.message}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="别名（Host）" description="多个模式用空格分隔；保存时只改这一行。" className="sm:col-span-2">
          <Input
            value={draft.patterns}
            onChange={(event) => {
              const value = event.target.value;
              setDraft((previous) => ({ ...previous, patterns: value }));
              const patterns = splitPatterns(value);
              if (patterns.length) onChangePatterns(patterns, host.headerLine);
            }}
            onBlur={() => {
              if (!draft.patterns.trim()) {
                setDraft((previous) => ({ ...previous, patterns: host.patterns.join(" ") }));
              }
            }}
            disabled={locked}
            autoComplete="off"
            spellCheck={false}
            className="font-mono"
          />
        </Field>

        <Field label="主机名（HostName）" description="留空时使用别名作为主机名。">
          <Input
            value={draft.hostName}
            onChange={(event) => update("hostName", event.target.value)}
            disabled={locked}
            placeholder={host.patterns[0] ?? ""}
            autoComplete="off"
            spellCheck={false}
            className="font-mono"
          />
        </Field>

        <Field label="用户（User）" description="留空时使用 SSH 默认或当前 Windows 用户。">
          <Input
            value={draft.user}
            onChange={(event) => update("user", event.target.value)}
            disabled={locked}
            placeholder="root"
            autoComplete="off"
            spellCheck={false}
            className="font-mono"
          />
        </Field>

        <Field
          label="端口（Port）"
          description="留空时使用 22。"
          error={portInvalid ? "端口必须是 1–65535 的整数。" : undefined}
        >
          <Input
            value={draft.port}
            onChange={(event) => update("port", event.target.value)}
            disabled={locked}
            placeholder="22"
            inputMode="numeric"
            autoComplete="off"
            className="font-mono"
          />
        </Field>

        <div className="space-y-2">
          {identityCount > 1 && (
            <Select value={String(identityIndex)} onValueChange={selectIdentity} disabled={locked}>
              <SelectTrigger aria-label="选择要编辑的 IdentityFile">
                <SelectValue placeholder="选择 IdentityFile" />
              </SelectTrigger>
              <SelectContent>
                {identityFiles.map((directive, index) => (
                  <SelectItem key={directive.line} value={String(index)}>
                    IdentityFile {index + 1} · {directive.value || "（空）"}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <div className="space-y-2">
            <label className="text-sm font-medium" htmlFor="host-identity-file">
              私钥（IdentityFile）
            </label>
            <div className="flex gap-2">
              <Input
                id="host-identity-file"
                value={draft.identityFile}
                onChange={(event) => update("identityFile", event.target.value)}
                disabled={locked}
                placeholder="~/.ssh/id_ed25519"
                autoComplete="off"
                spellCheck={false}
                className="font-mono"
              />
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-9 w-9 shrink-0"
                aria-label="选择私钥文件"
                disabled={locked}
                onClick={async () => {
                  try {
                    const picked = await open({ title: "选择私钥文件", multiple: false, directory: false });
                    if (typeof picked === "string" && picked) update("identityFile", picked);
                  } catch {
                    // 用户取消或选择器不可用时不打断填写。
                  }
                }}
              >
                <FolderOpen />
              </Button>
            </div>
            <p className="text-muted-foreground text-xs">
              {identityCount > 1
                ? "存在多个 IdentityFile；选择其中一个编辑，其余保持原文。"
                : "可写 ~/.ssh/ 下的文件名或绝对路径。"}
            </p>
          </div>
        </div>

        <Field label="跳板（ProxyJump）" description="可写 user@host 或 user@host:port。">
          <Input
            value={draft.proxyJump}
            onChange={(event) => update("proxyJump", event.target.value)}
            disabled={locked}
            placeholder="bastion"
            autoComplete="off"
            spellCheck={false}
            className="font-mono"
          />
        </Field>
      </div>

      {otherDirectives.length > 0 && (
        <details className="rounded-lg border px-3 py-2">
          <summary className="cursor-pointer text-sm font-medium">
            其他指令 · {otherDirectives.length} 条
            <span className="text-muted-foreground ml-2 font-normal">在原文中编辑</span>
          </summary>
          <dl className="mt-2 space-y-1 font-mono text-xs">
            {otherDirectives.map((directive) => (
              <div key={directive.line + "-" + directive.lowerKey} className="grid grid-cols-[10rem_1fr] gap-2">
                <dt className="text-muted-foreground truncate">{directive.key}</dt>
                <dd className="break-all">{directive.value || "—"}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}

      <DiagnosticsDialog open={diagOpen} onOpenChange={setDiagOpen} alias={terminalAlias ?? ""} />
    </div>
  );
}
