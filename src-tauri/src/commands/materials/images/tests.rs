use super::*;
use std::sync::atomic::Ordering;

const ID: &str = "eOLpJytrbsQ";
fn raw(id: &str) -> Value {
    json!({"id":id,"description":"Forest","alt_description":"Trees","width":3000,"height":2000,
        "user":{"name":"Author","links":{"html":"https://unsplash.com/@author"}},
        "links":{"html":format!("https://unsplash.com/photos/{id}"),"download_location":format!("https://api.unsplash.com/photos/{id}/download?ixid=source-token")},
        "urls":{"small":"https://images.unsplash.com/photo-1?w=400&ixid=source-token","regular":"https://images.unsplash.com/photo-1?w=1080&ixid=source-token","full":"https://images.unsplash.com/photo-1?q=85&ixid=source-token"}})
}
fn image_ref(id: &str) -> MaterialImageRef {
    MaterialImageRef {
        id: id.into(),
        license: "unsplash".into(),
        license_version: String::new(),
        license_url: LICENSE.into(),
    }
}
fn request() -> MaterialImageSearchRequest {
    MaterialImageSearchRequest {
        query: "森林".into(),
        orientation: "all".into(),
        order_by: "relevant".into(),
        min_long_edge: 0,
        page: 1,
    }
}
fn temporary(name: &str) -> PathBuf {
    std::env::temp_dir().join(format!(
        "lml-image-test-{name}-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ))
}

#[test]
fn unsplash_records_preserve_case_hotlink_queries_and_credit_links() {
    let item = normalize(&raw(ID), "now").unwrap();
    assert_eq!(item.id, ID);
    assert!(item.download_allowed);
    assert_eq!(item.license, "unsplash");
    assert_eq!(item.license_url.as_deref(), Some(LICENSE));
    assert_eq!(
        item.thumbnail_url,
        raw(ID)["urls"]["small"].as_str().unwrap()
    );
    assert_eq!(
        item.preview_url,
        raw(ID)["urls"]["regular"].as_str().unwrap()
    );
    assert!(item.creator_url.unwrap().contains("utm_source=lml-tool"));
    assert!(item.attribution.contains("Photo by Author on Unsplash"));
    assert!(normalize(&raw("../private"), "now").is_none());
    let mut premium = raw(ID);
    premium["premium"] = json!(true);
    assert!(normalize(&premium, "now").is_none());
}

#[test]
fn missing_credits_cdn_links_or_tracking_disable_downloads() {
    for (pointer, value) in [
        ("/user/links/html", json!("https://example.com/author")),
        ("/urls/full", json!("https://127.0.0.1/private")),
        (
            "/links/download_location",
            json!("https://example.com/track"),
        ),
        (
            "/links/download_location",
            json!("https://api.unsplash.com/photos/otherID/download"),
        ),
    ] {
        let mut photo = raw(ID);
        *photo.pointer_mut(pointer).unwrap() = value;
        assert!(!normalize(&photo, "now").unwrap().download_allowed);
    }
    for url in [
        "http://images.unsplash.com/x",
        "https://images.unsplash.com.evil.com/x",
        "https://images.unsplash.com:8443/x",
        "https://user:pass@images.unsplash.com/x",
    ] {
        assert!(cdn_url(url).is_err());
    }
    assert!(tracking_url(
        &json!(format!(
            "https://api.unsplash.com/photos/{ID}/download?client_id=secret"
        )),
        ID
    )
    .is_err());
}

#[test]
fn searches_map_supported_filters_and_never_put_keys_in_urls() {
    let mut r = request();
    r.orientation = "wide".into();
    r.order_by = "latest".into();
    let (url, translated) = search_url(&r).unwrap();
    assert_eq!(translated, "forest");
    assert_eq!(url.path(), "/search/photos");
    let params: HashMap<_, _> = url.query_pairs().into_owned().collect();
    assert_eq!(params["query"], "forest");
    assert_eq!(params["orientation"], "landscape");
    assert_eq!(params["order_by"], "latest");
    assert_eq!(params["content_filter"], "high");
    assert!(!params.contains_key("client_id"));
    r.page = 0;
    assert!(search_url(&r).is_err());
    r.page = 1;
    r.order_by = "invalid".into();
    assert!(search_url(&r).is_err());
}

#[test]
fn local_size_filter_keeps_upstream_pagination_and_quota() {
    let mut unknown = raw("AnotherID");
    unknown["width"] = Value::Null;
    let known = raw(ID);
    let data = json!({"results":[known.clone(),known,unknown],"total":3456,"total_pages":173});
    let mut r = request();
    r.min_long_edge = 1920;
    let result = filter_results(
        &data,
        &r,
        "forest".into(),
        "now".into(),
        false,
        Some(48),
        Some(50),
    )
    .unwrap();
    assert_eq!(result.items.len(), 1);
    assert_eq!(result.filtered_count, 2);
    assert_eq!(result.result_count, 3456);
    assert_eq!(result.page_count, MAX_PAGES);
    assert_eq!(result.remaining_requests, Some(48));
}

#[test]
fn export_rejects_duplicate_ids_old_licenses_and_changed_records() {
    assert!(validate_export(&MaterialImageExportRequest {
        items: vec![image_ref(ID)]
    })
    .is_ok());
    for ids in [vec![], vec!["../private"], vec![ID, ID], vec![ID; 21]] {
        assert!(validate_export(&MaterialImageExportRequest {
            items: ids.iter().map(|id| image_ref(id)).collect()
        })
        .is_err());
    }
    let mut selected = image_ref(ID);
    let photo = normalize(&raw(ID), "now").unwrap();
    assert!(validate_selection(&photo, &selected).is_ok());
    selected.id = ID.to_lowercase();
    assert!(validate_selection(&photo, &selected).is_err());
    selected = image_ref(ID);
    selected.license = "cc0".into();
    assert!(validate_export(&MaterialImageExportRequest {
        items: vec![selected.clone()]
    })
    .is_err());
    assert!(validate_selection(&photo, &selected).is_err());
}

#[test]
fn credentials_are_validated_stored_privately_and_removed() {
    let _serial = crate::secrets::TEST_SERIAL.lock().unwrap();
    let cache = Mutex::new(Cache::new());
    remove_access_key_inner(&cache).unwrap();
    assert!(!materials_images_source_status().unwrap());
    assert!(access_key().unwrap_err().contains("尚未配置"));
    assert!(set_access_key_inner(&cache, "bad key".into()).is_err());
    assert!(!materials_images_source_status().unwrap());
    let key = "test_access_key_123456789";
    set_access_key_inner(&cache, format!(" {key} ")).unwrap();
    assert!(materials_images_source_status().unwrap());
    assert_eq!(access_key().unwrap(), key);
    remove_access_key_inner(&cache).unwrap();
    assert!(!materials_images_source_status().unwrap());
}

#[test]
fn archive_preserves_bytes_hash_and_real_dimensions() {
    let mut bytes = Vec::new();
    image::DynamicImage::new_rgb8(3, 2)
        .write_to(&mut Cursor::new(&mut bytes), image::ImageFormat::Png)
        .unwrap();
    let item = normalize(&raw(ID), "2026-09-30").unwrap();
    let path = temporary("archive.zip");
    let file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .unwrap();
    let (zip, record) = add_image(zip::ZipWriter::new(file), &item, &bytes).unwrap();
    zip.finish().unwrap();
    assert_eq!(record["width"], 3);
    assert_eq!(record["height"], 2);
    assert_eq!(record["sha256"], digest(&bytes));
    assert_eq!(record["downloadVariant"], "full");
    let mut archive = zip::ZipArchive::new(std::fs::File::open(&path).unwrap()).unwrap();
    let mut actual = Vec::new();
    archive
        .by_name(&format!("images/{ID}.png"))
        .unwrap()
        .read_to_end(&mut actual)
        .unwrap();
    assert_eq!(actual, bytes);
    drop(archive);
    std::fs::remove_file(path).unwrap();
    assert!(image_info(b"<html>not a photo</html>").is_err());
}

#[test]
fn publishing_never_overwrites_or_commits_cancelled_archives() {
    let source = temporary("source");
    let target = temporary("target");
    std::fs::write(&source, b"new archive").unwrap();
    std::fs::write(&target, b"existing").unwrap();
    let cancel = AtomicBool::new(false);
    assert!(publish(&source, &target, &cancel).is_err());
    assert_eq!(std::fs::read(&target).unwrap(), b"existing");
    std::fs::remove_file(&target).unwrap();
    cancel.store(true, Ordering::Release);
    assert!(publish(&source, &target, &cancel).is_err());
    assert!(!target.exists());
    std::fs::remove_file(source).unwrap();
}

#[tokio::test]
async fn json_transport_reports_rate_limits_quota_and_cancellation() {
    use std::net::TcpListener;
    for (status, headers, expected) in [
        ("429 Too Many Requests", "Retry-After: 60\r\n", "60 秒"),
        (
            "403 Forbidden",
            "X-Ratelimit-Remaining: 0\r\n",
            "额度已用完",
        ),
        ("401 Unauthorized", "", "Access Key 无效"),
    ] {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let response =
            format!("HTTP/1.1 {status}\r\n{headers}Content-Length: 0\r\nConnection: close\r\n\r\n");
        let worker = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut input = [0; 2048];
            let _ = stream.read(&mut input);
            stream.write_all(response.as_bytes()).unwrap();
        });
        let client = Client::builder().no_proxy().build().unwrap();
        let cancel = AtomicBool::new(false);
        let url = Url::parse(&format!("http://{addr}/")).unwrap();
        assert!(read_json(&client, url.clone(), &cancel)
            .await
            .err()
            .unwrap()
            .contains(expected));
        worker.join().unwrap();
        cancel.store(true, Ordering::Release);
        assert!(read_json(&client, url, &cancel)
            .await
            .err()
            .unwrap()
            .contains("取消"));
    }
}

#[test]
#[ignore = "Requires LML_UNSPLASH_ACCESS_KEY and live Unsplash/CDN; run explicitly"]
fn online_unsplash_search_and_archive() {
    let _serial = crate::secrets::TEST_SERIAL.lock().unwrap();
    // Keep the shared synchronous credential lock outside the async runtime.
    tokio::runtime::Runtime::new().unwrap().block_on(async {
        let key = std::env::var("LML_UNSPLASH_ACCESS_KEY")
            .expect("Set LML_UNSPLASH_ACCESS_KEY to run live acceptance");
        let cache = Mutex::new(Cache::new());
        set_access_key_inner(&cache, key).unwrap();
        let name = format!("image-online-{}", chrono::Utc::now().timestamp_millis());
        let materials = MaterialsState::default();
        let (_job, cancel) = reserve(&materials, &name).unwrap();
        let activity = begin_transfer("图片素材", cancel_hook(&cancel));
        let result = search_images(&cache, request(), cancel.clone(), &activity)
            .await
            .unwrap();
        let item = result
            .items
            .iter()
            .find(|item| item.download_allowed)
            .expect("a downloadable Unsplash photo");
        let target = temporary("live.zip");
        let exported = export_archive(
            MaterialImageExportRequest {
                items: vec![image_ref(&item.id)],
            },
            target.clone(),
            &name,
            Arc::new(AtomicBool::new(false)),
            Channel::new(|_| Ok(())),
            None,
        )
        .await
        .unwrap();
        assert_eq!(exported.files, 1);
        let mut zip = zip::ZipArchive::new(std::fs::File::open(&target).unwrap()).unwrap();
        let mut manifest = String::new();
        zip.by_name("source-and-license.json")
            .unwrap()
            .read_to_string(&mut manifest)
            .unwrap();
        let manifest: Value = serde_json::from_str(&manifest).unwrap();
        assert_eq!(manifest["items"][0]["sourceRecord"]["id"], item.id);
        drop(zip);
        std::fs::remove_file(target).unwrap();
        remove_access_key_inner(&cache).unwrap();
    });
}

#[tokio::test]
async fn tracking_is_required_before_download_and_never_changes_the_cdn_url() {
    let selected = image_ref(ID);
    let photo = checked_download(&raw(ID), &selected, |url| async move {
        assert_eq!(url.host_str(), Some("api.unsplash.com"));
        assert_eq!(url.path(), format!("/photos/{ID}/download"));
        assert!(url
            .query_pairs()
            .any(|(key, value)| key == "ixid" && value == "source-token"));
        Ok(())
    })
    .await
    .unwrap();
    assert_eq!(
        photo.original_url.as_deref(),
        raw(ID)["urls"]["full"].as_str()
    );
    assert!(checked_download(&raw(ID), &selected, |_| async {
        Err("上报失败".into())
    })
    .await
    .unwrap_err()
    .contains("上报失败"));
    let called = AtomicBool::new(false);
    let mut changed = selected;
    changed.license = "cc0".into();
    assert!(checked_download(&raw(ID), &changed, |_| async {
        called.store(true, Ordering::Release);
        Ok(())
    })
    .await
    .is_err());
    assert!(!called.load(Ordering::Acquire));
}

#[tokio::test]
async fn api_transport_sends_private_auth_headers_and_reads_quota() {
    use std::net::TcpListener;
    let key = "test_access_key_123456789";
    let headers = api_headers(key).unwrap();
    assert!(headers[reqwest::header::AUTHORIZATION].is_sensitive());
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let worker = std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        let mut input = Vec::new();
        let mut buffer = [0_u8; 1024];
        while !input.windows(4).any(|bytes| bytes == b"\r\n\r\n") {
            let n = stream.read(&mut buffer).unwrap();
            assert!(n > 0);
            input.extend_from_slice(&buffer[..n]);
        }
        let request = String::from_utf8(input).unwrap().to_lowercase();
        assert!(request.contains(&format!("authorization: client-id {key}")));
        assert!(request.contains("accept-version: v1"));
        assert!(!request.lines().next().unwrap().contains(key));
        stream.write_all(b"HTTP/1.1 200 OK\r\nX-Ratelimit-Remaining: 48\r\nX-Ratelimit-Limit: 50\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}").unwrap();
    });
    let client = Client::builder()
        .no_proxy()
        .default_headers(headers)
        .build()
        .unwrap();
    let result = read_json(
        &client,
        Url::parse(&format!("http://{addr}/search/photos")).unwrap(),
        &AtomicBool::new(false),
    )
    .await
    .unwrap();
    assert_eq!(result.remaining, Some(48));
    assert_eq!(result.limit, Some(50));
    worker.join().unwrap();
}
