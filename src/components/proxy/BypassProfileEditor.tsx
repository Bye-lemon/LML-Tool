import { type Control, useFieldArray, useFormContext } from "react-hook-form";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { ConfigFormSection } from "@/pages/settings/config-forms/ConfigFormSection";
import { nextUniqueId } from "@/pages/settings/config-forms/serialize";
import type { ProxyFormValues } from "@/pages/settings/config-forms/types";

function BypassProfileEntries({ control, profileIndex }: { control: Control<ProxyFormValues>; profileIndex: number }) {
  const { fields, append, remove } = useFieldArray({
    control,
    name: `bypassProfiles.${profileIndex}.entries`,
    keyName: "key",
  });

  return (
    <div className="@container/rules space-y-3">
      <p className="text-sm font-medium">排除规则</p>
      {fields.map((entry, ei) => (
        <div
          key={entry.key}
          className="grid gap-2 rounded-lg border p-3 @min-[32rem]/rules:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
        >
          <FormField
            control={control}
            name={`bypassProfiles.${profileIndex}.entries.${ei}.pattern`}
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs">地址/通配符</FormLabel>
                <FormControl>
                  <Input placeholder="127.*" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={control}
            name={`bypassProfiles.${profileIndex}.entries.${ei}.comment`}
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs">说明（可选）</FormLabel>
                <FormControl>
                  <Input placeholder="环回地址" {...field} />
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
              aria-label="删除规则"
              onClick={() => remove(ei)}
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
        onClick={() => append({ key: `entry-${Date.now()}`, pattern: "", comment: "" })}
      >
        <Plus className="mr-1 h-4 w-4" />
        添加规则
      </Button>
    </div>
  );
}

export function BypassProfileEditor({
  control,
  profileIndex,
  onRemove,
  canRemove,
  titled = true,
}: {
  control: Control<ProxyFormValues>;
  profileIndex: number;
  onRemove: () => void;
  canRemove: boolean;
  titled?: boolean;
}) {
  const content = (
    <div className="space-y-3">
      <div className="responsive-fields gap-3">
        <FormField
          control={control}
          name={`bypassProfiles.${profileIndex}.id`}
          render={({ field }) => (
            <FormItem>
              <FormLabel>Profile ID</FormLabel>
              <FormControl>
                <Input placeholder="local" {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={control}
          name={`bypassProfiles.${profileIndex}.name`}
          render={({ field }) => (
            <FormItem>
              <FormLabel>显示名称</FormLabel>
              <FormControl>
                <Input placeholder="本地网络" {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
      </div>
      <BypassProfileEntries control={control} profileIndex={profileIndex} />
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

export function BypassProfileListEditor({ control }: { control: Control<ProxyFormValues> }) {
  const { getValues } = useFormContext<ProxyFormValues>();
  const { fields, append, remove } = useFieldArray({ control, name: "bypassProfiles", keyName: "key" });

  return (
    <div className="space-y-4">
      {fields.map((field, index) => (
        <BypassProfileEditor
          key={field.key}
          control={control}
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
            key: `bypass-${Date.now()}`,
            id,
            name: "",
            entries: [{ key: `entry-${Date.now()}`, pattern: "", comment: "" }],
          });
        }}
      >
        <Plus className="mr-1 h-4 w-4" />
        添加排除 Profile
      </Button>
    </div>
  );
}
