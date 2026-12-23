import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { ColorSwatch } from "@/pages/DocLintPage";

afterEach(cleanup);

it("keeps the actual swatch color in forced-colors mode", () => {
  const { container } = render(<ColorSwatch hex="#ff0000" />);
  const swatch = container.querySelector<HTMLElement>("[data-color-swatch]");
  expect(swatch).not.toBeNull();
  expect(swatch!.getAttribute("data-color-swatch")).toBe("#FF0000");
  expect(swatch!.style.backgroundColor).toBe("rgb(255, 0, 0)");
  expect(swatch!.style.getPropertyValue("forced-color-adjust")).toBe("none");
  expect(swatch!.className).toContain("border-border");
});
