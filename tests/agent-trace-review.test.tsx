import { formControl } from "./helpers/form-control";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import { TraceReview } from "@/components/agent-trace/TraceReview";
import { traceApi } from "@/lib/agent-trace/api";
import { parseEvidenceId, renderReviewReport } from "@/lib/agent-trace/review";
import { analysis } from "./fixtures/agent-trace-data";
import { reviewPacket, reviewReport, reviewRules } from "./fixtures/agent-trace-review";
beforeEach(() => {
  vi.spyOn(traceApi, "reviewRules").mockResolvedValue(reviewRules);
  vi.spyOn(traceApi, "reviews").mockResolvedValue([]);
  vi.spyOn(traceApi, "prepareReview").mockResolvedValue(reviewPacket);
  vi.spyOn(traceApi, "runReview").mockResolvedValue(reviewReport);
  vi.spyOn(traceApi, "cancelReview").mockResolvedValue(true);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
function show(revision = analysis.revision) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TooltipProvider>
        <TraceReview analysis={{ ...analysis, revision }} turnId="a" />
      </TooltipProvider>
    </QueryClientProvider>,
  );
}
it("prepares locally and only calls the model after explicit send", async () => {
  show();
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "准备证据包" }));
  await screen.findByText(/目标：http:\/\/localhost/);
  expect(traceApi.runReview).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "发送并开始复盘" }));
  expect(await screen.findByText("验收证据不足")).toBeVisible();
  expect(traceApi.runReview).toHaveBeenCalledWith(reviewPacket.id);
});
it("keeps historical scope visible and opens the saved evidence snapshot", async () => {
  vi.mocked(traceApi.reviews).mockResolvedValue([reviewReport]);
  show("updated-revision");
  expect(await screen.findByText(/以下为旧快照/)).toBeVisible();
  const user = userEvent.setup();
  const buttons = screen.getAllByRole("button", { name: /^L6$/ });
  await user.click(buttons[buttons.length - 1]);
  expect(await screen.findByRole("dialog")).toHaveTextContent("Process exited with code 1");
  expect(screen.getByText(/这是当时发送给模型的内容/)).toBeVisible();
});
it("cancels the current packet when leaving an active review", async () => {
  vi.mocked(traceApi.runReview).mockImplementation(() => new Promise(() => {}));
  const view = show();
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "准备证据包" }));
  await user.click(await screen.findByRole("button", { name: "发送并开始复盘" }));
  await waitFor(() => expect(traceApi.runReview).toHaveBeenCalled());
  view.unmount();
  expect(traceApi.cancelReview).toHaveBeenCalledWith(reviewPacket.id);
});
it("changes modes and preserves problem focus without sending automatically", async () => {
  show();
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "围绕此问题复盘" }));
  expect(formControl(screen.getByLabelText("分析模式"))).toHaveValue("root_cause");
  await user.click(screen.getByRole("button", { name: "准备证据包" }));
  expect(traceApi.prepareReview).toHaveBeenCalledWith(expect.objectContaining({ focusLine: 6, mode: "root_cause" }));
  expect(traceApi.runReview).not.toHaveBeenCalled();
});
it("exports escaped content without including raw evidence by default", () => {
  const report = {
    ...reviewReport,
    summary: '<script>alert("x")</script>',
    evidence: [{ ...reviewPacket.evidence[0], text: "PRIVATE_RAW" }],
  };
  const html = renderReviewReport(report, false);
  expect(html).not.toContain("<script>");
  expect(html).toContain("&lt;script&gt;");
  expect(html).not.toContain("PRIVATE_RAW");
  expect(renderReviewReport(report, true)).toContain("PRIVATE_RAW");
  expect(parseEvidenceId("app:session:L42")).toEqual({ sessionId: "app:session", line: 42 });
});
