import { createRef } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { EnvProjectsConfigForm } from "@/pages/settings/config-forms/EnvProjectsConfigForm";
import { EnvConfigForm } from "@/pages/settings/config-forms/EnvConfigForm";
import type { ConfigFormHandle } from "@/pages/settings/config-forms/types";

afterEach(cleanup);

describe("environment forms", () => {
  it("keeps project ID editing focused while typing a rename", async () => {
    const ref = createRef<ConfigFormHandle>();
    render(
      <EnvProjectsConfigForm ref={ref} initialData={{ projects: { demo: { vars: ["HOST"], secret_vars: [] } } }} />,
    );
    const input = screen.getByLabelText("项目 ID");
    await userEvent.clear(input);
    await userEvent.type(input, "renamed");
    expect(input).toHaveFocus();
    expect(ref.current?.getValue()).toMatchObject({ projects: { renamed: { __source_id: "demo" } } });
  });
  it("can turn off the last secret switch and preserves that choice when renaming", async () => {
    const ref = createRef<ConfigFormHandle>();
    render(
      <EnvProjectsConfigForm
        ref={ref}
        initialData={{ projects: { demo: { vars: ["API_KEY"], secret_vars: ["API_KEY"] } } }}
      />,
    );
    await userEvent.click(screen.getByRole("switch"));
    expect(screen.getByRole("switch")).not.toBeChecked();
    const input = screen.getByLabelText("变量名 1");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "OTHER_KEY" } });
    fireEvent.blur(input);
    expect(ref.current?.getValue()).toMatchObject({
      projects: { demo: { secret_vars: [], __var_renames: { OTHER_KEY: "API_KEY" } } },
    });
  });
  it("moves the secret flag with a variable rename and keeps migration alignment after deletion", async () => {
    const ref = createRef<ConfigFormHandle>();
    render(
      <EnvProjectsConfigForm
        ref={ref}
        initialData={{ projects: { demo: { vars: ["HOST", "API_KEY"], secret_vars: ["API_KEY"] } } }}
      />,
    );
    await userEvent.click(screen.getAllByLabelText("删除变量")[0]);
    await waitFor(() => expect(screen.queryByDisplayValue("HOST")).not.toBeInTheDocument());
    const input = screen.getByLabelText("变量名 1");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "RENAMED_KEY" } });
    fireEvent.blur(input);
    expect(screen.getByRole("switch")).toBeChecked();
    expect(ref.current?.getValue()).toMatchObject({
      projects: { demo: { secret_vars: ["RENAMED_KEY"], __var_renames: { RENAMED_KEY: "API_KEY" } } },
    });
  });
  it("follows profile renames and clears its record on deletion", async () => {
    const ref = createRef<ConfigFormHandle>();
    render(
      <EnvConfigForm
        ref={ref}
        initialData={{
          env: {
            demo: {
              vars: ["HOST"],
              secret_vars: [],
              active: "one",
              profiles: { one: { HOST: "a" }, two: { HOST: "b" } },
            },
          },
        }}
      />,
    );
    fireEvent.change(screen.getAllByLabelText("Profile ID")[0], { target: { value: "renamed" } });
    expect(ref.current?.getValue()).toMatchObject({
      env: { demo: { active: "renamed", profiles: { renamed: { HOST: "a" } } } },
    });
    await userEvent.click(screen.getAllByRole("button", { name: "删除" })[0]);
    expect((ref.current?.getValue().env as Record<string, Record<string, unknown>>).demo.active).toBeUndefined();
  });
  it("rejects duplicate profiles without overwriting either draft", async () => {
    const ref = createRef<ConfigFormHandle>();
    render(
      <EnvConfigForm
        ref={ref}
        initialData={{
          env: { demo: { vars: ["HOST"], secret_vars: [], profiles: { one: { HOST: "a" }, two: { HOST: "b" } } } },
        }}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: /two/ }));
    fireEvent.change(screen.getByLabelText("Profile ID"), { target: { value: "one" } });
    await act(async () => {
      expect(() => ref.current?.getValue()).toThrow("重复");
    });
    expect(screen.getByDisplayValue("b")).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole("button", { name: /one/ })[0]);
    expect(screen.getByDisplayValue("a")).toBeInTheDocument();
  });
});
