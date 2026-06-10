import { esc, EYE_OFF_ICON, EYE_ON_ICON } from "../shared.js";

export function renderEc2Form(container, data) {
  const raw = data?.tenants || {};
  const tenantIds = Object.keys(raw);
  if (tenantIds.length === 0) tenantIds.push("default");

  container.innerHTML = `
    <div class="config-form-section">
      <h3 class="config-form-section-title">租户与实例</h3>
      <p class="config-form-hint">每个租户对应一套 AWS 凭证与一批机器。凭证以明文写入 config.toml，请限制对本机配置目录的访问，勿共享或提交到版本库。</p>
      <div id="config-ec2-tenants"></div>
      <button type="button" class="btn btn-link" id="config-ec2-add-tenant">+ 添加租户</button>
    </div>
  `;
  const tenantsEl = container.querySelector("#config-ec2-tenants");
  const addBtn = container.querySelector("#config-ec2-add-tenant");

  function addTenantBlock(tenantId, tenantData = {}) {
    const aws = tenantData.aws || {};
    const machines = tenantData.machines || {};
    const machineEntries = Object.entries(machines).map(([k, v]) => ({ key: k, id: v?.id ?? "", alias: v?.alias ?? "" }));
    if (machineEntries.length === 0) machineEntries.push({ key: "", id: "", alias: "" });

    const block = document.createElement("div");
    block.className = "config-form-block config-ec2-tenant";
    block.dataset.tenantId = tenantId;
    block.innerHTML = `
      <div class="config-form-block-head">
        <input type="text" class="config-input config-tenant-id" value="${esc(tenantId)}" placeholder="租户 ID" data-original="${esc(tenantId)}" />
        <button type="button" class="btn btn-link config-remove-tenant" title="删除租户">删除</button>
      </div>
      <div class="config-form-sub">
        <label>AWS 凭证</label>
        <input type="text" class="config-input" name="alias" placeholder="显示名" value="${esc(aws.alias)}" />
        <input type="text" class="config-input" name="region" placeholder="region (如 us-east-1)" value="${esc(aws.region)}" />
        <input type="text" class="config-input" name="access_key_id" placeholder="access_key_id" value="${esc(aws.access_key_id)}" />
        <div class="config-secret-wrap">
          <input type="password" class="config-input" name="secret_access_key" placeholder="secret_access_key" value="${esc(aws.secret_access_key)}" autocomplete="off" />
          <span class="config-secret-actions">
            <button type="button" class="config-secret-toggle" title="显示/隐藏" aria-label="显示密钥">${EYE_OFF_ICON}</button>
          </span>
        </div>
        <div class="config-secret-wrap">
          <input type="password" class="config-input" name="session_token" placeholder="session_token (可选)" value="${esc(aws.session_token)}" autocomplete="off" />
          <span class="config-secret-actions">
            <button type="button" class="config-secret-toggle" title="显示/隐藏" aria-label="显示令牌">${EYE_OFF_ICON}</button>
          </span>
        </div>
      </div>
      <div class="config-form-sub">
        <label>机器列表</label>
        <div class="config-ec2-machines" data-tenant-id="${esc(tenantId)}"></div>
        <button type="button" class="btn btn-link config-ec2-add-machine">+ 添加机器</button>
      </div>
    `;
    const machinesWrap = block.querySelector(".config-ec2-machines");
    machineEntries.forEach((m) => {
      const row = document.createElement("div");
      row.className = "config-form-row config-ec2-machine-row";
      row.innerHTML = `
        <input type="text" class="config-input config-machine-key" placeholder="标识" value="${esc(m.key)}" />
        <input type="text" class="config-input config-machine-id" placeholder="实例 ID" value="${esc(m.id)}" />
        <input type="text" class="config-input config-machine-alias" placeholder="别名" value="${esc(m.alias)}" />
        <button type="button" class="btn btn-link config-remove-machine">删除</button>
      `;
      machinesWrap.appendChild(row);
    });
    block.querySelector(".config-ec2-add-machine").addEventListener("click", () => {
      const row = document.createElement("div");
      row.className = "config-form-row config-ec2-machine-row";
      row.innerHTML = `
        <input type="text" class="config-input config-machine-key" placeholder="标识" />
        <input type="text" class="config-input config-machine-id" placeholder="实例 ID" />
        <input type="text" class="config-input config-machine-alias" placeholder="别名" />
        <button type="button" class="btn btn-link config-remove-machine">删除</button>
      `;
      row.querySelector(".config-remove-machine").addEventListener("click", () => row.remove());
      machinesWrap.appendChild(row);
    });
    block.querySelectorAll(".config-remove-machine").forEach((btn) => {
      btn.addEventListener("click", () => btn.closest(".config-ec2-machine-row")?.remove());
    });
    block.querySelector(".config-remove-tenant").addEventListener("click", () => block.remove());

    block.querySelectorAll(".config-secret-wrap").forEach((wrap) => {
      const input = wrap.querySelector("input");
      const toggleBtn = wrap.querySelector(".config-secret-toggle");
      if (toggleBtn && input) {
        toggleBtn.addEventListener("click", () => {
          const isPass = input.type === "password";
          input.type = isPass ? "text" : "password";
          toggleBtn.innerHTML = isPass ? EYE_ON_ICON : EYE_OFF_ICON;
          toggleBtn.setAttribute("aria-label", isPass ? "隐藏" : "显示");
        });
      }
    });

    tenantsEl.appendChild(block);
  }

  tenantIds.forEach((tid) => addTenantBlock(tid, raw[tid]));
  addBtn.addEventListener("click", () => {
    let n = 0;
    while (document.querySelector(`.config-ec2-tenant[data-tenant-id="tenant_${n}"]`)) n++;
    addTenantBlock(`tenant_${n}`, {});
  });

  return {
    getValue: () => {
      const tenants = {};
      container.querySelectorAll(".config-ec2-tenant").forEach((block) => {
        const tenantId = (block.querySelector(".config-tenant-id")?.value || "").trim() || "default";
        const alias = block.querySelector('input[name="alias"]')?.value ?? "";
        const region = block.querySelector('input[name="region"]')?.value ?? "us-east-1";
        const access_key_id = block.querySelector('input[name="access_key_id"]')?.value ?? "";
        const secret_access_key = block.querySelector('input[name="secret_access_key"]')?.value ?? "";
        const session_token = block.querySelector('input[name="session_token"]')?.value ?? "";
        const machines = {};
        block.querySelectorAll(".config-ec2-machine-row").forEach((row) => {
          const key = (row.querySelector(".config-machine-key")?.value ?? "").trim();
          const id = (row.querySelector(".config-machine-id")?.value ?? "").trim();
          const aliasM = (row.querySelector(".config-machine-alias")?.value ?? "").trim();
          if (key && id && aliasM) machines[key] = { id, alias: aliasM };
        });
        tenants[tenantId] = {
          aws: { alias: alias || undefined, region, access_key_id, secret_access_key, session_token: session_token || undefined },
          machines: Object.keys(machines).length ? machines : undefined,
        };
      });
      return { tenants };
    },
  };
}