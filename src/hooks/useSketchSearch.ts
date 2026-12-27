import { useEffect, useState } from "react";
import { resolveMaterials } from "@/lib/materials";
import { scheduleDebounced } from "@/lib/pacing";
import { sketchClient } from "@/lib/sketch/client";
import type { SketchMatch, SketchProgress, SketchStroke, SketchStyleFilter } from "@/lib/sketch/types";
import type { MaterialCollection, MaterialItem } from "@/lib/generated/specta-bindings";

/** 手绘结果每页 24 个字形，与卡片网格一屏四行左右。 */
export const SKETCH_PAGE_SIZE = 24;
/** 一次取回的上限；分组后前端翻页，不再回后端查询。 */
const MATCH_LIMIT = 240;

export type SketchSearchStatus = "off" | "idle" | "preparing" | "ready" | "failed";

export type SketchSearch = {
  status: SketchSearchStatus;
  progress: SketchProgress | null;
  error: string;
  matches: SketchMatch[];
  /** 与当前页的 matches 同序；尚未补齐的条目是 null。 */
  items: (MaterialItem | null)[];
  latency: number;
  indexed: number;
  retry: () => void;
};

type Options = {
  active: boolean;
  catalogs: readonly MaterialCollection[];
  style: SketchStyleFilter;
  strokes: readonly SketchStroke[];
  anchor: MaterialItem | null;
  page: number;
};

type Outcome = {
  strokes: readonly SketchStroke[];
  anchor: MaterialItem | null;
  style: SketchStyleFilter;
  matches: SketchMatch[];
  latency: number;
};

const keyOf = (match: SketchMatch) => `${match.collection}:${match.name}`;

/**
 * 手绘检索的状态机：准备索引 → 抬笔查询 → 补齐当前页的图标详情。
 *
 * 只用已缓存的图标库：进入手绘不触发下载，缺库时回到关键词模式更新即可。
 * 状态都从「输入 + 已完成的结果」推导，effect 只负责异步同步，不在函数体里改状态。
 */
export function useSketchSearch({ active, catalogs, style, strokes, anchor, page }: Options): SketchSearch {
  const [attempt, setAttempt] = useState(0);
  const [progress, setProgress] = useState<SketchProgress | null>(null);
  const [readyKey, setReadyKey] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [resolved, setResolved] = useState<ReadonlyMap<string, MaterialItem>>(() => new Map());

  const scopeKey = active
    ? catalogs
        .filter((catalog) => catalog.version)
        .map((catalog) => `${catalog.id}:${catalog.version}`)
        .join("|")
    : "";
  const indexed = catalogs.reduce((total, catalog) => (catalog.version ? total + catalog.count : total), 0);
  const prepareKey = `${scopeKey}#${attempt}`;
  const status: SketchSearchStatus = !active
    ? "off"
    : !scopeKey
      ? "idle"
      : failure?.key === prepareKey
        ? "failed"
        : readyKey === prepareKey
          ? "ready"
          : "preparing";

  useEffect(() => {
    if (!active || !scopeKey) return undefined;
    const key = `${scopeKey}#${attempt}`;
    let cancelled = false;
    void (async () => {
      for (const entry of scopeKey.split("|")) {
        if (cancelled) return;
        const separator = entry.lastIndexOf(":");
        await sketchClient.ensure(entry.slice(0, separator), entry.slice(separator + 1), (next) => {
          if (!cancelled) setProgress(next);
        });
      }
      if (cancelled) return;
      setProgress(null);
      setReadyKey(key);
    })().catch((reason: unknown) => {
      if (cancelled) return;
      setProgress(null);
      setFailure({ key, message: reason instanceof Error ? reason.message : String(reason) });
    });
    return () => {
      cancelled = true;
    };
  }, [active, scopeKey, attempt]);

  const fresh =
    outcome && outcome.strokes === strokes && outcome.anchor === anchor && outcome.style === style ? outcome : null;

  useEffect(() => {
    if (status !== "ready" || fresh) return undefined;
    if (!anchor && !strokes.length) return undefined;
    let cancelled = false;
    const cancel = scheduleDebounced(() => {
      const query = anchor
        ? sketchClient.similar(`${anchor.asset.collection}:${anchor.asset.name}`, style, MATCH_LIMIT)
        : sketchClient.query(strokes, style, MATCH_LIMIT);
      void query
        .then((result) => {
          if (cancelled) return;
          setOutcome({ strokes, anchor, style, matches: result.matches, latency: result.ms });
        })
        .catch((reason: unknown) => {
          if (cancelled) return;
          setFailure({ key: prepareKey, message: reason instanceof Error ? reason.message : String(reason) });
        });
    }, 140);
    return () => {
      cancelled = true;
      cancel();
    };
  }, [status, fresh, anchor, strokes, style, prepareKey]);

  const matches = fresh?.matches ?? [];
  const slice = matches.slice(page * SKETCH_PAGE_SIZE, page * SKETCH_PAGE_SIZE + SKETCH_PAGE_SIZE);

  useEffect(() => {
    const missing = slice.filter((match) => !resolved.has(keyOf(match)));
    if (!missing.length) return undefined;
    let cancelled = false;
    void resolveMaterials(missing.map((match) => ({ collection: match.collection, revision: "", name: match.name })))
      .then((items) => {
        if (cancelled) return;
        setResolved((previous) => {
          const next = new Map(previous);
          for (const item of items) next.set(`${item.asset.collection}:${item.asset.name}`, item);
          return next;
        });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [slice, resolved]);

  return {
    status,
    progress,
    error: failure?.message ?? "",
    matches,
    items: slice.map((match) => resolved.get(keyOf(match)) ?? null),
    latency: fresh?.latency ?? 0,
    indexed,
    retry: () => setAttempt((value) => value + 1),
  };
}

/** 从字形变体名里取可读标签：优先尺寸数字，其次权重后缀。 */
export function variantLabel(name: string): string {
  const size = name.match(/-(12|16|20|24|28|32|40|48)(?:-|$)/);
  if (size) return size[1];
  const weight = name.match(/-(regular|filled|solid|outline|twotone|light)$/);
  if (!weight) return name;
  if (weight[1] === "filled" || weight[1] === "solid") return "填充";
  if (weight[1] === "outline") return "线性";
  return weight[1];
}
