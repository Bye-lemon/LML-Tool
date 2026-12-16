import UserEnvironmentPanel, { useUserEnvironment } from "@/components/env/UserEnvironmentPanel";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToolTab } from "@/hooks/useToolTab";
import { ToolConfigContent } from "./ToolConfigPage";
import { RefreshCw } from "@/components/ui/fluent-icons";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { PageShell } from "@/components/layout/PageShell";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

export default function EnvPage() {
  const [activeTab, setActiveTab] = useToolTab("/env", "user", {
    projects: "/env/projects",
    profiles: "/env/profiles",
  });
  const user = useUserEnvironment();
  return (
    <PageShell>
      <ToolPageHead
        title="环境变量"
        help="应用用户环境变量后，请新开终端生效。"
        actions={
          activeTab === "user" ? (
            <>
              <Button type="button" variant="ghost" size="sm" disabled={user.loading} onClick={user.exportEnvironment}>
                导出
              </Button>
              <Button type="button" size="sm" disabled={user.refreshing} onClick={() => void user.refresh()}>
                {user.refreshing ? <Spinner size="sm" /> : <RefreshCw className="h-4 w-4" aria-hidden="true" />}
                刷新
              </Button>
            </>
          ) : undefined
        }
      />
      <Tabs activationMode="manual" value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="h-auto max-w-full flex-wrap justify-start" aria-label="环境变量">
          <TabsTrigger value="user">用户环境变量</TabsTrigger>
          <TabsTrigger value="projects">项目管理</TabsTrigger>
          <TabsTrigger value="profiles">Profile 管理</TabsTrigger>
        </TabsList>
        <TabsContent value="user">
          <UserEnvironmentPanel model={user} />
        </TabsContent>
        <TabsContent value="projects">
          <ToolConfigContent featureId="env-projects" />
        </TabsContent>
        <TabsContent value="profiles">
          <ToolConfigContent featureId="env" />
        </TabsContent>
      </Tabs>
    </PageShell>
  );
}
