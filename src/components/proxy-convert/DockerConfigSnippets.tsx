import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Check, Copy } from "@/components/ui/fluent-icons";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { GH_PROXY_NODES } from "@/lib/gh-proxy";
import { buildDockerConfigSnippets } from "@/lib/proxy-converter";

interface DockerConfigSnippetsProps {
  image: string;
  copiedId: string | null;
  onCopy: (text: string, id: string) => void;
}

const DEFAULT_NODE = GH_PROXY_NODES.find((node) => node.recommended) ?? GH_PROXY_NODES[0];

export function DockerConfigSnippets({ image, copiedId, onCopy }: DockerConfigSnippetsProps) {
  const [nodeDomain, setNodeDomain] = useState<string>(DEFAULT_NODE.domain);
  const [activeTab, setActiveTab] = useState<string>("dockerfile");

  const snippets = buildDockerConfigSnippets(nodeDomain, image);
  const activeSnippet =
    activeTab === "compose" ? snippets.compose : activeTab === "kubernetes" ? snippets.kubernetes : snippets.dockerfile;
  const copyKey = `docker-snippet-${activeTab}-${nodeDomain}`;
  const copied = copiedId === copyKey;

  return (
    <Card>
      <CardContent className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold">容器配置片段</h3>
            <Badge variant="secondary" className="max-w-full font-mono text-xs break-all">
              {snippets.mirrorImage}
            </Badge>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-muted-foreground text-xs">加速节点</span>
            <div className="min-w-52">
              <Select value={nodeDomain} onValueChange={setNodeDomain}>
                <SelectTrigger aria-label="选择配置片段加速节点" className="text-xs">
                  <SelectValue placeholder="选择加速节点" />
                </SelectTrigger>
                <SelectContent>
                  {GH_PROXY_NODES.map((node) => (
                    <SelectItem key={node.id} value={node.domain} className="text-xs">
                      {node.name}（{node.domain}）
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </div>

        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <TabsList>
            <TabsTrigger value="dockerfile">Dockerfile</TabsTrigger>
            <TabsTrigger value="compose">Docker Compose</TabsTrigger>
            <TabsTrigger value="kubernetes">Kubernetes</TabsTrigger>
          </TabsList>
          <TabsContent value="dockerfile" className="space-y-2.5">
            <pre className="bg-muted/40 overflow-x-auto rounded-md border p-3 font-mono text-xs leading-relaxed select-all">
              {snippets.dockerfile}
            </pre>
          </TabsContent>
          <TabsContent value="compose" className="space-y-2.5">
            <pre className="bg-muted/40 overflow-x-auto rounded-md border p-3 font-mono text-xs leading-relaxed select-all">
              {snippets.compose}
            </pre>
          </TabsContent>
          <TabsContent value="kubernetes" className="space-y-2.5">
            <pre className="bg-muted/40 overflow-x-auto rounded-md border p-3 font-mono text-xs leading-relaxed select-all">
              {snippets.kubernetes}
            </pre>
          </TabsContent>
        </Tabs>

        <div className="flex justify-end">
          <Button
            type="button"
            size="sm"
            variant={copied ? "default" : "outline"}
            onClick={() => onCopy(activeSnippet, copyKey)}
          >
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            复制配置片段
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
