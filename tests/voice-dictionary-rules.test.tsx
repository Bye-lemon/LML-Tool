import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  baseVoiceSettings,
  baseVoiceStatus,
  cardOf,
  filterInput,
  inputFor,
  inputsFor,
  makeAppRules,
  makeReplacements,
  makeVocabulary,
  openTab,
  readyProvider,
  renderVoicePage,
  ruleContainerOf,
  sampleDevices,
  savedSettings,
  settingsWith,
  textOf,
} from "./helpers/voice-page";

const api = vi.hoisted(() => ({
  loadVoiceSettings: vi.fn(),
  saveVoiceSettings: vi.fn(),
  getVoiceStatus: vi.fn(),
  getVoiceDevices: vi.fn(),
  cancelVoiceInput: vi.fn(),
  getVoiceProviderStatus: vi.fn(),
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
const scrollProbe = vi.hoisted(() => ({ mounts: 0 }));
vi.mock("@/lib/voice-input", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/voice-input")>();
  return { ...actual, ...api };
});
vi.mock("@/lib/toast", () => ({ toast: notifications }));
vi.mock("@/components/ui/scroll-area", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/ui/scroll-area")>();
  const React = await import("react");
  return {
    ...actual,
    ScrollArea: function ProbedScrollArea(props: Record<string, unknown>) {
      scrollProbe.mounts += 1;
      return React.createElement(
        "div",
        { "data-test-scroll-area": "true" },
        React.createElement(actual.ScrollArea, props as never),
      );
    },
  };
});

beforeEach(() => {
  vi.resetAllMocks();
  api.loadVoiceSettings.mockResolvedValue({ ...baseVoiceSettings });
  api.getVoiceDevices.mockResolvedValue(sampleDevices);
  api.getVoiceStatus.mockResolvedValue({ ...baseVoiceStatus });
  api.getVoiceProviderStatus.mockResolvedValue({ ...readyProvider });
  api.saveVoiceSettings.mockResolvedValue(undefined);
  api.cancelVoiceInput.mockResolvedValue(undefined);
  api.listVoiceHistory.mockResolvedValue([]);
  api.deleteVoiceHistory.mockResolvedValue(undefined);
  api.clearVoiceHistory.mockResolvedValue(undefined);
  api.getVoiceCorrectionSuggestions.mockResolvedValue([]);
});

afterEach(cleanup);

function hasBoundedScroll(card: HTMLElement): boolean {
  return Boolean(card.querySelector("[data-test-scroll-area]")) || within(card).queryAllByRole("region").length > 0;
}

async function openDictionary(user: ReturnType<typeof userEvent.setup>) {
  await openTab(user, "词典与规则");
}

async function expandOverrides(user: ReturnType<typeof userEvent.setup>, card: HTMLElement) {
  const button = within(card)
    .getAllByRole("button")
    .find((item) => /覆盖|展开/.test(`${item.getAttribute("aria-label") ?? ""}${item.textContent ?? ""}`));
  if (button) {
    await user.click(button);
    return;
  }
  const summary = card.querySelector("summary");
  if (!summary) throw new Error("找不到覆盖项展开控件");
  await user.click(summary as HTMLElement);
}

describe("个人词典（AC-8 / AC-20）", () => {
  it("AC-8 个人词典新增、trim、1–80 字、大小写不敏感去重、删除、计数与无引文空态", async () => {
    const user = userEvent.setup();
    renderVoicePage();
    await openDictionary(user);
    const card = cardOf("个人词典");
    expect(within(card).getByText("用于纠正确定的同音词；需启用智能整理。")).toBeVisible();
    expect(textOf(card)).toMatch(/0\s*\/\s*256/);
    expect(card.querySelector("blockquote")).toBeNull();
    expect(textOf(card)).toMatch(/空|还没有|暂无/);
    expect(within(card).getByRole("button", { name: /个人词典|词典/ })).toBeTruthy();
    const term = inputFor(card, /术语/);
    const addButton = within(card).getByRole("button", { name: "添加术语" });
    await user.click(addButton);
    expect(await within(card).findByRole("alert")).toHaveTextContent(/1–80|术语/);
    await user.type(term, "  Tauri  ");
    await user.click(addButton);
    expect(textOf(card)).toMatch(/1\s*\/\s*256/);
    expect(within(card).getByText("Tauri")).toBeVisible();
    await user.clear(term);
    await user.type(term, "tauri");
    await user.click(addButton);
    expect(await within(card).findByRole("alert")).toHaveTextContent(/已在词典|重复|已存在/);
    fireEvent.change(term, { target: { value: "长".repeat(81) } });
    await user.click(addButton);
    expect(await within(card).findByRole("alert")).toHaveTextContent(/1–80|80/);
    fireEvent.change(term, { target: { value: "Word" } });
    await user.click(addButton);
    expect(textOf(card)).toMatch(/2\s*\/\s*256/);
    await user.click(within(card).getAllByRole("button", { name: /删除|移除/ })[0]);
    expect(textOf(card)).toMatch(/1\s*\/\s*256/);
    expect(within(card).queryByText("Tauri")).not.toBeInTheDocument();
    expect(within(card).getByText("Word")).toBeVisible();
  });

  it("AC-8 按术语筛选（不区分大小写）、无结果清除筛选，计数不受筛选影响", async () => {
    api.loadVoiceSettings.mockResolvedValue(settingsWith({ vocabulary: ["Tauri", "Word"] }));
    const user = userEvent.setup();
    renderVoicePage();
    await openDictionary(user);
    const card = cardOf("个人词典");
    const filter = filterInput(card);
    await user.type(filter, "tAuRi");
    expect(within(card).getByText("Tauri")).toBeVisible();
    expect(within(card).queryByText("Word")).not.toBeInTheDocument();
    expect(textOf(card)).toMatch(/2\s*\/\s*256/);
    await user.clear(filter);
    await user.type(filter, "zzz");
    expect(within(card).getByRole("button", { name: "清除筛选" })).toBeVisible();
    expect(card.querySelector("blockquote")).toBeNull();
    await user.click(within(card).getByRole("button", { name: "清除筛选" }));
    expect(within(card).getByText("Tauri")).toBeVisible();
    expect(within(card).getByText("Word")).toBeVisible();
    expect(filter).toHaveValue("");
  });

  it("AC-8 增删条目后保留当前筛选", async () => {
    api.loadVoiceSettings.mockResolvedValue(settingsWith({ vocabulary: ["Tauri"] }));
    const user = userEvent.setup();
    renderVoicePage();
    await openDictionary(user);
    const card = cardOf("个人词典");
    const filter = filterInput(card);
    await user.type(filter, "tauri");
    const term = inputFor(card, /术语/);
    await user.type(term, "Other");
    await user.click(within(card).getByRole("button", { name: "添加术语" }));
    expect(filter).toHaveValue("tauri");
    expect(within(card).queryByText("Other")).not.toBeInTheDocument();
    expect(within(card).queryByText("Tauri")).toBeVisible();
    expect(textOf(card)).toMatch(/2\s*\/\s*256/);
    await user.click(within(card).getAllByRole("button", { name: /删除|移除/ })[0]);
    await user.click(await within(card).findByRole("button", { name: "清除筛选" }));
    expect(within(card).getByText("Other")).toBeVisible();
  });

  it("AC-8 / AC-20 个人词典在 256 条上限时禁用添加并说明，筛选、有界滚动、删除与保存仍可操作", async () => {
    api.loadVoiceSettings.mockResolvedValue(settingsWith({ vocabulary: makeVocabulary(256) }));
    const user = userEvent.setup();
    renderVoicePage();
    await openDictionary(user);
    const card = cardOf("个人词典");
    expect(textOf(card)).toMatch(/256\s*\/\s*256/);
    const addButton = within(card).getByRole("button", { name: "添加术语" });
    expect(addButton).toBeDisabled();
    expect(textOf(card)).toMatch(/上限|已达到/);
    expect(hasBoundedScroll(card)).toBe(true);
    const filter = filterInput(card);
    await user.type(filter, "术语256");
    expect(within(card).getByText("术语256")).toBeVisible();
    expect(within(card).queryByText("术语1")).not.toBeInTheDocument();
    await user.clear(filter);
    await user.click(within(card).getAllByRole("button", { name: /删除|移除/ })[0]);
    expect(textOf(card)).toMatch(/255\s*\/\s*256/);
    expect(addButton).toBeEnabled();
    await user.type(inputFor(card, /术语/), "新增术语");
    await user.click(addButton);
    expect(textOf(card)).toMatch(/256\s*\/\s*256/);
    expect(addButton).toBeDisabled();
    await user.click(await screen.findByRole("button", { name: "保存设置" }));
    await waitFor(() => expect(api.saveVoiceSettings).toHaveBeenCalled());
    expect(savedSettings(api.saveVoiceSettings).vocabulary).toHaveLength(256);
  });
});

describe("词语替换（AC-9 / AC-20）", () => {
  it("AC-9 词语替换说明、帮助、校验、新规则默认值、删除与保存", async () => {
    const user = userEvent.setup();
    renderVoicePage();
    await openDictionary(user);
    const card = cardOf("词语替换");
    expect(textOf(card)).toMatch(/关闭智能整理时仍生效/);
    expect(textOf(card)).toMatch(/长词优先/);
    expect(textOf(card)).toMatch(/结果不再二次匹配/);
    const help = within(card)
      .getAllByRole("button")
      .find((button) => /边界|完整词/.test(button.getAttribute("aria-label") ?? ""));
    expect(help).toBeTruthy();
    await user.hover(help!);
    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip).toHaveTextContent(/按字母、数字和下划线判断边界/);
    expect(tooltip).toHaveTextContent(/不会对连续汉字分词/);
    expect(tooltip).toHaveTextContent(/英文忽略大小写/);
    const addButton = within(card).getByRole("button", { name: "添加替换" });
    await user.click(addButton);
    expect(await within(card).findByRole("alert")).toHaveTextContent(/1–80|原词/);
    const from = () => inputFor(card, /原词/);
    const to = () => inputFor(card, /替换词|目标/);
    await user.type(from(), "涛里");
    await user.type(to(), "Tauri");
    await user.click(addButton);
    const scopeInput = within(card).getByPlaceholderText("全部应用；填进程文件名可限定范围");
    expect(scopeInput).toHaveValue("");
    const boundary = within(card).getByRole("switch", { name: /完整词匹配/ });
    expect(boundary).toHaveAttribute("aria-checked", "false");
    await user.clear(from());
    await user.type(from(), "涛里");
    await user.clear(to());
    await user.type(to(), "Other");
    await user.click(addButton);
    expect(await within(card).findByRole("alert")).toHaveTextContent(/已存在|重复|去重/);
    fireEvent.change(from(), { target: { value: "a\u0001b" } });
    fireEvent.change(to(), { target: { value: "替换" } });
    await user.click(addButton);
    expect(await within(card).findByRole("alert")).toHaveTextContent(/控制字符/);
    fireEvent.change(from(), { target: { value: "长".repeat(81) } });
    await user.click(addButton);
    expect(await within(card).findByRole("alert")).toHaveTextContent(/1–80|80/);
    fireEvent.change(from(), { target: { value: "foo" } });
    fireEvent.change(to(), { target: { value: "bar" } });
    await user.click(addButton);
    const scopeInputs = within(card).getAllByPlaceholderText("全部应用；填进程文件名可限定范围");
    expect(scopeInputs).toHaveLength(2);
    await user.type(scopeInputs[0], "Code.exe");
    const switches = within(card).getAllByRole("switch", { name: /完整词匹配/ });
    await user.click(switches[0]);
    expect(switches[0]).toHaveAttribute("aria-checked", "true");
    await user.click(within(card).getAllByRole("button", { name: /删除|移除/ })[1]);
    expect(textOf(card)).not.toMatch(/foo\s*→\s*bar/);
    await user.click(await screen.findByRole("button", { name: "保存设置" }));
    await waitFor(() => expect(api.saveVoiceSettings).toHaveBeenCalled());
    expect(savedSettings(api.saveVoiceSettings)).toEqual(
      expect.objectContaining({
        polish: false,
        replacements: [{ from: "涛里", to: "Tauri", executable: "Code.exe", word_boundary: true }],
      }),
    );
  });

  it("AC-9 已有同原词但限定应用范围的规则时仍可添加全部应用规则，大小写不敏感去重仅作用于全部应用规则", async () => {
    api.loadVoiceSettings.mockResolvedValue(
      settingsWith({
        replacements: [{ from: "Tauri", to: "旧值", executable: "Code.exe", word_boundary: false }],
      }),
    );
    const user = userEvent.setup();
    renderVoicePage();
    await openDictionary(user);
    const card = cardOf("词语替换");
    await user.type(inputFor(card, /原词/), "tauri");
    await user.type(inputFor(card, /替换词|目标/), "Tauri");
    await user.click(within(card).getByRole("button", { name: "添加替换" }));
    expect(within(card).queryByRole("alert")).not.toBeInTheDocument();
    expect(textOf(card)).toMatch(/2\s*\/\s*256/);
    expect(textOf(card)).toMatch(/tauri\s*→\s*Tauri/);
    expect(textOf(card)).toMatch(/Tauri\s*→\s*旧值/);

    // 已存在全部应用规则后，大小写不敏感的同原词再次添加被阻止
    await user.type(inputFor(card, /原词/), "TAURI");
    await user.type(inputFor(card, /替换词|目标/), "另一个");
    await user.click(within(card).getByRole("button", { name: "添加替换" }));
    expect(await within(card).findByRole("alert")).toHaveTextContent(/已存在|重复/);
    expect(textOf(card)).toMatch(/2\s*\/\s*256/);

    await user.click(await screen.findByRole("button", { name: "保存设置" }));
    await waitFor(() => expect(api.saveVoiceSettings).toHaveBeenCalled());
    expect(savedSettings(api.saveVoiceSettings).replacements).toEqual([
      { from: "Tauri", to: "旧值", executable: "Code.exe", word_boundary: false },
      { from: "tauri", to: "Tauri", executable: null, word_boundary: false },
    ]);
  });

  it("AC-9 词语替换按原词或替换词筛选（忽略大小写），无结果可清除筛选", async () => {
    api.loadVoiceSettings.mockResolvedValue(
      settingsWith({
        replacements: [
          { from: "涛里", to: "Tauri", executable: null, word_boundary: false },
          { from: "foo", to: "bar", executable: null, word_boundary: false },
        ],
      }),
    );
    const user = userEvent.setup();
    renderVoicePage();
    await openDictionary(user);
    const card = cardOf("词语替换");
    const filter = filterInput(card);
    await user.type(filter, "TAURI");
    expect(textOf(card)).toMatch(/涛里\s*→\s*Tauri/);
    expect(textOf(card)).not.toMatch(/foo\s*→\s*bar/);
    await user.clear(filter);
    await user.type(filter, "FOO");
    expect(textOf(card)).toMatch(/foo\s*→\s*bar/);
    expect(textOf(card)).not.toMatch(/涛里\s*→\s*Tauri/);
    await user.clear(filter);
    await user.type(filter, "zzz");
    expect(within(card).getByRole("button", { name: "清除筛选" })).toBeVisible();
    expect(card.querySelector("blockquote")).toBeNull();
    await user.click(within(card).getByRole("button", { name: "清除筛选" }));
    expect(textOf(card)).toMatch(/涛里\s*→\s*Tauri/);
    expect(textOf(card)).toMatch(/foo\s*→\s*bar/);
    expect(filter).toHaveValue("");
  });

  it("AC-9 / AC-20 词语替换 256 条上限禁用添加、有界滚动、筛选、删除、新增与保存", async () => {
    api.loadVoiceSettings.mockResolvedValue(settingsWith({ replacements: makeReplacements(256) }));
    const user = userEvent.setup();
    renderVoicePage();
    await openDictionary(user);
    const card = cardOf("词语替换");
    expect(textOf(card)).toMatch(/上限|已达到/);
    const addButton = within(card).getByRole("button", { name: "添加替换" });
    expect(addButton).toBeDisabled();
    expect(hasBoundedScroll(card)).toBe(true);
    const filter = filterInput(card);
    await user.type(filter, "原词256");
    expect(textOf(card)).toMatch(/原词256\s*→\s*替换256/);
    expect(textOf(card)).not.toMatch(/原词1\s*→\s*替换1/);
    await user.clear(filter);
    await user.click(within(card).getAllByRole("button", { name: /删除|移除/ })[0]);
    expect(addButton).toBeEnabled();
    await user.type(inputFor(card, /原词/), "新增原词");
    await user.type(inputFor(card, /替换词|目标/), "新增替换");
    await user.click(addButton);
    expect(addButton).toBeDisabled();
    await user.click(await screen.findByRole("button", { name: "保存设置" }));
    await waitFor(() => expect(api.saveVoiceSettings).toHaveBeenCalled());
    const saved = savedSettings(api.saveVoiceSettings);
    expect(saved.replacements).toHaveLength(256);
    expect(saved.replacements?.at(-1)).toEqual(expect.objectContaining({ from: "新增原词", to: "新增替换" }));
  });
});

describe("应用规则（AC-10 / AC-20）", () => {
  it("AC-10 应用规则空态无引文可添加，共享 Select 选场景，覆盖项默认收起且可展开与保存", async () => {
    const user = userEvent.setup();
    renderVoicePage();
    await openDictionary(user);
    const card = cardOf("应用规则");
    expect(textOf(card)).toMatch(/按进程文件名覆盖输入场景/);
    expect(textOf(card)).toMatch(/未匹配的应用按普通文本处理/);
    expect(card.querySelector("blockquote")).toBeNull();
    expect(card.querySelector("select")).toBeNull();
    expect(textOf(card)).toMatch(/0\s*\/\s*128/);
    const addButtons = within(card).getAllByRole("button", { name: "添加规则" });
    expect(addButtons.length).toBeGreaterThan(0);
    await user.click(addButtons[0]);
    expect(textOf(card)).toMatch(/1\s*\/\s*128/);
    const processInput = inputFor(card, /进程|应用/);
    await user.type(processInput, "Code.exe");
    const scene = within(card).getByRole("combobox", { name: /场景/ });
    await user.click(scene);
    await user.click(await screen.findByRole("option", { name: "代码" }));
    expect(scene).toHaveTextContent("代码");
    expect(within(card).queryByRole("combobox", { name: /写入方式/ })).not.toBeInTheDocument();
    expect(textOf(card)).toMatch(/跟随全局设置/);
    await expandOverrides(user, card);
    const delivery = await within(card).findByRole("combobox", { name: /写入方式/ });
    await user.click(delivery);
    await user.click(await screen.findByRole("option", { name: "Ctrl+Shift+V 粘贴" }));
    const rule = ruleContainerOf(processInput, card);
    await waitFor(() => expect(rule.textContent).toMatch(/剪贴板/));
    expect(rule.textContent).toMatch(/覆盖|保留/);
    await user.click(within(card).getByRole("combobox", { name: /局部上下文/ }));
    await user.click(await screen.findByRole("option", { name: "禁用" }));
    await user.click(within(card).getByRole("combobox", { name: /智能整理/ }));
    await user.click(await screen.findByRole("option", { name: "启用" }));
    await user.click(await screen.findByRole("button", { name: "保存设置" }));
    await waitFor(() => expect(api.saveVoiceSettings).toHaveBeenCalled());
    expect(savedSettings(api.saveVoiceSettings)).toEqual(
      expect.objectContaining({
        app_rules: [
          expect.objectContaining({
            executable: "Code.exe",
            scene: "code",
            delivery: "ctrl_shift_v",
            read_context: false,
            polish: true,
          }),
        ],
      }),
    );
  });

  it("AC-10 覆盖项默认收起，折叠摘要显示当前覆盖或跟随全局设置", async () => {
    api.loadVoiceSettings.mockResolvedValue(
      settingsWith({
        app_rules: [
          { executable: "Code.exe", scene: "code", delivery: "ctrl_shift_v", read_context: false, polish: true },
          { executable: "Note.exe", scene: "plain" },
        ],
      }),
    );
    const user = userEvent.setup();
    renderVoicePage();
    await openDictionary(user);
    const card = cardOf("应用规则");
    expect(within(card).queryByRole("combobox", { name: /写入方式/ })).not.toBeInTheDocument();
    expect(textOf(card)).toMatch(/Ctrl\+Shift\+V/);
    expect(textOf(card)).toMatch(/跟随全局设置/);
    expect(textOf(card)).toMatch(/禁用/);
    expect(textOf(card)).toMatch(/启用/);
  });

  it("AC-10 剪贴板覆盖后果只出现在非 unicode 写入方式的规则下，不在卡片底部重复", async () => {
    const clipboardNote = /此规则会覆盖系统剪贴板并保留结果/;
    api.loadVoiceSettings.mockResolvedValue(
      settingsWith({
        app_rules: [
          { executable: "Code.exe", scene: "code", delivery: "unicode" },
          { executable: "Note.exe", scene: "plain" },
        ],
      }),
    );
    const user = userEvent.setup();
    const first = renderVoicePage();
    await openDictionary(user);
    const unicodeCard = cardOf("应用规则");
    const expandAll = async (card: HTMLElement) => {
      for (const toggle of within(card)
        .getAllByRole("button")
        .filter((button) => button.getAttribute("aria-expanded") === "false")) {
        await user.click(toggle);
      }
    };
    await expandAll(unicodeCard);
    expect(textOf(unicodeCard)).not.toMatch(clipboardNote);
    expect(textOf(unicodeCard)).not.toMatch(/剪贴板/);
    first.unmount();
    cleanup();

    api.loadVoiceSettings.mockResolvedValue(
      settingsWith({
        app_rules: [
          { executable: "Code.exe", scene: "code", delivery: "unicode" },
          { executable: "Note.exe", scene: "plain", delivery: "ctrl_shift_v" },
        ],
      }),
    );
    renderVoicePage();
    await openDictionary(user);
    const card = cardOf("应用规则");
    await expandAll(card);
    const [unicodeInput, pasteInput] = inputsFor(card, /进程/);
    const unicodeRule = ruleContainerOf(unicodeInput, card);
    const pasteRule = ruleContainerOf(pasteInput, card);
    expect(unicodeRule.textContent).not.toMatch(clipboardNote);
    expect(unicodeRule.textContent).not.toMatch(/剪贴板/);
    expect(pasteRule.textContent).toMatch(clipboardNote);
    const occurrences = textOf(card).match(/此规则会覆盖系统剪贴板并保留结果/g) ?? [];
    expect(occurrences).toHaveLength(1);
  });

  it("AC-10 应用规则校验就地显示并阻止保存", async () => {
    const user = userEvent.setup();
    renderVoicePage();
    await openDictionary(user);
    const card = cardOf("应用规则");
    await user.click(within(card).getAllByRole("button", { name: "添加规则" })[0]);
    expect(await screen.findByText("有未保存的更改")).toBeVisible();
    const alert = () => within(card).queryByRole("alert");
    await waitFor(() => expect(alert()).toHaveTextContent(/进程文件名|不能为空|路径|空格/));
    expect(screen.getByRole("button", { name: "保存设置" })).toBeDisabled();
    const input = inputFor(card, /进程/);
    fireEvent.change(input, { target: { value: " Code.exe" } });
    await waitFor(() => expect(alert()).toHaveTextContent(/首尾空格|空格/));
    expect(screen.getByRole("button", { name: "保存设置" })).toBeDisabled();
    fireEvent.change(input, { target: { value: "a/b.exe" } });
    await waitFor(() => expect(alert()).toHaveTextContent(/路径|分隔符/));
    expect(screen.getByRole("button", { name: "保存设置" })).toBeDisabled();
    fireEvent.change(input, { target: { value: "Code.exe" } });
    await waitFor(() => expect(alert()).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "保存设置" })).toBeEnabled();
    await user.click(within(card).getAllByRole("button", { name: "添加规则" })[0]);
    const inputs = inputsFor(card, /进程/);
    expect(inputs).toHaveLength(2);
    fireEvent.change(inputs[1], { target: { value: "code.EXE" } });
    await waitFor(() => expect(alert()).toHaveTextContent(/同一个应用只能有一条规则|重复/));
    expect(screen.getByRole("button", { name: "保存设置" })).toBeDisabled();
    await user.click(within(card).getAllByRole("button", { name: /删除|移除/ })[1]);
    await waitFor(() => expect(alert()).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "保存设置" })).toBeEnabled();
  });

  it("AC-10 应用规则按进程文件名或场景标签筛选（忽略大小写），无结果可清除筛选", async () => {
    api.loadVoiceSettings.mockResolvedValue(
      settingsWith({
        app_rules: [
          { executable: "Code.exe", scene: "code" },
          { executable: "Note.exe", scene: "document" },
        ],
      }),
    );
    const user = userEvent.setup();
    renderVoicePage();
    await openDictionary(user);
    const card = cardOf("应用规则");
    const filter = filterInput(card);
    await user.type(filter, "code");
    expect(within(card).getByDisplayValue("Code.exe")).toBeVisible();
    expect(within(card).queryByDisplayValue("Note.exe")).not.toBeInTheDocument();
    expect(textOf(card)).toMatch(/2\s*\/\s*128/);
    await user.clear(filter);
    await user.type(filter, "文档");
    expect(within(card).getByDisplayValue("Note.exe")).toBeVisible();
    expect(within(card).queryByDisplayValue("Code.exe")).not.toBeInTheDocument();
    await user.clear(filter);
    await user.type(filter, "zzz");
    expect(within(card).getByRole("button", { name: "清除筛选" })).toBeVisible();
    expect(card.querySelector("blockquote")).toBeNull();
    await user.click(within(card).getByRole("button", { name: "清除筛选" }));
    expect(within(card).getByDisplayValue("Code.exe")).toBeVisible();
    expect(within(card).getByDisplayValue("Note.exe")).toBeVisible();
    expect(filter).toHaveValue("");
  });

  it("AC-10 / AC-20 应用规则 128 条上限禁用添加、有界滚动、筛选、删除、新增与保存", async () => {
    api.loadVoiceSettings.mockResolvedValue(settingsWith({ app_rules: makeAppRules(128) }));
    const user = userEvent.setup();
    renderVoicePage();
    await openDictionary(user);
    const card = cardOf("应用规则");
    expect(textOf(card)).toMatch(/128\s*\/\s*128/);
    const addButton = () => within(card).getAllByRole("button", { name: "添加规则" })[0];
    expect(addButton()).toBeDisabled();
    expect(textOf(card)).toMatch(/上限|已达到/);
    expect(hasBoundedScroll(card)).toBe(true);
    const filter = filterInput(card);
    await user.type(filter, "App120.exe");
    const filteredProcess = inputsFor(card, /进程/).map((element) => (element as HTMLInputElement).value);
    expect(filteredProcess).toContain("App120.exe");
    expect(filteredProcess).not.toContain("App1.exe");
    await user.clear(filter);
    await user.click(within(card).getAllByRole("button", { name: /删除|移除/ })[0]);
    expect(textOf(card)).toMatch(/127\s*\/\s*128/);
    expect(addButton()).toBeEnabled();
    await user.click(addButton());
    expect(textOf(card)).toMatch(/128\s*\/\s*128/);
    expect(addButton()).toBeDisabled();
    const processInputs = inputsFor(card, /进程/);
    expect(processInputs).toHaveLength(128);
    fireEvent.change(processInputs[127], { target: { value: "New.exe" } });
    await user.click(await screen.findByRole("button", { name: "保存设置" }));
    await waitFor(() => expect(api.saveVoiceSettings).toHaveBeenCalled());
    const saved = savedSettings(api.saveVoiceSettings);
    expect(saved.app_rules).toHaveLength(128);
    expect(saved.app_rules.at(-1)).toEqual(expect.objectContaining({ executable: "New.exe" }));
  });
});

describe("词典与规则滚动区、布局与大量条目（AC-8 / AC-9 / AC-10 / AC-14 / AC-15 / AC-20）", () => {
  it("AC-8 / AC-9 / AC-10 / AC-15 三个列表的具名滚动区把 tabIndex 与焦点样式放在 scroll-area-viewport", async () => {
    api.loadVoiceSettings.mockResolvedValue(
      settingsWith({
        vocabulary: ["Tauri", "Word"],
        replacements: [{ from: "涛里", to: "Tauri", executable: null, word_boundary: false }],
        app_rules: [{ executable: "Code.exe", scene: "code" }],
      }),
    );
    const user = userEvent.setup();
    renderVoicePage();
    await openDictionary(user);
    const cases: Array<[string, string, string]> = [
      ["个人词典", "个人词典条目", "h-72"],
      ["词语替换", "词语替换条目", "h-72"],
      ["应用规则", "应用规则条目", "h-80"],
    ];
    for (const [cardTitle, regionName, heightClass] of cases) {
      const card = cardOf(cardTitle);
      const region = within(card).getByRole("region", { name: regionName });
      expect(region).toHaveAttribute("data-slot", "scroll-area-viewport");
      expect(region).toHaveAttribute("tabindex", "0");
      expect(region.className).toContain("focus-windows");
      expect(region.className).toContain("focus-visible:outline-2");
      region.focus();
      expect(region).toHaveFocus();
      const root = region.closest('[data-slot="scroll-area"]') as HTMLElement;
      expect(root, `${cardTitle} 未找到 ScrollArea 根节点`).not.toBeNull();
      expect(root).not.toHaveAttribute("role");
      expect(root).not.toHaveAttribute("tabindex");
      expect(root.className).toContain("overflow-hidden");
      expect(root.className).not.toContain("focus-windows");
      expect(root.className).not.toContain("focus-visible:outline-2");
      expect(root.className.split(/\s+/)).toContain(heightClass);
      expect(root.className).not.toMatch(/\d+vh\b/);
      // 筛选框与添加表单留在滚动区之外，始终可操作
      expect(root.contains(filterInput(card))).toBe(false);
    }
  });

  it("AC-20 接近上限时全部条目位于各自有界滚动区内，页面高度不随条目数增长", async () => {
    api.loadVoiceSettings.mockResolvedValue(
      settingsWith({
        vocabulary: makeVocabulary(256),
        replacements: makeReplacements(256),
        app_rules: makeAppRules(128),
      }),
    );
    const user = userEvent.setup();
    renderVoicePage();
    await openDictionary(user);
    const cases: Array<[string, string, number]> = [
      ["个人词典", "个人词典条目", 256],
      ["词语替换", "词语替换条目", 256],
      ["应用规则", "应用规则条目", 128],
    ];
    for (const [cardTitle, regionName, count] of cases) {
      const card = cardOf(cardTitle);
      const region = within(card).getByRole("region", { name: regionName });
      const root = region.closest('[data-slot="scroll-area"]') as HTMLElement;
      const rootClasses = root.className.split(/\s+/);
      expect(rootClasses).toContain("overflow-hidden");
      expect(rootClasses.some((name) => name === "h-72" || name === "h-80")).toBe(true);
      expect(root.className).not.toMatch(/\d+vh\b/);
      expect(card.contains(root)).toBe(true);
      expect(card.querySelectorAll('[data-slot="scroll-area"]').length).toBe(1);
      expect(region.querySelectorAll("button").length).toBeGreaterThanOrEqual(count);
    }
  });

  it("AC-14 个人词典与词语替换并排在同一两列容器，应用规则在下方整宽", async () => {
    const user = userEvent.setup();
    renderVoicePage();
    await openDictionary(user);
    const dictionaryCard = cardOf("个人词典");
    const replacementCard = cardOf("词语替换");
    const rulesCard = cardOf("应用规则");
    const columns = dictionaryCard.parentElement as HTMLElement;
    expect(columns).toBe(replacementCard.parentElement);
    expect(columns.className).toContain("responsive-panels");
    expect(columns.className).toContain("items-stretch");
    expect(columns.contains(rulesCard)).toBe(false);
    expect(columns.compareDocumentPosition(rulesCard) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
