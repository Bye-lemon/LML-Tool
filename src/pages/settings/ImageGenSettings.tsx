import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { SettingsFormSkeleton } from "@/components/layout/PageSkeletons";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { SettingsSaveBar } from "@/components/settings/SettingsSaveBar";
import { useWriteConfigFileMutation } from "@/hooks/useMutations";
import { useUnsavedChanges } from "@/hooks/useUnsavedChanges";
import { queryClient, queryKeys, queryPresets } from "@/lib/query-client";
import * as api from "@/lib/tauri-commands";
import { toast } from "@/lib/toast";
import { parseTomlSafe, stringifyToml } from "@/lib/toml";
import { ImageGenConfigForm } from "./config-forms/ImageGenConfigForm";
import type { ConfigFormHandle } from "./config-forms/types";

const CONFIG_FILE = "image-gen.toml";

export default function ImageGenSettings() {
  const writeConfig = useWriteConfigFileMutation();
  const formRef = useRef<ConfigFormHandle>(null);
  const [mountKey, setMountKey] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  useUnsavedChanges(dirty);

  const query = useQuery({
    queryKey: ["settings", "image-gen-raw"] as const,
    queryFn: async () => {
      const content = (await api.readConfigFile(CONFIG_FILE)) ?? "";
      return parseTomlSafe(content) ?? {};
    },
    ...queryPresets.settings,
  });

  const handleSave = async () => {
    if (!formRef.current) return;
    setSaving(true);
    try {
      const value = formRef.current.getValue();
      const content = stringifyToml(value);
      await writeConfig.mutateAsync({ name: CONFIG_FILE, content, featureId: "image-gen" });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.settings.imageGenServices }),
        queryClient.invalidateQueries({ queryKey: ["settings", "image-gen-raw"] }),
      ]);
      formRef.current.markSaved?.();
      setDirty(false);
      toast.success("生图服务配置已保存");
    } catch (e) {
      toast.error("保存失败", e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const handleReset = () => {
    setDirty(false);
    setMountKey((k) => k + 1);
  };

  if (query.isLoading) return <SettingsFormSkeleton />;
  if (query.isError) {
    return <QueryErrorState title="加载图像生成服务失败" error={query.error} onRetry={() => void query.refetch()} />;
  }

  return (
    <div className="min-w-0 space-y-3">
      <p className="text-muted-foreground text-xs">
        API Key 存于 Windows 凭据管理器，不写入 config.toml；生图工作台默认选中标记为「默认」的服务。
      </p>
      <ImageGenConfigForm key={mountKey} ref={formRef} initialData={query.data ?? {}} onDirtyChange={setDirty} />
      <SettingsSaveBar
        saving={saving}
        onSave={() => void handleSave()}
        onCancel={dirty ? handleReset : undefined}
        cancelLabel="重置"
        saveLabel="保存生图配置"
        message={dirty ? "有未保存更改" : "已与磁盘同步"}
      />
    </div>
  );
}
