use super::*;
use crate::{
    db,
    models::{AppearanceSettings, ChatMessage, ExtensionSettings, LlmSettings, Source},
};
use rusqlite::Connection;
use zip::{write::SimpleFileOptions, ZipWriter};

fn settings(root: &Path) -> AppSettings {
    AppSettings {
        data_root: root.to_string_lossy().into(),
        llm: LlmSettings::default(),
        appearance: AppearanceSettings::default(),
        extension: ExtensionSettings::default(),
    }
}
fn fixture(root: &Path) -> (AppSettings, crate::models::Space, Connection) {
    let mut st = settings(root);
    st.llm.chat_base_url = "https://user:secret@example.test/v1?token=excluded".into();
    let space = storage::create_space_on_disk(&st.data_root, "中文测试", "一致性测试").unwrap();
    let md = Path::new(&space.path).join("notes/研究.md");
    let raw = Path::new(&space.path).join("raw/原件.pdf");
    fs::write(&md, "# 测试\n恢复后的内容").unwrap();
    fs::write(&raw, b"%PDF-1.4\nfixture").unwrap();
    let conn = db::open_space_db(Path::new(&space.path)).unwrap();
    let src:Source=serde_json::from_value(serde_json::json!({"id":"source-1","spaceId":space.id,"seqNum":1,"sourceType":"note","title":"中文资料","authorOrOrigin":"local","url":null,"rawPath":raw,"mdPath":md,"lang":"ZH","tags":[],"summary":"摘要","keyPoints":[],"pageCount":null,"selected":true,"status":"ready","contentHash":"fixture","createdAt":Utc::now().to_rfc3339()})).unwrap();
    db::insert_source(&conn, &src).unwrap();
    db::replace_chunks(
        &conn,
        &src.id,
        &crate::ingest::chunk_text(&src.id, "恢复后的内容", "§"),
        None,
    )
    .unwrap();
    let session = db::create_chat_session(&conn, &space.id, "保留聊天").unwrap();
    db::insert_chat_message(
        &conn,
        &ChatMessage {
            id: "message-1".into(),
            session_id: session.id,
            role: "assistant".into(),
            content: "恢复聊天".into(),
            supplement: None,
            not_found: false,
            closed_book: true,
            citations: vec![],
            saved_as_note_id: Some(src.id),
            created_at: Utc::now().to_rfc3339(),
        },
    )
    .unwrap();
    // Leave the fixture WAL connection open while snapshotting, exactly like an active application.
    (st, space, conn)
}
#[test]
fn snapshot_roundtrip_preserves_chat_files_and_relocates_paths() {
    let src = tempfile::tempdir().unwrap();
    let (st, space, _wal) = fixture(src.path());
    let temp = tempfile::tempdir().unwrap();
    let stage = temp.path().join("snapshot");
    let archive = temp.path().join("backup.zip");
    fs::write(src.path().join("secrets"), "must not be backed up").unwrap();
    archive::snapshot(&st, &stage, &archive).unwrap();
    let restore = tempfile::tempdir().unwrap();
    let target = tempfile::tempdir().unwrap();
    let (count, ordinary) = archive::unpack(&archive, restore.path(), target.path()).unwrap();
    assert_eq!(count, 1);
    assert!(!serde_json::to_string(&ordinary).unwrap().contains("secret"));
    assert!(!serde_json::to_string(&ordinary)
        .unwrap()
        .contains("excluded"));
    let conn = db::open_space_db(&restore.path().join("spaces").join(&space.slug)).unwrap();
    let sources = db::list_sources(&conn).unwrap();
    assert_eq!(sources.len(), 1);
    assert_eq!(
        sources[0].md_path,
        target
            .path()
            .join("spaces")
            .join(&space.slug)
            .join("notes/研究.md")
            .to_string_lossy()
    );
    let sessions = db::list_chat_sessions(&conn, &space.id).unwrap();
    let messages = db::list_chat_messages(&conn, &sessions[0].id).unwrap();
    assert_eq!(messages[0].content, "恢复聊天");
    assert_eq!(messages[0].saved_as_note_id.as_deref(), Some("source-1"));
    assert_eq!(
        fs::read(
            restore
                .path()
                .join("spaces")
                .join(&space.slug)
                .join("raw/原件.pdf")
        )
        .unwrap(),
        b"%PDF-1.4\nfixture"
    );
    assert!(!restore.path().join("secrets").exists());
}
#[test]
fn age_roundtrip_wrong_password_and_modified_ciphertext() {
    let t = tempfile::tempdir().unwrap();
    let input = t.path().join("input");
    let encrypted = t.path().join("encrypted");
    let output = t.path().join("output");
    fs::write(&input, "private research\n中文\n").unwrap();
    encrypt(
        &input,
        &encrypted,
        SecretString::from("independent backup password".to_string()),
    )
    .unwrap();
    decrypt(
        &encrypted,
        &output,
        SecretString::from("independent backup password".to_string()),
    )
    .unwrap();
    assert_eq!(fs::read(&input).unwrap(), fs::read(&output).unwrap());
    assert!(decrypt(
        &encrypted,
        &output,
        SecretString::from("wrong password".to_string())
    )
    .is_err());
    let mut bytes = fs::read(&encrypted).unwrap();
    *bytes.last_mut().unwrap() ^= 1;
    fs::write(&encrypted, bytes).unwrap();
    assert!(decrypt(
        &encrypted,
        &output,
        SecretString::from("independent backup password".to_string())
    )
    .is_err());
}
#[test]
fn unsafe_archive_paths_and_ids_are_rejected() {
    for p in [
        "../escape",
        "/root",
        "C:/file",
        "spaces/../bad",
        "spaces\\bad",
        "a//b",
        "./a",
        "a/./b",
    ] {
        assert!(archive::safe_path(p).is_err(), "{p}");
    }
    for id in [
        "",
        "../other",
        "rp1_中文中文中文中文中文中文中文中文中文中文中文中文中文中文中文中文",
    ] {
        assert!(!webdav::valid_id(id));
    }
    assert!(webdav::valid_id(&format!(
        "rp1_20261224T010203_{}",
        uuid::Uuid::new_v4()
    )));
}
#[test]
fn archive_manifest_and_content_mismatch_fails_before_switch() {
    let temp = tempfile::tempdir().unwrap();
    let out = temp.path().join("bad.zip");
    let mut zip = ZipWriter::new(File::create(&out).unwrap());
    zip.start_file("manifest.json", SimpleFileOptions::default())
        .unwrap();
    zip.write_all(br#"{"version":1,"files":[{"path":"spaces/test/notes/a.md","size":3,"sha256":"wrong"}],"settings":{}}"#).unwrap();
    zip.start_file("spaces/test/notes/a.md", SimpleFileOptions::default())
        .unwrap();
    zip.write_all(b"bad").unwrap();
    zip.finish().unwrap();
    let restore = tempfile::tempdir().unwrap();
    let current = tempfile::tempdir().unwrap();
    fs::write(current.path().join("keep"), b"live data").unwrap();
    assert!(archive::unpack(&out, restore.path(), current.path()).is_err());
    assert_eq!(fs::read(current.path().join("keep")).unwrap(), b"live data");
}
#[cfg(unix)]
#[test]
fn snapshot_rejects_symlinks() {
    let src = tempfile::tempdir().unwrap();
    let (st, space, _wal) = fixture(src.path());
    std::os::unix::fs::symlink("/etc/hosts", Path::new(&space.path).join("notes/link")).unwrap();
    let t = tempfile::tempdir().unwrap();
    assert!(archive::snapshot(&st, &t.path().join("stage"), &t.path().join("out")).is_err());
}
#[test]
fn transactional_restore_rollback_and_crash_recovery() {
    let t = tempfile::tempdir().unwrap();
    let root = t.path();
    let cfg = root.join("config.json");
    let state = root.join("backup.json");
    let st = settings(root);
    atomic_json(&cfg, &st).unwrap();
    fs::create_dir(root.join("spaces")).unwrap();
    fs::write(root.join("spaces/old"), "original").unwrap();
    fs::create_dir(root.join("incoming")).unwrap();
    fs::write(root.join("incoming/new"), "restored").unwrap();
    let before = transaction_at(root, &root.join("incoming"), &st, &cfg, &state).unwrap();
    assert!(root.join("spaces/new").exists());
    assert!(root.join(&before).join("spaces/old").exists());
    transaction_at(root, &root.join(&before).join("spaces"), &st, &cfg, &state).unwrap();
    assert!(root.join("spaces/old").exists());
    let interrupted = format!(".rp-before-{}", uuid::Uuid::new_v4());
    fs::create_dir(root.join(&interrupted)).unwrap();
    fs::rename(root.join("spaces"), root.join(&interrupted).join("spaces")).unwrap();
    fs::create_dir(root.join("spaces")).unwrap();
    fs::write(root.join("spaces/incomplete"), "half").unwrap();
    atomic_json(
        &root.join(".rp-restore-journal.json"),
        &Journal {
            before: interrupted,
            old: st.clone(),
            committed: false,
        },
    )
    .unwrap();
    recover_at(root, &cfg, &state).unwrap();
    assert!(root.join("spaces/old").exists());
    assert!(!root.join("spaces/incomplete").exists());
    assert!(!root.join(".rp-restore-journal.json").exists());
    // A missing staged directory must roll back both the directory and settings.
    assert!(transaction_at(root, &root.join("missing"), &st, &cfg, &state).is_err());
    assert!(root.join("spaces/old").exists());
}
#[tokio::test]
async fn exclusive_snapshot_waits_for_writer_and_blocks_new_commands() {
    let lease = data_lease().unwrap();
    assert!(DATA.try_write().is_err());
    drop(lease);
    let exclusive = exclusive().await.unwrap();
    assert!(data_lease().is_err());
    drop(exclusive);
    assert!(data_lease().is_ok());
}
#[test]
fn webdav_refuses_insecure_urls_and_encoded_directory_traversal() {
    for url in [
        "http://localhost/",
        "https://user:password@example.test/",
        "https://example.test/?token=secret",
    ] {
        let c = BackupConfig {
            url: url.into(),
            ..Default::default()
        };
        assert!(webdav::Dav::new(&c, SecretString::from("test".to_string())).is_err());
    }
    let c = BackupConfig {
        url: "https://example.test/dav/".into(),
        directory: "%2e%2e/private".into(),
        ..Default::default()
    };
    assert!(webdav::Dav::new(&c, SecretString::from("test".to_string())).is_err());
}

#[tokio::test]
async fn authenticated_https_webdav_stream_roundtrip_and_incomplete_filtering() {
    use std::{
        io::BufRead,
        process::{Command, Stdio},
    };
    struct Server(std::process::Child);
    impl Drop for Server {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }
    let temp = tempfile::tempdir().unwrap();
    let cert = temp.path().join("cert.pem");
    let key = temp.path().join("key.pem");
    let output = Command::new("openssl")
        .args([
            "req",
            "-x509",
            "-newkey",
            "rsa:2048",
            "-nodes",
            "-days",
            "1",
            "-subj",
            "/CN=localhost",
            "-addext",
            "subjectAltName=DNS:localhost",
            "-addext",
            "basicConstraints=critical,CA:FALSE",
            "-addext",
            "extendedKeyUsage=serverAuth",
            "-keyout",
        ])
        .arg(&key)
        .arg("-out")
        .arg(&cert)
        .output()
        .expect("HTTPS integration test requires openssl");
    assert!(output.status.success());
    let mut server = Server(
        Command::new("python3")
            .arg(Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/webdav_fixture.py"))
            .arg(temp.path())
            .arg(&cert)
            .arg(&key)
            .stdout(Stdio::piped())
            .spawn()
            .expect("HTTPS integration test requires python3"),
    );
    let mut port = String::new();
    std::io::BufReader::new(server.0.stdout.take().unwrap())
        .read_line(&mut port)
        .unwrap();
    let config = BackupConfig {
        url: format!("https://localhost:{}/", port.trim()),
        username: "test".into(),
        directory: String::new(),
        folder_name: "用户自定义 备份".into(),
        ..Default::default()
    };
    let certificate = reqwest::Certificate::from_pem(&fs::read(&cert).unwrap()).unwrap();
    let dav = webdav::Dav::test_client(&config, certificate);
    dav.test().await.unwrap();
    let file = temp.path().join("payload");
    fs::write(&file, b"complete archive bytes").unwrap();
    let record = BackupRecord {
        version: 1,
        id: format!("rp1_20261224T010203_{}", uuid::Uuid::new_v4()),
        created_at: Utc::now().to_rfc3339(),
        size: 22,
        sha256: archive::digest(&file).unwrap(),
        encrypted: false,
    };
    dav.put(&record.name(), &file).await.unwrap();
    assert!(dav.list().await.unwrap().is_empty()); // An upload without a completion record cannot be restored.
    dav.download(&record.name(), &temp.path().join("readback"), record.size)
        .await
        .unwrap();
    assert_eq!(
        archive::digest(&temp.path().join("readback")).unwrap(),
        record.sha256
    );
    dav.put_bytes(
        &format!("{}.json", record.id),
        serde_json::to_vec(&record).unwrap(),
    )
    .await
    .unwrap();
    assert_eq!(dav.list().await.unwrap()[0].id, record.id);
    assert!(dav.put(&record.name(), &file).await.is_err());
    assert!(dav.bytes("redirect", 1024).await.is_err());
    assert!(dav
        .download(&record.name(), &temp.path().join("short"), 1)
        .await
        .is_err());
    fs::write(temp.path().join("用户自定义 备份/unrelated.txt"), "keep").unwrap();
    dav.delete(&format!("{}.json", record.id)).await.unwrap();
    dav.delete(&record.name()).await.unwrap();
    assert!(temp.path().join("用户自定义 备份/unrelated.txt").exists());
    // Full encrypted pipeline: live WAL database -> snapshot -> age -> HTTPS -> verified staging -> directory switch.
    let source = tempfile::tempdir().unwrap();
    let (st, space, _wal) = fixture(source.path());
    let work = tempfile::tempdir().unwrap();
    archive::snapshot(
        &st,
        &work.path().join("snapshot"),
        &work.path().join("archive.zip"),
    )
    .unwrap();
    encrypt(
        &work.path().join("archive.zip"),
        &work.path().join("archive.age"),
        SecretString::from("portable backup password".to_string()),
    )
    .unwrap();
    let object = "encrypted-pipeline.age";
    dav.put(object, &work.path().join("archive.age"))
        .await
        .unwrap();
    let len = fs::metadata(work.path().join("archive.age")).unwrap().len();
    dav.download(object, &work.path().join("download.age"), len)
        .await
        .unwrap();
    assert_eq!(
        archive::digest(&work.path().join("archive.age")).unwrap(),
        archive::digest(&work.path().join("download.age")).unwrap()
    );
    decrypt(
        &work.path().join("download.age"),
        &work.path().join("decrypted.zip"),
        SecretString::from("portable backup password".to_string()),
    )
    .unwrap();
    let target = tempfile::tempdir().unwrap();
    let unpacked = work.path().join("unpacked");
    fs::create_dir(&unpacked).unwrap();
    archive::unpack(&work.path().join("decrypted.zip"), &unpacked, target.path()).unwrap();
    let cfg = target.path().join("settings.json");
    let backup_state = target.path().join("backup.json");
    let target_settings = settings(target.path());
    atomic_json(&cfg, &target_settings).unwrap();
    transaction_at(
        target.path(),
        &unpacked.join("spaces"),
        &target_settings,
        &cfg,
        &backup_state,
    )
    .unwrap();
    let restored = db::open_space_db(&target.path().join("spaces").join(&space.slug)).unwrap();
    let srcs = db::list_sources(&restored).unwrap();
    assert!(Path::new(&srcs[0].md_path).is_file());
    let sessions = db::list_chat_sessions(&restored, &space.id).unwrap();
    assert_eq!(
        db::list_chat_messages(&restored, &sessions[0].id).unwrap()[0].content,
        "恢复聊天"
    );
    dav.delete(object).await.unwrap();
    let c = BackupConfig {
        url: format!("https://localhost:{}/", port.trim()),
        username: "test".into(),
        directory: "".into(),
        ..Default::default()
    };
    // The production client must reject the untrusted test certificate.
    assert!(webdav::Dav::new(&c, SecretString::from("test".to_string()))
        .unwrap()
        .test()
        .await
        .is_err());
}

#[test]
fn snapshot_does_not_silently_omit_corrupt_spaces() {
    let root = tempfile::tempdir().unwrap();
    let st = settings(root.path());
    fs::create_dir_all(root.path().join("spaces/broken")).unwrap();
    fs::write(root.path().join("spaces/broken/space.json"), "invalid").unwrap();
    let temp = tempfile::tempdir().unwrap();
    assert!(archive::snapshot(
        &st,
        &temp.path().join("stage"),
        &temp.path().join("archive")
    )
    .is_err());
}

#[test]
fn old_backup_config_keeps_existing_folder() {
    let old = r#"{"url":"https://example.test/","username":"user","directory":"ResearchPal","encrypted":true,"automatic":true,"retention":10}"#;
    let config: BackupConfig = serde_json::from_str(old).unwrap();
    assert_eq!(config.folder_name, "research-pal-v1");
    let custom = BackupConfig {
        folder_name: "我的研究 备份".into(),
        ..config
    };
    let saved = serde_json::to_vec(&custom).unwrap();
    assert_eq!(
        serde_json::from_slice::<BackupConfig>(&saved)
            .unwrap()
            .folder_name,
        "我的研究 备份"
    );
}
#[test]
fn backup_folder_must_be_one_safe_name() {
    for name in [
        "",
        ".",
        "..",
        "../escape",
        "a/b",
        "a\\b",
        "%2e%2e",
        " name",
        "name ",
        "a\n",
    ] {
        assert!(
            webdav::validate_folder_name(name).is_err(),
            "accepted {name:?}"
        );
    }
    assert!(webdav::validate_folder_name("我的研究 备份").is_ok());
    assert!(webdav::validate_folder_name(&"a".repeat(256)).is_err());
}
