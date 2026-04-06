use calamine::{Data, Reader, open_workbook_auto};
use rust_xlsxwriter::{Formula, Workbook};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::Path;

use crate::paths::{quote_data_dir, quote_index_path, quote_item_path, quote_settings_path};

const TEMPLATE_VERSION: &str = "lml-quote-v1";
const DEFAULT_PERSON_TYPES: &[&str] = &[
    "Infra", "前端", "后端", "测试", "UI/UX", "算法", "业务", "设计", "管理", "运维",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuotePersonType {
    pub type_name: String,
    pub unit_price_man_yen: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuotePriceTemplate {
    pub id: String,
    pub name: String,
    pub person_types: Vec<QuotePersonType>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuoteSettings {
    pub price_templates: Vec<QuotePriceTemplate>,
}

impl Default for QuoteSettings {
    fn default() -> Self {
        Self {
            price_templates: vec![QuotePriceTemplate {
                id: "default-template".to_string(),
                name: "默认人员价格体系".to_string(),
                person_types: DEFAULT_PERSON_TYPES
                    .iter()
                    .map(|name| QuotePersonType {
                        type_name: (*name).to_string(),
                        unit_price_man_yen: 100,
                    })
                    .collect(),
            }],
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuoteColumnVisibility {
    pub work_detail: bool,
    pub remark: bool,
}

impl Default for QuoteColumnVisibility {
    fn default() -> Self {
        Self {
            work_detail: true,
            remark: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuoteRow {
    pub seq: u32,
    pub categories: Vec<String>,
    pub work_item: String,
    pub work_detail: String,
    pub person_months: f64,
    pub person_type: String,
    pub unit_price: i64,
    pub unit_price_with_jhc: i64,
    pub total_price: f64,
    pub total_price_with_jhc: f64,
    pub remark: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuoteListItem {
    pub id: String,
    pub project_name: String,
    pub customer_name: String,
    pub version: String,
    pub template_id: String,
    pub category_depth: u8,
    pub include_jhc: bool,
    pub created_at: i64,
    pub updated_at: i64,
    pub total_person_months: f64,
    pub total_price: f64,
    pub total_price_with_jhc: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuoteDetail {
    pub meta: QuoteListItem,
    pub column_visibility: QuoteColumnVisibility,
    pub rows: Vec<QuoteRow>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub override_template: Option<QuotePriceTemplate>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuoteCreateInput {
    pub project_name: String,
    pub customer_name: String,
    pub version: String,
    pub template_id: String,
    pub category_depth: u8,
    pub include_jhc: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuoteUpdateMetaInput {
    #[serde(alias = "quote_id")]
    pub quote_id: String,
    pub project_name: String,
    pub customer_name: String,
    pub version: String,
    pub template_id: String,
    pub category_depth: u8,
    pub include_jhc: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuoteSaveSheetInput {
    #[serde(alias = "id", alias = "quote_id")]
    pub quote_id: String,
    pub rows: Vec<QuoteRow>,
    pub column_visibility: QuoteColumnVisibility,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub override_template: Option<QuotePriceTemplate>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuoteImportMetaInput {
    pub project_name: String,
    pub customer_name: String,
    pub version: String,
}

fn now_ts() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn round3(v: f64) -> f64 {
    (v * 1000.0).round() / 1000.0
}

fn ceil_jhc(unit: i64) -> i64 {
    ((unit as f64) / 0.92).ceil() as i64
}

fn write_json<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let body = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
    std::fs::write(path, body).map_err(|e| e.to_string())
}

fn read_json_or_default<T>(path: &Path) -> Result<T, String>
where
    T: for<'de> Deserialize<'de> + Default,
{
    if !path.exists() {
        return Ok(T::default());
    }
    let s = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
    serde_json::from_str(&s).map_err(|e| e.to_string())
}

fn load_index() -> Result<Vec<QuoteListItem>, String> {
    read_json_or_default(&quote_index_path())
}

fn save_index(index: &[QuoteListItem]) -> Result<(), String> {
    write_json(&quote_index_path(), index)
}

fn load_detail(id: &str) -> Result<QuoteDetail, String> {
    read_json_or_default(&quote_item_path(id))
}

fn save_detail(detail: &QuoteDetail) -> Result<(), String> {
    write_json(&quote_item_path(&detail.meta.id), detail)
}

fn get_template<'a>(settings: &'a QuoteSettings, template_id: &str) -> Option<&'a QuotePriceTemplate> {
    settings.price_templates.iter().find(|t| t.id == template_id)
}

fn template_price_map(template: &QuotePriceTemplate) -> HashMap<String, i64> {
    let mut map = HashMap::new();
    for p in &template.person_types {
        map.insert(p.type_name.clone(), p.unit_price_man_yen);
    }
    map
}

fn recalc_rows(rows: &mut [QuoteRow], detail: &QuoteDetail, base_template: &QuotePriceTemplate) -> Result<(), String> {
    let template = detail.override_template.as_ref().unwrap_or(base_template);
    let prices = template_price_map(template);
    let mut unique = HashSet::new();
    for (i, row) in rows.iter_mut().enumerate() {
        row.seq = (i + 1) as u32;
        let work_key = row.work_item.trim().to_string();
        if work_key.is_empty() {
            return Err(format!("第 {} 行工作项不能为空", i + 1));
        }
        if !unique.insert(work_key.clone()) {
            return Err(format!("工作项重复：{}", work_key));
        }
        let unit = prices
            .get(&row.person_type)
            .copied()
            .ok_or_else(|| format!("第 {} 行人员类型不存在：{}", i + 1, row.person_type))?;
        row.person_months = round3(row.person_months.max(0.0));
        row.unit_price = unit;
        row.unit_price_with_jhc = ceil_jhc(unit);
        row.total_price = round3(row.person_months * unit as f64);
        row.total_price_with_jhc = round3(if detail.meta.include_jhc {
            row.person_months * row.unit_price_with_jhc as f64
        } else {
            0.0
        });
    }
    Ok(())
}

fn recalc_meta_totals(meta: &mut QuoteListItem, rows: &[QuoteRow]) {
    meta.total_person_months = round3(rows.iter().map(|r| r.person_months).sum());
    meta.total_price = round3(rows.iter().map(|r| r.total_price).sum());
    meta.total_price_with_jhc = round3(rows.iter().map(|r| r.total_price_with_jhc).sum());
}

fn update_index_meta(meta: &QuoteListItem) -> Result<(), String> {
    let mut index = load_index()?;
    if let Some(item) = index.iter_mut().find(|x| x.id == meta.id) {
        *item = meta.clone();
    }
    save_index(&index)
}

fn make_quote_id() -> String {
    format!("q-{}-{}", now_ts(), std::process::id())
}

pub fn get_settings() -> Result<QuoteSettings, String> {
    let path = quote_settings_path();
    if !path.exists() {
        let cfg = QuoteSettings::default();
        write_json(&path, &cfg)?;
        return Ok(cfg);
    }
    let mut cfg: QuoteSettings = read_json_or_default(&path)?;
    if cfg.price_templates.is_empty() {
        cfg = QuoteSettings::default();
        write_json(&path, &cfg)?;
    }
    Ok(cfg)
}

pub fn save_settings(cfg: &QuoteSettings) -> Result<(), String> {
    if cfg.price_templates.is_empty() {
        return Err("至少保留一个模板".to_string());
    }
    write_json(&quote_settings_path(), cfg)
}

pub fn list_quotes() -> Result<Vec<QuoteListItem>, String> {
    let mut list = load_index()?;
    list.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    Ok(list)
}

pub fn create_quote(input: QuoteCreateInput) -> Result<QuoteDetail, String> {
    std::fs::create_dir_all(quote_data_dir()).map_err(|e| e.to_string())?;
    let settings = get_settings()?;
    if get_template(&settings, &input.template_id).is_none() {
        return Err("所选人员价格模板不存在".to_string());
    }
    let now = now_ts();
    let meta = QuoteListItem {
        id: make_quote_id(),
        project_name: input.project_name.trim().to_string(),
        customer_name: input.customer_name.trim().to_string(),
        version: input.version.trim().to_string(),
        template_id: input.template_id,
        category_depth: input.category_depth.max(1),
        include_jhc: input.include_jhc,
        created_at: now,
        updated_at: now,
        total_person_months: 0.0,
        total_price: 0.0,
        total_price_with_jhc: 0.0,
    };
    let detail = QuoteDetail {
        meta: meta.clone(),
        column_visibility: QuoteColumnVisibility::default(),
        rows: Vec::new(),
        override_template: None,
    };
    let mut idx = load_index()?;
    idx.push(meta);
    save_index(&idx)?;
    save_detail(&detail)?;
    Ok(detail)
}

pub fn get_quote(quote_id: &str) -> Result<QuoteDetail, String> {
    load_detail(quote_id)
}

pub fn update_quote_meta(input: QuoteUpdateMetaInput) -> Result<QuoteDetail, String> {
    let settings = get_settings()?;
    let mut detail = load_detail(&input.quote_id)?;
    let base_template = get_template(&settings, &input.template_id).ok_or_else(|| "模板不存在".to_string())?;
    detail.meta.project_name = input.project_name.trim().to_string();
    detail.meta.customer_name = input.customer_name.trim().to_string();
    detail.meta.version = input.version.trim().to_string();
    detail.meta.template_id = input.template_id;
    detail.meta.category_depth = input.category_depth.max(1);
    detail.meta.include_jhc = input.include_jhc;
    recalc_rows(&mut detail.rows, &detail, base_template)?;
    detail.meta.updated_at = now_ts();
    recalc_meta_totals(&mut detail.meta, &detail.rows);
    save_detail(&detail)?;
    update_index_meta(&detail.meta)?;
    Ok(detail)
}

pub fn save_quote_sheet(input: QuoteSaveSheetInput) -> Result<QuoteDetail, String> {
    let settings = get_settings()?;
    let mut detail = load_detail(&input.quote_id)?;
    detail.override_template = input.override_template;
    detail.column_visibility = input.column_visibility;
    detail.rows = input.rows;
    let base_template = get_template(&settings, &detail.meta.template_id).ok_or_else(|| "模板不存在".to_string())?;
    recalc_rows(&mut detail.rows, &detail, base_template)?;
    detail.meta.updated_at = now_ts();
    recalc_meta_totals(&mut detail.meta, &detail.rows);
    save_detail(&detail)?;
    update_index_meta(&detail.meta)?;
    Ok(detail)
}

pub fn delete_quote(quote_id: &str) -> Result<(), String> {
    let mut idx = load_index()?;
    idx.retain(|x| x.id != quote_id);
    save_index(&idx)?;
    let file = quote_item_path(quote_id);
    if file.exists() {
        std::fs::remove_file(file).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn as_string(cell: &Data) -> String {
    match cell {
        Data::String(s) => s.trim().to_string(),
        Data::Float(v) => v.to_string(),
        Data::Int(v) => v.to_string(),
        Data::Bool(v) => {
            if *v {
                "true".to_string()
            } else {
                "false".to_string()
            }
        }
        _ => String::new(),
    }
}

fn as_f64(cell: &Data) -> Option<f64> {
    match cell {
        Data::Float(v) => Some(*v),
        Data::Int(v) => Some(*v as f64),
        Data::String(s) => s.trim().parse::<f64>().ok(),
        _ => None,
    }
}

fn default_export_path(detail: &QuoteDetail, language: &str) -> String {
    let home = dirs::home_dir().unwrap_or_else(|| std::path::PathBuf::from("."));
    let fname = format!("quote-{}-{}.xlsx", detail.meta.id, language);
    home.join("Downloads")
        .join(fname)
        .to_string_lossy()
        .to_string()
}

pub fn export_quote_excel(quote_id: &str, language: &str, target_path: Option<&str>) -> Result<String, String> {
    let detail = load_detail(quote_id)?;
    let settings = get_settings()?;
    let template = detail
        .override_template
        .clone()
        .or_else(|| get_template(&settings, &detail.meta.template_id).cloned())
        .ok_or_else(|| "模板不存在".to_string())?;
    let lang = if language.eq_ignore_ascii_case("ja") { "ja" } else { "zh" };
    let out = target_path
        .map(|x| x.to_string())
        .filter(|x| !x.trim().is_empty())
        .unwrap_or_else(|| default_export_path(&detail, lang));

    let mut wb = Workbook::new();
    let meta = wb.add_worksheet();
    meta.set_name("QuoteMeta").map_err(|e| e.to_string())?;
    meta.write_string(0, 0, "TemplateVersion")
        .map_err(|e| e.to_string())?;
    meta.write_string(0, 1, TEMPLATE_VERSION)
        .map_err(|e| e.to_string())?;
    meta.write_string(1, 0, "TemplateId")
        .map_err(|e| e.to_string())?;
    meta.write_string(1, 1, &detail.meta.template_id)
        .map_err(|e| e.to_string())?;
    meta.write_string(2, 0, "CategoryDepth")
        .map_err(|e| e.to_string())?;
    meta.write_number(2, 1, detail.meta.category_depth as f64)
        .map_err(|e| e.to_string())?;
    meta.write_string(3, 0, "IncludeJhc")
        .map_err(|e| e.to_string())?;
    meta.write_boolean(3, 1, detail.meta.include_jhc)
        .map_err(|e| e.to_string())?;
    meta.write_string(4, 0, "Language")
        .map_err(|e| e.to_string())?;
    meta.write_string(4, 1, lang).map_err(|e| e.to_string())?;
    meta.write_string(5, 0, "TemplateName")
        .map_err(|e| e.to_string())?;
    meta.write_string(5, 1, &template.name)
        .map_err(|e| e.to_string())?;

    let headers_zh = [
        "序号",
        "分类路径",
        "工作项",
        "工作项详细",
        "工数（人月）",
        "人员类型",
        "单价（万円）",
        "单价+JHC（万円）",
        "总价（万円）",
        "总价+JHC（万円）",
        "备注",
    ];
    let headers_ja = [
        "No.",
        "分類パス",
        "作業項目",
        "作業詳細",
        "工数（人月）",
        "人材タイプ",
        "単価（万円）",
        "単価+JHC（万円）",
        "合計（万円）",
        "合計+JHC（万円）",
        "備考",
    ];
    let headers = if lang == "ja" { &headers_ja } else { &headers_zh };
    let sheet = wb.add_worksheet();
    sheet.set_name("QuoteRows").map_err(|e| e.to_string())?;
    for (i, h) in headers.iter().enumerate() {
        sheet
            .write_string(0, i as u16, *h)
            .map_err(|e| e.to_string())?;
    }
    for (i, r) in detail.rows.iter().enumerate() {
        let rr = (i + 1) as u32;
        sheet
            .write_number(rr, 0, (i + 1) as f64)
            .map_err(|e| e.to_string())?;
        sheet
            .write_string(rr, 1, r.categories.join(" / "))
            .map_err(|e| e.to_string())?;
        sheet.write_string(rr, 2, &r.work_item).map_err(|e| e.to_string())?;
        sheet
            .write_string(rr, 3, &r.work_detail)
            .map_err(|e| e.to_string())?;
        sheet
            .write_number(rr, 4, r.person_months)
            .map_err(|e| e.to_string())?;
        sheet
            .write_string(rr, 5, &r.person_type)
            .map_err(|e| e.to_string())?;
        sheet
            .write_number(rr, 6, r.unit_price as f64)
            .map_err(|e| e.to_string())?;
        let excel_row = i + 2;
        sheet
            .write_formula(rr, 7, Formula::new(format!("=CEILING(G{}/0.92,1)", excel_row)))
            .map_err(|e| e.to_string())?;
        sheet
            .write_formula(rr, 8, Formula::new(format!("=G{}*E{}", excel_row, excel_row)))
            .map_err(|e| e.to_string())?;
        sheet
            .write_formula(rr, 9, Formula::new(format!("=H{}*E{}", excel_row, excel_row)))
            .map_err(|e| e.to_string())?;
        sheet.write_string(rr, 10, &r.remark).map_err(|e| e.to_string())?;
    }
    wb.save(&out).map_err(|e| e.to_string())?;
    Ok(out)
}

pub fn import_quote_excel(path: &str, meta: QuoteImportMetaInput) -> Result<QuoteDetail, String> {
    let mut wb = open_workbook_auto(path).map_err(|e| e.to_string())?;
    let meta_sheet = wb
        .worksheet_range("QuoteMeta")
        .map_err(|e| format!("读取 QuoteMeta 失败: {}", e))?;
    let rows_sheet = wb
        .worksheet_range("QuoteRows")
        .map_err(|e| format!("读取 QuoteRows 失败: {}", e))?;

    let mut m = HashMap::new();
    for row in meta_sheet.rows() {
        if row.len() >= 2 {
            m.insert(as_string(&row[0]), as_string(&row[1]));
        }
    }
    if m.get("TemplateVersion").map(|x| x.as_str()).unwrap_or_default() != TEMPLATE_VERSION {
        return Err("导入失败：模板版本不匹配".to_string());
    }
    let template_id = m
        .get("TemplateId")
        .cloned()
        .ok_or_else(|| "导入失败：缺少 TemplateId".to_string())?;
    let category_depth = m
        .get("CategoryDepth")
        .and_then(|x| x.parse::<u8>().ok())
        .unwrap_or(1);
    let include_jhc = matches!(
        m.get("IncludeJhc").map(|x| x.as_str()).unwrap_or("false"),
        "true" | "TRUE" | "1"
    );

    let mut rows = Vec::new();
    for (i, row) in rows_sheet.rows().enumerate() {
        if i == 0 {
            continue;
        }
        let work_item = row.get(2).map(as_string).unwrap_or_default();
        if work_item.trim().is_empty() {
            continue;
        }
        let person_type = row.get(5).map(as_string).unwrap_or_default();
        if person_type.trim().is_empty() {
            return Err(format!("第 {} 行人员类型不能为空", i + 1));
        }
        let person_months = row
            .get(4)
            .and_then(as_f64)
            .ok_or_else(|| format!("第 {} 行工数无效", i + 1))?;
        let categories = row
            .get(1)
            .map(as_string)
            .unwrap_or_default()
            .split('/')
            .map(|x| x.trim().to_string())
            .filter(|x| !x.is_empty())
            .collect::<Vec<_>>();
        rows.push(QuoteRow {
            seq: i as u32,
            categories,
            work_item,
            work_detail: row.get(3).map(as_string).unwrap_or_default(),
            person_months,
            person_type,
            unit_price: 0,
            unit_price_with_jhc: 0,
            total_price: 0.0,
            total_price_with_jhc: 0.0,
            remark: row.get(10).map(as_string).unwrap_or_default(),
        });
    }

    let created = create_quote(QuoteCreateInput {
        project_name: meta.project_name,
        customer_name: meta.customer_name,
        version: meta.version,
        template_id,
        category_depth,
        include_jhc,
    })?;
    save_quote_sheet(QuoteSaveSheetInput {
        quote_id: created.meta.id,
        rows,
        column_visibility: QuoteColumnVisibility::default(),
        override_template: None,
    })
}
