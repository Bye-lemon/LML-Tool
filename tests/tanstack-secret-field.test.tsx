import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { useValidatedForm } from "@/components/ui/form-model";
import { SecretInput } from "@/pages/settings/config-forms/SecretInput";

afterEach(cleanup);
const schema = z.object({ secret: z.string().min(1, "密钥不能为空") });
const submit = vi.fn();
function SecretForm() {
  const { form } = useValidatedForm({ schema, defaultValues: { secret: "" }, mode: "onBlur" });
  return (
    <>
      <FormField
        form={form}
        name="secret"
        render={({ field }) => (
          <FormItem>
            <FormLabel>密钥</FormLabel>
            <FormControl>
              <SecretInput fieldLabel="密钥" value={field.value} onChange={field.onChange} onBlur={field.onBlur} />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
      <button onClick={() => void form.handleSubmit(submit)}>保存密钥</button>
    </>
  );
}

it("forwards blur, accessible errors and focus ownership to the actual password input", async () => {
  render(<SecretForm />);
  const input = screen.getByLabelText("密钥", { exact: true });
  expect(input).toHaveAttribute("type", "password");
  fireEvent.blur(input);
  await waitFor(() => expect(screen.getByText("密钥不能为空")).toBeInTheDocument());
  expect(input).toHaveAttribute("aria-invalid", "true");
  expect(input.getAttribute("aria-describedby")?.split(" ")).toContain(screen.getByText("密钥不能为空").id);
  fireEvent.click(screen.getByRole("button", { name: "保存密钥" }));
  await waitFor(() => expect(input).toHaveFocus());
  expect(submit).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: "test-key" } });
  fireEvent.blur(input);
  await waitFor(() => expect(screen.queryByText("密钥不能为空")).not.toBeInTheDocument());
  expect(input).toHaveAttribute("aria-invalid", "false");
  fireEvent.click(screen.getByRole("button", { name: "显示 密钥" }));
  expect(input).toHaveAttribute("type", "text");
  expect(input).toHaveValue("test-key");
});
