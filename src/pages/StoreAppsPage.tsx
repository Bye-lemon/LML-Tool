import { useEffect, useRef, useState } from "react";
import { useModals } from "@/components/layout/ConfirmProvider";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { StaggerList } from "@/components/layout/motion";
import { EmptyState } from "@/components/layout/EmptyState";
import { DrawerArt, SearchArt } from "@/components/layout/state-art";
import { STATE_COPY } from "@/lib/state-copy";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { openUrl } from "@/lib/tauri-commands";
import {
  favoriteKey,
  hasStoreUpdate,
  storeQuery,
  storeFavorites,
  storeFavoriteAdd,
  storeFavoriteCheck,
  storeFavoriteAck,
  storeFavoriteRemove,
  type StoreFavorite,
  type StoreProduct,
  type StoreChannel,
} from "@/lib/store-apps";

const panel = "min-w-0 space-y-4 rounded-lg border bg-card/70 p-4";
const date = (value: string | null) => (value ? new Date(value).toLocaleString() : "尚未检查");
export default function StoreAppsPage() {
  const { showConfirm } = useModals();
  const [input, setInput] = useState("");
  const [architecture, setArchitecture] = useState("x64");
  const [channel, setChannel] = useState<StoreChannel>("official");
  const [product, setProduct] = useState<StoreProduct | null>(null);
  const [favorites, setFavorites] = useState<StoreFavorite[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [filter, setFilter] = useState("");
  const lock = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    let active = true;
    void storeFavorites()
      .then((all) => {
        if (active) setFavorites(all);
      })
      .catch((e: unknown) => {
        if (active) setError(String(e));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      mounted.current = false;
    };
  }, []);
  async function run(key: string, action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(key);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (e) {
      if (mounted.current) setError(String(e));
    } finally {
      lock.current = false;
      if (mounted.current) setBusy("");
    }
  }
  function update(all: StoreFavorite[]) {
    if (mounted.current) setFavorites(all);
  }
  async function query(value = input, arch = architecture) {
    setProduct(null);
    const result = await storeQuery(value, arch, channel);
    if (mounted.current) {
      setProduct(result);
      setInput(result.productId);
      setArchitecture(arch);
    }
  }
  async function checkAll() {
    let failures = 0;
    for (const f of favorites) {
      if (!mounted.current) break;
      setBusy(`check:${favoriteKey(f)}`);
      try {
        const all = await storeFavoriteCheck(f);
        update(all);
        if (all.find((row) => favoriteKey(row) === favoriteKey(f))?.error) failures++;
      } catch {
        failures++;
      }
    }
    if (mounted.current) setNotice(`检查完成：${favorites.length} 项，${failures} 项失败。`);
  }
  const shown = favorites.filter((f) => `${f.title} ${f.productId}`.toLowerCase().includes(filter.toLowerCase()));
  return (
    <PageShell>
      <ToolPageHead
        title="商店软件"
        help="两个渠道都查询 Retail 安装包（含所选架构与 neutral 包）；rg-adguard 为第三方渠道，结果可能包含多个版本和依赖包。收藏和更新检查使用官方渠道；更新相对已确认版本判断，确认不会安装软件。"
      />
      <div className="grid items-start gap-4 @min-[64rem]/page:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] @min-[90rem]/page:grid-cols-[minmax(0,32rem)_minmax(0,1fr)]">
        <section className={panel} aria-label="商店链接解析">
          <h2 className="text-sm font-semibold">获取安装包</h2>
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              void run("query", () => query());
            }}
          >
            <label className="w-full space-y-2">
              <span className="text-sm">查询与下载渠道</span>
              <NativeSelect
                value={channel}
                disabled={!!busy}
                onChange={(e) => {
                  setChannel(e.target.value as StoreChannel);
                  setProduct(null);
                  setNotice("");
                  setError("");
                }}
              >
                <NativeSelectOption value="official">官方渠道（Microsoft）</NativeSelectOption>
                <NativeSelectOption value="rg-adguard">rg-adguard（第三方渠道）</NativeSelectOption>
              </NativeSelect>
            </label>
            <label className="w-full min-w-0 space-y-2">
              <span className="text-sm">商店链接或 Product ID</span>
              <Input
                value={input}
                placeholder="粘贴商店链接或 12 位 Product ID"
                onChange={(e) => {
                  setInput(e.target.value);
                  setProduct(null);
                }}
                disabled={!!busy}
              />
            </label>
            <label className="mr-auto w-24 space-y-2">
              <span className="text-sm">架构</span>
              <NativeSelect
                value={architecture}
                onChange={(e) => {
                  setArchitecture(e.target.value);
                  setProduct(null);
                }}
                disabled={!!busy}
              >
                {["x64", "arm64", "x86", "arm"].map((arch) => (
                  <NativeSelectOption key={arch} value={arch}>
                    {arch}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </label>
            <Button type="submit" disabled={!!busy || !input.trim()}>
              {busy === "query" ? "正在查询…" : "获取下载链接"}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={!!busy || loading || !input.trim()}
              onClick={() =>
                void run("add", async () => {
                  update(await storeFavoriteAdd(input, architecture));
                  if (mounted.current) setNotice("已收藏；重复添加会保留原有版本基准。");
                })
              }
            >
              {busy === "add" ? "正在收藏…" : "收藏软件"}
            </Button>
          </form>
          {channel === "rg-adguard" && (
            <p className="text-muted-foreground text-sm">查询会将 Product ID 发送给 rg-adguard。</p>
          )}
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
          {notice && (
            <p role="status" className="text-sm">
              {notice}
            </p>
          )}
          {product && (
            <div className="space-y-3 border-t pt-4">
              <h2 className="text-sm font-semibold break-all">
                {product.title} · {product.productId}
              </h2>
              <p className="text-muted-foreground text-xs">
                {channel === "rg-adguard" ? "rg-adguard" : "官方渠道"} · 查询于 {date(product.checkedAt)}
              </p>
              <StaggerList className="space-y-2">
                {product.packages.map((p) => (
                  <div key={p.filename} className="bg-background/30 min-w-0 space-y-3 rounded-md border p-3">
                    <p className="font-mono text-sm break-all">{p.filename}</p>
                    <p className="text-muted-foreground text-sm">
                      {p.architecture} · {p.version} ·{" "}
                      {p.bytes ? `${(p.bytes / 1024 / 1024).toFixed(1)} MiB` : "大小未知"} ·{" "}
                      {p.expiresAt ? `有效期至 ${date(p.expiresAt)}` : "有效期未提供"}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="outline"
                        disabled={!!busy || !p.url}
                        onClick={() =>
                          void run("open", async () => {
                            await openUrl(p.url!);
                          })
                        }
                      >
                        打开下载链接
                      </Button>
                      <Button
                        variant="outline"
                        disabled={!!busy || !p.url}
                        onClick={() =>
                          void run("copy", async () => {
                            await navigator.clipboard.writeText(p.url!);
                            if (mounted.current) setNotice("下载链接已复制。");
                          })
                        }
                      >
                        复制链接
                      </Button>
                    </div>
                    {p.sha256 && (
                      <details className="text-sm">
                        <summary>SHA-256 校验值</summary>
                        <code className="break-all">{p.sha256}</code>
                      </details>
                    )}
                    {p.sha1 && (
                      <details className="text-sm">
                        <summary>SHA-1 校验值</summary>
                        <code className="break-all">{p.sha1}</code>
                      </details>
                    )}
                  </div>
                ))}
              </StaggerList>
              <p className="text-muted-foreground text-xs leading-relaxed">
                链接过期后需重新获取。安装依赖与许可证需另行确认。
              </p>
            </div>
          )}
        </section>
        <section className={panel} aria-label="收藏的软件">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold">收藏的软件</h2>
            {!loading && favorites.length > 0 && (
              <span
                role="status"
                aria-live="polite"
                aria-atomic="true"
                className="text-muted-foreground text-xs tabular-nums"
              >
                当前筛选显示 {shown.length} / {favorites.length} 项
              </span>
            )}
            <Button
              className="ml-auto"
              variant="outline"
              disabled={!!busy || loading || !favorites.length}
              onClick={() => void run("all", checkAll)}
            >
              检查全部
            </Button>
          </div>
          <Input
            className="max-w-sm"
            aria-label="筛选收藏"
            placeholder="软件名称或 Product ID"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          {loading ? (
            <p role="status">正在读取收藏…</p>
          ) : !favorites.length ? (
            <EmptyState
              className="py-6"
              illustration={<DrawerArt className="w-[160px]" />}
              title={STATE_COPY.empty.title}
              description="从上面的软件库搜索并收藏，检查更新会汇总在这里。"
              quote={STATE_COPY.empty.quote}
              quoteBy={STATE_COPY.empty.quoteBy}
            />
          ) : !shown.length ? (
            <EmptyState
              className="py-6"
              illustration={<SearchArt className="w-[160px]" />}
              title={STATE_COPY["no-results"].title}
              description="当前筛选词没有命中任何标题或 Product ID。"
              quote={STATE_COPY["no-results"].quote}
              quoteBy={STATE_COPY["no-results"].quoteBy}
              action={
                <Button type="button" size="sm" variant="outline" onClick={() => setFilter("")}>
                  {STATE_COPY["no-results"].action}
                </Button>
              }
            />
          ) : (
            <StaggerList className="grid gap-3 @min-[90rem]/page:grid-cols-2">
              {shown.map((f) => (
                <article
                  key={favoriteKey(f)}
                  className="bg-background/30 min-w-0 space-y-3 rounded-md border p-3"
                  aria-label={`${f.title} ${f.architecture}`}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="min-w-0 flex-1 font-medium break-words">{f.title}</h3>
                    <span
                      className={
                        hasStoreUpdate(f)
                          ? "bg-primary/10 text-primary rounded px-2 py-1 text-xs"
                          : "bg-muted/50 text-muted-foreground rounded px-2 py-1 text-xs"
                      }
                    >
                      {busy === `check:${favoriteKey(f)}`
                        ? "正在检查…"
                        : f.error
                          ? "检查失败"
                          : hasStoreUpdate(f)
                            ? "有更新"
                            : f.latest && f.baseline
                              ? "未发现更新"
                              : "尚未建立基准"}
                    </span>
                  </div>
                  <p className="text-muted-foreground text-sm">
                    <span className="font-mono text-xs">{f.productId}</span> · {f.architecture}
                  </p>
                  <dl className="bg-muted/30 grid grid-cols-2 gap-3 rounded-md px-3 py-2 text-sm">
                    <div className="min-w-0 space-y-1">
                      <dt className="text-muted-foreground text-xs">已确认</dt>
                      <dd className="font-mono break-all">{f.baseline ?? "—"}</dd>
                    </div>
                    <div className="min-w-0 space-y-1">
                      <dt className="text-muted-foreground text-xs">最新</dt>
                      <dd className="font-mono break-all">{f.latest ?? "—"}</dd>
                    </div>
                  </dl>
                  <p className="text-muted-foreground text-xs">上次成功检查：{date(f.checkedAt)}</p>
                  {f.error && (
                    <p role="alert" className="text-destructive text-sm">
                      {f.error}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!!busy}
                      onClick={() =>
                        void run(`check:${favoriteKey(f)}`, async () => update(await storeFavoriteCheck(f)))
                      }
                    >
                      检查更新
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!!busy}
                      onClick={() => void run("query", () => query(f.productId, f.architecture))}
                    >
                      获取下载链接
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!!busy || !!f.error || !hasStoreUpdate(f)}
                      onClick={() => void run("ack", async () => update(await storeFavoriteAck(f)))}
                    >
                      确认当前版本
                    </Button>
                    <Button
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
                          if (confirmed) await run("remove", async () => update(await storeFavoriteRemove(f)));
                        })()
                      }
                    >
                      取消收藏
                    </Button>
                  </div>
                </article>
              ))}
            </StaggerList>
          )}
        </section>
      </div>
    </PageShell>
  );
}
