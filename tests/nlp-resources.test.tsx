import { formControl } from "./helpers/form-control";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { StrictMode } from "react";
import { NlpResourceSharePanel } from "@/components/nlp/NlpResourceSharePanel";
import { TextTransfer } from "@/components/nlp/TextTransfer";
import {
  captureNlpSelection,
  clearNlpSelection,
  getNlpResourceSnapshot,
  NlpResourceScope,
  useNlpResource,
} from "@/lib/nlp-resources";

beforeEach(() => {
  window.location.hash = "";
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
});

it("rebinds a persistent producer when its route scope changes", () => {
  const view = render(
    <NlpResourceScope path="/nlp">
      <TextTransfer source="当前输入" text="first" />
    </NlpResourceScope>,
  );
  expect(getNlpResourceSnapshot().resources[0].getText()).toBe("first");
  view.rerender(
    <NlpResourceScope path="/nlp/unicode">
      <TextTransfer source="当前输入" text="second" />
    </NlpResourceScope>,
  );
  expect(getNlpResourceSnapshot().resources).toHaveLength(1);
  expect(getNlpResourceSnapshot().resources[0].ownerPath).toBe("/nlp/unicode");
  expect(getNlpResourceSnapshot().resources[0].getText()).toBe("second");
});
afterEach(() => {
  cleanup();
  clearNlpSelection();
  window.getSelection()?.removeAllRanges();
  vi.restoreAllMocks();
});

it("registers getter references lazily, reflects current output, and releases them on unmount", () => {
  const getText = vi.fn(() => "analysis output");
  function Output() {
    useNlpResource({ source: "报告", getText, kind: "json" });
    return null;
  }
  const view = render(
    <NlpResourceScope path="/nlp/diff">
      <Output />
    </NlpResourceScope>,
  );
  expect(view.container.textContent).toBe("");
  expect(getText).not.toHaveBeenCalled();
  const resource = getNlpResourceSnapshot().resources[0];
  expect(resource).toMatchObject({ source: "报告", kind: "json", ownerPath: "/nlp/diff" });
  expect(resource.getText()).toBe("analysis output");
  getText.mockReturnValue("new output");
  expect(resource.getText()).toBe("new output");
  view.unmount();
  expect(getNlpResourceSnapshot().resources).toEqual([]);
});

it("excludes an exiting page's resources while it remains mounted for animation", () => {
  const previous = render(
    <NlpResourceScope path="/nlp/unicode">
      <TextTransfer source="旧页面" text="old" />
    </NlpResourceScope>,
  );
  render(
    <NlpResourceScope path="/nlp/diff">
      <TextTransfer source="当前页" text="new" />
    </NlpResourceScope>,
  );
  expect(getNlpResourceSnapshot().resources.map((item) => item.source)).toEqual(["当前页"]);
  previous.unmount();
  expect(getNlpResourceSnapshot().ownerPath).toBe("/nlp/diff");
  expect(getNlpResourceSnapshot().resources[0].getText()).toBe("new");
});

it("isolates a new visit to the same path from the previous visit's exit animation", () => {
  const oldVisit = render(
    <NlpResourceScope path="/nlp/diff">
      <TextTransfer source="旧的同名页面" text="old" />
    </NlpResourceScope>,
  );
  render(
    <NlpResourceScope path="/nlp/diff">
      <TextTransfer source="新的同名页面" text="new" />
    </NlpResourceScope>,
  );
  expect(getNlpResourceSnapshot().resources.map((item) => item.source)).toEqual(["新的同名页面"]);
  oldVisit.unmount();
  expect(getNlpResourceSnapshot().resources[0].getText()).toBe("new");
});

it("captures only selected input text, survives StrictMode mounting and clears on panel close", async () => {
  render(
    <NlpResourceScope path="/nlp/unicode">
      <textarea aria-label="源文本" defaultValue="before 中文👋 after" />
    </NlpResourceScope>,
  );
  const input = formControl(screen.getByLabelText("源文本")) as HTMLTextAreaElement;
  input.focus();
  input.setSelectionRange(7, 11);
  act(captureNlpSelection);
  input.blur();
  expect(getNlpResourceSnapshot().selection?.getText()).toBe("中文👋");
  const panel = render(
    <StrictMode>
      <NlpResourceSharePanel />
    </StrictMode>,
  );
  await act(async () => {});
  expect(formControl(screen.getByLabelText("资源预览"))).toHaveValue("中文👋");
  await act(async () => panel.unmount());
  expect(getNlpResourceSnapshot().selection).toBeNull();
});

it("rejects password and hidden input selections", () => {
  render(
    <NlpResourceScope path="/nlp/unicode">
      <input aria-label="密码" type="password" defaultValue="secret" />
      <textarea aria-label="隐藏输入" hidden defaultValue="hidden" />
    </NlpResourceScope>,
  );
  const password = formControl(screen.getByLabelText("密码")) as HTMLInputElement;
  password.focus();
  password.setSelectionRange(0, 6);
  act(captureNlpSelection);
  expect(getNlpResourceSnapshot().selection).toBeNull();
  const hidden = formControl(screen.getByLabelText("隐藏输入")) as HTMLTextAreaElement;
  hidden.focus();
  hidden.setSelectionRange(0, 6);
  act(captureNlpSelection);
  expect(getNlpResourceSnapshot().selection).toBeNull();
});

it("collects selected visible DOM text while excluding hidden and previous-page nodes", () => {
  render(
    <div>
      <NlpResourceScope path="/nlp/unicode">
        <span>old page</span>
      </NlpResourceScope>
      <NlpResourceScope path="/nlp/diff">
        <div data-testid="selection">
          <span>visible</span>
          <span hidden>secret</span>
          <span aria-hidden="true">aria secret</span>
          <span style={{ display: "none" }}>css secret</span>
          <span> text</span>
        </div>
      </NlpResourceScope>
    </div>,
  );
  const range = document.createRange();
  range.selectNodeContents(screen.getByTestId("selection"));
  window.getSelection()?.addRange(range);
  act(captureNlpSelection);
  expect(getNlpResourceSnapshot().selection?.getText()).toBe("visible text");
});

it("reports clipboard failures without claiming success, and retries with the complete current resource", async () => {
  const writeText = vi.fn().mockRejectedValueOnce(new Error("denied")).mockResolvedValueOnce(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  const fullText = "a".repeat(6000);
  render(
    <NlpResourceScope path="/nlp/unicode">
      <TextTransfer source="检查结果" text={fullText} />
    </NlpResourceScope>,
  );
  render(<NlpResourceSharePanel />);
  expect((formControl(screen.getByLabelText("资源预览")) as HTMLTextAreaElement).value).toHaveLength(5000);
  fireEvent.click(screen.getByRole("button", { name: "复制完整资源" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("复制失败");
  expect(screen.queryByRole("button", { name: "已复制完整资源" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "复制完整资源" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "已复制完整资源" })).toBeInTheDocument());
  expect(writeText).toHaveBeenLastCalledWith(fullText);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("does not attach a pending copy's success to a newly selected resource", async () => {
  let complete!: () => void;
  const writeText = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        complete = resolve;
      }),
  );
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  render(
    <NlpResourceScope path="/nlp/unicode">
      <TextTransfer source="第一份" text="one" />
      <TextTransfer source="第二份" text="two" />
    </NlpResourceScope>,
  );
  render(<NlpResourceSharePanel />);
  fireEvent.click(screen.getByRole("button", { name: "复制完整资源" }));
  fireEvent.change(formControl(screen.getByLabelText("当前页面资源")), {
    target: { value: getNlpResourceSnapshot().resources[1].id },
  });
  await act(async () => complete());
  expect(formControl(screen.getByLabelText("资源预览"))).toHaveValue("two");
  expect(screen.queryByRole("button", { name: "已复制完整资源" })).not.toBeInTheDocument();
});
