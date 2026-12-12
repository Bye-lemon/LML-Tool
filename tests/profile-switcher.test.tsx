import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProfileSwitcher } from "@/components/dsh-plugins/ProfileSwitcher";

afterEach(cleanup);

const OPTIONS = [
  { path: "C:/profiles/a", label: "主 profile" },
  { path: "C:/profiles/b", label: "实验 profile" },
];

describe("ProfileSwitcher", () => {
  it("只有一个 profile 时只显示静态路径", () => {
    render(<ProfileSwitcher value="C:/profiles/a" options={[OPTIONS[0]]} onChange={() => {}} />);

    expect(screen.queryByLabelText("选择 DSH profile")).toBeNull();
    expect(screen.getByText("C:/profiles/a")).toBeVisible();
  });

  it("打开弹层后能切换到另一个 profile", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<ProfileSwitcher value="C:/profiles/a" options={OPTIONS} onChange={onChange} />);

    await user.click(screen.getByLabelText("选择 DSH profile"));
    await waitFor(() => expect(screen.getAllByText("实验 profile").length).toBeGreaterThan(0));

    const options = screen.getAllByRole("option");
    const target = options.find((option) => option.textContent?.includes("C:/profiles/b"));
    expect(target).toBeDefined();
    await user.click(target!);

    expect(onChange).toHaveBeenCalledWith("C:/profiles/b");
  });
});
