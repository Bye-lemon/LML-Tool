import { Outlet } from "react-router-dom";
import { PageShell } from "@/components/layout/PageShell";

export default function ToolchainsLayout() {
  return (
    <PageShell className="lg:p-4">
      <Outlet />
    </PageShell>
  );
}
