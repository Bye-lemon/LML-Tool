import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { Slider } from "@/components/ui/slider";

afterEach(cleanup);

it("renders a visible thumb outside the clipped track", () => {
  const { container } = render(<Slider min={0} max={100} value={[40]} aria-label="测试滑杆" />);
  const thumb = container.querySelector("[data-slot=slider-thumb]");
  expect(thumb).toBeTruthy();
  // 拇指若留在 track 内会被 h-1 + overflow-hidden 裁成一条线。
  expect(thumb?.closest("[data-slot=slider-track]")).toBeNull();
  expect(thumb?.className).toContain("size-5");
  expect(thumb?.className).toContain("rounded-full");
  expect(thumb?.getAttribute("aria-valuenow")).toBe("40");
  expect(screen.getByRole("slider", { name: "测试滑杆" })).toBeTruthy();
});
