import { invoke } from "@tauri-apps/api/core";
import { escapeHtml, renderToolPageHead } from "../meta.js";
import {
  clearWebstackMirrorSyncTimer,
  scheduleMirrorLogoHydration,
  setRefreshWebstackMirrorView,
  assignWebstackMirrorSyncInterval,
} from "../webstack.js";

export async function renderNav(container) {
  clearWebstackMirrorSyncTimer();
  container.innerHTML = `<p class="loading"><span class="spinner"></span>加载中…</p>`;

  let groups = [];
  let groupsError = null;
  try {
    groups = await invoke("load_nav_config");
  } catch (e) {
    groupsError = String(e);
  }

  container.innerHTML = `
    ${renderToolPageHead({
      kicker: "Navigation",
      title: "网页导航",
      lead: "本地书签分组与在线 webstack 镜像；链接在系统默认浏览器中打开。",
    })}
    <div class="net-tabs nav-page-tabs" role="tablist" aria-label="导航来源">
      <button type="button" class="net-tab active" role="tab" data-nav-tab="local" aria-selected="true">本地导航</button>
      <button type="button" class="net-tab" role="tab" data-nav-tab="online" aria-selected="false">在线导航镜像</button>
    </div>
    <div id="nav-panel-local" class="net-tab-panel nav-tab-panel" role="tabpanel">
      <div id="nav-local-inner"></div>
    </div>
    <div id="nav-panel-online" class="net-tab-panel nav-tab-panel net-tab-panel-hidden" role="tabpanel">
      <div class="nav-mirror-layout">
        <aside id="nav-mirror-toc" class="nav-mirror-toc nav-mirror-toc--hidden" aria-label="在线镜像目录"></aside>
        <div class="nav-mirror-main">
          <div id="nav-mirror-body"></div>
        </div>
      </div>
    </div>
  `;

  const panelLocal = container.querySelector("#nav-panel-local");
  const panelOnline = container.querySelector("#nav-panel-online");
  const tabLocal = container.querySelector('[data-nav-tab="local"]');
  const tabOnline = container.querySelector('[data-nav-tab="online"]');
  const localInner = container.querySelector("#nav-local-inner");
  const mirrorBody = container.querySelector("#nav-mirror-body");
  const mirrorMain = container.querySelector(".nav-mirror-main");
  const mirrorToc = container.querySelector("#nav-mirror-toc");

  function scrollMirrorTargetIntoMain(scrollEl, targetEl) {
    if (!scrollEl || !targetEl) return;
    const cr = scrollEl.getBoundingClientRect();
    const tr = targetEl.getBoundingClientRect();
    const nextTop = scrollEl.scrollTop + (tr.top - cr.top) - 16;
    scrollEl.scrollTo({ top: Math.max(0, nextTop), behavior: "smooth" });
  }

  function buildMirrorTocHtml(sections) {
    const headingsOrder = [];
    const byHeading = new Map();
    for (let i = 0; i < sections.length; i++) {
      const sec = sections[i];
      const id = `nav-mirror-sec-${i}`;
      const h = sec.heading || "";
      if (!byHeading.has(h)) {
        byHeading.set(h, []);
        headingsOrder.push(h);
      }
      byHeading.get(h).push({ id, sub: (sec.subheading || "").trim() });
    }
    let html = `<div class="nav-mirror-toc-kicker">目录</div>`;
    for (const h of headingsOrder) {
      const entries = byHeading.get(h);
      const showL2 = entries.length > 1 || (entries.length === 1 && entries[0].sub);
      html += `<div class="nav-mirror-toc-group">`;
      html += `<button type="button" class="nav-mirror-toc-l1" data-target="${entries[0].id}">${escapeHtml(h)}</button>`;
      if (showL2) {
        entries.forEach((e, j) => {
          const label = e.sub || (entries.length > 1 ? `条目 ${j + 1}` : h);
          html += `<button type="button" class="nav-mirror-toc-l2" data-target="${e.id}">${escapeHtml(label)}</button>`;
        });
      }
      html += `</div>`;
    }
    return html;
  }

  function bindMirrorToc(tocRoot, scrollContainer) {
    tocRoot.querySelectorAll("[data-target]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-target");
        if (!id || !scrollContainer) return;
        const el = scrollContainer.querySelector(`#${id}`);
        scrollMirrorTargetIntoMain(scrollContainer, el);
        tocRoot.querySelectorAll(".nav-mirror-toc-l1, .nav-mirror-toc-l2").forEach((b) => b.classList.remove("is-active"));
        btn.classList.add("is-active");
      });
    });
  }

  function renderLocalPanel() {
    if (groupsError) {
      localInner.innerHTML = `
        <p class="error">${escapeHtml(groupsError)}</p>
        <p class="empty">可在 ~/.lml-tool/config.toml 的 [[nav.groups]] 段配置导航链接（参见 README）</p>
      `;
      return;
    }
    if (!groups || groups.length === 0) {
      localInner.innerHTML = `<p class="empty">暂无导航，请在 config.toml 的 [[nav.groups]] 段配置，或使用默认链接</p>`;
      return;
    }
    localInner.innerHTML = `<p class="nav-hint">点击链接将在系统默认浏览器中打开</p><div id="nav-groups"></div>`;
    const wrap = localInner.querySelector("#nav-groups");
    for (const g of groups) {
      const section = document.createElement("section");
      section.className = "nav-group";
      section.innerHTML = `<h2 class="nav-group-title">${escapeHtml(g.name)}</h2><div class="nav-links"></div>`;
      const linksEl = section.querySelector(".nav-links");
      for (const link of g.links || []) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "btn btn-link";
        btn.textContent = link.label;
        btn.dataset.url = link.url;
        btn.addEventListener("click", () => invoke("open_url", { url: link.url }));
        linksEl.appendChild(btn);
      }
      wrap.appendChild(section);
    }
  }

  function bindMirrorCardClicks(root) {
    root.querySelectorAll(".nav-mirror-card[data-url]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const u = btn.getAttribute("data-url");
        if (u) invoke("open_url", { url: u });
      });
    });
  }

  function renderMirrorPayload(payload) {
    const errBanner =
      payload?.last_sync_error && (!payload?.sections || payload.sections.length === 0)
        ? `<p class="error nav-mirror-banner">${escapeHtml(payload.last_sync_error)}</p>`
        : payload?.last_sync_error
          ? `<p class="settings-hint-warn nav-mirror-banner">${escapeHtml(payload.last_sync_error)}</p>`
          : "";
    if (!payload?.sections?.length) {
      if (mirrorToc) {
        mirrorToc.innerHTML = "";
        mirrorToc.classList.add("nav-mirror-toc--hidden");
      }
      mirrorBody.innerHTML =
        errBanner +
        `<p class="empty nav-mirror-empty">暂无镜像数据。请在 <strong>设置 → 通用 → 在线导航镜像</strong> 中点击「立即同步在线导航」，或配置自动同步间隔。</p>`;
      return;
    }
    if (mirrorToc) {
      mirrorToc.innerHTML = buildMirrorTocHtml(payload.sections);
      mirrorToc.classList.remove("nav-mirror-toc--hidden");
      bindMirrorToc(mirrorToc, mirrorMain);
    }
    const blocks = payload.sections
      .map((sec, i) => {
        const sub = sec.subheading
          ? `<h3 class="nav-mirror-sub">${escapeHtml(sec.subheading)}</h3>`
          : "";
        const cards = (sec.items || [])
          .map((item) => {
            const logo = item.logo
              ? `<span class="nav-mirror-card-logo-wrap nav-mirror-logo-slot" data-logo-url="${escapeHtml(item.logo)}"><span class="nav-mirror-card-logo-fallback" aria-hidden="true"></span></span>`
              : `<span class="nav-mirror-card-logo-wrap"><span class="nav-mirror-card-logo-fallback" aria-hidden="true"></span></span>`;
            const desc = item.description
              ? `<span class="nav-mirror-card-desc">${escapeHtml(item.description)}</span>`
              : "";
            return `<button type="button" class="nav-mirror-card" data-url="${escapeHtml(item.url)}">
        ${logo}
        <span class="nav-mirror-card-title">${escapeHtml(item.title)}</span>
        ${desc}
      </button>`;
          })
          .join("");
        return `<section class="nav-mirror-block" id="nav-mirror-sec-${i}">
      <h2 class="nav-group-title nav-mirror-taxonomy">${escapeHtml(sec.heading)}</h2>
      ${sub}
      <div class="nav-mirror-cards">${cards}</div>
    </section>`;
      })
      .join("");
    mirrorBody.innerHTML = errBanner + blocks;
    bindMirrorCardClicks(mirrorBody);
    scheduleMirrorLogoHydration(mirrorBody);
  }

  async function showMirrorFromCache() {
    try {
      const payload = await invoke("load_webstack_mirror_cache");
      renderMirrorPayload(payload);
    } catch (e) {
      if (mirrorToc) {
        mirrorToc.innerHTML = "";
        mirrorToc.classList.add("nav-mirror-toc--hidden");
      }
      mirrorBody.innerHTML = `<p class="error">${escapeHtml(String(e))}</p>`;
    }
  }

  async function maybeAutoSyncIfStale() {
    let intervalMin = 0;
    try {
      const gen = await invoke("get_general_settings");
      intervalMin =
        gen && typeof gen.webstack_sync_interval_minutes === "number" ? gen.webstack_sync_interval_minutes : 0;
    } catch {
      intervalMin = 0;
    }
    if (intervalMin <= 0) return;
    let payload = null;
    try {
      payload = await invoke("load_webstack_mirror_cache");
    } catch {
      return;
    }
    const last = payload?.fetched_at_ms;
    const stale = last == null || Date.now() - last > intervalMin * 60 * 1000;
    if (stale) {
      try {
        const fresh = await invoke("sync_webstack_mirror");
        renderMirrorPayload(fresh);
      } catch {
        /* 保留缓存 UI */
      }
    }
  }

  function switchNavTab(which) {
    const isOnline = which === "online";
    tabLocal.classList.toggle("active", !isOnline);
    tabOnline.classList.toggle("active", isOnline);
    tabLocal.setAttribute("aria-selected", (!isOnline).toString());
    tabOnline.setAttribute("aria-selected", isOnline.toString());
    panelLocal.classList.toggle("net-tab-panel-hidden", isOnline);
    panelOnline.classList.toggle("net-tab-panel-hidden", !isOnline);
    if (isOnline) {
      showMirrorFromCache().then(() => maybeAutoSyncIfStale());
    }
  }

  tabLocal.addEventListener("click", () => switchNavTab("local"));
  tabOnline.addEventListener("click", () => switchNavTab("online"));

  renderLocalPanel();

  setRefreshWebstackMirrorView(async () => {
    try {
      const payload = await invoke("load_webstack_mirror_cache");
      renderMirrorPayload(payload);
    } catch {
      /* ignore */
    }
  });

  let intervalMin = 0;
  try {
    const gen = await invoke("get_general_settings");
    intervalMin =
      gen && typeof gen.webstack_sync_interval_minutes === "number" ? gen.webstack_sync_interval_minutes : 0;
  } catch {
    intervalMin = 0;
  }
  if (intervalMin > 0) {
    assignWebstackMirrorSyncInterval(setInterval(() => {
      invoke("sync_webstack_mirror")
        .then((payload) => {
          if (!panelOnline.classList.contains("net-tab-panel-hidden")) {
            renderMirrorPayload(payload);
          }
        })
        .catch(() => {});
    }, intervalMin * 60 * 1000));
  }
}
