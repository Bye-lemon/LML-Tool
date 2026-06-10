import { renderEc2Form } from "./ec2.js";
import { renderNavForm } from "./nav.js";
import { renderNetworkForm } from "./network.js";
import { renderProxyForm } from "./proxy.js";
import { renderEnvForm } from "./env.js";

/** 根据 featureId 渲染表单并返回 getValue */
export function renderFormEditor(container, featureId, data) {
  container.innerHTML = "";
  if (featureId === "full") {
    container.innerHTML =
      '<p class="empty">完整配置请使用 Raw 模式编辑，或使用左侧分模块编辑器（EC2、网络、代理等）。</p>';
    return { getValue: () => ({}) };
  }
  if (featureId === "ec2") return renderEc2Form(container, data);
  if (featureId === "nav") return renderNavForm(container, data);
  if (featureId === "network") return renderNetworkForm(container, data);
  if (featureId === "proxy") return renderProxyForm(container, data);
  if (featureId === "env") return renderEnvForm(container, data);
  return { getValue: () => ({}) };
}
