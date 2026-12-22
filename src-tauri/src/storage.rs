use crate::models::{AppSettings, Space, SynthesisDoc, SynthesisSection};
use chrono::Utc;
use std::fs;
use std::path::{Path, PathBuf};
use uuid::Uuid;

pub const KEYCHAIN_SERVICE: &str = "com.researchpal.desktop";

pub fn default_data_root() -> PathBuf {
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("ResearchPal")
}

pub fn settings_path() -> PathBuf {
    dirs::config_dir()
        .unwrap_or_else(default_data_root)
        .join("research-pal")
        .join("settings.json")
}

pub fn load_settings() -> AppSettings {
    let path = settings_path();
    if let Ok(raw) = fs::read_to_string(&path) {
        if let Ok(mut parsed) = serde_json::from_str::<AppSettings>(&raw) {
            parsed.llm.has_chat_api_key = get_keychain_secret("chat_api_key").is_some();
            parsed.llm.has_embedding_api_key = get_keychain_secret("embedding_api_key").is_some();
            parsed.extension.has_token = get_keychain_secret("extension_token").is_some();
            return parsed;
        }
    }
    let mut def = AppSettings {
        data_root: default_data_root().to_string_lossy().to_string(),
        llm: Default::default(),
        appearance: Default::default(),
        extension: Default::default(),
    };
    def.llm.has_chat_api_key = get_keychain_secret("chat_api_key").is_some();
    def.llm.has_embedding_api_key = get_keychain_secret("embedding_api_key").is_some();
    def.extension.has_token = get_keychain_secret("extension_token").is_some();
    def
}

pub fn generate_extension_token() -> String {
    format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple())
}

pub fn ensure_extension_token() -> Result<String, String> {
    if let Some(existing) = get_keychain_secret("extension_token") {
        if existing.len() >= 32 {
            return Ok(existing);
        }
    }
    regenerate_extension_token()
}

pub fn regenerate_extension_token() -> Result<String, String> {
    let token = generate_extension_token();
    set_keychain_secret("extension_token", &token)?;
    Ok(token)
}

pub fn save_settings(settings: &AppSettings) -> Result<(), String> {
    let path = settings_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed to create config dir: {e}"))?;
    }
    let json = serde_json::to_string_pretty(settings)
        .map_err(|e| format!("Failed to serialize settings: {e}"))?;
    fs::write(&path, json).map_err(|e| format!("Failed to write settings: {e}"))
}

#[cfg(target_os = "macos")]
pub fn set_keychain_secret(account: &str, value: &str) -> Result<(), String> {
    if value.trim().is_empty() {
        let _ = std::process::Command::new("security")
            .args(["delete-generic-password", "-s", KEYCHAIN_SERVICE, "-a", account])
            .output();
        return Ok(());
    }
    let output = std::process::Command::new("security")
        .args([
            "add-generic-password",
            "-U",
            "-s",
            KEYCHAIN_SERVICE,
            "-a",
            account,
            "-w",
            value,
        ])
        .output()
        .map_err(|e| format!("Keychain command failed: {e}"))?;
    if !output.status.success() {
        let err = String::from_utf8_lossy(&output.stderr);
        return Err(format!("Failed to store secret in Keychain: {err}"));
    }
    Ok(())
}

#[cfg(target_os = "macos")]
pub fn get_keychain_secret(account: &str) -> Option<String> {
    let output = std::process::Command::new("security")
        .args([
            "find-generic-password",
            "-s",
            KEYCHAIN_SERVICE,
            "-a",
            account,
            "-w",
        ])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let val = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if val.is_empty() {
        None
    } else {
        Some(val)
    }
}

#[cfg(not(target_os = "macos"))]
pub fn set_keychain_secret(account: &str, value: &str) -> Result<(), String> {
    let dir = settings_path().parent().unwrap_or(Path::new(".")).join("secrets");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let p = dir.join(account);
    if value.trim().is_empty() {
        let _ = fs::remove_file(p);
    } else {
        fs::write(p, value).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(not(target_os = "macos"))]
pub fn get_keychain_secret(account: &str) -> Option<String> {
    let p = settings_path().parent()?.join("secrets").join(account);
    let val = fs::read_to_string(p).ok()?.trim().to_string();
    if val.is_empty() { None } else { Some(val) }
}

pub fn spaces_root(data_root: &str) -> PathBuf {
    PathBuf::from(data_root).join("spaces")
}

pub fn slugify(name: &str) -> String {
    let mut out = String::new();
    let mut prev_dash = false;
    for ch in name.chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch.to_ascii_lowercase());
            prev_dash = false;
        } else if (ch == ' ' || ch == '-' || ch == '_') && !prev_dash && !out.is_empty() {
            out.push('-');
            prev_dash = true;
        }
    }
    let trimmed = out.trim_matches('-').to_string();
    if trimmed.is_empty() {
        format!("space-{}", &Uuid::new_v4().to_string()[..8])
    } else {
        format!("{}-{}", &trimmed[..trimmed.len().min(32)], &Uuid::new_v4().to_string()[..4])
    }
}

pub fn ensure_space_dirs(space_dir: &Path) -> Result<(), String> {
    for sub in ["raw", "raw/snapshots", "sources", "synthesis", "notes"] {
        fs::create_dir_all(space_dir.join(sub))
            .map_err(|e| format!("Failed to create dir {sub}: {e}"))?;
    }
    Ok(())
}

pub fn create_space_on_disk(data_root: &str, name: &str, description: &str) -> Result<Space, String> {
    let slug = slugify(name);
    let dir = spaces_root(data_root).join(&slug);
    ensure_space_dirs(&dir)?;
    let now = Utc::now().to_rfc3339();
    let space = Space {
        id: Uuid::new_v4().to_string(),
        slug,
        name: name.trim().to_string(),
        description: description.trim().to_string(),
        path: dir.to_string_lossy().to_string(),
        source_count: 0,
        created_at: now.clone(),
        updated_at: now.clone(),
    };
    let meta_json = serde_json::to_string_pretty(&space).map_err(|e| e.to_string())?;
    fs::write(dir.join("space.json"), meta_json).map_err(|e| e.to_string())?;

    // Initialize synthesis overview file
    let synth = SynthesisDoc {
        space_id: space.id.clone(),
        overview_intro: if description.trim().is_empty() {
            "将网页、PDF、DOCX、Markdown 或零散笔记放入左侧资料库，点击「刷新总览」即可生成带出处的结构化专题归纳。".to_string()
        } else {
            description.trim().to_string()
        },
        sections: vec![
            SynthesisSection {
                id: "core".to_string(),
                title: "一、核心结论摘要".to_string(),
                body: "尚未生成摘要。添加资料后点击右上角「刷新总览」，或直接编辑并锁定此段落以防 AI 覆盖。".to_string(),
                locked: false,
            },
            SynthesisSection {
                id: "outline".to_string(),
                title: "二、主题大纲与核心概念".to_string(),
                body: "系统会根据已收录资料自动梳理关键概念、方法差异与待核查问题。".to_string(),
                locked: false,
            },
        ],
        conflicts_md: String::new(),
        updated_at: now,
    };
    save_synthesis_doc(&dir, &synth)?;
    Ok(space)
}

pub fn list_spaces_on_disk(data_root: &str) -> Result<Vec<Space>, String> {
    let root = spaces_root(data_root);
    fs::create_dir_all(&root).map_err(|e| format!("Failed to ensure spaces root: {e}"))?;
    let mut spaces = Vec::new();
    for entry in fs::read_dir(&root).map_err(|e| e.to_string())? {
        let entry = match entry {
            Ok(e) => e,
            Err(_) => continue,
        };
        let p = entry.path();
        if !p.is_dir() {
            continue;
        }
        let meta_path = p.join("space.json");
        if let Ok(raw) = fs::read_to_string(&meta_path) {
            if let Ok(mut sp) = serde_json::from_str::<Space>(&raw) {
                sp.path = p.to_string_lossy().to_string();
                spaces.push(sp);
            }
        }
    }
    spaces.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    Ok(spaces)
}

pub fn find_space_dir(data_root: &str, space_id: &str) -> Result<PathBuf, String> {
    let spaces = list_spaces_on_disk(data_root)?;
    spaces
        .into_iter()
        .find(|s| s.id == space_id)
        .map(|s| PathBuf::from(s.path))
        .ok_or_else(|| format!("Space not found: {space_id}"))
}

pub fn load_synthesis_doc(space_dir: &Path, space_id: &str) -> SynthesisDoc {
    let json_path = space_dir.join("synthesis").join("overview.json");
    if let Ok(raw) = fs::read_to_string(&json_path) {
        if let Ok(doc) = serde_json::from_str::<SynthesisDoc>(&raw) {
            return doc;
        }
    }
    SynthesisDoc {
        space_id: space_id.to_string(),
        overview_intro: "添加资料后点击「刷新总览」即可生成带出处的专题归纳。".to_string(),
        sections: vec![],
        conflicts_md: String::new(),
        updated_at: Utc::now().to_rfc3339(),
    }
}

pub fn save_synthesis_doc(space_dir: &Path, doc: &SynthesisDoc) -> Result<(), String> {
    ensure_space_dirs(space_dir)?;
    let syn_dir = space_dir.join("synthesis");
    let json = serde_json::to_string_pretty(doc).map_err(|e| e.to_string())?;
    fs::write(syn_dir.join("overview.json"), json).map_err(|e| e.to_string())?;

    // Also emit clean human-readable overview.md for Obsidian / backup
    let mut md = format!("# 专题总览\n\n> 更新时间：{}\n\n{}\n\n", doc.updated_at, doc.overview_intro);
    for sec in &doc.sections {
        let lock_tag = if sec.locked { " *(已锁定)*" } else { "" };
        md.push_str(&format!("## {}{}\n\n{}\n\n", sec.title, lock_tag, sec.body));
    }
    fs::write(syn_dir.join("overview.md"), md).map_err(|e| e.to_string())?;

    if !doc.conflicts_md.trim().is_empty() {
        fs::write(syn_dir.join("conflicts.md"), &doc.conflicts_md).map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub fn write_source_markdown(
    space_dir: &Path,
    subdir: &str,
    source_id: &str,
    title: &str,
    source_type: &str,
    url: Option<&str>,
    tags: &[String],
    summary: &str,
    body_md: &str,
) -> Result<PathBuf, String> {
    ensure_space_dirs(space_dir)?;
    let safe_id = source_id.replace(['/', '\\', ' '], "-");
    let path = space_dir.join(subdir).join(format!("{safe_id}.md"));
    let mut fm = String::from("---\n");
    fm.push_str(&format!("id: \"{}\"\n", source_id));
    fm.push_str(&format!("title: \"{}\"\n", title.replace('"', "\\\"")));
    fm.push_str(&format!("type: \"{}\"\n", source_type));
    if let Some(u) = url {
        fm.push_str(&format!("url: \"{}\"\n", u.replace('"', "\\\"")));
    }
    if !tags.is_empty() {
        fm.push_str(&format!("tags: [{}]\n", tags.iter().map(|t| format!("\"{}\"", t)).collect::<Vec<_>>().join(", ")));
    }
    if !summary.is_empty() {
        fm.push_str(&format!("summary: \"{}\"\n", summary.replace('\n', " ").replace('"', "\\\"")));
    }
    fm.push_str("---\n\n");
    fm.push_str(body_md);
    fs::write(&path, fm).map_err(|e| e.to_string())?;
    Ok(path)
}
