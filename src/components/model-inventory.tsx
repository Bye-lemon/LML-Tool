import { useEffect, useState } from "react";
import { EmptyState } from "@/components/layout/EmptyState";
import { DrawerArt, SearchArt } from "@/components/layout/state-art";
import { STATE_COPY } from "@/lib/state-copy";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { StaggerList } from "@/components/layout/motion";
import { modelResources, type ModelRecord } from "@/lib/model-resources";
import { listTokenizers } from "@/lib/tauri-commands";
import { refreshEmbeddingCache } from "@/lib/nlp-embedding-models";
import { Card } from "@/components/ui/card";

export const MODEL_TYPES = ["未分类", "LLM", "Embedding", "Tokenizer", "Reranker", "视觉", "语音", "多模态"];
export function modelAssetKey(record: ModelRecord) {
  return JSON.stringify([record.storage ?? record.source ?? "huggingface", record.repository, record.revision]);
}
export function ModelInventory({
  records,
  busy,
  onRefresh,
  onResume,
  onBrowseDownloads,
}: {
  records: ModelRecord[] | null;
  busy: boolean;
  onRefresh: () => void;
  onResume: (record: ModelRecord) => void;
  onBrowseDownloads?: () => void;
}) {
  const [tags, setTags] = useState<Record<string, string[]>>({});
  const [filter, setFilter] = useState("全部");
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [cached, setCached] = useState<ModelRecord[]>([]);
  const [cachesLoading, setCachesLoading] = useState(true);
  function refresh() {
    return Promise.allSettled([listTokenizers(), refreshEmbeddingCache()]).then((results) => {
      const entries: ModelRecord[] = [];
      const tokenizers = results[0];
      if (tokenizers.status === "fulfilled")
        entries.push(
          ...tokenizers.value.map((item): ModelRecord => ({
            id: `tokenizer:${item.model}`,
            storage: "tokenizer",
            repository: item.model,
            revision: item.repository?.revision ?? "缓存版本",
            file: "Tokenizer 缓存",
            size: item.bytes,
            path: "NLP 共享缓存",
            status: "tokenizer-ready",
          })),
        );
      const embeddings = results[1];
      if (embeddings.status === "fulfilled")
        entries.push(
          ...embeddings.value
            .filter((item) => item.bytes > 0)
            .map((item): ModelRecord => ({
              id: `embedding:${item.model}`,
              storage: "embedding",
              repository: item.model,
              revision: item.revision,
              file: `Embedding 缓存 · ${item.files.length} 个文件`,
              size: item.bytes,
              path: item.directory,
              status: item.ready ? "embedding-ready" : "cache-incomplete",
            })),
        );
      setCached(entries);
      const failures = results.filter((result) => result.status === "rejected");
      if (failures.length)
        setError(`部分实验缓存未能读取：${failures.map((result) => String(result.reason)).join("；")}`);
      setCachesLoading(false);
    });
  }
  useEffect(() => {
    void refresh();
    void modelResources<Record<string, string[]>>({ action: "asset-tags" })
      .then(setTags)
      .catch((e) => setError(String(e)));
    // Read on entry; parent refresh is also available explicitly.
  }, []);
  const groups = new Map<string, ModelRecord[]>();
  for (const record of [...(records ?? []), ...cached]) {
    const key = modelAssetKey(record);
    groups.set(key, [...(groups.get(key) ?? []), record]);
  }
  const assetTags = (key: string) =>
    tags[key] ??
    (groups.get(key)?.[0].storage === "tokenizer"
      ? ["Tokenizer"]
      : groups.get(key)?.[0].storage === "embedding"
        ? ["Embedding"]
        : []);
  async function toggle(key: string, tag: string) {
    const previous = assetTags(key);
    const next = previous.includes(tag) ? previous.filter((value) => value !== tag) : [...previous, tag];
    setSaving(true);
    setError("");
    try {
      await modelResources({ action: "asset-tag-save", key, tags: next });
      setTags((current) => ({ ...current, [key]: next }));
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  }
  const query = search.trim().toLowerCase();
  const visible = [...groups].filter(([key, files]) => {
    const matchesType =
      filter === "全部" || (filter === "未分类" ? !assetTags(key).length : assetTags(key).includes(filter));
    const matchesSearch =
      !query ||
      files.some((record) =>
        [record.repository, record.revision, record.source, record.file, record.path, record.snapshotDirectory]
          .filter((value): value is string => Boolean(value))
          .some((value) => value.toLowerCase().includes(query)),
      );
    return matchesType && matchesSearch;
  });
  return (
    <section className="space-y-3" aria-label="模型列表">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="搜索模型资源"
          placeholder="按仓库、版本或文件搜索"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          className="min-w-0 basis-full sm:max-w-64 sm:min-w-48 sm:flex-1 sm:basis-48"
        />
        <Button
          disabled={busy}
          onClick={() => {
            onRefresh();
            void refresh();
          }}
        >
          刷新模型列表
        </Button>
        <NativeSelect aria-label="按模型类型筛选" value={filter} onChange={(e) => setFilter(e.target.value)}>
          {["全部", ...MODEL_TYPES].map((type) => (
            <NativeSelectOption key={type}>{type}</NativeSelectOption>
          ))}
        </NativeSelect>
        <span
          role="status"
          aria-label="模型资源匹配数"
          aria-live="polite"
          aria-atomic="true"
          className="text-muted-foreground text-sm whitespace-nowrap"
        >
          显示 {visible.length} / {groups.size} 个模型版本
        </span>
      </div>
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      {records && !cachesLoading && groups.size === 0 && (
        <EmptyState
          illustration={<DrawerArt className="w-[200px]" />}
          title="本机还没有模型记录"
          description="在「下载模型」页签读取仓库并下载，或下载 Ollama Library 模型；完成或中断的下载都会在这里留下记录。"
          quote={STATE_COPY.empty.quote}
          quoteBy={STATE_COPY.empty.quoteBy}
          action={
            onBrowseDownloads ? (
              <Button size="sm" variant="outline" onClick={onBrowseDownloads}>
                去下载模型
              </Button>
            ) : undefined
          }
        />
      )}
      {records && groups.size > 0 && !visible.length && (
        <EmptyState
          className="py-6"
          illustration={<SearchArt className="w-[200px]" />}
          title={STATE_COPY["no-results"].title}
          description="当前搜索词或类型标签没有留下记录。"
          quote={STATE_COPY["no-results"].quote}
          quoteBy={STATE_COPY["no-results"].quoteBy}
          action={
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setSearch("");
                setFilter("全部");
              }}
            >
              {STATE_COPY["no-results"].action}
            </Button>
          }
        />
      )}
      <StaggerList className="space-y-3">
        {visible.map(([key, files]) => (
          <Card as="article" key={key} className="space-y-3 p-4">
            <h3 className="font-medium break-all">{files[0].repository}</h3>
            <p className="text-muted-foreground text-xs break-all">
              {files[0].storage ? "NLP 实验缓存" : (files[0].source ?? "huggingface")} · {files[0].revision} ·{" "}
              {files.length} 个资源项
            </p>
            <div role="group" aria-label={`${files[0].repository} 模型类型标签`} className="flex flex-wrap gap-2">
              {MODEL_TYPES.slice(1).map((tag) => (
                <Button
                  key={tag}
                  size="sm"
                  variant={assetTags(key).includes(tag) ? "secondary" : "outline"}
                  aria-pressed={assetTags(key).includes(tag)}
                  disabled={saving}
                  onClick={() => void toggle(key, tag)}
                >
                  {tag}
                </Button>
              ))}
            </div>
            <p className="text-muted-foreground text-xs">标签只影响筛选；缓存可用性以校验为准。</p>
            <details>
              <summary className="cursor-pointer text-sm">文件与缓存位置</summary>
              <div className="mt-2 space-y-2">
                {files.map((record) => (
                  <div key={record.id} className="space-y-1 rounded border p-2 text-xs">
                    <p className="break-all">
                      {record.file} · {(record.size / 1048576).toFixed(2)} MiB ·{" "}
                      {record.status === "tokenizer-ready" || record.status === "embedding-ready"
                        ? "实验缓存可用"
                        : record.status === "cache-incomplete"
                          ? "缓存不完整或待校验"
                          : record.status === "partial"
                            ? "未完成"
                            : record.status === "sha256-verified"
                              ? "SHA-256 已校验"
                              : "仅大小校验"}
                    </p>
                    <p className="text-muted-foreground break-all">{record.snapshotDirectory ?? record.path}</p>
                    {record.status === "partial" && (
                      <Button size="sm" disabled={busy} onClick={() => onResume(record)}>
                        恢复下载
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            </details>
          </Card>
        ))}
      </StaggerList>
    </section>
  );
}
