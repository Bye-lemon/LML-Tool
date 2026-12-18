import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConfirmProvider } from "@/components/layout/ConfirmProvider";
import { QueryErrorState } from "@/components/layout/QueryErrorState";
import { SettingsSaveBar } from "@/components/settings/SettingsSaveBar";
import { ScrollArea } from "@/components/ui/scroll-area";
import { WorkbenchSplit } from "@/components/ui/workbench-split";
import type { VoiceHistoryEntry, VoiceSettings } from "@/lib/voice-input";
import { VoiceHistoryPanel } from "@/pages/voice-history/VoiceHistoryPanel";

const voiceApi = vi.hoisted(() => ({
  listVoiceHistory: vi.fn(),
  correctVoiceHistory: vi.fn(),
  deleteVoiceHistory: vi.fn(),
  clearVoiceHistory: vi.fn(),
  getVoiceCorrectionSuggestions: vi.fn(),
}));
const notifications = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  loading: vi.fn(),
  dismiss: vi.fn(),
}));
vi.mock("@/lib/voice-input", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/voice-input")>();
  return { ...actual, ...voiceApi };
});
vi.mock("@/lib/toast", () => ({ toast: notifications }));

afterEach(cleanup);

function renderHistoryPanel() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const settings = {
    enabled: false,
    clipboard_delivery: false,
    microphone: null,
    microphone_id: null,
    provider: null,
    vocabulary: [],
    app_rules: [],
    replacements: [],
    read_context: false,
    polish: false,
    pre_roll_enabled: false,
    save_history: false,
  } as VoiceSettings;
  return render(
    <QueryClientProvider client={client}>
      <ConfirmProvider>
        <VoiceHistoryPanel
          settings={settings}
          saveHistory={false}
          onSaveHistoryChange={() => {}}
          saving={false}
          onSaveLearned={async () => {}}
        />
      </ConfirmProvider>
    </QueryClientProvider>,
  );
}

const historyEntries: VoiceHistoryEntry[] = [
  {
    id: "h1",
    created_at: 1766000000000,
    corrected_at: null,
    executable: "Code.exe",
    raw_text: "第一条内容。",
    polished_text: "第一条内容。",
    delivered_text: "第一条内容。",
    final_text: "第一条内容。",
  },
  {
    id: "h2",
    created_at: 1766000001000,
    corrected_at: null,
    executable: "Note.exe",
    raw_text: "第二条内容。",
    polished_text: "第二条内容。",
    delivered_text: "第二条内容。",
    final_text: "第二条内容。",
  },
];

describe("SettingsSaveBar 兼容扩展", () => {
  it("保持既有调用方的默认行为：只显示保存按钮并处理禁用与保存中", () => {
    const onSave = vi.fn();
    const view = render(<SettingsSaveBar saving disabled onSave={onSave} saveLabel="保存模型配置" />);
    const save = screen.getByRole("button", { name: /保存模型配置/ });
    expect(save).toBeDisabled();
    expect(save.querySelector(".animate-spin")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "撤销更改" })).not.toBeInTheDocument();
    view.rerender(<SettingsSaveBar onSave={onSave} saveLabel="保存模型配置" />);
    fireEvent.click(screen.getByRole("button", { name: "保存模型配置" }));
    expect(onSave).toHaveBeenCalledOnce();
  });

  it("支持未保存提示、撤销按钮与就地错误", () => {
    const onSave = vi.fn();
    const onCancel = vi.fn();
    render(
      <SettingsSaveBar
        onSave={onSave}
        saveLabel="保存设置"
        message="有未保存的更改"
        onCancel={onCancel}
        cancelLabel="撤销更改"
        error="保存失败"
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent("有未保存的更改");
    expect(screen.getByRole("alert")).toHaveTextContent("保存失败");
    fireEvent.click(screen.getByRole("button", { name: "撤销更改" }));
    expect(onCancel).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "保存设置" }));
    expect(onSave).toHaveBeenCalledOnce();
  });

  it("保存中同时禁用撤销按钮", () => {
    const onCancel = vi.fn();
    render(<SettingsSaveBar saving onSave={() => {}} onCancel={onCancel} message="有未保存的更改" />);
    expect(screen.getByRole("button", { name: "撤销更改" })).toBeDisabled();
    expect(screen.getByRole("button", { name: /保存$/ })).toBeDisabled();
  });
});

describe("ScrollArea 可访问滚动视口", () => {
  it("把角色、aria-label、tabIndex 与焦点样式放到原生滚动视口，根节点不是额外 tab stop", () => {
    const view = render(
      <ScrollArea
        className="focus-windows h-40 rounded-md border focus-visible:outline-2"
        role="region"
        aria-label="词条列表"
        tabIndex={0}
      >
        <p>条目</p>
      </ScrollArea>,
    );
    const viewport = screen.getByRole("region", { name: "词条列表" });
    expect(viewport).toHaveAttribute("data-slot", "scroll-area-viewport");
    expect(viewport).toHaveAttribute("tabindex", "0");
    expect(viewport.className).toContain("focus-windows");
    expect(viewport.className).toContain("focus-visible:outline-2");
    viewport.focus();
    expect(viewport).toHaveFocus();
    const root = view.container.firstElementChild as HTMLElement;
    expect(root).toHaveAttribute("data-slot", "scroll-area");
    expect(root).not.toHaveAttribute("role");
    expect(root).not.toHaveAttribute("tabindex");
    expect(root.className).toContain("overflow-hidden");
    expect(root.className).toContain("h-40");
    expect(root.className).not.toContain("focus-windows");
  });

  it("把焦点环收进滚动视口内部，避免被 overflow-hidden 根节点裁剪", () => {
    const view = render(
      <ScrollArea
        className="focus-windows h-40 rounded-md border focus-visible:outline-2"
        role="region"
        aria-label="内缩焦点环"
        tabIndex={0}
      >
        <p>条目</p>
      </ScrollArea>,
    );
    const viewport = screen.getByRole("region", { name: "内缩焦点环" });
    expect(viewport.className).toContain("scroll-area-inset-focus");
    const root = view.container.firstElementChild as HTMLElement;
    expect(root.className).toContain("overflow-hidden");
    expect(root.className).not.toContain("scroll-area-inset-focus");
    expect(root.className).not.toContain("focus-visible:outline-2");
    viewport.focus();
    expect(viewport).toHaveFocus();
  });
});

describe("WorkbenchSplit 布局回调", () => {
  it("窄容器报告 vertical，宽容器报告 horizontal", () => {
    const onLayoutChange = vi.fn();
    const view = render(
      <WorkbenchSplit storageKey="voice-layout-test" label="调整列表与详情宽度" onLayoutChange={onLayoutChange}>
        <p>列表</p>
        <p>详情</p>
      </WorkbenchSplit>,
    );
    expect(view.container.querySelector('[data-layout="vertical"]')).not.toBeNull();
    expect(onLayoutChange).toHaveBeenLastCalledWith("vertical");
    const original = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function () {
      return {
        width: 1000,
        height: 600,
        top: 0,
        left: 0,
        right: 1000,
        bottom: 600,
        x: 0,
        y: 0,
        toJSON() {},
      } as DOMRect;
    };
    try {
      fireEvent(window, new Event("resize"));
      expect(view.container.querySelector('[data-layout="horizontal"]')).not.toBeNull();
      expect(onLayoutChange).toHaveBeenLastCalledWith("horizontal");
    } finally {
      HTMLElement.prototype.getBoundingClientRect = original;
    }
    view.unmount();
  });

  it("按初始像素宽度设置默认分割，且不改变既有 defaultRatio 调用方", async () => {
    const original = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function () {
      return {
        width: 1000,
        height: 600,
        top: 0,
        left: 0,
        right: 1000,
        bottom: 600,
        x: 0,
        y: 0,
        toJSON() {},
      } as DOMRect;
    };
    try {
      localStorage.removeItem("lml-tool-split:voice-width-test");
      const pixel = render(
        <WorkbenchSplit
          storageKey="voice-width-test"
          label="调整列表与详情宽度"
          defaultFirstWidth={340}
          minFirst={300}
          minSecond={360}
        >
          <p>列表</p>
          <p>详情</p>
        </WorkbenchSplit>,
      );
      fireEvent(window, new Event("resize"));
      await waitFor(() => expect(screen.getByRole("separator")).toHaveAttribute("aria-valuenow"));
      // (1000 - 16) 可用宽度下 340px 约为 34.6%，把手值取整为 35。
      expect(screen.getByRole("separator")).toHaveAttribute("aria-valuenow", "35");
      pixel.unmount();
      cleanup();

      localStorage.removeItem("lml-tool-split:legacy-ratio-test");
      const legacy = render(
        <WorkbenchSplit storageKey="legacy-ratio-test" label="调整列表与详情宽度">
          <p>列表</p>
          <p>详情</p>
        </WorkbenchSplit>,
      );
      fireEvent(window, new Event("resize"));
      await waitFor(() => expect(screen.getByRole("separator")).toHaveAttribute("aria-valuenow"));
      expect(screen.getByRole("separator")).toHaveAttribute("aria-valuenow", "38");
      legacy.unmount();
      cleanup();

      localStorage.setItem("lml-tool-split:voice-width-test", "50");
      const stored = render(
        <WorkbenchSplit
          storageKey="voice-width-test"
          label="调整列表与详情宽度"
          defaultFirstWidth={340}
          minFirst={300}
          minSecond={360}
        >
          <p>列表</p>
          <p>详情</p>
        </WorkbenchSplit>,
      );
      fireEvent(window, new Event("resize"));
      await waitFor(() => expect(screen.getByRole("separator")).toHaveAttribute("aria-valuenow"));
      expect(screen.getByRole("separator")).toHaveAttribute("aria-valuenow", "50");
      stored.unmount();
      localStorage.removeItem("lml-tool-split:voice-width-test");
    } finally {
      HTMLElement.prototype.getBoundingClientRect = original;
    }
  });

  it("双击把手移除持久化并回到 defaultFirstWidth，旧调用方回到 defaultRatio", async () => {
    class TestPointerEvent extends MouseEvent {
      pointerId = 1;
      isPrimary = true;
      pointerType = "mouse";
    }
    vi.stubGlobal("PointerEvent", TestPointerEvent);
    const original = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function () {
      return {
        width: 1000,
        height: 600,
        top: 0,
        left: 0,
        right: 1000,
        bottom: 600,
        x: 0,
        y: 0,
        toJSON() {},
      } as DOMRect;
    };
    try {
      localStorage.removeItem("lml-tool-split:voice-reset-test");
      const pixel = render(
        <WorkbenchSplit
          storageKey="voice-reset-test"
          label="调整列表与详情宽度"
          defaultFirstWidth={340}
          minFirst={300}
          minSecond={360}
        >
          <p>列表</p>
          <p>详情</p>
        </WorkbenchSplit>,
      );
      fireEvent(window, new Event("resize"));
      await waitFor(() => expect(screen.getByRole("separator")).toHaveAttribute("aria-valuenow", "35"));
      const pixelHandle = screen.getByRole("separator");
      fireEvent.pointerDown(pixelHandle, {
        button: 0,
        clientX: 380,
        isPrimary: true,
        pointerId: 1,
        pointerType: "mouse",
      });
      fireEvent.pointerMove(pixelHandle, { clientX: 600, buttons: 1, pointerId: 1 });
      fireEvent.pointerUp(pixelHandle);
      await waitFor(() => expect(localStorage.getItem("lml-tool-split:voice-reset-test")).not.toBeNull());
      expect(screen.getByRole("separator")).not.toHaveAttribute("aria-valuenow", "35");
      fireEvent.doubleClick(screen.getByRole("separator"));
      await waitFor(() => expect(localStorage.getItem("lml-tool-split:voice-reset-test")).toBeNull());
      await waitFor(() => expect(screen.getByRole("separator")).toHaveAttribute("aria-valuenow", "35"));
      pixel.unmount();
      cleanup();

      localStorage.removeItem("lml-tool-split:voice-reset-legacy-test");
      render(
        <WorkbenchSplit storageKey="voice-reset-legacy-test" label="调整列表与详情宽度">
          <p>列表</p>
          <p>详情</p>
        </WorkbenchSplit>,
      );
      fireEvent(window, new Event("resize"));
      await waitFor(() => expect(screen.getByRole("separator")).toHaveAttribute("aria-valuenow", "38"));
      const legacyHandle = screen.getByRole("separator");
      fireEvent.pointerDown(legacyHandle, {
        button: 0,
        clientX: 380,
        isPrimary: true,
        pointerId: 1,
        pointerType: "mouse",
      });
      fireEvent.pointerMove(legacyHandle, { clientX: 600, buttons: 1, pointerId: 1 });
      fireEvent.pointerUp(legacyHandle);
      await waitFor(() => expect(localStorage.getItem("lml-tool-split:voice-reset-legacy-test")).not.toBeNull());
      fireEvent.doubleClick(screen.getByRole("separator"));
      await waitFor(() => expect(localStorage.getItem("lml-tool-split:voice-reset-legacy-test")).toBeNull());
      await waitFor(() => expect(screen.getByRole("separator")).toHaveAttribute("aria-valuenow", "38"));
      cleanup();
    } finally {
      HTMLElement.prototype.getBoundingClientRect = original;
      localStorage.removeItem("lml-tool-split:voice-reset-test");
      localStorage.removeItem("lml-tool-split:voice-reset-legacy-test");
      vi.unstubAllGlobals();
    }
  });

  it("内联回调重新渲染不重复通知布局，仅在布局切换时通知", async () => {
    const calls: string[] = [];
    const renderSplit = () => (
      <WorkbenchSplit
        storageKey="voice-callback-test"
        label="调整列表与详情宽度"
        onLayoutChange={(layout) => calls.push(layout)}
      >
        <p>列表</p>
        <p>详情</p>
      </WorkbenchSplit>
    );
    const view = render(renderSplit());
    expect(calls).toEqual(["vertical"]);
    view.rerender(renderSplit());
    expect(calls).toEqual(["vertical"]);
    const original = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function () {
      return {
        width: 1000,
        height: 600,
        top: 0,
        left: 0,
        right: 1000,
        bottom: 600,
        x: 0,
        y: 0,
        toJSON() {},
      } as DOMRect;
    };
    try {
      fireEvent(window, new Event("resize"));
      await waitFor(() => expect(view.container.querySelector('[data-layout="horizontal"]')).not.toBeNull());
      expect(calls).toEqual(["vertical", "horizontal"]);
    } finally {
      HTMLElement.prototype.getBoundingClientRect = original;
    }
    view.unmount();
  });
});

describe("VoiceHistoryPanel 窄布局详情", () => {
  it("窄布局选中记录后滚动并聚焦详情，宽布局保持原焦点", async () => {
    voiceApi.listVoiceHistory.mockResolvedValue(historyEntries);
    const user = userEvent.setup();
    const scrollSpy = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => {});
    const original = HTMLElement.prototype.getBoundingClientRect;
    try {
      const narrow = renderHistoryPanel();
      const row = await screen.findByText("第一条内容。");
      await user.click(row);
      const detail = screen.getByRole("region", { name: "听写记录详情" });
      expect(detail).toHaveAttribute("tabindex", "-1");
      await waitFor(() => expect(detail).toHaveFocus());
      expect(scrollSpy).toHaveBeenCalled();
      narrow.unmount();
      cleanup();
      scrollSpy.mockClear();

      HTMLElement.prototype.getBoundingClientRect = function () {
        return {
          width: 1000,
          height: 600,
          top: 0,
          left: 0,
          right: 1000,
          bottom: 600,
          x: 0,
          y: 0,
          toJSON() {},
        } as DOMRect;
      };
      renderHistoryPanel();
      await waitFor(() => expect(document.querySelector('[data-layout="horizontal"]')).not.toBeNull());
      HTMLElement.prototype.getBoundingClientRect = original;
      await user.click(await screen.findByText("第一条内容。"));
      expect(await screen.findByLabelText("最终文本")).toBeVisible();
      expect(screen.getByRole("region", { name: "听写记录详情" })).not.toHaveFocus();
      expect(scrollSpy).not.toHaveBeenCalled();
    } finally {
      HTMLElement.prototype.getBoundingClientRect = original;
      scrollSpy.mockRestore();
    }
  });
});

describe("QueryErrorState 重试文案扩展", () => {
  it("默认重试文案不变，可覆盖为重新读取", () => {
    const onRetry = vi.fn();
    const view = render(<QueryErrorState title="读取失败" error={new Error("无法读取")} onRetry={onRetry} />);
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(onRetry).toHaveBeenCalledOnce();
    view.rerender(
      <QueryErrorState title="读取失败" error={new Error("无法读取")} onRetry={onRetry} retryLabel="重新读取" />,
    );
    expect(screen.getByRole("button", { name: "重新读取" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "重试" })).not.toBeInTheDocument();
  });
});
