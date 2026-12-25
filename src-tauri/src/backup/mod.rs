mod archive;
#[cfg(test)]
mod tests;
mod webdav;

use crate::{models::AppSettings, storage};
use age::secrecy::{ExposeSecret, SecretString};
use chrono::{DateTime, Utc};
use fs2::FileExt;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs::{self, File},
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter};
use tempfile::TempDir;
use tokio::sync::{Mutex as AsyncMutex, RwLock, RwLockReadGuard, RwLockWriteGuard};
pub type Result<T> = std::result::Result<T, String>;
pub fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
static DATA: RwLock<()> = RwLock::const_new(());
static JOB: AsyncMutex<()> = AsyncMutex::const_new(());
static SECRETS: OnceLock<Mutex<HashMap<String, SecretString>>> = OnceLock::new();
static PREPARED: OnceLock<Mutex<Option<Prepared>>> = OnceLock::new();
static PROGRESS: OnceLock<Mutex<(String, Option<String>, Option<String>)>> = OnceLock::new();
static ROOTS: OnceLock<Mutex<HashMap<PathBuf, File>>> = OnceLock::new();
fn secrets() -> &'static Mutex<HashMap<String, SecretString>> {
    SECRETS.get_or_init(Default::default)
}
fn prepared() -> &'static Mutex<Option<Prepared>> {
    PREPARED.get_or_init(Default::default)
}
fn progress() -> &'static Mutex<(String, Option<String>, Option<String>)> {
    PROGRESS.get_or_init(|| Mutex::new(("就绪".into(), None, None)))
}
pub fn data_lease() -> Result<RwLockReadGuard<'static, ()>> {
    DATA.try_read()
        .map_err(|_| "资料库正在生成快照或恢复，请稍后重试".into())
}
async fn exclusive() -> Result<RwLockWriteGuard<'static, ()>> {
    let start = Instant::now();
    loop {
        if let Ok(g) = DATA.try_write() {
            return Ok(g);
        }
        if start.elapsed() > Duration::from_secs(120) {
            return Err("资料库仍有任务正在处理，请等任务结束后重试".into());
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct BackupConfig {
    pub url: String,
    pub username: String,
    pub directory: String,
    pub folder_name: String,
    pub encrypted: bool,
    pub automatic: bool,
    pub retention: usize,
}
impl Default for BackupConfig {
    fn default() -> Self {
        Self {
            url: String::new(),
            username: String::new(),
            directory: "ResearchPal".into(),
            folder_name: "research-pal-v1".into(),
            encrypted: true,
            automatic: false,
            retention: 10,
        }
    }
}
#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Saved {
    config: BackupConfig,
    last_success: Option<String>,
    fingerprint: Option<String>,
    rollback: Option<String>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupStatus {
    config: BackupConfig,
    has_webdav_password: bool,
    has_backup_password: bool,
    busy: bool,
    phase: String,
    error: Option<String>,
    warning: Option<String>,
    last_success: Option<String>,
    rollback_available: bool,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BackupRecord {
    pub version: u32,
    pub id: String,
    pub created_at: String,
    pub size: u64,
    pub sha256: String,
    pub encrypted: bool,
}
impl BackupRecord {
    fn validate(&self) -> Result<()> {
        if self.version != 1
            || !webdav::valid_id(&self.id)
            || DateTime::parse_from_rfc3339(&self.created_at).is_err()
            || self.size == 0
            || self.size > archive::LIMIT + 1024 * 1024 * 1024
            || self.sha256.len() != 64
            || !self.sha256.bytes().all(|c| c.is_ascii_hexdigit())
        {
            return Err("备份完成记录无效".into());
        }
        Ok(())
    }
    fn name(&self) -> String {
        format!("{}.{}", self.id, if self.encrypted { "age" } else { "zip" })
    }
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestorePreview {
    token: String,
    created_at: String,
    size: u64,
    encrypted: bool,
    space_count: usize,
}
struct Prepared {
    temp: TempDir,
    token: String,
    root: PathBuf,
    ordinary: serde_json::Value,
    expires: Instant,
}
#[derive(Serialize, Deserialize)]
struct Journal {
    before: String,
    old: AppSettings,
    committed: bool,
}
fn saved_path() -> PathBuf {
    storage::settings_path().with_file_name("backup.json")
}
fn load_at(path: &Path) -> Saved {
    fs::read(path)
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}
fn load() -> Saved {
    load_at(&saved_path())
}
pub fn atomic_json(path: &Path, value: &impl Serialize) -> Result<()> {
    let parent = path.parent().ok_or("配置目录不存在")?;
    fs::create_dir_all(parent).map_err(err)?;
    let mut tmp = tempfile::NamedTempFile::new_in(parent).map_err(err)?;
    serde_json::to_writer(&mut tmp, value).map_err(err)?;
    tmp.flush().map_err(err)?;
    tmp.as_file().sync_all().map_err(err)?;
    tmp.persist(path).map_err(err)?;
    sync_directory(parent)?;
    Ok(())
}
fn sync_directory(path: &Path) -> Result<()> {
    #[cfg(unix)]
    {
        File::open(path).and_then(|f| f.sync_all()).map_err(err)?;
    }
    #[cfg(not(unix))]
    {
        let _ = path;
    }
    Ok(())
}
fn save(s: &Saved) -> Result<()> {
    atomic_json(&saved_path(), s)
}
fn phase(s: &str) {
    progress().lock().unwrap().0 = s.into();
}
fn begin() {
    let mut p = progress().lock().unwrap();
    p.1 = None;
    p.2 = None;
}
fn finish<T>(r: &Result<T>) {
    let mut p = progress().lock().unwrap();
    if let Err(e) = r {
        p.0 = "操作失败".into();
        p.1 = Some(e.clone());
    } else {
        p.0 = "就绪".into();
    }
}
fn warn(s: String) {
    progress().lock().unwrap().2 = Some(s);
}
fn secret_id(kind: &str, config: &BackupConfig) -> String {
    use sha2::{Digest, Sha256};
    let identity = if kind == "webdav" {
        format!("{}\n{}", config.url, config.username)
    } else {
        "backup-passphrase".into()
    };
    format!("{kind}-{:x}", Sha256::digest(identity.as_bytes()))
}
fn secret(kind: &str, c: &BackupConfig) -> Option<SecretString> {
    let id = secret_id(kind, c);
    if let Some(s) = secrets().lock().unwrap().get(&id) {
        return Some(s.clone());
    }
    let value = keyring::Entry::new("com.researchpal.backup", &id)
        .ok()?
        .get_password()
        .ok()?;
    if value.is_empty() {
        None
    } else {
        let value = SecretString::from(value);
        secrets().lock().unwrap().insert(id, value.clone());
        Some(value)
    }
}
fn set_secret(kind: &str, c: &BackupConfig, value: String, remember: bool) -> Result<()> {
    let id = secret_id(kind, c);
    let value = SecretString::from(value);
    let entry = match keyring::Entry::new("com.researchpal.backup", &id) {
        Ok(entry) => entry,
        Err(_) if remember => {
            warn("系统凭据库不可用，密码仅在本次运行期间记住".into());
            secrets().lock().unwrap().insert(id, value);
            return Ok(());
        }
        Err(_) => return Err("无法访问系统凭据库以清除持久保存的密码".into()),
    };
    if remember {
        if entry.set_password(value.expose_secret()).is_err() {
            warn("系统凭据库不可用，密码仅在本次运行期间记住；下次启动需要解锁".into());
        }
    } else {
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => {}
            Err(_) => return Err("无法清除已记住的密码，请检查系统凭据库".into()),
        }
    }
    secrets().lock().unwrap().insert(id, value);
    Ok(())
}
fn dav(c: &BackupConfig) -> Result<webdav::Dav> {
    webdav::Dav::new(
        c,
        secret("webdav", c).ok_or("请填写 WebDAV 密码以解锁连接")?,
    )
}
pub fn claim_root(root: &str) -> Result<()> {
    fs::create_dir_all(root).map_err(err)?;
    let root = fs::canonicalize(root).map_err(err)?;
    let mut roots = ROOTS.get_or_init(Default::default).lock().unwrap();
    if roots.contains_key(&root) {
        return Ok(());
    }
    let f = File::options()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(root.join(".research-pal.lock"))
        .map_err(err)?;
    f.try_lock_exclusive()
        .map_err(|_| "此资料库已由另一个 ResearchPal 实例打开")?;
    roots.insert(root, f);
    Ok(())
}
pub fn initialize() -> Result<()> {
    let settings = storage::load_settings();
    claim_root(&settings.data_root)?;
    let root = Path::new(&settings.data_root);
    recover(root)?;
    for entry in fs::read_dir(root).map_err(err)? {
        let entry = entry.map_err(err)?;
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if (name.starts_with(".rp-backup-") || name.starts_with(".rp-restore-"))
            && entry.file_type().map_err(err)?.is_dir()
            && fs::read(entry.path().join(".research-pal-stage"))
                .ok()
                .as_deref()
                == Some(b"research-pal-backup-v1")
        {
            fs::remove_dir_all(entry.path()).map_err(err)?;
        }
    }
    Ok(())
}
fn stage(root: &Path, prefix: &str) -> Result<TempDir> {
    let dir = tempfile::Builder::new()
        .prefix(prefix)
        .tempdir_in(root)
        .map_err(err)?;
    fs::write(
        dir.path().join(".research-pal-stage"),
        b"research-pal-backup-v1",
    )
    .map_err(err)?;
    Ok(dir)
}
fn recover(root: &Path) -> Result<()> {
    recover_at(root, &storage::settings_path(), &saved_path())
}
fn recover_at(root: &Path, settings_path: &Path, backup_path: &Path) -> Result<()> {
    let path = root.join(".rp-restore-journal.json");
    if !path.exists() {
        return Ok(());
    }
    let j: Journal = serde_json::from_reader(File::open(&path).map_err(err)?).map_err(err)?;
    validate_before(&j.before)?;
    let before = root.join(&j.before);
    if j.committed {
        let mut s = load_at(backup_path);
        s.rollback = Some(j.before);
        s.fingerprint = None;
        atomic_json(backup_path, &s)?;
    } else {
        if before.join("spaces").exists() {
            if root.join("spaces").exists() {
                fs::rename(
                    root.join("spaces"),
                    root.join(format!(".rp-interrupted-{}", uuid::Uuid::new_v4())),
                )
                .map_err(err)?;
            }
            fs::rename(before.join("spaces"), root.join("spaces")).map_err(err)?;
        }
        atomic_json(settings_path, &j.old)?;
    }
    fs::remove_file(path).map_err(err)?;
    Ok(())
}
fn validate_before(name: &str) -> Result<()> {
    archive::safe_path(name)?;
    if !name.starts_with(".rp-before-")
        || name.contains('/')
        || uuid::Uuid::parse_str(&name[11..]).is_err()
    {
        return Err("恢复副本路径无效".into());
    }
    Ok(())
}
fn transaction(root: &Path, new_spaces: &Path, next: &AppSettings) -> Result<String> {
    if !storage::settings_path().exists() {
        atomic_json(&storage::settings_path(), &storage::load_settings())?;
    }
    transaction_at(
        root,
        new_spaces,
        next,
        &storage::settings_path(),
        &saved_path(),
    )
}
fn transaction_at(
    root: &Path,
    new_spaces: &Path,
    next: &AppSettings,
    settings_path: &Path,
    backup_path: &Path,
) -> Result<String> {
    let before = format!(".rp-before-{}", uuid::Uuid::new_v4());
    let old: AppSettings =
        serde_json::from_reader(File::open(settings_path).map_err(err)?).map_err(err)?;
    fs::create_dir(root.join(&before)).map_err(err)?;
    atomic_json(&root.join(&before).join("settings.json"), &old)?;
    let journal = root.join(".rp-restore-journal.json");
    let mut j = Journal {
        before: before.clone(),
        old,
        committed: false,
    };
    atomic_json(&journal, &j)?;
    let result = (|| {
        if root.join("spaces").exists() {
            fs::rename(root.join("spaces"), root.join(&before).join("spaces")).map_err(err)?;
        } else {
            fs::create_dir(root.join(&before).join("spaces")).map_err(err)?;
        }
        fs::rename(new_spaces, root.join("spaces")).map_err(err)?;
        sync_directory(&root.join(&before))?;
        sync_directory(root)?;
        atomic_json(settings_path, next)?;
        j.committed = true;
        atomic_json(&journal, &j)?;
        let mut s = load_at(backup_path);
        s.rollback = Some(before.clone());
        s.fingerprint = None;
        atomic_json(backup_path, &s)?;
        fs::remove_file(&journal).map_err(err)?;
        Ok(before.clone())
    })();
    if result.is_err() {
        recover_at(root, settings_path, backup_path)?;
    }
    result
}
#[tauri::command]
pub fn get_backup_status() -> BackupStatus {
    let s = load();
    let p = progress().lock().unwrap();
    BackupStatus {
        has_webdav_password: secret("webdav", &s.config).is_some(),
        has_backup_password: secret("backup", &s.config).is_some(),
        busy: JOB.try_lock().is_err(),
        phase: p.0.clone(),
        error: p.1.clone(),
        warning: p.2.clone(),
        last_success: s.last_success,
        rollback_available: s.rollback.as_deref().is_some_and(|name| {
            validate_before(name).is_ok()
                && Path::new(&storage::load_settings().data_root)
                    .join(name)
                    .join("spaces")
                    .is_dir()
        }),
        config: s.config,
    }
}
#[tauri::command]
pub async fn save_backup_config(
    config: BackupConfig,
    webdav_password: Option<String>,
    backup_password: Option<String>,
    remember: bool,
    allow_plaintext: bool,
) -> Result<BackupStatus> {
    let _job = JOB.try_lock().map_err(|_| "备份任务正在执行，请稍后保存")?;
    let _lease = data_lease()?;
    begin();
    let password_changed = backup_password.is_some();
    let result = (|| {
        if !(1..=1000).contains(&config.retention) {
            return Err("保留数量需为 1–1000".into());
        }
        if !config.encrypted && !allow_plaintext {
            return Err("请确认关闭加密后云端可读取内容".into());
        }
        webdav::Dav::new(&config, SecretString::from(String::new()))?;
        if !remember {
            for (kind, input) in [("webdav", &webdav_password), ("backup", &backup_password)] {
                if input.is_none() {
                    if let Some(v) = secret(kind, &config) {
                        set_secret(kind, &config, v.expose_secret().to_string(), false)?;
                    }
                }
            }
        }
        if let Some(p) = webdav_password {
            if p.is_empty() {
                return Err("WebDAV 密码不能为空".into());
            }
            set_secret("webdav", &config, p, remember)?;
        }
        if let Some(p) = backup_password {
            if p.chars().count() < 12 {
                return Err("备份密码至少需要 12 个字符，请使用独立的长密码".into());
            }
            set_secret("backup", &config, p, remember)?;
        }
        let mut s = load();
        if s.config.url != config.url
            || s.config.username != config.username
            || s.config.directory != config.directory
            || s.config.folder_name != config.folder_name
            || s.config.encrypted != config.encrypted
            || password_changed
        {
            s.last_success = None;
            s.fingerprint = None;
        }
        s.config = config;
        save(&s)
    })();
    finish(&result);
    result?;
    drop(_job);
    Ok(get_backup_status())
}
#[tauri::command]
pub async fn test_backup_connection() -> Result<()> {
    let _job = JOB.try_lock().map_err(|_| "已有备份任务")?;
    begin();
    phase("正在测试连接与读写权限");
    let r = async { dav(&load().config)?.test().await }.await;
    finish(&r);
    r
}
#[tauri::command]
pub async fn list_backups() -> Result<Vec<BackupRecord>> {
    let _job = JOB.try_lock().map_err(|_| "已有备份任务")?;
    begin();
    phase("正在读取备份列表");
    let r = async { dav(&load().config)?.list().await }.await;
    finish(&r);
    r
}
fn encrypt(input: &Path, output: &Path, password: SecretString) -> Result<()> {
    let encryptor = age::Encryptor::with_user_passphrase(password);
    let mut writer = encryptor
        .wrap_output(File::create(output).map_err(err)?)
        .map_err(|_| "无法加密备份")?;
    io::copy(&mut File::open(input).map_err(err)?, &mut writer).map_err(|_| "备份加密失败")?;
    writer
        .finish()
        .map_err(|_| "无法完成备份加密")?
        .sync_all()
        .map_err(err)?;
    Ok(())
}
fn decrypt(input: &Path, output: &Path, password: SecretString) -> Result<()> {
    let decryptor = age::Decryptor::new(
        File::open(input)
            .map_err(err)?
            .take(archive::LIMIT + 1024 * 1024 * 1024),
    )
    .map_err(|_| "加密备份格式无效")?;
    if !decryptor.is_scrypt() {
        return Err("仅支持独立密码加密的备份".into());
    }
    let mut key = age::scrypt::Identity::new(password);
    key.set_max_work_factor(20);
    let reader = decryptor
        .decrypt(std::iter::once(&key as &dyn age::Identity))
        .map_err(|_| "密码错误或加密备份已损坏")?;
    let mut out = File::create(output).map_err(err)?;
    let size = io::copy(&mut reader.take(archive::LIMIT + 1), &mut out)
        .map_err(|_| "密码错误或备份内容校验失败")?;
    if size > archive::LIMIT {
        return Err("解密内容大小超限".into());
    }
    out.sync_all().map_err(err)?;
    Ok(())
}
async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tokio::task::spawn_blocking(f)
        .await
        .map_err(|_| "本地备份任务中断")?
}
async fn backup_inner(automatic: bool) -> Result<()> {
    let mut s = load();
    let c = s.config.clone();
    let dav = dav(&c)?;
    let password = if c.encrypted {
        Some(secret("backup", &c).ok_or("备份密码未解锁，请在设置中输入密码")?)
    } else {
        None
    };
    phase("等待资料库任务完成");
    let lease = exclusive().await?;
    let settings = storage::load_settings();
    claim_root(&settings.data_root)?;
    let fp = archive::fingerprint(&settings)?;
    if automatic && s.fingerprint.as_deref() == Some(&fp) {
        return Ok(());
    }
    let temp = stage(Path::new(&settings.data_root), ".rp-backup-")?;
    phase("正在生成完整快照");
    let (temp, encrypted) = blocking(move || {
        let _lease = lease;
        archive::snapshot(
            &settings,
            &temp.path().join("snapshot"),
            &temp.path().join("backup.zip"),
        )?;
        Ok((temp, password))
    })
    .await?;
    phase("正在打包与加密");
    let encrypted_mode = c.encrypted;
    let temp = blocking(move || {
        if let Some(p) = encrypted {
            encrypt(
                &temp.path().join("backup.zip"),
                &temp.path().join("backup.age"),
                p,
            )?;
        }
        Ok(temp)
    })
    .await?;
    let path = temp.path().join(if encrypted_mode {
        "backup.age"
    } else {
        "backup.zip"
    });
    let id = format!(
        "rp1_{}_{}",
        Utc::now().format("%Y%m%dT%H%M%S"),
        uuid::Uuid::new_v4()
    );
    let sha_path = path.clone();
    let digest = blocking(move || archive::digest(&sha_path)).await?;
    let rec = BackupRecord {
        version: 1,
        id,
        created_at: Utc::now().to_rfc3339(),
        size: fs::metadata(&path).map_err(err)?.len(),
        sha256: digest,
        encrypted: encrypted_mode,
    };
    rec.validate()?;
    phase("正在上传备份");
    dav.ensure().await?;
    dav.put(&rec.name(), &path).await?;
    phase("正在读回校验上传内容");
    dav.download(&rec.name(), &temp.path().join("verify"), rec.size)
        .await?;
    let verify = temp.path().join("verify");
    if blocking(move || archive::digest(&verify)).await? != rec.sha256 {
        return Err("云端备份读回校验失败，旧备份保持不变".into());
    }
    let marker = serde_json::to_vec(&rec).map_err(err)?;
    dav.put_bytes(&format!("{}.json", rec.id), marker.clone())
        .await?;
    if dav.bytes(&format!("{}.json", rec.id), 16384).await? != marker {
        return Err("备份完成记录读回校验失败，旧备份保持不变".into());
    }
    s.last_success = Some(rec.created_at.clone());
    s.fingerprint = Some(fp);
    save(&s)?;
    phase("正在清理超额历史备份");
    let cleanup = async {
        for old in dav
            .list()
            .await?
            .into_iter()
            .skip(c.retention)
            .filter(|old| old.id != rec.id)
        {
            dav.delete(&format!("{}.json", old.id)).await?;
            dav.delete(&old.name()).await?;
        }
        Ok::<_, String>(())
    }
    .await;
    if cleanup.is_err() {
        warn("备份已成功，部分旧版本未能清理，将在下次成功备份时重试".into());
    }
    Ok(())
}
#[tauri::command]
pub async fn run_backup() -> Result<BackupStatus> {
    let _job = JOB.try_lock().map_err(|_| "已有备份任务，请等待")?;
    begin();
    let r = backup_inner(false).await;
    finish(&r);
    r?;
    drop(_job);
    Ok(get_backup_status())
}
#[tauri::command]
pub async fn prepare_restore(id: String, password: Option<String>) -> Result<RestorePreview> {
    let _job = JOB.try_lock().map_err(|_| "已有备份任务")?;
    prepared().lock().unwrap().take();
    begin();
    phase("正在下载并验证恢复包");
    let r = async {
        if !webdav::valid_id(&id) {
            return Err("备份标识无效".into());
        }
        let s = load();
        let dav = dav(&s.config)?;
        let rec: BackupRecord =
            serde_json::from_slice(&dav.bytes(&format!("{id}.json"), 16384).await?)
                .map_err(|_| "完成记录无效")?;
        rec.validate()?;
        if rec.id != id {
            return Err("备份身份不匹配".into());
        }
        let root = fs::canonicalize(storage::load_settings().data_root).map_err(err)?;
        let temp = stage(&root, ".rp-restore-")?;
        dav.download(&rec.name(), &temp.path().join("download"), rec.size)
            .await?;
        let pass = password
            .map(SecretString::from)
            .or_else(|| secret("backup", &s.config));
        let mode = rec.encrypted;
        let sha = rec.sha256.clone();
        let final_root = root.clone();
        let (temp, count, ordinary) = blocking(move || {
            if archive::digest(&temp.path().join("download"))? != sha {
                return Err("备份下载校验失败".into());
            }
            let zip = if mode {
                let dest = temp.path().join("archive.zip");
                decrypt(
                    &temp.path().join("download"),
                    &dest,
                    pass.ok_or("请输入该份备份的密码")?,
                )?;
                dest
            } else {
                temp.path().join("download")
            };
            fs::create_dir(temp.path().join("unpacked")).map_err(err)?;
            let (count, ordinary) =
                archive::unpack(&zip, &temp.path().join("unpacked"), &final_root)?;
            Ok((temp, count, ordinary))
        })
        .await?;
        let token = uuid::Uuid::new_v4().to_string();
        *prepared().lock().unwrap() = Some(Prepared {
            temp,
            root,
            token: token.clone(),
            ordinary,
            expires: Instant::now() + Duration::from_secs(1800),
        });
        Ok(RestorePreview {
            token,
            created_at: rec.created_at,
            size: rec.size,
            encrypted: rec.encrypted,
            space_count: count,
        })
    }
    .await;
    finish(&r);
    r
}
#[tauri::command]
pub async fn discard_restore() -> Result<()> {
    let _job = JOB.try_lock().map_err(|_| "已有备份任务")?;
    prepared().lock().unwrap().take();
    Ok(())
}
#[tauri::command]
pub async fn confirm_restore(app: AppHandle, token: String) -> Result<()> {
    let _job = JOB.try_lock().map_err(|_| "已有备份任务")?;
    begin();
    phase("等待正在进行的数据任务结束");
    let r = async {
        let lease = exclusive().await?;
        let p = prepared()
            .lock()
            .unwrap()
            .take()
            .ok_or("请先下载并验证备份")?;
        if p.token != token
            || p.expires < Instant::now()
            || fs::canonicalize(storage::load_settings().data_root).map_err(err)? != p.root
        {
            return Err("恢复预览已失效，请重新验证备份".into());
        }
        phase("正在保留本地副本并切换资料库");
        blocking(move || {
            let _lease = lease;
            let mut settings = storage::load_settings();
            settings.llm = serde_json::from_value(p.ordinary["llm"].clone()).map_err(err)?;
            settings.appearance =
                serde_json::from_value(p.ordinary["appearance"].clone()).map_err(err)?;
            transaction(&p.root, &p.temp.path().join("unpacked/spaces"), &settings)?;
            Ok(())
        })
        .await?;
        let _ = app.emit("backup-restored", ());
        Ok(())
    }
    .await;
    finish(&r);
    r
}
#[tauri::command]
pub async fn rollback_restore(app: AppHandle) -> Result<()> {
    let _job = JOB.try_lock().map_err(|_| "已有备份任务")?;
    begin();
    phase("正在回退至恢复前副本");
    let r = async {
        let lease = exclusive().await?;
        blocking(move || {
            let _lease = lease;
            let s = load();
            let name = s.rollback.ok_or("没有可回退副本")?;
            validate_before(&name)?;
            let root = fs::canonicalize(storage::load_settings().data_root).map_err(err)?;
            let dir = root.join(name);
            if fs::symlink_metadata(&dir)
                .map_err(err)?
                .file_type()
                .is_symlink()
            {
                return Err("副本路径不安全".into());
            }
            let mut old: AppSettings =
                serde_json::from_reader(File::open(dir.join("settings.json")).map_err(err)?)
                    .map_err(err)?;
            old.data_root = root.to_string_lossy().to_string();
            transaction(&root, &dir.join("spaces"), &old)?;
            Ok(())
        })
        .await?;
        let _ = app.emit("backup-restored", ());
        Ok(())
    }
    .await;
    finish(&r);
    r
}
pub fn start_scheduler(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut last_attempt = None;
        loop {
            tokio::time::sleep(Duration::from_secs(60)).await;
            // Drop expired previews and their plaintext temporary files.
            {
                let mut p = prepared().lock().unwrap();
                if p.as_ref().is_some_and(|p| p.expires < Instant::now()) {
                    p.take();
                }
            }
            let s = load();
            if !s.config.automatic || s.config.url.is_empty() {
                continue;
            }
            let due = s
                .last_success
                .as_deref()
                .and_then(|v| DateTime::parse_from_rfc3339(v).ok())
                .is_none_or(|v| Utc::now().signed_duration_since(v).num_hours() >= 24);
            if !due || last_attempt.is_some_and(|v: Instant| v.elapsed() < Duration::from_secs(900))
            {
                continue;
            }
            if let Ok(_job) = JOB.try_lock() {
                last_attempt = Some(Instant::now());
                begin();
                let r = backup_inner(true).await;
                finish(&r);
                let _ = app.emit("backup-status-updated", ());
            }
        }
    });
}
