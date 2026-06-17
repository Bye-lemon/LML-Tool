import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { LML_CONFIG_CHANGED_EVENT, invalidateConfigFeature } from "@/lib/config-events";

export function useConfigChangeInvalidation() {
  const qc = useQueryClient();

  useEffect(() => {
    const onChange = (e: Event) => {
      const fid = (e as CustomEvent<{ featureId?: string }>).detail?.featureId;
      if (fid) invalidateConfigFeature(qc, fid);
    };
    document.addEventListener(LML_CONFIG_CHANGED_EVENT, onChange);
    return () => document.removeEventListener(LML_CONFIG_CHANGED_EVENT, onChange);
  }, [qc]);
}
