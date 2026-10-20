import { StrictMode, useCallback, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Button } from "@/components/ui/button";
import { UnsavedChangesContext } from "@/hooks/useUnsavedChanges";
import type { ConfigFormHandle } from "@/pages/settings/config-forms/types";
import { FORM_MIGRATION_CASES } from "./form-migration-cases";
import "@/index.css";

function AcceptancePage() {
  const [selected, setSelected] = useState("ec2");
  const [epoch, setEpoch] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [snapshot, setSnapshot] = useState("");
  const [error, setError] = useState("");
  const ref = useRef<ConfigFormHandle>(null);
  const register = useCallback((_id: string, changed: boolean) => setDirty(changed), []);
  const entry = FORM_MIGRATION_CASES.find((item) => item.id === selected)!;
  const Component = entry.component;
  return (
    <TooltipProvider>
      <UnsavedChangesContext.Provider value={register}>
        <main className="mx-auto max-w-5xl space-y-5 p-6">
          <h1 className="text-xl font-semibold">TanStack Form 一致性验收</h1>
          <p>独立测试数据。保存只生成页面快照，不访问真实配置或服务。</p>
          <div className="flex items-center gap-4">
            <label>
              验收表单{" "}
              <select
                aria-label="验收表单"
                value={selected}
                onChange={(event) => {
                  setSelected(event.target.value);
                  setSnapshot("");
                  setError("");
                }}
              >
                {FORM_MIGRATION_CASES.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.id}
                  </option>
                ))}
              </select>
            </label>
            <output aria-label="未保存状态">{dirty ? "未保存" : "已保存"}</output>
            <Button
              onClick={() => {
                try {
                  setSnapshot(JSON.stringify(ref.current!.getValue(), null, 2));
                  ref.current!.markSaved!();
                  setError("");
                } catch (reason) {
                  setError(String(reason));
                }
              }}
            >
              保存到验收快照
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                setEpoch((value) => value + 1);
                setSnapshot("");
                setError("");
              }}
            >
              重载初始值
            </Button>
          </div>
          {error && <p role="alert">{error}</p>}
          <Component key={`${selected}-${epoch}`} ref={ref} initialData={entry.initialData} />
          {snapshot && (
            <pre aria-label="保存结果" className="overflow-auto rounded border p-4 text-sm">
              {snapshot}
            </pre>
          )}
        </main>
      </UnsavedChangesContext.Provider>
    </TooltipProvider>
  );
}
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AcceptancePage />
  </StrictMode>,
);
