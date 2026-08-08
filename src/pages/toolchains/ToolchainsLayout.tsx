import { NavLink, Outlet } from "react-router-dom";
import { PageShell } from "@/components/layout/PageShell";
import { ROUTES } from "@/lib/routes";
import { cn } from "@/lib/utils";

const TOOLCHAIN_TABS = [
  { to: ROUTES.toolchainsDev, label: "开发环境" },
  { to: ROUTES.toolchainsInstall, label: "安装" },
  { to: ROUTES.toolchainsNode, label: "Node" },
  { to: ROUTES.toolchainsPython, label: "Python" },
  { to: ROUTES.toolchainsBun, label: "Bun" },
  { to: ROUTES.toolchainsGit, label: "Git" },
] as const;

export default function ToolchainsLayout() {
  return (
    <PageShell>
      <nav
        aria-label="工具链子页"
        className="animate-fade-in-up mb-6 flex flex-wrap gap-1 border-b pb-3 motion-reduce:animate-none"
      >
        {TOOLCHAIN_TABS.map(({ to, label }) => (
          <NavLink
            key={to}
            to={to}
            className={({ isActive }) =>
              cn(
                "rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
                isActive
                  ? "bg-foreground text-background"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )
            }
          >
            {label}
          </NavLink>
        ))}
      </nav>
      <Outlet />
    </PageShell>
  );
}
