import { cleanup, render, screen, waitFor, within, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import DllDependenciesPage from "@/pages/toolchains/DllDependenciesPage";

const mocks = vi.hoisted(() => ({ open: vi.fn(), analyze: vi.fn() }));

vi.mock("@tauri-apps/plugin-dialog", () => ({ open: mocks.open }));
vi.mock("@/lib/pe-dependencies", () => ({ analyzePeDependencies: mocks.analyze }));

afterEach(cleanup);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.open.mockResolvedValue("C:\\fixtures\\sample.exe");
  mocks.analyze.mockResolvedValue({
    rootPath: "C:\\fixtures\\sample.exe",
    architecture: "x64",
    image: {
      architecture: "x64",
      fileSize: 4096,
      fileKind: "PE32+",
      imageBase: 0x140000000,
      entryPoint: 0x1000,
      virtualSize: 8192,
      subsystem: "Windows GUI",
      subsystemVersion: "10.0",
      checksum: 0,
      isManaged: false,
      managedMetadataVersion: null,
      assemblyReferences: [],
      managedMetadataError: null,
      imports: [
        {
          library: "kernel32.dll",
          symbol: "CreateFileW",
          ordinal: null,
          hint: 0,
          demangledName: null,
          kind: "import",
        },
        {
          library: "user32.dll",
          symbol: "MessageBoxW",
          ordinal: null,
          hint: 0,
          demangledName: null,
          kind: "import",
        },
      ],
      exports: [],
      sections: [],
    },
    modules: [
      {
        id: "sample",
        name: "sample.exe",
        path: "C:\\fixtures\\sample.exe",
        architecture: "x64",
        depth: 0,
        parent: null,
        parentId: null,
        resolution: "root",
        imports: ["kernel32.dll", "missing-addon.dll"],
        missingSymbols: [],
        forwardedTo: [],
      },
      {
        id: "kernel32",
        name: "kernel32.dll",
        path: "C:\\Windows\\System32\\kernel32.dll",
        architecture: "x64",
        depth: 1,
        parent: "sample.exe",
        parentId: "sample",
        resolution: "resolved",
        imports: [],
        missingSymbols: [],
        forwardedTo: [],
      },
      {
        id: "missing-addon",
        name: "missing-addon.dll",
        path: null,
        architecture: null,
        depth: 1,
        parent: "sample.exe",
        parentId: "sample",
        resolution: "missing",
        imports: [],
        missingSymbols: ["MissingFunc"],
        forwardedTo: [],
      },
    ],
    summary: {
      moduleCount: 3,
      resolvedCount: 1,
      missingCount: 1,
      architectureMismatchCount: 0,
      unresolvedSymbolCount: 1,
    },
    edges: [
      {
        id: "sample-kernel32",
        sourceId: "sample",
        targetId: "kernel32",
        library: "kernel32.dll",
        kind: "import",
        resolution: "resolved",
        missingSymbols: [],
      },
      {
        id: "sample-missing-addon",
        sourceId: "sample",
        targetId: "missing-addon",
        library: "missing-addon.dll",
        kind: "import",
        resolution: "missing",
        missingSymbols: ["MissingFunc"],
      },
    ],
    notes: ["静态分析说明"],
  });
});

it("announces the completed analysis and lets users search the dependency list", async () => {
  const user = userEvent.setup();
  render(<DllDependenciesPage />);

  await user.click(screen.getByRole("button", { name: "选择 EXE、DLL 或驱动文件" }));
  await user.click(screen.getByRole("button", { name: "分析依赖" }));

  const tree = await screen.findByRole("list", { name: "DLL 依赖层次列表" });
  expect(screen.getByText("依赖分析完成，共 3 个模块。")).toBeInTheDocument();
  expect(within(tree).getAllByRole("listitem")).toHaveLength(3);
  expect(within(tree).getByRole("button", { name: /missing-addon\.dll.*依赖层级 2/ })).toBeInTheDocument();
  expect(screen.getByText("显示 3 / 3 个模块")).toBeInTheDocument();

  await user.type(screen.getByRole("textbox", { name: "搜索依赖模块" }), "MissingFunc");
  expect(within(tree).getAllByRole("listitem")).toHaveLength(2);
  expect(within(tree).getByRole("button", { name: /missing-addon\.dll/ })).toBeInTheDocument();
  expect(screen.getByText("显示 2 / 3 个模块")).toBeInTheDocument();

  await user.clear(screen.getByRole("textbox", { name: "搜索依赖模块" }));
  await user.type(screen.getByRole("textbox", { name: "搜索依赖模块" }), "no-such-module");
  await waitFor(() => expect(screen.getByText("没有匹配的模块或问题。")).toBeInTheDocument());
});

it("keeps table search and result announcements scoped to the selected PE data", async () => {
  const user = userEvent.setup();
  render(<DllDependenciesPage />);

  await user.click(screen.getByRole("button", { name: "选择 EXE、DLL 或驱动文件" }));
  await user.click(screen.getByRole("button", { name: "分析依赖" }));
  await screen.findByRole("list", { name: "DLL 依赖层次列表" });
  await user.click(screen.getByRole("button", { name: "导入符号" }));

  const search = screen.getByRole("textbox", { name: "搜索导入符号" });
  expect(search).toHaveAttribute("placeholder", "DLL、符号名称或序号");
  const table = screen.getByRole("table", { name: "sample.exe 导入符号" });
  expect(within(table).getAllByRole("columnheader")).toHaveLength(5);
  expect(
    within(table)
      .getAllByRole("columnheader")
      .every((header) => header.getAttribute("scope") === "col"),
  ).toBe(true);

  const scrollRegion = screen.getByRole("region", { name: "sample.exe 导入符号表格" });
  expect(scrollRegion).toHaveAttribute("tabindex", "0");
  expect(scrollRegion).toHaveClass("focus-windows");

  await user.type(search, "CreateFileW");
  expect(screen.getByText("匹配 1 / 2 条记录")).toHaveAttribute("role", "status");
  expect(screen.getByRole("region", { name: "sample.exe 导入符号表格" })).toBe(scrollRegion);
  expect(table).toHaveTextContent("CreateFileW");
  expect(table).not.toHaveTextContent("MessageBoxW");
});

it("keeps PE table navigation focused when its paging button becomes disabled", async () => {
  const dense = await mocks.analyze();
  dense.image.imports = Array.from({ length: 101 }, (_, i) => ({ ...dense.image.imports[0], symbol: `Import-${i}` }));
  mocks.analyze.mockResolvedValue(dense);
  render(<DllDependenciesPage />);
  await userEvent.click(screen.getByRole("button", { name: "选择 EXE、DLL 或驱动文件" }));
  await userEvent.click(screen.getByRole("button", { name: "分析依赖" }));
  await screen.findByRole("list", { name: "DLL 依赖层次列表" });
  await userEvent.click(screen.getByRole("button", { name: "导入符号" }));
  const next = screen.getByRole("button", { name: "下一页" });
  next.focus();
  fireEvent.click(next);
  const previous = screen.getByRole("button", { name: "上一页" });
  await waitFor(() => expect(previous).toHaveFocus());
  expect(screen.getByRole("table", { name: "sample.exe 导入符号" })).toHaveTextContent("Import-100");
  fireEvent.click(previous);
  await waitFor(() => expect(next).toHaveFocus());
});

it("announces that analysis is in progress and disables duplicate runs", async () => {
  const user = userEvent.setup();
  let resolveAnalysis: ((value: unknown) => void) | undefined;
  mocks.analyze.mockImplementation(
    () =>
      new Promise((resolve) => {
        resolveAnalysis = resolve;
      }),
  );
  render(<DllDependenciesPage />);

  await user.click(screen.getByRole("button", { name: "选择 EXE、DLL 或驱动文件" }));
  await user.click(screen.getByRole("button", { name: "分析依赖" }));

  expect(screen.getByRole("status")).toHaveTextContent("正在分析 PE 文件的静态依赖");
  expect(screen.getByRole("button", { name: "正在分析" })).toBeDisabled();
  resolveAnalysis?.({
    rootPath: "C:\\fixtures\\sample.exe",
    architecture: "x64",
    modules: [],
    edges: [],
    summary: {
      moduleCount: 0,
      resolvedCount: 0,
      missingCount: 0,
      architectureMismatchCount: 0,
      unresolvedSymbolCount: 0,
    },
    notes: [],
  });
  await waitFor(() => expect(screen.getByText("依赖分析完成，共 0 个模块。")).toBeInTheDocument());
});

it("keeps results when adding a search directory is cancelled", async () => {
  const user = userEvent.setup();
  render(<DllDependenciesPage />);

  await user.click(screen.getByRole("button", { name: "选择 EXE、DLL 或驱动文件" }));
  await user.click(screen.getByRole("button", { name: "分析依赖" }));
  const tree = await screen.findByRole("list", { name: "DLL 依赖层次列表" });
  await user.type(screen.getByRole("textbox", { name: "搜索依赖模块" }), "MissingFunc");

  mocks.open.mockResolvedValueOnce(null);
  await user.click(screen.getByRole("button", { name: "添加目录" }));

  expect(screen.getByRole("list", { name: "DLL 依赖层次列表" })).toBe(tree);
  expect(within(tree).getByRole("button", { name: /missing-addon\.dll/ })).toBeInTheDocument();
});

it("clears a previous search when the analyzed file changes", async () => {
  const user = userEvent.setup();
  render(<DllDependenciesPage />);

  await user.click(screen.getByRole("button", { name: "选择 EXE、DLL 或驱动文件" }));
  await user.click(screen.getByRole("button", { name: "分析依赖" }));
  await screen.findByRole("list", { name: "DLL 依赖层次列表" });
  const query = screen.getByRole("textbox", { name: "搜索依赖模块" });
  await user.type(query, "MissingFunc");

  mocks.open.mockResolvedValueOnce("C:\\fixtures\\other.exe");
  await user.click(screen.getByRole("button", { name: "更换 EXE 或 DLL" }));

  expect(screen.queryByRole("list", { name: "DLL 依赖层次列表" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "分析依赖" }));
  await screen.findByRole("list", { name: "DLL 依赖层次列表" });
  expect(screen.getByRole("textbox", { name: "搜索依赖模块" })).toHaveValue("");
});
