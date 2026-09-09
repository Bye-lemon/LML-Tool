import { useCallback } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { useNlpWorkspace } from "@/lib/nlp-workspace";
import { NlpResourceScope, useNlpResource } from "@/lib/nlp-resources";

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
      <NlpResourceScope path={location.pathname}>
        <InputResources key={location.pathname} path={location.pathname} />
        <Outlet />
      </NlpResourceScope>
    </div>
  );
}
