import { Outlet, useOutletContext, useLocation, useNavigate } from "react-router-dom";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageShell } from "./PageShell";
import { ToolPageHead } from "./ToolPageHead";
export const TOOL_CONFIG_NAV = {
  ec2: [
    { path: "/ec2", label: "实例" },
    { path: "/ec2/manage", label: "租户与实例管理" },
  ],
  proxy: [
    { path: "/net/proxy", label: "本地代理" },
    { path: "/net/proxy/manage", label: "代理与排除规则" },
  ],
} as const;
export default function ToolConfigLayout({ tool }: { tool: keyof typeof TOOL_CONFIG_NAV }) {
  const context = useOutletContext();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  return (
    <PageShell>
      <ToolPageHead
        kicker={tool === "ec2" ? "EC2" : "Proxy"}
        title={tool === "ec2" ? "EC2 机器" : "本地代理"}
        help={
          tool === "proxy"
            ? "修改当前 Windows 用户的系统代理。仅遵循系统代理的应用受影响；NLP 模型下载代理请在设置 → 数据与存储中配置。"
            : undefined
        }
      />
      <Tabs activationMode="manual" value={pathname} onValueChange={(path) => navigate(path)}>
        <TabsList aria-label="工具管理" className="h-auto max-w-full flex-wrap justify-start">
          {TOOL_CONFIG_NAV[tool].map((item) => (
            <TabsTrigger key={item.path} value={item.path}>
              {item.label}
            </TabsTrigger>
          ))}
        </TabsList>
        {TOOL_CONFIG_NAV[tool].map((item) => (
          <TabsContent key={item.path} value={item.path}>
            <Outlet context={context} />
          </TabsContent>
        ))}
      </Tabs>
    </PageShell>
  );
}
