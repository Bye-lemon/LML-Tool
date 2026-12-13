use super::*;

fn fixture() -> Arc<Catalog> {
    let data = json!({"prefix":"lucide","width":24,"height":24,"icons":{
        "search":{"body":"<circle cx=\"12\" cy=\"12\" r=\"6\" fill=\"currentColor\"/>"},
        "settings":{"body":"<path d=\"M2 2h20v20H2z\" fill=\"currentColor\"/>"},
        "hidden":{"body":"<path d=\"M0 0\"/>","hidden":true},
        "unsafe":{"body":"<script>alert(1)</script>"},
        "brand-github":{"body":"<path d=\"M0 0\"/>"},
        "github":{"body":"<path d=\"M0 0\"/>"},
        "microsoft-24-regular":{"body":"<path d=\"M0 0\"/>"}
    },"aliases":{
        "legacy-search":{"parent":"search"},
        "ghost-alias":{"parent":"missing-icon"},
        "brand-alias":{"parent":"github"},
        "hidden-alias":{"parent":"hidden"}
    }});
    Arc::new(Catalog {
        collection: "lucide".into(),
        version: "1.2.3".into(),
        revision: digest(&serde_json::to_vec(&data).unwrap()),
        cached_at: "2026-09-30T00:00:00Z".into(),
        integrity: "test".into(),
        data,
        search_index: OnceLock::new(),
    })
}
fn request(query: &str) -> MaterialSearchRequest {
    MaterialSearchRequest {
        query: query.into(),
        collection: "all".into(),
        style: "all".into(),
        offset: 0,
        limit: 48,
        offline: true,
        refresh: false,
    }
}
fn channel() -> Channel<MaterialProgress> {
    Channel::new(|_| Ok(()))
}
fn export_request(catalog: &Catalog, format: &str) -> MaterialExportRequest {
    MaterialExportRequest {
        items: vec![catalog.item("search").unwrap().asset],
        format: format.into(),
        size: 128,
        color: "#0067c0".into(),
    }
}

#[test]
fn chinese_queries_expand_rank_and_filter_unsafe_hidden_and_brand_icons() {
    let catalog = fixture();
    let result = search_catalogs(&request("搜索"), std::slice::from_ref(&catalog), vec![]).unwrap();
    assert_eq!(result.items.len(), 1);
    assert_eq!(result.items[0].asset.name, "search");
    assert!(result.expanded_queries.contains(&"magnifying-glass".into()));
    assert_eq!(
        search_catalogs(&request(""), &[catalog], vec![])
            .unwrap()
            .total,
        2
    );
    assert!(score("settings-search", &expand("搜索设置")).is_some());
    assert!(score("search", &expand("搜索设置")).is_none());
    assert!(search_catalogs(&request("不存在"), &[fixture()], vec![])
        .unwrap()
        .items
        .is_empty());
}
#[test]
fn sketch_pack_exports_only_searchable_icons_as_tsv() {
    let pack = String::from_utf8(sketch_pack(&fixture()).unwrap()).unwrap();
    let lines: Vec<&str> = pack.lines().collect();
    assert_eq!(lines.len(), 2, "{pack}");
    for line in &lines {
        let fields: Vec<&str> = line.split('\t').collect();
        assert_eq!(fields.len(), 5, "{line}");
        assert!(fields[4].starts_with("<svg"), "{line}");
        assert!(fields[1] == "outline" || fields[1] == "filled", "{line}");
        assert_eq!(fields[2], "24");
        assert_eq!(fields[3], "24");
    }
    assert!(lines.iter().all(|line| {
        let name = line.split('\t').next().unwrap();
        !matches!(
            name,
            "hidden" | "unsafe" | "brand-github" | "github" | "microsoft-24-regular"
        )
    }));
}

#[test]
fn aliases_are_searchable_without_duplicating_or_leaking_icons() {
    let catalog = fixture();
    let by_alias = search_catalogs(
        &request("legacy-search"),
        std::slice::from_ref(&catalog),
        vec![],
    )
    .unwrap();
    assert_eq!(by_alias.items.len(), 1);
    assert_eq!(by_alias.items[0].asset.name, "search");
    // 别名只是另一种说法：空查询下可检索图标仍是两个，不额外冒卡片。
    assert_eq!(
        search_catalogs(&request(""), std::slice::from_ref(&catalog), vec![])
            .unwrap()
            .total,
        2
    );
    // 名称与别名同时命中同一个图标时也只出一张卡。
    let both = search_catalogs(&request("search"), std::slice::from_ref(&catalog), vec![]).unwrap();
    assert_eq!(both.items.len(), 1);
    assert_eq!(both.items[0].asset.name, "search");
    // 指向隐藏、品牌或不存在父图标的别名不可检索。
    for query in ["ghost-alias", "brand-alias", "hidden-alias"] {
        assert!(
            search_catalogs(&request(query), std::slice::from_ref(&catalog), vec![])
                .unwrap()
                .items
                .is_empty(),
            "{query}"
        );
    }
}

#[test]
fn svg_validation_rejects_active_content_css_external_references_and_dtds() {
    for body in [
        "<script/>",
        "<path onclick=\"alert(1)\"/>",
        "<image href=\"https://example.com/a.png\"/>",
        "<g style=\"fill:red\"/>",
        "<path fill=\"url(https://example.com/a)\"/>",
        "<foreignObject/>",
        "&#x41;",
        "&unknown;",
        "<!DOCTYPE svg [<!ENTITY a SYSTEM 'file:///C:/x'>]>",
    ] {
        assert!(
            validate_svg(&format!("<svg>{body}</svg>")).is_err(),
            "{body}"
        );
    }
    assert!(validate_svg("<svg><defs><clipPath id=\"clip\"><rect width=\"24\" height=\"24\"/></clipPath></defs><path clip-path=\"url(#clip)\" d=\"M1 1\"/></svg>").is_ok());
    assert!(validate_svg("<svg>&#32;<path d=\"M1 1\"/></svg>").is_ok());
}
#[test]
fn cache_digest_rejects_tampering_and_source_mismatch() {
    let mut catalog = fixture().as_ref().clone();
    catalog.validate().unwrap();
    catalog.data["icons"]["search"]["body"] = json!("<path d=\"M0 0\"/>");
    assert!(catalog.validate().is_err());
    let mut other = fixture().as_ref().clone();
    other.collection = "tabler".into();
    assert!(other.validate().is_err());
}
#[test]
fn png_archive_has_transparency_size_color_and_complete_licenses() {
    let catalog = fixture();
    let request = export_request(&catalog, "png");
    let mut cache = HashMap::from([(format!("lucide:{}", catalog.revision), catalog)]);
    let bytes = archive_with_catalogs(
        &request,
        &AtomicBool::new(false),
        &channel(),
        None,
        &mut cache,
    )
    .unwrap();
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
    let mut png = Vec::new();
    zip.by_index(0).unwrap().read_to_end(&mut png).unwrap();
    let image = image::load_from_memory(&png).unwrap().to_rgba8();
    assert_eq!(image.dimensions(), (128, 128));
    assert_eq!(image.get_pixel(0, 0).0[3], 0);
    assert_eq!(image.get_pixel(64, 64).0, [0, 103, 192, 255]);
    let mut license = String::new();
    zip.by_name("LICENSES/lucide.txt")
        .unwrap()
        .read_to_string(&mut license)
        .unwrap();
    assert!(license.contains("Cole Bemis"));
    assert!(license.contains("ISC License"));
    let manifest: Value =
        serde_json::from_reader(zip.by_name("asset-manifest.json").unwrap()).unwrap();
    assert_eq!(manifest["items"][0]["sha256"], digest(&png));
    assert_eq!(
        manifest["items"][0]["asset"]["revision"],
        request.items[0].revision
    );
    assert!(zip.by_name("THIRD_PARTY_NOTICES.txt").is_ok());
    assert!(zip.by_name("LICENSES/provenance.json").is_ok());
}
#[test]
fn copied_svg_contains_notices_and_cancelled_exports_produce_no_archive() {
    let catalog = fixture();
    let item = catalog.item("search").unwrap();
    let svg = export_svg(&item, 32, "#008800").unwrap();
    assert!(svg.contains("Cole Bemis"));
    assert!(svg.contains("<metadata>"));
    assert!(svg.contains("width=\"32\""));
    assert!(!svg.contains("currentColor"));
    assert!(archive_with_catalogs(
        &export_request(&catalog, "svg"),
        &AtomicBool::new(true),
        &channel(),
        None,
        &mut HashMap::new()
    )
    .is_err());
    let mut invalid = export_request(&catalog, "svg");
    invalid.items[0].revision = "../escape".into();
    assert!(validate_export(&invalid).is_err());
    invalid = export_request(&catalog, "svg");
    invalid.items.push(invalid.items[0].clone());
    assert!(validate_export(&invalid).is_err());
    invalid = export_request(&catalog, "svg");
    invalid.color = "red".into();
    assert!(validate_export(&invalid).is_err());
}
#[test]
fn archive_write_is_interruptible_and_never_leaves_a_partial_file() {
    let path = std::env::temp_dir().join(format!(
        "lml-material-archive-write-{:032x}.zip",
        rand::random::<u128>()
    ));
    // 已经取消：一个字节都不写，也不留下半截文件。
    let cancelled = AtomicBool::new(true);
    assert!(write_archive(&path, b"archive", &cancelled, None).is_err());
    assert!(!path.exists());
    // 正常路径写出完整内容，进度在最后补到 100%。
    let running = AtomicBool::new(false);
    write_archive(&path, b"archive", &running, None).unwrap();
    assert_eq!(std::fs::read(&path).unwrap(), b"archive");
    std::fs::remove_file(path).unwrap();
}
#[test]
fn existing_export_file_is_never_overwritten() {
    let path = std::env::temp_dir().join(format!(
        "lml-material-no-overwrite-{:032x}.zip",
        rand::random::<u128>()
    ));
    write_new(&path, b"original").unwrap();
    assert!(write_new(&path, b"replacement").is_err());
    assert_eq!(std::fs::read(&path).unwrap(), b"original");
    std::fs::remove_file(path).unwrap();
}
#[tokio::test]
#[ignore = "requires public npm access; run explicitly for online acceptance"]
async fn online_catalogues_and_real_svg_png_exports() {
    let cancel = Arc::new(AtomicBool::new(false));
    let mut tasks = tokio::task::JoinSet::new();
    for id in IDS {
        let cancel = cancel.clone();
        tasks.spawn(async move { (id, fetch_catalog(id, &cancel).await) });
    }
    let mut cache = HashMap::new();
    let mut items = Vec::new();
    while let Some(result) = tasks.join_next().await {
        let (id, catalog) = result.unwrap();
        let catalog = catalog.unwrap_or_else(|e| panic!("{id}: {e}"));
        let found =
            search_catalogs(&request("搜索"), std::slice::from_ref(&catalog), vec![]).unwrap();
        assert!(!found.items.is_empty(), "{id}: no usable search icons");
        let usable = search_catalogs(&request(""), std::slice::from_ref(&catalog), vec![])
            .unwrap()
            .total;
        println!(
            "{id}@{}: {usable} usable icons, revision {}",
            catalog.version, catalog.revision
        );
        items.push(found.items[0].asset.clone());
        cache.insert(format!("{id}:{}", catalog.revision), catalog);
    }
    for format in ["svg", "png"] {
        let bytes = archive_with_catalogs(
            &MaterialExportRequest {
                items: items.clone(),
                format: format.into(),
                size: 64,
                color: "#0067c0".into(),
            },
            &cancel,
            &channel(),
            None,
            &mut cache,
        )
        .unwrap();
        let zip = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
        assert!(zip.len() >= 11);
        println!("real {format} export: {} archive entries", zip.len());
    }
}

#[test]
fn corrupted_cache_is_repaired_without_replacing_existing_snapshot() {
    let directory = std::env::temp_dir().join(format!(
        "lml-material-cache-{:032x}",
        rand::random::<u128>()
    ));
    std::fs::create_dir(&directory).unwrap();
    let catalog = fixture();
    let original = directory.join(format!("{}.json", catalog.revision));
    write_new(&original, b"corrupted").unwrap();
    persist_catalog(&directory, &catalog).unwrap();
    assert_eq!(std::fs::read(&original).unwrap(), b"corrupted");
    let item = catalog.item("search").unwrap();
    assert_eq!(
        read_revision(&directory, &item.asset).unwrap().revision,
        catalog.revision
    );
    for entry in std::fs::read_dir(&directory).unwrap() {
        std::fs::remove_file(entry.unwrap().path()).unwrap();
    }
    std::fs::remove_dir(directory).unwrap();
}

#[test]
#[ignore = "reads an existing Fluent cache; run explicitly for performance comparison"]
fn benchmark_cached_fluent_search() {
    let directory = std::path::PathBuf::from(
        std::env::var("USERPROFILE").expect("Windows user profile is required"),
    )
    .join(".lml-tool/materials/catalogs/fluent");
    let path = std::fs::read_dir(&directory)
        .expect("Fluent cache is required")
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .find(|path| path.extension().is_some_and(|e| e == "json"))
        .expect("Fluent cache snapshot is required");
    let started = std::time::Instant::now();
    let catalog = read_catalog(&path).unwrap();
    println!(
        "Fluent {}: {} icons, cache read/parse/hash {:.3} ms",
        catalog.version,
        catalog.info().unwrap().count,
        started.elapsed().as_secs_f64() * 1000.0
    );
    for (label, query) in [
        ("first empty search", ""),
        ("repeat empty search", ""),
        ("search keyword", "search"),
        ("Chinese keyword", "设置"),
    ] {
        let started = std::time::Instant::now();
        let result =
            search_catalogs(&request(query), std::slice::from_ref(&catalog), vec![]).unwrap();
        println!(
            "{label}: {:.3} ms, {} total, {} returned",
            started.elapsed().as_secs_f64() * 1000.0,
            result.total,
            result.items.len()
        );
    }
}

#[test]
fn copied_png_rasterizes_vector_paths_at_the_independent_requested_resolution() {
    let mut icon = fixture().item("search").unwrap();
    icon.width = 48;
    icon.height = 24;
    let copy = copy_png_bytes(&icon, 1024, "#abcdef").unwrap();
    let png = copy.png.as_slice();
    let image = image::load_from_memory(png).unwrap().to_rgba8();
    assert_eq!(image.dimensions(), (1024, 512));
    assert_eq!(image.get_pixel(0, 0)[3], 0);
    let solid = image.get_pixel(256, 256);
    assert_eq!(solid.0, [0xab, 0xcd, 0xef, 255]);
    assert!(png
        .windows(b"SourceAndLicense".len())
        .any(|bytes| bytes == b"SourceAndLicense"));
    assert!(png
        .windows(b"Cole Bemis".len())
        .any(|bytes| bytes == b"Cole Bemis"));
    icon.width = 24;
    icon.height = 48;
    let copy = copy_png_bytes(&icon, 2048, "#0067c0").unwrap();
    assert_eq!(
        image::load_from_memory(&copy.png)
            .unwrap()
            .to_rgba8()
            .dimensions(),
        (1024, 2048)
    );
    assert!(validate_png_copy(&icon.asset, 4096, "#0067c0").is_ok());
    assert!(validate_png_copy(&icon.asset, 24, "#0067c0").is_err());
    assert!(validate_png_copy(&icon.asset, 8192, "#0067c0").is_err());
    assert!(validate_png_copy(&icon.asset, 1024, "red").is_err());
}
#[test]
fn indexed_search_reuses_the_validated_snapshot_and_preserves_counts_filters_and_pages() {
    let catalog = fixture();
    assert!(catalog.search_index.get().is_none());
    let all = search_catalogs(&request(""), std::slice::from_ref(&catalog), vec![]).unwrap();
    assert_eq!(all.total, 2); // hidden, unsafe and brand entries remain excluded.
    let index = catalog.search_index().as_ptr();
    let mut page = request("");
    page.limit = 1;
    page.offset = 1;
    let second = search_catalogs(&page, std::slice::from_ref(&catalog), vec![]).unwrap();
    assert_eq!(second.total, all.total);
    assert_eq!(second.items[0].asset.name, all.items[1].asset.name);
    assert_eq!(catalog.search_index().as_ptr(), index);
    page.style = "filled".into();
    assert_eq!(
        search_catalogs(&page, std::slice::from_ref(&catalog), vec![])
            .unwrap()
            .total,
        0
    );
    let serialized = serde_json::to_vec(catalog.as_ref()).unwrap();
    let restored: Catalog = serde_json::from_slice(&serialized).unwrap();
    restored.validate().unwrap();
    assert!(restored.search_index.get().is_none()); // A disk snapshot never supplies trusted validation results.
    assert_eq!(restored.search_index().len(), 2);
}
