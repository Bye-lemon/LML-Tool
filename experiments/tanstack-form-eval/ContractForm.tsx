import { useForm } from "@tanstack/react-form";
import { ec2FormSchema } from "../../src/pages/settings/config-forms/schemas";
import { parseEc2FormData, serializeEc2Form } from "../../src/pages/settings/config-forms/serializers/ec2";

/** Isolated API/type/Compiler probe; not a production settings form. */
export function ContractForm({ initialData }: { initialData: Record<string, unknown> }) {
  const form = useForm({
    defaultValues: { tenants: parseEc2FormData(initialData) },
    validators: { onBlur: ec2FormSchema },
    onSubmit: ({ value }) => {
      // Standard Schema validation does not apply Zod's trim/transforms to values.
      return serializeEc2Form(ec2FormSchema.parse(value).tenants);
    },
  });
  return (
    <div>
      <form.Field name="tenants" mode="array">
        {(tenants) =>
          tenants.state.value.map((tenant, index) => (
            <div key={tenant.key}>
              <form.Field name={`tenants[${index}].region`}>
                {(field) => (
                  <input
                    aria-label={`区域 ${index + 1}`}
                    value={field.state.value}
                    onBlur={field.handleBlur}
                    onChange={(event) => field.handleChange(event.target.value)}
                  />
                )}
              </form.Field>
              <form.Field name={`tenants[${index}].machines`} mode="array">
                {(machines) =>
                  machines.state.value.map((machine, machineIndex) => (
                    <form.Field key={machine.key} name={`tenants[${index}].machines[${machineIndex}].alias`}>
                      {(field) => (
                        <input
                          aria-label={`机器别名 ${index + 1}-${machineIndex + 1}`}
                          value={field.state.value}
                          onBlur={field.handleBlur}
                          onChange={(event) => field.handleChange(event.target.value)}
                        />
                      )}
                    </form.Field>
                  ))
                }
              </form.Field>
            </div>
          ))
        }
      </form.Field>
      <form.Subscribe selector={(state) => state.isDefaultValue}>
        {(isDefaultValue) => <output>{isDefaultValue ? "已保存" : "未保存"}</output>}
      </form.Subscribe>
    </div>
  );
}
