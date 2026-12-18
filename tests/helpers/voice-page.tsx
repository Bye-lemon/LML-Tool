import type { ComponentProps } from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { expect, vi } from "vitest";
import { ConfirmProvider } from "@/components/layout/ConfirmProvider";
import VoiceInputPage from "@/pages/VoiceInputPage";
import type {
  VoiceDevice,
  VoiceHistoryEntry,
  VoiceReplacement,
  VoiceScene,
  VoiceSettings,
  VoiceStatus,
} from "@/lib/voice-input";

export type User = ReturnType<typeof userEvent.setup>;

export const baseVoiceSettings: VoiceSettings = {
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
};

export function settingsWith(patch: Partial<VoiceSettings>): VoiceSettings {
  return { ...baseVoiceSettings, ...patch };
}

export const baseVoiceStatus: VoiceStatus = {
  phase: "idle",
  text: null,
  raw_text: null,
  error: null,
  scene: "plain",
  executable: "",
  context_available: false,
  recorder_ready: true,
};

export function statusWith(patch: Partial<VoiceStatus>): VoiceStatus {
  return { ...baseVoiceStatus, ...patch };
}

export const sampleDevices: VoiceDevice[] = [
  { id: null, name: "Microphone", device_type: "麦克风", interface_type: "" },
];

export const readyProvider = { ready: true, model: "deepseek-flash", problem: null };

export function makeHistoryEntry(overrides: Partial<VoiceHistoryEntry> = {}): VoiceHistoryEntry {
  return {
    id: "h1",
    created_at: 1766000000000,
    corrected_at: null,
    executable: "Code.exe",
    raw_text: "打开淘里",
    polished_text: "打开淘里。",
    delivered_text: "打开淘里。",
    final_text: "打开淘里。",
    ...overrides,
  };
}

export function makeVocabulary(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `术语${index + 1}`);
}

export function makeReplacements(count: number): VoiceReplacement[] {
  return Array.from({ length: count }, (_, index) => ({
    from: `原词${index + 1}`,
    to: `替换${index + 1}`,
    executable: null,
    word_boundary: false,
  }));
}

const sceneCycle: VoiceScene[] = ["plain", "chat", "document", "code", "terminal"];

export function makeAppRules(count: number): VoiceSettings["app_rules"] {
  return Array.from({ length: count }, (_, index) => ({
    executable: `App${index + 1}.exe`,
    scene: sceneCycle[index % sceneCycle.length],
  }));
}

export function renderVoicePage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/minimax/smart-input"]}>
        <ConfirmProvider>
          <VoiceInputPage />
        </ConfirmProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

export async function openTab(user: User, name: string): Promise<HTMLElement> {
  const tab = await screen.findByRole("tab", { name });
  await user.click(tab);
  await waitFor(() => expect(tab).toHaveAttribute("aria-selected", "true"));
  return tab;
}

export function textOf(element: Element): string {
  return (element.textContent ?? "").replace(/\s+/g, " ").trim();
}

export function bodyText(): string {
  return textOf(document.body);
}

export function cardOf(title: string): HTMLElement {
  const headings = screen.queryAllByRole("heading", { name: title });
  const anchor = headings[0] ?? screen.queryAllByText(title)[0];
  if (!anchor) throw new Error(`找不到卡片标题：${title}`);
  const card = anchor.closest("section, article, .fluent-card");
  if (!card) throw new Error(`找不到卡片容器：${title}`);
  return card as HTMLElement;
}

function inputHint(element: HTMLElement): string {
  const parts = [
    element.getAttribute("aria-label") ?? "",
    element.getAttribute("placeholder") ?? "",
    element.getAttribute("name") ?? "",
  ];
  const labels = (element as HTMLInputElement).labels;
  if (labels) {
    for (const label of Array.from(labels)) parts.push(label.textContent ?? "");
  }
  const wrapping = element.closest("label");
  if (wrapping) parts.push(wrapping.textContent ?? "");
  return parts.join(" ");
}

function allTextInputs(scope: HTMLElement): HTMLElement[] {
  return [
    ...(within(scope).queryAllByRole("textbox") as HTMLElement[]),
    ...(within(scope).queryAllByRole("searchbox") as HTMLElement[]),
  ];
}

export function filterInput(card: HTMLElement): HTMLElement {
  const match = allTextInputs(card).find((element) => /筛选|搜索/.test(inputHint(element)));
  if (!match) throw new Error(`找不到筛选框：${textOf(card).slice(0, 80)}`);
  return match;
}

export function inputsFor(card: HTMLElement, pattern: RegExp): HTMLElement[] {
  return allTextInputs(card).filter((element) => {
    const hint = inputHint(element);
    return pattern.test(hint) && !/筛选|搜索/.test(hint);
  });
}

export function inputFor(card: HTMLElement, pattern: RegExp): HTMLElement {
  const match = inputsFor(card, pattern)[0];
  if (!match) throw new Error(`找不到输入框 ${pattern}：${textOf(card).slice(0, 120)}`);
  return match;
}

export function ruleContainerOf(input: HTMLElement, card: HTMLElement): HTMLElement {
  let current: HTMLElement | null = input.parentElement;
  while (current && current !== card) {
    const buttons = Array.from(current.querySelectorAll("button"));
    if (
      buttons.some((button) =>
        /删除|移除/.test(`${button.getAttribute("aria-label") ?? ""}${button.textContent ?? ""}`),
      )
    ) {
      return current;
    }
    current = current.parentElement;
  }
  return card;
}

export function installClipboard() {
  const writeText = vi.fn(async (_text: string) => undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  return writeText;
}

export function savedSettings(mock: { mock: { calls: unknown[][] } }): VoiceSettings {
  const call = mock.mock.calls.at(-1);
  if (!call) throw new Error("saveVoiceSettings 未被调用");
  return call[0] as VoiceSettings;
}

export function feedbackShown(
  notifications: {
    success: { mock: { calls: unknown[][] } };
    error: { mock: { calls: unknown[][] } };
  },
  kind: "success" | "error",
  pattern: RegExp,
): boolean {
  const calls = notifications[kind].mock.calls;
  return calls.some((call) => pattern.test(call.map((arg) => String(arg ?? "")).join(" ")));
}

export type ScrollAreaProps = ComponentProps<typeof import("@/components/ui/scroll-area").ScrollArea>;
