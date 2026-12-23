import { useLayoutEffect, useRef, type ReactNode } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CartesianChart } from "@/components/charts/CartesianChart";
import { RULE_BY_ID } from "@/lib/office-lint/engine";
import type { FileFormat, LintIssue, LintReport } from "@/lib/office-lint/types";
import DocLintPage from "@/pages/DocLintPage";

const modals = vi.hoisted(() => ({ confirm: vi.fn() }));
vi.mock("@/components/layout/ConfirmProvider", () => ({ useModals: () => ({ showConfirm: modals.confirm }) }));

const toastMock = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  loading: vi.fn(),
  dismiss: vi.fn(),
}));
vi.mock("@/lib/toast", () => ({ toast: toastMock }));

const downloads = vi.hoisted(() => ({ downloadBytes: vi.fn() }));
vi.mock("@/lib/browser-download", () => ({
  downloadBytes: (...args: unknown[]) => downloads.downloadBytes(...args),
  downloadBlob: vi.fn(),
}));

interface Scene {
  width: number;
  chart: { y: number; height: number };
  scales: { x: { map: (value: unknown) => number } };
}

const harness = vi.hoisted(() => ({
  scene: null as Scene | null,
  layoutCalls: 0,
}));

// Reproduces the real mount order: TanStack Chart calls onRender in its own
// useLayoutEffect, while the tick label host is a later sibling whose ref is
// not attached yet at that moment. The effect runs only on mount, so no later
// re-render can mask the first-commit visibility bug.
vi.mock("@tanstack/charts/react", () => ({
  Chart: (props: { ariaLabel?: string; onRender?: (context: { scene: Scene }) => void }) => {
    useLayoutEffect(() => {
      harness.layoutCalls += 1;
      if (harness.scene) props.onRender?.({ scene: harness.scene });
      // 只在挂载时调用一次：模拟真实首屏时序，避免后续重渲染掩盖缺陷。
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return <div aria-roledescription="chart" aria-label={props.ariaLabel} />;
  },
}));

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

class FakeWorker {
  static instances: FakeWorker[] = [];
  static pending: LintReport[] = [];
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent) => void) | null = null;
  postMessage = vi.fn(() => {
    const report = FakeWorker.pending.shift();
    if (!report) return;
    setTimeout(() => {
      this.onmessage?.({ data: { kind: "result", result: report } } as MessageEvent);
    }, 0);
  });
  terminate = vi.fn();
  constructor() {
    FakeWorker.instances.push(this);
  }
}

function makeReport(issues: LintIssue[], extra: Partial<LintReport> = {}): LintReport {
  const counts = { error: 0, warning: 0, info: 0 };
  for (const issue of issues) counts[issue.severity] += 1;
  const fixableCount = issues.filter((issue) => RULE_BY_ID.get(issue.ruleId)?.fixable).length;
  return {
    format: "xlsx" as FileFormat,
    fileName: "charts.xlsx",
    issues,
    ruleCount: 1,
    fixableCount,
    counts,
    durationMs: 5,
    ...extra,
  };
}

async function loadReport(container: HTMLElement, report: LintReport): Promise<void> {
  FakeWorker.pending.push(report);
  const input = container.querySelector('input[type="file"]');
  if (!input) throw new Error("未找到文件输入控件");
  const file = new File([Uint8Array.from([1, 2, 3, 4])], report.fileName, { type: XLSX_MIME });
  fireEvent.change(input, { target: { files: [file] } });
  await waitFor(() => expect(screen.getByText(/条规则 · 用时/)).toBeInTheDocument(), { timeout: 5000 });
}

function tickLabelHost(container: HTMLElement): HTMLElement {
  const list = container.querySelector('ol[aria-label="分类标签"]');
  if (!list) throw new Error("缺少分类标签列表（ol[aria-label=分类标签]）");
  const host = list.parentElement;
  if (!host) throw new Error("缺少分类标签宿主");
  return host;
}

function expectHostVisible(host: HTMLElement): void {
  const visibility = getComputedStyle(host).visibility;
  expect(visibility, "首次提交后标签容器应可见（visibility 非 hidden）").not.toBe("hidden");
  expect(visibility, "首次提交后标签容器不应为 collapse").not.toBe("collapse");
}

const layoutPhase = vi.hoisted(() => ({ visibility: "", lefts: [] as string[] }));

// Testing Library 的 render() 在 act() 内运行，返回前已刷新被动 effect；
// 因此 render() 之后的同步断言分不出“布局 effect 内立即显示”与“useEffect 稍后显示”。
// 本探针的 useLayoutEffect 在子组件所有布局 effect 之后、被动 effect 之前运行：
// 当前修复在布局 effect 内定位并显示，此处可见；若退化为 useEffect，此处仍为 hidden。
function LayoutPhaseProbe({ children }: { children: ReactNode }) {
  const scope = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = scope.current;
    if (!root) return;
    const host = root.querySelector('ol[aria-label="分类标签"]')?.parentElement;
    layoutPhase.visibility = host ? getComputedStyle(host).visibility : "";
    layoutPhase.lefts = Array.from(root.querySelectorAll<HTMLElement>("[data-chart-tick-label]")).map(
      (label) => label.style.left,
    );
  }, []);
  return <div ref={scope}>{children}</div>;
}

beforeEach(() => {
  harness.scene = null;
  harness.layoutCalls = 0;
  layoutPhase.visibility = "";
  layoutPhase.lefts = [];
  FakeWorker.instances = [];
  FakeWorker.pending = [];
  localStorage.clear();
  modals.confirm.mockReset();
  toastMock.success.mockReset();
  toastMock.error.mockReset();
  toastMock.info.mockReset();
  toastMock.loading.mockReset();
  toastMock.dismiss.mockReset();
  downloads.downloadBytes.mockReset();
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  vi.stubGlobal("Worker", FakeWorker);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  FakeWorker.instances = [];
  FakeWorker.pending = [];
});

function colorScene(colors: string[]): Scene {
  const positions = new Map<string, number>(colors.map((color, index) => [color, 120 + index * 100]));
  return {
    width: 640,
    chart: { y: 0, height: 100 },
    scales: { x: { map: (value: unknown) => positions.get(String(value)) ?? Number.NaN } },
  };
}

describe("AC-01 颜色标签首次显示修复", () => {
  it("AC-01 首次提交后颜色标签容器可见并完成定位，无需任何交互触发重渲染", async () => {
    const colors = ["#FF0000", "#0000FF", "#00FF00"];
    harness.scene = colorScene(colors);
    const { container } = render(
      <LayoutPhaseProbe>
        <CartesianChart
          height={140}
          ariaLabel="颜色分布"
          data={colors.map((color) => ({ label: color, count: 1 }))}
          x={{ key: "label" }}
          y={{ integer: true }}
          series={[{ key: "count", label: "出现次数", kind: "bar" }]}
          renderXTickLabel={(value) => <span>{value}</span>}
        />
      </LayoutPhaseProbe>,
    );

    // 不触发任何交互、不手动重渲染：只断言首次提交的结果。
    const host = tickLabelHost(container);
    const labels = Array.from(container.querySelectorAll<HTMLElement>("[data-chart-tick-label]"));
    expect(labels.map((label) => label.textContent)).toEqual(colors);
    // render() 返回即首次提交完成：不再用 waitFor 等待可见性与定位样式。
    expectHostVisible(host);
    expect(labels.map((label) => label.style.left)).toEqual(["120px", "220px", "320px"]);
    // 布局阶段（被动 effect 之前）的可见性与定位：区分 useLayoutEffect 与 useEffect 退化。
    expect(layoutPhase.visibility, "布局 effect 内标签容器应已可见").not.toBe("hidden");
    expect(layoutPhase.visibility, "布局 effect 内标签容器不应为 collapse").not.toBe("collapse");
    expect(layoutPhase.lefts).toEqual(["120px", "220px", "320px"]);
    expect(harness.layoutCalls).toBe(1);
  });

  it("AC-01 x.format 只改显示文本，定位仍按原始分类值", async () => {
    const positions = new Map<string, number>([
      ["a", 120],
      ["b", 300],
      ["c", 480],
    ]);
    harness.scene = {
      width: 640,
      chart: { y: 0, height: 100 },
      scales: { x: { map: (value: unknown) => positions.get(String(value)) ?? Number.NaN } },
    };
    const { container } = render(
      <CartesianChart
        height={140}
        ariaLabel="格式化分类图表"
        data={[
          { x: "a", count: 1 },
          { x: "b", count: 2 },
          { x: "c", count: 3 },
        ]}
        x={{ key: "x", format: (value) => `类别-${String(value)}` }}
        series={[{ key: "count", kind: "bar" }]}
        renderXTickLabel={(value) => <span>{value}</span>}
      />,
    );
    const host = tickLabelHost(container);
    expectHostVisible(host);
    const labels = Array.from(container.querySelectorAll<HTMLElement>("[data-chart-tick-label]"));
    expect(labels.map((label) => label.textContent)).toEqual(["类别-a", "类别-b", "类别-c"]);
    expect(labels.map((label) => label.style.left)).toEqual(["120px", "300px", "480px"]);
  });

  it("AC-01 只有颜色分布图启用 HTML 标签，字号分布图与共享 CartesianChart 默认不启用", async () => {
    const shared = render(
      <CartesianChart
        height={140}
        ariaLabel="默认图表"
        data={[
          { label: "#FF0000", count: 2 },
          { label: "#0000FF", count: 1 },
        ]}
        x={{ key: "label" }}
        y={{ integer: true }}
        series={[{ key: "count", label: "出现次数", kind: "bar" }]}
      />,
    );
    expect(shared.container.querySelector('[aria-roledescription="chart"]')).not.toBeNull();
    expect(shared.container.querySelectorAll("[data-chart-tick-label]")).toHaveLength(0);
    expect(shared.container.querySelector('ol[aria-label="分类标签"]')).toBeNull();
    cleanup();

    const colors = ["#FF0000", "#0000FF", "#00FF00"];
    harness.scene = colorScene(colors);
    const report = makeReport([], {
      styleSummary: {
        fontSize: [
          { label: "12pt", count: 2 },
          { label: "16pt", count: 1 },
        ],
        colors: colors.map((label) => ({ label, count: 1 })),
      },
    });
    const { container } = render(<DocLintPage />);
    await loadReport(container, report);

    const colorSection = screen.getByText("颜色分布").parentElement;
    const fontSection = screen.getByText("字号分布").parentElement;
    if (!colorSection || !fontSection) throw new Error("未找到分布图容器");
    expect(colorSection.querySelectorAll("[data-chart-tick-label]")).toHaveLength(colors.length);
    expectHostVisible(tickLabelHost(colorSection));
    expect(fontSection.querySelectorAll("[data-chart-tick-label]")).toHaveLength(0);
    expect(fontSection.querySelector('ol[aria-label="分类标签"]')).toBeNull();
  });
});
