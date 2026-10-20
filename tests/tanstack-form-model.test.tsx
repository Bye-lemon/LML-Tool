import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { useFormStatus, useValidatedForm, validateForm } from "@/components/ui/form-model";

afterEach(cleanup);
const schema = z.object({ name: z.string().trim().min(1, "名称不能为空") });
function useModel() {
  const model = useValidatedForm({ schema, defaultValues: { name: "original" } });
  return { ...model, status: useFormStatus(model.form) };
}

it("compares against the current saved baseline across resets and subsequent renders", () => {
  const view = renderHook(useModel);
  act(() => view.result.current.form.setFieldValue("name", "edited"));
  expect(view.result.current.status.isDirty).toBe(true);
  act(() => view.result.current.reset(view.result.current.form.state.values));
  view.rerender();
  expect(view.result.current.form.state.values.name).toBe("edited");
  expect(view.result.current.status.isDirty).toBe(false);
  act(() => view.result.current.form.setFieldValue("name", "second"));
  expect(view.result.current.status.isDirty).toBe(true);
  act(() => view.result.current.form.setFieldValue("name", "edited"));
  expect(view.result.current.status.isDirty).toBe(false);
});

it("uses transformed Zod values at submission without silently transforming editable values", async () => {
  const view = renderHook(useModel);
  const submit = vi.fn();
  act(() => view.result.current.form.setFieldValue("name", "  trimmed  "));
  await act(async () => {
    await view.result.current.form.handleSubmit(submit);
  });
  expect(submit).toHaveBeenCalledWith({ name: "trimmed" });
  expect(view.result.current.form.state.values.name).toBe("  trimmed  ");
  expect(view.result.current.status.isSubmitting).toBe(false);
});

it("rejects invalid submission and permits correction and resubmission", async () => {
  const view = renderHook(useModel);
  const submit = vi.fn();
  act(() => view.result.current.form.setFieldValue("name", "   "));
  await act(async () => {
    await view.result.current.form.handleSubmit(submit);
  });
  expect(submit).not.toHaveBeenCalled();
  expect(view.result.current.form.state.isValid).toBe(false);
  act(() => view.result.current.form.setFieldValue("name", "corrected"));
  await act(async () => {
    await view.result.current.form.handleSubmit(submit);
  });
  expect(submit).toHaveBeenCalledWith({ name: "corrected" });
});

it("validates a manual action without entering submission or calling a save callback", async () => {
  const view = renderHook(useModel);
  act(() => view.result.current.form.setFieldValue("name", ""));
  let valid = true;
  await act(async () => {
    valid = await validateForm(view.result.current.form);
  });
  expect(valid).toBe(false);
  expect(view.result.current.status.isSubmitting).toBe(false);
});
