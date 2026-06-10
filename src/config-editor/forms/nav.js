import { esc, EYE_OFF_ICON, EYE_ON_ICON } from "../shared.js";

export function renderNavForm(container, data) {
  const groups = Array.isArray(data?.groups) ? data.groups : [{ name: "", links: [{ label: "", url: "" }] }];

  container.innerHTML = `
    <div class="config-form-section">
      <h3 class="config-form-section-title">分组与链接</h3>
      <p class="config-form-hint">每个分组下可添加多条链接。</p>
      <div id="config-nav-groups"></div>
      <button type="button" class="btn btn-link" id="config-nav-add-group">+ 添加分组</button>
    </div>
  `;
  const groupsEl = container.querySelector("#config-nav-groups");
  const addGroupBtn = container.querySelector("#config-nav-add-group");

  function addGroup(group = { name: "", links: [{ label: "", url: "" }] }) {
    const links = Array.isArray(group.links) && group.links.length ? group.links : [{ label: "", url: "" }];
    const block = document.createElement("div");
    block.className = "config-form-block config-nav-group";
    block.innerHTML = `
      <div class="config-form-block-head">
        <input type="text" class="config-input config-group-name" placeholder="分组名" value="${esc(group.name)}" />
        <button type="button" class="btn btn-link config-remove-group">删除分组</button>
      </div>
      <div class="config-nav-links"></div>
      <button type="button" class="btn btn-link config-nav-add-link">+ 添加链接</button>
    `;
    const linksWrap = block.querySelector(".config-nav-links");
    links.forEach((link) => {
      const row = document.createElement("div");
      row.className = "config-form-row config-nav-link-row";
      row.innerHTML = `
        <input type="text" class="config-input config-link-label" placeholder="显示名" value="${esc(link.label)}" />
        <input type="text" class="config-input config-link-url" placeholder="https://..." value="${esc(link.url)}" />
        <button type="button" class="btn btn-link config-remove-link">删除</button>
      `;
      row.querySelector(".config-remove-link").addEventListener("click", () => row.remove());
      linksWrap.appendChild(row);
    });
    block.querySelector(".config-nav-add-link").addEventListener("click", () => {
      const row = document.createElement("div");
      row.className = "config-form-row config-nav-link-row";
      row.innerHTML = `
        <input type="text" class="config-input config-link-label" placeholder="显示名" />
        <input type="text" class="config-input config-link-url" placeholder="https://..." />
        <button type="button" class="btn btn-link config-remove-link">删除</button>
      `;
      row.querySelector(".config-remove-link").addEventListener("click", () => row.remove());
      linksWrap.appendChild(row);
    });
    block.querySelector(".config-remove-group").addEventListener("click", () => block.remove());
    groupsEl.appendChild(block);
  }

  groups.forEach((g) => addGroup(g));
  addGroupBtn.addEventListener("click", () => addGroup({ name: "", links: [{ label: "", url: "" }] }));

  return {
    getValue: () => {
      const groupsOut = [];
      container.querySelectorAll(".config-nav-group").forEach((block) => {
        const name = (block.querySelector(".config-group-name")?.value ?? "").trim();
        const links = [];
        block.querySelectorAll(".config-nav-link-row").forEach((row) => {
          const label = (row.querySelector(".config-link-label")?.value ?? "").trim();
          const url = (row.querySelector(".config-link-url")?.value ?? "").trim();
          if (url) links.push({ label: label || url, url });
        });
        if (name || links.length) groupsOut.push({ name: name || "未命名", links });
      });
      return { groups: groupsOut };
    },
  };
}