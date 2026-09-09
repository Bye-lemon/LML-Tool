import { useEffect, useState } from "react";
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
import { useLlmSettingsQuery } from "@/hooks/useQueries";
import { useLlmTestMutation, useSaveLlmSettingsMutation } from "@/hooks/useMutations";
import { llmFormSchema, type LlmFormValues } from "./config-forms/schemas";
import { SecretInput } from "./config-forms/SecretInput";
import { llmDataToFormFields } from "./generalFormMappers";
import { llmMaskKey } from "./settingsUtils";
import { disposeHomePageAgent } from "@/app/page-agent";

export default function LlmSettings() {
  const query = useLlmSettingsQuery();
  const save = useSaveLlmSettingsMutation();
  const test = useLlmTestMutation();
  const [savedApiKey, setSavedApiKey] = useState("");
  const form = useForm<LlmFormValues>({
    resolver: zodResolver(llmFormSchema),
    defaultValues: { base_url: "", api_key: "", model: "" },
  });
  useEffect(() => {
    if (!query.data || form.formState.isDirty) return;
    const values = llmDataToFormFields(query.data);
    form.reset(values);
    setSavedApiKey(values.api_key);
  }, [query.data, form]);
  useUnsavedChanges(form.formState.isDirty);
  const llmTesting = test.isPending;
  const handleLlmTest = async () => {
    if (!(await form.trigger())) return;
    try {
      const result = await test.mutateAsync(form.getValues());
      if (result.success) toast.success("LLM 连接成功", result.detail);
      else toast.error("LLM 连接失败", result.detail);
    } catch (e) {
      toast.error("LLM 连接失败", String(e));
    }
  };
  const handleSave = form.handleSubmit(async (values) => {
    try {
      await save.mutateAsync(values);
      form.reset(values);
      setSavedApiKey(values.api_key);
      disposeHomePageAgent();
      toast.success("页面自动化模型已保存");
    } catch (e) {
      toast.error("保存失败", String(e));
    }
  });
  if (query.isLoading) return <SettingsFormSkeleton />;
  if (query.isError)
    return <QueryErrorState title="加载模型设置失败" error={query.error} onRetry={() => void query.refetch()} />;
  return (
    <Form {...form}>
      <fieldset disabled={form.formState.isSubmitting || save.isPending} className="min-w-0">
        <SettingsSection
          id="general-llm-title"
          title="页面自动化 LLM"
          hint="OpenAI 兼容接口，供页面自动化使用。测试连接会向该接口发送请求。"
        >
          <div className="space-y-4">
            <FormField
              control={form.control}
              name="base_url"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>接口地址</FormLabel>
                  <FormControl>
                    <Input
                      type="url"
                      placeholder="https://api.deepseek.com/v1"
                      spellCheck={false}
                      autoComplete="off"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="api_key"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>API Key</FormLabel>
                  <FormControl>
                    <SecretInput value={field.value} placeholder="sk-..." onChange={field.onChange} />
                  </FormControl>
                  <p className="text-muted-foreground text-xs">
                    {savedApiKey ? `已保存 ${llmMaskKey(savedApiKey)}` : "未配置"}
                  </p>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="model"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>模型</FormLabel>
                  <FormControl>
                    <Input type="text" placeholder="deepseek-chat" spellCheck={false} autoComplete="off" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={llmTesting}
                onClick={() => void handleLlmTest()}
              >
                {llmTesting ? <Spinner size="xs" /> : null}
                测试连接
              </Button>
            </div>
            <p className="text-muted-foreground text-xs">
              API Key 保存在 Windows 凭据管理器，不会写入 config.toml 明文。
            </p>
          </div>
        </SettingsSection>

        <SettingsSaveBar
          saving={form.formState.isSubmitting || save.isPending}
          onSave={() => void handleSave()}
          saveLabel="保存模型配置"
        />
      </fieldset>
    </Form>
  );
}
