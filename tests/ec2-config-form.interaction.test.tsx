import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Ec2ConfigForm } from "@/pages/settings/config-forms/Ec2ConfigForm";

afterEach(cleanup);

describe("EC2 config form", () => {
  it("keeps each repeatable delete action associated with its labeled section and row", () => {
    render(
      <Ec2ConfigForm
        initialData={{
          tenants: {
            production: {
              aws: { alias: "prod", region: "us-east-1" },
              machines: {
                web: { id: "i-web", alias: "Web" },
                worker: { id: "i-worker", alias: "Worker" },
              },
            },
            staging: {
              aws: { alias: "stage", region: "us-west-2" },
              machines: { api: { id: "i-api", alias: "API" } },
            },
          },
        }}
      />,
    );

    const production = screen.getByRole("region", { name: "租户 1" });
    const staging = screen.getByRole("region", { name: "租户 2" });
    expect(production).toContainElement(screen.getByRole("button", { name: "删除租户 1" }));
    expect(staging).toContainElement(screen.getByRole("button", { name: "删除租户 2" }));
    expect(screen.getByRole("group", { name: "租户 1 的机器映射" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "租户 1 的机器映射第 1 项" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "租户 1 的机器映射第 2 项" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "删除租户 1 的机器映射第 1 项" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "删除租户 1 的机器映射第 2 项" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "显示 Secret Access Key" })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "显示 Session Token" })).toHaveLength(2);

    const sectionHeading = production.querySelector("h3");
    const tenantDelete = screen.getByRole("button", { name: "删除租户 1" });
    expect(sectionHeading?.compareDocumentPosition(tenantDelete) ?? 0).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(
      tenantDelete.compareDocumentPosition(production.querySelector("input")!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});
