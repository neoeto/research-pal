use crate::commands::{self, IngestError};
use crate::db;
use crate::ingest;
use crate::models::{ExtensionBridgeStatus, ExtensionSettings, Space, UrlCheckResult};
use crate::storage;
use axum::extract::{DefaultBodyLimit, Path as AxumPath, Query, State};
use axum::http::{header, HeaderMap, Method, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::oneshot;
use tower_http::cors::{Any, CorsLayer};

const MAX_BODY_BYTES: usize = 12 * 1024 * 1024; // 12 MiB for rich page snapshots

struct BridgeHandle {
    shutdown: Option<oneshot::Sender<()>>,
    status: ExtensionBridgeStatus,
}

fn bridge_slot() -> &'static Mutex<BridgeHandle> {
    static SLOT: OnceLock<Mutex<BridgeHandle>> = OnceLock::new();
    SLOT.get_or_init(|| {
        Mutex::new(BridgeHandle {
            shutdown: None,
            status: ExtensionBridgeStatus {
                enabled: false,
                running: false,
                host: "127.0.0.1".to_string(),
                port: 47832,
                has_token: false,
                error: None,
            },
        })
    })
}

pub fn get_status() -> ExtensionBridgeStatus {
    let mut guard = bridge_slot().lock().unwrap();
    guard.status.has_token = storage::get_keychain_secret("extension_token").is_some();
    guard.status.clone()
}

pub fn refresh_token_flag() {
    let mut guard = bridge_slot().lock().unwrap();
    guard.status.has_token = storage::get_keychain_secret("extension_token").is_some();
}

pub fn start_if_enabled(app: AppHandle) {
    let settings = storage::load_settings();
    let _ = storage::ensure_extension_token();
    if settings.extension.enabled {
        let ext = settings.extension;
        tauri::async_runtime::spawn(async move {
            let _ = restart(app, ext).await;
        });
    } else {
        let mut guard = bridge_slot().lock().unwrap();
        guard.status = ExtensionBridgeStatus {
            enabled: false,
            running: false,
            host: "127.0.0.1".to_string(),
            port: settings.extension.port,
            has_token: storage::get_keychain_secret("extension_token").is_some(),
            error: None,
        };
    }
}

pub async fn restart(
    app: AppHandle,
    ext: ExtensionSettings,
) -> Result<ExtensionBridgeStatus, String> {
    // Stop existing listener if any
    let prev_shutdown = {
        let mut guard = bridge_slot().lock().unwrap();
        guard.shutdown.take()
    };
    if let Some(tx) = prev_shutdown {
        let _ = tx.send(());
        tokio::time::sleep(std::time::Duration::from_millis(80)).await;
    }

    let has_token = storage::ensure_extension_token().is_ok();
    if !ext.enabled {
        let st = ExtensionBridgeStatus {
            enabled: false,
            running: false,
            host: "127.0.0.1".to_string(),
            port: ext.port,
            has_token,
            error: None,
        };
        let mut guard = bridge_slot().lock().unwrap();
        guard.status = st.clone();
        return Ok(st);
    }

    let addr = format!("127.0.0.1:{}", ext.port);
    let listener = match tokio::net::TcpListener::bind(&addr).await {
        Ok(l) => l,
        Err(e) => {
            let msg = format!("端口 {} 监听失败：{e}", ext.port);
            let st = ExtensionBridgeStatus {
                enabled: true,
                running: false,
                host: "127.0.0.1".to_string(),
                port: ext.port,
                has_token,
                error: Some(msg),
            };
            let mut guard = bridge_slot().lock().unwrap();
            guard.status = st.clone();
            return Ok(st);
        }
    };

    let (tx, rx) = oneshot::channel::<()>();
    let state = BridgeState { app };
    let router = build_router(state);

    tokio::spawn(async move {
        let _ = axum::serve(listener, router)
            .with_graceful_shutdown(async move {
                let _ = rx.await;
            })
            .await;
    });

    let st = ExtensionBridgeStatus {
        enabled: true,
        running: true,
        host: "127.0.0.1".to_string(),
        port: ext.port,
        has_token,
        error: None,
    };
    {
        let mut guard = bridge_slot().lock().unwrap();
        guard.shutdown = Some(tx);
        guard.status = st.clone();
    }
    Ok(st)
}

#[derive(Clone)]
struct BridgeState {
    app: AppHandle,
}

fn is_allowed_origin(origin: &str) -> bool {
    let trimmed = origin.trim();
    trimmed.starts_with("chrome-extension://") || trimmed.starts_with("moz-extension://")
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn json_error(status: StatusCode, code: &str, message: impl Into<String>) -> Response {
    (
        status,
        Json(serde_json::json!({
            "ok": false,
            "code": code,
            "error": message.into(),
        })),
    )
        .into_response()
}

fn ingest_error_response(err: IngestError) -> Response {
    match err {
        IngestError::Duplicate(src) => (
            StatusCode::CONFLICT,
            Json(serde_json::json!({
                "ok": false,
                "code": "DUPLICATE",
                "error": format!("资料已存在于当前专题：[{}] {}", src.seq_num, src.title),
                "existing": commands::source_to_match_summary(&src),
            })),
        )
            .into_response(),
        IngestError::ThinContent(msg) => json_error(StatusCode::UNPROCESSABLE_ENTITY, "THIN_CONTENT", msg),
        IngestError::NotFound(msg) => json_error(StatusCode::NOT_FOUND, "NOT_FOUND", msg),
        IngestError::BadRequest(msg) => json_error(StatusCode::BAD_REQUEST, "BAD_REQUEST", msg),
        IngestError::Other(msg) => json_error(StatusCode::INTERNAL_SERVER_ERROR, "INTERNAL_ERROR", msg),
    }
}

async fn security_middleware(req: axum::extract::Request, next: Next) -> Response {
    let _data_lease = match crate::backup::data_lease() {
        Ok(lease) => lease,
        Err(_) => return json_error(StatusCode::SERVICE_UNAVAILABLE, "backup_busy", "资料库正在生成快照或恢复，请稍后重试"),
    };
    // Reject browser requests from regular web pages (CSRF / DNS-rebinding defense)
    if let Some(origin_val) = req.headers().get(header::ORIGIN) {
        if let Ok(origin_str) = origin_val.to_str() {
            if !is_allowed_origin(origin_str) {
                return json_error(
                    StatusCode::FORBIDDEN,
                    "ORIGIN_FORBIDDEN",
                    "仅允许来自浏览器扩展的本地请求",
                );
            }
        } else {
            return json_error(StatusCode::FORBIDDEN, "ORIGIN_FORBIDDEN", "非法 Origin 请求头");
        }
    }

    if req.method() == Method::OPTIONS {
        return next.run(req).await;
    }

    // Minimal unauthenticated health check
    if req.uri().path() == "/api/v1/health" {
        return next.run(req).await;
    }

    let Some(expected) = storage::get_keychain_secret("extension_token") else {
        return json_error(
            StatusCode::UNAUTHORIZED,
            "TOKEN_MISSING",
            "桌面端尚未初始化配对令牌",
        );
    };

    let provided = extract_bearer_token(req.headers());
    match provided {
        Some(tok) if constant_time_eq(tok.as_bytes(), expected.as_bytes()) => next.run(req).await,
        _ => json_error(
            StatusCode::UNAUTHORIZED,
            "UNAUTHORIZED",
            "配对令牌无效，请在桌面端「设置 → 浏览器插件」复制最新令牌",
        ),
    }
}

fn extract_bearer_token(headers: &HeaderMap) -> Option<&str> {
    let raw = headers.get(header::AUTHORIZATION)?.to_str().ok()?;
    let trimmed = raw.trim();
    if let Some(rest) = trimmed.strip_prefix("Bearer ") {
        Some(rest.trim())
    } else if let Some(rest) = trimmed.strip_prefix("bearer ") {
        Some(rest.trim())
    } else {
        None
    }
}

fn build_router(state: BridgeState) -> Router {
    let cors = CorsLayer::new()
        .allow_methods([Method::GET, Method::POST, Method::OPTIONS])
        .allow_headers([header::AUTHORIZATION, header::CONTENT_TYPE])
        .allow_origin(Any);

    Router::new()
        .route("/api/v1/health", get(handle_health))
        .route("/api/v1/spaces", get(handle_list_spaces).post(handle_create_space))
        .route("/api/v1/spaces/{id}/check-url", get(handle_check_url))
        .route("/api/v1/spaces/{id}/sources", get(handle_list_space_sources))
        .route("/api/v1/ingest/clip", post(handle_ingest_clip))
        .route("/api/v1/ingest/page", post(handle_ingest_page))
        .route("/api/v1/ingest/url", post(handle_ingest_url))
        .route("/api/v1/ingest/note", post(handle_ingest_note))
        .route("/api/v1/window/show", post(handle_show_window))
        .layer(DefaultBodyLimit::max(MAX_BODY_BYTES))
        .layer(middleware::from_fn(security_middleware))
        .layer(cors)
        .with_state(state)
}

async fn handle_health() -> impl IntoResponse {
    Json(serde_json::json!({
        "ok": true,
        "app": "research-pal",
        "version": env!("CARGO_PKG_VERSION"),
        "requiresAuth": true,
    }))
}

async fn handle_list_spaces() -> Response {
    let settings = storage::load_settings();
    let mut spaces = match storage::list_spaces_on_disk(&settings.data_root) {
        Ok(s) => s,
        Err(e) => return json_error(StatusCode::INTERNAL_SERVER_ERROR, "IO_ERROR", e),
    };
    for sp in spaces.iter_mut() {
        if let Ok(conn) = db::open_space_db(Path::new(&sp.path)) {
            sp.source_count = db::count_sources(&conn);
        }
    }
    Json(serde_json::json!({ "ok": true, "spaces": spaces })).into_response()
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateSpaceBody {
    name: String,
    #[serde(default)]
    description: String,
}

async fn handle_create_space(
    State(state): State<BridgeState>,
    Json(body): Json<CreateSpaceBody>,
) -> Response {
    let name = body.name.trim();
    if name.is_empty() {
        return json_error(StatusCode::BAD_REQUEST, "BAD_REQUEST", "专题名称不能为空");
    }
    let settings = storage::load_settings();
    let space: Space = match storage::create_space_on_disk(&settings.data_root, name, &body.description) {
        Ok(sp) => sp,
        Err(e) => return json_error(StatusCode::INTERNAL_SERVER_ERROR, "IO_ERROR", e),
    };
    let _ = db::open_space_db(Path::new(&space.path));
    commands::notify_sources_updated(&state.app, &space.id);
    (
        StatusCode::CREATED,
        Json(serde_json::json!({ "ok": true, "space": space })),
    )
        .into_response()
}

#[derive(Debug, Deserialize)]
struct CheckUrlQuery {
    url: String,
}

async fn handle_check_url(
    AxumPath(space_id): AxumPath<String>,
    Query(query): Query<CheckUrlQuery>,
) -> Response {
    let (_settings, dir) = match commands::read_settings_and_space_dir(&space_id) {
        Ok(x) => x,
        Err(e) => return json_error(StatusCode::NOT_FOUND, "SPACE_NOT_FOUND", e),
    };
    let res: UrlCheckResult = match commands::check_url_in_space(&dir, &query.url) {
        Ok(r) => r,
        Err(e) => return json_error(StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e),
    };
    Json(serde_json::json!({ "ok": true, "result": res })).into_response()
}

#[derive(Debug, Deserialize)]
struct ListSourcesQuery {
    limit: Option<usize>,
}

async fn handle_list_space_sources(
    AxumPath(space_id): AxumPath<String>,
    Query(query): Query<ListSourcesQuery>,
) -> Response {
    let (_settings, dir) = match commands::read_settings_and_space_dir(&space_id) {
        Ok(x) => x,
        Err(e) => return json_error(StatusCode::NOT_FOUND, "SPACE_NOT_FOUND", e),
    };
    let conn = match db::open_space_db(&dir) {
        Ok(c) => c,
        Err(e) => return json_error(StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e),
    };
    let mut sources = match db::list_sources(&conn) {
        Ok(s) => s,
        Err(e) => return json_error(StatusCode::INTERNAL_SERVER_ERROR, "DB_ERROR", e),
    };
    let limit = query.limit.unwrap_or(10).min(50);
    sources.truncate(limit);
    Json(serde_json::json!({ "ok": true, "sources": sources })).into_response()
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct IngestClipBody {
    space_id: String,
    #[serde(default)]
    url: String,
    #[serde(default)]
    page_title: String,
    title: Option<String>,
    selection: String,
    selection_md: Option<String>,
    note: Option<String>,
    #[serde(default)]
    tags: Vec<String>,
    append_to_source_id: Option<String>,
}

async fn handle_ingest_clip(
    State(state): State<BridgeState>,
    Json(body): Json<IngestClipBody>,
) -> Response {
    let (settings, dir) = match commands::read_settings_and_space_dir(&body.space_id) {
        Ok(x) => x,
        Err(e) => return json_error(StatusCode::NOT_FOUND, "SPACE_NOT_FOUND", e),
    };
    match commands::ingest_clip_source(
        &settings,
        &dir,
        &body.space_id,
        &body.url,
        &body.page_title,
        body.title.as_deref(),
        &body.selection,
        body.selection_md.as_deref(),
        body.note.as_deref(),
        &body.tags,
        body.append_to_source_id.as_deref(),
    )
    .await
    {
        Ok((source, appended)) => {
            commands::notify_sources_updated(&state.app, &body.space_id);
            if settings.extension.auto_notify {
                commands::notify_extension_ingested(
                    &state.app,
                    &source,
                    if appended { "append" } else { "clip" },
                );
            }
            let status = if appended {
                StatusCode::OK
            } else {
                StatusCode::CREATED
            };
            (
                status,
                Json(serde_json::json!({ "ok": true, "source": source, "appended": appended })),
            )
                .into_response()
        }
        Err(e) => ingest_error_response(e),
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct IngestPageBody {
    space_id: String,
    url: String,
    #[serde(default)]
    title: String,
    #[serde(default)]
    html: String,
    #[serde(default)]
    text: String,
    #[serde(default)]
    tags: Vec<String>,
    note: Option<String>,
    overwrite_source_id: Option<String>,
}

async fn handle_ingest_page(
    State(state): State<BridgeState>,
    Json(body): Json<IngestPageBody>,
) -> Response {
    if body.url.trim().is_empty() {
        return json_error(StatusCode::BAD_REQUEST, "BAD_REQUEST", "网页 URL 不能为空");
    }
    let (settings, dir) = match commands::read_settings_and_space_dir(&body.space_id) {
        Ok(x) => x,
        Err(e) => return json_error(StatusCode::NOT_FOUND, "SPACE_NOT_FOUND", e),
    };
    let (extracted_title, extracted_text) = if body.html.trim().is_empty() {
        (body.title.clone(), body.text.clone())
    } else {
        ingest::extract_from_html(&body.html, &body.title)
    };
    let final_title = if !body.title.trim().is_empty() {
        body.title.trim().to_string()
    } else {
        extracted_title
    };
    let final_text = if body.text.trim().chars().count() >= extracted_text.chars().count()
        && body.text.trim().chars().count() > 80
    {
        body.text.trim().to_string()
    } else if extracted_text.trim().chars().count() > 0 {
        extracted_text
    } else {
        body.text.trim().to_string()
    };

    if final_text.trim().is_empty() {
        return json_error(
            StatusCode::UNPROCESSABLE_ENTITY,
            "THIN_CONTENT",
            "未能从当前页面提取到有效正文",
        );
    }

    match commands::save_web_snapshot_ex(
        &settings,
        &dir,
        &body.space_id,
        &body.url,
        &final_title,
        &body.html,
        &final_text,
        &body.tags,
        body.note.as_deref(),
        body.overwrite_source_id.as_deref(),
        true,
    )
    .await
    {
        Ok(source) => {
            commands::notify_sources_updated(&state.app, &body.space_id);
            if settings.extension.auto_notify {
                commands::notify_extension_ingested(&state.app, &source, "page");
            }
            let status = if body.overwrite_source_id.is_some() {
                StatusCode::OK
            } else {
                StatusCode::CREATED
            };
            (status, Json(serde_json::json!({ "ok": true, "source": source }))).into_response()
        }
        Err(e) => ingest_error_response(e),
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct IngestUrlBody {
    space_id: String,
    url: String,
    title: Option<String>,
    #[serde(default)]
    tags: Vec<String>,
}

async fn handle_ingest_url(
    State(state): State<BridgeState>,
    Json(body): Json<IngestUrlBody>,
) -> Response {
    let (settings, dir) = match commands::read_settings_and_space_dir(&body.space_id) {
        Ok(x) => x,
        Err(e) => return json_error(StatusCode::NOT_FOUND, "SPACE_NOT_FOUND", e),
    };
    match commands::ingest_url_source_with_tags(
        &settings,
        &dir,
        &body.space_id,
        &body.url,
        body.title.as_deref(),
        &body.tags,
    )
    .await
    {
        Ok(source) => {
            commands::notify_sources_updated(&state.app, &body.space_id);
            if settings.extension.auto_notify {
                commands::notify_extension_ingested(&state.app, &source, "url");
            }
            (
                StatusCode::CREATED,
                Json(serde_json::json!({ "ok": true, "source": source })),
            )
                .into_response()
        }
        Err(e) => ingest_error_response(e),
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct IngestNoteBody {
    space_id: String,
    title: Option<String>,
    content: String,
    url: Option<String>,
    #[serde(default)]
    tags: Vec<String>,
}

async fn handle_ingest_note(
    State(state): State<BridgeState>,
    Json(body): Json<IngestNoteBody>,
) -> Response {
    let (settings, dir) = match commands::read_settings_and_space_dir(&body.space_id) {
        Ok(x) => x,
        Err(e) => return json_error(StatusCode::NOT_FOUND, "SPACE_NOT_FOUND", e),
    };
    match commands::ingest_note_source(
        &settings,
        &dir,
        &body.space_id,
        body.title.as_deref(),
        &body.content,
        body.url.as_deref(),
        &body.tags,
    )
    .await
    {
        Ok(source) => {
            commands::notify_sources_updated(&state.app, &body.space_id);
            if settings.extension.auto_notify {
                commands::notify_extension_ingested(&state.app, &source, "note");
            }
            (
                StatusCode::CREATED,
                Json(serde_json::json!({ "ok": true, "source": source })),
            )
                .into_response()
        }
        Err(e) => ingest_error_response(e),
    }
}

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct ShowWindowBody {
    space_id: Option<String>,
    source_id: Option<String>,
}

async fn handle_show_window(
    State(state): State<BridgeState>,
    body: Option<Json<ShowWindowBody>>,
) -> Response {
    if let Some(win) = state.app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
    if let Some(Json(payload)) = body {
        if payload.space_id.is_some() || payload.source_id.is_some() {
            let _ = state.app.emit("extension-open-source", payload);
        }
    }
    Json(serde_json::json!({ "ok": true })).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{AppSettings, LlmSettings};

    #[test]
    fn test_origin_and_token_checks() {
        assert!(is_allowed_origin("chrome-extension://abcdefghijklmnop"));
        assert!(is_allowed_origin("moz-extension://1234-5678"));
        assert!(!is_allowed_origin("https://evil.example.com"));
        assert!(!is_allowed_origin("http://127.0.0.1:47832"));
        assert!(constant_time_eq(b"secret123", b"secret123"));
        assert!(!constant_time_eq(b"secret123", b"secret124"));
        assert!(!constant_time_eq(b"short", b"longer"));
    }

    #[test]
    fn test_url_normalization_and_tag_merge() {
        assert_eq!(
            commands::normalize_url_for_compare("https://Example.COM/post/#section-1"),
            "https://example.com/post/"
        );
        assert_eq!(
            commands::normalize_url_for_compare("https://example.com/"),
            commands::normalize_url_for_compare("https://example.com")
        );
        let merged = commands::merge_tags(
            &["网页摘录".into(), "RAG".into()],
            &["rag".into(), "SQLite".into(), "  ".into()],
        );
        assert_eq!(merged, vec!["网页摘录", "RAG", "SQLite"]);
    }

    #[tokio::test]
    async fn test_clip_append_and_page_overwrite_flow() {
        let dir = std::env::temp_dir().join(format!("rp-ext-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let settings = AppSettings {
            data_root: dir.to_string_lossy().to_string(),
            llm: LlmSettings {
                embedding_provider: "none".to_string(),
                ..Default::default()
            },
            appearance: Default::default(),
            extension: Default::default(),
        };

        // 1. Save initial webpage snapshot
        let snap1 = commands::save_web_snapshot_ex(
            &settings,
            &dir,
            "sp1",
            "https://example.com/article",
            "测试文章",
            "<html><body><h1>测试文章</h1><p>第一版正文内容足够长用于测试入库。</p></body></html>",
            "第一版正文内容足够长用于测试入库。",
            &["深度阅读".into()],
            Some("我的备注"),
            None,
            true,
        )
        .await
        .unwrap();
        assert_eq!(snap1.seq_num, 1);
        assert!(snap1.tags.contains(&"深度阅读".to_string()));

        // 2. Duplicate URL with fragment should fail with Duplicate
        let dup = commands::save_web_snapshot_ex(
            &settings,
            &dir,
            "sp1",
            "https://example.com/article#top",
            "测试文章",
            "<html></html>",
            "不同正文但相同 URL",
            &[],
            None,
            None,
            true,
        )
        .await;
        assert!(matches!(dup, Err(IngestError::Duplicate(_))));

        // 3. Overwrite existing snapshot preserves id and seq_num
        let snap2 = commands::save_web_snapshot_ex(
            &settings,
            &dir,
            "sp1",
            "https://example.com/article",
            "测试文章 v2",
            "<html><body><p>第二版</p></body></html>",
            "第二版更新后的正文内容。",
            &["已更新".into()],
            None,
            Some(&snap1.id),
            true,
        )
        .await
        .unwrap();
        assert_eq!(snap2.id, snap1.id);
        assert_eq!(snap2.seq_num, snap1.seq_num);
        assert!(snap2.tags.contains(&"深度阅读".to_string()));
        assert!(snap2.tags.contains(&"已更新".to_string()));

        // 4. Create clip note then append second selection
        let (clip1, appended1) = commands::ingest_clip_source(
            &settings,
            &dir,
            "sp1",
            "https://example.com/article",
            "测试文章",
            None,
            "这是第一段被选中的重点文字。",
            None,
            Some("值得复查"),
            &["重点".into()],
            None,
        )
        .await
        .unwrap();
        assert!(!appended1);
        assert!(clip1.tags.contains(&"网页摘录".to_string()));
        assert!(clip1.tags.contains(&"重点".to_string()));

        let (clip2, appended2) = commands::ingest_clip_source(
            &settings,
            &dir,
            "sp1",
            "https://example.com/article",
            "测试文章",
            None,
            "这是第二段追加的文字。",
            None,
            None,
            &[],
            Some(&clip1.id),
        )
        .await
        .unwrap();
        assert!(appended2);
        assert_eq!(clip2.id, clip1.id);
        let md = std::fs::read_to_string(&clip2.md_path).unwrap();
        assert!(md.contains("第一段被选中的重点文字"));
        assert!(md.contains("第二段追加的文字"));

        // 5. check_url_in_space returns both snapshot and clip note
        let check = commands::check_url_in_space(&dir, "https://example.com/article#bottom").unwrap();
        assert_eq!(check.snapshot.unwrap().id, snap1.id);
        assert_eq!(check.clips.len(), 1);
        assert_eq!(check.clips[0].id, clip1.id);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
