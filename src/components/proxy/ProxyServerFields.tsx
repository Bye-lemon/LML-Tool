import { type Control, useFieldArray, useFormContext } from "react-hook-form";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { nextUniqueId } from "@/pages/settings/config-forms/serialize";
import type { ProxyFormValues } from "@/pages/settings/config-forms/types";

export function ProxyServerFields({
  control,
  index,
  onRemove,
  canRemove,
}: {
  control: Control<ProxyFormValues>;
  index: number;
  onRemove: () => void;
  canRemove: boolean;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <FormField
        control={control}
        name={`serverProfiles.${index}.id`}
        render={({ field }) => (
          <FormItem>
            <FormLabel>地址 ID</FormLabel>
            <FormControl>
              <Input placeholder="clash" {...field} />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
      <FormField
        control={control}
        name={`serverProfiles.${index}.name`}
        render={({ field }) => (
          <FormItem>
            <FormLabel>显示名称</FormLabel>
            <FormControl>
              <Input placeholder="Clash 本地" {...field} />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
      <FormField
        control={control}
        name={`serverProfiles.${index}.server`}
        render={({ field }) => (
          <FormItem className="sm:col-span-2">
            <FormLabel>代理服务器</FormLabel>
            <FormControl>
              <Input placeholder="127.0.0.1:7890" {...field} />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
      {canRemove && (
        <div className="sm:col-span-2">
          <Button type="button" variant="outline" size="sm" onClick={onRemove}>
            <Trash2 className="mr-1 h-4 w-4" />
            删除
          </Button>
        </div>
      )}
    </div>
  );
}

export function ProxyServerListEditor({ control }: { control: Control<ProxyFormValues> }) {
  const { getValues } = useFormContext<ProxyFormValues>();
  const { fields, append, remove } = useFieldArray({ control, name: "serverProfiles", keyName: "key" });

  return (
    <div className="space-y-4">
      {fields.map((field, index) => (
        <div key={field.key} className="rounded-lg border p-4">
          <ProxyServerFields
            control={control}
            index={index}
            onRemove={() => remove(index)}
            canRemove={fields.length > 1}
          />
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        onClick={() => {
          const ids = getValues("serverProfiles").map((s) => s.id);
          const id = nextUniqueId("server", ids);
          append({ key: `server-${Date.now()}`, id, name: "", server: "" });
        }}
      >
        <Plus className="mr-1 h-4 w-4" />
        添加代理地址
      </Button>
    </div>
  );
}
