import { useNavigate } from "react-router-dom";
import { AlertTriangle } from "@/components/ui/fluent-icons";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { PageShell } from "@/components/layout/PageShell";

export function RouteErrorPage() {
  const navigate = useNavigate();

  return (
    <PageShell>
      <Alert variant="destructive" className="max-w-lg">
        <AlertTriangle className="h-4 w-4" />
        <AlertTitle>页面加载失败</AlertTitle>
        <AlertDescription className="space-y-3">
          <p>路由或懒加载模块出错，请返回 Home 后重试。</p>
          <Button type="button" variant="outline" size="sm" onClick={() => navigate("/home")}>
            返回 Home
          </Button>
        </AlertDescription>
      </Alert>
    </PageShell>
  );
}

export function routeErrorElement() {
  return <RouteErrorPage />;
}
