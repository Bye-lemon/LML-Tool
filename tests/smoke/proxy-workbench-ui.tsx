import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { PageShell } from "@/components/layout/PageShell";
import { queryKeys } from "@/lib/query-client";
import ProxyPage from "@/pages/net/ProxyPage";
import HomePage from "@/pages/HomePage";
import { OverlayHost } from "@ui-sdk/react/overlays";
import { House, Globe, Network, Settings } from "@/components/ui/fluent-icons";
import type { EnvironmentScene } from "@/lib/environment-scenes";
import type { ProxyApplySettings } from "@/lib/tauri-commands";
import "@/index.css";
// Isolated UI fixture. All native commands are intercepted here; no machine changes or external requests.
const parameters = new URLSearchParams(location.search);
const mode = parameters.get("view") === "home";
const state = parameters.get("state") ?? "idle";
document.documentElement.classList.toggle("dark", parameters.get("theme") !== "light");
const client = new QueryClient({ defaultOptions: { queries: { enabled: false, staleTime: Infinity, retry: false } } });
const profiles = [
  {
    profile_id: "local",
    name: "本地地址",
    entries: [
      "localhost",
      "127.*",
      "192.168.*",
      "10.*",
      ...Array.from({ length: 12 }, (_, i) => `172.${i + 16}.*`),
    ].map((pattern) => ({ pattern, comment: "" })),
  },
  { profile_id: "public", name: "公共网站", entries: [{ pattern: "*.baidu.com", comment: "" }] },
  {
    profile_id: "company",
    name: "公司内网",
    entries: [
      { pattern: "*.company.internal", comment: "" },
      { pattern: "192.168.64.*", comment: "" },
    ],
  },
];
const config = {
  default_server_profile: "work",
  default_bypass_profiles: ["local", "public"],
  bypass_local: true,
  use_setup_script: false,
  setup_script_url: "http://127.0.0.1:60202/Proxy.pac",
  server_profiles: [{ profile_id: "work", name: "产品研发部 JHC-VPC", server: "192.168.64.211:8899" }],
  bypass_profiles: profiles,
};
let actual = {
  enabled: true,
  server: "192.168.64.211:8899",
  proxy_override:
    profiles
      .slice(0, 2)
      .flatMap((p) => p.entries.map((e) => e.pattern))
      .join(";") + ";<local>",
  use_setup_script: state === "pac",
  setup_script_url: config.setup_script_url,
  auto_detect: false,
};
let scenes: EnvironmentScene[] = [
  {
    id: "workbench-work",
    name: "工作模式",
    environment: [],
    proxy: null,
    setup_script: { enabled: true, url: config.setup_script_url },
    network: null,
  },
  {
    id: "workbench-home",
    name: "居家模式",
    environment: [],
    proxy: { enabled: false, server_profile_id: "", bypass_profile_ids: [], bypass_local: false },
    setup_script: { enabled: false, url: "" },
    network: null,
  },
];
const savedScenes = sessionStorage.getItem("proxy-workbench-fixture-scenes");
if (savedScenes) scenes = JSON.parse(savedScenes) as EnvironmentScene[];
Object.defineProperty(window, "__TAURI_INTERNALS__", {
  value: {
    invoke: async (command: string, args: Record<string, unknown> = {}) => {
      switch (command) {
        case "load_proxy_config":
          return config;
        case "get_current_proxy_state":
          return actual;
        case "apply_proxy": {
          const selected = args.settings as ProxyApplySettings;
          await new Promise((resolve) => setTimeout(resolve, 350));
          actual = {
            ...actual,
            ...(selected.apply_manual !== false ? { enabled: selected.enabled } : {}),
            ...(selected.apply_setup_script !== false
              ? {
                  use_setup_script: selected.use_setup_script,
                  setup_script_url: selected.setup_script_url,
                }
              : {}),
          };
          client.setQueryData(queryKeys.net.proxyState, actual);
          return "手动代理与设置脚本已应用";
        }
        case "list_environment_scenes":
          return { scenes };
        case "save_environment_scene": {
          const scene = args.scene as EnvironmentScene;
          scenes = [...scenes.filter((saved) => saved.id !== scene.id), structuredClone(scene)];
          sessionStorage.setItem("proxy-workbench-fixture-scenes", JSON.stringify(scenes));
          client.setQueryData(["environment-scenes"], { scenes });
          return null;
        }
        case "load_env_config":
          return { managers: [] };
        case "load_network_config":
          return { profiles: [] };
        case "list_network_interfaces":
          return [];
        default:
          throw new Error(`Blocked fixture command: ${command}`);
      }
    },
  },
});
client.setQueryData(queryKeys.net.proxyConfig, config);
client.setQueryData(queryKeys.net.proxyState, actual);
if (state === "error")
  client
    .getQueryCache()
    .find({ queryKey: queryKeys.net.proxyState })
    ?.setState({ status: "error", error: new Error("无法读取 Windows 代理设置，请刷新后重试") });
client.setQueryData(["environment-scenes"], { scenes });
client.setQueryData(["environment-scenes", "run"], null);
client.setQueryData(["workbench-home", "proxy"], actual);
client.setQueryData(
  ["workbench-home", "network"],
  [{ name: "以太网", ipv4: ["192.168.64.211"], dns: ["192.168.64.1"], status: "Up" }],
);
client.setQueryData(["workbench-home", "env"], []);
client.setQueryData(["workbench-home", "public-ip"], { ip: "203.0.113.10", country: "", region: "", city: "" });
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <MemoryRouter>
      <TooltipProvider>
        <aside className="fixed inset-y-0 left-0 hidden w-52 border-r p-4 md:block">
          <p className="mb-8 font-semibold">英平的工具箱</p>
          <nav className="space-y-2 text-sm">
            {[
              [House, "工作台"],
              [Globe, "本地代理"],
              [Network, "网卡配置"],
              [Settings, "环境变量"],
            ].map(([Icon, label]) => {
              const ItemIcon = Icon as typeof House;
              return (
                <div
                  key={String(label)}
                  className={`flex items-center gap-3 rounded-md px-3 py-3 ${label === (mode ? "工作台" : "本地代理") ? "bg-accent" : "text-muted-foreground"}`}
                >
                  <ItemIcon className="h-4 w-4" />
                  {String(label)}
                </div>
              );
            })}
          </nav>
        </aside>
        <main className="md:ml-52">
          {mode ? (
            <HomePage />
          ) : (
            <PageShell>
              <ToolPageHead title="本地代理" />
              <ProxyPage embedded />
            </PageShell>
          )}
        </main>
        <OverlayHost />
      </TooltipProvider>
    </MemoryRouter>
  </QueryClientProvider>,
);
