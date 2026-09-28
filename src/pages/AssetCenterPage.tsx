import { useSearchParams } from "react-router-dom";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import ModelResourcesPage from "./ModelResourcesPage";
import PodmanImagesPage from "./toolchains/PodmanImagesPage";
import { Boxes, Container } from "lucide-react";

export default function AssetCenterPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "images" ? "images" : "models";
  return (
    <PageShell>
      <ToolPageHead title="资产中心" />
      <Tabs value={tab} onValueChange={(value) => setParams({ tab: value })}>
        <TabsList aria-label="资产类型">
          <TabsTrigger value="models">
            <Boxes className="size-4" />
            模型仓库
          </TabsTrigger>
          <TabsTrigger value="images">
            <Container className="size-4" />
            容器镜像
          </TabsTrigger>
        </TabsList>
        <TabsContent value="models" forceMount hidden={tab !== "models"}>
          <ModelResourcesPage embedded />
        </TabsContent>
        <TabsContent value="images" forceMount hidden={tab !== "images"}>
          <PodmanImagesPage embedded />
        </TabsContent>
      </Tabs>
    </PageShell>
  );
}
