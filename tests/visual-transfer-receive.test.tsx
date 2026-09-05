import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useVisualWorkbench } from "@/hooks/useVisualWorkbench";
import {
  getPendingVisualTransfer,
  getVisualTransfers,
  queueVisualTransfer,
  registerVisualAsset,
  resetVisualWorkspace,
  type VisualAsset,
} from "@/lib/visual/workspace";

const feedback = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("@/lib/feedback", () => ({ notifyOperationError: feedback.error }));

function Receiver({ receive }: { receive: (asset: VisualAsset) => Promise<void> }) {
  useVisualWorkbench({
    toolId: "receive-test",
    resources: [],
    inputs: [{ id: "source", label: "输入图像", accept: ["image"], receive }],
  });
  return null;
}

beforeEach(() => {
  resetVisualWorkspace();
  feedback.error.mockClear();
});
afterEach(() => {
  cleanup();
  resetVisualWorkspace();
});

describe("visual transfer receiving across route remounts", () => {
  it.each(["received", "failed"] as const)(
    "receives a pending transfer once and unlocks the next transfer after %s",
    async (outcome) => {
      let complete!: () => void;
      let fail!: (reason: Error) => void;
      const pendingReceive = new Promise<void>((resolve, reject) => {
        complete = resolve;
        fail = reject;
      });
      const receive = vi
        .fn<(asset: VisualAsset) => Promise<void>>()
        .mockImplementationOnce(() => pendingReceive)
        .mockResolvedValue(undefined);
      const asset = registerVisualAsset(new ImageData(new Uint8ClampedArray([10, 20, 30, 255]), 1, 1), {
        label: "original",
        kind: "image",
        sourceTool: "producer",
        parentIds: [],
      });
      const first = queueVisualTransfer(asset, "receive-test", "source");

      const initialMount = render(<Receiver receive={receive} />);
      await waitFor(() => expect(receive).toHaveBeenCalledOnce());
      expect(first.status).toBe("receiving");
      expect(receive).toHaveBeenCalledWith(asset);

      // A real route unmount creates a fresh hook/ref instance on the next mount.
      initialMount.unmount();
      render(<Receiver receive={receive} />);
      await act(async () => {
        await Promise.resolve();
      });
      expect(receive).toHaveBeenCalledOnce();
      expect(getPendingVisualTransfer("receive-test")?.id).toBe(first.id);

      await act(async () => {
        if (outcome === "received") complete();
        else fail(new Error("暂存图像失败"));
      });
      await waitFor(() => expect(getPendingVisualTransfer("receive-test")).toBeUndefined());
      expect(first.status).toBe(outcome);
      if (outcome === "failed") {
        expect(first.error).toBe("暂存图像失败");
        expect(feedback.error).toHaveBeenCalledWith("接收图像失败", "暂存图像失败");
      } else {
        expect(feedback.error).not.toHaveBeenCalled();
      }

      // The remounted receiver must still observe a new transfer after the old promise settles.
      act(() => {
        queueVisualTransfer(asset, "receive-test", "source");
      });
      await waitFor(() => expect(receive).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(getPendingVisualTransfer("receive-test")).toBeUndefined());
      const history = getVisualTransfers();
      expect(history).toHaveLength(2);
      expect(history[0].status).toBe("received");
      expect(history[1].id).toBe(first.id);
      expect(history[1].status).toBe(outcome);
    },
  );
});
