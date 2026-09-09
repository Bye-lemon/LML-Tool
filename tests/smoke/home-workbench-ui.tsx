import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import HomePage from "@/pages/HomePage";
import "@/index.css";
// Layout fixture only. Disabled queries and no native bridge; no machine changes.
const client = new QueryClient({ defaultOptions: { queries: { enabled: false, staleTime: Infinity, retry: false } } });
client.setQueryData(["environment-scenes"], {
  scenes: [
    {
      id: "workbench-work",
      name: "工作模式",
      environment: [{ manager: "sdk", profile_id: "office" }],
      mirrors: [
        { source: "npm", scope: "file", value: "https://registry.npmmirror.com/" },
        { source: "pip", scope: "file", value: "https://pypi.org/simple/" },
      ],
      proxy: { enabled: true, server_profile_id: "office", bypass_profile_ids: [], bypass_local: true },
      network: { profile_id: "office", interface: "以太网" },
    },
    {
      id: "workbench-home",
      name: "居家模式",
      environment: [],
      mirrors: [{ source: "npm", scope: "file", value: "https://registry.npmjs.org/" }],
      proxy: { enabled: false, server_profile_id: "", bypass_profile_ids: [], bypass_local: false },
      network: { profile_id: "dhcp", interface: "Wi-Fi" },
    },
  ],
});
client.setQueryData(["environment-scenes", "run"], {
  scene_id: "workbench-work",
  name: "工作模式",
  state: "succeeded",
  started_at_ms: Date.now() - 240000,
  finished_at_ms: Date.now() - 230000,
  steps: [],
  warning: null,
});
client.setQueryData(
  ["workbench-home", "network"],
  [{ name: "以太网", status: "Up", ipv4: ["192.0.2.10"], dns: ["192.0.2.1"] }],
);
client.setQueryData(["workbench-home", "proxy"], {
  enabled: true,
  server: "127.0.0.1:7890",
  proxy_override: "<local>",
});
client.setQueryData(
  ["workbench-home", "env"],
  [
    { manager: "sdk", matched_profile_id: "office" },
    { manager: "npm", matched_profile_id: "company" },
  ],
);
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <MemoryRouter>
      <TooltipProvider>
        <div className="text-muted-foreground border-b p-3 text-xs">
          工作台布局验收 · 数据仅为布局样本，未连接本机配置
        </div>
        <div className="ml-56">
          <HomePage />
        </div>
      </TooltipProvider>
    </MemoryRouter>
  </QueryClientProvider>,
);
