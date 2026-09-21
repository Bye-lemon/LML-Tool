import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { PageTransition } from "@/components/layout/PageTransition";
import { FadeIn, PageEnter, StaggerList } from "@/components/layout/motion";
import { afterEach, expect, it, vi } from "vitest";
import { useWindowsReducedMotion } from "@/hooks/useWindowsReducedMotion";

const media = vi.hoisted(() => ({ reduced: false }));
vi.mock("motion/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("motion/react")>()),
  useReducedMotion: () => media.reduced,
}));

afterEach(() => {
  cleanup();
  media.reduced = false;
  delete document.documentElement.dataset.windowsReducedMotion;
});

it("responds to live native preference changes independently of the browser media query", async () => {
  const { result } = renderHook(useWindowsReducedMotion);
  expect(result.current).toBe(false);
  await act(async () => {
    document.documentElement.dataset.windowsReducedMotion = "true";
  });
  await waitFor(() => expect(result.current).toBe(true));
  await act(async () => {
    document.documentElement.dataset.windowsReducedMotion = "false";
  });
  await waitFor(() => expect(result.current).toBe(false));
});

it("keeps reduced motion when the browser requests it even if Windows allows animation", () => {
  media.reduced = true;
  document.documentElement.dataset.windowsReducedMotion = "false";
  const { result } = renderHook(useWindowsReducedMotion);
  expect(result.current).toBe(true);
});

function Draft() {
  const [value, setValue] = useState("");
  return <input aria-label="草稿" value={value} onChange={(event) => setValue(event.target.value)} />;
}

it.each([PageTransition, PageEnter, FadeIn, StaggerList])(
  "%s preserves draft state and DOM when native motion preference changes in either direction",
  async (Wrapper) => {
    render(
      <MemoryRouter>
        <Wrapper>
          <Draft />
        </Wrapper>
      </MemoryRouter>,
    );
    const input = screen.getByRole("textbox", { name: "草稿" });
    fireEvent.change(input, { target: { value: "未保存的输入" } });
    for (const reduced of ["true", "false"]) {
      await act(async () => {
        document.documentElement.dataset.windowsReducedMotion = reduced;
      });
      expect(screen.getByRole("textbox", { name: "草稿" })).toBe(input);
      expect(input).toHaveValue("未保存的输入");
    }
  },
);

it("keeps list item layout constraints when reduced motion is enabled initially and toggled", async () => {
  document.documentElement.dataset.windowsReducedMotion = "true";
  render(
    <StaggerList itemClassName="min-w-0">
      <Draft />
    </StaggerList>,
  );
  const item = screen.getByRole("textbox").parentElement;
  expect(item).toHaveClass("min-w-0");
  await act(async () => {
    document.documentElement.dataset.windowsReducedMotion = "false";
  });
  expect(screen.getByRole("textbox").parentElement).toBe(item);
  expect(item).toHaveClass("min-w-0");
});
