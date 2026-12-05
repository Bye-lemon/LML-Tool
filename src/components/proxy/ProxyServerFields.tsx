import { type FormModel, useFormArray } from "@/components/ui/form-model";
import { Button } from "@/components/ui/button";
import { FormTextField } from "@/components/ui/form-text-field";
import { nextUniqueId } from "@/pages/settings/config-forms/serialize";
import type { ProxyFormValues } from "@/pages/settings/config-forms/types";
import { Plus, Trash2 } from "@/components/ui/fluent-icons";

export function ProxyServerFields({
  form: control,
  index,
  onRemove,
  canRemove,
}: {
  form: FormModel<ProxyFormValues>;
  index: number;
  onRemove: () => void;
  canRemove: boolean;
}) {
  return (
    <div className="responsive-fields gap-3">
      <FormTextField form={control} name={`serverProfiles[${index}].id`} label="地址 ID" placeholder="clash" />
      <FormTextField form={control} name={`serverProfiles[${index}].name`} label="显示名称" placeholder="Clash 本地" />
      <FormTextField
        form={control}
        name={`serverProfiles[${index}].server`}
        label="代理服务器"
        itemClassName="sm:col-span-2"
        placeholder="127.0.0.1:7890"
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

export function ProxyServerListEditor({ form: control }: { form: FormModel<ProxyFormValues> }) {
  const getValues = control.getFieldValue;
  const { fields, append, remove } = useFormArray(control, "serverProfiles");

  return (
    <div className="space-y-4">
      {fields.map((field, index) => (
        <div key={field.key} className="rounded-lg border p-4">
          <ProxyServerFields
            form={control}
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
          append({ key: crypto.randomUUID(), id, name: "", server: "" });
        }}
      >
        <Plus className="mr-1 h-4 w-4" />
        添加代理地址
      </Button>
    </div>
  );
}
