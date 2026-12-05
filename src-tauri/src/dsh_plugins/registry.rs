//! 直接读 npm registry 的 HTTP 接口，取代 \`pnpm view\`。
//!
//! 为什么不用 pnpm：Windows 上的 pnpm 是 .cmd 批处理垫片，即使带 CREATE_NO_WINDOW，
//! 经由命令解释器启动仍可能闪出控制台窗口。读 registry 只是发一个 GET，
//! 用 reqwest（项目已有）就能拿到 dist-tags 与发布时间，页面打开时不再启动任何进程。

use std::collections::BTreeMap;
use std::time::Duration;

/// 一次查询的结果：所有 dist-tags 与每个版本的发布时间。
#[derive(Debug, Default, Clone)]
pub(crate) struct DistTags {
    pub tags: BTreeMap<String, String>,
    pub published: BTreeMap<String, String>,
    /// registry 响应里 versions 的键，即所有已发布版本（含未过冷却期的）。
    pub versions: Vec<String>,
}

fn runtime() -> Result<tokio::runtime::Runtime, String> {
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|error| error.to_string())
}

/// 查询单个包的 dist-tags 与发布时间。失败返回带原因的 Err，由调用方决定是否回退。
pub(crate) fn dist_tags(registry: &str, name: &str) -> Result<DistTags, String> {
    let base = if registry.trim().is_empty() {
        "https://registry.npmjs.org/".to_string()
    } else {
        registry.trim().trim_end_matches('/').to_string() + "/"
    };
    // 作用域包需要把 / 编码成 %2f，两个大源都接受这种写法。
    let encoded = name.replace('/', "%2f");
    let url = format!("{base}{encoded}");

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .user_agent("lml-tool-dsh-plugins/1")
        .build()
        .map_err(|error| error.to_string())?;
    // 注意：不能用 application/vnd.npm.install-v1+json，它不含 time 字段（发布时间）。
    let request = async move {
        let response = client
            .get(&url)
            .send()
            .await
            .map_err(|error| error.to_string())?;
        if !response.status().is_success() {
            return Err(format!("{} {}", response.status(), url));
        }
        response
            .json::<serde_json::Value>()
            .await
            .map_err(|error| error.to_string())
    };

    let body = runtime()?.block_on(request)?;
    let mut dist = DistTags::default();
    if let Some(tags) = body.get("dist-tags").and_then(|value| value.as_object()) {
        for (tag, value) in tags {
            if let Some(version) = value.as_str() {
                dist.tags.insert(tag.clone(), version.to_string());
            }
        }
    }
    if let Some(times) = body.get("time").and_then(|value| value.as_object()) {
        for (version, value) in times {
            if let Some(time) = value.as_str() {
                dist.published.insert(version.clone(), time.to_string());
            }
        }
    }
    if let Some(versions) = body.get("versions").and_then(|value| value.as_object()) {
        dist.versions = versions.keys().cloned().collect();
    }
    if dist.tags.is_empty() {
        return Err(format!("{name} 没有 dist-tags"));
    }
    Ok(dist)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore]
    fn live_registry_lookup() {
        let dist = dist_tags("https://registry.npmjs.org/", "dsh-open-artifact").expect("lookup");
        assert!(dist.tags.contains_key("latest"));
        assert!(dist
            .published
            .contains_key(dist.tags.get("latest").unwrap()));
    }
}
