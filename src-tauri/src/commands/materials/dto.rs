use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Deserialize, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MaterialRef {
    pub collection: String,
    pub revision: String,
    pub name: String,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MaterialItem {
    pub asset: MaterialRef,
    pub version: String,
    pub svg: String,
    pub width: u32,
    pub height: u32,
    pub style: String,
    pub license: String,
    pub source_url: String,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MaterialCollection {
    pub id: String,
    pub name: String,
    pub license: String,
    pub license_url: String,
    pub source_url: String,
    pub version: Option<String>,
    pub count: u32,
    pub cached_at: Option<String>,
    pub error: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MaterialSearchRequest {
    pub query: String,
    pub collection: String,
    pub style: String,
    pub offset: u32,
    pub limit: u32,
    pub offline: bool,
    pub refresh: bool,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MaterialSearchResult {
    pub items: Vec<MaterialItem>,
    pub total: u32,
    pub offset: u32,
    pub expanded_queries: Vec<String>,
    pub collections: Vec<MaterialCollection>,
}

#[derive(Clone, Debug, Deserialize, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MaterialExportRequest {
    pub items: Vec<MaterialRef>,
    pub format: String,
    pub size: u32,
    pub color: String,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MaterialProgress {
    pub key: String,
    pub status: String,
    pub completed: u32,
    pub total: u32,
    pub error: Option<String>,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MaterialExportResult {
    pub path: String,
    pub files: u32,
}

#[derive(Clone, Debug, Deserialize, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MaterialImageSearchRequest {
    pub query: String,
    pub orientation: String,
    pub order_by: String,
    pub min_long_edge: u32,
    pub page: u32,
}

#[derive(Clone, Debug, Deserialize, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MaterialImage {
    pub id: String,
    pub title: String,
    pub creator: Option<String>,
    pub creator_url: Option<String>,
    pub source_url: Option<String>,
    pub original_url: Option<String>,
    pub thumbnail_url: String,
    pub preview_url: String,
    pub provider: String,
    pub source: String,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub license: String,
    pub license_version: String,
    pub license_url: Option<String>,
    pub attribution: String,
    pub retrieved_at: String,
    pub download_allowed: bool,
    pub restriction: Option<String>,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MaterialImageSearchResult {
    pub items: Vec<MaterialImage>,
    pub page: u32,
    pub page_count: u32,
    pub result_count: u32,
    pub filtered_count: u32,
    pub search_query: String,
    pub cached: bool,
    pub retrieved_at: String,
    pub remaining_requests: Option<u32>,
    pub request_limit: Option<u32>,
}

#[derive(Clone, Debug, Deserialize, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MaterialImageExportRequest {
    pub items: Vec<MaterialImageRef>,
}

#[derive(Clone, Debug, Deserialize, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MaterialImageRef {
    pub id: String,
    pub license: String,
    pub license_version: String,
    pub license_url: String,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MaterialImageProgress {
    pub key: String,
    pub status: String,
    pub bytes: u64,
    pub total_bytes: Option<u64>,
    pub error: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MaterialLogoRef {
    pub source: String,
    pub revision: String,
    pub id: String,
    pub content_hash: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MaterialLogo {
    pub asset: MaterialLogoRef,
    pub name: String,
    pub variant: String,
    pub theme: String,
    pub preview_url: String,
    pub brand_url: Option<String>,
    pub guidelines_url: Option<String>,
    pub integrity: Option<String>,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MaterialLogoSource {
    pub id: String,
    pub name: String,
    pub url: String,
    pub license: String,
    pub license_url: String,
    pub count: u32,
    pub excluded_count: u32,
    pub cached_at: Option<String>,
    pub error: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MaterialLogoSearchRequest {
    pub query: String,
    pub source: String,
    pub theme: String,
    pub offset: u32,
    pub limit: u32,
    pub refresh: bool,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MaterialLogoSearchResult {
    pub items: Vec<MaterialLogo>,
    pub total: u32,
    pub offset: u32,
    pub sources: Vec<MaterialLogoSource>,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MaterialLogoPrepared {
    pub asset: MaterialLogoRef,
    pub svg: String,
    pub width: f32,
    pub height: f32,
}
