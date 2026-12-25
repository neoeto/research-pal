use super::{archive, err, BackupConfig, BackupRecord, Result};
use quick_xml::{events::Event, Reader};
use reqwest::{header, Client, Method, StatusCode};
use std::{collections::HashSet, path::Path, time::Duration};
use tokio::io::AsyncWriteExt;
use url::Url;
use uuid::Uuid;

pub struct Dav {
    client: Client,
    root: Url,
    collections: Vec<Url>,
    username: String,
    password: age::secrecy::SecretString,
}
impl Dav {
    pub fn new(config: &BackupConfig, password: age::secrecy::SecretString) -> Result<Self> {
        let mut root = Url::parse(config.url.trim()).map_err(|_| "WebDAV 地址无效")?;
        if root.scheme() != "https"
            || root.host_str().is_none()
            || !root.username().is_empty()
            || root.password().is_some()
            || root.query().is_some()
            || root.fragment().is_some()
        {
            return Err("仅支持不含凭据、查询参数或片段的 HTTPS 地址".into());
        }
        if !root.path().ends_with('/') {
            let path = format!("{}/", root.path());
            root.set_path(&path);
        }
        validate_folder_name(&config.folder_name)?;
        let mut parts = vec![];
        for p in config.directory.trim_matches('/').split('/') {
            if p.is_empty() {
                continue;
            }
            archive::safe_path(p)?;
            if p.contains('%') {
                return Err("远端目录请填写未编码的普通路径".into());
            }
            parts.push(p);
        }
        let mut collections = vec![];
        for p in parts
            .into_iter()
            .chain(std::iter::once(config.folder_name.as_str()))
        {
            root.path_segments_mut()
                .map_err(|_| "WebDAV 路径无效")?
                .pop_if_empty()
                .push(p)
                .push("");
            collections.push(root.clone());
        }
        let client = Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(20))
            .timeout(Duration::from_secs(3600))
            .https_only(true)
            .build()
            .map_err(|_| "无法创建安全连接")?;
        Ok(Self {
            client,
            root,
            collections,
            username: config.username.clone(),
            password,
        })
    }
    #[cfg(test)]
    pub fn test_client(config: &BackupConfig, certificate: reqwest::Certificate) -> Self {
        let mut dav =
            Self::new(config, age::secrecy::SecretString::from("test".to_string())).unwrap();
        dav.client = Client::builder()
            .no_proxy()
            .add_root_certificate(certificate)
            .https_only(true)
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(10))
            .build()
            .unwrap();
        dav
    }
    fn target(&self, name: &str) -> Result<Url> {
        if name.is_empty() {
            return Ok(self.root.clone());
        }
        archive::safe_path(name)?;
        if name.contains('/') {
            return Err("远端文件名无效".into());
        }
        let mut u = self.root.clone();
        u.path_segments_mut()
            .map_err(|_| "WebDAV 路径无效")?
            .pop_if_empty()
            .push(name);
        Ok(u)
    }
    fn request(&self, method: Method, url: Url) -> reqwest::RequestBuilder {
        use age::secrecy::ExposeSecret;
        self.client
            .request(method, url)
            .basic_auth(&self.username, Some(self.password.expose_secret()))
    }
    fn status(status: StatusCode) -> Result<()> {
        if status.is_success() {
            Ok(())
        } else {
            Err(match status.as_u16() {
                401 => "认证失败，请检查用户名和密码".into(),
                403 => "WebDAV 权限不足".into(),
                507 => "WebDAV 存储空间不足".into(),
                300..=399 => "WebDAV 返回重定向，请填写最终 HTTPS 地址".into(),
                _ => format!("WebDAV 请求失败（HTTP {}）", status.as_u16()),
            })
        }
    }
    pub async fn ensure(&self) -> Result<()> {
        // The configured endpoint already exists; only create our descendant collections.
        for u in &self.collections {
            let r = self
                .request(Method::from_bytes(b"MKCOL").map_err(err)?, u.clone())
                .send()
                .await
                .map_err(|_| "WebDAV 连接失败，请检查网络与证书")?;
            if r.status() != StatusCode::METHOD_NOT_ALLOWED {
                Self::status(r.status())?;
            }
        }
        Ok(())
    }
    pub async fn put(&self, name: &str, path: &Path) -> Result<()> {
        let f = tokio::fs::File::open(path).await.map_err(err)?;
        let len = f.metadata().await.map_err(err)?.len();
        let r = self
            .request(Method::PUT, self.target(name)?)
            .header(header::CONTENT_LENGTH, len)
            .header(header::IF_NONE_MATCH, "*")
            .body(reqwest::Body::wrap_stream(
                tokio_util::io::ReaderStream::new(f),
            ))
            .send()
            .await
            .map_err(|_| "上传中断，请重试；已有备份保持不变")?;
        Self::status(r.status())
    }
    pub async fn put_bytes(&self, name: &str, bytes: Vec<u8>) -> Result<()> {
        let r = self
            .request(Method::PUT, self.target(name)?)
            .header(header::IF_NONE_MATCH, "*")
            .body(bytes)
            .send()
            .await
            .map_err(|_| "上传完成标记失败")?;
        Self::status(r.status())
    }
    pub async fn bytes(&self, name: &str, limit: u64) -> Result<Vec<u8>> {
        let mut r = self
            .request(Method::GET, self.target(name)?)
            .send()
            .await
            .map_err(|_| "WebDAV 下载失败")?;
        Self::status(r.status())?;
        let mut out = vec![];
        while let Some(chunk) = r.chunk().await.map_err(|_| "WebDAV 下载中断")? {
            if out.len() as u64 + chunk.len() as u64 > limit {
                return Err("WebDAV 响应超限".into());
            }
            out.extend_from_slice(&chunk);
        }
        Ok(out)
    }
    pub async fn download(&self, name: &str, path: &Path, expected: u64) -> Result<()> {
        if expected > archive::LIMIT + 1024 * 1024 * 1024 {
            return Err("备份文件过大".into());
        }
        if fs2::available_space(path.parent().ok_or("目录缺失")?).map_err(err)?
            < expected.saturating_mul(2) + 64 * 1024 * 1024
        {
            return Err("本地下载和恢复空间不足".into());
        }
        let mut r = self
            .request(Method::GET, self.target(name)?)
            .send()
            .await
            .map_err(|_| "WebDAV 下载失败")?;
        Self::status(r.status())?;
        let mut f = tokio::fs::File::create(path).await.map_err(err)?;
        let mut size = 0;
        while let Some(chunk) = r.chunk().await.map_err(|_| "WebDAV 下载中断")? {
            size += chunk.len() as u64;
            if size > expected {
                return Err("下载大小与备份记录不符".into());
            }
            f.write_all(&chunk).await.map_err(err)?;
        }
        if size != expected {
            return Err("下载不完整".into());
        }
        f.sync_all().await.map_err(err)?;
        Ok(())
    }
    pub async fn delete(&self, name: &str) -> Result<()> {
        let r = self
            .request(Method::DELETE, self.target(name)?)
            .send()
            .await
            .map_err(|_| "WebDAV 清理失败")?;
        if r.status() == StatusCode::NOT_FOUND {
            Ok(())
        } else {
            Self::status(r.status())
        }
    }
    pub async fn test(&self) -> Result<()> {
        self.ensure().await?;
        let name = format!("test-{}", Uuid::new_v4());
        let data = Uuid::new_v4().to_string().into_bytes();
        self.put_bytes(&name, data.clone()).await?;
        let read = self.bytes(&name, 1024).await;
        let cleanup = self.delete(&name).await;
        if read? != data {
            return Err("WebDAV 读回内容不一致".into());
        }
        cleanup?;
        self.list().await?;
        Ok(())
    }
    pub async fn list(&self) -> Result<Vec<BackupRecord>> {
        let mut r=self.request(Method::from_bytes(b"PROPFIND").map_err(err)?,self.root.clone()).header("Depth","1").header(header::CONTENT_TYPE,"application/xml").body("<?xml version=\"1.0\"?><d:propfind xmlns:d=\"DAV:\"><d:prop><d:resourcetype/></d:prop></d:propfind>").send().await.map_err(|_|"读取备份列表失败")?;
        Self::status(r.status())?;
        let mut xml = vec![];
        while let Some(chunk) = r.chunk().await.map_err(|_| "读取列表中断")? {
            if xml.len() + chunk.len() > 4 * 1024 * 1024 {
                return Err("备份列表响应过大".into());
            }
            xml.extend_from_slice(&chunk);
        }
        let mut reader = Reader::from_reader(xml.as_slice());
        let mut href = false;
        let mut names = HashSet::new();
        loop {
            match reader.read_event().map_err(|_| "WebDAV XML 无效")? {
                Event::Start(e) => {
                    href = e.local_name().as_ref() == b"href";
                }
                Event::End(_) => href = false,
                Event::Text(t) if href => {
                    let text = t.unescape().map_err(|_| "WebDAV 路径无效")?;
                    if let Ok(u) = self.root.join(&text) {
                        if u.origin() == self.root.origin() {
                            if let Some(name) = u.path().strip_prefix(self.root.path()) {
                                if !name.contains('/')
                                    && name.ends_with(".json")
                                    && valid_id(name.trim_end_matches(".json"))
                                {
                                    names.insert(name.to_string());
                                }
                            }
                        }
                    }
                }
                Event::Eof => break,
                _ => {}
            }
        }
        if names.len() > 1000 {
            return Err("备份数量超过 1000，请先整理历史记录".into());
        }
        let mut records = vec![];
        for name in names {
            let bytes = self.bytes(&name, 16384).await?;
            let rec: BackupRecord =
                serde_json::from_slice(&bytes).map_err(|_| "备份完成记录无效")?;
            rec.validate()?;
            if format!("{}.json", rec.id) != name {
                return Err("备份身份不匹配".into());
            }
            records.push(rec);
        }
        records.sort_by(|a, b| b.id.cmp(&a.id));
        Ok(records)
    }
}
pub fn valid_id(id: &str) -> bool {
    id.strip_prefix("rp1_").is_some_and(|s| {
        s.is_ascii()
            && s.len() == 52
            && s.as_bytes().get(15) == Some(&b'_')
            && s[..15]
                .chars()
                .enumerate()
                .all(|(i, c)| if i == 8 { c == 'T' } else { c.is_ascii_digit() })
            && Uuid::parse_str(&s[16..]).is_ok()
    })
}

pub fn validate_folder_name(name: &str) -> Result<()> {
    archive::safe_path(name)?;
    if name.trim() != name
        || name.len() > 255
        || name.contains(['/', '%'])
        || name.chars().any(char::is_control)
    {
        return Err(
            "备份文件夹名称需为单个文件夹名，不含路径分隔符、百分号或首尾空格，长度不超过 255 字节"
                .into(),
        );
    }
    Ok(())
}
