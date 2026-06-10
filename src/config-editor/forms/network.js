import { esc, EYE_OFF_ICON, EYE_ON_ICON } from "../shared.js";

export function renderNetworkForm(container, data) {
  const net = data?.network || {};
  const profiles = net.profiles || {};
  const profileIds = Object.keys(profiles);
  if (profileIds.length === 0) profileIds.push("dhcp");

  container.innerHTML = `
    <div class="config-form-section">
      <h3 class="config-form-section-title">配置剖面 (profiles)</h3>
      <p class="config-form-hint">每个 profile 可设为 dhcp 或 static；static 需填写 IP、掩码、网关。</p>
      <div id="config-network-profiles"></div>
      <button type="button" class="btn btn-link" id="config-network-add-profile">+ 添加剖面</button>
    </div>
  `;
  const profilesEl = container.querySelector("#config-network-profiles");
  const addProfileBtn = container.querySelector("#config-network-add-profile");

  function addProfileBlock(profileId, profile = {}) {
    const mode = profile.mode ?? "dhcp";
    const block = document.createElement("div");
    block.className = "config-form-block config-network-profile";
    block.dataset.profileId = profileId;
    block.innerHTML = `
      <div class="config-form-block-head">
        <input type="text" class="config-input config-profile-id" placeholder="剖面 ID (如 dhcp)" value="${esc(profileId)}" data-original="${esc(profileId)}" />
        <button type="button" class="btn btn-link config-remove-profile">删除</button>
      </div>
      <div class="config-form-sub">
        <input type="text" class="config-input" name="name" placeholder="显示名称" value="${esc(profile.name)}" />
        <select class="config-input" name="mode">
          <option value="dhcp" ${mode === "dhcp" ? "selected" : ""}>DHCP</option>
          <option value="static" ${mode === "static" ? "selected" : ""}>静态 IP</option>
        </select>
      </div>
      <div class="config-form-sub config-network-static" style="${mode === "static" ? "" : "display:none"}">
        <input type="text" class="config-input" name="ip" placeholder="IP" value="${esc(profile.ip)}" />
        <input type="text" class="config-input" name="mask" placeholder="掩码" value="${esc(profile.mask)}" />
        <input type="text" class="config-input" name="gateway" placeholder="网关" value="${esc(profile.gateway)}" />
      </div>
      <div class="config-form-sub config-form-dns">
        <label>DNS</label>
        <select class="config-input config-dns-mode" name="dns_mode">
          <option value="auto" ${isDnsAuto(profile.dns) ? "selected" : ""}>自动 (auto)</option>
          <option value="manual" ${!isDnsAuto(profile.dns) ? "selected" : ""}>手动填写</option>
        </select>
        <div class="config-dns-manual" style="${isDnsAuto(profile.dns) ? "display:none" : ""}">
          <input type="text" class="config-input config-dns-item" name="dns1" placeholder="主 DNS" value="${esc(parseDnsList(profile.dns)[0] || "")}" />
          <input type="text" class="config-input config-dns-item" name="dns2" placeholder="备 DNS（可选）" value="${esc(parseDnsList(profile.dns)[1] || "")}" />
        </div>
      </div>
    `;
    block.querySelector('select[name="mode"]').addEventListener("change", (e) => {
      block.querySelector(".config-network-static").style.display = e.target.value === "static" ? "" : "none";
    });
    block.querySelector(".config-dns-mode").addEventListener("change", (e) => {
      block.querySelector(".config-dns-manual").style.display = e.target.value === "manual" ? "" : "none";
    });
    block.querySelector(".config-remove-profile").addEventListener("click", () => block.remove());
    profilesEl.appendChild(block);
  }

  function isDnsAuto(dns) {
    if (dns == null) return true;
    if (typeof dns === "string") return dns.toLowerCase() === "auto" || !dns.trim();
    if (Array.isArray(dns)) return dns.length === 0;
    return true;
  }

  function parseDnsList(dns) {
    if (dns == null) return [];
    if (typeof dns === "string") return dns.toLowerCase() === "auto" ? [] : dns.split(",").map((s) => s.trim()).filter(Boolean);
    if (Array.isArray(dns)) return dns.slice(0, 2);
    return [];
  }

  profileIds.forEach((pid) => addProfileBlock(pid, profiles[pid]));
  addProfileBtn.addEventListener("click", () => {
    let n = 0;
    while (document.querySelector(`.config-network-profile[data-profile-id="profile_${n}"]`)) n++;
    addProfileBlock(`profile_${n}`, { name: "", mode: "dhcp", dns: "auto" });
  });

  return {
    getValue: () => {
      const profilesOut = {};
      container.querySelectorAll(".config-network-profile").forEach((block) => {
        const profileId = (block.querySelector(".config-profile-id")?.value ?? "").trim() || "unnamed";
        const name = (block.querySelector('input[name="name"]')?.value ?? "").trim();
        const mode = block.querySelector('select[name="mode"]')?.value ?? "dhcp";
        const dnsMode = block.querySelector(".config-dns-mode")?.value ?? "auto";
        const dns1 = (block.querySelector('input[name="dns1"]')?.value ?? "").trim();
        const dns2 = (block.querySelector('input[name="dns2"]')?.value ?? "").trim();
        const dns = dnsMode === "auto" ? "auto" : [dns1, dns2].filter(Boolean).slice(0, 2);
        const p = { name: name || profileId, mode };
        if (mode === "static") {
          p.ip = (block.querySelector('input[name="ip"]')?.value ?? "").trim();
          p.mask = (block.querySelector('input[name="mask"]')?.value ?? "").trim();
          p.gateway = (block.querySelector('input[name="gateway"]')?.value ?? "").trim();
        }
        p.dns = dns;
        profilesOut[profileId] = p;
      });
      return { network: { profiles: profilesOut } };
    },
  };
}