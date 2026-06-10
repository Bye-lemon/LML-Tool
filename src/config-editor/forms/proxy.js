import { esc, EYE_OFF_ICON, EYE_ON_ICON } from "../shared.js";

export function renderProxyForm(container, data) {
  const proxy = data?.proxy || {};
  const profiles = proxy.profiles || {};
  const profileIds = Object.keys(profiles);
  if (profileIds.length === 0) profileIds.push("clash");

  container.innerHTML = `
    <div class="config-form-section">
      <h3 class="config-form-section-title">代理剖面 (profiles)</h3>
      <p class="config-form-hint">server 为 host:port；bypass 为分号分隔的排除地址；bypass_local 表示本地地址不走代理。</p>
      <div id="config-proxy-profiles"></div>
      <button type="button" class="btn btn-link" id="config-proxy-add-profile">+ 添加剖面</button>
    </div>
  `;
  const profilesEl = container.querySelector("#config-proxy-profiles");
  const addProfileBtn = container.querySelector("#config-proxy-add-profile");

  function addProfileBlock(profileId, profile = {}) {
    const block = document.createElement("div");
    block.className = "config-form-block config-proxy-profile";
    block.dataset.profileId = profileId;
    block.innerHTML = `
      <div class="config-form-block-head">
        <input type="text" class="config-input config-profile-id" placeholder="剖面 ID (如 clash)" value="${esc(profileId)}" data-original="${esc(profileId)}" />
        <button type="button" class="btn btn-link config-remove-profile">删除</button>
      </div>
      <div class="config-form-sub">
        <input type="text" class="config-input" name="name" placeholder="显示名称" value="${esc(profile.name)}" />
        <input type="text" class="config-input" name="server" placeholder="server (host:port)" value="${esc(profile.server)}" />
        <input type="text" class="config-input" name="bypass" placeholder="bypass 排除列表，分号分隔" value="${esc(profile.bypass)}" />
        <label class="config-form-check-label config-toggle">
          <input type="checkbox" class="config-form-checkbox" name="bypass_local" ${profile.bypass_local ? "checked" : ""} />
          <span class="config-toggle-track" aria-hidden="true"></span>
          <span class="config-toggle-text">本地(Intranet)地址不走代理</span>
        </label>
      </div>
    `;
    block.querySelector(".config-remove-profile").addEventListener("click", () => block.remove());
    profilesEl.appendChild(block);
  }

  profileIds.forEach((pid) => addProfileBlock(pid, profiles[pid]));
  addProfileBtn.addEventListener("click", () => {
    let n = 0;
    while (document.querySelector(`.config-proxy-profile[data-profile-id="profile_${n}"]`)) n++;
    addProfileBlock(`profile_${n}`, { name: "", server: "", bypass: "", bypass_local: true });
  });

  return {
    getValue: () => {
      const profilesOut = {};
      container.querySelectorAll(".config-proxy-profile").forEach((block) => {
        const profileId = (block.querySelector(".config-profile-id")?.value ?? "").trim() || "unnamed";
        const name = (block.querySelector('input[name="name"]')?.value ?? "").trim();
        const server = (block.querySelector('input[name="server"]')?.value ?? "").trim();
        const bypass = (block.querySelector('input[name="bypass"]')?.value ?? "").trim();
        const bypass_local = block.querySelector('input[name="bypass_local"]')?.checked ?? true;
        profilesOut[profileId] = { name: name || profileId, server, bypass, bypass_local };
      });
      return { proxy: { profiles: profilesOut } };
    },
  };
}