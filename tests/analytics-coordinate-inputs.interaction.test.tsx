import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProfileCoordinateInputs, RoiInputs } from "@/pages/AnalyticsLabPage";

afterEach(cleanup);

describe("analytics line profile coordinate controls", () => {
  it("lets keyboard users select endpoints and clamps them to the image bounds", () => {
    const onLineChange = vi.fn();
    const source = new ImageData(8, 6);
    render(<ProfileCoordinateInputs source={source} onLineChange={onLineChange} />);

    expect(screen.getByRole("group", { name: "线剖面坐标" })).toBeInTheDocument();
    expect(screen.getByLabelText("起点 X")).toHaveAttribute("max", "7");
    expect(screen.getByLabelText("起点 Y")).toHaveAttribute("max", "5");
    fireEvent.change(screen.getByLabelText("起点 X"), { target: { value: "99" } });
    fireEvent.change(screen.getByLabelText("起点 Y"), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("终点 X"), { target: { value: "3" } });
    fireEvent.change(screen.getByLabelText("终点 Y"), { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: "按坐标计算剖面" }));

    expect(onLineChange).toHaveBeenCalledWith({ x: 7, y: 2 }, { x: 3, y: 4 });
  });
});

describe("analytics ROI coordinate controls", () => {
  it("keeps replacement edits usable and exposes pixel bounds", () => {
    const onChange = vi.fn();
    const source = new ImageData(8, 6);
    const roi = { x: 2, y: 1, width: 4, height: 3 };
    render(<RoiInputs roi={roi} source={source} onChange={onChange} />);

    const width = screen.getByLabelText("宽度（像素）");
    expect(screen.getByLabelText("左上 X（像素）")).toHaveAttribute("max", "8");
    expect(screen.getByLabelText("左上 Y（像素）")).toHaveAttribute("max", "6");
    expect(width).toHaveAttribute("max", "6");
    expect(width).toHaveAttribute("step", "1");

    fireEvent.change(width, { target: { value: "" } });
    expect((width as HTMLInputElement).value).toBe("");
    fireEvent.change(width, { target: { value: "99" } });

    expect(onChange).toHaveBeenLastCalledWith({ ...roi, width: 6 });
    expect((width as HTMLInputElement).value).toBe("99");
  });
});
