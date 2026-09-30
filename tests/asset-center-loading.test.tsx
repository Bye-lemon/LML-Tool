import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Routes, Route, useLocation } from "react-router-dom";
import { afterEach, expect, it } from "vitest";
import AssetCenterPage from "@/pages/AssetCenterPage";
function Location() {
  return <output data-testid="location">{useLocation().pathname}</output>;
}
afterEach(cleanup);
it.each([
  ["/assets", "/assets/models"],
  ["/assets?tab=images", "/assets/images"],
  ["/assets?tab=store", "/assets/store"],
])("redirects legacy %s to its child page", async (initial, destination) => {
  render(
    <MemoryRouter initialEntries={[initial]}>
      <Routes>
        <Route path="assets" element={<AssetCenterPage />} />
        <Route path="assets/:page" element={<Location />} />
      </Routes>
    </MemoryRouter>,
  );
  expect(await screen.findByTestId("location")).toHaveTextContent(destination);
  expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
});
