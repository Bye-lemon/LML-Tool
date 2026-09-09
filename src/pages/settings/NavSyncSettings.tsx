import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "@/lib/toast";
import { Spinner } from "@/components/ui/spinner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { SettingsSection } from "@/components/settings/SettingsSection";
import { SettingsSaveBar } from "@/components/settings/SettingsSaveBar";
import { SettingsFormSkeleton } from "@/components/layout/PageSkeletons";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { useUnsavedChanges } from "@/hooks/useUnsavedChanges";
import { useGeneralSettingsQuery } from "@/hooks/useQueries";
import { useUpdateGeneralSettingsMutation, useSyncWebstackMutation } from "@/hooks/useMutations";
import { generalFormSchema } from "./config-forms/schemas";
import { payloadToGeneralForm } from "./generalFormMappers";
import { DEFAULT_WEBSTACK_MIRROR_URL, LML_WEBSTACK_MIRROR_UPDATED } from "@/app/webstack";
import * as api from "@/lib/tauri-commands";
const schema = generalFormSchema.pick({ webstackMirrorUrl: true, webstackSyncIntervalMinutes: true });
export default function NavSyncSettings() {
  const query = useGeneralSettingsQuery();
  const save = useUpdateGeneralSettingsMutation();
  const sync = useSyncWebstackMutation();
  const form = useForm({
    resolver: zodResolver(schema),
    defaultValues: { webstackMirrorUrl: DEFAULT_WEBSTACK_MIRROR_URL, webstackSyncIntervalMinutes: 0 },
  });
  useEffect(() => {
    if (!query.data || form.formState.isDirty) return;
    const values = payloadToGeneralForm(query.data);
    form.reset({
      webstackMirrorUrl: values.webstackMirrorUrl,
      webstackSyncIntervalMinutes: values.webstackSyncIntervalMinutes,
    });
  }, [query.data, form]);
  useUnsavedChanges(form.formState.isDirty);
  const webstackSyncing = form.formState.isSubmitting || save.isPending || sync.isPending;
  const persist = async () => {
    const values = form.getValues();
    const current = await api.getGeneralSettings();
    await save.mutateAsync({
      ...current,
      webstack_mirror_url: values.webstackMirrorUrl.trim() || DEFAULT_WEBSTACK_MIRROR_URL,
      webstack_sync_interval_minutes: values.webstackSyncIntervalMinutes,
    });
    form.reset(values);
  };
  const handleSave = form.handleSubmit(async () => {
    try {
      await persist();
      toast.success("导航同步设置已保存");
    } catch (e) {
      toast.error("保存失败", String(e));
    }
  });
  const handleWebstackSyncNow = form.handleSubmit(async () => {
    try {
      await persist();
      await sync.mutateAsync();
      document.dispatchEvent(new CustomEvent(LML_WEBSTACK_MIRROR_UPDATED));
      toast.success("在线导航已同步");
    } catch (e) {
      toast.error("同步未完成", String(e));
    }
  });
  if (query.isLoading) return <SettingsFormSkeleton />;
  if (query.isError)
    return <QueryErrorState title="加载导航同步设置失败" error={query.error} onRetry={() => void query.refetch()} />;
  return (
    <Form {...form}>
      <fieldset disabled={webstackSyncing} className="min-w-0">
        <SettingsSection
          id="general-webstack-title"
          title="在线导航镜像"
          hint="从 webstack 风格 YAML 同步「网页导航 → 在线导航镜像」卡片；请填写可直链下载的 raw 地址。"
        >
          <div className="space-y-4">
            <FormField
              control={form.control}
              name="webstackMirrorUrl"
              render={({ field }) => (
                <FormItem>
                  <FormLabel htmlFor="general-webstack-url">镜像 URL</FormLabel>
                  <FormControl>
                    <Input id="general-webstack-url" type="text" spellCheck={false} autoComplete="off" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="webstackSyncIntervalMinutes"
              render={({ field }) => (
                <FormItem>
                  <FormLabel htmlFor="general-webstack-sync">同步间隔（分钟）</FormLabel>
                  <FormControl>
                    <Input
                      id="general-webstack-sync"
                      type="number"
                      className="max-w-[160px]"
                      min={0}
                      max={1440}
                      step={1}
                      value={field.value}
                      onChange={(e) => field.onChange(parseInt(e.target.value, 10) || 0)}
                      onBlur={field.onBlur}
                    />
                  </FormControl>
                  <p className="text-muted-foreground text-xs">0 表示不自动拉取，需手动同步</p>
                  <FormMessage />
                </FormItem>
              )}
            />
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={webstackSyncing}
                onClick={() => void handleWebstackSyncNow()}
              >
                {webstackSyncing ? <Spinner size="xs" /> : null}
                保存并立即同步
              </Button>
            </div>
          </div>
        </SettingsSection>
        <SettingsSaveBar saving={webstackSyncing} onSave={() => void handleSave()} saveLabel="保存同步设置" />
      </fieldset>
    </Form>
  );
}
