import { formatFileSize } from "@/lib/base64";
import { downloadBytes } from "@/lib/browser-download";
import { copyTextToClipboard, notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import { toast } from "@/lib/toast";
import { isEditableTarget } from "@/lib/editable-target";
import { CartesianChart } from "@/components/charts/CartesianChart";
import { detectOfficeFormatInWorker, fixOfficeFileInWorker, lintOfficeFileInWorker } from "@/lib/office-lint/client";
import { UnifiedFontPicker } from "@/components/office-lint/UnifiedFontPicker";
import { listSystemFonts } from "@/lib/tauri-commands";
import { isTauriRuntime } from "@/lib/tools-constants";
import {
  DEFAULT_UNIFIED_FONTS,
  loadUnifiedFonts,
  saveUnifiedFonts,
  type UnifiedFonts,
} from "@/lib/office-lint/unified-fonts";
import {
  RULE_BY_ID,
  formatFromName,
  rulesForFormat,
  suggestedFixName,
  type LintProgress,
} from "@/lib/office-lint/engine";
import {
  builtinPresets,
  deleteCustomPreset,
  exportPresetsJson,
  importPresetsJson,
  loadCustomPresets,
  presetDisabledIds,
  presetSelectedCount,
  saveCustomPreset,
  type RulePreset,
} from "@/lib/office-lint/presets";
import { buildLintReportMarkdown, issueLocationText } from "@/lib/office-lint/report";
import type {
  FileFormat,
  FixChange,
  LintIssue,
  LintReport,
  RuleCategory,
  Severity,
  StyleCount,
} from "@/lib/office-lint/types";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { useModals } from "@/components/layout/ConfirmProvider";
import { EmptyState } from "@/components/layout/EmptyState";
import { SearchArt } from "@/components/layout/state-art";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Combobox,
  ComboboxAnchor,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
} from "@/components/ui/combobox";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FileDropzone } from "@/components/ui/file-dropzone";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { STATE_COPY } from "@/lib/state-copy";
import {
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  Download,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  FileType,
  Info,
  ListFilter,
  Presentation,
  RefreshCw,
  Trash2,
  TriangleAlert,
  Wand2,
} from "@/components/ui/fluent-icons";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

const STORAGE_KEY = "doc-lint-disabled-rules";
const MAX_FILE_BYTES = 50 * 1024 * 1024;

const ALL_FORMATS = ["xlsx", "pptx", "docx", "pdf"] as const;
const CATEGORY_ORDER: RuleCategory[] = ["format", "content", "suggestion"];

const FORMAT_LABEL: Record<FileFormat, string> = {
  xlsx: "Excel",
  pptx: "PowerPoint",
  docx: "Word",
  pdf: "PDF",
};
const FORMAT_MIME: Record<FileFormat, string> = {
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pdf: "application/pdf",
};
const ACCEPTED_FILES = ".xlsx,.xlsm,.pptx,.pptm,.docx,.docm,.pdf";
const CATEGORY_LABEL: Record<RuleCategory, string> = { format: "格式", content: "内容", suggestion: "建议" };
const SEVERITY_ORDER: Record<Severity, number> = { error: 0, warning: 1, info: 2 };
const ALL_RULE_IDS = Array.from(RULE_BY_ID.keys());

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}
const TONE_CLASS: Record<"error" | "warning" | "info" | "success", string> = {
  error: "text-destructive",
  warning: "text-warning",
  info: "text-muted-foreground",
  success: "text-success",
};
const COLOR_COUNT_RULE_IDS = new Set(["xlsx-color-count", "pptx-color-count", "docx-color-count"]);
const COLOR_LIST_MARKER = "种非中性色：";

export function ColorSwatch({ hex, className }: { hex: string; className?: string }) {
  const color = hex.startsWith("#") ? hex.toUpperCase() : "#" + hex.toUpperCase();
  return (
    <span
      data-color-swatch={color}
      aria-hidden="true"
      className={cn("border-border inline-block size-2.5 shrink-0 rounded-sm border", className)}
      style={{ backgroundColor: color, forcedColorAdjust: "none" }}
    />
  );
}

function ColorTickLabel({ value }: { value: string }) {
  if (!/^#[0-9a-f]{6}$/i.test(value)) return value;
  return (
    <>
      <ColorSwatch hex={value} />
      <span>{value}</span>
    </>
  );
}

function renderIssueMessage(ruleId: string, message: string): ReactNode {
  if (!COLOR_COUNT_RULE_IDS.has(ruleId)) return message;
  const markerIndex = message.indexOf(COLOR_LIST_MARKER);
  if (markerIndex < 0) return message;
  const nodes: ReactNode[] = [message.slice(0, markerIndex + COLOR_LIST_MARKER.length)];
  message
    .slice(markerIndex + COLOR_LIST_MARKER.length)
    .split("、")
    .forEach((item, index) => {
      if (index > 0) nodes.push("、");
      const token = /^([0-9a-fA-F]{6})(?![0-9a-fA-F])/.exec(item);
      if (!token) {
        nodes.push(item);
        return;
      }
      nodes.push(<ColorSwatch key={"swatch-" + index} hex={token[1]!} className="mr-1 align-[-1px]" />, item);
    });
  return nodes;
}

interface LoadedFile {
  name: string;
  bytes: Uint8Array;
  format: FileFormat;
  size: number;
}

interface IssueGroup {
  ruleId: string;
  label: string;
  severity: Severity;
  fixable: boolean;
  issues: LintIssue[];
}

const ALL_PAGE_FILTER = "__all__";

interface PageFilterOption {
  value: string;
  label: string;
}

export function pageFilterOptions(report: LintReport): PageFilterOption[] {
  const options: PageFilterOption[] = [];
  if (report.format === "xlsx") {
    const seen = new Set<string>();
    for (const issue of report.issues) {
      const sheet = issue.location?.sheet;
      if (!sheet || seen.has(sheet)) continue;
      seen.add(sheet);
      options.push({ value: "sheet:" + sheet, label: sheet });
    }
    return options;
  }
  const pages = new Set<number>();
  if (report.format === "pptx") {
    for (const issue of report.issues) {
      const slide = issue.location?.slide;
      if (typeof slide === "number" && Number.isFinite(slide)) pages.add(slide);
    }
  } else if (report.format === "pdf") {
    for (const issue of report.issues) {
      const match = /^page:(\d+)$/.exec(issue.location?.part ?? "");
      if (match) pages.add(Number(match[1]));
    }
  }
  const prefix = report.format === "pptx" ? "slide:" : "pdf:";
  for (const page of Array.from(pages).sort((left, right) => left - right)) {
    options.push({ value: prefix + page, label: "第 " + page + " 页" });
  }
  return options;
}

export function matchesPageFilter(issue: LintIssue, value: string): boolean {
  if (value === ALL_PAGE_FILTER) return true;
  if (value.startsWith("sheet:")) return issue.location?.sheet === value.slice("sheet:".length);
  if (value.startsWith("slide:")) return issue.location?.slide === Number(value.slice("slide:".length));
  if (value.startsWith("pdf:")) {
    const match = /^page:(\d+)$/.exec(issue.location?.part ?? "");
    return match !== null && Number(match[1]) === Number(value.slice("pdf:".length));
  }
  return false;
}

function loadDisabledRules(): Set<string> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

function hasOpenDialog(): boolean {
  return Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]')).some((element) => {
    if (element.closest('[hidden], [inert], [aria-hidden="true"], [data-state="closed"], [data-closed]')) return false;
    const style = getComputedStyle(element);
    return style.display !== "none" && style.visibility !== "hidden" && style.visibility !== "collapse";
  });
}

function severityBadgeVariant(severity: Severity): "destructive" | "warning" | "outline" {
  if (severity === "error") return "destructive";
  if (severity === "warning") return "warning";
  return "outline";
}

function FormatIcon({ format, className }: { format: FileFormat; className?: string }) {
  if (format === "xlsx") return <FileSpreadsheet className={className} aria-hidden="true" />;
  if (format === "docx") return <FileType className={className} aria-hidden="true" />;
  if (format === "pdf") return <FileText className={className} aria-hidden="true" />;
  return <Presentation className={className} aria-hidden="true" />;
}

function SeverityIcon({ severity, className }: { severity: Severity; className?: string }) {
  if (severity === "error")
    return <CircleAlert className={cn("text-destructive size-4 shrink-0", className)} aria-hidden="true" />;
  if (severity === "warning")
    return <TriangleAlert className={cn("text-warning size-4 shrink-0", className)} aria-hidden="true" />;
  return <Info className={cn("text-muted-foreground size-4 shrink-0", className)} aria-hidden="true" />;
}

function StyleDistribution({
  title,
  counts,
  emptyText,
  colorLabels = false,
}: {
  title: string;
  counts: StyleCount[];
  emptyText: string;
  colorLabels?: boolean;
}) {
  return (
    <div className="min-w-0 space-y-1">
      <p className="text-muted-foreground text-[11px] font-medium">{title}</p>
      {counts.length > 0 ? (
        <CartesianChart
          height={140}
          ariaLabel={title}
          data={counts.map((entry) => ({ label: entry.label, count: entry.count }))}
          x={{ key: "label" }}
          y={{ integer: true }}
          series={[{ key: "count", label: "出现次数", kind: "bar" }]}
          renderXTickLabel={colorLabels ? (value) => <ColorTickLabel value={value} /> : undefined}
        />
      ) : (
        <p className="text-muted-foreground text-xs">{emptyText}</p>
      )}
    </div>
  );
}

function SummaryTile({
  label,
  count,
  tone,
  active,
  disabled,
  onClick,
  className,
}: {
  label: string;
  count: number;
  tone: "error" | "warning" | "info" | "success";
  active: boolean;
  disabled: boolean;
  onClick: () => void;
  className?: string;
}) {
  const Icon = tone === "error" ? CircleAlert : tone === "warning" ? TriangleAlert : tone === "success" ? Wand2 : Info;
  return (
    <Button
      type="button"
      variant="outline"
      size="bare"
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex min-w-0 items-center justify-start gap-2 rounded-md px-3 py-2 text-left font-normal disabled:cursor-default",
        active
          ? "border-primary bg-primary/10 hover:bg-primary/10 active:bg-primary/10"
          : "bg-control border-border hover:bg-control-hover",
        className,
      )}
    >
      <Icon className={cn("size-4 shrink-0", disabled ? "text-text-disabled" : TONE_CLASS[tone])} aria-hidden="true" />
      <span className="min-w-0">
        <span className={cn("block text-xs leading-none", disabled ? "text-text-disabled" : "text-muted-foreground")}>
          {label}
        </span>
        <span
          className={cn(
            "mt-1 block font-mono text-2xl leading-none font-semibold tabular-nums",
            disabled && "text-text-disabled",
          )}
        >
          {count}
        </span>
      </span>
    </Button>
  );
}

export default function DocLintPage() {
  const { showConfirm } = useModals();
  const [source, setSource] = useState<LoadedFile | null>(null);
  const [unifiedFonts, setUnifiedFonts] = useState<UnifiedFonts>(loadUnifiedFonts);
  const [installedFontFamilies, setInstalledFontFamilies] = useState<string[]>([]);
  const [disabledIds, setDisabledIds] = useState<Set<string>>(loadDisabledRules);
  const [report, setReport] = useState<LintReport | null>(null);
  const [reportMode, setReportMode] = useState<"original" | "fixed">("original");
  const [originalReport, setOriginalReport] = useState<LintReport | null>(null);
  const [issueQuery, setIssueQuery] = useState("");
  // 规则改动后不打断当前结果，只把它标记为"待重检"，由用户手动重检。
  const [rulesDirty, setRulesDirty] = useState(false);
  const [fixed, setFixed] = useState<{ bytes: Uint8Array; changes: FixChange[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [fixing, setFixing] = useState(false);
  const [error, setError] = useState("");
  const [ruleQuery, setRuleQuery] = useState("");
  const [onlyFixableRules, setOnlyFixableRules] = useState(false);
  const [severityFilter, setSeverityFilter] = useState<Set<Severity>>(new Set());
  const [fixableIssuesOnly, setFixableIssuesOnly] = useState(false);
  const [pageFilter, setPageFilter] = useState(ALL_PAGE_FILTER);
  const [mobileRulesOpen, setMobileRulesOpen] = useState(false);
  const [rulesTab, setRulesTab] = useState<"rules" | "presets">("rules");
  const [customPresets, setCustomPresets] = useState<RulePreset[]>(loadCustomPresets);
  const [presetName, setPresetName] = useState("");
  const [pendingFix, setPendingFix] = useState<{ bytes: Uint8Array; changes: FixChange[]; ids: string[] } | null>(null);
  const [progress, setProgress] = useState<LintProgress | null>(null);
  const revision = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  // 仅在“Ctrl+O 已确认 → 同一文件选择器确实选回文件”这一条链路内有效；选择器取消或拖拽/粘贴都不沿用。
  const replaceConfirmedRef = useRef(false);
  const pickerSelectionRef = useRef(false);
  const mainDropzoneRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(Array.from(disabledIds)));
    } catch {
      /* ignore */
    }
  }, [disabledIds]);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let cancelled = false;
    // 同步抛错（mock 或 invoke 同步异常）与异步拒绝走同一条降级路径：保持默认选项并忽略错误。
    void Promise.resolve()
      .then(() => listSystemFonts())
      .then((fonts) => {
        if (cancelled) return;
        const families: string[] = [];
        const seen = new Set<string>();
        for (const font of fonts) {
          const family = (font.family || font.name.split("·")[0] || font.name).trim();
          if (!family) continue;
          const key = family.toLowerCase();
          if (seen.has(key)) continue;
          seen.add(key);
          families.push(family);
        }
        setInstalledFontFamilies(families);
      })
      .catch(() => {
        /* ignore */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(
    () => () => {
      revision.current += 1;
      abortRef.current?.abort();
    },
    [],
  );

  useEffect(() => {
    const node = mainDropzoneRef.current;
    if (!node) return;
    // 原生 change 只来自文件选择器；拖拽与粘贴走 SDK 的 drop/paste 路径，不触发 change。
    const handleChange = () => {
      pickerSelectionRef.current = true;
      queueMicrotask(() => {
        // 变更事件没有走到 onFiles（文件类型被拒绝等）时，不保留 Ctrl+O 的预确认。
        if (pickerSelectionRef.current) replaceConfirmedRef.current = false;
        pickerSelectionRef.current = false;
      });
    };
    // 系统选择器被取消时不触发 change，必须在这里清掉预先确认的状态。
    const handleCancel = () => {
      replaceConfirmedRef.current = false;
    };
    node.addEventListener("change", handleChange, true);
    node.addEventListener("cancel", handleCancel, true);
    return () => {
      node.removeEventListener("change", handleChange, true);
      node.removeEventListener("cancel", handleCancel, true);
    };
  }, []);

  const selectedIdsFor = useCallback(
    (format: FileFormat) =>
      rulesForFormat(format)
        .filter((rule) => !disabledIds.has(rule.id))
        .map((rule) => rule.id),
    [disabledIds],
  );

  const runLint = useCallback(
    async (target: { name: string; bytes: Uint8Array }, ids: string[], mode: "original" | "fixed") => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const ticket = ++revision.current;
      setBusy(true);
      setError("");
      setProgress({ phase: "parse", completed: 0, total: 1, label: "解析文件" });
      try {
        const next = await lintOfficeFileInWorker(target.bytes, target.name, ids, {
          signal: controller.signal,
          onProgress: setProgress,
          fonts: unifiedFonts,
        });
        if (ticket !== revision.current) return;
        setReport(next);
        setReportMode(mode);
        setRulesDirty(false);
        setPageFilter((current) =>
          current === ALL_PAGE_FILTER || pageFilterOptions(next).some((option) => option.value === current)
            ? current
            : ALL_PAGE_FILTER,
        );
      } catch (caught) {
        if (ticket !== revision.current) return;
        if (isAbortError(caught)) {
          // 取消不丢弃上一次的完整结果。
          toast.info("已取消检查");
        } else {
          setError(caught instanceof Error ? caught.message : String(caught));
        }
      } finally {
        if (ticket === revision.current) {
          setBusy(false);
          setProgress(null);
        }
      }
    },
    [unifiedFonts],
  );

  const cancelRun = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const handleFiles = useCallback(
    async (files: File[]) => {
      const file = files[0];
      if (!file) return;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const ticket = ++revision.current;
      // 旧一轮检查/修复已被取消，它不会再清忙碌状态，这里负责复位。
      setBusy(false);
      setFixing(false);
      setProgress(null);
      const stale = () => ticket !== revision.current || controller.signal.aborted;
      if (file.size > MAX_FILE_BYTES) {
        setError("文件超过 50 MB，请先压缩或拆分后再检查。");
        return;
      }
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (stale()) return;
        const format =
          formatFromName(file.name) ??
          (await detectOfficeFormatInWorker(bytes, file.name, { signal: controller.signal }));
        if (stale()) return;
        if (!format) {
          setError("仅支持 .xlsx / .xlsm / .pptx / .pptm / .docx / .docm / .pdf 文件。");
          return;
        }
        if (!bytes.length) {
          setError("文件内容为空。");
          return;
        }
        const loaded: LoadedFile = { name: file.name, bytes, format, size: file.size };
        replaceConfirmedRef.current = false;
        setSource(loaded);
        setFixed(null);
        setReport(null);
        setOriginalReport(null);
        setReportMode("original");
        setSeverityFilter(new Set());
        setFixableIssuesOnly(false);
        setPageFilter(ALL_PAGE_FILTER);
        setIssueQuery("");
        setMobileRulesOpen(false);
        setRulesDirty(false);
        await runLint(loaded, selectedIdsFor(format), "original");
      } catch (caught) {
        if (stale()) return;
        notifyOperationError("读取文件失败", caught);
        setError(caught instanceof Error ? caught.message : String(caught));
      }
    },
    [runLint, selectedIdsFor],
  );

  const reset = useCallback(() => {
    revision.current += 1;
    abortRef.current?.abort();
    setSource(null);
    setReport(null);
    setOriginalReport(null);
    setReportMode("original");
    setFixed(null);
    setError("");
    setBusy(false);
    setFixing(false);
    setSeverityFilter(new Set());
    setFixableIssuesOnly(false);
    setPageFilter(ALL_PAGE_FILTER);
    setIssueQuery("");
    setMobileRulesOpen(false);
    setRulesDirty(false);
    replaceConfirmedRef.current = false;
  }, []);

  const confirmDiscard = useCallback(
    async (target: "remove" | "replace") => {
      if (!report && !fixed) return true;
      return showConfirm(
        target === "remove" ? "移除文件" : "更换文件",
        target === "remove"
          ? "当前检测报告与已生成的修复副本会被丢弃，原文件不受影响。"
          : "更换文件会丢弃当前检测报告与已生成的修复副本，原文件不受影响。",
        { danger: true, confirmText: target === "remove" ? "移除" : "更换文件" },
      );
    },
    [fixed, report, showConfirm],
  );

  const requestReset = useCallback(async () => {
    if (!(await confirmDiscard("remove"))) return;
    reset();
  }, [confirmDiscard, reset]);

  const requestReplace = useCallback(
    async (files: File[]) => {
      if (!(await confirmDiscard("replace"))) return;
      await handleFiles(files);
    },
    [confirmDiscard, handleFiles],
  );

  const changeUnifiedFont = useCallback(
    (slot: keyof UnifiedFonts, value: string) => {
      const next = saveUnifiedFonts(slot === "latin" ? { latin: value } : { cjk: value });
      if (next.latin === unifiedFonts.latin && next.cjk === unifiedFonts.cjk) return;
      setUnifiedFonts(next);
      if (source) setRulesDirty(true);
    },
    [source, unifiedFonts],
  );

  const commitDisabled = useCallback(
    (next: Set<string>) => {
      if (next.size === disabledIds.size && Array.from(next).every((id) => disabledIds.has(id))) return;
      setDisabledIds(next);
      if (source) setRulesDirty(true);
    },
    [disabledIds, source],
  );

  const toggleRule = useCallback(
    (id: string) => {
      const next = new Set(disabledIds);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      commitDisabled(next);
    },
    [commitDisabled, disabledIds],
  );

  const setRulesEnabled = useCallback(
    (rules: Array<{ id: string }>, enabled: boolean) => {
      const next = new Set(disabledIds);
      for (const rule of rules) {
        if (enabled) next.delete(rule.id);
        else next.add(rule.id);
      }
      commitDisabled(next);
    },
    [commitDisabled, disabledIds],
  );

  const rerun = useCallback(() => {
    if (!source) return;
    const target = fixed ? { name: suggestedFixName(source.name), bytes: fixed.bytes } : source;
    void runLint(target, selectedIdsFor(source.format), fixed ? "fixed" : "original");
  }, [fixed, runLint, selectedIdsFor, source]);

  const selectedIds = source ? selectedIdsFor(source.format) : [];
  const totalRules = source ? rulesForFormat(source.format).length : RULE_BY_ID.size;
  const canFix = !!report && report.fixableCount > 0 && !busy && !fixing;
  // 检测或修复进行中锁定规则，避免改到一半被下一轮覆盖。
  const rulesLocked = busy || fixing;

  const displayedFormats: FileFormat[] = source ? [source.format] : [...ALL_FORMATS];
  const formatRuleSets = displayedFormats.map((format) => ({ format, rules: rulesForFormat(format) }));
  const scopeRules = formatRuleSets.flatMap((entry) => entry.rules);
  const scopeTotal = scopeRules.length;
  const scopeSelected = scopeRules.filter((rule) => !disabledIds.has(rule.id)).length;
  const scopeFixable = scopeRules.filter((rule) => rule.fixable).length;

  const normalizedQuery = ruleQuery.trim().toLowerCase();
  const matchesRule = (rule: { id: string; label: string; description: string; fixable: boolean }) => {
    if (onlyFixableRules && !rule.fixable) return false;
    if (!normalizedQuery) return true;
    return (rule.label + " " + rule.description + " " + rule.id).toLowerCase().includes(normalizedQuery);
  };
  const ruleSections = formatRuleSets
    .map((entry) => ({ format: entry.format, rules: entry.rules.filter(matchesRule) }))
    .filter((entry) => entry.rules.length > 0);
  const visibleRuleCount = ruleSections.reduce((total, entry) => total + entry.rules.length, 0);

  const issueStats = new Map<string, { count: number; severity: Severity }>();
  const reportIssues = report?.issues ?? [];
  for (const issue of reportIssues) {
    const current = issueStats.get(issue.ruleId);
    if (!current) issueStats.set(issue.ruleId, { count: 1, severity: issue.severity });
    else {
      current.count += 1;
      if (SEVERITY_ORDER[issue.severity] < SEVERITY_ORDER[current.severity]) current.severity = issue.severity;
    }
  }

  const normalizedIssueQuery = issueQuery.trim().toLowerCase();
  const matchesIssueQuery = (issue: LintIssue) => {
    if (!normalizedIssueQuery) return true;
    const rule = RULE_BY_ID.get(issue.ruleId);
    return [issue.message, issueLocationText(issue), rule?.label ?? issue.ruleId, issue.ruleId]
      .join("\n")
      .toLowerCase()
      .includes(normalizedIssueQuery);
  };
  const reportPageOptions = report ? pageFilterOptions(report) : [];
  const selectedPageFilter = reportPageOptions.some((option) => option.value === pageFilter)
    ? pageFilter
    : ALL_PAGE_FILTER;
  const filteredIssues = reportIssues.filter(
    (issue) =>
      (severityFilter.size === 0 || severityFilter.has(issue.severity)) &&
      (!fixableIssuesOnly || RULE_BY_ID.get(issue.ruleId)?.fixable === true) &&
      matchesIssueQuery(issue) &&
      matchesPageFilter(issue, selectedPageFilter),
  );
  const groupMap = new Map<string, IssueGroup>();
  for (const issue of filteredIssues) {
    const rule = RULE_BY_ID.get(issue.ruleId);
    const existing = groupMap.get(issue.ruleId);
    if (existing) {
      existing.issues.push(issue);
      if (SEVERITY_ORDER[issue.severity] < SEVERITY_ORDER[existing.severity]) existing.severity = issue.severity;
    } else {
      groupMap.set(issue.ruleId, {
        ruleId: issue.ruleId,
        label: rule?.label ?? issue.ruleId,
        severity: issue.severity,
        fixable: rule?.fixable ?? false,
        issues: [issue],
      });
    }
  }
  const issueGroups = Array.from(groupMap.values()).sort(
    (left, right) =>
      SEVERITY_ORDER[left.severity] - SEVERITY_ORDER[right.severity] || right.issues.length - left.issues.length,
  );
  const activeFilters =
    severityFilter.size > 0 ||
    fixableIssuesOnly ||
    normalizedIssueQuery.length > 0 ||
    selectedPageFilter !== ALL_PAGE_FILTER;
  const remainingIssues = report ? report.counts.error + report.counts.warning + report.counts.info : 0;
  const progressPercent =
    progress && progress.total > 0 ? Math.round((progress.completed / progress.total) * 100) : null;
  const progressText = progress?.label
    ? progress.label + " · " + progress.completed + "/" + progress.total
    : "正在准备…";
  const pendingChanges = pendingFix
    ? pendingFix.changes.filter((change) => !change.message.startsWith("修复失败"))
    : [];
  const pendingRuleIds = Array.from(new Set(pendingChanges.map((change) => change.ruleId)));

  const toggleSeverity = useCallback((severity: Severity) => {
    setSeverityFilter((current) => {
      const next = new Set(current);
      if (next.has(severity)) next.delete(severity);
      else next.add(severity);
      return next;
    });
  }, []);

  const clearIssueFilters = useCallback(() => {
    setSeverityFilter(new Set());
    setFixableIssuesOnly(false);
    setPageFilter(ALL_PAGE_FILTER);
    setIssueQuery("");
  }, []);

  const copyIssueLocation = useCallback((issue: LintIssue) => {
    const text = issueLocationText(issue);
    if (!text) return;
    void copyTextToClipboard(text, { successMessage: "已复制位置" });
  }, []);

  const scopeRuleList = () => (source ? [source.format] : [...ALL_FORMATS]).flatMap((format) => rulesForFormat(format));

  const selectAllRules = () => {
    const next = new Set(disabledIds);
    for (const rule of scopeRuleList()) next.delete(rule.id);
    commitDisabled(next);
  };

  const clearAllRules = () => {
    const next = new Set(disabledIds);
    for (const rule of scopeRuleList()) next.add(rule.id);
    commitDisabled(next);
  };

  const useDefaultsRules = () => {
    const next = new Set(disabledIds);
    for (const rule of scopeRuleList()) {
      if (rule.defaultOn) next.delete(rule.id);
      else next.add(rule.id);
    }
    commitDisabled(next);
  };

  const exportReport = useCallback(() => {
    if (!source || !report) return;
    const dot = source.name.lastIndexOf(".");
    const base = dot > 0 ? source.name.slice(0, dot) : source.name;
    const markdown = buildLintReportMarkdown(report, {
      fixedName: fixed ? suggestedFixName(source.name) : undefined,
      changes: fixed?.changes,
    });
    void downloadBytes(new TextEncoder().encode(markdown), "text/markdown", base + "-lint-report.md");
  }, [fixed, report, source]);

  const downloadFixed = useCallback(() => {
    if (!source || !fixed) return;
    void downloadBytes(fixed.bytes, FORMAT_MIME[source.format], suggestedFixName(source.name));
  }, [fixed, source]);

  const prepareFix = useCallback(
    async (ids: string[]) => {
      if (!source) return;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const ticket = ++revision.current;
      setFixing(true);
      setError("");
      setProgress({ phase: "fix", completed: 0, total: 1, label: "准备修复" });
      try {
        const working = fixed ? { bytes: fixed.bytes, name: suggestedFixName(source.name) } : source;
        const result = await fixOfficeFileInWorker(working.bytes, working.name, ids, {
          signal: controller.signal,
          onProgress: setProgress,
          fonts: unifiedFonts,
        });
        if (ticket !== revision.current) return;
        const applied = result.changes.filter((change) => !change.message.startsWith("修复失败"));
        if (applied.length === 0) {
          toast.info("没有可自动修复的问题", "所选规则中当前没有能够安全自动修正的问题。");
          return;
        }
        setPendingFix({ bytes: result.bytes, changes: result.changes, ids });
      } catch (caught) {
        if (ticket !== revision.current) return;
        if (isAbortError(caught)) {
          toast.info("已取消修复");
        } else {
          notifyOperationError("自动修复失败", caught);
          setError(caught instanceof Error ? caught.message : String(caught));
        }
      } finally {
        if (ticket === revision.current) {
          setFixing(false);
          setProgress(null);
        }
      }
    },
    [fixed, source, unifiedFonts],
  );

  const confirmFix = useCallback(async () => {
    if (!pendingFix || !source) return;
    const applied = pendingFix.changes.filter((change) => !change.message.startsWith("修复失败")).length;
    if (!fixed && report) setOriginalReport(report);
    setFixed({ bytes: pendingFix.bytes, changes: pendingFix.changes });
    setPendingFix(null);
    const ids = rulesForFormat(source.format)
      .filter((rule) => !disabledIds.has(rule.id))
      .map((rule) => rule.id);
    await runLint({ name: suggestedFixName(source.name), bytes: pendingFix.bytes }, ids, "fixed");
    notifyOperationSuccess("已生成修复副本", applied + " 项修改，原文件保持不变");
  }, [disabledIds, fixed, pendingFix, report, runLint, source]);

  const applyFixes = useCallback(() => {
    if (!source) return;
    void prepareFix(selectedIdsFor(source.format));
  }, [prepareFix, selectedIdsFor, source]);

  const openFilePicker = useCallback(() => {
    mainDropzoneRef.current?.querySelector<HTMLInputElement>('input[type="file"]')?.click();
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat) return;
      if (!event.ctrlKey || event.altKey || event.metaKey) return;
      if (isEditableTarget(event.target)) return;
      if (hasOpenDialog() || pendingFix !== null) return;
      const key = event.key.toLowerCase();
      if (key === "enter" && !event.shiftKey) {
        if (!source || busy || fixing) return;
        event.preventDefault();
        rerun();
        return;
      }
      if (key === "f" && event.shiftKey) {
        if (!canFix) return;
        event.preventDefault();
        void applyFixes();
        return;
      }
      if (key === "o" && !event.shiftKey) {
        if (busy || fixing) return;
        event.preventDefault();
        if (!source) {
          openFilePicker();
          return;
        }
        void (async () => {
          if (!(await confirmDiscard("replace"))) return;
          replaceConfirmedRef.current = true;
          openFilePicker();
        })();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [applyFixes, busy, canFix, confirmDiscard, fixing, openFilePicker, pendingFix, rerun, source]);

  const ruleControls = (
    <div className="space-y-2">
      <div className="space-y-2 border-b pb-2">
        <p className="text-xs font-medium">统一字体</p>
        {source?.format === "xlsx" ? (
          <UnifiedFontPicker
            label="统一字体"
            value={unifiedFonts.cjk}
            installedFamilies={installedFontFamilies}
            defaults={[DEFAULT_UNIFIED_FONTS.cjk]}
            disabled={rulesLocked}
            onChange={(value) => changeUnifiedFont("cjk", value)}
          />
        ) : (
          <>
            <UnifiedFontPicker
              label="西文字体"
              value={unifiedFonts.latin}
              installedFamilies={installedFontFamilies}
              defaults={[DEFAULT_UNIFIED_FONTS.latin]}
              disabled={rulesLocked}
              onChange={(value) => changeUnifiedFont("latin", value)}
            />
            <UnifiedFontPicker
              label="CJK 字体"
              value={unifiedFonts.cjk}
              installedFamilies={installedFontFamilies}
              defaults={[DEFAULT_UNIFIED_FONTS.cjk]}
              disabled={rulesLocked}
              onChange={(value) => changeUnifiedFont("cjk", value)}
            />
          </>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <Button variant="outline" size="sm" disabled={rulesLocked} onClick={selectAllRules} tooltip="全选当前范围">
          全选
        </Button>
        <Button variant="outline" size="sm" disabled={rulesLocked} onClick={clearAllRules} tooltip="清空当前范围">
          清空
        </Button>
        <Button variant="ghost" size="sm" disabled={rulesLocked} onClick={useDefaultsRules} tooltip="按默认规则集恢复">
          默认
        </Button>
      </div>
      <Input
        value={ruleQuery}
        onChange={(event) => setRuleQuery(event.target.value)}
        placeholder="搜索规则"
        aria-label="筛选规则"
        className="h-8 text-xs"
      />
      <label className="flex cursor-pointer items-center gap-2 text-[11px]">
        <Checkbox
          className="size-4"
          checked={onlyFixableRules}
          onCheckedChange={(value) => setOnlyFixableRules(value === true)}
          aria-label="仅显示可修复规则"
        />
        仅显示可修复规则
      </label>
    </div>
  );

  const rulesBody = (
    <div className="space-y-3">
      {visibleRuleCount === 0 && (
        <EmptyState
          className="py-6"
          illustration={<SearchArt className="w-[132px]" />}
          title={STATE_COPY["no-results"].title}
          description="搜索词与「仅可修复」条件排除了全部规则。"
          quote={STATE_COPY["no-results"].quote}
          quoteBy={STATE_COPY["no-results"].quoteBy}
          action={
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setRuleQuery("");
                setOnlyFixableRules(false);
              }}
            >
              {STATE_COPY["no-results"].action}
            </Button>
          }
        />
      )}
      {ruleSections.map(({ format, rules }) => {
        const enabled = rules.filter((rule) => !disabledIds.has(rule.id)).length;
        return (
          <section key={format} className="space-y-1.5">
            <div className="flex items-center gap-2 border-b pb-1">
              <FormatIcon format={format} className="text-muted-foreground size-4" />
              <span className="text-xs font-semibold">{FORMAT_LABEL[format]}</span>
              <span className="text-muted-foreground text-[11px]">
                {enabled}/{rules.length}
              </span>
            </div>
            {CATEGORY_ORDER.map((category) => {
              const categoryRules = rules.filter((rule) => rule.category === category);
              if (categoryRules.length === 0) return null;
              const categoryEnabled = categoryRules.filter((rule) => !disabledIds.has(rule.id)).length;
              const checked: boolean | "indeterminate" =
                categoryEnabled === 0 ? false : categoryEnabled === categoryRules.length ? true : "indeterminate";
              return (
                <div key={category}>
                  <div className="flex items-center gap-2 px-1 py-1">
                    <Checkbox
                      className="size-4"
                      checked={checked}
                      disabled={rulesLocked}
                      onCheckedChange={(value) => setRulesEnabled(categoryRules, value === true)}
                      aria-label={CATEGORY_LABEL[category] + "全选"}
                    />
                    <span className="text-muted-foreground text-[11px] font-medium">{CATEGORY_LABEL[category]}</span>
                    <span className="text-muted-foreground/70 text-[10px]">
                      {categoryEnabled}/{categoryRules.length}
                    </span>
                  </div>
                  <div className="space-y-0.5">
                    {categoryRules.map((rule) => {
                      const stats = issueStats.get(rule.id);
                      return (
                        <label
                          key={rule.id}
                          className="hover:bg-muted/40 flex cursor-pointer items-start gap-2 rounded-md px-1.5 py-1"
                        >
                          <Checkbox
                            className="mt-0.5 size-4"
                            checked={!disabledIds.has(rule.id)}
                            disabled={rulesLocked}
                            onCheckedChange={() => toggleRule(rule.id)}
                            aria-label={rule.label}
                          />
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-1.5">
                              <span className="truncate text-xs font-medium" title={rule.description}>
                                {rule.label}
                              </span>
                              {stats && (
                                <Badge
                                  variant={severityBadgeVariant(stats.severity)}
                                  className="shrink-0 px-1 py-0 text-[10px]"
                                >
                                  {stats.count}
                                </Badge>
                              )}
                              {rule.fixable && <Wand2 className="text-success size-3 shrink-0" aria-label="可修复" />}
                            </span>
                            <span className="text-muted-foreground block truncate text-[11px]">{rule.description}</span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </section>
        );
      })}
      <p className="text-muted-foreground border-t pt-2 text-[11px] leading-relaxed">
        语义一致性、日语敬语、结论概括、Z 法则等需要人工或 AI 判断的项目不在本地规则内。
      </p>
    </div>
  );

  const allPresets = [...builtinPresets(), ...customPresets];
  const isPresetActive = (preset: RulePreset) => {
    const presetDisabled = presetDisabledIds(preset, ALL_RULE_IDS);
    return presetDisabled.size === disabledIds.size && Array.from(presetDisabled).every((id) => disabledIds.has(id));
  };
  const applyPreset = (preset: RulePreset) => {
    commitDisabled(presetDisabledIds(preset, ALL_RULE_IDS));
    setRulesTab("rules");
    toast.success("已应用预设", preset.name);
  };
  const saveCurrentPreset = () => {
    try {
      saveCustomPreset(
        presetName,
        ALL_RULE_IDS.filter((id) => !disabledIds.has(id)),
      );
      setCustomPresets(loadCustomPresets());
      setPresetName("");
      toast.success("已保存预设", "可在预设页签中随时应用。");
    } catch (caught) {
      toast.error("保存预设失败", caught instanceof Error ? caught.message : String(caught));
    }
  };
  const removePreset = (id: string) => {
    if (!deleteCustomPreset(id)) return;
    setCustomPresets(loadCustomPresets());
    toast.info("已删除预设");
  };
  const exportPresets = () => {
    if (customPresets.length === 0) return;
    void downloadBytes(new TextEncoder().encode(exportPresetsJson()), "application/json", "doc-lint-presets.json");
  };
  const importPresetsFile = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    try {
      const text = new TextDecoder().decode(new Uint8Array(await file.arrayBuffer()));
      const result = importPresetsJson(text);
      setCustomPresets(loadCustomPresets());
      toast.success("已导入 " + result.imported + " 个预设，跳过 " + result.skipped + " 个");
    } catch (caught) {
      toast.error("导入预设失败", caught instanceof Error ? caught.message : String(caught));
    }
  };

  const presetsBody = (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" disabled={customPresets.length === 0} onClick={exportPresets}>
          导出预设
        </Button>
        <FileDropzone
          variant="button"
          label="导入预设"
          inputLabel="导入预设"
          accept=".json,application/json"
          onFiles={(files) => void importPresetsFile(files)}
        />
      </div>
      <p className="text-muted-foreground text-[11px]">应用预设会覆盖当前勾选；按新规则重检后才会更新结果。</p>
      {allPresets.map((preset) => {
        const active = isPresetActive(preset);
        const count = presetSelectedCount(preset, ALL_RULE_IDS);
        return (
          <div key={preset.id} className={cn("rounded-md border p-2", active && "border-primary/60 bg-primary/5")}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-medium">{preset.name}</p>
                <p className="text-muted-foreground text-[11px] leading-snug">{preset.description}</p>
              </div>
              <Button
                size="sm"
                variant={active ? "secondary" : "outline"}
                className="shrink-0"
                disabled={active || rulesLocked}
                onClick={() => applyPreset(preset)}
              >
                {active ? "当前" : "应用"}
              </Button>
            </div>
            <div className="mt-1 flex items-center gap-2">
              <span className="text-muted-foreground text-[10px]">{count} 条规则</span>
              {preset.builtin ? (
                <Badge variant="outline" className="px-1 py-0 text-[10px]">
                  内置
                </Badge>
              ) : (
                <Button
                  variant="ghost"
                  size="sm"
                  className="ml-auto text-[10px]"
                  onClick={() => removePreset(preset.id)}
                >
                  删除
                </Button>
              )}
            </div>
          </div>
        );
      })}
      <div className="space-y-1.5 border-t pt-2">
        <p className="text-xs font-medium">保存当前规则为预设</p>
        <div className="flex gap-2">
          <Input
            value={presetName}
            onChange={(event) => setPresetName(event.target.value)}
            placeholder="预设名称"
            aria-label="预设名称"
            className="h-8 text-xs"
          />
          <Button size="sm" disabled={!presetName.trim()} onClick={saveCurrentPreset}>
            保存
          </Button>
        </div>
      </div>
    </div>
  );

  const rulesPanelContent = (
    <Tabs
      value={rulesTab}
      onValueChange={(value) => setRulesTab(value === "presets" ? "presets" : "rules")}
      className="flex min-h-0 flex-1 flex-col"
    >
      <div className="shrink-0 space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="text-sm font-semibold">检查规则</div>
            <p className="text-muted-foreground mt-0.5 text-[11px]">
              {scopeSelected}/{scopeTotal} 生效 · 可修复 {scopeFixable}
              {rulesDirty && source ? " · 待重检" : ""}
            </p>
          </div>
          <TabsList className="shrink-0">
            <TabsTrigger value="rules" className="px-2 py-1 text-xs">
              规则
            </TabsTrigger>
            <TabsTrigger value="presets" className="px-2 py-1 text-xs">
              预设
            </TabsTrigger>
          </TabsList>
        </div>
      </div>
      <TabsContent value="rules" className="mt-2 min-h-0 flex-1 space-y-2 overflow-auto pr-1">
        {ruleControls}
        {rulesBody}
      </TabsContent>
      <TabsContent value="presets" className="mt-2 min-h-0 flex-1 overflow-auto pr-1">
        {presetsBody}
      </TabsContent>
    </Tabs>
  );

  const rulesPanel = (
    <Card className="flex max-h-[calc(100dvh-6rem)] flex-col overflow-hidden">
      <CardContent className="flex min-h-0 flex-1 flex-col p-3">{rulesPanelContent}</CardContent>
    </Card>
  );

  return (
    <PageShell wide>
      <ToolPageHead
        title="文档体检"
        help="文件在本地解析，不会上传；自动修复生成副本，原文件不变。检查结果为启发式判断，修复前请确认规则含义。"
        actions={
          <Sheet open={mobileRulesOpen} onOpenChange={setMobileRulesOpen}>
            <SheetTrigger asChild>
              <Button variant="outline" size="sm" className="lg:hidden">
                <ListFilter className="size-4" aria-hidden="true" />
                规则 {scopeSelected}/{scopeTotal}
              </Button>
            </SheetTrigger>
            <SheetContent side="right" className="flex w-[92vw] max-w-md flex-col p-0">
              <SheetHeader className="border-b p-4 pr-10">
                <SheetTitle className="text-base">检查规则</SheetTitle>
              </SheetHeader>
              <div className="flex min-h-0 flex-1 flex-col p-4">{rulesPanelContent}</div>
            </SheetContent>
          </Sheet>
        }
      />

      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-3">
          <Card>
            <CardContent className="p-3">
              <div ref={mainDropzoneRef}>
                {source ? (
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="bg-muted text-muted-foreground flex size-11 shrink-0 items-center justify-center rounded-lg">
                      <FormatIcon format={source.format} className="size-5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="max-w-full truncate text-sm font-semibold" title={source.name}>
                          {source.name}
                        </p>
                        <Badge variant="outline">{FORMAT_LABEL[source.format]}</Badge>
                        {fixed && <Badge variant="success">修复副本</Badge>}
                      </div>
                      <p className="text-muted-foreground mt-0.5 text-xs">
                        {formatFileSize(source.size)} · 生效 {selectedIds.length}/{totalRules} 条规则
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <FileDropzone
                        variant="button"
                        label="更换文件"
                        accept={ACCEPTED_FILES}
                        disabled={busy || fixing}
                        onNativePick={() => {
                          replaceConfirmedRef.current = false;
                          openFilePicker();
                        }}
                        onFiles={(files) => {
                          const confirmed = replaceConfirmedRef.current && pickerSelectionRef.current;
                          replaceConfirmedRef.current = false;
                          pickerSelectionRef.current = false;
                          if (confirmed) void handleFiles(files);
                          else void requestReplace(files);
                        }}
                      />
                      <Button variant="outline" size="sm" disabled={busy || fixing} onClick={rerun}>
                        <RefreshCw className={busy ? "size-4 animate-spin" : "size-4"} aria-hidden="true" />
                        {rulesDirty ? "按新规则重检" : "重新检查"}
                      </Button>
                      <Button size="sm" disabled={!canFix} onClick={() => void applyFixes()}>
                        {fixing ? <Spinner className="size-4" /> : <Wand2 className="size-4" aria-hidden="true" />}
                        自动修复{report && report.fixableCount > 0 ? " " + report.fixableCount : ""}
                      </Button>
                      <Button variant="outline" size="sm" disabled={!report || busy || fixing} onClick={exportReport}>
                        <Download className="size-4" aria-hidden="true" />
                        导出报告
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="移除文件"
                        tooltip="移除文件"
                        data-agent-confirm={report || fixed ? "移除当前文件、检测报告与修复副本" : undefined}
                        onClick={() => void requestReset()}
                      >
                        <Trash2 className="size-4" aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col items-center gap-4 px-2 py-8 text-center">
                    <span className="bg-primary/10 text-primary flex size-12 items-center justify-center rounded-full">
                      <FileCheck2 className="size-6" aria-hidden="true" />
                    </span>
                    <p className="text-base font-semibold">拖入文档开始体检</p>
                    <FileDropzone
                      label="选择待检查文件"
                      accept={ACCEPTED_FILES}
                      hint="支持 Word、Excel、PowerPoint、PDF；单文件最大 50 MB。"
                      disabled={busy}
                      className="w-full max-w-xl"
                      onFiles={(files) => void handleFiles(files)}
                    />
                  </div>
                )}
              </div>
              {error && (
                <p role="alert" className="text-destructive mt-3 text-sm">
                  {error}
                </p>
              )}
              {(busy || fixing) && source && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <div className="min-w-0 flex-1 space-y-1">
                    <Progress value={progressPercent} aria-label="正在检查" />
                    <p className="text-muted-foreground text-[11px]">{progressText}</p>
                  </div>
                  <Button variant="outline" size="sm" onClick={cancelRun}>
                    取消
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>

          {source && (
            <Card>
              <CardHeader className="pb-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="text-sm">检查结果</CardTitle>
                  <div className="flex flex-wrap items-center gap-2">
                    {rulesDirty && report && (
                      <span role="status" className="text-warning text-xs">
                        规则已更改，当前结果仍是修改前的规则。
                      </span>
                    )}
                    {report && (
                      <span className="text-muted-foreground text-xs tabular-nums">
                        {report.ruleCount} 条规则 · 用时 {(report.durationMs / 1000).toFixed(2)} 秒
                      </span>
                    )}
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                {!report && busy && (
                  <div className="text-muted-foreground flex items-center gap-2 py-6 text-sm">
                    <Spinner className="size-4" />
                    正在解析并检查…
                  </div>
                )}
                {report && (
                  <>
                    <div className="responsive-metrics gap-2">
                      <div data-tile-group="severity" className="contents">
                        <SummaryTile
                          label="错误"
                          count={report.counts.error}
                          tone="error"
                          active={severityFilter.has("error")}
                          disabled={report.counts.error === 0}
                          onClick={() => toggleSeverity("error")}
                        />
                        <SummaryTile
                          label="警告"
                          count={report.counts.warning}
                          tone="warning"
                          active={severityFilter.has("warning")}
                          disabled={report.counts.warning === 0}
                          onClick={() => toggleSeverity("warning")}
                        />
                        <SummaryTile
                          label="提示"
                          count={report.counts.info}
                          tone="info"
                          active={severityFilter.has("info")}
                          disabled={report.counts.info === 0}
                          onClick={() => toggleSeverity("info")}
                        />
                      </div>
                      <div data-tile-group="fixable" className="contents">
                        <SummaryTile
                          label="可修复"
                          count={report.fixableCount}
                          tone="success"
                          active={fixableIssuesOnly}
                          disabled={report.fixableCount === 0}
                          onClick={() => setFixableIssuesOnly((value) => !value)}
                          className="ml-2"
                        />
                      </div>
                    </div>

                    <div className="rounded-md border p-3">
                      <p className="text-xs font-semibold">概览</p>
                      {report.format === "pdf" ? (
                        <p className="text-muted-foreground mt-1 text-xs">该格式不提供字号/颜色统计</p>
                      ) : (
                        <div className="mt-2 grid gap-3 sm:grid-cols-2">
                          <StyleDistribution
                            title="字号分布"
                            counts={report.styleSummary?.fontSize ?? []}
                            emptyText="未设置显式字号"
                          />
                          <StyleDistribution
                            title="颜色分布"
                            counts={report.styleSummary?.colors ?? []}
                            emptyText="未设置显式颜色"
                            colorLabels
                          />
                        </div>
                      )}
                    </div>

                    {fixed && originalReport && report && reportMode === "fixed" && (
                      <div className="rounded-md border p-3">
                        <p className="text-xs font-semibold">修复前后对比</p>
                        <div className="mt-1 grid gap-1 text-xs sm:grid-cols-2">
                          <p>
                            修复前：共 {originalReport.issues.length} 个问题，错误 {originalReport.counts.error}，警告{" "}
                            {originalReport.counts.warning}，提示 {originalReport.counts.info}
                          </p>
                          <p>
                            修复后：共 {report.issues.length} 个问题，错误 {report.counts.error}，警告{" "}
                            {report.counts.warning}，提示 {report.counts.info}
                          </p>
                        </div>
                      </div>
                    )}

                    {fixed && (
                      <div className="border-success/30 bg-success-surface/60 rounded-md border p-3">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="flex items-start gap-2">
                            <CheckCircle2 className="text-success mt-0.5 size-4 shrink-0" aria-hidden="true" />
                            <div>
                              <p className="text-sm font-medium">已生成修复副本</p>
                              <p className="text-muted-foreground text-xs">
                                {fixed.changes.length} 项修改 · 剩余 {remainingIssues} 个问题 · 原文件保持不变
                              </p>
                            </div>
                          </div>
                          <Button size="sm" onClick={downloadFixed}>
                            <Download className="size-4" aria-hidden="true" />
                            下载修复副本
                          </Button>
                        </div>
                        {fixed.changes.length > 0 && (
                          <details className="mt-2">
                            <summary className="cursor-pointer text-xs font-medium">查看修复明细</summary>
                            <ul className="text-muted-foreground mt-2 space-y-1 text-xs">
                              {fixed.changes.map((change, index) => (
                                <li key={change.ruleId + "-" + index}>
                                  {RULE_BY_ID.get(change.ruleId)?.label ?? change.ruleId}：{change.message}
                                </li>
                              ))}
                            </ul>
                          </details>
                        )}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Input
                          value={issueQuery}
                          onChange={(event) => setIssueQuery(event.target.value)}
                          placeholder="搜索问题"
                          aria-label="搜索问题"
                          className="h-8 w-52 text-xs"
                        />
                        {reportPageOptions.length > 0 && (
                          <Combobox
                            value={selectedPageFilter}
                            itemToLabel={(value) =>
                              reportPageOptions.find((option) => option.value === value)?.label ?? "全部"
                            }
                            onValueChange={(next) => {
                              if (typeof next === "string" && next) setPageFilter(next);
                            }}
                            className="w-36"
                          >
                            <ComboboxAnchor>
                              <ComboboxInput
                                aria-label="按页/工作表筛选"
                                className="h-8 pr-8 text-xs"
                                placeholder="全部"
                              />
                              <ComboboxTrigger aria-label="展开按页/工作表筛选" />
                            </ComboboxAnchor>
                            <ComboboxContent>
                              <ComboboxEmpty>{STATE_COPY["no-results"].title}</ComboboxEmpty>
                              <ComboboxList>
                                <ComboboxItem value={ALL_PAGE_FILTER} label="全部">
                                  全部
                                </ComboboxItem>
                                {reportPageOptions.map((option) => (
                                  <ComboboxItem key={option.value} value={option.value} label={option.label}>
                                    {option.label}
                                  </ComboboxItem>
                                ))}
                              </ComboboxList>
                            </ComboboxContent>
                          </Combobox>
                        )}
                        {activeFilters && (
                          <Button variant="ghost" size="sm" onClick={clearIssueFilters}>
                            清除筛选
                          </Button>
                        )}
                      </div>
                      <span className="text-muted-foreground text-xs">
                        显示 {filteredIssues.length}/{report.issues.length} 个问题
                      </span>
                    </div>

                    {filteredIssues.length === 0 ? (
                      report.issues.length === 0 ? (
                        <div className="flex items-center gap-3 rounded-md border border-dashed p-4">
                          <span className="text-success bg-success-surface flex size-8 shrink-0 items-center justify-center rounded-full">
                            <CheckCircle2 className="size-4" aria-hidden="true" />
                          </span>
                          <p className="text-sm font-medium">未发现所选规则的问题</p>
                        </div>
                      ) : (
                        <EmptyState
                          className="py-6"
                          illustration={<SearchArt className="w-[160px]" />}
                          title={STATE_COPY["no-results"].title}
                          description="当前搜索、严重级别与可修复筛选下没有留下问题。"
                          quote={STATE_COPY["no-results"].quote}
                          quoteBy={STATE_COPY["no-results"].quoteBy}
                          action={
                            <Button type="button" size="sm" variant="outline" onClick={clearIssueFilters}>
                              {STATE_COPY["no-results"].action}
                            </Button>
                          }
                        />
                      )
                    ) : (
                      <div className="space-y-1.5">
                        {issueGroups.map((group) => (
                          <Collapsible
                            key={group.ruleId}
                            defaultOpen={group.severity === "error" || issueGroups.length <= 5}
                          >
                            <div className="overflow-hidden rounded-md border">
                              <div className="flex items-center gap-1">
                                <CollapsibleTrigger className="hover:bg-muted/40 group flex min-w-0 flex-1 items-center gap-2 px-3 py-2 text-left transition-colors">
                                  <SeverityIcon severity={group.severity} />
                                  <span className="text-xs font-medium">{group.label}</span>
                                  <Badge
                                    variant={severityBadgeVariant(group.severity)}
                                    className="px-1 py-0 text-[10px]"
                                  >
                                    {group.issues.length}
                                  </Badge>
                                  {group.fixable && (
                                    <Badge variant="success" className="px-1 py-0 text-[10px]">
                                      可修复
                                    </Badge>
                                  )}
                                  <ChevronDown className="text-muted-foreground ml-auto size-4 transition-transform group-data-[open]:rotate-180" />
                                </CollapsibleTrigger>
                                {group.fixable && (
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    className="mr-1 shrink-0"
                                    disabled={busy || fixing}
                                    aria-label={"只修复规则 " + group.label}
                                    onClick={() => void prepareFix([group.ruleId])}
                                  >
                                    <Wand2 className="size-3.5" aria-hidden="true" />
                                    修复
                                  </Button>
                                )}
                              </div>
                              <CollapsibleContent>
                                <ul className="border-t">
                                  {group.issues.map((issue, index) => (
                                    <li
                                      key={group.ruleId + "-" + index}
                                      className="flex items-start gap-2 px-3 py-2 text-xs"
                                    >
                                      {issueLocationText(issue) && (
                                        <Badge
                                          variant="outline"
                                          className="mt-0.5 shrink-0 px-1 py-0 text-[10px] font-normal"
                                        >
                                          {issueLocationText(issue)}
                                        </Badge>
                                      )}
                                      <div className="min-w-0 flex-1">
                                        <p className="leading-relaxed">
                                          {renderIssueMessage(issue.ruleId, issue.message)}
                                        </p>
                                        {issue.detail && (
                                          <pre className="bg-muted/50 mt-1 max-h-28 overflow-auto rounded px-2 py-1 font-mono text-[11px] leading-relaxed break-all whitespace-pre-wrap">
                                            {issue.detail}
                                          </pre>
                                        )}
                                      </div>
                                      {issueLocationText(issue) && (
                                        <Button
                                          variant="ghost"
                                          size="sm"
                                          className="h-auto shrink-0 px-1.5 py-0.5 text-[10px]"
                                          onClick={() => copyIssueLocation(issue)}
                                        >
                                          复制位置
                                        </Button>
                                      )}
                                    </li>
                                  ))}
                                </ul>
                              </CollapsibleContent>
                            </div>
                          </Collapsible>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </CardContent>
            </Card>
          )}
        </div>

        <aside className="hidden min-w-0 lg:block">
          <div className="sticky top-3">{rulesPanel}</div>
        </aside>
      </div>

      <Dialog
        open={pendingFix !== null}
        onOpenChange={(open) => {
          if (!open) setPendingFix(null);
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>确认自动修复</DialogTitle>
            <DialogDescription>生成副本，原文件保持不变。</DialogDescription>
          </DialogHeader>
          {pendingFix && (
            <DialogBody className="space-y-3">
              <p className="text-muted-foreground text-xs">
                将修改 {pendingRuleIds.length} 条规则、{pendingChanges.length} 项内容
              </p>
              <ul className="space-y-1.5">
                {pendingRuleIds.map((id) => {
                  const rule = RULE_BY_ID.get(id);
                  const count = pendingChanges.filter((change) => change.ruleId === id).length;
                  const issues = reportIssues.filter((issue) => issue.ruleId === id);
                  const locations = issues.slice(0, 3).map(issueLocationText).filter(Boolean);
                  return (
                    <li key={id} className="rounded-md border px-2 py-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium">{rule?.label ?? id}</span>
                        <Badge variant="outline" className="px-1 py-0 text-[10px]">
                          {count} 项
                        </Badge>
                      </div>
                      {locations.length > 0 && (
                        <p className="text-muted-foreground mt-0.5 text-[11px]">
                          {locations.join("、")}
                          {issues.length > 3 ? " 等 " + issues.length + " 处" : ""}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
              <details className="rounded-md border px-2 py-1.5">
                <summary className="cursor-pointer text-xs font-medium">修复明细</summary>
                <ul className="text-muted-foreground mt-1 max-h-48 space-y-1 overflow-auto text-[11px]">
                  {pendingFix.changes.map((change, index) => (
                    <li key={change.ruleId + "-" + index}>
                      {RULE_BY_ID.get(change.ruleId)?.label ?? change.ruleId}：{change.message}
                    </li>
                  ))}
                </ul>
              </details>
            </DialogBody>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setPendingFix(null)}>
              取消
            </Button>
            <Button onClick={() => void confirmFix()}>生成修复副本</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageShell>
  );
}
