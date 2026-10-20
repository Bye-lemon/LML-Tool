import { describe, expect, it } from "vitest";
import { FormApi } from "@tanstack/react-form";
import { ec2FormSchema } from "../../src/pages/settings/config-forms/schemas";
import { parseEc2FormData, serializeEc2Form } from "../../src/pages/settings/config-forms/serializers/ec2";

const initial = () => ({
  tenants: parseEc2FormData({
    tenants: {
      production: { aws: { region: "us-east-1" }, machines: { web: { id: "i-web" }, worker: { id: "i-worker" } } },
      staging: { aws: { region: "us-west-2" }, machines: { api: { id: "i-api" } } },
    },
  }),
});

describe("TanStack Form integration contracts using production EC2 schema and serializer", () => {
  it("distinguishes persistent dirty from current-value dirty and resets the saved baseline", () => {
    const form = new FormApi({ defaultValues: initial() });
    const unmount = form.mount();
    form.setFieldValue("tenants[0].region", "eu-west-1");
    expect(form.state.isDirty).toBe(true);
    expect(form.state.isDefaultValue).toBe(false);
    form.setFieldValue("tenants[0].region", "us-east-1");
    expect(form.state.isDirty).toBe(true);
    expect(form.state.isDefaultValue).toBe(true);
    form.setFieldValue("tenants[0].region", "eu-west-1");
    form.reset(form.state.values);
    expect(form.state.isDefaultValue).toBe(true);
    expect(form.state.isDirty).toBe(false);
    unmount();
  });

  it("preserves nested array values and stable domain row keys after removing preceding rows", async () => {
    const form = new FormApi({ defaultValues: initial() });
    const unmount = form.mount();
    const remainingKey = form.state.values.tenants[0].machines[1].key;
    await form.removeFieldValue("tenants[0].machines", 0);
    expect(form.state.values.tenants[0].machines[0]).toMatchObject({ key: remainingKey, id: "i-worker" });
    await form.removeFieldValue("tenants", 0);
    expect(form.state.values.tenants[0].id).toBe("staging");
    expect(serializeEc2Form(ec2FormSchema.parse(form.state.values).tenants)).toMatchObject({
      tenants: { staging: { machines: { api: { id: "i-api" } } } },
    });
    unmount();
  });

  it("validates production cross-row rules while leaving transformations to the save boundary", async () => {
    const form = new FormApi({ defaultValues: initial(), validators: { onSubmit: ec2FormSchema } });
    const unmount = form.mount();
    form.setFieldValue("tenants[1].id", "production");
    await form.validate("submit");
    expect(form.state.errors.length).toBeGreaterThan(0);
    form.setFieldValue("tenants[1].id", "staging");
    form.setFieldValue("tenants[0].region", " us-east-1 ");
    await form.validate("submit");
    expect(form.state.errors).toHaveLength(0);
    expect(form.state.values.tenants[0].region).toBe(" us-east-1 ");
    expect(ec2FormSchema.parse(form.state.values).tenants[0].region).toBe("us-east-1");
    unmount();
  });
});
