import { createAgent, registerTools } from "@ui-sdk/react/agent";
import type { AgentAction } from "@ui-sdk/react/agent";

/**
 * UI SDK Agent bridge: reads are always available; writes ask the person first;
 * press stays closed unless the control carries data-agent-confirm.
 */
const NAVIGATION_COMPONENTS = new Set(["tabs", "accordion", "collapsible", "table-agent"]);
const NAVIGATION_ACTIONS = new Set(["setOpen", "setQuery"]);
const WRITE_ACTIONS = new Set(["setValue", "setChecked", "setSelected", "clear", "increment", "decrement"]);

function confirmWrite(step: AgentAction) {
  const target = step.label ? `「${step.label}」` : `「${step.component}」`;
  return window.confirm(`允许 Agent 修改 ${target}？\n动作：${step.action}`);
}

function allowAgentStep(step: AgentAction): boolean {
  if (NAVIGATION_ACTIONS.has(step.action)) return true;
  if (step.action === "setValue" && NAVIGATION_COMPONENTS.has(step.component)) return true;
  if (step.action === "press") {
    return step.confirm ? window.confirm(step.confirm) : false;
  }
  if (WRITE_ACTIONS.has(step.action)) return confirmWrite(step);
  return false;
}

export const uiAgent = createAgent({ allow: allowAgentStep });
export const unregisterUiAgentTools = registerTools(uiAgent, { allow: allowAgentStep });

if (typeof window !== "undefined") {
  Object.assign(window, { uiAgent });
}

if (import.meta.hot) {
  import.meta.hot.dispose(unregisterUiAgentTools);
}
