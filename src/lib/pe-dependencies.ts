import { invokeCommand } from "@/lib/command-error";

export interface PeModule {
  id: string;
  name: string;
  path: string | null;
  architecture: string | null;
  depth: number;
  parent: string | null;
  parentId: string | null;
  resolution:
    | "root"
    | "resolved"
    | "resolved-cycle-or-shared"
    | "missing"
    | "api-set-host-missing"
    | "architecture-mismatch"
    | "missing-symbols"
    | "invalid-pe";
  imports: string[];
  missingSymbols: string[];
  forwardedTo: string[];
}

export interface PeDependencyEdge {
  id: string;
  sourceId: string;
  targetId: string;
  library: string;
  resolvedAs: string | null;
  kind: "import" | "delayImport" | "forwarder";
  resolution: PeModule["resolution"] | "resolved-cycle-or-shared";
  missingSymbols: string[];
}

export const peResolutionLabels: Record<PeModule["resolution"], string> = {
  root: "分析入口",
  resolved: "已解析",
  "resolved-cycle-or-shared": "共享或循环引用",
  missing: "未找到 DLL",
  "api-set-host-missing": "API Set 主机未找到",
  "architecture-mismatch": "架构不匹配",
  "missing-symbols": "缺少导出符号",
  "invalid-pe": "文件不是有效 PE",
};

export interface PeImportSymbol {
  library: string;
  symbol: string | null;
  ordinal: number | null;
  hint: number | null;
  demangledName: string | null;
  kind: "import" | "delayImport";
}

export interface PeExportSymbol {
  ordinal: number;
  name: string | null;
  demangledName: string | null;
  addressRva: number | null;
  forwardedTo: string | null;
  targetKind: string;
}

export interface PeSection {
  name: string;
  address: number;
  size: number;
  fileOffset: number;
  rawSize: number;
  kind: string;
}

export interface PeAssemblyReference {
  name: string;
  version: string;
  culture: string | null;
  publicKeyOrToken: string | null;
  flags: number;
}

export interface PeImageInfo {
  architecture: string;
  fileSize: number;
  fileKind: string;
  imageBase: number;
  entryPoint: number;
  virtualSize: number;
  subsystem: string;
  subsystemVersion: string;
  checksum: number;
  isManaged: boolean;
  managedMetadataVersion: string | null;
  assemblyReferences: PeAssemblyReference[];
  managedMetadataError: string | null;
  imports: PeImportSymbol[];
  exports: PeExportSymbol[];
  sections: PeSection[];
}

export interface PeDependencyReport {
  rootPath: string;
  architecture: string;
  image: PeImageInfo;
  modules: PeModule[];
  edges: PeDependencyEdge[];
  summary: {
    moduleCount: number;
    resolvedCount: number;
    missingCount: number;
    architectureMismatchCount: number;
    unresolvedSymbolCount: number;
  };
  notes: string[];
}

export async function analyzePeDependencies(
  path: string,
  searchDirectories: string[],
  maxDepth = 1,
  workingDirectory?: string,
): Promise<PeDependencyReport> {
  return invokeCommand("analyze_pe_dependencies", {
    request: { path, searchDirectories, maxDepth, workingDirectory: workingDirectory || null },
  });
}

export async function inspectPeImage(path: string): Promise<PeImageInfo> {
  return invokeCommand("inspect_pe_image", { path });
}
