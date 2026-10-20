import { useValidatedForm, useFormValue, useFormStatus } from "@/components/ui/form-model";
import { useEffect, useState } from "react";

import { isEnabled as isAutostartEnabled } from "@tauri-apps/plugin-autostart";
import { toast } from "@/lib/toast";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { SettingsFormSkeleton } from "@/components/layout/PageSkeletons";
import { SettingsSection } from "@/components/settings/SettingsSection";
import { RadioOptionGroup } from "@/components/settings/RadioOptionGroup";
import { SettingsSaveBar } from "@/components/settings/SettingsSaveBar";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Form, FormControl, FormField, FormItem } from "@/components/ui/form";
import { useGeneralSettingsQuery } from "@/hooks/useQueries";
import { useSyncAutostartMutation, useUpdateGeneralSettingsMutation } from "@/hooks/useMutations";
import { generalFormSchema } from "@/pages/settings/config-forms/schemas";
import { payloadToGeneralForm } from "./generalFormMappers";
import { useUnsavedChanges } from "@/hooks/useUnsavedChanges";
import { isTauriRuntime } from "@/lib/tools";
import * as api from "@/lib/tauri-commands";

const startupSettingsSchema = generalFormSchema.pick({
  closeBehavior: true,
  autostartEnabled: true,
  startMinimized: true,
});
type StartupSettingsValues = { closeBehavior: "to_tray" | "exit"; autostartEnabled: boolean; startMinimized: boolean };
type CloseBehavior = StartupSettingsValues["closeBehavior"];

const defaultPageForm: StartupSettingsValues = {
  closeBehavior: "to_tray",
  autostartEnabled: false,
  startMinimized: false,
};

export default function GeneralSettings() {
  const {
    data: generalData,
    isLoading: generalLoading,
    isError: generalError,
    error: generalErr,
    refetch: refetchGeneral,
  } = useGeneralSettingsQuery();
  const updateGeneral = useUpdateGeneralSettingsMutation();
  const syncAutostart = useSyncAutostartMutation();
  const [actualAutostart, setActualAutostart] = useState<boolean | null>(null);

  const { form, reset } = useValidatedForm<StartupSettingsValues>({
    schema: startupSettingsSchema,
    defaultValues: defaultPageForm,
    mode: "onBlur",
  });
  const formStatus = useFormStatus(form);

  const loading = generalLoading;
  const saving = formStatus.isSubmitting || updateGeneral.isPending || syncAutostart.isPending;
  const autostartEnabled = useFormValue(form, "autostartEnabled");
  useUnsavedChanges(formStatus.isDirty);

  useEffect(() => {
    if (!generalData || typeof generalData !== "object" || !form.state.isDefaultValue) return;
    const pageForm = payloadToGeneralForm(generalData);
    reset({
      closeBehavior: pageForm.closeBehavior,
      autostartEnabled: pageForm.autostartEnabled,
      startMinimized: pageForm.startMinimized,
    });
  }, [generalData, form, reset]);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let active = true;
    void isAutostartEnabled()
      .then((enabled) => {
        if (active) setActualAutostart(enabled);
      })
      .catch(() => {
        if (active) setActualAutostart(null);
      });
    return () => {
      active = false;
    };
  }, [generalData]);

  const handleSave = () =>
    form.handleSubmit(async (values) => {
      try {
        const current = await api.getGeneralSettings();
        const merged = {
          ...current,
          close_behavior: values.closeBehavior,
          autostart_enabled: values.autostartEnabled,
          start_minimized: values.startMinimized,
        };
        await updateGeneral.mutateAsync(merged);
        if (isTauriRuntime()) {
          try {
            await syncAutostart.mutateAsync(values.autostartEnabled);
            const enabled = await isAutostartEnabled();
            setActualAutostart(enabled);
          } catch (e) {
            toast.error("自启动更新失败", `配置已保存，但系统自启动状态未更新：${String(e)}`);
            return;
          }
        }

        reset(values);
        toast.success("启动与关闭设置已保存");
      } catch (e) {
        toast.error("保存失败", String(e));
      }
    });

  if (loading) {
    return <SettingsFormSkeleton />;
  }

  if (generalError) {
    return (
      <QueryErrorState
        title="加载设置失败"
        error={generalErr}
        onRetry={() => {
          void refetchGeneral();
        }}
      />
    );
  }

  const closeOptions: { value: CloseBehavior; key: string; desc: string }[] = [
    { value: "to_tray", key: "收起到托盘", desc: "窗口关闭后保持在托盘，可再次打开" },
    { value: "exit", key: "直接退出", desc: "完全退出进程" },
  ];

  return (
    <>
      <Form form={form}>
        <fieldset disabled={saving} className="min-w-0 space-y-4">
          <SettingsSection
            id="general-close-title"
            title="关闭行为"
            hint="点关闭按钮时：收起到托盘或直接退出。"
            footer="托盘菜单中仍可随时选择「退出」。"
          >
            <FormField
              form={form}
              name="closeBehavior"
              render={({ field }) => (
                <RadioOptionGroup
                  name="close-behavior"
                  className="responsive-fields gap-2"
                  aria-label="关闭行为"
                  value={field.value}
                  onChange={field.onChange}
                  options={closeOptions.map((opt) => ({
                    value: opt.value,
                    label: opt.key,
                    description: opt.desc,
                  }))}
                />
              )}
            />
          </SettingsSection>

          <SettingsSection
            id="general-autostart-title"
            title="开机自启动"
            hint="登录系统时是否自动启动本应用。"
            footer={
              actualAutostart == null
                ? "无法检测系统自启动注册状态。"
                : actualAutostart
                  ? "当前：已注册"
                  : "当前：未注册"
            }
          >
            <div className="space-y-4">
              <FormField
                form={form}
                name="autostartEnabled"
                render={({ field }) => (
                  <FormItem className="settings-row">
                    <FormControl>
                      <Switch
                        id="general-autostart"
                        checked={field.value}
                        onCheckedChange={(checked) => {
                          field.onChange(checked);
                          if (!checked) {
                            form.setFieldValue("startMinimized", false, { dontUpdateMeta: false });
                          }
                        }}
                      />
                    </FormControl>
                    <Label htmlFor="general-autostart" className="cursor-pointer font-medium">
                      开机自启动
                    </Label>
                  </FormItem>
                )}
              />
              <FormField
                form={form}
                name="startMinimized"
                render={({ field }) => (
                  <FormItem className="settings-row">
                    <FormControl>
                      <Switch
                        id="general-start-minimized"
                        checked={field.value}
                        disabled={!autostartEnabled}
                        onCheckedChange={field.onChange}
                      />
                    </FormControl>
                    <Label htmlFor="general-start-minimized" className="text-muted-foreground cursor-pointer text-sm">
                      启动时最小化（仅托盘，不弹窗）
                    </Label>
                  </FormItem>
                )}
              />
            </div>
          </SettingsSection>
        </fieldset>
      </Form>

      <SettingsSaveBar saving={saving} onSave={() => void handleSave()} saveLabel="保存启动与关闭设置" />
    </>
  );
}
