import { forwardRef } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Form } from "@/components/ui/form";
import { BypassProfileListEditor } from "@/components/proxy/BypassProfileEditor";
import { ProxyServerListEditor } from "@/components/proxy/ProxyServerFields";
import { parseProxyFormData, serializeProxyForm } from "./serialize";
import { proxyFormSchema } from "./schemas";
import { useValidatedConfigFormRef } from "./useValidatedConfigFormRef";
import type { ConfigFormHandle, ConfigFormProps } from "./types";

export const ProxyConfigForm = forwardRef<ConfigFormHandle, ConfigFormProps>(function ProxyConfigForm(
  { initialData },
  ref,
) {
  const form = useForm({
    resolver: zodResolver(proxyFormSchema),
    defaultValues: parseProxyFormData(initialData),
    mode: "onBlur",
  });

  useValidatedConfigFormRef(ref, form, proxyFormSchema, serializeProxyForm);

  return (
    <Form {...form}>
      <Tabs defaultValue="server" className="space-y-4">
        <TabsList>
          <TabsTrigger value="server">代理 Profile</TabsTrigger>
          <TabsTrigger value="bypass">排除 Profile</TabsTrigger>
        </TabsList>

        <TabsContent value="server">
          <ProxyServerListEditor control={form.control} />
        </TabsContent>

        <TabsContent value="bypass">
          <BypassProfileListEditor control={form.control} />
        </TabsContent>
      </Tabs>
    </Form>
  );
});
