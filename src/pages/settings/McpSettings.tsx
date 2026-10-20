import { useValidatedForm, useFormValue, useFormStatus } from "@/components/ui/form-model";
import { getGeneralSettings } from "@/lib/tauri-commands";
import { useUnsavedChanges } from "@/hooks/useUnsavedChanges";
import { useCallback, useEffect, useMemo, useState } from "react";

import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { SettingsFormSkeleton } from "@/components/layout/PageSkeletons";
import { Spinner } from "@/components/ui/spinner";
import { copyTextToClipboard } from "@/lib/feedback";
import { toast } from "@/lib/toast";
import { SettingsSaveBar } from "@/components/settings/SettingsSaveBar";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Form, FormControl, FormField, FormItem, FormLabel } from "@/components/ui/form";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useGeneralSettingsQuery, useMcpCategoriesQuery } from "@/hooks/useQueries";
import { useGenerateMcpTokenMutation, useSaveMcpSettingsMutation } from "@/hooks/useMutations";
import { mcpSettingsFormSchema, type McpSettingsFormValues } from "@/pages/settings/config-forms/schemas";
import { getDefaultMcpToolIdsFromLegacy, type GeneralSettingsPayload } from "./settingsUtils";

const defaultMcpForm: McpSettingsFormValues = {
  mcpEnabled: false,
  mcpPort: 12806,
  authEnabled: false,
  enabledToolIds: [],
};

export function McpTokenActions({
  token,
  generating,
  onCopy,
  onGenerate,
}: {
  token: string | null;
  generating: boolean;
  onCopy: () => void;
  onGenerate: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        variant="secondary"
        size="sm"
        className="h-auto px-2 py-1 font-mono text-xs"
        aria-label="复制 MCP Token（遮罩显示）"
        title="复制 MCP Token"
        disabled={!token}
        onClick={onCopy}
      >
        {token ? `••••••••${token.slice(-4)}` : "未设置"}
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={generating}
        aria-busy={generating}
        onClick={onGenerate}
      >
        {generating ? <Spinner size="xs" /> : null}
        {generating ? "正在生成 Token" : "生成新 Token"}
      </Button>
      <Button type="button" variant="outline" size="sm" aria-label="复制 MCP Token" disabled={!token} onClick={onCopy}>
        复制
      </Button>
    </div>
  );
}

export default function McpSettings() {
  const {
    data: generalData,
    isLoading: generalLoading,
    isError: generalError,
    error: generalErr,
    refetch: refetchGeneral,
  } = useGeneralSettingsQuery();
  const {
    data: categories = [],
    isLoading: categoriesLoading,
    isError: categoriesError,
    error: categoriesErr,
    refetch: refetchCategories,
  } = useMcpCategoriesQuery();
  const saveMcp = useSaveMcpSettingsMutation();
  const generateToken = useGenerateMcpTokenMutation();

  const [activeTab, setActiveTab] = useState("base");
  const [currentMcpAuthToken, setCurrentMcpAuthToken] = useState<string | null>(() => {
    const token = (generalData as GeneralSettingsPayload | undefined)?.mcp_auth_token;
    return typeof token === "string" && token ? token : null;
  });

  const { form, reset } = useValidatedForm<McpSettingsFormValues>({
    schema: mcpSettingsFormSchema,
    defaultValues: defaultMcpForm,
  });
  const formStatus = useFormStatus(form);

  const enabledToolIds = new Set(useFormValue(form, "enabledToolIds"));
  const mcpEnabled = useFormValue(form, "mcpEnabled");
  const authEnabled = useFormValue(form, "authEnabled");
  const effectiveAuthEnabled = authEnabled || mcpEnabled;
  const [previousData, setPreviousData] = useState(generalData);
  if (previousData !== generalData) {
    setPreviousData(generalData);
    if (generalData && !formStatus.isDirty) {
      const token = (generalData as GeneralSettingsPayload).mcp_auth_token;
      setCurrentMcpAuthToken(typeof token === "string" && token ? token : null);
    }
  }

  useEffect(() => {
    if (!generalData || typeof generalData !== "object" || !form.state.isDefaultValue) return;
    const cfg = generalData as GeneralSettingsPayload;
    const enabledSet = Array.isArray(cfg.mcp_tool_ids) ? cfg.mcp_tool_ids : getDefaultMcpToolIdsFromLegacy(cfg);
    reset({
      mcpEnabled: !!cfg.mcp_enabled,
      mcpPort: typeof cfg.mcp_port === "number" ? cfg.mcp_port : 12806,
      authEnabled: !!cfg.mcp_auth_token || !!cfg.mcp_enabled,
      enabledToolIds: enabledSet,
    });
  }, [generalData, form, reset]);

  useEffect(() => {
    if (mcpEnabled && !authEnabled) form.setFieldValue("authEnabled", true, { dontUpdateMeta: true });
  }, [authEnabled, form, mcpEnabled]);

  const tabs = useMemo(
    () => [{ id: "base", label: "基础" }, ...categories.map((c) => ({ id: c.id, label: c.label }))],
    [categories],
  );

  const toggleTool = useCallback(
    (toolId: string, checked: boolean) => {
      const current = form.getFieldValue("enabledToolIds");
      const next = new Set(current);
      if (checked) next.add(toolId);
      else next.delete(toolId);
      form.setFieldValue("enabledToolIds", Array.from(next), { dontUpdateMeta: false });
    },
    [form],
  );

  const setCategoryTools = useCallback(
    (categoryId: string, action: "all" | "none") => {
      const cat = categories.find((c) => c.id === categoryId);
      if (!cat) return;
      const next = new Set(form.getFieldValue("enabledToolIds"));
      for (const t of cat.tools) {
        if (action === "all") next.add(t.id);
        else next.delete(t.id);
      }
      form.setFieldValue("enabledToolIds", Array.from(next), { dontUpdateMeta: false });
    },
    [categories, form],
  );

  useUnsavedChanges(formStatus.isDirty);

  const handleGenerateToken = async () => {
    try {
      const token = await generateToken.mutateAsync();
      setCurrentMcpAuthToken(token);
      toast.success("MCP Token 已生成", "已保存到 Windows 凭据管理器，请复制保存");
    } catch (e) {
      toast.error("生成 Token 失败", String(e));
    }
  };

  const handleCopyToken = async () => {
    if (!currentMcpAuthToken) return;
    await copyTextToClipboard(currentMcpAuthToken);
  };

  const handleSave = () =>
    form.handleSubmit(async (values) => {
      const loadingId = toast.loading("正在保存 MCP 设置…");

      try {
        const current = await getGeneralSettings();
        let authToken = currentMcpAuthToken || current.mcp_auth_token || null;
        if (values.mcpEnabled && !authToken) {
          authToken = await generateToken.mutateAsync();
          setCurrentMcpAuthToken(authToken);
        }
        const cfg: GeneralSettingsPayload = {
          ...current,
          mcp_enabled: values.mcpEnabled,
          mcp_port: values.mcpPort,
          mcp_tool_ids: values.enabledToolIds,
          mcp_auth_token: values.mcpEnabled || values.authEnabled ? authToken : null,
        };
        await saveMcp.mutateAsync(cfg);
        toast.dismiss(loadingId);
        reset(values);
        toast.success("MCP 设置已保存并应用");
      } catch (e) {
        toast.dismiss(loadingId);
        toast.error("保存失败", String(e));
      }
    });

  if (generalLoading || categoriesLoading) {
    return <SettingsFormSkeleton />;
  }

  if (generalError || categoriesError) {
    return (
      <QueryErrorState
        title="加载 MCP 设置失败"
        error={generalErr ?? categoriesErr}
        onRetry={() => {
          void refetchGeneral();
          void refetchCategories();
        }}
      />
    );
  }

  return (
    <>
      <ToolPageHead
        headingLevel={2}
        title="MCP 服务"
        help="MCP（Model Context Protocol）允许 Cursor、Claude 等客户端调用本机工具。"
        note={
          <>
            服务仅监听 <code>127.0.0.1</code>；服务启用时必须使用保存在 Windows 凭据管理器中的鉴权 Token。
            凭据读取失败会阻止服务启动。
          </>
        }
      />

      <Form form={form}>
        <fieldset disabled={formStatus.isSubmitting || saveMcp.isPending} className="min-w-0">
          <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
            <TabsList className="h-auto flex-wrap">
              {tabs.map((t) => (
                <TabsTrigger key={t.id} value={t.id}>
                  {t.label}
                </TabsTrigger>
              ))}
            </TabsList>

            <TabsContent value="base" role="tabpanel">
              <Card>
                <CardContent className="space-y-4 p-4">
                  <FormField
                    form={form}
                    name="mcpEnabled"
                    render={({ field }) => (
                      <FormItem className="settings-row">
                        <FormControl>
                          <Switch id="mcp-enabled" checked={field.value} onCheckedChange={field.onChange} />
                        </FormControl>
                        <FormLabel htmlFor="mcp-enabled">启用 MCP 服务</FormLabel>
                      </FormItem>
                    )}
                  />
                  <div className="flex flex-wrap items-center gap-3">
                    <Label htmlFor="mcp-port">端口</Label>
                    <FormField
                      form={form}
                      name="mcpPort"
                      render={({ field }) => (
                        <FormItem>
                          <FormControl>
                            <Input
                              type="number"
                              id="mcp-port"
                              min={1}
                              max={65535}
                              className="w-28"
                              value={field.value}
                              onChange={(e) => field.onChange(parseInt(e.target.value, 10) || 12806)}
                              onBlur={field.onBlur}
                            />
                          </FormControl>
                        </FormItem>
                      )}
                    />
                    <span className="text-muted-foreground text-xs">1–65535</span>
                  </div>
                  <FormField
                    form={form}
                    name="authEnabled"
                    render={({ field }) => (
                      <FormItem className="settings-row">
                        <FormControl>
                          <Switch
                            id="mcp-auth-enabled"
                            checked={field.value || mcpEnabled}
                            disabled={mcpEnabled}
                            onCheckedChange={field.onChange}
                          />
                        </FormControl>
                        <FormLabel htmlFor="mcp-auth-enabled">MCP 鉴权（Token）</FormLabel>
                      </FormItem>
                    )}
                  />
                  {effectiveAuthEnabled && (
                    <div className="bg-muted/30 space-y-3 rounded-lg border p-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium">Token</span>
                        <McpTokenActions
                          token={currentMcpAuthToken}
                          generating={generateToken.isPending}
                          onCopy={handleCopyToken}
                          onGenerate={() => void handleGenerateToken()}
                        />
                      </div>
                      <p className="text-muted-foreground text-xs">
                        启用后，客户端需在请求头 <code>Authorization: Bearer &lt;token&gt;</code> 或{" "}
                        <code>X-MCP-Auth</code> 中携带 Token。URL 参数 <code>?token=</code> 已弃用。
                      </p>
                    </div>
                  )}
                </CardContent>
              </Card>
              <p className="text-muted-foreground mt-3 text-sm">
                保存后立即生效。鉴权开启时，请在一键集成中重新「集成」以写入 Token。
              </p>
            </TabsContent>

            {categories.map((cat) => (
              <TabsContent key={cat.id} value={cat.id} role="tabpanel">
                <div className="mb-3 flex gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-8 px-2"
                    onClick={() => setCategoryTools(cat.id, "all")}
                  >
                    全选
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-8 px-2"
                    onClick={() => setCategoryTools(cat.id, "none")}
                  >
                    取消
                  </Button>
                </div>
                <ul className="space-y-2" aria-label={`${cat.label} 工具`}>
                  {cat.tools.map((t) => (
                    <li key={t.id}>
                      <label
                        className="hover:bg-muted/40 flex cursor-pointer items-start gap-3 rounded-lg border p-3"
                        htmlFor={`mcp-tool-${t.id}`}
                      >
                        <Checkbox
                          id={`mcp-tool-${t.id}`}
                          className="mt-0.5"
                          checked={enabledToolIds.has(t.id)}
                          onCheckedChange={(checked) => toggleTool(t.id, checked === true)}
                          aria-label={t.name}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-2">
                            <code className="text-primary text-xs">{t.id}</code>
                            <span className="font-medium">{t.name}</span>
                          </span>
                          <span className="text-muted-foreground mt-1 block text-sm">{t.description}</span>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              </TabsContent>
            ))}
          </Tabs>
        </fieldset>
      </Form>

      <SettingsSaveBar saving={formStatus.isSubmitting || saveMcp.isPending} onSave={() => void handleSave()} />
    </>
  );
}
