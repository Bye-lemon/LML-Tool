import { type FormModel, useFormArray } from "@/components/ui/form-model";
import { Button } from "@/components/ui/button";
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { FormTextField } from "@/components/ui/form-text-field";
import { Input } from "@/components/ui/input";
import { ConfigFormSection } from "@/pages/settings/config-forms/ConfigFormSection";
import { EditableRuleTable } from "@/pages/settings/config-forms/EditableRuleTable";
import { nextUniqueId } from "@/pages/settings/config-forms/serialize";
import type { ProxyFormValues } from "@/pages/settings/config-forms/types";
import { Plus, Trash2 } from "@/components/ui/fluent-icons";

export function BypassProfileEntries({
  form: control,
  profileIndex,
}: {
  form: FormModel<ProxyFormValues>;
  profileIndex: number;
}) {
  const { fields, append, remove } = useFormArray(control, `bypassProfiles[${profileIndex}].entries`);

  return (
    <EditableRuleTable
      columns={["地址 / 通配符", "说明（可选）", ""]}
      gridClassName="grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_2rem]"
      addLabel="添加规则"
      onAdd={() => append({ key: crypto.randomUUID(), pattern: "", comment: "" })}
      footerMeta={`共 ${fields.length} 条规则`}
      ariaLabel="排除规则"
    >
      {fields.map((entry, ei) => (
        <div
          key={entry.key}
          className="grid gap-2 px-2.5 py-2 @min-[32rem]/rules:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_2rem] @min-[32rem]/rules:items-start"
        >
          <FormField
            form={control}
            name={`bypassProfiles[${profileIndex}].entries[${ei}].pattern`}
            render={({ field }) => (
              <FormItem className="space-y-1">
                <FormLabel className="text-xs @min-[32rem]/rules:sr-only">地址/通配符</FormLabel>
                <FormControl>
                  <Input {...field} placeholder="127.*" className="h-8 font-mono text-xs" />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            form={control}
            name={`bypassProfiles[${profileIndex}].entries[${ei}].comment`}
            render={({ field }) => (
              <FormItem className="space-y-1">
                <FormLabel className="text-xs @min-[32rem]/rules:sr-only">说明（可选）</FormLabel>
                <FormControl>
                  <Input {...field} placeholder="环回地址" className="h-8 text-xs" />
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
              aria-label="删除规则"
              onClick={() => remove(ei)}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        </div>
      ))}
    </EditableRuleTable>
  );
}

export function BypassProfileEditor({
  form: control,
  profileIndex,
  onRemove,
  canRemove,
  titled = true,
}: {
  form: FormModel<ProxyFormValues>;
  profileIndex: number;
  onRemove: () => void;
  canRemove: boolean;
  titled?: boolean;
}) {
  const content = (
    <div className="space-y-4">
      <div className="grid gap-3 @min-[34rem]/config:grid-cols-2">
        <FormTextField
          form={control}
          name={`bypassProfiles[${profileIndex}].name`}
          label="显示名称"
          placeholder="本地网络"
        />
        <FormTextField
          form={control}
          name={`bypassProfiles[${profileIndex}].id`}
          label="Profile ID"
          placeholder="local"
          className="font-mono"
        />
      </div>
      <div className="space-y-2">
        <h4 className="text-muted-foreground text-xs font-semibold">排除规则</h4>
        <BypassProfileEntries form={control} profileIndex={profileIndex} />
      </div>
    </div>
  );

  if (!titled) return content;

  return (
    <ConfigFormSection
      title={`排除 Profile ${profileIndex + 1}`}
      action={
        canRemove ? (
          <Button type="button" variant="outline" size="sm" onClick={onRemove}>
            <Trash2 className="mr-1 h-4 w-4" />
            删除
          </Button>
        ) : null
      }
    >
      {content}
    </ConfigFormSection>
  );
}

export function BypassProfileListEditor({ form: control }: { form: FormModel<ProxyFormValues> }) {
  const getValues = control.getFieldValue;
  const { fields, append, remove } = useFormArray(control, "bypassProfiles");

  return (
    <div className="space-y-4">
      {fields.map((field, index) => (
        <BypassProfileEditor
          key={field.key}
          form={control}
          profileIndex={index}
          onRemove={() => remove(index)}
          canRemove={true}
        />
      ))}
      <Button
        type="button"
        variant="outline"
        onClick={() => {
          const ids = getValues("bypassProfiles").map((p) => p.id);
          const id = nextUniqueId("bypass", ids);
          append({
            key: crypto.randomUUID(),
            id,
            name: "",
            entries: [{ key: crypto.randomUUID(), pattern: "", comment: "" }],
          });
        }}
      >
        <Plus className="mr-1 h-4 w-4" />
        添加排除 Profile
      </Button>
    </div>
  );
}
