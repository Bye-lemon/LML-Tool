//! Static PE dependency analysis. This parser never loads or executes the inspected image.
use object::read::pe::{ExportTarget, PeFile32, PeFile64};
use object::read::{Object, ObjectSection};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

const MAX_IMAGE_BYTES: u64 = 512 * 1024 * 1024;
const MAX_IMPORTS_PER_IMAGE: usize = 100_000;
const MAX_CLR_ASSEMBLY_REFS: usize = 16_384;
const MAX_CLR_METADATA_STRING_BYTES: usize = 4_096;
const MAX_CLR_PUBLIC_KEY_BYTES: usize = 4_096;
const MAX_MODULES: usize = 1024;
const MAX_DEPTH: usize = 32;

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PeAnalysisRequest {
    pub path: String,
    #[serde(default)]
    pub search_directories: Vec<String>,
    #[serde(default)]
    pub working_directory: Option<String>,
    /// 1 keeps first-level imports only; larger values expand more dependency levels.
    #[serde(default = "default_analysis_depth")]
    pub max_depth: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PeDependencyReport {
    pub root_path: String,
    pub architecture: String,
    pub image: PeImageInfo,
    pub modules: Vec<PeModule>,
    pub edges: Vec<PeDependencyEdge>,
    pub summary: PeSummary,
    pub notes: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PeImageInfo {
    pub architecture: String,
    pub file_size: u64,
    pub file_kind: String,
    pub image_base: u64,
    pub entry_point: u64,
    pub virtual_size: u64,
    pub subsystem: String,
    pub subsystem_version: String,
    pub checksum: u32,
    pub is_managed: bool,
    pub managed_metadata_version: Option<String>,
    pub assembly_references: Vec<PeAssemblyReference>,
    pub managed_metadata_error: Option<String>,
    pub imports: Vec<PeImport>,
    pub exports: Vec<PeExport>,
    pub sections: Vec<PeSection>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PeAssemblyReference {
    pub name: String,
    pub version: String,
    pub culture: Option<String>,
    pub public_key_or_token: Option<String>,
    pub flags: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PeExport {
    pub ordinal: u32,
    pub name: Option<String>,
    pub demangled_name: Option<String>,
    pub address_rva: Option<u32>,
    pub forwarded_to: Option<String>,
    pub target_kind: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PeSection {
    pub name: String,
    pub address: u64,
    pub size: u64,
    pub file_offset: u64,
    pub raw_size: u64,
    pub kind: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PeModule {
    pub id: String,
    pub name: String,
    pub path: Option<String>,
    pub architecture: Option<String>,
    pub depth: usize,
    pub parent: Option<String>,
    pub parent_id: Option<String>,
    pub resolution: String,
    pub imports: Vec<String>,
    pub missing_symbols: Vec<String>,
    pub forwarded_to: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PeDependencyEdge {
    pub id: String,
    pub source_id: String,
    pub target_id: String,
    pub library: String,
    pub resolved_as: Option<String>,
    pub kind: String,
    pub resolution: String,
    pub missing_symbols: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PeSummary {
    pub module_count: usize,
    pub resolved_count: usize,
    pub missing_count: usize,
    pub architecture_mismatch_count: usize,
    pub unresolved_symbol_count: usize,
}

#[derive(Clone)]
struct ParsedPe {
    architecture: String,
    file_size: u64,
    file_kind: String,
    image_base: u64,
    entry_point: u64,
    virtual_size: u64,
    subsystem: String,
    subsystem_version: String,
    checksum: u32,
    is_managed: bool,
    managed_metadata_version: Option<String>,
    assembly_references: Vec<PeAssemblyReference>,
    managed_metadata_error: Option<String>,
    imports: Vec<PeImport>,
    exports: HashSet<String>,
    export_ordinals: HashSet<u32>,
    export_details: Vec<PeExport>,
    sections: Vec<PeSection>,
    forwarders: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PeImport {
    library: String,
    symbol: Option<String>,
    ordinal: Option<u16>,
    hint: Option<u16>,
    demangled_name: Option<String>,
    kind: String,
}

fn default_analysis_depth() -> usize {
    1
}

#[tauri::command]
pub async fn analyze_pe_dependencies(
    request: PeAnalysisRequest,
) -> Result<PeDependencyReport, String> {
    tauri::async_runtime::spawn_blocking(move || analyze_pe_dependencies_inner(request))
        .await
        .map_err(|error| format!("DLL 分析任务未能完成: {error}"))?
}

/// Read one PE's headers and symbol tables without resolving its dependency graph.
#[tauri::command]
pub async fn inspect_pe_image(path: String) -> Result<PeImageInfo, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = canonical_file(&path)?;
        let pe = parse_pe(&path, true)?;
        Ok(PeImageInfo {
            architecture: pe.architecture,
            file_size: pe.file_size,
            file_kind: pe.file_kind,
            image_base: pe.image_base,
            entry_point: pe.entry_point,
            virtual_size: pe.virtual_size,
            subsystem: pe.subsystem,
            subsystem_version: pe.subsystem_version,
            checksum: pe.checksum,
            is_managed: pe.is_managed,
            managed_metadata_version: pe.managed_metadata_version,
            assembly_references: pe.assembly_references,
            managed_metadata_error: pe.managed_metadata_error,
            imports: pe.imports,
            exports: pe.export_details,
            sections: pe.sections,
        })
    })
    .await
    .map_err(|error| format!("PE 文件检查任务未能完成: {error}"))?
}

fn analyze_pe_dependencies_inner(request: PeAnalysisRequest) -> Result<PeDependencyReport, String> {
    let root_path = canonical_file(&request.path)?;
    let root = parse_pe(&root_path, true)?;
    let image = PeImageInfo {
        architecture: root.architecture.clone(),
        file_size: root.file_size,
        file_kind: root.file_kind.clone(),
        image_base: root.image_base,
        entry_point: root.entry_point,
        virtual_size: root.virtual_size,
        subsystem: root.subsystem.clone(),
        subsystem_version: root.subsystem_version.clone(),
        checksum: root.checksum,
        is_managed: root.is_managed,
        managed_metadata_version: root.managed_metadata_version.clone(),
        assembly_references: root.assembly_references.clone(),
        managed_metadata_error: root.managed_metadata_error.clone(),
        imports: root.imports.clone(),
        exports: root.export_details.clone(),
        sections: root.sections.clone(),
    };
    let mut search_dirs = Vec::new();
    if let Some(parent) = root_path.parent() {
        search_dirs.push(parent.to_path_buf());
    }
    for dir in private_sxs_directories(&root_path) {
        push_unique_path(&mut search_dirs, dir);
    }
    if let Some(directory) = request.working_directory {
        let path = PathBuf::from(directory.trim());
        if !path.is_absolute() || !path.is_dir() {
            return Err(format!(
                "工作目录必须是可访问的绝对路径: {}",
                path.display()
            ));
        }
        push_unique_path(&mut search_dirs, path);
    }
    for directory in request.search_directories {
        let path = PathBuf::from(directory.trim());
        if !path.is_absolute() || !path.is_dir() {
            return Err(format!(
                "搜索目录必须是可访问的绝对路径: {}",
                path.display()
            ));
        }
        push_unique_path(&mut search_dirs, path);
    }
    let system = std::env::var_os("SystemRoot").map(PathBuf::from);
    if let Some(system) = system {
        if root.architecture == "x86" {
            push_unique_path(&mut search_dirs, system.join("SysWOW64"));
        }
        push_unique_path(&mut search_dirs, system.join("System32"));
        push_unique_path(&mut search_dirs, system.join("System"));
        push_unique_path(&mut search_dirs, system);
    }
    let api_sets = load_api_set_map();
    let root_id = resolved_module_id(&root_path);
    let mut modules = vec![PeModule {
        id: root_id.clone(),
        name: root_path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned(),
        path: Some(root_path.display().to_string()),
        architecture: Some(root.architecture.clone()),
        depth: 0,
        parent: None,
        parent_id: None,
        resolution: "root".into(),
        imports: Vec::new(),
        missing_symbols: Vec::new(),
        forwarded_to: root.forwarders.clone(),
    }];
    let mut seen = HashMap::new();
    seen.insert(path_key(&root_path), 0usize);
    let mut module_ids = HashSet::from([root_id]);
    let mut parsed = HashMap::new();
    parsed.insert(path_key(&root_path), root.clone());
    let root_architecture = root.architecture.clone();
    let mut edges = Vec::new();
    let mut module_limit_noted = false;
    let mut queue = vec![(root_path.clone(), root, 0usize)];
    let mut notes = vec![
        "结果来自 PE 静态导入表与所选搜索目录；程序运行时的 LoadLibrary、环境修改和自定义加载标志无法从文件本身完全推断。".to_string(),
        "系统 API Set 依据当前 Windows System32\\apisetschema.dll；清单支持限于可发现的私有外置 manifest。".to_string(),
        "解析顺序为入口文件目录、manifest 私有目录、所选工作目录、附加搜索目录和 Windows 系统目录；这不等同于目标进程的完整 DLL Loader 搜索顺序。".to_string(),
        "具名导入按导出名称核对，序号导入按 PE 导出序号核对。CLR AssemblyRef 是托管程序集的静态引用，不代表运行时一定加载。".to_string(),
    ];

    let max_depth = request.max_depth.clamp(1, MAX_DEPTH);
    while let Some((parent_path, parent_pe, depth)) = queue.pop() {
        // Deeper modules are expanded on demand unless full recursion was requested.
        if depth >= max_depth {
            continue;
        }
        let parent_name = parent_path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned();
        let parent_id = resolved_module_id(&parent_path);
        let parent_index = *seen.get(&path_key(&parent_path)).unwrap_or(&0);
        let mut imports_by_library: HashMap<(String, String), Vec<String>> = HashMap::new();
        for import in &parent_pe.imports {
            if let Some(symbol) = &import.symbol {
                imports_by_library
                    .entry((import.library.clone(), import.kind.clone()))
                    .or_default()
                    .push(symbol.clone());
            } else if let Some(ordinal) = import.ordinal {
                imports_by_library
                    .entry((import.library.clone(), import.kind.clone()))
                    .or_default()
                    .push(format!("@ordinal:{ordinal}"));
            } else {
                imports_by_library
                    .entry((import.library.clone(), import.kind.clone()))
                    .or_default();
            }
        }
        for forwarded in &parent_pe.forwarders {
            imports_by_library
                .entry((forwarded.clone(), "forwarder".into()))
                .or_default();
        }
        let mut import_keys: Vec<_> = imports_by_library.keys().cloned().collect();
        import_keys.sort_by_key(|(name, kind)| (name.to_ascii_lowercase(), kind.clone()));
        let mut import_names: Vec<_> = import_keys.iter().map(|(name, _)| name.clone()).collect();
        import_names.sort_by_key(|name| name.to_ascii_lowercase());
        import_names.dedup_by(|left, right| left.eq_ignore_ascii_case(right));
        modules[parent_index].imports = import_names.clone();
        for (library, kind) in import_keys {
            let depth_next = depth + 1;
            if depth_next > MAX_DEPTH {
                notes.push(format!(
                    "达到递归深度上限 {MAX_DEPTH}，未继续展开 {library}。"
                ));
                continue;
            }
            let import_symbols = imports_by_library
                .get(&(library.clone(), kind.clone()))
                .cloned()
                .unwrap_or_default();
            let api_host = api_sets.resolve(&library, &parent_name);
            let lookup_names = api_host.as_ref().map_or_else(
                || vec![library.clone()],
                |host| vec![host.clone(), library.clone()],
            );
            let found = lookup_names
                .iter()
                .find_map(|name| resolve_module(name, &search_dirs));
            let Some(path) = found else {
                let resolution = if api_host.is_some() {
                    "api-set-host-missing"
                } else {
                    "missing"
                };
                let target_id = missing_module_id(&library);
                if !module_ids.contains(&target_id) && module_ids.len() >= MAX_MODULES {
                    if !module_limit_noted {
                        notes.push(format!(
                            "达到依赖节点上限 {MAX_MODULES}，后续模块未继续展开。"
                        ));
                        module_limit_noted = true;
                    }
                    continue;
                }
                module_ids.insert(target_id.clone());
                modules.push(PeModule {
                    id: target_id.clone(),
                    name: library.clone(),
                    path: None,
                    architecture: None,
                    depth: depth_next,
                    parent: Some(parent_name.clone()),
                    parent_id: Some(parent_id.clone()),
                    resolution: resolution.into(),
                    imports: Vec::new(),
                    missing_symbols: display_import_symbols(&import_symbols),
                    forwarded_to: Vec::new(),
                });
                edges.push(dependency_edge(
                    &parent_id,
                    &target_id,
                    &library,
                    &kind,
                    api_host.as_deref(),
                    resolution,
                    display_import_symbols(&import_symbols),
                ));
                continue;
            };
            let key = path_key(&path);
            let parsed_pe = if let Some(existing) = parsed.get(&key) {
                existing.clone()
            } else {
                match parse_pe(&path, false) {
                    Ok(value) => {
                        parsed.insert(key.clone(), value.clone());
                        value
                    }
                    Err(_) => {
                        let target_id = resolved_module_id(&path);
                        if !module_ids.contains(&target_id) && module_ids.len() >= MAX_MODULES {
                            if !module_limit_noted {
                                notes.push(format!(
                                    "达到依赖节点上限 {MAX_MODULES}，后续模块未继续展开。"
                                ));
                                module_limit_noted = true;
                            }
                            continue;
                        }
                        module_ids.insert(target_id.clone());
                        modules.push(PeModule {
                            id: target_id.clone(),
                            name: library.clone(),
                            path: Some(path.display().to_string()),
                            architecture: None,
                            depth: depth_next,
                            parent: Some(parent_name.clone()),
                            parent_id: Some(parent_id.clone()),
                            resolution: "invalid-pe".into(),
                            imports: Vec::new(),
                            missing_symbols: display_import_symbols(&import_symbols),
                            forwarded_to: Vec::new(),
                        });
                        edges.push(dependency_edge(
                            &parent_id,
                            &target_id,
                            &library,
                            &kind,
                            path.file_name().and_then(|name| name.to_str()),
                            "invalid-pe",
                            display_import_symbols(&import_symbols),
                        ));
                        continue;
                    }
                }
            };
            let mismatch = parsed_pe.architecture != parent_pe.architecture;
            let missing_symbols = import_symbols
                .into_iter()
                .filter(|name| {
                    if let Some(ordinal) = name.strip_prefix("@ordinal:") {
                        ordinal
                            .parse::<u32>()
                            .map_or(true, |value| !parsed_pe.export_ordinals.contains(&value))
                    } else {
                        !parsed_pe.exports.contains(name)
                    }
                })
                .map(|name| display_import_symbol(&name))
                .collect::<Vec<_>>();
            let forwarded_to = parsed_pe.forwarders.clone();
            let resolution = if mismatch {
                "architecture-mismatch"
            } else if !missing_symbols.is_empty() {
                "missing-symbols"
            } else if seen.contains_key(&key) {
                "resolved-cycle-or-shared"
            } else {
                "resolved"
            };
            let target_id = resolved_module_id(&path);
            if !module_ids.contains(&target_id) && module_ids.len() >= MAX_MODULES {
                if !module_limit_noted {
                    notes.push(format!(
                        "达到依赖节点上限 {MAX_MODULES}，后续模块未继续展开。"
                    ));
                    module_limit_noted = true;
                }
                continue;
            }
            module_ids.insert(target_id.clone());
            let index = modules.len();
            modules.push(PeModule {
                id: target_id.clone(),
                name: library.clone(),
                path: Some(path.display().to_string()),
                architecture: Some(parsed_pe.architecture.clone()),
                depth: depth_next,
                parent: Some(parent_name.clone()),
                parent_id: Some(parent_id.clone()),
                resolution: resolution.into(),
                imports: parsed_pe
                    .imports
                    .iter()
                    .map(|i| i.library.clone())
                    .collect(),
                missing_symbols,
                forwarded_to,
            });
            edges.push(dependency_edge(
                &parent_id,
                &target_id,
                &library,
                &kind,
                path.file_name().and_then(|name| name.to_str()),
                resolution,
                modules[index].missing_symbols.clone(),
            ));
            if let std::collections::hash_map::Entry::Vacant(e) = seen.entry(key) {
                e.insert(index);
                queue.push((path, parsed_pe, depth_next));
            }
        }
    }

    let modules = deduplicate_modules(modules);
    let edges = deduplicate_edges(edges);
    let missing_count = modules
        .iter()
        .filter(|m| {
            m.resolution == "missing"
                || m.resolution == "api-set-host-missing"
                || m.resolution == "invalid-pe"
        })
        .count();
    let architecture_mismatch_count = modules
        .iter()
        .filter(|m| m.resolution == "architecture-mismatch")
        .count();
    let unresolved_symbol_count: usize = modules.iter().map(|m| m.missing_symbols.len()).sum();
    let resolved_count = modules
        .len()
        .saturating_sub(missing_count + architecture_mismatch_count);
    if api_sets.0.is_empty() {
        notes.push("未能读取 API Set 映射；api-/ext- 虚拟 DLL 可能显示为未解析。".into());
    }
    Ok(PeDependencyReport {
        root_path: root_path.display().to_string(),
        architecture: root_architecture,
        image,
        summary: PeSummary {
            module_count: modules.len(),
            resolved_count,
            missing_count,
            architecture_mismatch_count,
            unresolved_symbol_count,
        },
        modules,
        edges,
        notes,
    })
}

fn resolved_module_id(path: &Path) -> String {
    format!("file:{}", path_key(path))
}

fn missing_module_id(name: &str) -> String {
    format!("missing:{}", name.trim().to_ascii_lowercase())
}

fn dependency_edge(
    source_id: &str,
    target_id: &str,
    library: &str,
    kind: &str,
    resolved_as: Option<&str>,
    resolution: &str,
    mut missing_symbols: Vec<String>,
) -> PeDependencyEdge {
    missing_symbols.sort();
    missing_symbols.dedup();
    PeDependencyEdge {
        id: format!(
            "{source_id}>{target_id}:{}:{}",
            kind.to_ascii_lowercase(),
            library.to_ascii_lowercase()
        ),
        source_id: source_id.to_string(),
        target_id: target_id.to_string(),
        library: library.to_string(),
        resolved_as: resolved_as.map(str::to_string),
        kind: kind.to_string(),
        resolution: resolution.to_string(),
        missing_symbols,
    }
}

fn display_import_symbol(symbol: &str) -> String {
    symbol
        .strip_prefix("@ordinal:")
        .map(|ordinal| format!("序号 #{ordinal}"))
        .unwrap_or_else(|| symbol.to_string())
}

fn display_import_symbols(symbols: &[String]) -> Vec<String> {
    symbols
        .iter()
        .map(|symbol| display_import_symbol(symbol))
        .collect()
}

fn deduplicate_edges(edges: Vec<PeDependencyEdge>) -> Vec<PeDependencyEdge> {
    let mut by_id: HashMap<String, PeDependencyEdge> = HashMap::new();
    for mut edge in edges {
        if let Some(existing) = by_id.get_mut(&edge.id) {
            existing.missing_symbols.append(&mut edge.missing_symbols);
            existing.missing_symbols.sort();
            existing.missing_symbols.dedup();
            if resolution_rank(&edge.resolution) > resolution_rank(&existing.resolution) {
                existing.resolution = edge.resolution;
            }
        } else {
            by_id.insert(edge.id.clone(), edge);
        }
    }
    let mut edges: Vec<_> = by_id.into_values().collect();
    edges.sort_by(|left, right| left.id.cmp(&right.id));
    edges
}

fn deduplicate_modules(modules: Vec<PeModule>) -> Vec<PeModule> {
    let mut indices = HashMap::new();
    let mut unique: Vec<PeModule> = Vec::new();
    for mut module in modules {
        if let Some(index) = indices.get(&module.id).copied() {
            let existing: &mut PeModule = &mut unique[index];
            existing.depth = existing.depth.min(module.depth);
            existing.imports.append(&mut module.imports);
            existing
                .imports
                .sort_by_key(|name| name.to_ascii_lowercase());
            existing
                .imports
                .dedup_by(|left, right| left.eq_ignore_ascii_case(right));
            existing.missing_symbols.append(&mut module.missing_symbols);
            existing.missing_symbols.sort();
            existing.missing_symbols.dedup();
            existing.forwarded_to.append(&mut module.forwarded_to);
            existing
                .forwarded_to
                .sort_by_key(|name| name.to_ascii_lowercase());
            existing
                .forwarded_to
                .dedup_by(|left, right| left.eq_ignore_ascii_case(right));
            if existing.resolution != "root"
                && resolution_rank(&module.resolution) > resolution_rank(&existing.resolution)
            {
                existing.resolution = module.resolution;
            }
        } else {
            indices.insert(module.id.clone(), unique.len());
            module.imports.sort_by_key(|name| name.to_ascii_lowercase());
            module
                .imports
                .dedup_by(|left, right| left.eq_ignore_ascii_case(right));
            module.missing_symbols.sort();
            module.missing_symbols.dedup();
            module
                .forwarded_to
                .sort_by_key(|name| name.to_ascii_lowercase());
            module
                .forwarded_to
                .dedup_by(|left, right| left.eq_ignore_ascii_case(right));
            unique.push(module);
        }
    }
    unique
}

fn resolution_rank(resolution: &str) -> u8 {
    match resolution {
        "root" => 0,
        "resolved" => 1,
        "resolved-cycle-or-shared" => 2,
        "missing-symbols" => 3,
        "architecture-mismatch" => 4,
        "missing" | "api-set-host-missing" => 5,
        "invalid-pe" => 6,
        _ => 0,
    }
}

fn canonical_file(path: &str) -> Result<PathBuf, String> {
    let input = Path::new(path);
    if !input.is_absolute() {
        return Err("PE 文件路径必须是绝对路径。".into());
    }
    let path = input
        .canonicalize()
        .map_err(|e| format!("无法访问文件: {e}"))?;
    if !path.is_file() {
        return Err("所选路径不是文件。".into());
    }
    Ok(path)
}

fn parse_pe(path: &Path, include_details: bool) -> Result<ParsedPe, String> {
    let metadata = fs::metadata(path).map_err(|e| format!("读取 PE 元数据失败: {e}"))?;
    if metadata.len() > MAX_IMAGE_BYTES {
        return Err(format!(
            "文件超过分析上限 {} MiB。",
            MAX_IMAGE_BYTES / 1024 / 1024
        ));
    }
    let data = fs::read(path).map_err(|e| format!("读取 PE 文件失败: {e}"))?;
    let file = object::File::parse(data.as_slice()).map_err(|e| format!("PE 解析失败: {e}"))?;
    if file.format() != object::BinaryFormat::Pe {
        return Err("所选文件不是 Windows PE 可执行文件或 DLL。".into());
    }
    let architecture = match file.architecture() {
        object::Architecture::I386 => "x86",
        object::Architecture::X86_64 => "x64",
        object::Architecture::Aarch64 => "ARM64",
        other => return Err(format!("暂不支持该 PE 架构: {other:?}")),
    }
    .to_string();
    let file_kind = format!("{:?}", file.kind());
    let image_base = file.relative_address_base();
    let entry_point = file.entry().saturating_sub(image_base);
    let (subsystem, subsystem_version, checksum) = read_optional_header_summary(&data);
    let clr = parse_clr_metadata(&data);
    let sections = if include_details {
        file.sections()
            .map(|section| {
                let (file_offset, raw_size) = section.file_range().unwrap_or((0, 0));
                PeSection {
                    name: section.name().unwrap_or("<unnamed>").to_string(),
                    address: section.address(),
                    size: section.size(),
                    file_offset,
                    raw_size,
                    kind: format!("{:?}", section.kind()),
                }
            })
            .collect()
    } else {
        Vec::new()
    };
    let virtual_size = if include_details {
        file.sections().map(|section| section.size()).sum()
    } else {
        0
    };
    let import_hints = read_import_hints(&data);
    let mut imports = file
        .imports()
        .map_err(|e| format!("读取导入表失败: {e}"))?
        .into_iter()
        .take(MAX_IMPORTS_PER_IMAGE)
        .map(|item| {
            let name = String::from_utf8_lossy(item.name())
                .trim_end_matches('\0')
                .to_string();
            let ordinal = name
                .strip_prefix('#')
                .and_then(|value| value.parse::<u16>().ok());
            let hint = import_hints
                .get(&(
                    String::from_utf8_lossy(item.library()).to_ascii_lowercase(),
                    name.to_ascii_lowercase(),
                ))
                .copied();
            let symbol = (!name.is_empty() && !is_ordinal_name(&name)).then_some(name);
            let demangled_name = symbol.as_deref().and_then(demangle_symbol);
            Ok(PeImport {
                library: String::from_utf8_lossy(item.library())
                    .trim_end_matches('\0')
                    .to_string(),
                symbol,
                ordinal,
                hint,
                demangled_name,
                kind: "import".into(),
            })
        })
        .collect::<Result<Vec<_>, String>>()?;
    imports.extend(read_delay_imports(&data));
    let export_table = if architecture == "x86" {
        PeFile32::parse(data.as_slice())
            .map_err(|e| format!("读取 PE 导出表失败: {e}"))?
            .export_table()
    } else {
        PeFile64::parse(data.as_slice())
            .map_err(|e| format!("读取 PE 导出表失败: {e}"))?
            .export_table()
    }
    .map_err(|e| format!("读取 PE 导出表失败: {e}"))?;
    let mut exports = HashSet::new();
    let mut export_ordinals = HashSet::new();
    let mut export_details = Vec::new();
    let mut forwarders = Vec::new();
    if let Some(export_table) = export_table {
        for export in export_table
            .exports()
            .map_err(|e| format!("解析 PE 导出表失败: {e}"))?
        {
            export_ordinals.insert(export.ordinal);
            let name = export
                .name
                .map(|name| String::from_utf8_lossy(name).into_owned());
            if let Some(name) = &name {
                if !name.is_empty() {
                    exports.insert(name.clone());
                }
            }
            let (address_rva, forwarded_to) = match export.target {
                ExportTarget::ForwardByOrdinal(library, ordinal) => {
                    let library = String::from_utf8_lossy(library).into_owned();
                    forwarders.push(library.clone());
                    (None, Some(format!("{library}.#{ordinal}")))
                }
                ExportTarget::ForwardByName(library, target_name) => {
                    let library = String::from_utf8_lossy(library).into_owned();
                    forwarders.push(library.clone());
                    let target_name = String::from_utf8_lossy(target_name).into_owned();
                    (None, Some(format!("{library}.{target_name}")))
                }
                ExportTarget::Address(address) => (Some(address), None),
            };
            if include_details {
                let target_kind = if forwarded_to.is_some() {
                    "转发导出".to_string()
                } else if let Some(address) = address_rva {
                    let section = sections.iter().find(|section| {
                        let start = section.address;
                        let end = start.saturating_add(section.size);
                        u64::from(address) >= start && u64::from(address) < end
                    });
                    match section.map(|section| section.kind.as_str()) {
                        Some("Text") => "代码节（函数候选）".to_string(),
                        Some("Data" | "ReadOnlyData" | "UninitializedData") => "数据节".to_string(),
                        Some(kind) => format!("{kind} 节"),
                        None => "节区外地址".to_string(),
                    }
                } else {
                    "未知".to_string()
                };
                export_details.push(PeExport {
                    ordinal: export.ordinal,
                    demangled_name: name.as_deref().and_then(demangle_symbol),
                    name,
                    address_rva,
                    forwarded_to,
                    target_kind,
                });
            }
        }
    }
    forwarders.sort();
    forwarders.dedup();
    export_details.sort_by_key(|left| left.ordinal);
    Ok(ParsedPe {
        architecture,
        file_size: metadata.len(),
        file_kind,
        image_base,
        entry_point,
        virtual_size,
        subsystem,
        subsystem_version,
        checksum,
        is_managed: clr.is_managed,
        managed_metadata_version: clr.metadata_version,
        assembly_references: clr.assembly_references,
        managed_metadata_error: clr.error,
        imports,
        exports,
        export_ordinals,
        export_details,
        sections,
        forwarders,
    })
}

fn resolve_module(name: &str, directories: &[PathBuf]) -> Option<PathBuf> {
    if Path::new(name).components().count() > 1 {
        return None;
    }
    let mut candidates = vec![name.to_string()];
    if Path::new(name).extension().is_none() {
        candidates.push(format!("{name}.dll"));
    }
    candidates
        .into_iter()
        .flat_map(|candidate| directories.iter().map(move |dir| dir.join(&candidate)))
        .find(|path| path.is_file())
        .and_then(|p| p.canonicalize().ok())
}

fn push_unique_path(paths: &mut Vec<PathBuf>, path: PathBuf) {
    if path.is_dir()
        && !paths.iter().any(|p| {
            p.to_string_lossy()
                .eq_ignore_ascii_case(&path.to_string_lossy())
        })
    {
        paths.push(path);
    }
}

fn path_key(path: &Path) -> String {
    path.to_string_lossy().to_lowercase()
}

fn is_ordinal_name(name: &str) -> bool {
    name.strip_prefix('#')
        .is_some_and(|ordinal| !ordinal.is_empty() && ordinal.bytes().all(|b| b.is_ascii_digit()))
}

#[derive(Default)]
struct ApiSetMap(HashMap<String, Vec<(String, String)>>);

impl ApiSetMap {
    fn resolve(&self, contract: &str, importer: &str) -> Option<String> {
        let key = contract
            .to_ascii_lowercase()
            .trim_end_matches(".dll")
            .to_string();
        let values = self.0.get(&key)?;
        values
            .iter()
            .find(|(alias, _)| alias.eq_ignore_ascii_case(importer))
            .or_else(|| values.iter().find(|(alias, _)| alias.is_empty()))
            .map(|(_, host)| host.clone())
    }
}

fn load_api_set_map() -> ApiSetMap {
    let Some(windows) = std::env::var_os("SystemRoot").map(PathBuf::from) else {
        return ApiSetMap::default();
    };
    let path = windows.join("System32").join("apisetschema.dll");
    let Ok(data) = fs::read(path) else {
        return ApiSetMap::default();
    };
    let Ok(file) = object::File::parse(data.as_slice()) else {
        return ApiSetMap::default();
    };
    let Some(section) = file.section_by_name(".apiset") else {
        return ApiSetMap::default();
    };
    let Ok(schema) = section.data() else {
        return ApiSetMap::default();
    };
    parse_api_set_v6(schema).unwrap_or_default()
}

fn parse_api_set_v6(bytes: &[u8]) -> Option<ApiSetMap> {
    let version = u32_at(bytes, 0)?;
    if version != 6 {
        return None;
    }
    let size = u32_at(bytes, 4)? as usize;
    let count = u32_at(bytes, 12)? as usize;
    let entry_offset = u32_at(bytes, 16)? as usize;
    if size > bytes.len()
        || count > 65_536
        || entry_offset.checked_add(count.checked_mul(24)?)? > size
    {
        return None;
    }
    let mut map = ApiSetMap::default();
    for i in 0..count {
        let base = entry_offset + i * 24;
        let name_off = u32_at(bytes, base + 4)? as usize;
        let name_len = u32_at(bytes, base + 8)? as usize;
        let values_off = u32_at(bytes, base + 16)? as usize;
        let values_count = u32_at(bytes, base + 20)? as usize;
        if values_count > 256 || values_off.checked_add(values_count.checked_mul(20)?)? > size {
            continue;
        }
        let bounded = &bytes[..size];
        let name = read_utf16(bounded, name_off, name_len)?.to_ascii_lowercase();
        let mut values = Vec::new();
        for j in 0..values_count {
            let value = values_off + j * 20;
            let alias_off = u32_at(bytes, value + 4)? as usize;
            let alias_len = u32_at(bytes, value + 8)? as usize;
            let host_off = u32_at(bytes, value + 12)? as usize;
            let host_len = u32_at(bytes, value + 16)? as usize;
            let alias = if alias_len == 0 {
                String::new()
            } else {
                read_utf16(bounded, alias_off, alias_len)?
            };
            let host = read_utf16(bounded, host_off, host_len)?;
            if !host.is_empty() {
                values.push((alias, host));
            }
        }
        if !name.is_empty() && !values.is_empty() {
            map.0
                .insert(name.trim_end_matches(".dll").to_string(), values);
        }
    }
    Some(map)
}

fn u32_at(bytes: &[u8], offset: usize) -> Option<u32> {
    Some(u32::from_le_bytes(
        bytes.get(offset..offset.checked_add(4)?)?.try_into().ok()?,
    ))
}

#[derive(Default)]
struct ClrMetadataInfo {
    is_managed: bool,
    metadata_version: Option<String>,
    assembly_references: Vec<PeAssemblyReference>,
    error: Option<String>,
}

fn parse_clr_metadata(bytes: &[u8]) -> ClrMetadataInfo {
    match clr_metadata_slice(bytes) {
        Ok(Some(metadata)) => match parse_cli_metadata_root(metadata) {
            Ok((version, assembly_references)) => ClrMetadataInfo {
                is_managed: true,
                metadata_version: Some(version),
                assembly_references,
                error: None,
            },
            Err(error) => ClrMetadataInfo {
                is_managed: true,
                error: Some(error),
                ..ClrMetadataInfo::default()
            },
        },
        Ok(None) => ClrMetadataInfo::default(),
        Err(error) => ClrMetadataInfo {
            is_managed: true,
            error: Some(error),
            ..ClrMetadataInfo::default()
        },
    }
}

fn clr_metadata_slice(bytes: &[u8]) -> Result<Option<&[u8]>, String> {
    let pe_offset = u32_at(bytes, 0x3c).ok_or("PE 头偏移无效")? as usize;
    if bytes.get(pe_offset..pe_offset.saturating_add(4)) != Some(b"PE\0\0") {
        return Err("CLR 元数据解析失败：PE 签名无效。".into());
    }
    let coff_offset = pe_offset + 4;
    let section_count = u16_at(bytes, coff_offset + 2).ok_or("COFF 节区数量无效")? as usize;
    let optional_size = u16_at(bytes, coff_offset + 16).ok_or("PE 可选头长度无效")? as usize;
    let optional_offset = coff_offset + 20;
    let magic = u16_at(bytes, optional_offset).ok_or("PE 可选头缺失")?;
    let (directory_offset, directory_count_offset) = match magic {
        0x10b => (optional_offset + 96, optional_offset + 92),
        0x20b => (optional_offset + 112, optional_offset + 108),
        _ => return Ok(None),
    };
    let optional_end = optional_offset.saturating_add(optional_size);
    if directory_count_offset + 4 > optional_end {
        return Err("CLR 元数据解析失败：PE 数据目录表被截断。".into());
    }
    let directory_count = u32_at(bytes, directory_count_offset).ok_or("PE 数据目录数量无效")?;
    if directory_count <= 14 {
        return Ok(None);
    }
    let clr_directory = directory_offset + 14 * 8;
    if clr_directory + 8 > optional_end {
        return Err("CLR 元数据解析失败：COM 描述符目录缺失。".into());
    }
    let clr_rva = u32_at(bytes, clr_directory).ok_or("COM 描述符 RVA 无效")?;
    let clr_size = u32_at(bytes, clr_directory + 4).ok_or("COM 描述符大小无效")? as usize;
    if clr_rva == 0 || clr_size == 0 {
        return Ok(None);
    }
    let clr_header_offset = pe_rva_to_offset(
        bytes,
        optional_offset,
        optional_size,
        section_count,
        clr_rva,
    )?;
    let clr_header = bytes
        .get(clr_header_offset..clr_header_offset.saturating_add(clr_size.min(72)))
        .ok_or("CLR 元数据解析失败：COM 描述符被截断。")?;
    if clr_header.len() < 16 || u32_at(clr_header, 0).unwrap_or(0) < 16 {
        return Err("CLR 元数据解析失败：COM 描述符长度无效。".into());
    }
    let metadata_rva = u32_at(clr_header, 8).ok_or("CLR 元数据 RVA 无效")?;
    let metadata_size = u32_at(clr_header, 12).ok_or("CLR 元数据大小无效")? as usize;
    if metadata_rva == 0 || metadata_size == 0 {
        return Err("CLR 元数据解析失败：元数据目录为空。".into());
    }
    let metadata_offset = pe_rva_to_offset(
        bytes,
        optional_offset,
        optional_size,
        section_count,
        metadata_rva,
    )?;
    let metadata_end = metadata_offset
        .checked_add(metadata_size)
        .ok_or("CLR 元数据解析失败：元数据范围溢出。")?;
    bytes
        .get(metadata_offset..metadata_end)
        .map(Some)
        .ok_or_else(|| "CLR 元数据解析失败：元数据超出文件范围。".into())
}

fn pe_rva_to_offset(
    bytes: &[u8],
    optional_offset: usize,
    optional_size: usize,
    section_count: usize,
    rva: u32,
) -> Result<usize, String> {
    let section_table = optional_offset
        .checked_add(optional_size)
        .ok_or("PE 节区表偏移溢出")?;
    for index in 0..section_count {
        let header = section_table
            .checked_add(index.checked_mul(40).ok_or("PE 节区偏移溢出")?)
            .ok_or("PE 节区偏移溢出")?;
        let virtual_size = u32_at(bytes, header + 8).ok_or("PE 节区头被截断")?;
        let virtual_address = u32_at(bytes, header + 12).ok_or("PE 节区头被截断")?;
        let raw_size = u32_at(bytes, header + 16).ok_or("PE 节区头被截断")?;
        let raw_offset = u32_at(bytes, header + 20).ok_or("PE 节区头被截断")?;
        let span = virtual_size.max(raw_size);
        if rva < virtual_address || rva.saturating_sub(virtual_address) >= span {
            continue;
        }
        let delta = rva - virtual_address;
        if delta >= raw_size {
            return Err("CLR 元数据位于未写入文件的 PE 节区范围。".into());
        }
        return (raw_offset as usize)
            .checked_add(delta as usize)
            .ok_or_else(|| "PE RVA 转文件偏移溢出。".into());
    }
    Err("CLR 元数据 RVA 未映射到任何 PE 节区。".into())
}

fn parse_cli_metadata_root(metadata: &[u8]) -> Result<(String, Vec<PeAssemblyReference>), String> {
    if u32_at(metadata, 0) != Some(0x424a_5342) {
        return Err("CLR 元数据签名不是 BSJB。".into());
    }
    let version_size = u32_at(metadata, 12).ok_or("CLR 元数据版本长度缺失")? as usize;
    if version_size > MAX_CLR_METADATA_STRING_BYTES {
        return Err("CLR 元数据版本字符串超过安全上限。".into());
    }
    let version_start = 16usize;
    let version_end = version_start
        .checked_add(version_size)
        .ok_or("CLR 元数据版本范围溢出")?;
    let version_bytes = metadata
        .get(version_start..version_end)
        .ok_or("CLR 元数据版本字符串被截断")?;
    let version = String::from_utf8_lossy(version_bytes)
        .trim_end_matches('\0')
        .trim()
        .to_string();
    let mut cursor = version_end.checked_add(3).ok_or("CLR 元数据偏移溢出")? & !3;
    let stream_count = u16_at(metadata, cursor + 2).ok_or("CLR 元数据流数量缺失")? as usize;
    cursor += 4;
    let mut tables_stream = None;
    let mut strings_stream = None;
    let mut blobs_stream = None;
    for _ in 0..stream_count {
        let relative_offset = u32_at(metadata, cursor).ok_or("CLR 元数据流偏移缺失")? as usize;
        let size = u32_at(metadata, cursor + 4).ok_or("CLR 元数据流长度缺失")? as usize;
        let name_start = cursor.checked_add(8).ok_or("CLR 元数据流名偏移溢出")?;
        let name_area = metadata
            .get(name_start..name_start.saturating_add(32).min(metadata.len()))
            .ok_or("CLR 元数据流名被截断")?;
        let name_end = name_area
            .iter()
            .position(|byte| *byte == 0)
            .ok_or("CLR 元数据流名没有终止符")?;
        let name =
            std::str::from_utf8(&name_area[..name_end]).map_err(|_| "CLR 元数据流名不是 UTF-8")?;
        let stream_end = relative_offset
            .checked_add(size)
            .ok_or("CLR 元数据流范围溢出")?;
        let stream = metadata
            .get(relative_offset..stream_end)
            .ok_or_else(|| format!("CLR 元数据流 {name} 超出元数据范围。"))?;
        match name {
            "#~" | "#-" => tables_stream = Some(stream),
            "#Strings" => strings_stream = Some(stream),
            "#Blob" => blobs_stream = Some(stream),
            _ => {}
        }
        cursor = name_start
            .checked_add(name_end + 1)
            .and_then(|value| value.checked_add(3))
            .ok_or("CLR 元数据流表偏移溢出")?
            & !3;
    }
    let tables = tables_stream.ok_or("CLR 元数据缺少 #~ 或 #- 表流")?;
    let strings = strings_stream.ok_or("CLR 元数据缺少 #Strings 堆")?;
    let blobs = blobs_stream.ok_or("CLR 元数据缺少 #Blob 堆")?;
    let assembly_references = parse_assembly_ref_table(tables, strings, blobs)?;
    Ok((version, assembly_references))
}

fn parse_assembly_ref_table(
    tables: &[u8],
    strings: &[u8],
    blobs: &[u8],
) -> Result<Vec<PeAssemblyReference>, String> {
    if tables.len() < 24 {
        return Err("CLR 元数据表头被截断。".into());
    }
    let heap_sizes = tables[6];
    let valid = u64_at(tables, 8).ok_or("CLR 元数据有效表位图缺失")?;
    let mut row_counts = [0u32; 64];
    let mut cursor = 24usize;
    for (table, row_count) in row_counts.iter_mut().enumerate() {
        if valid & (1u64 << table) != 0 {
            *row_count = u32_at(tables, cursor).ok_or("CLR 元数据表行数被截断")?;
            cursor += 4;
        }
    }
    if heap_sizes & 0x40 != 0 {
        cursor = cursor.checked_add(4).ok_or("CLR 元数据扩展表头偏移溢出")?;
    }
    let assembly_ref_count = row_counts[35] as usize;
    if assembly_ref_count > MAX_CLR_ASSEMBLY_REFS {
        return Err(format!(
            "CLR AssemblyRef 项超过 {MAX_CLR_ASSEMBLY_REFS} 条安全上限。"
        ));
    }
    for table in 0..35 {
        let row_size = metadata_table_row_size(table, &row_counts, heap_sizes)
            .ok_or_else(|| format!("不支持计算 CLR 元数据表 {table} 的行长度。"))?;
        cursor = cursor
            .checked_add(
                row_size
                    .checked_mul(row_counts[table] as usize)
                    .ok_or("CLR 元数据表长度溢出")?,
            )
            .ok_or("CLR 元数据表偏移溢出")?;
    }
    let row_size = metadata_table_row_size(35, &row_counts, heap_sizes)
        .ok_or("CLR AssemblyRef 表行长度无法计算")?;
    let table_end = cursor
        .checked_add(
            row_size
                .checked_mul(assembly_ref_count)
                .ok_or("CLR AssemblyRef 表长度溢出")?,
        )
        .ok_or("CLR AssemblyRef 表偏移溢出")?;
    if table_end > tables.len() {
        return Err("CLR AssemblyRef 表超出元数据范围。".into());
    }
    let string_width = if heap_sizes & 0x01 != 0 { 4 } else { 2 };
    let blob_width = if heap_sizes & 0x04 != 0 { 4 } else { 2 };
    let mut references = Vec::with_capacity(assembly_ref_count);
    for _ in 0..assembly_ref_count {
        let major = u16_at(tables, cursor).ok_or("AssemblyRef 版本字段被截断")?;
        let minor = u16_at(tables, cursor + 2).ok_or("AssemblyRef 版本字段被截断")?;
        let build = u16_at(tables, cursor + 4).ok_or("AssemblyRef 版本字段被截断")?;
        let revision = u16_at(tables, cursor + 6).ok_or("AssemblyRef 版本字段被截断")?;
        let flags = u32_at(tables, cursor + 8).ok_or("AssemblyRef 标志字段被截断")?;
        cursor += 12;
        let public_key_index = read_heap_index(tables, &mut cursor, blob_width)?;
        let name_index = read_heap_index(tables, &mut cursor, string_width)?;
        let culture_index = read_heap_index(tables, &mut cursor, string_width)?;
        let _hash_index = read_heap_index(tables, &mut cursor, blob_width)?;
        let name = read_metadata_string(strings, name_index)?;
        if name.is_empty() {
            return Err("AssemblyRef 名称为空。".into());
        }
        let culture = read_metadata_string(strings, culture_index)?;
        let public_key_or_token = read_metadata_blob(blobs, public_key_index)?
            .filter(|blob| !blob.is_empty())
            .map(|blob| {
                if blob.len() > MAX_CLR_PUBLIC_KEY_BYTES {
                    return Err(format!(
                        "CLR AssemblyRef 公钥数据超过 {MAX_CLR_PUBLIC_KEY_BYTES} 字节上限。"
                    ));
                }
                Ok(blob
                    .iter()
                    .map(|byte| format!("{byte:02X}"))
                    .collect::<String>())
            })
            .transpose()?;
        references.push(PeAssemblyReference {
            name,
            version: format!("{major}.{minor}.{build}.{revision}"),
            culture: (!culture.is_empty()).then_some(culture),
            public_key_or_token,
            flags,
        });
    }
    references.sort_by_key(|reference| {
        (
            reference.name.to_ascii_lowercase(),
            reference.version.clone(),
            reference.culture.clone(),
        )
    });
    references.dedup_by(|left, right| {
        left.name.eq_ignore_ascii_case(&right.name)
            && left.version == right.version
            && left.culture == right.culture
            && left.public_key_or_token == right.public_key_or_token
    });
    Ok(references)
}

fn metadata_table_row_size(table: usize, rows: &[u32; 64], heap_sizes: u8) -> Option<usize> {
    let string = if heap_sizes & 0x01 != 0 { 4 } else { 2 };
    let guid = if heap_sizes & 0x02 != 0 { 4 } else { 2 };
    let blob = if heap_sizes & 0x04 != 0 { 4 } else { 2 };
    let index = |table: usize| if rows[table] < 65_536 { 2 } else { 4 };
    let coded = |tables: &[usize], tag_bits: u32| {
        let max_rows = tables.iter().map(|table| rows[*table]).max().unwrap_or(0);
        if max_rows < (1u32 << (16 - tag_bits)) {
            2
        } else {
            4
        }
    };
    let size = match table {
        0 => 2 + string + 3 * guid,
        1 => coded(&[0, 26, 35, 1], 2) + 2 * string,
        2 => 4 + 2 * string + coded(&[2, 1, 27], 2) + index(4) + index(6),
        3 => index(4),
        4 => 2 + string + blob,
        5 => index(6),
        6 => 8 + string + blob + index(8),
        7 => index(8),
        8 => 4 + string,
        9 => index(2) + coded(&[2, 1, 27], 2),
        10 => coded(&[2, 1, 26, 6, 27], 3) + string + blob,
        11 => 2 + coded(&[4, 8, 23], 2) + blob,
        12 => {
            coded(
                &[
                    6, 4, 1, 2, 8, 9, 10, 0, 14, 23, 20, 17, 26, 27, 32, 35, 38, 39, 40, 42, 44, 43,
                ],
                5,
            ) + coded(&[6, 10], 3)
                + blob
        }
        13 => coded(&[4, 8], 1) + blob,
        14 => 2 + coded(&[2, 6, 32], 2) + blob,
        15 => 6 + index(2),
        16 => 4 + index(4),
        17 => blob,
        18 => index(2) + index(20),
        19 => index(20),
        20 => 2 + string + coded(&[2, 1, 27], 2),
        21 => index(2) + index(23),
        22 => index(23),
        23 => 2 + string + blob,
        24 => 2 + index(6) + coded(&[20, 23], 1),
        25 => index(2) + 2 * coded(&[6, 10], 1),
        26 => string,
        27 => blob,
        28 => 2 + coded(&[4, 6], 1) + string + index(26),
        29 => 4 + index(4),
        30 => 8,
        31 => 4,
        32 => 16 + blob + 2 * string,
        33 => 4,
        34 => 12,
        35 => 12 + 2 * blob + 2 * string,
        _ => return None,
    };
    Some(size)
}

fn read_heap_index(bytes: &[u8], cursor: &mut usize, width: usize) -> Result<u32, String> {
    let index = if width == 2 {
        u16_at(bytes, *cursor).map(u32::from)
    } else {
        u32_at(bytes, *cursor)
    }
    .ok_or("CLR 元数据堆索引被截断")?;
    *cursor = cursor.checked_add(width).ok_or("CLR 元数据堆索引溢出")?;
    Ok(index)
}

fn read_metadata_string(heap: &[u8], index: u32) -> Result<String, String> {
    if index == 0 {
        return Ok(String::new());
    }
    let start = index as usize;
    let tail = heap.get(start..).ok_or("CLR 字符串堆索引超出范围")?;
    let end = tail
        .iter()
        .position(|byte| *byte == 0)
        .ok_or("CLR 字符串堆项目没有终止符")?;
    if end > MAX_CLR_METADATA_STRING_BYTES {
        return Err("CLR 元数据字符串超过安全上限。".into());
    }
    Ok(String::from_utf8_lossy(&tail[..end]).into_owned())
}

fn read_metadata_blob(heap: &[u8], index: u32) -> Result<Option<&[u8]>, String> {
    if index == 0 {
        return Ok(None);
    }
    let start = index as usize;
    let first = *heap.get(start).ok_or("CLR Blob 堆索引超出范围")?;
    let (length, prefix) = if first & 0x80 == 0 {
        (first as usize, 1usize)
    } else if first & 0xC0 == 0x80 {
        let second = *heap.get(start + 1).ok_or("CLR Blob 长度字段被截断")?;
        ((((first & 0x3F) as usize) << 8) | second as usize, 2)
    } else if first & 0xE0 == 0xC0 {
        let raw = heap
            .get(start..start.saturating_add(4))
            .ok_or("CLR Blob 长度字段被截断")?;
        (
            (((first & 0x1F) as usize) << 24)
                | ((raw[1] as usize) << 16)
                | ((raw[2] as usize) << 8)
                | raw[3] as usize,
            4,
        )
    } else {
        return Err("CLR Blob 长度编码无效。".into());
    };
    let data_start = start.checked_add(prefix).ok_or("CLR Blob 偏移溢出")?;
    let data_end = data_start.checked_add(length).ok_or("CLR Blob 范围溢出")?;
    heap.get(data_start..data_end)
        .map(Some)
        .ok_or_else(|| "CLR Blob 项目超出堆范围。".into())
}

fn read_optional_header_summary(bytes: &[u8]) -> (String, String, u32) {
    let Some(pe_offset) = u32_at(bytes, 0x3c).map(|value| value as usize) else {
        return ("未知".into(), "未知".into(), 0);
    };
    let optional = pe_offset.saturating_add(24);
    let subsystem = match u16_at(bytes, optional.saturating_add(68)).unwrap_or(0) {
        1 => "Native",
        2 => "Windows GUI",
        3 => "Windows Console",
        5 => "OS/2 Console",
        7 => "POSIX Console",
        9 => "Windows CE GUI",
        10 => "EFI Application",
        11 => "EFI Boot Service Driver",
        12 => "EFI Runtime Driver",
        13 => "EFI ROM",
        14 => "Xbox",
        16 => "Windows Boot Application",
        _ => "未知",
    }
    .to_string();
    let major = u16_at(bytes, optional.saturating_add(48)).unwrap_or(0);
    let minor = u16_at(bytes, optional.saturating_add(50)).unwrap_or(0);
    let version = if major == 0 && minor == 0 {
        "未知".into()
    } else {
        format!("{major}.{minor}")
    };
    let checksum = u32_at(bytes, optional.saturating_add(64)).unwrap_or(0);
    (subsystem, version, checksum)
}
fn read_utf16(bytes: &[u8], offset: usize, byte_len: usize) -> Option<String> {
    if !byte_len.is_multiple_of(2) {
        return None;
    }
    let end = offset.checked_add(byte_len)?;
    let raw = bytes.get(offset..end)?;
    let units = raw
        .as_chunks::<2>()
        .0
        .iter()
        .map(|b| u16::from_le_bytes([b[0], b[1]]))
        .collect::<Vec<_>>();
    Some(String::from_utf16_lossy(&units))
}

fn read_import_hints(bytes: &[u8]) -> HashMap<(String, String), u16> {
    let mut hints = HashMap::new();
    let Some(pe) = u32_at(bytes, 0x3c).map(|v| v as usize) else {
        return hints;
    };
    if bytes.get(pe..pe + 4) != Some(b"PE\0\0") {
        return hints;
    }
    let coff = pe + 4;
    let Some(section_count) = u16_at(bytes, coff + 2).map(usize::from) else {
        return hints;
    };
    let Some(optional_len) = u16_at(bytes, coff + 16).map(usize::from) else {
        return hints;
    };
    let optional = coff + 20;
    let Some(magic) = u16_at(bytes, optional) else {
        return hints;
    };
    let (directory_start, pointer_size, ordinal_flag) = match magic {
        0x10b => (optional + 96, 4usize, 0x8000_0000u64),
        0x20b => (optional + 112, 8usize, 0x8000_0000_0000_0000u64),
        _ => return hints,
    };
    let section_table = optional + optional_len;
    let Some(directory_rva) = u32_at(bytes, directory_start + 8) else {
        return hints;
    };
    let Some(directory_offset) =
        rva_offset(bytes, section_table, section_count, directory_rva as usize)
    else {
        return hints;
    };
    let mut imports_seen = 0usize;
    for descriptor_index in 0..4096usize {
        if imports_seen >= MAX_IMPORTS_PER_IMAGE {
            break;
        }
        let at = directory_offset.saturating_add(descriptor_index.saturating_mul(20));
        let Some(original_thunk) = u32_at(bytes, at) else {
            break;
        };
        let Some(name_rva) = u32_at(bytes, at + 12) else {
            break;
        };
        let Some(first_thunk) = u32_at(bytes, at + 16) else {
            break;
        };
        if original_thunk == 0 && name_rva == 0 && first_thunk == 0 {
            break;
        }
        let Some(name_offset) = rva_offset(bytes, section_table, section_count, name_rva as usize)
        else {
            continue;
        };
        let Some(library) = c_string(bytes, name_offset) else {
            continue;
        };
        let lookup_rva = if original_thunk == 0 {
            first_thunk
        } else {
            original_thunk
        };
        let Some(thunk_offset) =
            rva_offset(bytes, section_table, section_count, lookup_rva as usize)
        else {
            continue;
        };
        for thunk_index in 0..(MAX_IMPORTS_PER_IMAGE - imports_seen) {
            let slot = thunk_offset.saturating_add(thunk_index.saturating_mul(pointer_size));
            let Some(value) = pointer_at(bytes, slot, pointer_size) else {
                break;
            };
            imports_seen += 1;
            if value == 0 {
                break;
            }
            if value & ordinal_flag != 0 {
                continue;
            }
            let Some(import_by_name) =
                rva_offset(bytes, section_table, section_count, value as usize)
            else {
                continue;
            };
            let Some(hint) = u16_at(bytes, import_by_name) else {
                continue;
            };
            let Some(symbol) = c_string(bytes, import_by_name + 2) else {
                continue;
            };
            hints.insert(
                (library.to_ascii_lowercase(), symbol.to_ascii_lowercase()),
                hint,
            );
        }
    }
    hints
}

fn read_delay_imports(bytes: &[u8]) -> Vec<PeImport> {
    let Some(pe) = u32_at(bytes, 0x3c).map(|v| v as usize) else {
        return Vec::new();
    };
    if bytes.get(pe..pe + 4) != Some(b"PE\0\0") {
        return Vec::new();
    }
    let coff = pe + 4;
    let Some(section_count) = u16_at(bytes, coff + 2).map(usize::from) else {
        return Vec::new();
    };
    let Some(optional_len) = u16_at(bytes, coff + 16).map(usize::from) else {
        return Vec::new();
    };
    let optional = coff + 20;
    let Some(magic) = u16_at(bytes, optional) else {
        return Vec::new();
    };
    let (directory_start, pointer_size, ordinal_flag, image_base) = match magic {
        0x10b => (
            optional + 96,
            4usize,
            0x8000_0000u64,
            u32_at(bytes, optional + 28).unwrap_or(0x400000) as u64,
        ),
        0x20b => (
            optional + 112,
            8usize,
            0x8000_0000_0000_0000u64,
            u64_at(bytes, optional + 24).unwrap_or(0x140000000),
        ),
        _ => return Vec::new(),
    };
    let delay_dir = directory_start + 13 * 8;
    let Some(directory_rva) = u32_at(bytes, delay_dir) else {
        return Vec::new();
    };
    let Some(directory_size) = u32_at(bytes, delay_dir + 4).map(|v| v as usize) else {
        return Vec::new();
    };
    if directory_rva == 0 || directory_size < 32 {
        return Vec::new();
    }
    let section_table = optional + optional_len;
    let Some(directory_offset) =
        rva_offset(bytes, section_table, section_count, directory_rva as usize)
    else {
        return Vec::new();
    };
    let max_descriptors = (directory_size / 32).min(4096);
    let mut imports = Vec::new();
    for index in 0..max_descriptors {
        if imports.len() >= MAX_IMPORTS_PER_IMAGE {
            break;
        }
        let at = directory_offset + index * 32;
        let Some(attrs) = u32_at(bytes, at) else {
            break;
        };
        let Some(name_field) = u32_at(bytes, at + 4) else {
            break;
        };
        let Some(int_field) = u32_at(bytes, at + 16) else {
            break;
        };
        if attrs == 0 && name_field == 0 && int_field == 0 {
            break;
        }
        let rva_mode = attrs & 1 != 0;
        let name_rva = if rva_mode {
            name_field as usize
        } else {
            (name_field as u64)
                .checked_sub(image_base)
                .and_then(|v| usize::try_from(v).ok())
                .unwrap_or(usize::MAX)
        };
        let Some(name_offset) = rva_offset(bytes, section_table, section_count, name_rva) else {
            continue;
        };
        let Some(library) = c_string(bytes, name_offset) else {
            continue;
        };
        let thunk_rva = if rva_mode {
            int_field as usize
        } else {
            (int_field as u64)
                .checked_sub(image_base)
                .and_then(|v| usize::try_from(v).ok())
                .unwrap_or(usize::MAX)
        };
        let Some(thunk_offset) = rva_offset(bytes, section_table, section_count, thunk_rva) else {
            continue;
        };
        for thunk_index in 0..65_536usize {
            if imports.len() >= MAX_IMPORTS_PER_IMAGE {
                break;
            }
            let slot = thunk_offset + thunk_index * pointer_size;
            let Some(value) = pointer_at(bytes, slot, pointer_size) else {
                break;
            };
            if value == 0 {
                break;
            }
            let (symbol, hint) = if value & ordinal_flag != 0 {
                (None, None)
            } else {
                let name_rva = if rva_mode {
                    value as usize
                } else {
                    value
                        .checked_sub(image_base)
                        .and_then(|v| usize::try_from(v).ok())
                        .unwrap_or(usize::MAX)
                };
                let offset = rva_offset(bytes, section_table, section_count, name_rva);
                (
                    offset.and_then(|offset| c_string(bytes, offset + 2)),
                    offset.and_then(|offset| u16_at(bytes, offset)),
                )
            };
            imports.push(PeImport {
                demangled_name: symbol.as_deref().and_then(demangle_symbol),
                library: library.clone(),
                symbol,
                ordinal: (value & ordinal_flag != 0).then_some((value & 0xffff) as u16),
                hint,
                kind: "delayImport".into(),
            });
        }
    }
    imports
}

#[cfg(windows)]
fn demangle_symbol(name: &str) -> Option<String> {
    use std::ffi::CString;
    use windows::core::PCSTR;
    use windows::Win32::System::Diagnostics::Debug::UnDecorateSymbolName;

    if !name.starts_with('?') {
        return None;
    }
    let input = CString::new(name).ok()?;
    let mut output = [0u8; 8192];
    let length =
        unsafe { UnDecorateSymbolName(PCSTR(input.as_ptr().cast()), &mut output, 0) } as usize;
    if length == 0 || length >= output.len() {
        return None;
    }
    let result = String::from_utf8_lossy(&output[..length]).into_owned();
    (result != name).then_some(result)
}

#[cfg(not(windows))]
fn demangle_symbol(_name: &str) -> Option<String> {
    None
}

fn rva_offset(bytes: &[u8], table: usize, count: usize, rva: usize) -> Option<usize> {
    for i in 0..count {
        let section = table.checked_add(i.checked_mul(40)?)?;
        let virtual_size = u32_at(bytes, section + 8)? as usize;
        let virtual_address = u32_at(bytes, section + 12)? as usize;
        let raw_size = u32_at(bytes, section + 16)? as usize;
        let raw_pointer = u32_at(bytes, section + 20)? as usize;
        let extent = virtual_size.max(raw_size);
        if rva >= virtual_address && rva - virtual_address < extent {
            let delta = rva - virtual_address;
            if delta >= raw_size {
                return None;
            }
            return raw_pointer
                .checked_add(delta)
                .filter(|offset| *offset < bytes.len());
        }
    }
    None
}

fn u16_at(bytes: &[u8], offset: usize) -> Option<u16> {
    Some(u16::from_le_bytes(
        bytes.get(offset..offset.checked_add(2)?)?.try_into().ok()?,
    ))
}
fn u64_at(bytes: &[u8], offset: usize) -> Option<u64> {
    Some(u64::from_le_bytes(
        bytes.get(offset..offset.checked_add(8)?)?.try_into().ok()?,
    ))
}
fn pointer_at(bytes: &[u8], offset: usize, width: usize) -> Option<u64> {
    let raw = bytes.get(offset..offset.checked_add(width)?)?;
    Some(if width == 4 {
        u32::from_le_bytes(raw.try_into().ok()?) as u64
    } else {
        u64::from_le_bytes(raw.try_into().ok()?)
    })
}
fn c_string(bytes: &[u8], offset: usize) -> Option<String> {
    let tail = bytes.get(offset..)?;
    let end = tail.iter().position(|byte| *byte == 0)?;
    Some(String::from_utf8_lossy(&tail[..end]).into_owned())
}

fn private_sxs_directories(image: &Path) -> Vec<PathBuf> {
    let manifest = PathBuf::from(format!("{}.manifest", image.display()));
    let mut dirs = Vec::new();
    let Ok(body) = fs::read_to_string(manifest) else {
        return dirs;
    };
    let Some(parent) = image.parent() else {
        return dirs;
    };
    let mut private_paths = Vec::new();
    // Private assemblies declared beside the executable are probed by their local identity directory.
    let mut rest = body.as_str();
    while let Some(start) = rest.find('<') {
        rest = &rest[start..];
        let Some(end) = rest.find('>') else { break };
        let tag = &rest[..=end];
        let attr = |key: &str| -> Option<String> {
            let marker = format!("{key}=\"");
            let from = tag.find(&marker)? + marker.len();
            let to = from + tag[from..].find('"')?;
            Some(tag[from..to].to_string())
        };
        if tag.starts_with("<probing") {
            if let Some(paths) = attr("privatePath") {
                private_paths.extend(
                    paths
                        .split(';')
                        .filter(|part| !part.trim().is_empty())
                        .map(|part| part.trim().to_string()),
                );
            }
        }
        if tag.starts_with("<assemblyIdentity") {
            if let Some(name) = attr("name") {
                let version = attr("version").unwrap_or_default();
                let arch = attr("processorArchitecture").unwrap_or_else(|| "*".into());
                let token = attr("publicKeyToken").unwrap_or_else(|| "null".into());
                let language = attr("language").unwrap_or_else(|| "*".into());
                let identity = format!("{name}_{arch}_{version}_{token}_{language}");
                push_unique_path(&mut dirs, parent.join(&identity));
                push_unique_path(&mut dirs, parent.join(format!("{name}_{arch}_{version}")));
            }
        }
        rest = &rest[end + 1..];
    }
    for private_path in private_paths {
        push_unique_path(&mut dirs, parent.join(private_path));
    }
    dirs
}
