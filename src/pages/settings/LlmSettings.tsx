import { useValidatedForm, useFormStatus, validateForm } from "@/components/ui/form-model";
import { disposeHomePageAgent } from "@/app/page-agent";
import { SettingsFormSkeleton } from "@/components/layout/PageSkeletons";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { SettingsSaveBar } from "@/components/settings/SettingsSaveBar";
import { SettingsSection } from "@/components/settings/SettingsSection";
import { Button } from "@/components/ui/button";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { FormTextField } from "@/components/ui/form-text-field";
import { Spinner } from "@/components/ui/spinner";
import { useLlmTestMutation, useSaveLlmSettingsMutation } from "@/hooks/useMutations";
import { useLlmSettingsQuery } from "@/hooks/useQueries";
import { useUnsavedChanges } from "@/hooks/useUnsavedChanges";
import { toast } from "@/lib/toast";
import { useEffect, useState } from "react";

import { llmFormSchema, type LlmFormValues } from "./config-forms/schemas";
import { SecretInput } from "./config-forms/SecretInput";
import { llmDataToFormFields } from "./generalFormMappers";
import { llmMaskKey } from "./settingsUtils";

export default function LlmSettings() {
  const query = useLlmSettingsQuery();
  const save = useSaveLlmSettingsMutation();
  const test = useLlmTestMutation();
  const [savedApiKey, setSavedApiKey] = useState(() => (query.data ? llmDataToFormFields(query.data).api_key : ""));
  const [previousData, setPreviousData] = useState(query.data);
  const { form, reset } = useValidatedForm<LlmFormValues>({
    schema: llmFormSchema,
    defaultValues: { base_url: "", api_key: "", model: "" },
  });

  const formStatus = useFormStatus(form);
  if (previousData !== query.data) {
    setPreviousData(query.data);
    if (query.data && !formStatus.isDirty) setSavedApiKey(llmDataToFormFields(query.data).api_key);
  }
  useEffect(() => {
    if (!query.data || !form.state.isDefaultValue) return;
    const values = llmDataToFormFields(query.data);
    reset(values);
  }, [query.data, form, reset]);
  useUnsavedChanges(formStatus.isDirty);
  const llmTesting = test.isPending;
  const handleLlmTest = async () => {
    if (!(await validateForm(form))) return;
    try {
      const result = await test.mutateAsync(form.state.values);
      if (result.success) toast.success("LLM 连接成功", result.detail);
      else toast.error("LLM 连接失败", result.detail);
    } catch (e) {
      toast.error("LLM 连接失败", String(e));
    }
  };
  const handleSave = () =>
    form.handleSubmit(async (values) => {
      try {
        await save.mutateAsync(values);
        reset(values);
        setSavedApiKey(values.api_key);
        disposeHomePageAgent();
        toast.success("模型配置已保存");
      } catch (e) {
        toast.error("保存失败", String(e));
      }
    });
  if (query.isLoading) return <SettingsFormSkeleton />;
  if (query.isError)
    return <QueryErrorState title="加载模型设置失败" error={query.error} onRetry={() => void query.refetch()} />;
  return (
    <Form form={form}>
      <fieldset disabled={formStatus.isSubmitting || save.isPending} className="min-w-0">
        <SettingsSection
          id="general-llm-title"
          title="模型服务"
          hint="页面自动化与智能输入法共用接口地址、API Key 和模型。语音输入通过该地址的 DeepSeek 语音识别接口转写；测试连接只调用对话接口。"
        >
          <div className="space-y-4">
            <FormTextField
              form={form}
              name="base_url"
              label="接口地址"
              type="url"
              placeholder="https://api.deepseek.com/v1"
              spellCheck={false}
              autoComplete="off"
            />
            <FormField
              form={form}
              name="api_key"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>API Key</FormLabel>
                  <FormControl>
                    <SecretInput
                      fieldLabel="API Key"
                      value={field.value}
                      placeholder="sk-..."
                      onChange={field.onChange}
                      onBlur={field.onBlur}
                    />
                  </FormControl>
                  <p className="text-muted-foreground text-xs">
                    {savedApiKey ? `已保存 ${llmMaskKey(savedApiKey)}` : "未配置"} · 存于 Windows 凭据管理器，不写入
                    config.toml
                  </p>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormTextField
              form={form}
              name="model"
              label="模型"
              type="text"
              placeholder="deepseek-flash"
              spellCheck={false}
              autoComplete="off"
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
          </div>
        </SettingsSection>

        <SettingsSaveBar
          saving={formStatus.isSubmitting || save.isPending}
          onSave={() => void handleSave()}
          saveLabel="保存模型配置"
        />
      </fieldset>
    </Form>
  );
}
