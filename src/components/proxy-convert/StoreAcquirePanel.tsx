import { StaggerList } from "@/components/layout/motion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { PROXY_SOURCE_OPTIONS, type ProxySourceSelection } from "@/lib/proxy-converter";
import type { StoreChannel, StoreProduct } from "@/lib/store-apps";

const formatDate = (value: string | null) => (value ? new Date(value).toLocaleString() : "尚未检查");

interface StoreAcquirePanelProps {
  channel: StoreChannel;
  input: string;
  architecture: string;
  product: StoreProduct | null;
  busy: string;
  loading: boolean;
  error: string;
  notice: string;
  onSelectProxySource: (source: ProxySourceSelection) => void;
  onChannelChange: (channel: StoreChannel) => void;
  onInputChange: (value: string) => void;
  onArchitectureChange: (arch: string) => void;
  onQuery: () => void;
  onAddFavorite: () => void;
  onOpenDownloadUrl: (url: string) => void;
  onCopyDownloadUrl: (url: string) => void;
}

export function StoreAcquirePanel({
  channel,
  input,
  architecture,
  product,
  busy,
  loading,
  error,
  notice,
  onSelectProxySource,
  onChannelChange,
  onInputChange,
  onArchitectureChange,
  onQuery,
  onAddFavorite,
  onOpenDownloadUrl,
  onCopyDownloadUrl,
}: StoreAcquirePanelProps) {
  return (
    <Card>
      <CardContent className="space-y-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <ToggleGroup
            type="single"
            size="sm"
            value="store"
            aria-label="来源识别模式"
            onValueChange={(next) => {
              if (!next || next === "store") return;
              onSelectProxySource(next as ProxySourceSelection);
            }}
          >
            {PROXY_SOURCE_OPTIONS.map((option) => (
              <ToggleGroupItem key={option.value} value={option.value}>
                {option.label}
              </ToggleGroupItem>
            ))}
            <ToggleGroupItem value="store">微软商店</ToggleGroupItem>
          </ToggleGroup>
          <Badge variant="outline">已锁定：微软商店</Badge>
        </div>

        <section className="space-y-4" aria-label="商店链接解析">
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              onQuery();
            }}
          >
            <label className="w-full space-y-2">
              <span className="text-sm">查询与下载渠道</span>
              <NativeSelect
                value={channel}
                disabled={!!busy}
                onChange={(event) => onChannelChange(event.target.value as StoreChannel)}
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
                onChange={(event) => onInputChange(event.target.value)}
                disabled={!!busy}
              />
            </label>
            <label className="mr-auto w-24 space-y-2">
              <span className="text-sm">架构</span>
              <NativeSelect
                value={architecture}
                onChange={(event) => onArchitectureChange(event.target.value)}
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
              {busy === "store-query" ? "正在查询…" : "获取下载链接"}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={!!busy || loading || !input.trim()}
              onClick={onAddFavorite}
            >
              {busy === "store-add" ? "正在收藏…" : "收藏软件"}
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
                {channel === "rg-adguard" ? "rg-adguard" : "官方渠道"} · 查询于 {formatDate(product.checkedAt)}
              </p>
              <StaggerList className="space-y-2">
                {product.packages.map((pkg) => (
                  <div key={pkg.filename} className="bg-background/30 min-w-0 space-y-3 rounded-md border p-3">
                    <p className="font-mono text-sm break-all">{pkg.filename}</p>
                    <p className="text-muted-foreground text-sm">
                      {pkg.architecture} · {pkg.version} ·{" "}
                      {pkg.bytes ? `${(pkg.bytes / 1024 / 1024).toFixed(1)} MiB` : "大小未知"} ·{" "}
                      {pkg.expiresAt ? `有效期至 ${formatDate(pkg.expiresAt)}` : "有效期未提供"}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        disabled={!!busy || !pkg.url}
                        onClick={() => pkg.url && onOpenDownloadUrl(pkg.url)}
                      >
                        打开下载链接
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={!!busy || !pkg.url}
                        onClick={() => pkg.url && onCopyDownloadUrl(pkg.url)}
                      >
                        复制链接
                      </Button>
                    </div>
                    {pkg.sha256 && (
                      <details className="text-sm">
                        <summary>SHA-256 校验值</summary>
                        <code className="break-all">{pkg.sha256}</code>
                      </details>
                    )}
                    {pkg.sha1 && (
                      <details className="text-sm">
                        <summary>SHA-1 校验值</summary>
                        <code className="break-all">{pkg.sha1}</code>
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
      </CardContent>
    </Card>
  );
}
