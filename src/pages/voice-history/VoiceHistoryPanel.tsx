import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useModals } from "@/components/layout/ConfirmProvider";
import { EmptyState } from "@/components/layout/EmptyState";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Check, History, Pencil, Save, Sparkles, Trash2 } from "@/components/ui/fluent-icons";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { HelpTooltip } from "@/components/ui/tooltip";
import { WorkbenchSplit } from "@/components/ui/workbench-split";
import { notifyOperationError, notifyOperationSuccess } from "@/lib/feedback";
import {
  clearVoiceHistory,
  correctVoiceHistory,
  deleteVoiceHistory,
  getVoiceCorrectionSuggestions,
  listVoiceHistory,
  type VoiceCorrectionSuggestion,
  type VoiceHistoryEntry,
  type VoiceSettings,
} from "@/lib/voice-input";
import { ReviewCorrectionsDialog } from "./ReviewCorrectionsDialog";

export interface VoiceHistoryPanelProps {
  settings: VoiceSettings;
  saveHistory: boolean;
  onSaveHistoryChange: (value: boolean) => void;
  saving: boolean;
  onSaveLearned: (next: VoiceSettings) => Promise<void>;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function formatTime(ms: number): string {
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return "未知时间";
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function previewText(entry: VoiceHistoryEntry): string {
  const normalized = (entry.final_text || entry.delivered_text).replace(/\s+/g, " ").trim();
  if (!normalized) return "（空）";
  const chars = Array.from(normalized);
  return chars.length > 80 ? `${chars.slice(0, 80).join("")}…` : normalized;
}

/** 听写历史列表、最终文本修正与审阅式学习的入口。控件全部来自 src/components/ui。 */
export function VoiceHistoryPanel({
  settings,
  saveHistory,
  onSaveHistoryChange,
  saving,
  onSaveLearned,
}: VoiceHistoryPanelProps) {
  const { showConfirm } = useModals();
  const client = useQueryClient();
  const history = useQuery({
    queryKey: ["voice-history"],
    queryFn: listVoiceHistory,
    retry: false,
  });
  const entries = history.data ?? [];
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [actionMessage, setActionMessage] = useState("");
  const [actionError, setActionError] = useState("");
  const [analyzingId, setAnalyzingId] = useState<string | null>(null);
  const [review, setReview] = useState<{ entry: VoiceHistoryEntry; suggestions: VoiceCorrectionSuggestion[] } | null>(
    null,
  );
  const detailRef = useRef<HTMLDivElement>(null);
  const pendingDetailFocus = useRef(false);
  const selectedIdRef = useRef<string | null>(null);
  const [layout, setLayout] = useState<"horizontal" | "vertical">("vertical");
  const selected = entries.find((entry) => entry.id === selectedId) ?? null;
  const draftDirty = selected ? draft !== selected.final_text : false;

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  useEffect(() => {
    if (layout !== "vertical" || selectedId === null || !pendingDetailFocus.current) return;
    const detail = detailRef.current;
    if (!detail) return;
    pendingDetailFocus.current = false;
    detail.focus({ preventScroll: true });
    const reduceMotion =
      typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    detail.scrollIntoView({ block: "nearest", behavior: reduceMotion ? "auto" : "smooth" });
  }, [layout, selectedId]);

  const correct = useMutation({
    mutationFn: ({ id, finalText }: { id: string; finalText: string }) => correctVoiceHistory(id, finalText),
    onSuccess: (updated) => {
      client.setQueryData<VoiceHistoryEntry[]>(["voice-history"], (current) =>
        (current ?? []).map((entry) => (entry.id === updated.id ? updated : entry)),
      );
      if (selectedIdRef.current === updated.id) setDraft(updated.final_text);
      setActionError("");
      setActionMessage("已保存修正。");
    },
    onError: (error) => {
      setActionMessage("");
      setActionError(messageOf(error));
      notifyOperationError("保存修正失败", error);
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => deleteVoiceHistory(id),
    onSuccess: (_, id) => {
      client.setQueryData<VoiceHistoryEntry[]>(["voice-history"], (current) =>
        (current ?? []).filter((entry) => entry.id !== id),
      );
      if (selectedId === id) {
        setSelectedId(null);
        setDraft("");
      }
      setActionError("");
      setActionMessage("已删除这条听写记录。");
      notifyOperationSuccess("已删除听写记录");
    },
    onError: (error) => {
      setActionMessage("");
      setActionError(messageOf(error));
      notifyOperationError("删除听写记录失败", error);
    },
  });
  const clear = useMutation({
    mutationFn: clearVoiceHistory,
    onSuccess: () => {
      client.setQueryData<VoiceHistoryEntry[]>(["voice-history"], []);
      setSelectedId(null);
      setDraft("");
      setActionError("");
      setActionMessage("已清空全部听写历史。");
      notifyOperationSuccess("已清空听写历史");
    },
    onError: (error) => {
      setActionMessage("");
      setActionError(messageOf(error));
      notifyOperationError("清空听写历史失败", error);
    },
  });

  const chooseEntry = (entry: VoiceHistoryEntry) => {
    setActionError("");
    setActionMessage("");
    if (selectedId === entry.id) {
      pendingDetailFocus.current = false;
      setSelectedId(null);
      setDraft("");
      return;
    }
    setSelectedId(entry.id);
    setDraft(entry.final_text);
    if (layout === "vertical") pendingDetailFocus.current = true;
  };
  const confirmDelete = async (entry: VoiceHistoryEntry) => {
    const confirmed = await showConfirm(
      "删除这条听写记录？",
      `将永久删除这条记录（${previewText(entry)}），不可恢复。`,
      { confirmText: "删除", cancelText: "取消", danger: true },
    );
    if (confirmed) remove.mutate(entry.id);
  };
  const confirmClear = async () => {
    if (!entries.length) return;
    const confirmed = await showConfirm(
      "清空全部听写历史？",
      `将永久删除本机保存的 ${entries.length} 条听写记录，不可恢复；个人词典与替换规则不受影响。`,
      { confirmText: "清空", cancelText: "取消", danger: true },
    );
    if (confirmed) clear.mutate();
  };
  const requestLearn = async (entry: VoiceHistoryEntry) => {
    if (draft !== entry.final_text || analyzingId) return;
    setAnalyzingId(entry.id);
    setActionError("");
    setActionMessage("");
    try {
      const suggestions = await getVoiceCorrectionSuggestions(entry.id);
      if (!suggestions.length) {
        setActionMessage("");
        setActionError("最终文本与自动结果之间没有可生成替换规则的差异；可到「个人词典」手动添加规则。");
        return;
      }
      setReview({ entry, suggestions });
    } catch (error) {
      setActionMessage("");
      setActionError(messageOf(error));
      notifyOperationError("分析修正差异失败", error);
    } finally {
      setAnalyzingId(null);
    }
  };

  const hasPolished = Boolean(selected && selected.polished_text && selected.polished_text !== selected.raw_text);
  const hasDelivered = Boolean(
    selected &&
    selected.delivered_text &&
    selected.delivered_text !== selected.polished_text &&
    selected.delivered_text !== selected.raw_text,
  );

  return (
    <Card as="section" aria-label="听写历史" className="min-w-0 space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="voice-save-history" className="text-sm font-medium">
            保存听写历史
          </label>
          <Switch
            id="voice-save-history"
            checked={saveHistory}
            disabled={saving}
            onCheckedChange={onSaveHistoryChange}
          />
          <HelpTooltip label="保存听写历史说明">
            仅本机保存原始转写、整理结果、最终文本、时间与前台应用名，最多 200
            条，超出移除最早记录；不保存音频、光标上下文或密钥，不上传。
          </HelpTooltip>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-muted-foreground text-sm tabular-nums">{entries.length} / 200 条</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!entries.length || clear.isPending || saving}
            onClick={() => void confirmClear()}
          >
            <Trash2 className="size-3.5" aria-hidden="true" />
            {clear.isPending ? "清空中…" : "清空历史"}
          </Button>
        </div>
      </div>

      {actionMessage ? (
        <p role="status" className="text-primary text-sm">
          {actionMessage}
        </p>
      ) : null}
      {actionError ? (
        <p role="alert" className="text-destructive rounded-md border border-current/20 p-3 text-sm">
          {actionError}
        </p>
      ) : null}

      <WorkbenchSplit
        storageKey="voice-history"
        label="调整听写历史列表与详情宽度"
        defaultFirstWidth={340}
        minFirst={300}
        minSecond={360}
        className="min-h-0"
        onLayoutChange={setLayout}
      >
        <div className="min-w-0">
          {history.isPending ? (
            <div className="py-8">
              <Spinner label="正在读取听写历史…" />
            </div>
          ) : history.error ? (
            <QueryErrorState title="读取听写历史失败" error={history.error} onRetry={() => void history.refetch()} />
          ) : !entries.length ? (
            <EmptyState
              className="py-6"
              icon={History}
              title="还没有听写记录"
              description="开启保存听写历史后，完成的听写会记录在这里。"
            />
          ) : (
            <ScrollArea
              className="focus-windows h-[24rem] rounded-md border focus-visible:outline-2"
              role="region"
              aria-label="听写历史记录列表"
              tabIndex={0}
            >
              {entries.map((entry) => {
                const active = selectedId === entry.id;
                return (
                  <div key={entry.id} className="relative flex items-start border-b last:border-b-0">
                    {active ? <span aria-hidden="true" className="bg-primary absolute inset-y-0 left-0 w-1" /> : null}
                    <button
                      type="button"
                      aria-current={active ? "true" : undefined}
                      className={`focus-windows min-w-0 flex-1 px-3 py-2 text-left ${active ? "bg-primary/10" : "hover:bg-muted/50"}`}
                      onClick={() => chooseEntry(entry)}
                    >
                      <span className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
                        <span className="tabular-nums">{formatTime(entry.created_at)}</span>
                        <span>{entry.executable || "未知应用"}</span>
                        {entry.final_text !== entry.delivered_text ? <Badge variant="secondary">已修正</Badge> : null}
                        {active ? <Check className="size-3.5" aria-hidden="true" /> : null}
                      </span>
                      <span className="mt-1 block text-sm break-words whitespace-pre-wrap">{previewText(entry)}</span>
                    </button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="m-1 shrink-0"
                      aria-label={`删除 ${formatTime(entry.created_at)} 的记录`}
                      disabled={remove.isPending || saving}
                      onClick={() => void confirmDelete(entry)}
                    >
                      <Trash2 className="size-4" aria-hidden="true" />
                    </Button>
                  </div>
                );
              })}
            </ScrollArea>
          )}
        </div>

        <div
          ref={detailRef}
          tabIndex={-1}
          role="region"
          aria-label="听写记录详情"
          className="focus-windows min-w-0 rounded-lg"
        >
          {selected ? (
            <div className="space-y-3 rounded-lg border p-4">
              <div className="space-y-1.5">
                <label htmlFor="voice-history-raw" className="text-sm font-medium">
                  原始转写
                </label>
                <Textarea
                  id="voice-history-raw"
                  value={selected.raw_text || "（未记录原始转写）"}
                  readOnly
                  rows={3}
                  className="bg-background/60 text-sm"
                />
              </div>
              {hasPolished ? (
                <div className="space-y-1.5">
                  <label htmlFor="voice-history-polished" className="text-sm font-medium">
                    整理结果
                  </label>
                  <Textarea
                    id="voice-history-polished"
                    value={selected.polished_text}
                    readOnly
                    rows={3}
                    className="bg-background/60 text-sm"
                  />
                </div>
              ) : null}
              {hasDelivered ? (
                <div className="space-y-1.5">
                  <label htmlFor="voice-history-delivered" className="text-sm font-medium">
                    自动写入结果
                  </label>
                  <Textarea
                    id="voice-history-delivered"
                    value={selected.delivered_text}
                    readOnly
                    rows={3}
                    className="bg-background/60 text-sm"
                  />
                </div>
              ) : null}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="voice-history-final" className="flex items-center gap-2 text-sm font-medium">
                    <Pencil className="size-3.5" aria-hidden="true" />
                    最终文本
                  </label>
                  <span className="text-muted-foreground text-xs tabular-nums">{Array.from(draft).length} / 10000</span>
                </div>
                <Textarea
                  id="voice-history-final"
                  value={draft}
                  rows={4}
                  maxLength={10000}
                  disabled={correct.isPending || saving}
                  onChange={(event) => {
                    setDraft(event.target.value);
                    setActionError("");
                    setActionMessage("");
                  }}
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  disabled={!draftDirty || correct.isPending || saving || !draft.trim()}
                  onClick={() => correct.mutate({ id: selected.id, finalText: draft })}
                >
                  <Save className="size-3.5" aria-hidden="true" />
                  {correct.isPending ? "保存中…" : "保存修正"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={
                    draftDirty ||
                    correct.isPending ||
                    saving ||
                    analyzingId !== null ||
                    selected.final_text === selected.delivered_text ||
                    !selected.final_text.trim()
                  }
                  onClick={() => void requestLearn(selected)}
                >
                  <Sparkles className="size-3.5" aria-hidden="true" />
                  {analyzingId === selected.id ? "正在分析差异…" : "记住这次修正"}
                </Button>
              </div>
              <p className="text-muted-foreground text-xs">先保存修正，才能记住这次修正。</p>
            </div>
          ) : (
            <p className="text-muted-foreground rounded-lg border border-dashed p-6 text-center text-sm">
              从左侧选择一条记录查看和修正
            </p>
          )}
        </div>
      </WorkbenchSplit>

      {review ? (
        <ReviewCorrectionsDialog
          entry={review.entry}
          suggestions={review.suggestions}
          settings={settings}
          onClose={() => setReview(null)}
          onConfirm={async (next, addedRules, addedVocabulary) => {
            await onSaveLearned(next);
            setReview(null);
            setActionError("");
            const parts: string[] = [];
            if (addedRules > 0) parts.push(`${addedRules} 条替换规则`);
            if (addedVocabulary > 0) parts.push(`${addedVocabulary} 个词典术语`);
            setActionMessage(`已按确认保存${parts.join("和")}，将在后续听写中生效。`);
            notifyOperationSuccess("已记住这次修正", parts.join("、"));
          }}
        />
      ) : null}
    </Card>
  );
}
