import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ConfigEditorPanel from "@/pages/settings/ConfigEditorPanel";

const mocks = vi.hoisted(() => ({ read: vi.fn(), write: vi.fn(), samples: vi.fn(), confirm: vi.fn() }));
vi.mock("@/lib/tauri-commands", () => ({ readConfigFile: mocks.read, listConfigSamples: mocks.samples }));
vi.mock("@/hooks/useMutations", () => ({ useWriteConfigFileMutation: () => ({ mutateAsync: mocks.write }) }));
vi.mock("@/hooks/useResolvedEditorTheme", () => ({ useResolvedEditorTheme: () => "light" }));
vi.mock("@/components/layout/ConfirmProvider", () => ({ useModals: () => ({ showConfirm: mocks.confirm }) }));
vi.mock("@uiw/react-codemirror", () => ({
  default: ({
    value,
    onChange,
    editable,
    "aria-label": ariaLabel,
  }: {
    value: string;
    onChange: (value: string) => void;
    editable: boolean;
    "aria-label"?: string;
  }) => (
    <textarea
      aria-label={ariaLabel}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      readOnly={!editable}
    />
  ),
}));
vi.mock("@/pages/settings/config-forms/registry", async () => {
  const { forwardRef, useImperativeHandle, useState } = await import("react");
  const Form = forwardRef(function Form({ initialData }: { initialData: Record<string, unknown> }, ref) {
    const [name, setName] = useState(String(initialData.name ?? ""));
    useImperativeHandle(ref, () => ({ getValue: () => ({ name }) }));
    return <input aria-label="表单名称" value={name} onChange={(event) => setName(event.target.value)} />;
  });
  return {
    hasReactConfigForm: () => true,
    REACT_CONFIG_FORM_COMPONENTS: { network: Form, env: Form, "env-projects": Form },
  };
});

const feature = { id: "network", label: "网络", file: "network.toml", defaultSampleId: "sample" };
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mocks.read.mockResolvedValue('name = "original"');
  mocks.confirm.mockResolvedValue(true);
  mocks.write.mockResolvedValue(undefined);
});
afterEach(cleanup);

const rawEditor = () => screen.getByRole("textbox", { name: /TOML 编辑器/ });

async function openRaw() {
  render(<ConfigEditorPanel feature={feature} />);
  await waitFor(() => expect(screen.getByLabelText("表单名称")).toHaveValue("original"));
  await userEvent.click(screen.getByRole("tab", { name: "TOML" }));
  const tab = screen.getByRole("tab", { name: "TOML" });
  const panel = document.getElementById(tab.getAttribute("aria-controls") ?? "");
  if (!(panel instanceof HTMLElement)) throw new Error("关联的 TOML 页签面板未渲染");
  expect(tab).toHaveAttribute("aria-controls", panel.id);
  expect(panel).toHaveAttribute("aria-labelledby", tab.id);
  expect(rawEditor()).toHaveAccessibleName("网络 TOML 编辑器");
}

describe("configuration draft integrity", () => {
  it("ignores a delayed response from the previous configuration file", async () => {
    let finishPrevious!: (content: string) => void;
    mocks.read.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          finishPrevious = resolve;
        }),
    );
    mocks.read.mockResolvedValueOnce('name = "current file"');
    const { rerender } = render(<ConfigEditorPanel feature={feature} />);
    rerender(<ConfigEditorPanel feature={{ ...feature, id: "env", file: "env.toml" }} />);
    await waitFor(() => expect(screen.getByLabelText("表单名称")).toHaveValue("current file"));
    await act(async () => finishPrevious('name = "obsolete file"'));
    expect(screen.getByLabelText("表单名称")).toHaveValue("current file");
  });
  it("blocks saving a failed load and recovers through retry", async () => {
    mocks.read.mockRejectedValueOnce(new Error("credential read failed"));
    render(
      <ConfigEditorPanel
        feature={{ id: "env-projects", label: "环境变量项目", file: "env-projects.toml", defaultSampleId: "sample" }}
      />,
    );
    await waitFor(() => expect(screen.getByRole("button", { name: "重试加载" })).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "保存" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(mocks.write).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "重试加载" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "保存" })).toBeEnabled());
    expect(screen.getByLabelText("表单名称")).toHaveValue("original");
  });
  it("rebases environment rename metadata after a successful save", async () => {
    let finish!: () => void;
    mocks.write.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    render(
      <ConfigEditorPanel
        feature={{ id: "env-projects", label: "环境变量项目", file: "env-projects.toml", defaultSampleId: "sample" }}
      />,
    );
    await waitFor(() => expect(screen.getByLabelText("表单名称")).toHaveValue("original"));
    await userEvent.click(screen.getByRole("tab", { name: "TOML" }));
    const raw = rawEditor();
    fireEvent.change(raw, {
      target: { value: '[projects.new]\nvars = ["HOST"]\nsecret_vars = []\n__source_id = "old"' },
    });
    await userEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(raw).toHaveAttribute("readonly");
    await act(async () => finish());
    expect((raw as HTMLTextAreaElement).value).not.toContain("__source_id");
    expect(raw).not.toHaveAttribute("readonly");
    await userEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(mocks.write.mock.calls[1][0].content).not.toContain("__source_id");
  });

  it("opens conflicting environment keys in Raw without mounting an invalid form", async () => {
    mocks.read.mockResolvedValue('[env.demo]\nvars = ["HOST"]\n[env.demo.profiles.one]\nHOST = "a"\nhost = "b"');
    render(
      <ConfigEditorPanel feature={{ id: "env", label: "环境变量", file: "env.toml", defaultSampleId: "sample" }} />,
    );
    await waitFor(() => expect(screen.getByRole("tab", { name: "TOML" })).toHaveAttribute("data-state", "active"));
    expect(screen.getByText(/大小写冲突/)).toBeInTheDocument();
    expect((rawEditor() as HTMLTextAreaElement).value).toContain('host = "b"');
  });
  it("keeps typing during save and resets to the saved snapshot", async () => {
    let finish!: () => void;
    mocks.write.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    await openRaw();
    fireEvent.change(rawEditor(), { target: { value: 'name = "submitted"' } });
    await userEvent.click(screen.getByRole("button", { name: "保存" }));
    fireEvent.change(rawEditor(), { target: { value: 'name = "new draft"' } });
    await act(async () => finish());
    expect(rawEditor()).toHaveValue('name = "new draft"');
    await userEvent.click(screen.getByRole("button", { name: "重置" }));
    expect(rawEditor()).toHaveValue('name = "submitted"');
  });

  it("rejects invalid TOML without losing Raw and allows switching after correction", async () => {
    await openRaw();
    fireEvent.change(rawEditor(), { target: { value: 'name = "unfinished' } });
    await userEvent.click(screen.getByRole("tab", { name: "表单" }));
    expect(screen.getByRole("tab", { name: "TOML" })).toHaveAttribute("data-state", "active");
    expect(rawEditor()).toHaveValue('name = "unfinished');
    expect(screen.getByText(/TOML 语法错误/)).toBeInTheDocument();
    fireEvent.change(rawEditor(), { target: { value: 'name = "fixed"' } });
    await userEvent.click(screen.getByRole("tab", { name: "表单" }));
    expect(screen.getByLabelText("表单名称")).toHaveValue("fixed");
  });

  it("returns to Raw when resetting to an invalid saved file", async () => {
    mocks.read.mockResolvedValue('name = "unfinished');
    render(<ConfigEditorPanel feature={feature} />);
    await waitFor(() => expect(rawEditor()).toHaveValue('name = "unfinished'));
    fireEvent.change(rawEditor(), { target: { value: 'name = "fixed"' } });
    await userEvent.click(screen.getByRole("tab", { name: "表单" }));
    await userEvent.click(screen.getByRole("button", { name: "重置" }));
    expect(screen.getByRole("tab", { name: "TOML" })).toHaveAttribute("data-state", "active");
    expect(rawEditor()).toHaveValue('name = "unfinished');
    expect(screen.getByText(/TOML 语法错误/)).toBeInTheDocument();
  });

  it("locks save while fetching and writing a default template", async () => {
    let finish!: (value: Array<{ id: string; content: string }>) => void;
    mocks.samples.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await openRaw();
    await userEvent.click(screen.getByRole("button", { name: "更多操作" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "用默认模板创建" }));
    expect(screen.getByRole("button", { name: "保存" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "更多操作" })).toBeDisabled();
    await act(async () => finish([{ id: "sample", content: 'name = "default"' }]));
    expect(mocks.write).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "保存" })).toBeEnabled();
  });

  it("preserves drafts after a rejected save and permits retry", async () => {
    mocks.write.mockRejectedValueOnce(new Error("write failed"));
    await openRaw();
    fireEvent.change(rawEditor(), { target: { value: 'name = "draft"' } });
    await userEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(rawEditor()).toHaveValue('name = "draft"');
    await userEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(mocks.write).toHaveBeenCalledTimes(2);
  });
});
