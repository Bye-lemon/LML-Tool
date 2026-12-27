import { useState } from "react";
import { useModals } from "@/components/layout/ConfirmProvider";
import { EmptyState } from "@/components/layout/EmptyState";
import { StaggerList } from "@/components/layout/motion";
import { DrawerArt, SearchArt } from "@/components/layout/state-art";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { githubFavoriteKey, hasGithubUpdate, type GithubFavorite } from "@/lib/github-favorites";
import { STATE_COPY } from "@/lib/state-copy";
import { favoriteKey, hasStoreUpdate, type StoreFavorite } from "@/lib/store-apps";

const formatDate = (value: string | null) => (value ? new Date(value).toLocaleString() : "尚未检查");

export type FavoriteFilterKind = "all" | "github" | "store";

interface UnifiedFavoritesPanelProps {
  githubItems: GithubFavorite[];
  storeItems: StoreFavorite[];
  loading: boolean;
  busy: string;
  notice?: string;
  error?: string;
  onCheckAll: () => void;
  onCheckGithub: (item: GithubFavorite) => void;
  onOpenGithub: (item: GithubFavorite) => void;
  onUpdateGithub: (
    item: GithubFavorite,
    patch: { note: string | null; includePrerelease: boolean },
  ) => Promise<boolean>;
  onAckGithub: (item: GithubFavorite) => void;
  onRemoveGithub: (item: GithubFavorite) => void;
  onCheckStore: (item: StoreFavorite) => void;
  onQueryStore: (item: StoreFavorite) => void;
  onAckStore: (item: StoreFavorite) => void;
  onRemoveStore: (item: StoreFavorite) => void;
}

function statusLabel(checking: boolean, error: string | null, hasUpdate: boolean, hasBaselineAndLatest: boolean) {
  if (checking) return "正在检查…";
  if (error) return "检查失败";
  if (hasUpdate) return "有更新";
  if (hasBaselineAndLatest) return "未发现更新";
  return "尚未建立基准";
}

export function UnifiedFavoritesPanel({
  githubItems,
  storeItems,
  loading,
  busy,
  notice,
  error,
  onCheckAll,
  onCheckGithub,
  onOpenGithub,
  onUpdateGithub,
  onAckGithub,
  onRemoveGithub,
  onCheckStore,
  onQueryStore,
  onAckStore,
  onRemoveStore,
}: UnifiedFavoritesPanelProps) {
  const { showConfirm } = useModals();
  const [kindFilter, setKindFilter] = useState<FavoriteFilterKind>("all");
  const [keyword, setKeyword] = useState("");
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [draftNote, setDraftNote] = useState("");
  const [draftPrerelease, setDraftPrerelease] = useState(false);

  const startEdit = (item: GithubFavorite) => {
    setEditingKey(githubFavoriteKey(item));
    setDraftNote(item.note ?? "");
    setDraftPrerelease(item.includePrerelease);
  };

  const cancelEdit = () => {
    setEditingKey(null);
    setDraftNote("");
    setDraftPrerelease(false);
  };

  const submitEdit = async (item: GithubFavorite) => {
    const trimmed = draftNote.trim();
    const ok = await onUpdateGithub(item, {
      note: trimmed || null,
      includePrerelease: draftPrerelease,
    });
    if (ok) cancelEdit();
  };

  const needle = keyword.trim().toLowerCase();
  const shownGithub =
    kindFilter === "store"
      ? []
      : githubItems.filter((item) =>
          `${item.owner}/${item.repo} ${item.note ?? ""} ${item.latest ?? ""}`.toLowerCase().includes(needle),
        );
  const shownStore =
    kindFilter === "github"
      ? []
      : storeItems.filter((item) =>
          `${item.title} ${item.productId} ${item.architecture}`.toLowerCase().includes(needle),
        );

  const totalCount = githubItems.length + storeItems.length;
  const shownCount = shownGithub.length + shownStore.length;

  return (
    <Card>
      <CardContent className="p-4">
        <section className="min-w-0 space-y-4" aria-label="关注与收藏">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold">关注与收藏</h2>
            {!loading && totalCount > 0 && (
              <span
                role="status"
                aria-live="polite"
                aria-atomic="true"
                className="text-muted-foreground text-xs tabular-nums"
              >
                当前筛选显示 {shownCount} / {totalCount} 项
              </span>
            )}
            <Button
              type="button"
              className="ml-auto"
              variant="outline"
              size="sm"
              disabled={!!busy || loading || totalCount === 0}
              onClick={onCheckAll}
            >
              {busy === "check-all" ? "正在检查…" : "检查全部"}
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <ToggleGroup
              type="single"
              size="sm"
              value={kindFilter}
              aria-label="按来源筛选收藏"
              onValueChange={(next) => {
                if (next === "all" || next === "github" || next === "store") {
                  setKindFilter(next);
                }
              }}
            >
              <ToggleGroupItem value="all">全部 ({totalCount})</ToggleGroupItem>
              <ToggleGroupItem value="github">GitHub ({githubItems.length})</ToggleGroupItem>
              <ToggleGroupItem value="store">商店 ({storeItems.length})</ToggleGroupItem>
            </ToggleGroup>
            <Input
              className="min-w-44 flex-1"
              aria-label="筛选收藏"
              placeholder="仓库名、软件名称或 Product ID"
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
            />
          </div>

          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
          {notice && (
            <p role="status" className="text-muted-foreground text-xs">
              {notice}
            </p>
          )}

          {loading ? (
            <p role="status" className="text-muted-foreground text-sm">
              正在读取收藏…
            </p>
          ) : totalCount === 0 ? (
            <EmptyState
              className="py-6"
              illustration={<DrawerArt className="w-[160px]" />}
              title={STATE_COPY.empty.title}
              description="在左侧解析 GitHub 仓库或微软商店软件后点击收藏，点击条目即可刷新最新内容。"
              quote={STATE_COPY.empty.quote}
              quoteBy={STATE_COPY.empty.quoteBy}
            />
          ) : shownCount === 0 ? (
            <EmptyState
              className="py-6"
              illustration={<SearchArt className="w-[160px]" />}
              title={STATE_COPY["no-results"].title}
              description="当前筛选词或来源下没有命中任何收藏条目。"
              quote={STATE_COPY["no-results"].quote}
              quoteBy={STATE_COPY["no-results"].quoteBy}
              action={
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setKeyword("");
                    setKindFilter("all");
                  }}
                >
                  {STATE_COPY["no-results"].action}
                </Button>
              }
            />
          ) : (
            <StaggerList className="space-y-3">
              {shownGithub.map((item) => {
                const key = githubFavoriteKey(item);
                const checking = busy === `check:gh:${key}`;
                const editing = editingKey === key;
                const updateAvailable = hasGithubUpdate(item);
                return (
                  <article
                    key={`gh:${key}`}
                    className="bg-background/30 min-w-0 space-y-3 rounded-md border p-3"
                    aria-label={`${item.owner}/${item.repo}`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="outline">GitHub</Badge>
                      <h3 className="min-w-0 flex-1 font-mono text-sm font-medium break-all">
                        {item.owner}/{item.repo}
                      </h3>
                      <span
                        className={
                          updateAvailable
                            ? "bg-primary/10 text-primary rounded px-2 py-0.5 text-xs"
                            : "bg-muted/50 text-muted-foreground rounded px-2 py-0.5 text-xs"
                        }
                      >
                        {statusLabel(checking, item.error, updateAvailable, Boolean(item.latest && item.baseline))}
                      </span>
                    </div>
                    {!editing && (item.note || item.includePrerelease) && (
                      <p className="text-muted-foreground text-xs">
                        {item.note ?? ""}
                        {item.note && item.includePrerelease ? " · " : ""}
                        {item.includePrerelease ? "含预发布" : ""}
                      </p>
                    )}
                    {editing && (
                      <form
                        className="bg-muted/25 space-y-2.5 rounded-md border p-2.5"
                        onSubmit={(event) => {
                          event.preventDefault();
                          void submitEdit(item);
                        }}
                      >
                        <label className="block space-y-1">
                          <span className="text-muted-foreground text-xs">备注</span>
                          <Input
                            aria-label={`${item.owner}/${item.repo} 备注`}
                            maxLength={120}
                            placeholder="例如：常用 CLI、桌面工具"
                            value={draftNote}
                            disabled={!!busy}
                            onChange={(event) => setDraftNote(event.target.value)}
                            onKeyDown={(event) => {
                              if (event.key === "Escape") {
                                event.preventDefault();
                                cancelEdit();
                              }
                            }}
                          />
                        </label>
                        <div className="flex items-center justify-between gap-2">
                          <label
                            htmlFor={`prerelease-${key}`}
                            className="text-muted-foreground cursor-pointer text-xs select-none"
                          >
                            包含预发布版本（prerelease）
                          </label>
                          <Switch
                            id={`prerelease-${key}`}
                            aria-label={`${item.owner}/${item.repo} 包含预发布版本`}
                            checked={draftPrerelease}
                            disabled={!!busy}
                            onCheckedChange={setDraftPrerelease}
                          />
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <Button type="submit" size="sm" disabled={!!busy}>
                            {busy === `update:gh:${key}` ? "正在保存…" : "保存"}
                          </Button>
                          <Button type="button" variant="ghost" size="sm" disabled={!!busy} onClick={cancelEdit}>
                            取消
                          </Button>
                        </div>
                      </form>
                    )}
                    <dl className="bg-muted/30 grid grid-cols-2 gap-3 rounded-md px-3 py-2 text-sm">
                      <div className="min-w-0 space-y-1">
                        <dt className="text-muted-foreground text-xs">已确认</dt>
                        <dd className="font-mono text-xs break-all">{item.baseline ?? "—"}</dd>
                      </div>
                      <div className="min-w-0 space-y-1">
                        <dt className="text-muted-foreground text-xs">最新</dt>
                        <dd className="font-mono text-xs break-all">{item.latest ?? "—"}</dd>
                      </div>
                    </dl>
                    <p className="text-muted-foreground text-xs">上次成功检查：{formatDate(item.checkedAt)}</p>
                    {item.error && (
                      <p role="alert" className="text-destructive text-sm">
                        {item.error}
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <Button type="button" variant="default" size="sm" onClick={() => onOpenGithub(item)}>
                        刷新查看
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={!!busy}
                        onClick={() => onCheckGithub(item)}
                      >
                        检查更新
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={!!busy || !!item.error || !updateAvailable}
                        onClick={() => onAckGithub(item)}
                      >
                        确认当前版本
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={!!busy || editing}
                        onClick={() => startEdit(item)}
                      >
                        编辑
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={!!busy}
                        onClick={() =>
                          void (async () => {
                            const confirmed = await showConfirm(
                              "取消收藏",
                              `移除 ${item.owner}/${item.repo} 后无法撤销；重新收藏时会重新记录已确认版本。`,
                              { confirmText: "取消收藏", cancelText: "保留" },
                            );
                            if (confirmed) onRemoveGithub(item);
                          })()
                        }
                      >
                        取消收藏
                      </Button>
                    </div>
                  </article>
                );
              })}

              {shownStore.map((item) => {
                const key = favoriteKey(item);
                const checking = busy === `check:store:${key}`;
                const updateAvailable = hasStoreUpdate(item);
                return (
                  <article
                    key={`store:${key}`}
                    className="bg-background/30 min-w-0 space-y-3 rounded-md border p-3"
                    aria-label={`${item.title} ${item.architecture}`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="outline">商店</Badge>
                      <h3 className="min-w-0 flex-1 text-sm font-medium break-words">{item.title}</h3>
                      <span
                        className={
                          updateAvailable
                            ? "bg-primary/10 text-primary rounded px-2 py-0.5 text-xs"
                            : "bg-muted/50 text-muted-foreground rounded px-2 py-0.5 text-xs"
                        }
                      >
                        {statusLabel(checking, item.error, updateAvailable, Boolean(item.latest && item.baseline))}
                      </span>
                    </div>
                    <p className="text-muted-foreground text-xs">
                      <span className="font-mono">{item.productId}</span> · {item.architecture}
                    </p>
                    <dl className="bg-muted/30 grid grid-cols-2 gap-3 rounded-md px-3 py-2 text-sm">
                      <div className="min-w-0 space-y-1">
                        <dt className="text-muted-foreground text-xs">已确认</dt>
                        <dd className="font-mono text-xs break-all">{item.baseline ?? "—"}</dd>
                      </div>
                      <div className="min-w-0 space-y-1">
                        <dt className="text-muted-foreground text-xs">最新</dt>
                        <dd className="font-mono text-xs break-all">{item.latest ?? "—"}</dd>
                      </div>
                    </dl>
                    <p className="text-muted-foreground text-xs">上次成功检查：{formatDate(item.checkedAt)}</p>
                    {item.error && (
                      <p role="alert" className="text-destructive text-sm">
                        {item.error}
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="default"
                        size="sm"
                        disabled={!!busy}
                        onClick={() => onQueryStore(item)}
                      >
                        获取下载链接
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={!!busy}
                        onClick={() => onCheckStore(item)}
                      >
                        检查更新
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={!!busy || !!item.error || !updateAvailable}
                        onClick={() => onAckStore(item)}
                      >
                        确认当前版本
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={!!busy}
                        onClick={() =>
                          void (async () => {
                            const confirmed = await showConfirm(
                              "取消收藏",
                              "会从收藏中移除，无法撤销；重新收藏时按当时的最新版本重新记录已确认版本。",
                              { confirmText: "取消收藏", cancelText: "保留" },
                            );
                            if (confirmed) onRemoveStore(item);
                          })()
                        }
                      >
                        取消收藏
                      </Button>
                    </div>
                  </article>
                );
              })}
            </StaggerList>
          )}
        </section>
      </CardContent>
    </Card>
  );
}
