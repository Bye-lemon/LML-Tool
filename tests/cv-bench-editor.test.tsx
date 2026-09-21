import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { OpEditor } from "@/components/cv-bench/OpEditor";
import { NumericFields } from "@/components/visual/NumericFields";
import { createOp, OP_LABELS, pipelineOutputKind } from "@/lib/cv-bench/editor-model";
import { validatePipeline, type CvOpType } from "@/lib/cv-bench";

afterEach(cleanup);

it("emits only the changed field so queued edits to other fields are preserved", () => {
  const onPatch = vi.fn();
  render(
    <NumericFields
      value={{ width: 100, height: 200 }}
      onPatch={onPatch}
      fields={[["width", "宽", 1, 4000, "输出宽度"]]}
    />,
  );
  const input = screen.getByRole("spinbutton", { name: "宽数值" });
  fireEvent.change(input, { target: { value: "250" } });
  fireEvent.blur(input);
  expect(onPatch).toHaveBeenLastCalledWith({ width: 250 });
});

it.each(Object.keys(OP_LABELS) as CvOpType[])("creates a valid independent %s operation", (type) => {
  const first = createOp(type);
  const second = createOp(type);
  expect(first.id).not.toBe(second.id);
  expect(first.type).toBe(type);
  expect(() => validatePipeline({ version: 1, ops: [first] })).not.toThrow();
});

it("updates a numeric parameter without replacing the other operation fields", () => {
  const op = createOp("crop");
  const onChange = vi.fn();
  render(<OpEditor op={op} onChange={onChange} onRemove={vi.fn()} />);
  const input = screen.getByRole("spinbutton", { name: "宽数值" });
  fireEvent.change(input, { target: { value: "250" } });
  fireEvent.blur(input);
  expect(onChange).toHaveBeenLastCalledWith({ ...op, width: 250 });
});

it("preserves binary masks through nearest resizing and ignores disabled operations", () => {
  const threshold = createOp("threshold");
  const resize = { ...createOp("resize"), type: "resize" as const, interp: "nearest" as const };
  const blur = { ...createOp("blur"), enabled: false };
  // Construct through validation so the discriminated defaults stay checked.
  const pipeline = validatePipeline({ version: 1, ops: [threshold, resize, blur] });
  expect(pipelineOutputKind(pipeline, "image")).toBe("binary-mask");
});
