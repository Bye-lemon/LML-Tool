import { SettingsSection } from "@/components/settings/SettingsSection";
import { SettingsRow } from "@/components/settings/SettingsRow";
import { Switch } from "@/components/ui/switch";
import { setRecoveryEnabled, useWorkspaceRecovery } from "@/lib/workspace-recovery";
import { useModals } from "@/components/layout/ConfirmProvider";

export function WorkspaceRecoverySettings() {
  const { showConfirm } = useModals();
  const { enabled } = useWorkspaceRecovery();
  return (
    <SettingsSection id="workspace-recovery-title" title="工作草稿恢复">
      <SettingsRow
        title="在本机保存 NLP 工作草稿"
        htmlFor="workspace-recovery-enabled"
        description="以明文保存在本机（合计最多 1 MiB），重启后可恢复；不含上传文件、模型运行结果与凭据表单。关闭会清除已保存的草稿，不影响当前输入。"
      >
        <Switch
          id="workspace-recovery-enabled"
          checked={enabled}
          onCheckedChange={async (value) => {
            if (
              value ||
              (await showConfirm("关闭草稿保存", "将清除本机保存的 NLP 草稿，无法撤销。本次输入不受影响。", {
                danger: true,
                confirmText: "关闭并清除",
              }))
            )
              setRecoveryEnabled(value);
          }}
        />
      </SettingsRow>
    </SettingsSection>
  );
}
