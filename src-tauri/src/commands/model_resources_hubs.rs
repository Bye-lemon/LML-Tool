//! Public Hub protocols: HF-compatible API and ModelScope's documented repository API.
use super::*;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum RepositoryProtocol {
    HuggingFace,
    ModelScope,
}

#[derive(Clone, Copy, Debug)]
struct HubSpec {
    id: &'static str,
    origin: &'static str,
    protocol: RepositoryProtocol,
}

const HUBS: &[HubSpec] = &[
    HubSpec {
        id: "huggingface",
        origin: "https://huggingface.co",
        protocol: RepositoryProtocol::HuggingFace,
    },
    HubSpec {
        id: "hf-mirror",
        origin: "https://hf-mirror.com",
        protocol: RepositoryProtocol::HuggingFace,
    },
    HubSpec {
        id: "modelscope",
        origin: "https://modelscope.cn",
        protocol: RepositoryProtocol::ModelScope,
    },
];

fn hub(source: &str) -> Result<&'static HubSpec, String> {
    HUBS.iter()
        .find(|hub| hub.id == source)
        .ok_or_else(|| "未知模型下载源".to_string())
}

pub(super) fn source(request: &Value) -> Result<&str, String> {
    let value = request["source"].as_str().unwrap_or("huggingface");
    Ok(hub(value)?.id)
}
pub(super) fn origin(source: &str) -> Result<&'static str, String> {
    Ok(hub(source)?.origin)
}
pub(super) fn resource_id(source: &str, repo: &str, revision: &str, file: &str) -> String {
    if hub(source)
        .map(|spec| spec.protocol == RepositoryProtocol::ModelScope)
        .unwrap_or(false)
    {
        format!("modelscope:{repo}@{revision}/{file}")
    } else {
        format!("{repo}@{revision}/{file}")
    }
}
pub(super) fn download_url(
    source: &str,
    repo: &str,
    revision: &str,
    file: &str,
) -> Result<reqwest::Url, String> {
    if !safe_path(repo) || !pinned(revision) || !safe_path(file) {
        return Err("下载路径或固定版本无效".into());
    }
    let spec = hub(source)?;
    let value = match spec.protocol {
        RepositoryProtocol::ModelScope => format!("{}/api/v1/models/{repo}/repo", spec.origin),
        RepositoryProtocol::HuggingFace => {
            format!("{}/{repo}/resolve/{revision}/{file}", spec.origin)
        }
    };
    let mut url = reqwest::Url::parse(&value).map_err(|e| e.to_string())?;
    if spec.protocol == RepositoryProtocol::ModelScope {
        url.query_pairs_mut()
            .append_pair("Revision", revision)
            .append_pair("FilePath", file);
    }
    Ok(url)
}
fn commit_id(value: &Value) -> Result<String, String> {
    if value["Success"] == false || value["Code"].as_u64().is_some_and(|code| code != 200) {
        return Err("ModelScope 无法解析该分支或标签".into());
    }
    let id = value["Data"]["Commit"][0]["Id"]
        .as_str()
        .filter(|id| pinned(id))
        .ok_or("ModelScope 提交清单未返回有效的完整 SHA")?;
    Ok(id.to_owned())
}
fn normalize_modelscope(value: Value, sha: &str) -> Result<Value, String> {
    if value["Success"] == false || value["Code"].as_u64().is_some_and(|code| code != 200) {
        return Err(format!(
            "ModelScope：{}",
            value["Message"].as_str().unwrap_or("读取失败")
        ));
    }
    let entries = value["Data"]["Files"]
        .as_array()
        .or(value["Data"].as_array())
        .ok_or("ModelScope 缺少文件清单")?;
    if entries.len() >= 1000 {
        return Err("ModelScope 文件清单达到服务截断阈值，无法确认完整范围；请使用更小仓库".into());
    }
    let mut siblings = Vec::new();
    for entry in entries {
        if entry["Type"] == "tree" {
            continue;
        }
        let path = field(entry, "Path")?;
        let size = entry["Size"].as_u64().ok_or("ModelScope 文件缺少大小")?;
        let hash = field(entry, "Sha256")?;
        if hash.len() != 64 || !hash.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err("ModelScope 未提供有效的 SHA-256".into());
        }
        siblings.push(json!({"rfilename":path,"size":size,"lfs":{"size":size,"sha256":hash}}));
    }
    Ok(json!({"sha":sha,"source":"modelscope","siblings":siblings}))
}
pub(super) async fn modelscope_listing(repo: &str, revision: &str) -> Result<Value, String> {
    let client = client(false)?;
    let sha = if pinned(revision) {
        revision.to_owned()
    } else {
        let commits = bounded_json(
            client
                .get(format!(
                    "{}/api/v1/models/{repo}/commits",
                    origin("modelscope")?
                ))
                .query(&[("Ref", revision), ("PageNumber", "1"), ("PageSize", "1")])
                .send()
                .await
                .map_err(|e| e.to_string())?,
        )
        .await?;
        commit_id(&commits)?
    };
    let response = client
        .get(format!(
            "{}/api/v1/models/{repo}/repo/files",
            origin("modelscope")?
        ))
        .query(&[("Revision", sha.as_str()), ("Recursive", "true")])
        .send()
        .await
        .map_err(|e| e.to_string())?;
    normalize_modelscope(bounded_json(response).await?, &sha)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sources_have_distinct_real_protocols() {
        let sha = "a".repeat(40);
        let hf = download_url("hf-mirror", "org/model", &sha, "onnx/model.onnx").unwrap();
        assert_eq!(hf.host_str(), Some("hf-mirror.com"));
        let ms = download_url("modelscope", "org/model", &sha, "onnx/model.onnx").unwrap();
        assert_eq!(ms.path(), "/api/v1/models/org/model/repo");
        assert!(ms
            .query_pairs()
            .any(|(key, value)| key == "Revision" && value == sha));
        assert_ne!(
            resource_id("modelscope", "o/m", &sha, "a"),
            resource_id("huggingface", "o/m", &sha, "a")
        );
    }
    #[test]
    fn commits_pin_branch_without_using_file_last_commit() {
        let sha = "a".repeat(40);
        assert_eq!(commit_id(&json!({"Code":200,"Success":true,"Data":{"Commit":[{"Id":sha},{"Id":"b".repeat(40)}]}})).unwrap(),sha);
        assert!(commit_id(&json!({"Data":{"Commit":[{"Id":"shortsha"}]}})).is_err());
        assert!(commit_id(&json!({"Code":404,"Success":false})).is_err());
    }
    #[test]
    fn modelscope_requires_trusted_hash_and_filters_directories() {
        let sha = "a".repeat(40);
        let value = json!({"Code":200,"Data":{"Files":[{"Type":"tree","Path":"onnx"},{"Type":"blob","Path":"onnx/a","Size":12,"Sha256":"b".repeat(64),"Revision":"c".repeat(40)}]}});
        let result = normalize_modelscope(value, &sha).unwrap();
        assert_eq!(result["sha"], sha);
        assert_eq!(result["siblings"].as_array().unwrap().len(), 1);
        assert!(
            normalize_modelscope(json!({"Data":{"Files":[{"Path":"x","Size":1}]}}), &sha).is_err()
        );
    }
}
