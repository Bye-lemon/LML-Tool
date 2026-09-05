import { useCallback } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { NLP_TOOLS, useNlpWorkspace } from "@/lib/nlp-workspace";
import { NlpResourceScope, useNlpResource } from "@/lib/nlp-resources";
import { Braces, ScanText, Diff, Regex } from "lucide-react";

const icons = [Braces, Diff, Regex, ScanText];

function InputResources({ path }: { path: string }) {
  const { text, secondaryText } = useNlpWorkspace(path);
  const primary = useCallback(() => text, [text]);
  const secondary = useCallback(() => secondaryText, [secondaryText]);
  useNlpResource({
    source: path === "/nlp/diff" ? "输入 A" : "当前页输入文本",
    getText: primary,
    description: "此页面独立保留的主输入",
  });
  useNlpResource({
    source: "输入 B",
    getText: secondary,
    description: "文本对比实验室的第二输入",
    enabled: path === "/nlp/diff",
  });
  return null;
}

export default function NlpLayout() {
  const location = useLocation();
  return (
    <div className="min-w-0">
      <div className="bg-background border-b px-4 pt-3 md:px-6">
        <div className="mx-auto max-w-[75rem]">
          <div className="text-muted-foreground mb-3 flex items-center justify-between gap-3 text-xs">
            <span className="font-medium tracking-wide">
              NLP 工具箱 <span className="ml-2 font-normal">评估 · 对比 · 诊断</span>
            </span>
          </div>
          <nav aria-label="NLP 工具导航" className="grid grid-cols-2 gap-1 pb-2 sm:grid-cols-3 xl:flex xl:flex-wrap">
            {NLP_TOOLS.map((tool, index) => {
              const Icon = icons[index];
              return (
                <NavLink
                  key={tool.path}
                  end
                  to={tool.path}
                  className={({ isActive }) =>
                    `focus-geist inline-flex shrink-0 items-center gap-2 rounded-md px-3 py-2 text-xs transition-colors ${isActive ? "bg-foreground text-background font-medium" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`
                  }
                >
                  <Icon className="size-3.5" />
                  {tool.label}
                </NavLink>
              );
            })}
          </nav>
        </div>
      </div>
      <NlpResourceScope path={location.pathname}>
        <InputResources key={location.pathname} path={location.pathname} />
        <Outlet />
      </NlpResourceScope>
    </div>
  );
}
