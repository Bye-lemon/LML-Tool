import { render } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { useDocumentTitle } from "../src/hooks/useDocumentTitle";

function TitleProbe() {
  useDocumentTitle();
  return null;
}

function renderAt(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="*" element={<TitleProbe />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("useDocumentTitle", () => {
  it("sets title from tool route", () => {
    renderAt("/ec2");
    expect(document.title).toBe("EC2 机器 · lml-tool");
  });

  it("sets title from settings section", () => {
    renderAt("/settings/network");
    expect(document.title).toBe("设置 · 网络 · lml-tool");
  });

  it("falls back to app name for root path", () => {
    renderAt("/");
    expect(document.title).toBe("Home · lml-tool");
  });
});
