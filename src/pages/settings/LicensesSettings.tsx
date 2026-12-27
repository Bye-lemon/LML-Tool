import { useEffect, useState } from "react";
import { getThirdPartyLicenses } from "@/lib/tauri-commands";
import type { ThirdPartyLicenses, ThirdPartyPackage, ThirdPartyLicenseText } from "@/lib/generated/specta-bindings";
import { Search, X } from "@/components/ui/fluent-icons";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/layout/EmptyState";
import { SearchArt } from "@/components/layout/state-art";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { cn } from "@/lib/utils";

type LoadState =
  { status: "loading" } | { status: "ready"; data: ThirdPartyLicenses } | { status: "error"; error: unknown };

function packageKey(pkg: ThirdPartyPackage) {
  return `${pkg.name}@${pkg.version}`;
}

/** 清单随安装包分发，页面直接读取结构化数据；不调用外部程序或文件关联。 */
export default function LicensesSettings() {
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [retryKey, setRetryKey] = useState(0);
  const [query, setQuery] = useState("");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void getThirdPartyLicenses()
      .then((data) => {
        if (alive) setState({ status: "ready", data });
      })
      .catch((error: unknown) => {
        if (alive) setState({ status: "error", error });
      });
    return () => {
      alive = false;
    };
  }, [retryKey]);

  if (state.status === "loading") {
    return (
      <Card as="section" className="space-y-2 p-4" aria-labelledby="licenses-loading-heading">
        <h3 id="licenses-loading-heading" className="text-sm font-semibold">
          第三方许可证
        </h3>
        <p role="status" aria-live="polite" className="text-muted-foreground text-sm">
          正在读取许可证清单…
        </p>
      </Card>
    );
  }

  if (state.status === "error") {
    return (
      <Card as="section" className="p-4" aria-labelledby="licenses-error-heading">
        <h3 id="licenses-error-heading" className="text-sm font-semibold">
          第三方许可证
        </h3>
        <QueryErrorState
          title="读取许可证清单失败"
          error={state.error}
          className="mt-3 py-6"
          onRetry={() => {
            setState({ status: "loading" });
            setRetryKey((key) => key + 1);
          }}
        />
      </Card>
    );
  }

  const { data } = state;
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const filtered = terms.length
    ? data.packages.filter((pkg) => {
        const haystack = `${pkg.name} ${pkg.version} ${pkg.license}`.toLowerCase();
        return terms.every((term) => haystack.includes(term));
      })
    : data.packages;
  const selected = filtered.find((pkg) => packageKey(pkg) === selectedKey) ?? filtered[0] ?? null;
  const licensesById = new Map(data.licenses.map((item) => [item.id, item] as const));
  const selectedLicenses: ThirdPartyLicenseText[] = selected
    ? selected.licenseIds
        .map((id) => licensesById.get(id))
        .filter((item): item is ThirdPartyLicenseText => item !== undefined)
    : [];
  const missingCount = data.packages.filter((pkg) => pkg.licenseIds.length === 0).length;
  const trimmedQuery = query.trim();
  const summary =
    `随应用分发的 Rust 依赖及其许可证全文，依据 Cargo.lock 生成。共 ${data.packages.length} 个库，按文本去重后 ${data.licenses.length} 份全文` +
    (missingCount > 0 ? `；其中 ${missingCount} 个库的发布包未附许可证文件，仅标注 Cargo.toml 声明的许可。` : "。");

  return (
    <div>
      <p className="text-muted-foreground mb-3 max-w-4xl text-xs leading-5">{summary}</p>

      <div className={cn("grid gap-3", selected && "lg:grid-cols-[minmax(15rem,20rem)_minmax(0,1fr)]")}>
        <Card
          as="section"
          aria-labelledby="licenses-libraries-heading"
          className={cn(
            "flex min-w-0 flex-col overflow-hidden",
            filtered.length > 0 ? "h-[min(24rem,52dvh)] lg:h-[min(46rem,72dvh)]" : "min-h-64",
          )}
        >
          <div className="shrink-0 space-y-2 border-b p-3">
            <div className="flex items-baseline justify-between gap-2">
              <h3 id="licenses-libraries-heading" className="text-sm font-semibold">
                库清单
              </h3>
              <span role="status" aria-live="polite" className="text-muted-foreground text-xs tabular-nums">
                {terms.length > 0
                  ? `显示 ${filtered.length} / ${data.packages.length} 个库`
                  : `共 ${data.packages.length} 个库`}
              </span>
            </div>
            <div className="relative">
              <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
              <Input
                type="search"
                className="pr-9 pl-9"
                placeholder="搜索库名、版本或许可标识"
                aria-label="搜索第三方库"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    setQuery("");
                    event.currentTarget.blur();
                  }
                }}
              />
              {query.length > 0 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="absolute top-1/2 right-1 h-8 w-8 -translate-y-1/2"
                  aria-label="清除搜索"
                  onClick={() => setQuery("")}
                >
                  <X className="h-4 w-4" />
                </Button>
              )}
            </div>
          </div>

          {filtered.length === 0 ? (
            <div className="flex min-h-0 flex-1 overflow-y-auto p-2">
              <EmptyState
                className="flex-1"
                illustration={<SearchArt className="w-[132px]" />}
                title="没有匹配的库"
                description={`没有名称、版本或许可证包含「${trimmedQuery}」的库。`}
                action={
                  <Button type="button" size="sm" variant="outline" onClick={() => setQuery("")}>
                    清除关键词
                  </Button>
                }
              />
            </div>
          ) : (
            <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
              {filtered.map((pkg) => {
                const active = selected !== null && packageKey(pkg) === packageKey(selected);
                return (
                  <Button
                    key={packageKey(pkg)}
                    type="button"
                    variant="outline"
                    size="bare"
                    aria-label={`${pkg.name} ${pkg.version}`}
                    aria-pressed={active}
                    onClick={() => setSelectedKey(packageKey(pkg))}
                    className={cn(
                      "interactive-card h-auto w-full rounded-md px-3 py-2 text-left whitespace-normal",
                      active ? "border-primary/50 bg-accent hover:bg-accent" : "bg-control/40",
                    )}
                  >
                    <span className="flex min-w-0 items-baseline justify-between gap-2">
                      <span className="truncate font-mono text-sm font-medium">{pkg.name}</span>
                      <span className="text-muted-foreground shrink-0 font-mono text-xs">{pkg.version}</span>
                    </span>
                    <span className="mt-0.5 flex min-w-0 items-center gap-2 text-xs">
                      <span className="text-muted-foreground truncate font-mono">{pkg.license}</span>
                      {pkg.licenseIds.length === 0 && (
                        <span className="border-warning/30 bg-warning-surface text-warning ml-auto shrink-0 rounded border px-1 text-[10px] leading-4">
                          未附全文
                        </span>
                      )}
                    </span>
                  </Button>
                );
              })}
            </div>
          )}
        </Card>

        {selected && (
          <Card
            as="section"
            aria-labelledby="license-detail-heading"
            className="flex h-[min(32rem,56dvh)] min-w-0 flex-col overflow-hidden lg:h-[min(46rem,72dvh)]"
          >
            <header className="shrink-0 space-y-2 border-b p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <h3 id="license-detail-heading" className="font-mono text-base leading-6 font-semibold break-all">
                  {selected.name}
                </h3>
                <span className="text-muted-foreground font-mono text-xs tabular-nums">{selected.version}</span>
              </div>
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs leading-5">
                <dt className="text-muted-foreground">声明的许可证</dt>
                <dd className="font-mono break-words">{selected.license}</dd>
                <dt className="text-muted-foreground">许可证全文</dt>
                <dd>{selectedLicenses.length > 0 ? `${selectedLicenses.length} 份` : "发布包未附许可证文件"}</dd>
              </dl>
            </header>

            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              {selectedLicenses.length > 0 ? (
                <div className="space-y-6">
                  {selectedLicenses.map((license, index) => {
                    const label = `许可证全文 ${index + 1} / ${selectedLicenses.length}`;
                    return (
                      <section key={license.id} aria-label={label}>
                        {selectedLicenses.length > 1 && (
                          <h4 className="text-muted-foreground mb-2 text-xs font-medium">{label}</h4>
                        )}
                        <pre className="max-w-[92ch] font-mono text-[13px] leading-5 [overflow-wrap:anywhere] whitespace-pre-wrap">
                          {license.text}
                        </pre>
                      </section>
                    );
                  })}
                </div>
              ) : (
                <div className="border-warning/40 bg-warning-surface space-y-1.5 rounded-lg border p-3">
                  <p className="text-warning text-sm font-medium">发布包未附许可证文件</p>
                  <p className="text-foreground text-xs leading-5">
                    这里只记录 Cargo.toml 声明的许可表达式，许可证全文以上游仓库为准。
                  </p>
                  {selected.repository && (
                    <p className="text-muted-foreground text-xs leading-5">
                      上游仓库：<span className="font-mono break-all">{selected.repository}</span>
                    </p>
                  )}
                </div>
              )}
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}
