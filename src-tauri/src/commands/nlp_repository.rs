use serde::{Deserialize, Serialize};
use std::{path::Path, time::Duration};

const FILES: &[&str] = &[
    "config.json",
    "tokenizer_config.json",
    "special_tokens_map.json",
    "added_tokens.json",
    "tokenizer.json",
    "vocab.txt",
    "vocab.json",
    "merges.txt",
    "spiece.model",
    "tokenizer.model",
    "sentencepiece.bpe.model",
    "sentencepiece.model",
    "vocab.model",
    "tokenizer.tiktoken",
    "qwen.tiktoken",
    "chat_template.jinja",
];

#[derive(Deserialize)]
struct Repository {
    sha: String,
    siblings: Vec<RepoFile>,
}
#[derive(Deserialize)]
struct RepoFile {
    rfilename: String,
}
#[derive(Clone, Debug, Default, Serialize, Deserialize, specta::Type)]
pub struct RepositoryInfo {
    pub revision: String,
    pub files: Vec<String>,
    pub tokenizer_class: String,
}

fn plan(bytes: &[u8]) -> Result<RepositoryInfo, String> {
    let repo: Repository =
        serde_json::from_slice(bytes).map_err(|e| format!("仓库清单不是有效的 Hub 响应：{e}"))?;
    if repo.sha.len() != 40 || !repo.sha.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err("仓库清单未提供有效的 commit SHA，无法固定下载版本".into());
    }
    let files: Vec<String> = FILES
        .iter()
        .filter(|name| repo.siblings.iter().any(|f| f.rfilename == **name))
        .map(|s| (*s).into())
        .collect();
    if !files.iter().any(|f| {
        matches!(
            f.as_str(),
            "tokenizer.json"
                | "vocab.txt"
                | "vocab.json"
                | "spiece.model"
                | "tokenizer.model"
                | "sentencepiece.bpe.model"
                | "sentencepiece.model"
                | "vocab.model"
                | "tokenizer.tiktoken"
                | "qwen.tiktoken"
        )
    }) {
        return Err("已读取仓库，但根目录没有可识别的分词器词表。可能仅含权重、使用子目录或自定义分词代码；不能猜测分词规则。".into());
    }
    Ok(RepositoryInfo {
        revision: repo.sha,
        files,
        tokenizer_class: String::new(),
    })
}

pub(super) async fn load(
    id: &str,
    origin: &str,
    client: &reqwest::Client,
    stage: &Path,
    proxy: &super::network_proxy::NetworkProxySettings,
) -> Result<(Vec<u8>, RepositoryInfo), String> {
    super::nlp::detail("inspecting", "读取仓库文件清单");
    let listing =
        super::nlp::fetch_bytes(client, &format!("{origin}/api/models/{id}/revision/main")).await?;
    let mut info = plan(&listing)?;
    let mut size = 0usize;
    for (index, file) in info.files.iter().enumerate() {
        super::nlp::detail(
            "downloading",
            &format!("{}/{} · {file}", index + 1, info.files.len()),
        );
        let bytes = super::nlp::fetch_bytes(
            client,
            &format!("{origin}/{id}/resolve/{}/{file}", info.revision),
        )
        .await?;
        size += bytes.len();
        if size > 128 * 1024 * 1024 {
            return Err("分词器文件总量超过 128 MiB 限制".into());
        }
        std::fs::write(stage.join(file), bytes).map_err(|e| e.to_string())?;
    }
    super::nlp::detail("converting", "准备隔离运行时并按仓库配置加载 AutoTokenizer");
    let root = stage.to_owned();
    let proxy = proxy.clone();
    let class = crate::blocking::run(move || convert(&root, &proxy)).await??;
    info.tokenizer_class = class;
    let output = stage.join("converted.json");
    if std::fs::metadata(&output).map_err(|e| e.to_string())?.len() > 64 * 1024 * 1024 {
        return Err("转换后的分词器超过 64 MiB 限制".into());
    }
    let bytes = std::fs::read(output).map_err(|e| e.to_string())?;
    Ok((bytes, info))
}

fn convert(
    stage: &Path,
    proxy: &super::network_proxy::NetworkProxySettings,
) -> Result<String, String> {
    let script = stage.join("convert.py");
    std::fs::write(&script, include_str!("nlp_convert.py")).map_err(|e| e.to_string())?;
    let local_uv = dirs::home_dir()
        .unwrap_or_default()
        .join(".local/bin/uv.exe");
    let uv = if local_uv.is_file() {
        local_uv
    } else {
        "uv".into()
    };
    let mut command = crate::process::hidden_command(uv);
    command
        .args([
            "run",
            "--no-project",
            "--isolated",
            "--python",
            "3.12",
            "--with",
            "transformers==4.57.6",
            "--with",
            "sentencepiece==0.2.1",
            "--with",
            "protobuf==6.33.5",
            "python",
        ])
        .arg(&script)
        .arg(stage)
        .env("HF_HUB_OFFLINE", "1")
        .env("TRANSFORMERS_OFFLINE", "1");
    super::network_proxy::configure_command(proxy, &mut command)?;

    // 转换会联网装 transformers / sentencepiece，取消时连同 uv 与 python 进程树一起停。
    let output = crate::process::run_observed(
        &mut command,
        Duration::from_secs(600),
        Some(&super::nlp::TOKENIZER_CANCEL),
        None,
    )
    .map_err(|e| format!("无法运行分词器转换，请检查 uv、Python 包下载网络：{e}"))?;
    if !output.status.success() {
        let log = String::from_utf8_lossy(&output.stderr);
        let tail: String = log
            .chars()
            .rev()
            .take(3000)
            .collect::<String>()
            .chars()
            .rev()
            .collect();
        return Err(format!(
            "仓库文件已下载，但 AutoTokenizer 无法加载。未执行仓库自定义代码。运行时详情：{tail}"
        ));
    }
    let meta: serde_json::Value = serde_json::from_slice(
        &std::fs::read(stage.join("conversion.json")).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    Ok(meta["tokenizer_class"].as_str().unwrap_or("Unknown").into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    #[ignore = "Requires the uv Transformers runtime; run with UV_OFFLINE=1 after preparation"]
    async fn repository_download_convert_and_encode() {
        use std::io::Write;
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let deadline = std::time::Instant::now() + Duration::from_secs(10);
            let mut paths = Vec::new();
            while paths.len() < 3 {
                match listener.accept() {
                    Ok((mut stream, _)) => {
                        let request = super::super::network_proxy::read_test_request(&mut stream);
                        let path = request.split_whitespace().nth(1).unwrap().to_string();
                        let body = if path.contains("/api/models/") {
                            serde_json::json!({"sha":"a".repeat(40),"siblings":[{"rfilename":"config.json"},{"rfilename":"vocab.txt"},{"rfilename":"model.safetensors"}]}).to_string()
                        } else if path.ends_with("/config.json") {
                            r#"{"model_type":"bert"}"#.into()
                        } else {
                            "[PAD]\n[UNK]\n[CLS]\n[SEP]\n[MASK]\nhello\nworld\n".into()
                        };
                        paths.push(path);
                        write!(
                            stream,
                            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                            body.len(),
                            body
                        )
                        .unwrap();
                    }
                    Err(_) => {
                        assert!(std::time::Instant::now() < deadline);
                        std::thread::sleep(Duration::from_millis(5));
                    }
                }
            }
            paths
        });
        let stage =
            std::env::temp_dir().join(format!("lml-nlp-test-{:032x}", rand::random::<u128>()));
        std::fs::create_dir(&stage).unwrap();
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let result = load(
            "test/bert",
            &origin,
            &client,
            &stage,
            &super::super::network_proxy::NetworkProxySettings {
                mode: super::super::network_proxy::ProxyMode::Direct,
                address: String::new(),
            },
        )
        .await;
        let _ = std::fs::remove_dir_all(&stage);
        let (bytes, info) = result.unwrap();
        let tokenizer = tokenizers::Tokenizer::from_bytes(bytes).unwrap();
        assert_eq!(
            tokenizer.encode("hello world", true).unwrap().get_ids(),
            &[2, 5, 6, 3]
        );
        assert_eq!(info.tokenizer_class, "BertTokenizerFast");
        let paths = server.join().unwrap();
        assert!(paths
            .iter()
            .skip(1)
            .all(|p| p.contains(&format!("/resolve/{}/", "a".repeat(40)))));
        assert!(!paths.iter().any(|p| p.ends_with(".safetensors")));
    }
    #[test]
    fn identifies_layout_without_downloading_weights_or_code() {
        for vocab in ["tokenizer.json", "spiece.model", "vocab.txt", "vocab.json"] {
            let value = serde_json::json!({"sha":"a".repeat(40),"siblings":[{"rfilename":vocab},{"rfilename":"config.json"},{"rfilename":"model.safetensors"},{"rfilename":"tokenization_custom.py"},{"rfilename":"../tokenizer.json"}]});
            let info = plan(&serde_json::to_vec(&value).unwrap()).unwrap();
            assert_eq!(info.files.len(), 2);
            assert!(info.files.contains(&vocab.to_string()));
        }
        assert!(plan(br#"{"sha":"main","siblings":[]}"#).is_err());
    }
}
