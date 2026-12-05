import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TableAgent } from "@/components/ui/table-agent";
import { uiAgent } from "@/agent";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("exposes stable table rows and writes the selected value without a prompt", async () => {
  const select = vi.fn();
  render(
    <TableAgent
      label="可选工具版本"
      value="1.0.0"
      items={[
        { value: "1.0.0", label: "1.0.0" },
        { value: "2.0.0", label: "2.0.0" },
      ]}
      onValueChange={select}
    >
      <table>
        <tbody>
          <tr>
            <td>versions</td>
          </tr>
        </tbody>
      </table>
    </TableAgent>,
  );

  const component = uiAgent.snapshot().find((item) => item.label === "可选工具版本");
  expect(component?.component).toBe("table-agent");
  expect(component?.items).toEqual([
    { value: "1.0.0", label: "1.0.0" },
    { value: "2.0.0", label: "2.0.0" },
  ]);

  const result = await uiAgent.act({
    steps: [{ ref: "可选工具版本", action: "setValue", args: ["2.0.0"] }],
  });
  expect(result.ok).toBe(true);
  expect(select).toHaveBeenCalledWith("2.0.0");
  expect(screen.getByText("versions")).toBeVisible();
});
