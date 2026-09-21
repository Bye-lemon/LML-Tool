import { forwardRef } from "react";
import { useForm, useFieldArray, type Control } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { ConfigFormSection } from "./ConfigFormSection";
import { parseNavFormData, serializeNavForm } from "./serialize";
import { navFormSchema, type NavFormValues } from "./schemas";
import { useValidatedConfigFormRef } from "./useValidatedConfigFormRef";
import type { ConfigFormHandle, ConfigFormProps } from "./types";

function defaultNavGroups(data: Record<string, unknown>) {
  const parsed = parseNavFormData(data);
  if (parsed.length > 0) return parsed;
  return [{ key: `nav-${Date.now()}`, name: "", links: [{ key: `link-${Date.now()}`, label: "", url: "" }] }];
}

function NavGroupLinks({ control, groupIndex }: { control: Control<NavFormValues>; groupIndex: number }) {
  const { fields, append, remove } = useFieldArray({
    control,
    name: `groups.${groupIndex}.links`,
    keyName: "key",
  });

  return (
    <div className="@container/nav-links space-y-3">
      <p className="text-sm font-medium">链接</p>
      {fields.map((link, li) => (
        <div
          key={link.key}
          className="grid gap-2 rounded-lg border p-3 @min-[32rem]/nav-links:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
        >
          <FormField
            control={control}
            name={`groups.${groupIndex}.links.${li}.label`}
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs">标签</FormLabel>
                <FormControl>
                  <Input placeholder="GitHub" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={control}
            name={`groups.${groupIndex}.links.${li}.url`}
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs">URL</FormLabel>
                <FormControl>
                  <Input placeholder="https://github.com" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <div className="flex items-end">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              disabled={fields.length <= 1}
              aria-label="删除链接"
              onClick={() => remove(li)}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => append({ key: `link-${Date.now()}`, label: "", url: "" })}
      >
        <Plus className="mr-1 h-4 w-4" />
        添加链接
      </Button>
    </div>
  );
}

export const NavConfigForm = forwardRef<ConfigFormHandle, ConfigFormProps>(function NavConfigForm(
  { initialData },
  ref,
) {
  const form = useForm<NavFormValues>({
    resolver: zodResolver(navFormSchema),
    defaultValues: { groups: defaultNavGroups(initialData) },
    mode: "onBlur",
  });

  const { fields, append, remove } = useFieldArray({ control: form.control, name: "groups", keyName: "key" });

  useValidatedConfigFormRef(ref, form, navFormSchema, (data) => serializeNavForm(data.groups));

  const addGroup = () => {
    append({
      key: `nav-${Date.now()}`,
      name: "",
      links: [{ key: `link-${Date.now()}`, label: "", url: "" }],
    });
  };

  return (
    <Form {...form}>
      <div className="space-y-4">
        {fields.map((group, gi) => (
          <ConfigFormSection
            key={group.key}
            title={`分组 ${gi + 1}`}
            action={
              fields.length > 1 ? (
                <Button type="button" variant="outline" size="sm" onClick={() => remove(gi)}>
                  <Trash2 className="mr-1 h-4 w-4" />
                  删除分组
                </Button>
              ) : null
            }
          >
            <FormField
              control={form.control}
              name={`groups.${gi}.name`}
              render={({ field }) => (
                <FormItem>
                  <FormLabel>分组名称</FormLabel>
                  <FormControl>
                    <Input placeholder="常用工具" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <NavGroupLinks control={form.control} groupIndex={gi} />
          </ConfigFormSection>
        ))}
        <Button type="button" variant="outline" onClick={addGroup}>
          <Plus className="mr-1 h-4 w-4" />
          添加分组
        </Button>
      </div>
    </Form>
  );
});
