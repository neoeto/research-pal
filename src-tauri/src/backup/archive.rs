use super::{err, Result};
use crate::{
    db,
    models::{AppSettings, Space},
};
use rusqlite::{backup::Backup, Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    fs::{self, File},
    io::{self, Read, Write},
    path::{Component, Path},
    time::Duration,
};
use zip::{write::SimpleFileOptions, ZipArchive, ZipWriter};

pub const LIMIT: u64 = 64 * 1024 * 1024 * 1024;
const FILE_LIMIT: u64 = 8 * 1024 * 1024 * 1024;
const ENTRY_LIMIT: usize = 250_000;
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Manifest {
    pub version: u32,
    pub files: Vec<Entry>,
    pub settings: serde_json::Value,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Entry {
    pub path: String,
    pub size: u64,
    pub sha256: String,
}

pub fn safe_path(s: &str) -> Result<&Path> {
    let p = Path::new(s);
    if s.is_empty()
        || s.contains(['\\', '\0', ':'])
        || p.is_absolute()
        || p.components().any(|c| !matches!(c, Component::Normal(_)))
        || s.split('/').any(|c| c.is_empty() || c == "." || c == "..")
    {
        return Err("备份包含不安全路径".into());
    }
    Ok(p)
}
fn allowed(s: &str) -> bool {
    let p: Vec<_> = s.split('/').collect();
    p.len() >= 3
        && p[0] == "spaces"
        && ((p.len() == 3 && matches!(p[2], "space.json" | "space.sqlite"))
            || (p.len() >= 4 && matches!(p[2], "raw" | "sources" | "notes" | "synthesis")))
}
pub fn digest(p: &Path) -> Result<String> {
    let mut h = Sha256::new();
    let mut f = File::open(p).map_err(err)?;
    let mut buf = [0u8; 65536];
    loop {
        let n = f.read(&mut buf).map_err(err)?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(format!("{:x}", h.finalize()))
}
fn files(dir: &Path, root: &Path, out: &mut Vec<String>) -> Result<()> {
    for item in fs::read_dir(dir).map_err(err)? {
        let item = item.map_err(err)?;
        let ty = item.file_type().map_err(err)?;
        if ty.is_symlink() {
            return Err("资料库含符号链接，请移除链接后备份".into());
        }
        if ty.is_dir() {
            files(&item.path(), root, out)?;
        } else if ty.is_file() {
            let rel = item
                .path()
                .strip_prefix(root)
                .map_err(err)?
                .to_str()
                .ok_or("文件名不是 UTF-8")?
                .replace('\\', "/");
            safe_path(&rel)?;
            out.push(rel);
            if out.len() > ENTRY_LIMIT {
                return Err("备份文件数量超限".into());
            }
        } else {
            return Err("资料库包含不支持的特殊文件".into());
        }
    }
    Ok(())
}
fn ordinary(settings: &AppSettings) -> serde_json::Value {
    let mut llm = settings.llm.clone();
    llm.has_chat_api_key = false;
    llm.has_embedding_api_key = false;
    for endpoint in [&mut llm.chat_base_url, &mut llm.embedding_base_url] {
        if let Ok(mut url) = url::Url::parse(endpoint) {
            let _ = url.set_username("");
            let _ = url.set_password(None);
            url.set_query(None);
            url.set_fragment(None);
            *endpoint = url.to_string();
        } else {
            endpoint.clear();
        }
    }
    serde_json::json!({"llm": llm, "appearance": settings.appearance})
}
fn normalize_db(
    path: &Path,
    old_space: &Path,
    destination: Option<&Path>,
    space_id: &str,
) -> Result<()> {
    let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_WRITE).map_err(err)?;
    let unsafe_schema: i64 = conn
        .query_row(
            "SELECT count(*) FROM sqlite_master WHERE type IN ('trigger','view')",
            [],
            |r| r.get(0),
        )
        .map_err(err)?;
    if unsafe_schema != 0 {
        return Err("数据库包含不支持的触发器或视图".into());
    }
    conn.pragma_update(None, "trusted_schema", false)
        .map_err(err)?;
    let integrity: String = conn
        .query_row("PRAGMA integrity_check", [], |r| r.get(0))
        .map_err(err)?;
    if integrity != "ok" {
        return Err("备份数据库完整性校验失败".into());
    }
    let foreign: bool = conn
        .prepare("PRAGMA foreign_key_check")
        .map_err(err)?
        .query([])
        .map_err(err)?
        .next()
        .map_err(err)?
        .is_some();
    if foreign {
        return Err("数据库存在失效关联".into());
    }
    let foreign_sessions: i64 = conn
        .query_row(
            "SELECT count(*) FROM chat_sessions WHERE space_id<>?1",
            [space_id],
            |r| r.get(0),
        )
        .map_err(err)?;
    if foreign_sessions != 0 {
        return Err("聊天与专题身份不匹配".into());
    }
    let sources = db::list_sources(&conn)?;
    for source in sources {
        if source.space_id != space_id {
            return Err("来源与专题身份不匹配".into());
        }
        let convert = |raw: &str, md: bool| -> Result<String> {
            let relative = if destination.is_none() {
                Path::new(raw)
                    .strip_prefix(old_space)
                    .map_err(|_| "来源路径超出专题目录")?
                    .to_str()
                    .ok_or("路径不是 UTF-8")?
            } else {
                raw
            };
            let rel = safe_path(relative)?;
            let first = rel.components().next().ok_or("路径为空")?.as_os_str();
            if (md && first != "sources" && first != "notes") || (!md && first != "raw") {
                return Err("来源引用目录不正确".into());
            }
            let check = path.parent().ok_or("目录缺失")?.join(rel);
            if !check.is_file()
                || fs::symlink_metadata(&check)
                    .map_err(err)?
                    .file_type()
                    .is_symlink()
            {
                return Err("来源引用文件缺失或不安全".into());
            }
            Ok(destination
                .map(|d| d.join(rel).to_string_lossy().to_string())
                .unwrap_or_else(|| relative.to_string()))
        };
        let md = convert(&source.md_path, true)?;
        let raw = source
            .raw_path
            .as_deref()
            .map(|v| convert(v, false))
            .transpose()?;
        conn.execute(
            "UPDATE sources SET md_path=?1, raw_path=?2 WHERE id=?3",
            rusqlite::params![md, raw, source.id],
        )
        .map_err(err)?;
    }
    conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode=DELETE;")
        .map_err(err)?;
    Ok(())
}
pub fn fingerprint(settings: &AppSettings) -> Result<String> {
    let root = Path::new(&settings.data_root);
    let mut list = vec![];
    if root.join("spaces").exists() {
        files(&root.join("spaces"), root, &mut list)?;
    }
    list.sort();
    let mut h = Sha256::new();
    h.update(serde_json::to_vec(&ordinary(settings)).map_err(err)?);
    for rel in list {
        if rel.ends_with("-shm") {
            continue;
        }
        let m = fs::metadata(root.join(&rel)).map_err(err)?;
        h.update(rel.as_bytes());
        h.update(m.len().to_le_bytes());
        if let Ok(t) = m.modified().and_then(|t| {
            t.duration_since(std::time::UNIX_EPOCH)
                .map_err(io::Error::other)
        }) {
            h.update(t.as_nanos().to_le_bytes());
        }
    }
    Ok(format!("{:x}", h.finalize()))
}
pub fn snapshot(settings: &AppSettings, stage: &Path, archive: &Path) -> Result<()> {
    let root = Path::new(&settings.data_root);
    fs::create_dir_all(stage.join("spaces")).map_err(err)?;
    if root.join("spaces").exists()
        && fs::symlink_metadata(root.join("spaces"))
            .map_err(err)?
            .file_type()
            .is_symlink()
    {
        return Err("资料库目录不能是符号链接".into());
    }
    let mut spaces = Vec::new();
    let mut ids = HashSet::new();
    fs::create_dir_all(root.join("spaces")).map_err(err)?;
    for entry in fs::read_dir(root.join("spaces")).map_err(err)? {
        let entry = entry.map_err(err)?;
        let ty = entry.file_type().map_err(err)?;
        if ty.is_symlink() {
            return Err("专题目录不能是符号链接".into());
        }
        if !ty.is_dir() {
            continue;
        }
        let space: Space = serde_json::from_reader(
            File::open(entry.path().join("space.json"))
                .map_err(|_| "专题元数据缺失，备份已停止以避免遗漏数据")?,
        )
        .map_err(|_| "专题元数据损坏，备份已停止以避免遗漏数据")?;
        if entry.file_name().to_str() != Some(space.slug.as_str()) || !ids.insert(space.id.clone())
        {
            return Err("专题身份与目录不匹配".into());
        }
        spaces.push(space);
    }
    let mut total = 0u64;
    for space in spaces {
        safe_path(&space.slug)?;
        if Path::new(&space.slug).components().count() != 1 {
            return Err("专题目录不安全".into());
        }
        let src = root.join("spaces").join(&space.slug);
        let dst = stage.join("spaces").join(&space.slug);
        if fs::symlink_metadata(&src)
            .map_err(err)?
            .file_type()
            .is_symlink()
        {
            return Err("专题目录不能是符号链接".into());
        }
        fs::create_dir_all(&dst).map_err(err)?;
        let mut paths = vec![];
        files(&src, root, &mut paths)?;
        for rel in paths {
            if !allowed(&rel) || rel.ends_with("/space.sqlite") {
                continue;
            }
            let size = fs::metadata(root.join(&rel)).map_err(err)?.len();
            total = total.checked_add(size).ok_or("备份过大")?;
            if size > FILE_LIMIT || total > LIMIT {
                return Err("备份超出大小限制（单文件 8 GiB，总量 64 GiB）".into());
            }
            if fs2::available_space(stage).map_err(err)? < size.saturating_mul(3) + 64 * 1024 * 1024
            {
                return Err("本地暂存空间不足".into());
            }
            let target = stage.join(&rel);
            fs::create_dir_all(target.parent().unwrap()).map_err(err)?;
            fs::copy(root.join(&rel), target).map_err(err)?;
        }
        let source_db = Connection::open(src.join("space.sqlite")).map_err(err)?;
        let mut target_db = Connection::open(dst.join("space.sqlite")).map_err(err)?;
        Backup::new(&source_db, &mut target_db)
            .map_err(err)?
            .run_to_completion(128, Duration::from_millis(5), None)
            .map_err(err)?;
        drop(target_db);
        drop(source_db);
        normalize_db(&dst.join("space.sqlite"), &src, None, &space.id)?;
        let mut meta = space;
        meta.path.clear();
        fs::write(
            dst.join("space.json"),
            serde_json::to_vec(&meta).map_err(err)?,
        )
        .map_err(err)?;
    }
    let mut paths = vec![];
    files(stage, stage, &mut paths)?;
    paths.sort();
    let mut manifest = Manifest {
        version: 1,
        files: vec![],
        settings: ordinary(settings),
    };
    let mut zip = ZipWriter::new(File::create(archive).map_err(err)?);
    let opts = SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated)
        .unix_permissions(0o600)
        .large_file(true);
    let mut size = 0u64;
    for rel in paths {
        let path = stage.join(&rel);
        let len = fs::metadata(&path).map_err(err)?.len();
        size += len;
        if len > FILE_LIMIT || size > LIMIT {
            return Err("备份大小超限".into());
        }
        manifest.files.push(Entry {
            path: rel.clone(),
            size: len,
            sha256: digest(&path)?,
        });
        zip.start_file(rel, opts).map_err(err)?;
        io::copy(&mut File::open(path).map_err(err)?, &mut zip).map_err(err)?;
    }
    zip.start_file("manifest.json", opts).map_err(err)?;
    zip.write_all(&serde_json::to_vec(&manifest).map_err(err)?)
        .map_err(err)?;
    zip.finish().map_err(err)?.sync_all().map_err(err)?;
    Ok(())
}
pub fn unpack(
    archive: &Path,
    stage: &Path,
    final_root: &Path,
) -> Result<(usize, serde_json::Value)> {
    let mut zip = ZipArchive::new(File::open(archive).map_err(err)?).map_err(err)?;
    if zip.len() > ENTRY_LIMIT + 1 {
        return Err("备份文件数量超限".into());
    }
    let manifest: Manifest = {
        let file = zip.by_name("manifest.json").map_err(err)?;
        if file.size() > 32 * 1024 * 1024 {
            return Err("备份清单过大".into());
        }
        serde_json::from_reader(file.take(32 * 1024 * 1024 + 1))
            .map_err(|_| "备份清单格式不兼容")?
    };
    if manifest.version != 1 {
        return Err("不支持此备份版本，请更新应用".into());
    }
    let expected: std::collections::HashMap<_, _> = manifest
        .files
        .iter()
        .map(|f| (f.path.as_str(), f))
        .collect();
    if expected.len() != manifest.files.len() || zip.len() != expected.len() + 1 {
        return Err("清单含重复或缺失文件".into());
    }
    let mut seen = HashSet::new();
    let mut total = 0u64;
    for i in 0..zip.len() {
        let mut file = zip.by_index(i).map_err(err)?;
        let name = file.name().to_string();
        safe_path(&name)?;
        if !seen.insert(name.clone()) {
            return Err("归档含重复路径".into());
        }
        if let Some(mode) = file.unix_mode() {
            let kind = mode & 0o170000;
            if kind != 0 && kind != 0o100000 {
                return Err("归档包含链接或特殊文件".into());
            }
        }
        if name == "manifest.json" {
            continue;
        }
        if !allowed(&name) {
            return Err("归档含未授权文件".into());
        }
        let entry = expected.get(name.as_str()).ok_or("文件不在清单中")?;
        total = total.checked_add(file.size()).ok_or("归档过大")?;
        if file.size() != entry.size || file.size() > FILE_LIMIT || total > LIMIT {
            return Err("归档大小超限或清单不匹配".into());
        }
        if fs2::available_space(stage).map_err(err)? < file.size() + 64 * 1024 * 1024 {
            return Err("恢复所需空间不足".into());
        }
        let dest = stage.join(&name);
        fs::create_dir_all(dest.parent().unwrap()).map_err(err)?;
        let mut out = File::options()
            .write(true)
            .create_new(true)
            .open(&dest)
            .map_err(err)?;
        let n = io::copy(&mut (&mut file).take(entry.size + 1), &mut out).map_err(err)?;
        if n != entry.size || digest(&dest)? != entry.sha256 {
            return Err("备份文件校验失败".into());
        }
    }
    fs::create_dir_all(stage.join("spaces")).map_err(err)?;
    let mut count = 0;
    let mut ids = HashSet::new();
    for d in fs::read_dir(stage.join("spaces")).map_err(err)? {
        let d = d.map_err(err)?;
        let mut space: Space =
            serde_json::from_reader(File::open(d.path().join("space.json")).map_err(err)?)
                .map_err(err)?;
        let slug = d.file_name().to_string_lossy().to_string();
        if space.slug != slug || !ids.insert(space.id.clone()) {
            return Err("专题身份校验失败".into());
        }
        let target = final_root.join("spaces").join(&slug);
        normalize_db(
            &d.path().join("space.sqlite"),
            Path::new(""),
            Some(&target),
            &space.id,
        )?;
        space.path = target.to_string_lossy().to_string();
        fs::write(
            d.path().join("space.json"),
            serde_json::to_vec(&space).map_err(err)?,
        )
        .map_err(err)?;
        count += 1;
    }
    // Deserialize only the explicit ordinary settings allowlist, never data roots or credentials.
    let _: crate::models::LlmSettings = serde_json::from_value(
        manifest
            .settings
            .get("llm")
            .cloned()
            .ok_or("缺少模型设置")?,
    )
    .map_err(err)?;
    let _: crate::models::AppearanceSettings = serde_json::from_value(
        manifest
            .settings
            .get("appearance")
            .cloned()
            .ok_or("缺少外观设置")?,
    )
    .map_err(err)?;
    Ok((count, manifest.settings))
}
