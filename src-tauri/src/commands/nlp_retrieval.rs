//! Current-corpus lexical/dense exploration. Tantivy owns indexing and term statistics;
//! a configurable BM25 layer scores every matching posting before candidate selection.
//! Indexes are bounded, disposable RAM caches; existing corpora and experiment archives are untouched.
use super::nlp_vectors::{VectorDataset, VectorFilter};
use crate::task_manager::{manager, TaskContext, TaskError, TaskKind};
use jieba_rs::Jieba;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::{BTreeSet, HashMap, VecDeque};
use std::sync::{Arc, Mutex};
use std::time::Instant;
#[path = "nlp_retrieval/bm25.rs"]
mod bm25;
use bm25::Bm25Params;
use tantivy::postings::Postings;
use tantivy::query::Bm25StatisticsProvider;
use tantivy::schema::{Field, IndexRecordOption, Schema, TextFieldIndexing, TextOptions, STORED};
use tantivy::tokenizer::WhitespaceTokenizer;
use tantivy::{doc, DocAddress, DocSet, Index, IndexReader, TantivyDocument, Term, TERMINATED};

const ENGINE: &str = "tantivy-0.27.0/lml-configurable-bm25-v1";
const INDEX_FORMAT: &str = "tantivy-0.27.0/lexical-v1";
#[derive(Clone, Deserialize, Serialize, Default, specta::Type)]
#[serde(rename_all = "camelCase", default)]
pub struct LexicalOptions {
    pub lowercase: bool,
    pub stop_words: Vec<String>,
    pub dictionary: Vec<String>,
}
#[derive(Clone, Deserialize, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RetrievalDocument {
    pub line: usize,
    pub text: String,
    pub id: Option<String>,
    pub label: Option<String>,
}
#[derive(Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RetrievalRequest {
    pub collection_id: Option<String>,
    pub documents: Option<Vec<RetrievalDocument>>,
    pub query: String,
    pub vector: Option<Vec<f32>>,
    pub model: Option<String>,
    pub revision: Option<String>,
    pub fingerprint: Option<String>,
    pub top_k: usize,
    pub candidate_k: usize,
    pub rrf_constant: usize,
    #[serde(default)]
    pub bm25: Bm25Params,
    pub filter: Option<VectorFilter>,
    pub lexical: LexicalOptions,
}
#[derive(Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct QueryTerm {
    pub term: String,
    pub document_frequency: u64,
    pub idf: f64,
}
#[derive(Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TermContribution {
    pub term: String,
    pub frequency: usize,
    pub score: f32,
}
#[derive(Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RetrievalHit {
    pub id: String,
    pub line: usize,
    pub text: String,
    pub label: Option<String>,
    pub bm25_score: Option<f32>,
    pub dense_score: Option<f64>,
    pub bm25_rank: Option<usize>,
    pub dense_rank: Option<usize>,
    pub hybrid_rank: Option<usize>,
    pub rrf_score: f64,
    pub document_length: usize,
    pub terms: Vec<TermContribution>,
    pub explanation: Option<Value>,
}
#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RetrievalResult {
    pub engine: String,
    pub bm25: Bm25Params,
    pub corpus_fingerprint: String,
    pub index_fingerprint: String,
    pub documents: usize,
    pub searched: usize,
    pub average_length: f64,
    pub query_terms: Vec<QueryTerm>,
    pub hits: Vec<RetrievalHit>,
    pub index_cache_hit: bool,
    pub index_ms: f64,
    pub lexical_ms: f64,
    pub dense_ms: f64,
    pub fusion_ms: f64,
    pub total_ms: f64,
    pub truncated_documents: usize,
}
struct LexicalIndex {
    jieba: Jieba,
    _index: Index,
    reader: IndexReader,
    text_field: Field,
    row_field: Field,
    tokens: Vec<Vec<String>>,
    average_length: f64,
}
struct LexicalMatch {
    row: usize,
    score: f32,
    field_length: u32,
    terms: Vec<TermContribution>,
}

fn lexical_matches(
    index: &LexicalIndex,
    query_terms: &[QueryTerm],
    params: Bm25Params,
    eligible: &[bool],
    average_length: f32,
    checkpoint: &dyn Fn() -> Result<(), String>,
) -> Result<Vec<LexicalMatch>, String> {
    use tantivy::schema::Value as _;
    let searcher = index.reader.searcher();
    let mut matches: HashMap<usize, LexicalMatch> = HashMap::new();
    let mut rows: HashMap<DocAddress, usize> = HashMap::new();
    for (segment_ord, segment) in searcher.segment_readers().iter().enumerate() {
        checkpoint()?;
        let inverted = segment.inverted_index(index.text_field).map_err(err)?;
        let fieldnorms = segment
            .get_fieldnorms_reader(index.text_field)
            .map_err(err)?;
        for term in query_terms {
            checkpoint()?;
            let Some(mut postings) = inverted
                .read_postings(
                    &Term::from_field_text(index.text_field, &term.term),
                    IndexRecordOption::WithFreqs,
                )
                .map_err(err)?
            else {
                continue;
            };
            while postings.doc() != TERMINATED {
                checkpoint()?;
                let doc_id = postings.doc();
                if !segment.is_deleted(doc_id) {
                    let address = DocAddress::new(segment_ord as u32, doc_id);
                    let row = if let Some(row) = rows.get(&address) {
                        *row
                    } else {
                        let document: TantivyDocument = searcher.doc(address).map_err(err)?;
                        let row = document
                            .get_first(index.row_field)
                            .and_then(|v| v.as_u64())
                            .ok_or("索引源行丢失")? as usize;
                        if row >= eligible.len() {
                            return Err("索引源行越界".into());
                        }
                        rows.insert(address, row);
                        row
                    };
                    if eligible[row] {
                        let frequency = postings.term_freq();
                        let field_length = fieldnorms.fieldnorm(doc_id);
                        let score =
                            params.score(frequency, field_length, average_length, term.idf as f32);
                        let hit = matches.entry(row).or_insert_with(|| LexicalMatch {
                            row,
                            score: 0.0,
                            field_length,
                            terms: Vec::new(),
                        });
                        hit.score += score;
                        hit.terms.push(TermContribution {
                            term: term.term.clone(),
                            frequency: frequency as usize,
                            score,
                        });
                    }
                }
                postings.advance();
            }
        }
    }
    Ok(matches.into_values().collect())
}

fn bm25_explanation(
    hit: &LexicalMatch,
    params: Bm25Params,
    query_terms: &[QueryTerm],
    document_count: u64,
    average_length: f32,
) -> Value {
    serde_json::json!({
        "description": "Configurable BM25, sum of matching term contributions",
        "engine": ENGINE, "value": hit.score, "parameters": params,
        "formula": "sum(idf * (k1 + 1) * tf / (tf + k1 * (1 - b + b * dl / avgdl)))",
        "lengthSource": "tantivy-fieldnorm", "documentLength": hit.field_length,
        "averageLength": average_length, "documentCount": document_count,
        "details": hit.terms.iter().map(|term| {
            let stats = query_terms.iter().find(|stats| stats.term == term.term).unwrap();
            serde_json::json!({ "term": term.term, "frequency": term.frequency,
                "documentFrequency": stats.document_frequency, "idf": stats.idf, "value": term.score })
        }).collect::<Vec<_>>()
    })
}
type Cache = VecDeque<(String, Arc<LexicalIndex>)>;
#[derive(Clone, Default)]
pub struct RetrievalCache(Arc<Mutex<Cache>>);
fn err(error: impl std::fmt::Display) -> String {
    error.to_string()
}

fn analyzer(options: &LexicalOptions) -> Result<Jieba, String> {
    if options.stop_words.len() > 2000
        || options.dictionary.len() > 2000
        || options
            .stop_words
            .iter()
            .chain(&options.dictionary)
            .any(|word| {
                word.is_empty() || word.len() > 128 || word.chars().any(char::is_whitespace)
            })
    {
        return Err("停用词和领域词各最多 2000 个；每词 1–128 字节且不含空白。".into());
    }
    let mut jieba = Jieba::new();
    for word in &options.dictionary {
        jieba.add_word(word, None, None);
    }
    Ok(jieba)
}
fn terms(text: &str, jieba: &Jieba, options: &LexicalOptions) -> Vec<String> {
    // Preserve ASCII identifiers (E_CONN-42, foo.bar, C++), segment other words with Jieba.
    let mut tokens = Vec::new();
    let mut buffer = String::new();
    let mut ascii = false;
    let flush = |buffer: &mut String, ascii: bool, tokens: &mut Vec<String>| {
        if ascii {
            tokens.push(std::mem::take(buffer));
        } else {
            tokens.extend(
                jieba
                    .cut(buffer, true)
                    .into_iter()
                    .map(|word| word.word.to_string()),
            );
            buffer.clear();
        }
    };
    for c in text.chars() {
        let identifier = c.is_ascii_alphanumeric() || "_-.+#/".contains(c);
        if !buffer.is_empty() && identifier != ascii {
            flush(&mut buffer, ascii, &mut tokens);
        }
        ascii = identifier;
        buffer.push(c);
    }
    if !buffer.is_empty() {
        flush(&mut buffer, ascii, &mut tokens);
    }
    let stop: BTreeSet<String> = options
        .stop_words
        .iter()
        .map(|w| {
            if options.lowercase {
                w.to_lowercase()
            } else {
                w.clone()
            }
        })
        .collect();
    tokens
        .into_iter()
        .map(|w| {
            if options.lowercase {
                w.to_lowercase()
            } else {
                w
            }
        })
        .filter(|w| w.chars().any(char::is_alphanumeric) && !stop.contains(w))
        .collect()
}
fn key(doc: &RetrievalDocument) -> String {
    doc.id
        .clone()
        .unwrap_or_else(|| format!("line:{}", doc.line))
}
fn validate_documents(docs: &[RetrievalDocument]) -> Result<(), String> {
    if docs.is_empty()
        || docs.len() > 5000
        || docs.iter().map(|d| d.text.len()).sum::<usize>() > 8 * 1024 * 1024
    {
        return Err("探索语料需要 1–5000 条，总文本不超过 8 MiB；不会静默抽样。".into());
    }
    let mut ids = BTreeSet::new();
    let mut lines = BTreeSet::new();
    if docs.iter().any(|d| {
        d.text.trim().is_empty()
            || d.line == 0
            || !lines.insert(d.line)
            || d.id
                .as_ref()
                .is_some_and(|id| id.trim().is_empty() || id.len() > 512)
            || !ids.insert(key(d))
    }) {
        return Err("语料文本不得为空，源行和文档 ID 必须唯一。".into());
    }
    Ok(())
}
fn index_for(
    cache: &RetrievalCache,
    docs: &[RetrievalDocument],
    options: &LexicalOptions,
    fingerprint: &str,
    checkpoint: &dyn Fn() -> Result<(), String>,
) -> Result<(Arc<LexicalIndex>, bool), String> {
    let cache = &cache.0;
    {
        let mut entries = cache.lock().map_err(err)?;
        if let Some(position) = entries.iter().position(|(key, _)| key == fingerprint) {
            let entry = entries.remove(position).unwrap();
            let index = entry.1.clone();
            entries.push_back(entry);
            return Ok((index, true));
        }
    }
    let jieba = analyzer(options)?;
    let mut schema = Schema::builder();
    let text_field = schema.add_text_field(
        "body",
        TextOptions::default().set_indexing_options(
            TextFieldIndexing::default()
                .set_tokenizer("lexical")
                .set_index_option(IndexRecordOption::WithFreqs),
        ),
    );
    let row_field = schema.add_u64_field("row", STORED);
    let index = Index::create_in_ram(schema.build());
    index
        .tokenizers()
        .register("lexical", WhitespaceTokenizer::default());
    let mut writer = index
        .writer_with_num_threads::<TantivyDocument>(1, 20_000_000)
        .map_err(err)?;
    let mut tokens = Vec::with_capacity(docs.len());
    for (i, document) in docs.iter().enumerate() {
        checkpoint()?;
        let words = terms(&document.text, &jieba, options);
        if words.iter().any(|word| word.len() > 1024) {
            return Err("词项超过 1024 字节，请检查超长标识符。".into());
        }
        writer
            .add_document(doc!(row_field => i as u64, text_field => words.join(" ")))
            .map_err(err)?;
        tokens.push(words);
    }
    checkpoint()?;
    writer.commit().map_err(err)?;
    writer.wait_merging_threads().map_err(err)?;
    checkpoint()?;
    let reader = index.reader().map_err(err)?;
    let average_length = tokens.iter().map(Vec::len).sum::<usize>() as f64 / docs.len() as f64;
    let value = Arc::new(LexicalIndex {
        jieba,
        _index: index,
        reader,
        text_field,
        row_field,
        tokens,
        average_length,
    });
    let mut entries = cache.lock().map_err(err)?;
    entries.retain(|(key, _)| key != fingerprint);
    while entries.len() >= 2 {
        entries.pop_front();
    }
    entries.push_back((fingerprint.to_owned(), value.clone()));
    Ok((value, false))
}
fn matches_filter(
    document: &RetrievalDocument,
    row: Option<&super::nlp_vectors::VectorRow>,
    filter: Option<&VectorFilter>,
) -> bool {
    let Some(filter) = filter else {
        return true;
    };
    let value = match filter.field.as_str() {
        "label" => Some(
            document
                .label
                .clone()
                .map(Value::String)
                .unwrap_or(Value::Null),
        ),
        "id" => Some(
            document
                .id
                .clone()
                .map(Value::String)
                .unwrap_or(Value::Null),
        ),
        "documentId" => row.map(|r| {
            r.document_id
                .clone()
                .map(Value::String)
                .unwrap_or(Value::Null)
        }),
        field => row.and_then(|r| {
            r.metadata
                .get(field.strip_prefix("metadata.").unwrap_or(field))
                .cloned()
        }),
    };
    value.as_ref() == Some(&filter.value)
}
fn cosine(a: &[f32], b: &[f32]) -> Result<f64, String> {
    if a.len() != b.len() || a.is_empty() || a.iter().chain(b).any(|v| !v.is_finite()) {
        return Err("Query 与语料向量维度不一致或包含无效值。".into());
    }
    let dot = a
        .iter()
        .zip(b)
        .map(|(x, y)| *x as f64 * *y as f64)
        .sum::<f64>();
    let norm = |v: &[f32]| v.iter().map(|x| (*x as f64).powi(2)).sum::<f64>().sqrt();
    let divisor = norm(a) * norm(b);
    if divisor <= 0. {
        return Err("零向量不能计算余弦相似度。".into());
    }
    Ok((dot / divisor).clamp(-1., 1.))
}
fn explore(
    cache: &RetrievalCache,
    request: RetrievalRequest,
    dataset: Option<VectorDataset>,
    checkpoint: &dyn Fn() -> Result<(), String>,
) -> Result<RetrievalResult, String> {
    let started = Instant::now();
    request.bm25.validate()?;
    if request.query.trim().is_empty()
        || request.query.len() > 16384
        || !(1..=100).contains(&request.top_k)
        || request.candidate_k < request.top_k
        || request.candidate_k > 1000
        || !(1..=1000).contains(&request.rrf_constant)
    {
        return Err(
            "Query 需要 1–16 KiB 文本；Top-K 为 1–100，候选数为 Top-K–1000，RRF 常数为 1–1000。"
                .into(),
        );
    }
    if request
        .filter
        .as_ref()
        .is_some_and(|f| f.field.len() > 128 || f.value.is_array() || f.value.is_object())
    {
        return Err("筛选条件需要标量值和有效字段。".into());
    }
    let docs = if let Some(data) = &dataset {
        data.rows
            .iter()
            .map(|r| RetrievalDocument {
                line: r.line,
                text: r.text.clone(),
                id: r.id.clone(),
                label: r.label.clone(),
            })
            .collect()
    } else {
        request
            .documents
            .clone()
            .ok_or("请选择语料库或导入语料。")?
    };
    validate_documents(&docs)?;
    let canonical: Vec<_> = docs.iter().map(|d| (d.line, key(d), &d.text)).collect();
    let corpus_fingerprint = format!(
        "{:x}",
        crate::hash::hexd(Sha256::digest(serde_json::to_vec(&canonical).map_err(err)?))
    );
    let index_fingerprint = format!(
        "{:x}",
        crate::hash::hexd(Sha256::digest(
            serde_json::to_vec(&(INDEX_FORMAT, &corpus_fingerprint, &request.lexical))
                .map_err(err)?
        ))
    );
    checkpoint()?;
    let index_start = Instant::now();
    let (index, index_cache_hit) = index_for(
        cache,
        &docs,
        &request.lexical,
        &index_fingerprint,
        checkpoint,
    )?;
    let index_ms = index_start.elapsed().as_secs_f64() * 1000.;
    let eligible: Vec<bool> = docs
        .iter()
        .enumerate()
        .map(|(i, d)| {
            matches_filter(
                d,
                dataset.as_ref().and_then(|data| data.rows.get(i)),
                request.filter.as_ref(),
            )
        })
        .collect();
    let lexical_start = Instant::now();
    let searcher = index.reader.searcher();
    let words: BTreeSet<String> = terms(&request.query, &index.jieba, &request.lexical)
        .into_iter()
        .collect();
    if words.len() > 128 {
        return Err("Query 分词后最多 128 个不同词项，请缩短查询。".into());
    }
    let mut query_terms = Vec::new();
    let document_count = searcher.total_num_docs().map_err(err)?;
    let average_length =
        searcher.total_num_tokens(index.text_field).map_err(err)? as f32 / document_count as f32;
    for word in &words {
        let term = Term::from_field_text(index.text_field, word);
        let df = searcher.doc_freq(&term).map_err(err)?;
        query_terms.push(QueryTerm {
            term: word.clone(),
            document_frequency: df,
            idf: bm25::idf(df, document_count) as f64,
        });
    }
    // Score ALL matching postings using the requested parameters, then select candidates.
    // Never rerank a candidate pool selected with native/default BM25 parameters.
    let mut lexical = lexical_matches(
        &index,
        &query_terms,
        request.bm25,
        &eligible,
        average_length,
        checkpoint,
    )?;
    lexical.sort_by(|a, b| {
        b.score
            .total_cmp(&a.score)
            .then_with(|| key(&docs[a.row]).cmp(&key(&docs[b.row])))
    });
    lexical.truncate(request.candidate_k);
    let lexical_ms = lexical_start.elapsed().as_secs_f64() * 1000.;
    let dense_start = Instant::now();
    let mut dense = Vec::new();
    if let Some(vector) = &request.vector {
        let data = dataset.as_ref().ok_or("Dense 检索需要已有向量库。")?;
        for (i, row) in data.rows.iter().enumerate() {
            checkpoint()?;
            if eligible[i] {
                dense.push((i, cosine(vector, &row.vector)?));
            }
        }
        dense.sort_by(|a, b| {
            b.1.total_cmp(&a.1)
                .then_with(|| key(&docs[a.0]).cmp(&key(&docs[b.0])))
        });
        dense.truncate(request.candidate_k);
    }
    let dense_ms = dense_start.elapsed().as_secs_f64() * 1000.;
    let fusion_start = Instant::now();
    let mut hits: HashMap<usize, RetrievalHit> = HashMap::new();
    let make_hit = |i: usize| RetrievalHit {
        id: key(&docs[i]),
        line: docs[i].line,
        text: docs[i].text.clone(),
        label: docs[i].label.clone(),
        bm25_score: None,
        dense_score: None,
        bm25_rank: None,
        dense_rank: None,
        hybrid_rank: None,
        rrf_score: 0.,
        document_length: index.tokens[i].len(),
        terms: Vec::new(),
        explanation: None,
    };
    for (rank, matched) in lexical.iter().enumerate() {
        let hit = hits
            .entry(matched.row)
            .or_insert_with(|| make_hit(matched.row));
        hit.bm25_score = Some(matched.score);
        hit.bm25_rank = Some(rank + 1);
        hit.rrf_score += 1. / (request.rrf_constant + rank + 1) as f64;
    }
    for (rank, (i, score)) in dense.iter().enumerate() {
        let hit = hits.entry(*i).or_insert_with(|| make_hit(*i));
        hit.dense_score = Some(*score);
        hit.dense_rank = Some(rank + 1);
        hit.rrf_score += 1. / (request.rrf_constant + rank + 1) as f64;
    }
    if request.vector.is_some() {
        let mut fused: Vec<_> = hits
            .iter()
            .map(|(i, h)| (*i, h.rrf_score, h.id.clone()))
            .collect();
        fused.sort_by(|a, b| b.1.total_cmp(&a.1).then_with(|| a.2.cmp(&b.2)));
        for (rank, (i, _, _)) in fused.iter().enumerate() {
            hits.get_mut(i).unwrap().hybrid_rank = Some(rank + 1);
        }
    }
    hits.retain(|_, h| {
        [h.bm25_rank, h.dense_rank, h.hybrid_rank]
            .iter()
            .flatten()
            .any(|r| *r <= request.top_k)
    });
    for matched in &lexical {
        checkpoint()?;
        if let Some(hit) = hits.get_mut(&matched.row) {
            hit.explanation = Some(bm25_explanation(
                matched,
                request.bm25,
                &query_terms,
                document_count,
                average_length,
            ));
            hit.terms = matched.terms.clone();
        }
    }
    let mut hits: Vec<_> = hits.into_values().collect();
    hits.sort_by_key(|a| a.line);
    Ok(RetrievalResult {
        engine: ENGINE.into(),
        bm25: request.bm25,
        corpus_fingerprint,
        index_fingerprint,
        documents: docs.len(),
        searched: eligible.iter().filter(|v| **v).count(),
        average_length: index.average_length,
        query_terms,
        hits,
        index_cache_hit,
        index_ms,
        lexical_ms,
        dense_ms,
        fusion_ms: fusion_start.elapsed().as_secs_f64() * 1000.,
        total_ms: started.elapsed().as_secs_f64() * 1000.,
        truncated_documents: dataset.as_ref().map_or(0, |data| data.collection.truncated),
    })
}
#[tauri::command]
pub async fn nlp_retrieval_explore(
    cache: tauri::State<'_, RetrievalCache>,
    request: RetrievalRequest,
    on_task: crate::progress_channel::HostChannel<u64>,
) -> Result<RetrievalResult, TaskError> {
    if request.collection_id.is_some() == request.documents.is_some() {
        return Err(TaskError::invalid_input("请选择一种语料来源。"));
    }
    let cache = cache.inner().clone();
    let task = manager()?.submit(TaskKind::RetrievalAnalysis, move |context: TaskContext| {
        context.checkpoint()?;
        let dataset = request
            .collection_id
            .as_ref()
            .map(|id| super::nlp_vectors::read_store(id))
            .transpose()
            .map_err(TaskError::failed)?;
        if let Some(vector) = &request.vector {
            let data = dataset
                .as_ref()
                .ok_or_else(|| TaskError::invalid_input("向量检索需要本地向量库。"))?;
            let model = request
                .model
                .as_deref()
                .ok_or_else(|| TaskError::invalid_input("缺少 Query 模型。"))?;
            let spec =
                super::nlp_embedding_registry::model_spec(model).map_err(TaskError::failed)?;
            super::nlp_vectors::check_query_contract(
                &data.collection,
                model,
                request.revision.as_deref().unwrap_or(""),
                request.fingerprint.as_deref(),
                &spec.fingerprint,
            )
            .map_err(TaskError::invalid_input)?;
            if vector.len() != spec.dimensions || data.collection.dimensions != spec.dimensions {
                return Err(TaskError::invalid_input("向量维度与模型不一致。"));
            }
        }
        let result = explore(&cache, request, dataset, &|| {
            context.checkpoint().map_err(err)
        })
        .map_err(TaskError::failed)?;
        context.checkpoint()?;
        Ok(result)
    })?;
    if on_task.send(task.id).is_err() {
        let _ = crate::task_manager::task_cancel(task.id);
    }
    task.result().await
}

#[cfg(test)]
mod tests {
    use super::super::nlp_vectors::{Collection, VectorRow};
    use super::*;
    fn request(texts: &[&str], query: &str) -> RetrievalRequest {
        RetrievalRequest {
            collection_id: None,
            documents: Some(
                texts
                    .iter()
                    .enumerate()
                    .map(|(i, text)| RetrievalDocument {
                        line: i + 1,
                        id: Some(format!("doc-{i}")),
                        text: (*text).into(),
                        label: None,
                    })
                    .collect(),
            ),
            query: query.into(),
            vector: None,
            model: None,
            revision: None,
            fingerprint: None,
            top_k: 10,
            candidate_k: 50,
            rrf_constant: 60,
            bm25: Bm25Params::default(),
            filter: None,
            lexical: LexicalOptions {
                lowercase: true,
                ..Default::default()
            },
        }
    }
    #[test]
    fn tantivy_scores_equal_term_contributions_and_explain_length() {
        let result = explore(
            &RetrievalCache::default(),
            request(
                &["apple apple pear", "apple pear plum grape", "orange"],
                "apple pear",
            ),
            None,
            &|| Ok(()),
        )
        .unwrap();
        assert_eq!(result.hits.len(), 2);
        for hit in &result.hits {
            let sum: f32 = hit.terms.iter().map(|term| term.score).sum();
            assert!((sum - hit.bm25_score.unwrap()).abs() < 1e-5);
            let explanation = hit.explanation.as_ref().unwrap();
            assert_eq!(explanation["lengthSource"], "tantivy-fieldnorm");
            assert_eq!(explanation["documentLength"], hit.document_length);
            assert!((explanation["parameters"]["k1"].as_f64().unwrap() - 1.2).abs() < 1e-6);
            assert!(hit.dense_rank.is_none());
        }
        assert_eq!(
            result
                .query_terms
                .iter()
                .find(|term| term.term == "apple")
                .unwrap()
                .document_frequency,
            2
        );
        assert!((result.average_length - 8. / 3.).abs() < 1e-6);
    }
    #[test]
    fn filtering_precedes_candidates_and_preserves_global_idf() {
        let mut req = request(
            &[
                "unique unique unique",
                "unique longer text than the first",
                "other",
            ],
            "unique",
        );
        req.documents.as_mut().unwrap()[1].label = Some("selected".into());
        req.top_k = 1;
        req.candidate_k = 1;
        req.filter = Some(VectorFilter {
            field: "label".into(),
            value: Value::String("selected".into()),
        });
        let result = explore(&RetrievalCache::default(), req, None, &|| Ok(())).unwrap();
        assert_eq!(result.searched, 1);
        assert_eq!(result.hits[0].line, 2);
        assert_eq!(result.query_terms[0].document_frequency, 2);
        assert_eq!(result.documents, 3);
    }
    #[test]
    fn default_scores_and_each_term_match_native_tantivy_with_compressed_lengths() {
        use tantivy::collector::TopDocs;
        use tantivy::query::{BooleanQuery, Occur, Query, TermQuery};
        use tantivy::schema::Value as _;
        let texts: Vec<String> = [1, 3, 7, 41, 101, 257, 1025]
            .iter()
            .enumerate()
            .map(|(i, count)| format!("{} {} 中英混合", "apple ".repeat(*count), "pear ".repeat(i)))
            .chain(["orange".into(), "!!!".into()])
            .collect();
        let refs: Vec<&str> = texts.iter().map(String::as_str).collect();
        let req = request(&refs, "apple pear 中英 unknown");
        let cache = RetrievalCache::default();
        let (index, _) = index_for(
            &cache,
            req.documents.as_ref().unwrap(),
            &req.lexical,
            "native-score-parity",
            &|| Ok(()),
        )
        .unwrap();
        let result = explore(&cache, req, None, &|| Ok(())).unwrap();
        let query = BooleanQuery::new(
            result
                .query_terms
                .iter()
                .map(|term| {
                    (
                        Occur::Should,
                        Box::new(TermQuery::new(
                            Term::from_field_text(index.text_field, &term.term),
                            IndexRecordOption::WithFreqs,
                        )) as Box<dyn Query>,
                    )
                })
                .collect(),
        );
        let searcher = index.reader.searcher();
        let native = searcher
            .search(&query, &TopDocs::with_limit(refs.len()).order_by_score())
            .unwrap();
        assert_eq!(native.len(), result.hits.len());
        let mut saw_compressed_length = false;
        for (score, address) in native {
            let doc: TantivyDocument = searcher.doc(address).unwrap();
            let row = doc.get_first(index.row_field).unwrap().as_u64().unwrap() as usize;
            let hit = result.hits.iter().find(|hit| hit.line == row + 1).unwrap();
            assert!(
                (score - hit.bm25_score.unwrap()).abs() < 1e-5,
                "native={score}, custom={:?}",
                hit.bm25_score
            );
            for contribution in &hit.terms {
                let term = TermQuery::new(
                    Term::from_field_text(index.text_field, &contribution.term),
                    IndexRecordOption::WithFreqs,
                );
                assert!(
                    (term.explain(&searcher, address).unwrap().value() - contribution.score).abs()
                        < 1e-6
                );
            }
            let length = searcher
                .segment_reader(address.segment_ord)
                .get_fieldnorms_reader(index.text_field)
                .unwrap()
                .fieldnorm(address.doc_id);
            assert_eq!(hit.explanation.as_ref().unwrap()["documentLength"], length);
            saw_compressed_length |= length as usize != hit.document_length;
        }
        assert!(
            saw_compressed_length,
            "fixture must exercise Tantivy fieldnorm compression"
        );
    }
    #[test]
    fn custom_parameters_select_from_all_matches_and_keep_index_identity() {
        let long = format!("{} {}", "apple ".repeat(5), "filler ".repeat(100));
        let texts = ["apple", long.as_str()];
        let mut req = request(&texts, "apple");
        req.top_k = 1;
        req.candidate_k = 1;
        let cache = RetrievalCache::default();
        let native_params = explore(&cache, req, None, &|| Ok(())).unwrap();
        assert_eq!(native_params.hits[0].line, 1);
        let mut req = request(&texts, "apple");
        req.top_k = 1;
        req.candidate_k = 1;
        req.bm25 = Bm25Params { k1: 2.0, b: 0.0 };
        let custom = explore(&cache, req, None, &|| Ok(())).unwrap();
        // This document is outside the default top-1 pool, so default-pool reranking would fail.
        assert_eq!(custom.hits[0].line, 2);
        assert_eq!(native_params.index_fingerprint, custom.index_fingerprint);
        assert_eq!(custom.bm25, Bm25Params { k1: 2.0, b: 0.0 });
        let explanation = custom.hits[0].explanation.as_ref().unwrap();
        assert_eq!(explanation["parameters"]["k1"], 2.0);
        assert_eq!(explanation["parameters"]["b"], 0.0);
        assert_eq!(
            explanation["value"].as_f64().unwrap() as f32,
            custom.hits[0].bm25_score.unwrap()
        );
        let serialized = serde_json::to_value(&custom).unwrap();
        assert_eq!(serialized["bm25"]["b"], 0.0);
        assert!(serialized["engine"]
            .as_str()
            .unwrap()
            .contains("configurable-bm25"));
    }
    #[test]
    fn legacy_requests_default_parameters_and_invalid_requests_are_rejected() {
        let legacy = serde_json::json!({"collectionId":null,"documents":[{"line":1,"text":"x","id":null,"label":null}],
            "query":"x","topK":1,"candidateK":1,"rrfConstant":60,"lexical":{}});
        let req: RetrievalRequest = serde_json::from_value(legacy.clone()).unwrap();
        assert_eq!(req.bm25, Bm25Params::default());
        for params in [
            serde_json::json!({"k1":-1}),
            serde_json::json!({"b":2}),
            serde_json::json!({"k1":101}),
        ] {
            let mut value = legacy.clone();
            value["bm25"] = params;
            let req: RetrievalRequest = serde_json::from_value(value).unwrap();
            assert!(explore(&RetrievalCache::default(), req, None, &|| Ok(()))
                .err()
                .unwrap()
                .contains("BM25"));
        }
    }
    #[test]
    fn jieba_preserves_identifiers_and_applies_dictionary_and_stopwords() {
        let options = LexicalOptions {
            lowercase: true,
            stop_words: vec!["的".into()],
            dictionary: vec!["轻量工具箱".into()],
        };
        let jieba = analyzer(&options).unwrap();
        let words = terms("轻量工具箱的 E_CONN-42 foo.bar C++", &jieba, &options);
        assert!(words.contains(&"轻量工具箱".into()));
        for word in ["e_conn-42", "foo.bar", "c++"] {
            assert!(words.contains(&word.into()), "{words:?}");
        }
        assert!(!words.contains(&"的".into()));
    }
    #[test]
    fn empty_query_terms_and_oov_do_not_invent_lexical_matches() {
        let mut req = request(&["lexical empty stop", "only words"], "the");
        req.lexical.stop_words = vec!["the".into()];
        let result = explore(&RetrievalCache::default(), req, None, &|| Ok(())).unwrap();
        assert!(result.query_terms.is_empty());
        assert!(result.hits.is_empty());
        let result = explore(
            &RetrievalCache::default(),
            request(&["somewhere"], "nowhere"),
            None,
            &|| Ok(()),
        )
        .unwrap();
        assert_eq!(result.query_terms[0].document_frequency, 0);
        assert!(result.hits.is_empty());
    }
    #[test]
    fn fingerprint_changes_with_analyzer_and_not_query() {
        let cache = RetrievalCache::default();
        let first = explore(
            &cache,
            request(&["CacheFingerprintOne", "second"], "first"),
            None,
            &|| Ok(()),
        )
        .unwrap();
        let second = explore(
            &cache,
            request(&["CacheFingerprintOne", "second"], "second"),
            None,
            &|| Ok(()),
        )
        .unwrap();
        assert_eq!(first.index_fingerprint, second.index_fingerprint);
        // Cache eviction by parallel tests is permitted; fingerprint identity is the contract.
        let mut req = request(&["CacheFingerprintOne", "second"], "first");
        req.lexical.lowercase = false;
        let third = explore(&cache, req, None, &|| Ok(())).unwrap();
        assert_eq!(first.corpus_fingerprint, third.corpus_fingerprint);
        assert_ne!(first.index_fingerprint, third.index_fingerprint);
    }
    #[test]
    fn cancellation_and_invalid_input_are_reported() {
        let cancelled = explore(
            &RetrievalCache::default(),
            request(&["cancelled document"], "document"),
            None,
            &|| Err("cancelled".into()),
        );
        assert!(cancelled.err().unwrap().contains("cancelled"));
        let mut req = request(&["duplicate", "another"], "text");
        req.documents.as_mut().unwrap()[1].line = 1;
        assert!(explore(&RetrievalCache::default(), req, None, &|| Ok(())).is_err());
        let mut req = request(&["x"], "x");
        req.candidate_k = 1;
        req.top_k = 2;
        assert!(explore(&RetrievalCache::default(), req, None, &|| Ok(())).is_err());
    }
    #[test]
    fn hybrid_keeps_independent_candidates_and_stable_ties() {
        let mut req = request(
            &["lexical_target", "semantic equivalent", "unrelated"],
            "lexical_target",
        );
        let documents = req.documents.take().unwrap();
        let dataset = VectorDataset {
            collection: Collection {
                id: "test".into(),
                name: "test".into(),
                model: "test".into(),
                revision: "test".into(),
                dimensions: 2,
                count: 3,
                created_at: "test".into(),
                truncated: 0,
                source: "test".into(),
                fingerprint: None,
                embedding_config: None,
            },
            rows: documents
                .into_iter()
                .enumerate()
                .map(|(i, d)| VectorRow {
                    line: d.line,
                    text: d.text,
                    id: d.id,
                    label: d.label,
                    document_id: None,
                    metadata: Default::default(),
                    tokens: 1,
                    used_tokens: 1,
                    vector: if i == 1 { vec![1., 0.] } else { vec![0., 1.] },
                })
                .collect(),
        };
        req.vector = Some(vec![1., 0.]);
        req.candidate_k = 1;
        req.top_k = 1;
        let result = explore(&RetrievalCache::default(), req, Some(dataset), &|| Ok(())).unwrap();
        assert_eq!(result.hits.len(), 2);
        let lexical = result.hits.iter().find(|h| h.id == "doc-0").unwrap();
        let dense = result.hits.iter().find(|h| h.id == "doc-1").unwrap();
        assert_eq!(lexical.bm25_rank, Some(1));
        assert_eq!(lexical.dense_rank, None);
        assert_eq!(dense.dense_rank, Some(1));
        assert_eq!(dense.bm25_rank, None);
        assert!((lexical.rrf_score - 1. / 61.).abs() < 1e-10);
        assert_eq!(lexical.hybrid_rank, Some(1));
    }
}
