import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, ImageIcon, Star, Trash2 } from "@/components/ui/fluent-icons";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/layout/EmptyState";
import { DrawerArt, SearchArt } from "@/components/layout/state-art";
import { STATE_COPY } from "@/lib/state-copy";
import { cn } from "@/lib/utils";
import {
  listImageGenFavorites,
  readImageGenThumbnail,
  setImageGenFavorite,
  type QueuedImageTask,
} from "@/lib/image-gen-queue";
import { ImageGenTaskDetails } from "./ImageGenTaskDetails";
import { useNavigationButtonFocus } from "@/hooks/useNavigationButtonFocus";

function Thumbnail({ taskId, path }: { taskId: string; path: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === "undefined");
  const [src, setSrc] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [request, setRequest] = useState({ taskId, path, retry, visible });
  if (request.taskId !== taskId || request.path !== path || request.retry !== retry || request.visible !== visible) {
    setRequest({ taskId, path, retry, visible });
    setError(false);
    setSrc(null);
  }
  useEffect(() => {
    if (!ref.current || typeof IntersectionObserver === "undefined") {
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "160px" },
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    void readImageGenThumbnail(taskId, path)
      .then((value) => {
        if (!cancelled) setSrc(value);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [visible, taskId, path, retry]);
  return (
    <div ref={ref} className="bg-muted/30 flex aspect-square items-center justify-center overflow-hidden rounded-lg">
      {src ? (
        <img src={src} alt="生成结果缩略图" className="h-full w-full object-contain" />
      ) : error ? (
        <span className="text-destructive px-3 text-center text-xs">缩略图读取失败</span>
      ) : (
        <ImageIcon aria-label="缩略图加载中" className="text-muted-foreground h-6 w-6" />
      )}
      {error && (
        <Button
          variant="ghost"
          size="bare"
          type="button"
          className="focus-windows relative z-10 px-2 text-xs underline"
          onClick={(event) => {
            event.stopPropagation();
            setRetry((value) => value + 1);
          }}
        >
          重试
        </Button>
      )}
    </div>
  );
}

export function ImageGenGallery({
  tasks,
  busy,
  onView,
  onEditInput,
  onDelete,
}: {
  tasks: QueuedImageTask[];
  busy: boolean;
  onEditInput?: (path: string) => Promise<boolean>;
  onView: (task: QueuedImageTask, index: number) => void;
  onDelete: (task: QueuedImageTask, path: string) => void;
}) {
  const { previousRef, nextRef, navigate } = useNavigationButtonFocus();
  const [favorites, setFavorites] = useState<Set<string>>(new Set());
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [favoritesReady, setFavoritesReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Set<string>>(new Set());
  const saving = useRef(new Set<string>());
  const version = useRef(0);
  const [refresh, setRefresh] = useState(0);
  const [request, setRequest] = useState({ tasks, refresh });
  if (request.tasks !== tasks || request.refresh !== refresh) {
    setRequest({ tasks, refresh });
    setLoading(true);
  }
  useEffect(() => {
    const request = ++version.current;
    let cancelled = false;
    void listImageGenFavorites()
      .then((paths) => {
        if (!cancelled && request === version.current) {
          setFavorites(new Set(paths));
          setFavoritesReady(true);
          setError(null);
        }
      })
      .catch((reason) => {
        if (!cancelled && request === version.current) {
          setError(String(reason));
          setFavoritesReady(false);
        }
      })
      .finally(() => {
        if (!cancelled && request === version.current) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tasks, refresh]);
  const all = useMemo(
    () => tasks.flatMap((task) => task.results.map((result, index) => ({ task, result, index }))),
    [tasks],
  );
  const filtered = onlyFavorites ? all.filter(({ result }) => favorites.has(result.path)) : all;
  const pages = Math.max(1, Math.ceil(filtered.length / 24));
  const currentPage = Math.min(page, pages - 1);
  const toggleFavorite = async (task: QueuedImageTask, path: string) => {
    if (saving.current.has(path) || loading || !favoritesReady) return;
    saving.current.add(path);
    setPending(new Set(saving.current));
    const next = !favorites.has(path);
    version.current++;
    try {
      await setImageGenFavorite(task.id, path, next);
      version.current++;
      setLoading(false);
      setFavorites((previous) => {
        const updated = new Set(previous);
        if (next) updated.add(path);
        else updated.delete(path);
        return updated;
      });
      setError(null);
    } catch (reason) {
      setError(String(reason));
    } finally {
      setLoading(false);
      saving.current.delete(path);
      setPending(new Set(saving.current));
    }
  };
  return (
    <section className="flex min-h-0 flex-1 flex-col gap-3" aria-label="图片 Gallery">
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant={onlyFavorites ? "ghost" : "secondary"}
          aria-pressed={!onlyFavorites}
          onClick={() => {
            setOnlyFavorites(false);
            setPage(0);
          }}
        >
          全部图片
        </Button>
        <Button
          size="sm"
          variant={onlyFavorites ? "secondary" : "ghost"}
          aria-pressed={onlyFavorites}
          onClick={() => {
            setOnlyFavorites(true);
            setPage(0);
          }}
        >
          <Star className="h-4 w-4" />
          收藏
        </Button>
        <span className="text-muted-foreground mr-auto text-xs">
          {filtered.length} 张{loading ? " · 读取收藏…" : ""}
        </span>
        <Button
          size="icon"
          variant="ghost"
          aria-label="上一页图片"
          ref={previousRef}
          disabled={currentPage === 0}
          onClick={(e) => navigate("previous", e.currentTarget, () => setPage(currentPage - 1))}
        >
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <span className="text-muted-foreground text-xs tabular-nums">
          {currentPage + 1} / {pages}
        </span>
        <Button
          size="icon"
          variant="ghost"
          aria-label="下一页图片"
          ref={nextRef}
          disabled={currentPage + 1 >= pages}
          onClick={(e) => navigate("next", e.currentTarget, () => setPage(currentPage + 1))}
        >
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
      {error && (
        <div
          role="alert"
          className="text-destructive max-h-24 shrink-0 overflow-y-auto text-sm [overflow-wrap:anywhere]"
        >
          {error}{" "}
          <Button variant="ghost" size="sm" onClick={() => setRefresh((value) => value + 1)}>
            重新读取收藏
          </Button>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {!filtered.length && !loading ? (
          onlyFavorites ? (
            <EmptyState
              className="py-6"
              illustration={<DrawerArt className="w-[200px]" />}
              title={STATE_COPY.empty.title}
              description="收藏过的图片会出现在这里。"
              quote={STATE_COPY.empty.quote}
              quoteBy={STATE_COPY.empty.quoteBy}
            />
          ) : (
            <EmptyState
              className="py-6"
              illustration={<SearchArt className="w-[200px]" />}
              title={STATE_COPY["no-results"].title}
              description="生成或修改的图片会按任务列在这里。"
              quote={STATE_COPY["no-results"].quote}
              quoteBy={STATE_COPY["no-results"].quoteBy}
            />
          )
        ) : null}
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,12rem),1fr))] gap-3 pb-2">
          {filtered.slice(currentPage * 24, (currentPage + 1) * 24).map(({ task, result, index }) => (
            <article key={result.path} className="min-w-0 rounded-xl border p-2" aria-label={`结果图片 ${index + 1}`}>
              <div className="relative">
                <Thumbnail taskId={task.id} path={result.path} />
                <Button
                  variant="ghost"
                  className="focus-windows absolute inset-0 h-full w-full rounded-lg hover:bg-transparent active:bg-transparent"
                  disabled={busy}
                  aria-label={`查看结果图片 ${index + 1}`}
                  onClick={() => onView(task, index)}
                />
              </div>
              <div className="mt-2 flex items-center gap-1">
                <span className="text-muted-foreground mr-auto truncate text-xs">
                  {new Date(task.created_at).toLocaleDateString("zh-CN")} · {index + 1}
                </span>
                <Button
                  variant="ghost"
                  size="icon"
                  className={cn("h-8 w-8", favorites.has(result.path) && "text-primary")}
                  disabled={busy || loading || !favoritesReady || pending.has(result.path)}
                  aria-label={favorites.has(result.path) ? "取消收藏" : "收藏图片"}
                  aria-pressed={favorites.has(result.path)}
                  onClick={() => void toggleFavorite(task, result.path)}
                >
                  <Star className={cn("h-4 w-4", favorites.has(result.path) && "fill-current")} />
                </Button>
                <ImageGenTaskDetails
                  task={task}
                  revisedPrompt={result.revised_prompt}
                  busy={busy}
                  onEditInput={onEditInput}
                />
                <Button
                  variant="ghost"
                  size="icon"
                  className="hover:text-destructive h-8 w-8"
                  disabled={busy}
                  aria-label="删除图片"
                  onClick={() => onDelete(task, result.path)}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
