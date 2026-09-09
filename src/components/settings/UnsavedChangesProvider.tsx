import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useBeforeUnload, useBlocker } from "react-router-dom";
import { UnsavedChangesContext } from "@/hooks/useUnsavedChanges";
import { useModals } from "@/components/layout/ConfirmProvider";
export function UnsavedChangesProvider({ children }: { children: ReactNode }) {
  const [dirtyIds, setDirtyIds] = useState<Set<string>>(new Set());
  const register = useCallback(
    (id: string, dirty: boolean) =>
      setDirtyIds((previous) => {
        if (previous.has(id) === dirty) return previous;
        const next = new Set(previous);
        if (dirty) next.add(id);
        else next.delete(id);
        return next;
      }),
    [],
  );
  const dirty = dirtyIds.size > 0;
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty && (currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search),
  );
  const { showConfirm } = useModals();
  const prompting = useRef(false);
  useEffect(() => {
    if (blocker.state !== "blocked" || prompting.current) return;
    prompting.current = true;
    void showConfirm("离开未保存的配置", "当前修改尚未保存。离开将丢弃这些修改。", {
      confirmText: "放弃修改并离开",
    }).then((leave) => {
      prompting.current = false;
      if (leave) blocker.proceed();
      else blocker.reset();
    });
  }, [blocker, showConfirm]);
  useBeforeUnload(
    useCallback(
      (event: BeforeUnloadEvent) => {
        if (dirty) {
          event.preventDefault();
          event.returnValue = "";
        }
      },
      [dirty],
    ),
  );
  return <UnsavedChangesContext.Provider value={register}>{children}</UnsavedChangesContext.Provider>;
}
