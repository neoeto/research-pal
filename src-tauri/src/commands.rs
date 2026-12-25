use crate::bridge;
use crate::browser;
use crate::db;
use crate::ingest;
use crate::llm;
use crate::models::{
    AppSettings, BrowserWindowStatus, ChatMessage, ChatSession, Citation, ExtensionBridgeStatus,
    ExtensionIngestedEvent, SearchHit, Source, SourceDetail, Space, SynthesisDoc, UrlCheckResult,
    UrlMatchSummary,
};
use crate::storage;
use base64::Engine;
use chrono::Utc;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter, Manager};
use uuid::Uuid;

#[derive(Debug)]
pub enum IngestError {
    Duplicate(Source),
    ThinContent(String),
    NotFound(String),
    BadRequest(String),
    Other(String),
}

impl std::fmt::Display for IngestError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            IngestError::Duplicate(s) => {
                write!(f, "DUPLICATE: 资料已存在于当前专题：[{}] {}", s.seq_num, s.title)
            }
            IngestError::ThinContent(msg) => write!(f, "THIN_CONTENT: {msg}"),
            IngestError::NotFound(msg) => write!(f, "{msg}"),
            IngestError::BadRequest(msg) => write!(f, "{msg}"),
            IngestError::Other(msg) => write!(f, "{msg}"),
        }
    }
}

pub fn notify_sources_updated(app: &AppHandle, space_id: &str) {
    let _ = app.emit("sources-updated", space_id.to_string());
}

pub fn notify_extension_ingested(app: &AppHandle, source: &Source, kind: &str) {
    let ev = ExtensionIngestedEvent {
        space_id: source.space_id.clone(),
        source_id: source.id.clone(),
        seq_num: source.seq_num,
        title: source.title.clone(),
        kind: kind.to_string(),
    };
    let _ = app.emit("extension-ingested", ev);
}

pub fn normalize_url_for_compare(raw: &str) -> String {
    let trimmed = raw.trim();
    if let Ok(mut parsed) = url::Url::parse(trimmed) {
        parsed.set_fragment(None);
        let mut s = parsed.to_string();
        if s.ends_with('/') && parsed.path() == "/" {
            s.pop();
        }
        return s.to_ascii_lowercase();
    }
    trimmed.trim_end_matches('/').to_ascii_lowercase()
}

pub fn merge_tags(existing: &[String], generated: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut seen = std::collections::HashSet::<String>::new();
    for t in existing.iter().chain(generated.iter()) {
        let cleaned = t.trim();
        if cleaned.is_empty() {
            continue;
        }
        let key = cleaned.to_lowercase();
        if seen.insert(key) {
            out.push(cleaned.to_string());
        }
        if out.len() >= 12 {
            break;
        }
    }
    out
}

pub fn source_to_match_summary(s: &Source) -> UrlMatchSummary {
    UrlMatchSummary {
        id: s.id.clone(),
        seq_num: s.seq_num,
        source_type: s.source_type.clone(),
        title: s.title.clone(),
        created_at: s.created_at.clone(),
    }
}

pub fn check_url_in_space(space_dir: &Path, url: &str) -> Result<UrlCheckResult, String> {
    let conn = db::open_space_db(space_dir)?;
    let sources = db::list_sources(&conn)?;
    let target = normalize_url_for_compare(url);
    let mut snapshot: Option<UrlMatchSummary> = None;
    let mut clips: Vec<UrlMatchSummary> = Vec::new();

    for s in sources {
        if let Some(ref existing_url) = s.url {
            if normalize_url_for_compare(existing_url) == target {
                if s.source_type == "web" && snapshot.is_none() {
                    snapshot = Some(source_to_match_summary(&s));
                } else if s.source_type != "web" {
                    clips.push(source_to_match_summary(&s));
                }
            }
        }
    }

    Ok(UrlCheckResult {
        url: url.to_string(),
        snapshot,
        clips,
    })
}

pub fn read_settings_and_space_dir(space_id: &str) -> Result<(AppSettings, PathBuf), String> {
    let settings = storage::load_settings();
    let dir = storage::find_space_dir(&settings.data_root, space_id)?;
    Ok((settings, dir))
}

#[tauri::command]
pub fn get_settings() -> AppSettings {
    storage::load_settings()
}

#[tauri::command]
pub fn save_settings(
    app: AppHandle,
    settings: AppSettings,
    chat_api_key: Option<String>,
    embedding_api_key: Option<String>,
) -> Result<AppSettings, String> {
    let _data_lease = crate::backup::data_lease()?;
    if let Some(k) = chat_api_key {
        storage::set_keychain_secret("chat_api_key", &k)?;
    }
    if let Some(k) = embedding_api_key {
        storage::set_keychain_secret("embedding_api_key", &k)?;
    }
    crate::backup::claim_root(&settings.data_root)?;
    let mut updated = settings;
    updated.llm.has_chat_api_key = storage::get_keychain_secret("chat_api_key").is_some();
    updated.llm.has_embedding_api_key = storage::get_keychain_secret("embedding_api_key").is_some();
    updated.extension.has_token = storage::get_keychain_secret("extension_token").is_some();
    storage::save_settings(&updated)?;
    let _ = app.emit("settings-updated", &updated);
    Ok(updated)
}

#[tauri::command]
pub fn get_extension_status() -> ExtensionBridgeStatus {
    bridge::get_status()
}

#[tauri::command]
pub fn get_extension_token() -> Result<String, String> {
    storage::ensure_extension_token()
}

#[tauri::command]
pub fn regenerate_extension_token() -> Result<String, String> {
    let token = storage::regenerate_extension_token()?;
    bridge::refresh_token_flag();
    Ok(token)
}

#[tauri::command]
pub async fn restart_extension_bridge(app: AppHandle) -> Result<ExtensionBridgeStatus, String> {
    let settings = storage::load_settings();
    bridge::restart(app, settings.extension).await
}

#[tauri::command]
pub fn toggle_quick_drop(app: AppHandle) -> Result<bool, String> {
    let Some(win) = app.get_webview_window("quick-drop") else {
        return Err("速丢框窗口未初始化".to_string());
    };
    let visible = win.is_visible().unwrap_or(false);
    if visible {
        win.hide().map_err(|e| e.to_string())?;
        Ok(false)
    } else {
        let _ = win.center();
        win.show().map_err(|e| e.to_string())?;
        let _ = win.set_focus();
        let _ = app.emit("quick-drop-opened", ());
        Ok(true)
    }
}

#[tauri::command]
pub fn hide_quick_drop(app: AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("quick-drop") {
        let _ = win.hide();
    }
    Ok(())
}

#[tauri::command]
pub fn show_main_window(app: AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
    Ok(())
}

#[tauri::command]
pub fn list_spaces() -> Result<Vec<Space>, String> {
    let _data_lease = crate::backup::data_lease()?;
    let settings = storage::load_settings();
    let mut spaces = storage::list_spaces_on_disk(&settings.data_root)?;
    for sp in spaces.iter_mut() {
        if let Ok(conn) = db::open_space_db(Path::new(&sp.path)) {
            sp.source_count = db::count_sources(&conn);
        }
    }
    Ok(spaces)
}

#[tauri::command]
pub fn create_space(name: String, description: String) -> Result<Space, String> {
    let _data_lease = crate::backup::data_lease()?;
    let settings = storage::load_settings();
    let space = storage::create_space_on_disk(&settings.data_root, &name, &description)?;
    let _ = db::open_space_db(Path::new(&space.path))?;
    Ok(space)
}

#[tauri::command]
pub fn list_sources(space_id: String) -> Result<Vec<Source>, String> {
    let _data_lease = crate::backup::data_lease()?;
    let (_settings, dir) = read_settings_and_space_dir(&space_id)?;
    let conn = db::open_space_db(&dir)?;
    db::list_sources(&conn)
}

#[tauri::command]
pub fn get_source_detail(space_id: String, source_id: String) -> Result<SourceDetail, String> {
    let _data_lease = crate::backup::data_lease()?;
    let (_settings, dir) = read_settings_and_space_dir(&space_id)?;
    let conn = db::open_space_db(&dir)?;
    let source = db::get_source(&conn, &source_id)?
        .ok_or_else(|| format!("Source not found: {source_id}"))?;
    let raw_md = fs::read_to_string(&source.md_path).unwrap_or_default();
    let content_md = strip_frontmatter(&raw_md).to_string();

    let raw_pdf_base64 = if source.source_type == "pdf" {
        source
            .raw_path
            .as_ref()
            .and_then(|p| fs::read(p).ok())
            .map(|bytes| base64::engine::general_purpose::STANDARD.encode(bytes))
    } else {
        None
    };

    Ok(SourceDetail {
        source,
        content_md,
        raw_pdf_base64,
    })
}

pub fn strip_frontmatter(md: &str) -> &str {
    if let Some(rest) = md.strip_prefix("---\n") {
        if let Some(end_idx) = rest.find("\n---\n") {
            return &rest[end_idx + 5..];
        }
    }
    md
}

#[tauri::command]
pub fn toggle_source_selected(space_id: String, source_id: String, selected: bool) -> Result<(), String> {
    let _data_lease = crate::backup::data_lease()?;
    let (_settings, dir) = read_settings_and_space_dir(&space_id)?;
    let conn = db::open_space_db(&dir)?;
    db::toggle_source_selected(&conn, &source_id, selected)
}

#[tauri::command]
pub fn set_all_sources_selected(space_id: String, selected: bool) -> Result<(), String> {
    let _data_lease = crate::backup::data_lease()?;
    let (_settings, dir) = read_settings_and_space_dir(&space_id)?;
    let conn = db::open_space_db(&dir)?;
    db::set_all_sources_selected(&conn, selected)
}

#[tauri::command]
pub fn delete_source(app: AppHandle, space_id: String, source_id: String) -> Result<(), String> {
    let _data_lease = crate::backup::data_lease()?;
    let (_settings, dir) = read_settings_and_space_dir(&space_id)?;
    let conn = db::open_space_db(&dir)?;
    if let Some(src) = db::get_source(&conn, &source_id)? {
        let _ = fs::remove_file(&src.md_path);
        if let Some(rp) = src.raw_path {
            let _ = fs::remove_file(rp);
        }
    }
    db::delete_source(&conn, &source_id)?;
    notify_sources_updated(&app, &space_id);
    Ok(())
}

async fn index_and_summarize_source(
    settings: &AppSettings,
    space_dir: &Path,
    mut source: Source,
    chunks: Vec<crate::models::ChunkRecord>,
    full_text: &str,
) -> Result<Source, String> {
    let sum = llm::summarize_source(&settings.llm, &source.title, full_text).await;
    source.summary = sum.summary;
    source.key_points = sum.key_points;
    source.tags = merge_tags(&source.tags, &sum.tags);
    source.status = "ready".to_string();

    // Update readable markdown frontmatter with summary & tags
    let subdir = if source.source_type == "note" { "notes" } else { "sources" };
    let md_path = storage::write_source_markdown(
        space_dir,
        subdir,
        &source.id,
        &source.title,
        &source.source_type,
        source.url.as_deref(),
        &source.tags,
        &source.summary,
        full_text,
    )?;
    source.md_path = md_path.to_string_lossy().to_string();

    // Optional dense embeddings
    let embeddings = if settings.llm.embedding_provider != "none" && !chunks.is_empty() {
        let texts: Vec<String> = chunks.iter().map(|c| c.text.clone()).collect();
        llm::embed_texts(&settings.llm, &texts).await.ok()
    } else {
        None
    };

    let conn = db::open_space_db(space_dir)?;
    db::insert_source(&conn, &source)?;
    db::replace_chunks(&conn, &source.id, &chunks, embeddings.as_deref())?;
    Ok(source)
}

#[tauri::command]
pub async fn add_text_source(
    app: AppHandle,
    space_id: String,
    title: String,
    content: String,
    source_type: Option<String>,
) -> Result<Source, String> {
    let _data_lease = crate::backup::data_lease()?;
    let (settings, dir) = read_settings_and_space_dir(&space_id)?;
    let hash = ingest::sha256_hex(content.as_bytes());
    let conn = db::open_space_db(&dir)?;
    if let Some(dup) = db::find_duplicate_source(&conn, &hash, None) {
        return Err(format!("DUPLICATE: 资料已存在于当前专题：[{}] {}", dup.seq_num, dup.title));
    }
    let seq_num = db::next_seq_num(&conn);
    drop(conn);

    let id = Uuid::new_v4().to_string();
    let stype = source_type.unwrap_or_else(|| "md".to_string());
    let final_title = if title.trim().is_empty() {
        content
            .lines()
            .find(|l| !l.trim().is_empty())
            .map(|l| l.trim().trim_start_matches('#').trim().chars().take(48).collect::<String>())
            .unwrap_or_else(|| "未命名笔记".to_string())
    } else {
        title.trim().to_string()
    };

    let source = Source {
        id: id.clone(),
        space_id: space_id.clone(),
        seq_num,
        source_type: stype,
        title: final_title,
        author_or_origin: "本地粘贴 / 笔记".to_string(),
        url: None,
        raw_path: None,
        md_path: String::new(),
        lang: ingest::detect_lang(&content),
        tags: vec![],
        summary: String::new(),
        key_points: vec![],
        page_count: None,
        selected: true,
        status: "indexing".to_string(),
        content_hash: hash,
        created_at: Utc::now().to_rfc3339(),
    };
    let chunks = ingest::chunk_text(&id, &content, "§");
    let saved = index_and_summarize_source(&settings, &dir, source, chunks, &content).await?;
    notify_sources_updated(&app, &space_id);
    Ok(saved)
}

#[tauri::command]
pub async fn update_text_source(
    app: AppHandle,
    space_id: String,
    source_id: String,
    title: String,
    content: String,
) -> Result<Source, String> {
    let _data_lease = crate::backup::data_lease()?;
    let trimmed = content.trim();
    if trimmed.is_empty() {
        return Err("内容不能为空".to_string());
    }

    let (settings, dir) = read_settings_and_space_dir(&space_id)?;
    let conn = db::open_space_db(&dir)?;
    let mut source = db::get_source(&conn, &source_id)?
        .ok_or_else(|| format!("Source not found: {source_id}"))?;

    if !matches!(source.source_type.as_str(), "md" | "note" | "txt") {
        return Err("仅支持在线编辑 Markdown / 笔记 / TXT 类型的文本资料".to_string());
    }

    let hash = ingest::sha256_hex(content.as_bytes());
    if let Some(dup) = db::find_duplicate_source_excluding(&conn, &hash, None, Some(&source_id)) {
        return Err(format!(
            "DUPLICATE: 内容与已有资料重复：[{}] {}",
            dup.seq_num, dup.title
        ));
    }
    drop(conn);

    let final_title = if title.trim().is_empty() {
        if !source.title.trim().is_empty() {
            source.title.clone()
        } else {
            content
                .lines()
                .find(|l| !l.trim().is_empty())
                .map(|l| {
                    l.trim()
                        .trim_start_matches('#')
                        .trim()
                        .chars()
                        .take(48)
                        .collect::<String>()
                })
                .unwrap_or_else(|| "未命名笔记".to_string())
        }
    } else {
        title.trim().to_string()
    };

    source.title = final_title;
    source.lang = ingest::detect_lang(&content);
    source.content_hash = hash;
    source.status = "indexing".to_string();

    let chunks = ingest::chunk_text(&source_id, &content, "§");
    let saved = index_and_summarize_source(&settings, &dir, source, chunks, &content).await?;
    notify_sources_updated(&app, &space_id);
    Ok(saved)
}

#[tauri::command]
pub async fn add_url_source(
    app: AppHandle,
    space_id: String,
    url: String,
    custom_title: Option<String>,
) -> Result<Source, String> {
    let _data_lease = crate::backup::data_lease()?;
    let (settings, dir) = read_settings_and_space_dir(&space_id)?;
    let conn = db::open_space_db(&dir)?;
    if let Some(dup) = db::find_duplicate_source(&conn, "", Some(&url)) {
        return Err(format!("DUPLICATE: 该链接已收录于当前专题：[{}] {}", dup.seq_num, dup.title));
    }
    drop(conn);

    let (fetched_title, html, text) = ingest::fetch_static_url(&url).await?;
    if text.trim().chars().count() < 120 {
        return Err("THIN_CONTENT: 该网页正文过少，可能需要登录或 JS 渲染，请在内置浏览器中打开并点「收录此页」。".to_string());
    }
    let title = custom_title
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(fetched_title);

    let saved = save_web_snapshot(&settings, &dir, &space_id, &url, &title, &html, &text).await?;
    notify_sources_updated(&app, &space_id);
    Ok(saved)
}

pub async fn save_web_snapshot(
    settings: &AppSettings,
    dir: &Path,
    space_id: &str,
    url: &str,
    title: &str,
    html: &str,
    text: &str,
) -> Result<Source, String> {
    save_web_snapshot_ex(settings, dir, space_id, url, title, html, text, &[], None, None, false)
        .await
        .map_err(|e| e.to_string())
}

#[allow(clippy::too_many_arguments)]
pub async fn save_web_snapshot_ex(
    settings: &AppSettings,
    dir: &Path,
    space_id: &str,
    url: &str,
    title: &str,
    html: &str,
    text: &str,
    tags: &[String],
    note: Option<&str>,
    overwrite_source_id: Option<&str>,
    check_duplicate: bool,
) -> Result<Source, IngestError> {
    storage::ensure_space_dirs(dir).map_err(IngestError::Other)?;
    let full_text = if let Some(n) = note.map(|s| s.trim()).filter(|s| !s.is_empty()) {
        format!("> **收录备注**：{n}\n\n{text}")
    } else {
        text.to_string()
    };
    let hash = ingest::sha256_hex(full_text.as_bytes());
    let host = url::Url::parse(url)
        .ok()
        .and_then(|u| u.host_str().map(|h| h.to_string()))
        .unwrap_or_else(|| url.to_string());

    let (id, seq_num, merged_tags) = {
        let conn = db::open_space_db(dir).map_err(IngestError::Other)?;
        if let Some(target_id) = overwrite_source_id {
            let existing = db::get_source(&conn, target_id)
                .map_err(IngestError::Other)?
                .ok_or_else(|| IngestError::NotFound(format!("未找到要覆盖的资料: {target_id}")))?;
            (
                existing.id,
                existing.seq_num,
                merge_tags(&existing.tags, tags),
            )
        } else {
            if check_duplicate {
                let norm_target = normalize_url_for_compare(url);
                let existing = db::list_sources(&conn).map_err(IngestError::Other)?.into_iter().find(|s| {
                    if s.source_type == "web" {
                        if let Some(ref eu) = s.url {
                            if normalize_url_for_compare(eu) == norm_target {
                                return true;
                            }
                        }
                    }
                    s.content_hash == hash && s.source_type == "web"
                });
                if let Some(dup) = existing {
                    return Err(IngestError::Duplicate(dup));
                }
            }
            (Uuid::new_v4().to_string(), db::next_seq_num(&conn), merge_tags(tags, &[]))
        }
    };

    let snap_path = dir.join("raw").join("snapshots").join(format!("{id}.html"));
    fs::write(&snap_path, html).map_err(|e| IngestError::Other(e.to_string()))?;

    let final_title = if title.trim().is_empty() {
        host.clone()
    } else {
        title.trim().to_string()
    };

    let source = Source {
        id: id.clone(),
        space_id: space_id.to_string(),
        seq_num,
        source_type: "web".to_string(),
        title: final_title,
        author_or_origin: host,
        url: Some(url.to_string()),
        raw_path: Some(snap_path.to_string_lossy().to_string()),
        md_path: String::new(),
        lang: ingest::detect_lang(&full_text),
        tags: merged_tags,
        summary: String::new(),
        key_points: vec![],
        page_count: None,
        selected: true,
        status: "indexing".to_string(),
        content_hash: hash,
        created_at: Utc::now().to_rfc3339(),
    };
    let chunks = ingest::chunk_text(&id, &full_text, "§");
    index_and_summarize_source(settings, dir, source, chunks, &full_text)
        .await
        .map_err(IngestError::Other)
}

fn format_clip_block(
    selection_body: &str,
    note: Option<&str>,
    page_title: &str,
    url: &str,
    include_header: bool,
) -> String {
    let quoted = selection_body
        .trim()
        .lines()
        .map(|l| if l.trim().is_empty() { ">".to_string() } else { format!("> {l}") })
        .collect::<Vec<_>>()
        .join("\n");

    let mut out = String::new();
    if include_header {
        let ts = Utc::now().format("%Y-%m-%d %H:%M UTC");
        out.push_str(&format!("### 摘录 · {ts}\n\n"));
    }
    out.push_str(&quoted);
    if let Some(n) = note.map(|s| s.trim()).filter(|s| !s.is_empty()) {
        out.push_str("\n\n**备注**：");
        out.push_str(n);
    }
    if !include_header && !url.trim().is_empty() {
        let label = if page_title.trim().is_empty() {
            url.trim()
        } else {
            page_title.trim()
        };
        out.push_str(&format!("\n\n---\n来源：[{label}]({})\n", url.trim()));
    }
    out
}

#[allow(clippy::too_many_arguments)]
pub async fn ingest_clip_source(
    settings: &AppSettings,
    dir: &Path,
    space_id: &str,
    url: &str,
    page_title: &str,
    custom_title: Option<&str>,
    selection: &str,
    selection_md: Option<&str>,
    note: Option<&str>,
    tags: &[String],
    append_to_source_id: Option<&str>,
) -> Result<(Source, bool), IngestError> {
    let body_raw = selection_md
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| selection.trim());
    if body_raw.is_empty() {
        return Err(IngestError::BadRequest("摘录内容不能为空".to_string()));
    }

    let mut base_tags = vec!["网页摘录".to_string()];
    base_tags.extend(tags.iter().cloned());

    if let Some(target_id) = append_to_source_id.map(|s| s.trim()).filter(|s| !s.is_empty()) {
        let conn = db::open_space_db(dir).map_err(IngestError::Other)?;
        let mut existing = db::get_source(&conn, target_id)
            .map_err(IngestError::Other)?
            .ok_or_else(|| IngestError::NotFound(format!("未找到要追加的摘录: {target_id}")))?;
        drop(conn);
        if !matches!(existing.source_type.as_str(), "note" | "md" | "txt") {
            return Err(IngestError::BadRequest("仅支持追加到笔记/Markdown 类型的摘录资料".to_string()));
        }
        let prev_raw = fs::read_to_string(&existing.md_path).unwrap_or_default();
        let prev_body = strip_frontmatter(&prev_raw).trim();
        let block = format_clip_block(body_raw, note, page_title, url, true);
        let merged_body = if prev_body.is_empty() {
            block
        } else {
            format!("{prev_body}\n\n---\n\n{block}")
        };
        existing.tags = merge_tags(&existing.tags, &base_tags);
        existing.lang = ingest::detect_lang(&merged_body);
        existing.content_hash = ingest::sha256_hex(merged_body.as_bytes());
        existing.status = "indexing".to_string();
        if existing.url.is_none() && !url.trim().is_empty() {
            existing.url = Some(url.trim().to_string());
        }
        let chunks = ingest::chunk_text(&existing.id, &merged_body, "§");
        let saved = index_and_summarize_source(settings, dir, existing, chunks, &merged_body)
            .await
            .map_err(IngestError::Other)?;
        return Ok((saved, true));
    }

    let content = format_clip_block(body_raw, note, page_title, url, false);
    let hash = ingest::sha256_hex(content.as_bytes());
    let conn = db::open_space_db(dir).map_err(IngestError::Other)?;
    if let Some(dup) = db::find_duplicate_source(&conn, &hash, None) {
        return Err(IngestError::Duplicate(dup));
    }
    let seq_num = db::next_seq_num(&conn);
    drop(conn);

    let host = url::Url::parse(url)
        .ok()
        .and_then(|u| u.host_str().map(|h| h.to_string()))
        .unwrap_or_else(|| "Chrome 摘录".to_string());
    let title = custom_title
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(|| {
            if !page_title.trim().is_empty() {
                format!("摘录 · {}", page_title.trim().chars().take(48).collect::<String>())
            } else {
                selection.trim().chars().take(48).collect::<String>()
            }
        });

    let id = Uuid::new_v4().to_string();
    let source = Source {
        id: id.clone(),
        space_id: space_id.to_string(),
        seq_num,
        source_type: "note".to_string(),
        title,
        author_or_origin: host,
        url: if url.trim().is_empty() {
            None
        } else {
            Some(url.trim().to_string())
        },
        raw_path: None,
        md_path: String::new(),
        lang: ingest::detect_lang(&content),
        tags: merge_tags(&base_tags, &[]),
        summary: String::new(),
        key_points: vec![],
        page_count: None,
        selected: true,
        status: "indexing".to_string(),
        content_hash: hash,
        created_at: Utc::now().to_rfc3339(),
    };
    let chunks = ingest::chunk_text(&id, &content, "§");
    let saved = index_and_summarize_source(settings, dir, source, chunks, &content)
        .await
        .map_err(IngestError::Other)?;
    Ok((saved, false))
}

pub async fn ingest_note_source(
    settings: &AppSettings,
    dir: &Path,
    space_id: &str,
    title: Option<&str>,
    content: &str,
    url: Option<&str>,
    tags: &[String],
) -> Result<Source, IngestError> {
    let trimmed = content.trim();
    if trimmed.is_empty() {
        return Err(IngestError::BadRequest("笔记内容不能为空".to_string()));
    }
    let final_body = if let Some(u) = url.map(|s| s.trim()).filter(|s| !s.is_empty()) {
        format!("{trimmed}\n\n---\n关联网页：[{u}]({u})")
    } else {
        trimmed.to_string()
    };
    let hash = ingest::sha256_hex(final_body.as_bytes());
    let conn = db::open_space_db(dir).map_err(IngestError::Other)?;
    if let Some(dup) = db::find_duplicate_source(&conn, &hash, None) {
        return Err(IngestError::Duplicate(dup));
    }
    let seq_num = db::next_seq_num(&conn);
    drop(conn);

    let final_title = title
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(|| {
            trimmed
                .lines()
                .find(|l| !l.trim().is_empty())
                .map(|l| l.trim().trim_start_matches('#').trim().chars().take(48).collect())
                .unwrap_or_else(|| "浏览器速记".to_string())
        });
    let host = url
        .and_then(|u| url::Url::parse(u).ok())
        .and_then(|u| u.host_str().map(|h| h.to_string()))
        .unwrap_or_else(|| "Chrome 速记".to_string());

    let id = Uuid::new_v4().to_string();
    let source = Source {
        id: id.clone(),
        space_id: space_id.to_string(),
        seq_num,
        source_type: "note".to_string(),
        title: final_title,
        author_or_origin: host,
        url: url.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
        raw_path: None,
        md_path: String::new(),
        lang: ingest::detect_lang(&final_body),
        tags: merge_tags(tags, &[]),
        summary: String::new(),
        key_points: vec![],
        page_count: None,
        selected: true,
        status: "indexing".to_string(),
        content_hash: hash,
        created_at: Utc::now().to_rfc3339(),
    };
    let chunks = ingest::chunk_text(&id, &final_body, "§");
    index_and_summarize_source(settings, dir, source, chunks, &final_body)
        .await
        .map_err(IngestError::Other)
}

pub async fn ingest_url_source_with_tags(
    settings: &AppSettings,
    dir: &Path,
    space_id: &str,
    url: &str,
    custom_title: Option<&str>,
    tags: &[String],
) -> Result<Source, IngestError> {
    {
        let conn = db::open_space_db(dir).map_err(IngestError::Other)?;
        if let Some(dup) = db::find_duplicate_source(&conn, "", Some(url)) {
            return Err(IngestError::Duplicate(dup));
        }
    }
    let (fetched_title, html, text) = ingest::fetch_static_url(url)
        .await
        .map_err(IngestError::Other)?;
    if text.trim().chars().count() < 120 {
        return Err(IngestError::ThinContent(
            "该网页正文过少，可能需要登录或 JS 渲染，请在 Chrome 中打开该页面后使用「收录整个网页」。".to_string(),
        ));
    }
    let title = custom_title
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or(&fetched_title);
    save_web_snapshot_ex(settings, dir, space_id, url, title, &html, &text, tags, None, None, true)
        .await
}

#[tauri::command]
pub async fn import_local_file(
    app: AppHandle,
    space_id: String,
    file_path: String,
    pdf_pages: Option<Vec<(u32, String)>>,
) -> Result<Source, String> {
    let _data_lease = crate::backup::data_lease()?;
    let (settings, dir) = read_settings_and_space_dir(&space_id)?;
    storage::ensure_space_dirs(&dir)?;

    let src_path = Path::new(&file_path);
    if !src_path.exists() {
        return Err(format!("文件不存在: {file_path}"));
    }
    let ext = src_path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let title = src_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("未命名文件")
        .to_string();

    let id = Uuid::new_v4().to_string();
    let bytes = fs::read(src_path).map_err(|e| format!("读取文件失败: {e}"))?;
    let hash = ingest::sha256_hex(&bytes);
    {
        let conn = db::open_space_db(&dir)?;
        if let Some(dup) = db::find_duplicate_source(&conn, &hash, None) {
            return Err(format!("DUPLICATE: 文件已收录于当前专题：[{}] {}", dup.seq_num, dup.title));
        }
    }
    let raw_dest = dir
        .join("raw")
        .join(format!("{id}.{}", if ext.is_empty() { "bin" } else { &ext }));
    fs::write(&raw_dest, &bytes).map_err(|e| e.to_string())?;

    let (source_type, full_text, chunks, page_count) = match ext.as_str() {
        "pdf" => {
            let pages = pdf_pages.unwrap_or_default();
            let count = pages.len() as u32;
            let joined = pages
                .iter()
                .map(|(p, t)| format!("## 第 {p} 页\n\n{t}"))
                .collect::<Vec<_>>()
                .join("\n\n");
            let chunks = ingest::chunk_pdf_pages(&id, &pages);
            ("pdf", joined, chunks, Some(count))
        }
        "docx" => {
            let text = ingest::extract_docx(&raw_dest)?;
            let chunks = ingest::chunk_text(&id, &text, "§");
            ("docx", text, chunks, None)
        }
        "md" | "markdown" => {
            let text = String::from_utf8_lossy(&bytes).to_string();
            let chunks = ingest::chunk_text(&id, &text, "§");
            ("md", text, chunks, None)
        }
        "csv" => {
            let text = String::from_utf8_lossy(&bytes).to_string();
            let chunks = ingest::chunk_text(&id, &text, "行组 ");
            ("csv", text, chunks, None)
        }
        _ => {
            let text = String::from_utf8_lossy(&bytes).to_string();
            let chunks = ingest::chunk_text(&id, &text, "§");
            ("txt", text, chunks, None)
        }
    };

    let conn = db::open_space_db(&dir)?;
    let seq_num = db::next_seq_num(&conn);
    drop(conn);

    let source = Source {
        id,
        space_id: space_id.clone(),
        seq_num,
        source_type: source_type.to_string(),
        title,
        author_or_origin: src_path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_string(),
        url: None,
        raw_path: Some(raw_dest.to_string_lossy().to_string()),
        md_path: String::new(),
        lang: ingest::detect_lang(&full_text),
        tags: vec![],
        summary: String::new(),
        key_points: vec![],
        page_count,
        selected: true,
        status: "indexing".to_string(),
        content_hash: hash,
        created_at: Utc::now().to_rfc3339(),
    };
    let saved = index_and_summarize_source(&settings, &dir, source, chunks, &full_text).await?;
    notify_sources_updated(&app, &space_id);
    Ok(saved)
}

#[tauri::command]
pub fn read_file_base64(file_path: String) -> Result<String, String> {
    let _data_lease = crate::backup::data_lease()?;
    let bytes = fs::read(&file_path).map_err(|e| format!("读取文件失败: {e}"))?;
    Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
}

#[tauri::command]
pub async fn open_browser_window(
    app: AppHandle,
    url: Option<String>,
) -> Result<BrowserWindowStatus, String> {
    browser::open_or_navigate_browser(&app, url.as_deref())
}

#[tauri::command]
pub async fn detach_browser_window(app: AppHandle) -> Result<BrowserWindowStatus, String> {
    browser::detach_browser(&app)
}

#[tauri::command]
pub fn set_browser_bounds(
    app: AppHandle,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    visible: bool,
) -> Result<(), String> {
    browser::set_browser_bounds(&app, x, y, width, height, visible)
}

#[tauri::command]
pub fn close_browser_window(app: AppHandle) -> Result<(), String> {
    browser::close_browser(&app)
}

#[tauri::command]
pub fn browser_status(app: AppHandle) -> BrowserWindowStatus {
    browser::get_browser_status(&app)
}

#[tauri::command]
pub fn browser_navigate_action(app: AppHandle, action: String) -> Result<BrowserWindowStatus, String> {
    browser::browser_nav_action(&app, &action)
}

#[tauri::command]
pub async fn capture_browser_page(app: AppHandle, space_id: String) -> Result<Source, String> {
    let _data_lease = crate::backup::data_lease()?;
    let captured = browser::capture_current_page(&app).await?;
    let (settings, dir) = read_settings_and_space_dir(&space_id)?;
    let (extracted_title, extracted_text) = ingest::extract_from_html(&captured.html, &captured.title);
    let final_title = if !captured.title.trim().is_empty() {
        captured.title.trim().to_string()
    } else {
        extracted_title
    };
    let final_text = if extracted_text.chars().count() >= captured.text.chars().count() / 2
        && extracted_text.chars().count() > 80
    {
        extracted_text
    } else {
        captured.text
    };
    let saved = save_web_snapshot(
        &settings,
        &dir,
        &space_id,
        &captured.url,
        &final_title,
        &captured.html,
        &final_text,
    )
    .await?;
    notify_sources_updated(&app, &space_id);
    Ok(saved)
}

#[tauri::command]
pub fn get_synthesis(space_id: String) -> Result<SynthesisDoc, String> {
    let _data_lease = crate::backup::data_lease()?;
    let (_settings, dir) = read_settings_and_space_dir(&space_id)?;
    Ok(storage::load_synthesis_doc(&dir, &space_id))
}

#[tauri::command]
pub fn save_synthesis(space_id: String, doc: SynthesisDoc) -> Result<SynthesisDoc, String> {
    let _data_lease = crate::backup::data_lease()?;
    let (_settings, dir) = read_settings_and_space_dir(&space_id)?;
    let mut updated = doc;
    updated.updated_at = Utc::now().to_rfc3339();
    storage::save_synthesis_doc(&dir, &updated)?;
    Ok(updated)
}

#[tauri::command]
pub async fn refresh_synthesis(space_id: String) -> Result<SynthesisDoc, String> {
    let _data_lease = crate::backup::data_lease()?;
    let (settings, dir) = read_settings_and_space_dir(&space_id)?;
    let conn = db::open_space_db(&dir)?;
    let sources = db::list_sources(&conn)?;
    let brief: Vec<(usize, String, String)> = sources
        .iter()
        .map(|s| (s.seq_num, s.title.clone(), s.summary.clone()))
        .collect();
    let space_name = storage::list_spaces_on_disk(&settings.data_root)?
        .into_iter()
        .find(|s| s.id == space_id)
        .map(|s| s.name)
        .unwrap_or_default();

    let mut doc = storage::load_synthesis_doc(&dir, &space_id);
    doc.sections = llm::synthesize_overview(&settings.llm, &space_name, &brief, &doc.sections).await?;
    doc.updated_at = Utc::now().to_rfc3339();
    storage::save_synthesis_doc(&dir, &doc)?;
    Ok(doc)
}

#[tauri::command]
pub async fn generate_conflicts(space_id: String) -> Result<SynthesisDoc, String> {
    let _data_lease = crate::backup::data_lease()?;
    let (settings, dir) = read_settings_and_space_dir(&space_id)?;
    let conn = db::open_space_db(&dir)?;
    let sources = db::list_sources(&conn)?;
    let brief: Vec<(usize, String, String)> = sources
        .iter()
        .map(|s| (s.seq_num, s.title.clone(), s.summary.clone()))
        .collect();
    let space_name = storage::list_spaces_on_disk(&settings.data_root)?
        .into_iter()
        .find(|s| s.id == space_id)
        .map(|s| s.name)
        .unwrap_or_default();

    let mut doc = storage::load_synthesis_doc(&dir, &space_id);
    doc.conflicts_md = llm::generate_conflicts_matrix(&settings.llm, &space_name, &brief).await?;
    doc.updated_at = Utc::now().to_rfc3339();
    storage::save_synthesis_doc(&dir, &doc)?;
    Ok(doc)
}

#[tauri::command]
pub fn list_chat_sessions(space_id: String) -> Result<Vec<ChatSession>, String> {
    let _data_lease = crate::backup::data_lease()?;
    let (_settings, dir) = read_settings_and_space_dir(&space_id)?;
    let conn = db::open_space_db(&dir)?;
    let _ = db::ensure_default_session(&conn, &space_id)?;
    db::list_chat_sessions(&conn, &space_id)
}

#[tauri::command]
pub fn create_chat_session(space_id: String, title: String) -> Result<ChatSession, String> {
    let _data_lease = crate::backup::data_lease()?;
    let (_settings, dir) = read_settings_and_space_dir(&space_id)?;
    let conn = db::open_space_db(&dir)?;
    db::create_chat_session(&conn, &space_id, &title)
}

#[tauri::command]
pub fn list_chat_messages(space_id: String, session_id: String) -> Result<Vec<ChatMessage>, String> {
    let _data_lease = crate::backup::data_lease()?;
    let (_settings, dir) = read_settings_and_space_dir(&space_id)?;
    let conn = db::open_space_db(&dir)?;
    db::list_chat_messages(&conn, &session_id)
}

#[tauri::command]
pub async fn ask_question(
    space_id: String,
    session_id: String,
    question: String,
    closed_book: bool,
) -> Result<ChatMessage, String> {
    let _data_lease = crate::backup::data_lease()?;
    let (settings, dir) = read_settings_and_space_dir(&space_id)?;
    let conn = db::open_space_db(&dir)?;
    let sources = db::list_sources(&conn)?;
    let selected_ids: Vec<String> = sources
        .iter()
        .filter(|s| s.selected)
        .map(|s| s.id.clone())
        .collect();

    // Persist user message
    let user_msg = ChatMessage {
        id: Uuid::new_v4().to_string(),
        session_id: session_id.clone(),
        role: "user".to_string(),
        content: question.clone(),
        supplement: None,
        not_found: false,
        closed_book,
        citations: vec![],
        saved_as_note_id: None,
        created_at: Utc::now().to_rfc3339(),
    };
    db::insert_chat_message(&conn, &user_msg)?;
    drop(conn);

    // Optional query embedding for hybrid cross-lingual vector retrieval
    let query_vec = if settings.llm.embedding_provider != "none" {
        llm::embed_texts(&settings.llm, &[question.clone()])
            .await
            .ok()
            .and_then(|mut v| if v.is_empty() { None } else { Some(v.remove(0)) })
    } else {
        None
    };

    let conn = db::open_space_db(&dir)?;
    let hits = db::hybrid_search(
        &conn,
        &question,
        query_vec.as_deref(),
        Some(&selected_ids),
        settings.llm.top_k,
    )?;
    let source_tags: std::collections::HashMap<String, String> = sources
        .iter()
        .map(|s| (s.id.clone(), s.tags.first().cloned().unwrap_or_else(|| s.source_type.clone())))
        .collect();
    drop(conn);

    let rag = llm::answer_rag_question(&settings.llm, &question, &hits, closed_book).await;
    let citations: Vec<Citation> = hits
        .iter()
        .enumerate()
        .map(|(i, h)| Citation {
            marker: i + 1,
            source_id: h.source_id.clone(),
            source_num: h.source_num,
            source_title: h.source_title.clone(),
            source_type: h.source_type.clone(),
            tag: source_tags.get(&h.source_id).cloned().unwrap_or_default(),
            chunk_id: h.chunk_id.clone(),
            location_label: h.location_label.clone(),
            page_num: h.page_num,
            quote: h.snippet.chars().take(280).collect(),
            score: h.score,
        })
        .collect();

    let assistant_msg = ChatMessage {
        id: Uuid::new_v4().to_string(),
        session_id,
        role: "assistant".to_string(),
        content: rag.answer,
        supplement: rag.supplement,
        not_found: rag.not_found,
        closed_book,
        citations,
        saved_as_note_id: None,
        created_at: Utc::now().to_rfc3339(),
    };

    let conn = db::open_space_db(&dir)?;
    db::insert_chat_message(&conn, &assistant_msg)?;
    Ok(assistant_msg)
}

#[tauri::command]
pub async fn save_message_as_note(
    app: AppHandle,
    space_id: String,
    message_id: String,
    title: String,
    content: String,
) -> Result<Source, String> {
    let _data_lease = crate::backup::data_lease()?;
    let source = add_text_source(app, space_id.clone(), title, content, Some("note".to_string())).await?;
    let (_settings, dir) = read_settings_and_space_dir(&space_id)?;
    let conn = db::open_space_db(&dir)?;
    db::mark_message_saved_note(&conn, &message_id, &source.id)?;
    Ok(source)
}

#[tauri::command]
pub async fn search_space(space_id: String, query: String) -> Result<Vec<SearchHit>, String> {
    let _data_lease = crate::backup::data_lease()?;
    let (settings, dir) = read_settings_and_space_dir(&space_id)?;
    let query_vec = if settings.llm.embedding_provider != "none" && !query.trim().is_empty() {
        llm::embed_texts(&settings.llm, &[query.clone()])
            .await
            .ok()
            .and_then(|mut v| if v.is_empty() { None } else { Some(v.remove(0)) })
    } else {
        None
    };
    let conn = db::open_space_db(&dir)?;
    db::hybrid_search(&conn, &query, query_vec.as_deref(), None, 15)
}

#[tauri::command]
pub async fn rebuild_space_index(space_id: String) -> Result<usize, String> {
    let _data_lease = crate::backup::data_lease()?;
    let (settings, dir) = read_settings_and_space_dir(&space_id)?;
    let conn = db::open_space_db(&dir)?;
    let sources = db::list_sources(&conn)?;
    drop(conn);

    let mut total_chunks = 0usize;
    for src in sources {
        let raw_md = fs::read_to_string(&src.md_path).unwrap_or_default();
        let body = strip_frontmatter(&raw_md);
        let chunks = if src.source_type == "pdf" {
            // Re-parse page markers saved as "## 第 X 页"
            let mut pages = Vec::new();
            let mut cur_page: u32 = 1;
            let mut cur_buf = String::new();
            for line in body.lines() {
                if let Some(rest) = line.strip_prefix("## 第 ").and_then(|s| s.strip_suffix(" 页")) {
                    if !cur_buf.trim().is_empty() {
                        pages.push((cur_page, cur_buf.trim().to_string()));
                        cur_buf.clear();
                    }
                    cur_page = rest.trim().parse::<u32>().unwrap_or(cur_page + 1);
                } else {
                    cur_buf.push_str(line);
                    cur_buf.push('\n');
                }
            }
            if !cur_buf.trim().is_empty() {
                pages.push((cur_page, cur_buf.trim().to_string()));
            }
            ingest::chunk_pdf_pages(&src.id, &pages)
        } else {
            ingest::chunk_text(&src.id, body, "§")
        };

        let embeddings = if settings.llm.embedding_provider != "none" && !chunks.is_empty() {
            let texts: Vec<String> = chunks.iter().map(|c| c.text.clone()).collect();
            llm::embed_texts(&settings.llm, &texts).await.ok()
        } else {
            None
        };
        total_chunks += chunks.len();
        let conn = db::open_space_db(&dir)?;
        db::replace_chunks(&conn, &src.id, &chunks, embeddings.as_deref())?;
    }
    Ok(total_chunks)
}

#[tauri::command]
pub fn reveal_in_finder(path: String) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .args(["-R", &path])
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(not(target_os = "macos"))]
    {
        std::process::Command::new("open")
            .arg(&path)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}
