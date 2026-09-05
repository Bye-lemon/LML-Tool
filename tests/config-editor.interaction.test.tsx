import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ConfigEditorPanel from "@/pages/settings/ConfigEditorPanel";

const mocks = vi.hoisted(() => ({ read: vi.fn(), write: vi.fn(), samples: vi.fn(), confirm: vi.fn() }));
vi.mock("@/lib/tauri-commands", () => ({ readConfigFile: mocks.read, listConfigSamples: mocks.samples }));
vi.mock("@/hooks/useMutations", () => ({ useWriteConfigFileMutation: () => ({ mutateAsync: mocks.write }) }));
vi.mock("@/hooks/useQueries", () => ({ useConfigDirQuery: () => ({ data: "config" }) }));
vi.mock("@/hooks/useResolvedEditorTheme", () => ({ useResolvedEditorTheme: () => "light" }));
vi.mock("@/components/layout/ConfirmProvider", () => ({ useModals: () => ({ showConfirm: mocks.confirm }) }));
vi.mock("@uiw/react-codemirror", () => ({
  default: ({ value, onChange, editable }: { value: string; onChange: (value: string) => void; editable: boolean }) => (
    <textarea
      aria-label="Raw 内容"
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
  return { hasReactConfigForm: () => true, getReactConfigForm: () => Form };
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

async function openRaw() {
  render(<ConfigEditorPanel feature={feature} />);
  await waitFor(() => expect(screen.getByLabelText("表单名称")).toHaveValue("original"));
  await userEvent.click(screen.getByRole("tab", { name: "Raw" }));
}

describe("configuration draft integrity", () => {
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
    await userEvent.click(screen.getByRole("tab", { name: "Raw" }));
    const raw = screen.getByLabelText("Raw 内容");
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
    await waitFor(() => expect(screen.getByRole("tab", { name: "Raw" })).toHaveAttribute("data-state", "active"));
    expect(screen.getByText(/大小写冲突/)).toBeInTheDocument();
    expect((screen.getByLabelText("Raw 内容") as HTMLTextAreaElement).value).toContain('host = "b"');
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
    fireEvent.change(screen.getByLabelText("Raw 内容"), { target: { value: 'name = "submitted"' } });
    await userEvent.click(screen.getByRole("button", { name: "保存" }));
    fireEvent.change(screen.getByLabelText("Raw 内容"), { target: { value: 'name = "new draft"' } });
    await act(async () => finish());
    expect(screen.getByLabelText("Raw 内容")).toHaveValue('name = "new draft"');
    await userEvent.click(screen.getByRole("button", { name: "展开操作" }));
    await userEvent.click(screen.getByRole("button", { name: "重置" }));
    expect(screen.getByLabelText("Raw 内容")).toHaveValue('name = "submitted"');
  });

  it("rejects invalid TOML without losing Raw and allows switching after correction", async () => {
    await openRaw();
    fireEvent.change(screen.getByLabelText("Raw 内容"), { target: { value: 'name = "unfinished' } });
    await userEvent.click(screen.getByRole("tab", { name: "Editor" }));
    expect(screen.getByRole("tab", { name: "Raw" })).toHaveAttribute("data-state", "active");
    expect(screen.getByLabelText("Raw 内容")).toHaveValue('name = "unfinished');
    expect(screen.getByText(/TOML 语法错误/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Raw 内容"), { target: { value: 'name = "fixed"' } });
    await userEvent.click(screen.getByRole("tab", { name: "Editor" }));
    expect(screen.getByLabelText("表单名称")).toHaveValue("fixed");
  });

  it("returns to Raw when resetting to an invalid saved file", async () => {
    mocks.read.mockResolvedValue('name = "unfinished');
    render(<ConfigEditorPanel feature={feature} />);
    await waitFor(() => expect(screen.getByLabelText("Raw 内容")).toHaveValue('name = "unfinished'));
    fireEvent.change(screen.getByLabelText("Raw 内容"), { target: { value: 'name = "fixed"' } });
    await userEvent.click(screen.getByRole("tab", { name: "Editor" }));
    await userEvent.click(screen.getByRole("button", { name: "展开操作" }));
    await userEvent.click(screen.getByRole("button", { name: "重置" }));
    expect(screen.getByRole("tab", { name: "Raw" })).toHaveAttribute("data-state", "active");
    expect(screen.getByLabelText("Raw 内容")).toHaveValue('name = "unfinished');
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
    await userEvent.click(screen.getByRole("button", { name: "展开操作" }));
    await userEvent.click(screen.getByRole("button", { name: "用默认模板创建" }));
    expect(screen.getByRole("button", { name: "保存" })).toBeDisabled();
    expect(screen.getByRole("button", { name: /用默认模板创建/ })).toBeDisabled();
    await act(async () => finish([{ id: "sample", content: 'name = "default"' }]));
    expect(mocks.write).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "保存" })).toBeEnabled();
  });

  it("preserves drafts after a rejected save and permits retry", async () => {
    mocks.write.mockRejectedValueOnce(new Error("write failed"));
    await openRaw();
    fireEvent.change(screen.getByLabelText("Raw 内容"), { target: { value: 'name = "draft"' } });
    await userEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(screen.getByLabelText("Raw 内容")).toHaveValue('name = "draft"');
    await userEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(mocks.write).toHaveBeenCalledTimes(2);
  });
});
