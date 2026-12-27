import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { StoreAcquirePanel } from "@/components/proxy-convert/StoreAcquirePanel";
import { UnifiedFavoritesPanel } from "@/components/proxy-convert/UnifiedFavoritesPanel";
import { UniversalProxyConverter } from "@/components/proxy-convert/UniversalProxyConverter";
import {
  githubFavoriteAck,
  githubFavoriteAdd,
  githubFavoriteCheck,
  githubFavoriteKey,
  githubFavoriteRemove,
  githubFavorites,
  githubFavoriteUpdate,
  type GithubFavorite,
} from "@/lib/github-favorites";
import type { ProxySourceSelection } from "@/lib/proxy-converter";
import {
  favoriteKey,
  storeFavoriteAck,
  storeFavoriteAdd,
  storeFavoriteCheck,
  storeFavoriteRemove,
  storeFavorites,
  storeQuery,
  type StoreChannel,
  type StoreFavorite,
  type StoreProduct,
} from "@/lib/store-apps";
import { openUrl } from "@/lib/tauri-commands";

type UnifiedMode = ProxySourceSelection | "store";

function parseModeParam(raw: string | null): UnifiedMode {
  if (raw === "github" || raw === "docker" || raw === "sourceforge" || raw === "store" || raw === "auto") {
    return raw;
  }
  return "auto";
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export default function ProxyConvertPage() {
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const initialQuery = searchParams.get("q") ?? "";
  const initialMode = parseModeParam(searchParams.get("source"));
  const initialRouteKey = `${initialQuery}\u0000${initialMode}`;

  const [lastRouteKey, setLastRouteKey] = useState(initialRouteKey);
  const [mode, setMode] = useState<UnifiedMode>(initialMode);
  const [proxyInput, setProxyInput] = useState(initialMode === "store" ? "" : initialQuery);
  const [proxySource, setProxySource] = useState<ProxySourceSelection>(initialMode === "store" ? "auto" : initialMode);
  const [converterSeq, setConverterSeq] = useState(0);

  const [storeChannel, setStoreChannel] = useState<StoreChannel>("official");
  const [storeInput, setStoreInput] = useState(initialMode === "store" ? initialQuery : "");
  const [storeArch, setStoreArch] = useState("x64");
  const [storeProduct, setStoreProduct] = useState<StoreProduct | null>(null);
  const [storeError, setStoreError] = useState("");
  const [storeNotice, setStoreNotice] = useState("");

  const [githubItems, setGithubItems] = useState<GithubFavorite[]>([]);
  const [storeItems, setStoreItems] = useState<StoreFavorite[]>([]);
  const [favoritesLoading, setFavoritesLoading] = useState(true);
  const [favoritesError, setFavoritesError] = useState("");
  const [favoritesNotice, setFavoritesNotice] = useState("");
  const [busy, setBusy] = useState("");

  const lockRef = useRef(false);
  const mountedRef = useRef(true);

  if (lastRouteKey !== initialRouteKey) {
    setLastRouteKey(initialRouteKey);
    setMode(initialMode);
    if (initialMode === "store") {
      setStoreInput(initialQuery);
      setStoreProduct(null);
      setStoreError("");
      setStoreNotice("");
    } else {
      setProxyInput(initialQuery);
      setProxySource(initialMode);
      setConverterSeq((prev) => prev + 1);
    }
  }

  useEffect(() => {
    mountedRef.current = true;
    let active = true;
    void Promise.allSettled([githubFavorites(), storeFavorites()])
      .then(([ghResult, storeResult]) => {
        if (!active) return;
        if (ghResult.status === "fulfilled") {
          setGithubItems(ghResult.value);
        }
        if (storeResult.status === "fulfilled") {
          setStoreItems(storeResult.value);
        }
        const errs: string[] = [];
        if (ghResult.status === "rejected") errs.push(`GitHub 收藏读取失败：${errorMessage(ghResult.reason)}`);
        if (storeResult.status === "rejected") errs.push(`商店收藏读取失败：${errorMessage(storeResult.reason)}`);
        if (errs.length > 0) setFavoritesError(errs.join("；"));
      })
      .finally(() => {
        if (active) setFavoritesLoading(false);
      });
    return () => {
      active = false;
      mountedRef.current = false;
    };
  }, []);

  async function runExclusive(
    key: string,
    action: () => Promise<void>,
    onError: (message: string) => void = setFavoritesError,
  ) {
    if (lockRef.current) return;
    lockRef.current = true;
    setBusy(key);
    setFavoritesError("");
    setFavoritesNotice("");
    setStoreError("");
    setStoreNotice("");
    try {
      await action();
    } catch (error) {
      if (mountedRef.current) onError(errorMessage(error));
    } finally {
      lockRef.current = false;
      if (mountedRef.current) setBusy("");
    }
  }

  async function executeStoreQuery(value = storeInput, arch = storeArch) {
    setStoreProduct(null);
    const result = await storeQuery(value, arch, storeChannel);
    if (mountedRef.current) {
      setStoreProduct(result);
      setStoreInput(result.productId);
      setStoreArch(arch);
    }
  }

  const handleOpenGithubFavorite = (item: GithubFavorite) => {
    setMode("github");
    setProxySource("github");
    setProxyInput(`https://github.com/${item.owner}/${item.repo}`);
    setConverterSeq((prev) => prev + 1);
    void queryClient.invalidateQueries({ queryKey: ["gh-proxy", "repo", item.owner, item.repo] });
    void queryClient.invalidateQueries({ queryKey: ["gh-proxy", "readme", item.owner, item.repo] });
  };

  const handleFavoriteGithubRepo = (target: { owner: string; repo: string }) => {
    void runExclusive(`add:gh:${target.owner.toLowerCase()}/${target.repo.toLowerCase()}`, async () => {
      const next = await githubFavoriteAdd(target.owner, target.repo);
      if (mountedRef.current) {
        setGithubItems(next);
        setFavoritesNotice(
          `已关注 ${target.owner}/${target.repo}；点击列表中的条目可随时刷新 Releases / 分支 / README。`,
        );
      }
    });
  };

  const handleCheckGithub = (item: GithubFavorite) => {
    void runExclusive(`check:gh:${githubFavoriteKey(item)}`, async () => {
      const next = await githubFavoriteCheck(item);
      if (mountedRef.current) setGithubItems(next);
    });
  };

  const handleUpdateGithub = async (
    item: GithubFavorite,
    patch: { note: string | null; includePrerelease: boolean },
  ): Promise<boolean> => {
    if (lockRef.current) return false;
    const key = githubFavoriteKey(item);
    const prereleaseChanged = item.includePrerelease !== patch.includePrerelease;
    lockRef.current = true;
    setBusy(`update:gh:${key}`);
    setFavoritesError("");
    setFavoritesNotice("");
    try {
      const saved = await githubFavoriteUpdate(item, patch);
      if (mountedRef.current) setGithubItems(saved);
      if (prereleaseChanged) {
        if (mountedRef.current) setBusy(`check:gh:${key}`);
        const checked = await githubFavoriteCheck(item);
        if (mountedRef.current) {
          setGithubItems(checked);
          setFavoritesNotice(`已更新 ${item.owner}/${item.repo} 设置并重新检查版本。`);
        }
      } else if (mountedRef.current) {
        setFavoritesNotice(`已保存 ${item.owner}/${item.repo} 备注。`);
      }
      return true;
    } catch (error) {
      if (mountedRef.current) setFavoritesError(errorMessage(error));
      return false;
    } finally {
      lockRef.current = false;
      if (mountedRef.current) setBusy("");
    }
  };

  const handleAckGithub = (item: GithubFavorite) => {
    void runExclusive(`ack:gh:${githubFavoriteKey(item)}`, async () => {
      const next = await githubFavoriteAck(item);
      if (mountedRef.current) setGithubItems(next);
    });
  };

  const handleRemoveGithub = (item: GithubFavorite) => {
    void runExclusive(`remove:gh:${githubFavoriteKey(item)}`, async () => {
      const next = await githubFavoriteRemove(item);
      if (mountedRef.current) setGithubItems(next);
    });
  };

  const handleCheckStore = (item: StoreFavorite) => {
    void runExclusive(`check:store:${favoriteKey(item)}`, async () => {
      const next = await storeFavoriteCheck(item);
      if (mountedRef.current) setStoreItems(next);
    });
  };

  const handleQueryStoreFavorite = (item: StoreFavorite) => {
    setMode("store");
    setStoreInput(item.productId);
    setStoreArch(item.architecture);
    void runExclusive("store-query", () => executeStoreQuery(item.productId, item.architecture), setStoreError);
  };

  const handleAckStore = (item: StoreFavorite) => {
    void runExclusive(`ack:store:${favoriteKey(item)}`, async () => {
      const next = await storeFavoriteAck(item);
      if (mountedRef.current) setStoreItems(next);
    });
  };

  const handleRemoveStore = (item: StoreFavorite) => {
    void runExclusive(`remove:store:${favoriteKey(item)}`, async () => {
      const next = await storeFavoriteRemove(item);
      if (mountedRef.current) setStoreItems(next);
    });
  };

  const handleCheckAll = () => {
    void runExclusive("check-all", async () => {
      const total = githubItems.length + storeItems.length;
      let failures = 0;
      for (const item of githubItems) {
        if (!mountedRef.current) break;
        setBusy(`check:gh:${githubFavoriteKey(item)}`);
        try {
          const all = await githubFavoriteCheck(item);
          if (mountedRef.current) setGithubItems(all);
          if (all.find((row) => githubFavoriteKey(row) === githubFavoriteKey(item))?.error) failures += 1;
        } catch {
          failures += 1;
        }
      }
      for (const item of storeItems) {
        if (!mountedRef.current) break;
        setBusy(`check:store:${favoriteKey(item)}`);
        try {
          const all = await storeFavoriteCheck(item);
          if (mountedRef.current) setStoreItems(all);
          if (all.find((row) => favoriteKey(row) === favoriteKey(item))?.error) failures += 1;
        } catch {
          failures += 1;
        }
      }
      if (mountedRef.current) {
        setFavoritesNotice(`检查完成：${total} 项，${failures} 项失败。`);
      }
    });
  };

  const favoritedGithubKeys = new Set(githubItems.map((item) => githubFavoriteKey(item)));

  return (
    <PageShell className="space-y-4">
      <ToolPageHead
        title="获取与加速"
        help="统一获取与加速 GitHub（Releases / 分支源码 / README）、Docker 镜像（Dockerfile / Compose / K8s）、SourceForge 与微软商店安装包。右侧收藏统一保存在本机 store-favorites.json，并随配置备份导入导出。rg-adguard 为第三方渠道；商店收藏与更新检查使用官方渠道。"
      />
      <div className="grid items-start gap-4 @min-[64rem]/page:grid-cols-[minmax(0,1.25fr)_minmax(21rem,0.75fr)] @min-[90rem]/page:grid-cols-[minmax(0,1.35fr)_minmax(26rem,0.65fr)]">
        <div className="min-w-0">
          {mode === "store" ? (
            <StoreAcquirePanel
              channel={storeChannel}
              input={storeInput}
              architecture={storeArch}
              product={storeProduct}
              busy={busy}
              loading={favoritesLoading}
              error={storeError}
              notice={storeNotice}
              onSelectProxySource={(nextSource) => {
                setProxySource(nextSource);
                setMode(nextSource);
              }}
              onChannelChange={(nextChannel) => {
                setStoreChannel(nextChannel);
                setStoreProduct(null);
                setStoreError("");
                setStoreNotice("");
              }}
              onInputChange={(value) => {
                setStoreInput(value);
                setStoreProduct(null);
              }}
              onArchitectureChange={(arch) => {
                setStoreArch(arch);
                setStoreProduct(null);
              }}
              onQuery={() => void runExclusive("store-query", () => executeStoreQuery(), setStoreError)}
              onAddFavorite={() =>
                void runExclusive(
                  "store-add",
                  async () => {
                    const next = await storeFavoriteAdd(storeInput, storeArch);
                    if (mountedRef.current) {
                      setStoreItems(next);
                      setStoreNotice("已收藏；重复添加会保留原有版本基准。");
                    }
                  },
                  setStoreError,
                )
              }
              onOpenDownloadUrl={(url) =>
                void runExclusive(
                  "store-open",
                  async () => {
                    await openUrl(url);
                  },
                  setStoreError,
                )
              }
              onCopyDownloadUrl={(url) =>
                void runExclusive(
                  "store-copy",
                  async () => {
                    await navigator.clipboard.writeText(url);
                    if (mountedRef.current) setStoreNotice("下载链接已复制。");
                  },
                  setStoreError,
                )
              }
            />
          ) : (
            <UniversalProxyConverter
              key={`${proxyInput}\u0000${proxySource}\u0000${converterSeq}`}
              initialInput={proxyInput}
              initialSource={proxySource}
              onSelectStore={() => setMode("store")}
              favoritedGithubKeys={favoritedGithubKeys}
              favoriteBusy={Boolean(busy)}
              onFavoriteGithubRepo={handleFavoriteGithubRepo}
            />
          )}
        </div>

        <UnifiedFavoritesPanel
          githubItems={githubItems}
          storeItems={storeItems}
          loading={favoritesLoading}
          busy={busy}
          notice={favoritesNotice}
          error={favoritesError}
          onCheckAll={handleCheckAll}
          onCheckGithub={handleCheckGithub}
          onOpenGithub={handleOpenGithubFavorite}
          onUpdateGithub={handleUpdateGithub}
          onAckGithub={handleAckGithub}
          onRemoveGithub={handleRemoveGithub}
          onCheckStore={handleCheckStore}
          onQueryStore={handleQueryStoreFavorite}
          onAckStore={handleAckStore}
          onRemoveStore={handleRemoveStore}
        />
      </div>
    </PageShell>
  );
}
