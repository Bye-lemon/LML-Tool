use super::*;
use crate::commands::nlp_embedding::{nlp_embedding_begin, nlp_embedding_cancel, TEST_EPOCH};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

fn repo(files: &[(&str, u64)]) -> Listing {
    Listing {
        sha: "a".repeat(40),
        siblings: files
            .iter()
            .map(|(name, size)| RemoteFile {
                rfilename: name.to_string(),
                size: Some(*size),
                lfs: None,
            })
            .collect(),
    }
}

#[test]
fn routes_large_onnx_and_all_native_formats_and_respects_explicit_selection() {
    let small = repo(&[("onnx/model_quantized.onnx", 32 * 1048576)]);
    assert!(!should_use(&small, None).unwrap());
    let large = repo(&[("onnx/model_quantized.onnx", 600 * 1048576)]);
    assert!(should_use(&large, None).unwrap());
    for name in [
        "model.safetensors",
        "model.safetensors.index.json",
        "pytorch_model.bin",
        "pytorch_model.bin.index.json",
        "model-q4.gguf",
    ] {
        assert!(should_use(&repo(&[(name, 1024)]), None).unwrap());
    }
    let options = repo(&[("model.safetensors", 2048), ("model-q4.gguf", 1024)]);
    assert_eq!(
        choose(&options, None).unwrap().rfilename,
        "model.safetensors"
    );
    assert_eq!(
        choose(&options, Some("model-q4.gguf")).unwrap().rfilename,
        "model-q4.gguf"
    );
    assert!(choose(&options, Some("missing.gguf")).is_err());
}

#[test]
fn file_names_reject_traversal_and_windows_devices() {
    for name in [
        "../model.gguf",
        "C:/model.gguf",
        "/model.gguf",
        "a//b",
        "a/./b",
        "a\\b",
        "NUL.gguf",
        "con",
        "a./model.bin",
    ] {
        assert!(!safe_file(name), "{name}");
    }
    assert!(safe_file("quantized/model-00001-of-00003.gguf"));
    assert_eq!(
        stored_weight("weights/custom.safetensors"),
        "model.safetensors"
    );
    assert_eq!(
        stored_weight("weights/custom.bin.index.json"),
        "pytorch_model.bin.index.json"
    );
    assert_eq!(
        stored_weight("quantized/model-q4.gguf"),
        "quantized/model-q4.gguf"
    );
}

async fn server(response: Vec<u8>) -> (reqwest::Url, tokio::task::JoinHandle<()>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let task = tokio::spawn(async move {
        let (mut stream, _) = listener.accept().await.unwrap();
        let mut b = [0; 4096];
        let _ = stream.read(&mut b).await;
        let _ = stream.write_all(&response).await;
    });
    (
        format!("http://{address}/model.safetensors")
            .parse()
            .unwrap(),
        task,
    )
}

#[tokio::test]
async fn streams_to_disk_checks_hash_and_rejects_corruption_without_overwriting_files() {
    let _guard = TEST_EPOCH.lock().await;
    let job = nlp_embedding_begin();
    let temp = std::env::temp_dir().join(format!("lml-stream-{}-{job}", std::process::id()));
    fs::create_dir(&temp).unwrap();
    let body = b"actual model bytes";
    let mut response = format!(
        "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    )
    .into_bytes();
    response.extend(body);
    let client = reqwest::Client::builder().no_proxy().build().unwrap();
    let mut entry = RemoteFile {
        rfilename: "model.safetensors".into(),
        size: Some(body.len() as u64),
        lfs: Some(LfsFile {
            size: None,
            sha256: Some(format!("{:x}", crate::hash::hexd(Sha256::digest(body)))),
        }),
    };
    let (url, task) = server(response.clone()).await;
    let path = temp.join("model.safetensors");
    let digest = stream_file(
        job,
        &client,
        url,
        &entry,
        &path,
        MAX_PACKAGE,
        &mut Progress::new(None),
    )
    .await
    .unwrap();
    task.await.unwrap();
    assert_eq!(fs::read(&path).unwrap(), body);
    assert_eq!(
        digest,
        entry
            .lfs
            .as_ref()
            .unwrap()
            .sha256
            .as_ref()
            .unwrap()
            .as_str()
    );
    let (url, task) = server(response.clone()).await;
    assert!(stream_file(
        job,
        &client,
        url,
        &entry,
        &path,
        MAX_PACKAGE,
        &mut Progress::new(None)
    )
    .await
    .is_err());
    task.await.unwrap();
    assert_eq!(fs::read(&path).unwrap(), body);
    entry.lfs.as_mut().unwrap().sha256 = Some("0".repeat(64));
    let (url, task) = server(response).await;
    assert!(stream_file(
        job,
        &client,
        url,
        &entry,
        &temp.join("corrupt"),
        MAX_PACKAGE,
        &mut Progress::new(None)
    )
    .await
    .unwrap_err()
    .contains("SHA-256"));
    task.await.unwrap();
    nlp_embedding_cancel(job);
    fs::remove_dir_all(temp).unwrap();
}

#[tokio::test]
async fn bounds_streamed_bytes_even_without_content_length_and_cancels_before_creating_file() {
    let _guard = TEST_EPOCH.lock().await;
    let job = nlp_embedding_begin();
    let temp = std::env::temp_dir().join(format!("lml-bounds-{}-{job}", std::process::id()));
    fs::create_dir(&temp).unwrap();
    let client = reqwest::Client::builder().no_proxy().build().unwrap();
    let entry = RemoteFile {
        rfilename: "model.gguf".into(),
        size: None,
        lfs: None,
    };
    let (url, task) = server(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n8\r\n12345678\r\n0\r\n\r\n".to_vec()).await;
    let error = stream_file(
        job,
        &client,
        url,
        &entry,
        &temp.join("bounded"),
        4,
        &mut Progress::new(None),
    )
    .await
    .unwrap_err();
    task.await.unwrap();
    assert!(error.contains("容量"));
    assert!(fs::metadata(temp.join("bounded")).unwrap().len() <= 4);
    nlp_embedding_cancel(job);
    assert!(stream_file(
        job,
        &client,
        "http://127.0.0.1:1/model".parse().unwrap(),
        &entry,
        &temp.join("cancelled"),
        MAX_PACKAGE,
        &mut Progress::new(None)
    )
    .await
    .is_err());
    assert!(!temp.join("cancelled").exists());
    fs::remove_dir_all(temp).unwrap();
}

#[test]
fn only_prepare_requests_register_the_environment_activity() {
    // 首次准备才登记活动；已就绪之后的普通推理不往面板里塞行。
    assert!(runtime::prepare_requested(&serde_json::json!({
        "prepareRuntime": true
    })));
    assert!(!runtime::prepare_requested(&serde_json::json!({
        "prepareRuntime": false
    })));
    assert!(!runtime::prepare_requested(&serde_json::json!({})));
}
