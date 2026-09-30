import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { InputTemplateHelp } from "@/components/nlp/InputTemplateHelp";
import { FileDropzone } from "@/components/ui/file-dropzone";
import { inputTemplates } from "@/lib/nlp-input-templates";
import { parseTextCorpus } from "@/lib/nlp-corpus";
import { parseVectorCorpus } from "@/lib/nlp-vector-lab";
import { parseEvaluationQueries } from "@/lib/nlp-retrieval-evaluation";

afterEach(cleanup);

it("downloads dataset templates that the importer accepts with the required column mappings", () => {
  for (const template of inputTemplates.dataset) {
    const parsed = parseTextCorpus(template.filename, template.content);
    expect(parsed.rows.length).toBeGreaterThan(0);
    expect(parsed.rows.every((row) => !row.error)).toBe(true);
    const fields = template.filename.startsWith("comparison") ? ["candidate", "reference"] : ["text"];
    for (const field of fields) {
      expect(parsed.fields).toContain(field);
      expect(parsed.rows.every((row) => typeof row.values[field] === "string" && row.values[field])).toBe(true);
    }
  }
});

it("accepts corpus and query templates without inventing relevance judgments", () => {
  for (const template of inputTemplates.corpus) {
    expect(
      parseVectorCorpus(template.content, template.filename.endsWith(".jsonl") ? "jsonl" : "lines").rows,
    ).toHaveLength(2);
  }
  for (const template of inputTemplates.query) {
    const queries = parseEvaluationQueries(template.content, template.filename.endsWith(".jsonl") ? "jsonl" : "lines");
    expect(queries.length).toBeGreaterThan(0);
    expect(queries.every((query) => Object.keys(query.relevance).length === 0)).toBe(true);
  }
});

it("opens download links by keyboard separately from file picking and restores focus on Escape", async () => {
  const onNativePick = vi.fn();
  const onFiles = vi.fn();
  const user = userEvent.setup();
  render(
    <FileDropzone
      label="导入数据集"
      onNativePick={onNativePick}
      onFiles={onFiles}
      accessory={<InputTemplateHelp kind="dataset" label="数据集" />}
    />,
  );
  expect(screen.queryByRole("link")).not.toBeInTheDocument();
  const trigger = screen.getByRole("button", { name: "数据集模板与格式说明" });
  trigger.focus();
  await user.keyboard("{Enter}");
  expect(screen.getByRole("dialog", { name: "数据集输入模板" })).toHaveClass(
    "max-h-[var(--radix-popover-content-available-height)]",
    "overflow-y-auto",
  );
  await user.tab();
  expect(screen.getByRole("link", { name: inputTemplates.dataset[0].label })).toHaveFocus();
  for (const template of inputTemplates.dataset) {
    const link = screen.getByRole("link", { name: template.label });
    expect(link).toHaveAttribute("download", template.filename);
    const href = link.getAttribute("href")!;
    expect(decodeURIComponent(href.slice(href.indexOf(",") + 1))).toBe(template.content);
  }
  expect(onNativePick).not.toHaveBeenCalled();
  expect(onFiles).not.toHaveBeenCalled();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("link")).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
});
