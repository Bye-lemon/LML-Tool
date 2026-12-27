import { useFormArray, useValidatedForm, useFormValue, type FormModel } from "@/components/ui/form-model";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { FormTextField } from "@/components/ui/form-text-field";
import { Input } from "@/components/ui/input";
import { Copy, Trash2 } from "@/components/ui/fluent-icons";
import { forwardRef, useState } from "react";

import {
  ConfigDetailHeader,
  ConfigFieldGroup,
  ConfigWorkbenchShell,
  type ConfigWorkbenchItem,
} from "./ConfigWorkbenchShell";
import { EditableRuleTable } from "./EditableRuleTable";
import { navFormSchema, type NavFormValues } from "./schemas";
import { parseNavFormData, serializeNavForm } from "./serialize";
import type { ConfigFormHandle, ConfigFormProps } from "./types";
import { useValidatedConfigFormRef } from "./useValidatedConfigFormRef";

function defaultNavGroups(data: Record<string, unknown>) {
  const parsed = parseNavFormData(data);
  if (parsed.length > 0) return parsed;
  return [{ key: crypto.randomUUID(), name: "", links: [{ key: crypto.randomUUID(), label: "", url: "" }] }];
}

function NavGroupLinks({ form: control, groupIndex }: { form: FormModel<NavFormValues>; groupIndex: number }) {
  const { fields, append, remove } = useFormArray(control, `groups[${groupIndex}].links`);

  return (
    <ConfigFieldGroup title="链接">
      <EditableRuleTable
        columns={["标签", "URL", ""]}
        gridClassName="grid-cols-[minmax(0,0.8fr)_minmax(0,1.4fr)_2rem]"
        addLabel="添加链接"
        onAdd={() => append({ key: crypto.randomUUID(), label: "", url: "" })}
        footerMeta={`共 ${fields.length} 条链接`}
        ariaLabel="分组链接"
      >
        {fields.map((link, li) => (
          <div
            key={link.key}
            className="grid gap-2 px-2.5 py-2 @min-[32rem]/rules:grid-cols-[minmax(0,0.8fr)_minmax(0,1.4fr)_2rem] @min-[32rem]/rules:items-start"
          >
            <FormField
              form={control}
              name={`groups[${groupIndex}].links[${li}].label`}
              render={({ field }) => (
                <FormItem className="space-y-1">
                  <FormLabel className="text-xs @min-[32rem]/rules:sr-only">标签</FormLabel>
                  <FormControl>
                    <Input {...field} placeholder="GitHub" className="h-8 text-xs" />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              form={control}
              name={`groups[${groupIndex}].links[${li}].url`}
              render={({ field }) => (
                <FormItem className="space-y-1">
                  <FormLabel className="text-xs @min-[32rem]/rules:sr-only">URL</FormLabel>
                  <FormControl>
                    <Input {...field} placeholder="https://github.com" className="h-8 font-mono text-xs" />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <div className="flex items-center justify-end @min-[32rem]/rules:pt-0.5">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8"
                disabled={fields.length <= 1}
                aria-label="删除链接"
                onClick={() => remove(li)}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          </div>
        ))}
      </EditableRuleTable>
    </ConfigFieldGroup>
  );
}

export const NavConfigForm = forwardRef<ConfigFormHandle, ConfigFormProps>(function NavConfigForm(
  { initialData, onDirtyChange },
  ref,
) {
  const { form, reset } = useValidatedForm<NavFormValues>({
    schema: navFormSchema,
    defaultValues: { groups: defaultNavGroups(initialData) },
    mode: "onBlur",
  });

  const { fields, append, remove } = useFormArray(form, "groups");
  const groups = useFormValue(form, "groups");
  const [selectedIndex, setSelectedIndex] = useState(0);

  useValidatedConfigFormRef(ref, form, navFormSchema, (data) => serializeNavForm(data.groups), reset, onDirtyChange);

  const safeIndex = fields.length > 0 ? Math.min(Math.max(selectedIndex, 0), fields.length - 1) : 0;
  const activeField = fields[safeIndex];
  const activeGroup = groups[safeIndex];

  const items: ConfigWorkbenchItem[] = fields.map((field, index) => {
    const g = groups[index] ?? field;
    const count = g.links?.length ?? 0;
    return {
      key: field.key,
      title: g.name?.trim() || `分组 ${index + 1}`,
      subtitle: g.links?.[0]?.label?.trim() || undefined,
      badge: `${count} 条`,
      badgeVariant: "secondary",
      searchText: `${g.name} ${(g.links ?? []).map((l) => `${l.label} ${l.url}`).join(" ")}`,
    };
  });

  const addGroup = () => {
    const nextIdx = fields.length;
    append({
      key: crypto.randomUUID(),
      name: "",
      links: [{ key: crypto.randomUUID(), label: "", url: "" }],
    });
    setSelectedIndex(nextIdx);
  };

  const duplicateGroup = (index: number) => {
    const source = form.getFieldValue(`groups[${index}]`);
    const nextIdx = fields.length;
    append({
      key: crypto.randomUUID(),
      name: source.name ? `${source.name}（副本）` : "",
      links: source.links.map((l) => ({ ...l, key: crypto.randomUUID() })),
    });
    setSelectedIndex(nextIdx);
  };

  const removeGroup = (index: number) => {
    remove(index);
    setSelectedIndex((prev) => Math.max(0, Math.min(prev > index ? prev - 1 : prev, fields.length - 2)));
  };

  return (
    <Form form={form}>
      <ConfigWorkbenchShell
        listLabel="导航分组列表"
        items={items}
        selectedIndex={safeIndex}
        onSelect={setSelectedIndex}
        addLabel="添加分组"
        onAdd={addGroup}
        detailAriaLabel={`分组 ${safeIndex + 1}`}
        detail={
          activeField ? (
            <div key={activeField.key} className="space-y-5">
              <ConfigDetailHeader
                title={activeGroup?.name?.trim() || `分组 ${safeIndex + 1}`}
                badge={<Badge variant="secondary">{activeGroup?.links?.length ?? 0} 条链接</Badge>}
                actions={
                  <>
                    <Button type="button" variant="ghost" size="sm" onClick={() => duplicateGroup(safeIndex)}>
                      <Copy className="mr-1 h-4 w-4" />
                      复制
                    </Button>
                    {fields.length > 1 ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="text-destructive hover:bg-destructive-surface hover:text-destructive"
                        onClick={() => removeGroup(safeIndex)}
                      >
                        <Trash2 className="mr-1 h-4 w-4" />
                        删除分组
                      </Button>
                    ) : null}
                  </>
                }
              />

              <ConfigFieldGroup title="基本信息">
                <FormTextField form={form} name={`groups[${safeIndex}].name`} label="分组名称" placeholder="常用工具" />
              </ConfigFieldGroup>

              <NavGroupLinks form={form} groupIndex={safeIndex} />
            </div>
          ) : null
        }
      />
    </Form>
  );
});
