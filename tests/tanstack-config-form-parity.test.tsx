import { StrictMode, createRef } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { ConfigFormHandle } from "@/pages/settings/config-forms/types";
import { Ec2ConfigForm } from "@/pages/settings/config-forms/Ec2ConfigForm";
import { EnvProjectsConfigForm } from "@/pages/settings/config-forms/EnvProjectsConfigForm";
import { FORM_MIGRATION_CASES } from "./data/form-migration-cases";

afterEach(cleanup);
it.each(["rename", "remove"] as const)(
  "keeps the original secret classification when correcting duplicate variables by %s",
  async (action) => {
    const ref = createRef<ConfigFormHandle>();
    render(
      <EnvProjectsConfigForm
        ref={ref}
        initialData={{ projects: { one: { label: "One", vars: ["API_KEY", "HOST"], secret_vars: ["API_KEY"] } } }}
      />,
    );
    const second = screen.getByRole("textbox", { name: "变量名 2" });
    fireEvent.focus(second);
    fireEvent.change(second, { target: { value: "API_KEY" } });
    fireEvent.blur(second);
    expect(() => ref.current!.getValue()).toThrow("重复");
    await waitFor(() => expect(second).toHaveFocus());
    if (action === "rename") {
      fireEvent.change(second, { target: { value: "NEW_VAR" } });
      fireEvent.blur(second);
    } else fireEvent.click(screen.getAllByRole("button", { name: "删除变量" })[1]);
    expect(ref.current!.getValue()).toMatchObject({
      projects: { one: { secret_vars: expect.arrayContaining(["API_KEY"]) } },
    });
    expect(screen.getAllByRole("switch", { name: "凭据管理器" })[0]).toBeChecked();
  },
);
function readPath(value: unknown, path: readonly string[]): unknown {
  return path.reduce<unknown>((item, key) => (item as Record<string, unknown>)[key], value);
}

it.each(FORM_MIGRATION_CASES)(
  "preserves $id editable values, serialization and saved baseline",
  ({ component: Component, initialData, field, edited, savedPath }) => {
    const ref = createRef<ConfigFormHandle>();
    const view = render(
      <StrictMode>
        <TooltipProvider>
          <Component ref={ref} initialData={initialData} />
        </TooltipProvider>
      </StrictMode>,
    );
    const input = view.container.querySelector<HTMLInputElement>(`input[data-field-name="${field}"]`)!;
    expect(input).not.toBeNull();
    expect(input.labels?.length).toBeGreaterThan(0);
    const original = input.value;
    const initialOutput = ref.current!.getValue();
    expect(ref.current!.isDirty!()).toBe(false);
    fireEvent.change(input, { target: { value: edited } });
    expect(ref.current!.isDirty!()).toBe(true);
    expect(readPath(ref.current!.getValue(), savedPath)).toBe(edited);
    fireEvent.change(input, { target: { value: original } });
    expect(ref.current!.isDirty!()).toBe(false);
    expect(ref.current!.getValue()).toEqual(initialOutput);
    fireEvent.change(input, { target: { value: edited } });
    act(() => ref.current!.markSaved!());
    view.rerender(
      <StrictMode>
        <TooltipProvider>
          <Component ref={ref} initialData={initialData} />
        </TooltipProvider>
      </StrictMode>,
    );
    expect(input.value).toBe(edited);
    expect(ref.current!.isDirty!()).toBe(false);
    fireEvent.change(input, { target: { value: original } });
    expect(ref.current!.isDirty!()).toBe(true);
    fireEvent.change(input, { target: { value: edited } });
    expect(ref.current!.isDirty!()).toBe(false);
  },
);

it("keeps the remaining nested machine's values and DOM identity after deleting an earlier row", () => {
  const ref = createRef<ConfigFormHandle>();
  render(
    <Ec2ConfigForm
      ref={ref}
      initialData={{
        tenants: {
          one: {
            aws: { region: "us-east-1" },
            machines: { first: { id: "i-first", alias: "First" }, second: { id: "i-second", alias: "Second" } },
          },
        },
      }}
    />,
  );
  const second = screen.getByRole("group", { name: "租户 1 的机器映射第 2 项" });
  const alias = within(second).getByRole("textbox", { name: "别名" });
  fireEvent.change(alias, { target: { value: "Edited second" } });
  fireEvent.click(screen.getByRole("button", { name: "删除租户 1 的机器映射第 1 项" }));
  expect(
    within(screen.getByRole("group", { name: "租户 1 的机器映射第 1 项" })).getByRole("textbox", { name: "别名" }),
  ).toBe(alias);
  expect(ref.current!.getValue()).toMatchObject({
    tenants: { one: { machines: { second: { id: "i-second", alias: "Edited second" } } } },
  });
});

it("focuses the appended machine and then the first invalid field on a save attempt", async () => {
  const ref = createRef<ConfigFormHandle>();
  render(<Ec2ConfigForm ref={ref} initialData={FORM_MIGRATION_CASES[0].initialData} />);
  fireEvent.click(screen.getByRole("button", { name: "添加机器" }));
  const row = screen.getByRole("group", { name: "租户 1 的机器映射第 2 项" });
  expect(within(row).getByRole("textbox", { name: "键名" })).toHaveFocus();
  const id = screen.getByRole("textbox", { name: "租户 ID" });
  fireEvent.change(id, { target: { value: "" } });
  expect(() => ref.current!.getValue()).toThrow("ID");
  await waitFor(() => expect(id).toHaveFocus());
});

it("clears cross-row duplicate errors after removing the conflicting earlier tenant", async () => {
  const ref = createRef<ConfigFormHandle>();
  render(
    <Ec2ConfigForm
      ref={ref}
      initialData={{
        tenants: {
          one: { aws: { region: "us-east-1" }, machines: {} },
          two: { aws: { region: "us-west-2" }, machines: {} },
        },
      }}
    />,
  );
  const list = screen.getByRole("complementary", { name: "租户列表" });
  fireEvent.click(within(list).getByRole("button", { name: /two/ }));
  const secondId = screen.getByRole("textbox", { name: "租户 ID" });
  fireEvent.change(secondId, { target: { value: "one" } });
  fireEvent.blur(secondId);
  await waitFor(() => expect(screen.getByText(/ID.*重复/)).toBeInTheDocument());
  fireEvent.click(within(list).getAllByRole("button", { name: /one/ })[0]);
  fireEvent.click(screen.getByRole("button", { name: "删除租户 1" }));
  await waitFor(() => expect(screen.queryByText(/ID.*重复/)).not.toBeInTheDocument());
  expect(ref.current!.getValue()).toMatchObject({ tenants: { one: { aws: { region: "us-west-2" } } } });
});

it("normalizes renamed secret variables, displays field errors and clears them after correction", async () => {
  const ref = createRef<ConfigFormHandle>();
  render(
    <EnvProjectsConfigForm
      ref={ref}
      initialData={{ projects: { one: { label: "One", vars: ["API_KEY", "HOST"], secret_vars: ["API_KEY"] } } }}
    />,
  );
  const input = screen.getByRole("textbox", { name: "变量名 1" });
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: " new_key " } });
  fireEvent.blur(input);
  expect(input).toHaveValue("NEW_KEY");
  expect(ref.current!.getValue()).toMatchObject({
    projects: { one: { vars: ["NEW_KEY", "HOST"], secret_vars: ["NEW_KEY"] } },
  });
  fireEvent.change(input, { target: { value: "HOST" } });
  fireEvent.blur(input);
  expect(() => ref.current!.getValue()).toThrow("重复");
  await waitFor(() => expect(screen.getByText(/变量名.*重复/)).toBeInTheDocument());
  fireEvent.change(input, { target: { value: "API_KEY" } });
  fireEvent.blur(input);
  await waitFor(() => expect(screen.queryByText(/变量名.*重复/)).not.toBeInTheDocument());
});
