import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  assignWebstackMirrorSyncInterval,
  clearWebstackMirrorSyncTimer,
  scheduleMirrorLogoHydration,
  setRefreshWebstackMirrorView,
} from "../app/webstack.js";

interface NavLinkDto {
  label: string;
  url: string;
}

interface NavGroupDto {
  name: string;
  links: NavLinkDto[];
}

interface WebstackMirrorItemDto {
  title: string;
  url: string;
  logo?: string | null;
  description?: string | null;
}

interface WebstackMirrorSectionDto {
  heading: string;
  subheading?: string | null;
  items: WebstackMirrorItemDto[];
}

interface WebstackMirrorPayloadDto {
  source_url: string;
  fetched_at_ms?: number | null;
  sections: WebstackMirrorSectionDto[];
  last_sync_error?: string | null;
}

interface GeneralSettings {
  webstack_sync_interval_minutes?: number;
}

type NavTab = "local" | "online";

interface MirrorTocEntry {
  id: string;
  sub: string;
}

interface MirrorTocGroup {
  heading: string;
  entries: MirrorTocEntry[];
  showL2: boolean;
}

function buildMirrorTocGroups(sections: WebstackMirrorSectionDto[]): MirrorTocGroup[] {
  const headingsOrder: string[] = [];
  const byHeading = new Map<string, MirrorTocEntry[]>();

  sections.forEach((sec, i) => {
    const id = `nav-mirror-sec-${i}`;
    const h = sec.heading || "";
    if (!byHeading.has(h)) {
      byHeading.set(h, []);
      headingsOrder.push(h);
    }
    byHeading.get(h)!.push({ id, sub: (sec.subheading || "").trim() });
  });

  return headingsOrder.map((h) => {
    const entries = byHeading.get(h) ?? [];
    const showL2 = entries.length > 1 || (entries.length === 1 && !!entries[0].sub);
    return { heading: h, entries, showL2 };
  });
}

function scrollMirrorTargetIntoMain(scrollEl: HTMLElement | null, targetEl: HTMLElement | null) {
  if (!scrollEl || !targetEl) return;
  const cr = scrollEl.getBoundingClientRect();
  const tr = targetEl.getBoundingClientRect();
  const nextTop = scrollEl.scrollTop + (tr.top - cr.top) - 16;
  scrollEl.scrollTo({ top: Math.max(0, nextTop), behavior: "smooth" });
}

function LocalNavPanel({ groups, groupsError }: { groups: NavGroupDto[]; groupsError: string | null }) {
  if (groupsError) {
    return (
      <>
        <p className="error">{groupsError}</p>
        <p className="empty">可在 ~/.lml-tool/config.toml 的 [[nav.groups]] 段配置导航链接（参见 README）</p>
      </>
    );
  }

  if (!groups.length) {
    return <p className="empty">暂无导航，请在 config.toml 的 [[nav.groups]] 段配置，或使用默认链接</p>;
  }

  return (
    <>
      <p className="nav-hint">点击链接将在系统默认浏览器中打开</p>
      {groups.map((g) => (
        <section key={g.name} className="nav-group">
          <h2 className="nav-group-title">{g.name}</h2>
          <div className="nav-links">
            {(g.links ?? []).map((link) => (
              <Button
                key={`${g.name}-${link.url}`}
                type="button"
                variant="link"
                className="btn-link h-auto px-0"
                onClick={() => invoke("open_url", { url: link.url })}
              >
                {link.label}
              </Button>
            ))}
          </div>
        </section>
      ))}
    </>
  );
}

function MirrorToc({
  groups,
  activeTarget,
  onSelect,
}: {
  groups: MirrorTocGroup[];
  activeTarget: string | null;
  onSelect: (targetId: string) => void;
}) {
  return (
    <aside className="nav-mirror-toc" aria-label="在线镜像目录">
      <div className="nav-mirror-toc-kicker">目录</div>
      {groups.map((group) => (
        <div key={group.heading} className="nav-mirror-toc-group">
          <button
            type="button"
            className={cn("nav-mirror-toc-l1", activeTarget === group.entries[0]?.id && "is-active")}
            onClick={() => group.entries[0] && onSelect(group.entries[0].id)}
          >
            {group.heading}
          </button>
          {group.showL2 &&
            group.entries.map((entry, j) => {
              const label = entry.sub || (group.entries.length > 1 ? `条目 ${j + 1}` : group.heading);
              return (
                <button
                  key={entry.id}
                  type="button"
                  className={cn("nav-mirror-toc-l2", activeTarget === entry.id && "is-active")}
                  onClick={() => onSelect(entry.id)}
                >
                  {label}
                </button>
              );
            })}
        </div>
      ))}
    </aside>
  );
}

function MirrorBody({
  payload,
  bodyRef,
  onOpenUrl,
}: {
  payload: WebstackMirrorPayloadDto;
  bodyRef: React.RefObject<HTMLDivElement | null>;
  onOpenUrl: (url: string) => void;
}) {
  const errBanner =
    payload.last_sync_error && (!payload.sections || payload.sections.length === 0) ? (
      <p className="error nav-mirror-banner">{payload.last_sync_error}</p>
    ) : payload.last_sync_error ? (
      <p className="settings-hint-warn nav-mirror-banner">{payload.last_sync_error}</p>
    ) : null;

  if (!payload.sections?.length) {
    return (
      <div ref={bodyRef}>
        {errBanner}
        <p className="empty nav-mirror-empty">
          暂无镜像数据。请在 <strong>设置 → 通用 → 在线导航镜像</strong> 中点击「立即同步在线导航」，或配置自动同步间隔。
        </p>
      </div>
    );
  }

  return (
    <div ref={bodyRef}>
      {errBanner}
      {payload.sections.map((sec, i) => (
        <section key={`${sec.heading}-${i}`} className="nav-mirror-block" id={`nav-mirror-sec-${i}`}>
          <h2 className="nav-group-title nav-mirror-taxonomy">{sec.heading}</h2>
          {sec.subheading ? <h3 className="nav-mirror-sub">{sec.subheading}</h3> : null}
          <div className="nav-mirror-cards">
            {(sec.items ?? []).map((item) => (
              <button
                key={`${item.url}-${item.title}`}
                type="button"
                className="nav-mirror-card"
                data-url={item.url}
                onClick={() => onOpenUrl(item.url)}
              >
                {item.logo ? (
                  <span className="nav-mirror-card-logo-wrap nav-mirror-logo-slot" data-logo-url={item.logo}>
                    <span className="nav-mirror-card-logo-fallback" aria-hidden="true" />
                  </span>
                ) : (
                  <span className="nav-mirror-card-logo-wrap">
                    <span className="nav-mirror-card-logo-fallback" aria-hidden="true" />
                  </span>
                )}
                <span className="nav-mirror-card-title">{item.title}</span>
                {item.description ? <span className="nav-mirror-card-desc">{item.description}</span> : null}
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

export default function NavPage() {
  const [loading, setLoading] = useState(true);
  const [groups, setGroups] = useState<NavGroupDto[]>([]);
  const [groupsError, setGroupsError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<NavTab>("local");
  const [mirrorPayload, setMirrorPayload] = useState<WebstackMirrorPayloadDto | null>(null);
  const [mirrorLoading, setMirrorLoading] = useState(false);
  const [mirrorError, setMirrorError] = useState<string | null>(null);
  const [activeTocTarget, setActiveTocTarget] = useState<string | null>(null);

  const mirrorMainRef = useRef<HTMLDivElement>(null);
  const mirrorBodyRef = useRef<HTMLDivElement>(null);
  const activeTabRef = useRef<NavTab>(activeTab);

  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);

  const renderMirrorPayload = useCallback((payload: WebstackMirrorPayloadDto) => {
    setMirrorPayload(payload);
    setMirrorError(null);
    setActiveTocTarget(null);
  }, []);

  const showMirrorFromCache = useCallback(async () => {
    setMirrorLoading(true);
    try {
      const payload = await invoke<WebstackMirrorPayloadDto>("load_webstack_mirror_cache");
      renderMirrorPayload(payload);
    } catch (e) {
      setMirrorPayload(null);
      setMirrorError(String(e));
    } finally {
      setMirrorLoading(false);
    }
  }, [renderMirrorPayload]);

  const maybeAutoSyncIfStale = useCallback(async () => {
    let intervalMin = 0;
    try {
      const gen = await invoke<GeneralSettings>("get_general_settings");
      intervalMin = typeof gen?.webstack_sync_interval_minutes === "number" ? gen.webstack_sync_interval_minutes : 0;
    } catch {
      intervalMin = 0;
    }
    if (intervalMin <= 0) return;

    let payload: WebstackMirrorPayloadDto | null = null;
    try {
      payload = await invoke<WebstackMirrorPayloadDto>("load_webstack_mirror_cache");
    } catch {
      return;
    }

    const last = payload?.fetched_at_ms;
    const stale = last == null || Date.now() - last > intervalMin * 60 * 1000;
    if (!stale) return;

    try {
      const fresh = await invoke<WebstackMirrorPayloadDto>("sync_webstack_mirror");
      renderMirrorPayload(fresh);
    } catch {
      /* 保留缓存 UI */
    }
  }, [renderMirrorPayload]);

  const switchNavTab = useCallback(
    (which: NavTab) => {
      setActiveTab(which);
      if (which === "online") {
        void showMirrorFromCache().then(() => maybeAutoSyncIfStale());
      }
    },
    [maybeAutoSyncIfStale, showMirrorFromCache]
  );

  const handleTocSelect = useCallback((targetId: string) => {
    setActiveTocTarget(targetId);
    const targetEl = mirrorMainRef.current?.querySelector<HTMLElement>(`#${targetId}`) ?? null;
    scrollMirrorTargetIntoMain(mirrorMainRef.current, targetEl);
  }, []);

  const handleOpenUrl = useCallback((url: string) => {
    void invoke("open_url", { url });
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const loaded = await invoke<NavGroupDto[]>("load_nav_config");
        if (!cancelled) {
          setGroups(loaded);
          setGroupsError(null);
        }
      } catch (e) {
        if (!cancelled) setGroupsError(String(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    clearWebstackMirrorSyncTimer();

    setRefreshWebstackMirrorView(async () => {
      try {
        const payload = await invoke<WebstackMirrorPayloadDto>("load_webstack_mirror_cache");
        renderMirrorPayload(payload);
      } catch {
        /* ignore */
      }
    });

    let cancelled = false;
    let intervalId: ReturnType<typeof setInterval> | undefined;

    (async () => {
      let intervalMin = 0;
      try {
        const gen = await invoke<GeneralSettings>("get_general_settings");
        intervalMin = typeof gen?.webstack_sync_interval_minutes === "number" ? gen.webstack_sync_interval_minutes : 0;
      } catch {
        intervalMin = 0;
      }

      if (cancelled || intervalMin <= 0) return;

      intervalId = setInterval(() => {
        invoke<WebstackMirrorPayloadDto>("sync_webstack_mirror")
          .then((payload) => {
            if (activeTabRef.current === "online") {
              renderMirrorPayload(payload);
            }
          })
          .catch(() => {});
      }, intervalMin * 60 * 1000);
      assignWebstackMirrorSyncInterval(intervalId);
    })();

    return () => {
      cancelled = true;
      clearWebstackMirrorSyncTimer();
      setRefreshWebstackMirrorView(null);
      if (intervalId != null) clearInterval(intervalId);
    };
  }, [renderMirrorPayload]);

  useEffect(() => {
    if (activeTab !== "online" || !mirrorPayload?.sections?.length) return;
    const root = mirrorBodyRef.current;
    if (!root) return;
    scheduleMirrorLogoHydration(root);
  }, [activeTab, mirrorPayload]);

  const tocGroups = useMemo(
    () => (mirrorPayload?.sections?.length ? buildMirrorTocGroups(mirrorPayload.sections) : []),
    [mirrorPayload]
  );

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl p-6">
        <p className="loading">
          <span className="spinner" />
          加载中…
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto flex h-full min-h-0 max-w-6xl flex-col p-6">
      <ToolPageHead
        kicker="Navigation"
        title="网页导航"
        lead="本地书签分组与在线 webstack 镜像；链接在系统默认浏览器中打开。"
      />

      <div className="net-tabs nav-page-tabs" role="tablist" aria-label="导航来源">
        <button
          type="button"
          className={cn("net-tab", activeTab === "local" && "active")}
          role="tab"
          aria-selected={activeTab === "local"}
          onClick={() => switchNavTab("local")}
        >
          本地导航
        </button>
        <button
          type="button"
          className={cn("net-tab", activeTab === "online" && "active")}
          role="tab"
          aria-selected={activeTab === "online"}
          onClick={() => switchNavTab("online")}
        >
          在线导航镜像
        </button>
      </div>

      <div
        id="nav-panel-local"
        className={cn("net-tab-panel nav-tab-panel", activeTab !== "local" && "net-tab-panel-hidden")}
        role="tabpanel"
      >
        <LocalNavPanel groups={groups} groupsError={groupsError} />
      </div>

      <div
        id="nav-panel-online"
        className={cn("net-tab-panel nav-tab-panel", activeTab !== "online" && "net-tab-panel-hidden")}
        role="tabpanel"
      >
        <div className="nav-mirror-layout">
          {tocGroups.length > 0 ? (
            <MirrorToc groups={tocGroups} activeTarget={activeTocTarget} onSelect={handleTocSelect} />
          ) : (
            <aside className="nav-mirror-toc nav-mirror-toc--hidden" aria-label="在线镜像目录" />
          )}
          <div ref={mirrorMainRef} className="nav-mirror-main">
            {mirrorLoading ? (
              <p className="loading">
                <span className="spinner" />
                加载中…
              </p>
            ) : mirrorError ? (
              <p className="error">{mirrorError}</p>
            ) : mirrorPayload ? (
              <MirrorBody payload={mirrorPayload} bodyRef={mirrorBodyRef} onOpenUrl={handleOpenUrl} />
            ) : (
              <p className="empty nav-mirror-empty">
                暂无镜像数据。请在 <strong>设置 → 通用 → 在线导航镜像</strong> 中点击「立即同步在线导航」，或配置自动同步间隔。
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
