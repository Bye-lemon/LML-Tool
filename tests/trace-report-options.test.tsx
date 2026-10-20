import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { TraceReportDialog } from "@/components/agent-trace/TraceReportDialog";
import { TooltipProvider } from "@/components/ui/tooltip";
import { analysis } from "./fixtures/agent-trace-data";
import { unknownFixtureCost } from "./fixtures/agent-trace-cost";

afterEach(cleanup);
it("supports labels and Space for both report options without starting an export", async () => {
  const user = userEvent.setup();
  render(
    <TooltipProvider>
      <TraceReportDialog analysis={analysis} turnId={null} cost={unknownFixtureCost} onClose={vi.fn()} />
    </TooltipProvider>,
  );
  const family = screen.getByRole("checkbox", { name: "附带整个 Agent 家族的关系与时间轴" });
  const previews = screen.getByRole("checkbox", { name: "附带工具名称、参数与结果预览" });
  expect(family).not.toBeChecked();
  await user.click(screen.getByText("附带整个 Agent 家族的关系与时间轴"));
  expect(family).toBeChecked();
  previews.focus();
  await user.keyboard(" ");
  expect(previews).toBeChecked();
  expect(screen.getByText(/报告将包含日志中的工具参数与输出/)).toBeInTheDocument();
  await user.keyboard(" ");
  expect(previews).not.toBeChecked();
});
