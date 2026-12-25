mod backup;
mod bridge;
mod browser;
mod commands;
mod db;
mod ingest;
mod llm;
mod models;
mod storage;

use chrono::Utc;
use std::path::Path;
use uuid::Uuid;

fn bootstrap_default_space() {
    let settings = storage::load_settings();
    let spaces = storage::list_spaces_on_disk(&settings.data_root).unwrap_or_default();
    if !spaces.is_empty() {
        return;
    }

    let Ok(space) = storage::create_space_on_disk(
        &settings.data_root,
        "示例调研：本地知识检索设计",
        "这是一个自动创建的示例专题，所有文件以可读 Markdown 与 SQLite 索引形式存放在本地 ~/ResearchPal/spaces/ 目录中。",
    ) else {
        return;
    };

    let dir = Path::new(&space.path);
    let sample_body = "# ResearchPal 快速上手指南\n\n\
## 一、专题完全隔离\n\n\
每个调研专题都有独立的本地目录（raw/、sources/、synthesis/、notes/）和独立的 space.sqlite 索引库，可直接用 iCloud / Git 备份，也可配合 Obsidian 浏览。\n\n\
## 二、如何收录需要登录的网页\n\n\
点击顶栏「内置浏览器」，从右侧展开的半宽面板中访问目标网页并完成登录与 JS 渲染，然后点击面板顶部「收录此页」，宿主端将安全读取渲染后的 DOM 快照并自动建立索引。拖动面板左边缘可调整宽度，也可点击右上角按钮弹出为独立窗口。\n\n\
## 三、严格闭卷与出处核验\n\n\
右侧问答默认开启「严格闭卷」模式，仅依据勾选资料作答并标注 [1]、[2] 引用角标。悬停角标可预览原文片段，点击即可在中栏高亮定位（PDF 自动跳转至对应页码）。\n\n\
## 四、混合检索与模型配置\n\n\
在「模型与存储」设置中填入任意 OpenAI 兼容接口（OpenAI / DeepSeek / Gemini / OpenRouter）、Anthropic 或本地 Ollama。API Key 保存在 macOS Keychain 中，绝不写入明文配置文件。";

    let src_id = Uuid::new_v4().to_string();
    let tags = vec!["使用指南".to_string(), "本地优先".to_string()];
    let summary = "介绍 ResearchPal 的专题隔离存储目录、内置 WKWebView 登录收录、严格闭卷引用核验与 Keychain 安全配置方式。";
    let key_points = vec![
        "每个专题独立目录与 space.sqlite，索引可随时从磁盘重建。".to_string(),
        "内置 WKWebView 窗口持久化登录态，点击「收录此页」直接读取渲染 DOM。".to_string(),
        "支持 BYOK 云端模型与本地 Ollama，API Key 存于 macOS Keychain。".to_string(),
    ];

    let Ok(md_path) = storage::write_source_markdown(
        dir,
        "notes",
        &src_id,
        "ResearchPal 快速上手指南",
        "note",
        None,
        &tags,
        summary,
        sample_body,
    ) else {
        return;
    };

    if let Ok(conn) = db::open_space_db(dir) {
        let src = models::Source {
            id: src_id.clone(),
            space_id: space.id.clone(),
            seq_num: 1,
            source_type: "note".to_string(),
            title: "ResearchPal 快速上手指南".to_string(),
            author_or_origin: "notes/getting-started.md".to_string(),
            url: None,
            raw_path: None,
            md_path: md_path.to_string_lossy().to_string(),
            lang: "ZH".to_string(),
            tags,
            summary: summary.to_string(),
            key_points,
            page_count: None,
            selected: true,
            status: "ready".to_string(),
            content_hash: ingest::sha256_hex(sample_body.as_bytes()),
            created_at: Utc::now().to_rfc3339(),
        };
        let _ = db::insert_source(&conn, &src);
        let chunks = ingest::chunk_text(&src_id, sample_body, "§");
        let _ = db::replace_chunks(&conn, &src_id, &chunks, None);
        let _ = db::ensure_default_session(&conn, &space.id);
    }

    let synth = models::SynthesisDoc {
        space_id: space.id,
        overview_intro: "欢迎使用 ResearchPal！你可以直接删除这个示例专题，或往左侧拖入自己的 PDF、DOCX、Markdown 与网页开始调研。".to_string(),
        sections: vec![
            models::SynthesisSection {
                id: "core".to_string(),
                title: "一、核心结论摘要".to_string(),
                body: "本工具采用**本地可读目录 + SQLite 混合检索（FTS5 + 可选向量）**架构，内置 WKWebView 浏览器解决需登录网页的采集难题，并默认以「严格闭卷」策略保障回答可溯源 [1]。".to_string(),
                locked: true,
            },
            models::SynthesisSection {
                id: "outline".to_string(),
                title: "二、主题大纲与核心概念".to_string(),
                body: "- **专题隔离存储**：每个专题对应 `~/ResearchPal/spaces/<slug>/` 下的完整目录 [1]。\n- **内置浏览器采集**：支持登录态保留与 CSP 无关的原生快照抓取 [1]。\n- **模型自由接入**：支持 OpenAI 兼容 API、Anthropic 与本地 Ollama，密钥存 Keychain [1]。".to_string(),
                locked: false,
            },
        ],
        conflicts_md: String::new(),
        updated_at: Utc::now().to_rfc3339(),
    };
    let _ = storage::save_synthesis_doc(dir, &synth);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
    use tauri::tray::TrayIconBuilder;
    use tauri::{Emitter, Manager};
    use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

    backup::initialize().expect("无法锁定资料库或恢复未完成的切换");
    bootstrap_default_space();

    tauri::Builder::default()
        .manage(browser::BrowserState::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state() == ShortcutState::Pressed
                        && shortcut.matches(Modifiers::ALT, Code::Space)
                    {
                        let _ = commands::toggle_quick_drop(app.clone());
                    }
                })
                .build(),
        )
        .setup(|app| {
            // Register global shortcut ⌥Space (ignore gracefully if occupied by another app)
            let shortcut = Shortcut::new(Some(Modifiers::ALT), Code::Space);
            if let Err(err) = app.global_shortcut().register(shortcut) {
                eprintln!("Global shortcut Alt+Space unavailable: {err}");
            }

            // Build macOS menu bar tray icon
            let quick_drop_item =
                MenuItem::with_id(app, "quick-drop", "呼出速丢框 (⌥Space)", true, None::<&str>)?;
            let main_win_item =
                MenuItem::with_id(app, "show-main", "打开主窗口", true, None::<&str>)?;
            let sep = PredefinedMenuItem::separator(app)?;
            let quit_item = MenuItem::with_id(app, "quit", "退出 ResearchPal", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&quick_drop_item, &main_win_item, &sep, &quit_item])?;

            let mut tray_builder = TrayIconBuilder::new()
                .menu(&menu)
                .show_menu_on_left_click(true)
                .tooltip("ResearchPal · ⌥Space 呼出速丢框")
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "quick-drop" => {
                        let _ = commands::toggle_quick_drop(app.clone());
                    }
                    "show-main" => {
                        let _ = commands::show_main_window(app.clone());
                    }
                    "quit" => {
                        app.exit(0);
                    }
                    _ => {}
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            let _ = tray_builder.build(app)?;

            // Hide quick-drop instead of destroying on close so subsequent summons stay instant
            if let Some(qd) = app.get_webview_window("quick-drop") {
                let qd_clone = qd.clone();
                let app_handle = app.handle().clone();
                qd.on_window_event(move |ev| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = ev {
                        api.prevent_close();
                        let _ = qd_clone.hide();
                        let _ = app_handle.emit("quick-drop-hidden", ());
                    }
                });
            }

            backup::start_scheduler(app.handle().clone());

            // Start local loopback HTTP bridge for the Chrome companion extension
            bridge::start_if_enabled(app.handle().clone());

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            backup::get_backup_status,
            backup::save_backup_config,
            backup::test_backup_connection,
            backup::run_backup,
            backup::list_backups,
            backup::prepare_restore,
            backup::confirm_restore,
            backup::discard_restore,
            backup::rollback_restore,
            commands::get_settings,
            commands::save_settings,
            commands::get_extension_status,
            commands::get_extension_token,
            commands::regenerate_extension_token,
            commands::restart_extension_bridge,
            commands::list_spaces,
            commands::create_space,
            commands::list_sources,
            commands::get_source_detail,
            commands::toggle_source_selected,
            commands::set_all_sources_selected,
            commands::delete_source,
            commands::add_text_source,
            commands::update_text_source,
            commands::add_url_source,
            commands::import_local_file,
            commands::read_file_base64,
            commands::open_browser_window,
            commands::detach_browser_window,
            commands::set_browser_bounds,
            commands::close_browser_window,
            commands::browser_status,
            commands::browser_navigate_action,
            commands::capture_browser_page,
            commands::get_synthesis,
            commands::save_synthesis,
            commands::refresh_synthesis,
            commands::generate_conflicts,
            commands::list_chat_sessions,
            commands::create_chat_session,
            commands::list_chat_messages,
            commands::ask_question,
            commands::save_message_as_note,
            commands::search_space,
            commands::rebuild_space_index,
            commands::reveal_in_finder,
            commands::toggle_quick_drop,
            commands::hide_quick_drop,
            commands::show_main_window,
        ])
        .run(tauri::generate_context!())
        .expect("error while running ResearchPal");
}
