use crate::models::{ChatMessage, ChatSession, ChunkRecord, Citation, SearchHit, Source};
use rusqlite::{params, Connection};
use std::collections::HashMap;
use std::path::Path;

pub fn open_space_db(space_dir: &Path) -> Result<Connection, String> {
    let db_path = space_dir.join("space.sqlite");
    let conn = Connection::open(&db_path).map_err(|e| format!("Failed to open sqlite: {e}"))?;
    conn.execute_batch(
        "
        PRAGMA journal_mode = WAL;
        PRAGMA foreign_keys = ON;

        CREATE TABLE IF NOT EXISTS sources (
            id TEXT PRIMARY KEY,
            space_id TEXT NOT NULL,
            seq_num INTEGER NOT NULL,
            source_type TEXT NOT NULL,
            title TEXT NOT NULL,
            author_or_origin TEXT NOT NULL,
            url TEXT,
            raw_path TEXT,
            md_path TEXT NOT NULL,
            lang TEXT NOT NULL,
            tags_json TEXT NOT NULL,
            summary TEXT NOT NULL,
            key_points_json TEXT NOT NULL,
            page_count INTEGER,
            selected INTEGER NOT NULL DEFAULT 1,
            status TEXT NOT NULL DEFAULT 'ready',
            content_hash TEXT NOT NULL,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS chunks (
            id TEXT PRIMARY KEY,
            source_id TEXT NOT NULL,
            chunk_index INTEGER NOT NULL,
            location_label TEXT NOT NULL,
            page_num INTEGER,
            char_start INTEGER NOT NULL,
            char_end INTEGER NOT NULL,
            text TEXT NOT NULL,
            tokenized TEXT NOT NULL,
            embedding BLOB,
            FOREIGN KEY (source_id) REFERENCES sources(id) ON DELETE CASCADE
        );

        CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
            chunk_id UNINDEXED,
            source_id UNINDEXED,
            tokenized,
            tokenize = 'unicode61'
        );

        CREATE TABLE IF NOT EXISTS chat_sessions (
            id TEXT PRIMARY KEY,
            space_id TEXT NOT NULL,
            title TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS chat_messages (
            id TEXT PRIMARY KEY,
            session_id TEXT NOT NULL,
            role TEXT NOT NULL,
            content TEXT NOT NULL,
            supplement TEXT,
            not_found INTEGER NOT NULL DEFAULT 0,
            closed_book INTEGER NOT NULL DEFAULT 1,
            citations_json TEXT NOT NULL,
            saved_as_note_id TEXT,
            created_at TEXT NOT NULL,
            FOREIGN KEY (session_id) REFERENCES chat_sessions(id) ON DELETE CASCADE
        );
        ",
    )
    .map_err(|e| format!("Failed to init sqlite schema: {e}"))?;
    Ok(conn)
}

fn is_cjk(ch: char) -> bool {
    matches!(
        ch as u32,
        0x4E00..=0x9FFF | 0x3400..=0x4DBF | 0x3040..=0x30FF | 0xAC00..=0xD7AF
    )
}

/// Hybrid ASCII-word + CJK-bigram tokenizer so SQLite FTS5 matches Chinese & English cleanly
/// with zero external dictionary dependencies.
pub fn tokenize_for_fts(text: &str) -> String {
    let mut tokens: Vec<String> = Vec::new();
    let mut ascii_buf = String::new();
    let mut cjk_buf: Vec<char> = Vec::new();

    let flush_ascii = |buf: &mut String, out: &mut Vec<String>| {
        if buf.len() >= 2 {
            out.push(buf.to_ascii_lowercase());
        } else if buf.len() == 1 && buf.chars().next().is_some_and(|c| c.is_ascii_alphanumeric()) {
            out.push(buf.to_ascii_lowercase());
        }
        buf.clear();
    };

    let flush_cjk = |buf: &mut Vec<char>, out: &mut Vec<String>| {
        if buf.len() == 1 {
            out.push(buf[0].to_string());
        } else if buf.len() >= 2 {
            for win in buf.windows(2) {
                let mut s = String::with_capacity(8);
                s.push(win[0]);
                s.push(win[1]);
                out.push(s);
            }
        }
        buf.clear();
    };

    for ch in text.chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' || ch == '-' {
            flush_cjk(&mut cjk_buf, &mut tokens);
            ascii_buf.push(ch);
        } else if is_cjk(ch) {
            flush_ascii(&mut ascii_buf, &mut tokens);
            cjk_buf.push(ch);
        } else {
            flush_ascii(&mut ascii_buf, &mut tokens);
            flush_cjk(&mut cjk_buf, &mut tokens);
        }
    }
    flush_ascii(&mut ascii_buf, &mut tokens);
    flush_cjk(&mut cjk_buf, &mut tokens);
    tokens.join(" ")
}

pub fn build_fts_query(query: &str) -> String {
    let toks = tokenize_for_fts(query);
    let unique: Vec<String> = toks
        .split_whitespace()
        .filter(|t| !t.is_empty())
        .take(24)
        .map(|t| format!("\"{}\"", t.replace('"', "")))
        .collect();
    unique.join(" OR ")
}

pub fn encode_f32_vec(v: &[f32]) -> Vec<u8> {
    let mut out = Vec::with_capacity(v.len() * 4);
    for &x in v {
        out.extend_from_slice(&x.to_le_bytes());
    }
    out
}

pub fn decode_f32_vec(bytes: &[u8]) -> Vec<f32> {
    let mut out = Vec::with_capacity(bytes.len() / 4);
    for chunk in bytes.chunks_exact(4) {
        out.push(f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]));
    }
    out
}

pub fn cosine_similarity(a: &[f32], b: &[f32]) -> f32 {
    if a.is_empty() || a.len() != b.len() {
        return 0.0;
    }
    let mut dot = 0.0f32;
    let mut na = 0.0f32;
    let mut nb = 0.0f32;
    for (&x, &y) in a.iter().zip(b.iter()) {
        dot += x * y;
        na += x * x;
        nb += y * y;
    }
    let denom = na.sqrt() * nb.sqrt();
    if denom == 0.0 {
        0.0
    } else {
        dot / denom
    }
}

pub fn next_seq_num(conn: &Connection) -> usize {
    let max_num: Option<i64> = conn
        .query_row("SELECT MAX(seq_num) FROM sources", [], |r| r.get(0))
        .unwrap_or(None);
    (max_num.unwrap_or(0) + 1) as usize
}

pub fn count_sources(conn: &Connection) -> usize {
    conn.query_row("SELECT COUNT(*) FROM sources", [], |r| r.get::<_, i64>(0))
        .unwrap_or(0) as usize
}

pub fn insert_source(conn: &Connection, s: &Source) -> Result<(), String> {
    conn.execute(
        "INSERT OR REPLACE INTO sources (
            id, space_id, seq_num, source_type, title, author_or_origin, url,
            raw_path, md_path, lang, tags_json, summary, key_points_json,
            page_count, selected, status, content_hash, created_at
        ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18)",
        params![
            s.id,
            s.space_id,
            s.seq_num as i64,
            s.source_type,
            s.title,
            s.author_or_origin,
            s.url,
            s.raw_path,
            s.md_path,
            s.lang,
            serde_json::to_string(&s.tags).unwrap_or_else(|_| "[]".into()),
            s.summary,
            serde_json::to_string(&s.key_points).unwrap_or_else(|_| "[]".into()),
            s.page_count.map(|p| p as i64),
            if s.selected { 1 } else { 0 },
            s.status,
            s.content_hash,
            s.created_at,
        ],
    )
    .map_err(|e| format!("Failed to insert source: {e}"))?;
    Ok(())
}

pub fn list_sources(conn: &Connection) -> Result<Vec<Source>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, space_id, seq_num, source_type, title, author_or_origin, url,
                    raw_path, md_path, lang, tags_json, summary, key_points_json,
                    page_count, selected, status, content_hash, created_at
             FROM sources ORDER BY seq_num DESC",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            let tags_json: String = r.get(10)?;
            let points_json: String = r.get(12)?;
            Ok(Source {
                id: r.get(0)?,
                space_id: r.get(1)?,
                seq_num: r.get::<_, i64>(2)? as usize,
                source_type: r.get(3)?,
                title: r.get(4)?,
                author_or_origin: r.get(5)?,
                url: r.get(6)?,
                raw_path: r.get(7)?,
                md_path: r.get(8)?,
                lang: r.get(9)?,
                tags: serde_json::from_str(&tags_json).unwrap_or_default(),
                summary: r.get(11)?,
                key_points: serde_json::from_str(&points_json).unwrap_or_default(),
                page_count: r.get::<_, Option<i64>>(13)?.map(|v| v as u32),
                selected: r.get::<_, i64>(14)? != 0,
                status: r.get(15)?,
                content_hash: r.get(16)?,
                created_at: r.get(17)?,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut out = Vec::new();
    for row in rows {
        if let Ok(s) = row {
            out.push(s);
        }
    }
    Ok(out)
}

pub fn get_source(conn: &Connection, source_id: &str) -> Result<Option<Source>, String> {
    let all = list_sources(conn)?;
    Ok(all.into_iter().find(|s| s.id == source_id))
}

pub fn find_duplicate_source(
    conn: &Connection,
    content_hash: &str,
    url: Option<&str>,
) -> Option<Source> {
    find_duplicate_source_excluding(conn, content_hash, url, None)
}

pub fn find_duplicate_source_excluding(
    conn: &Connection,
    content_hash: &str,
    url: Option<&str>,
    exclude_source_id: Option<&str>,
) -> Option<Source> {
    let all = list_sources(conn).ok()?;
    let norm_url = url.map(|u| u.trim().trim_end_matches('/').to_ascii_lowercase());
    all.into_iter().find(|s| {
        if let Some(ex) = exclude_source_id {
            if s.id == ex {
                return false;
            }
        }
        if !content_hash.is_empty() && s.content_hash == content_hash {
            return true;
        }
        if let (Some(target), Some(existing)) = (norm_url.as_ref(), s.url.as_ref()) {
            if existing.trim().trim_end_matches('/').to_ascii_lowercase() == *target {
                return true;
            }
        }
        false
    })
}

pub fn toggle_source_selected(conn: &Connection, source_id: &str, selected: bool) -> Result<(), String> {
    conn.execute(
        "UPDATE sources SET selected = ?1 WHERE id = ?2",
        params![if selected { 1 } else { 0 }, source_id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn set_all_sources_selected(conn: &Connection, selected: bool) -> Result<(), String> {
    conn.execute(
        "UPDATE sources SET selected = ?1",
        params![if selected { 1 } else { 0 }],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn delete_source(conn: &Connection, source_id: &str) -> Result<(), String> {
    conn.execute("DELETE FROM chunks_fts WHERE source_id = ?1", params![source_id])
        .map_err(|e| e.to_string())?;
    conn.execute("DELETE FROM chunks WHERE source_id = ?1", params![source_id])
        .map_err(|e| e.to_string())?;
    conn.execute("DELETE FROM sources WHERE id = ?1", params![source_id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn replace_chunks(
    conn: &Connection,
    source_id: &str,
    chunks: &[ChunkRecord],
    embeddings: Option<&[Vec<f32>]>,
) -> Result<(), String> {
    conn.execute("DELETE FROM chunks_fts WHERE source_id = ?1", params![source_id])
        .map_err(|e| e.to_string())?;
    conn.execute("DELETE FROM chunks WHERE source_id = ?1", params![source_id])
        .map_err(|e| e.to_string())?;

    for (i, ch) in chunks.iter().enumerate() {
        let tokenized = tokenize_for_fts(&ch.text);
        let blob: Option<Vec<u8>> = embeddings
            .and_then(|arr| arr.get(i))
            .map(|v| encode_f32_vec(v));
        conn.execute(
            "INSERT INTO chunks (id, source_id, chunk_index, location_label, page_num, char_start, char_end, text, tokenized, embedding)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",
            params![
                ch.id,
                ch.source_id,
                ch.chunk_index as i64,
                ch.location_label,
                ch.page_num.map(|p| p as i64),
                ch.char_start as i64,
                ch.char_end as i64,
                ch.text,
                tokenized,
                blob,
            ],
        )
        .map_err(|e| format!("Insert chunk failed: {e}"))?;
        conn.execute(
            "INSERT INTO chunks_fts (chunk_id, source_id, tokenized) VALUES (?1, ?2, ?3)",
            params![ch.id, ch.source_id, tokenized],
        )
        .map_err(|e| format!("Insert FTS chunk failed: {e}"))?;
    }
    Ok(())
}

/// Hybrid retrieval combining SQLite FTS5 BM25 + Cosine Vector Similarity via Reciprocal Rank Fusion (RRF).
pub fn hybrid_search(
    conn: &Connection,
    query: &str,
    query_embedding: Option<&[f32]>,
    selected_source_ids: Option<&[String]>,
    top_k: usize,
) -> Result<Vec<SearchHit>, String> {
    let sources = list_sources(conn)?;
    let source_map: HashMap<String, Source> = sources.into_iter().map(|s| (s.id.clone(), s)).collect();
    let allowed: Option<HashMap<&str, bool>> = selected_source_ids
        .map(|ids| ids.iter().map(|id| (id.as_str(), true)).collect());

    let mut rrf_scores: HashMap<String, f32> = HashMap::new();
    let k_rrf = 60.0f32;

    // 1. FTS5 BM25 rank list
    let fts_q = build_fts_query(query);
    if !fts_q.is_empty() {
        if let Ok(mut stmt) = conn.prepare(
            "SELECT chunk_id, source_id, bm25(chunks_fts) AS rank
             FROM chunks_fts
             WHERE chunks_fts MATCH ?1
             ORDER BY rank
             LIMIT 40",
        ) {
            if let Ok(rows) = stmt.query_map(params![fts_q], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            }) {
                let mut rank_idx = 0usize;
                for row in rows.flatten() {
                    if let Some(ref map) = allowed {
                        if !map.contains_key(row.1.as_str()) {
                            continue;
                        }
                    }
                    *rrf_scores.entry(row.0).or_insert(0.0) += 1.0 / (k_rrf + (rank_idx as f32) + 1.0);
                    rank_idx += 1;
                }
            }
        }
    }

    // 2. Vector similarity rank list (when embeddings available)
    if let Some(q_vec) = query_embedding {
        if let Ok(mut stmt) =
            conn.prepare("SELECT id, source_id, embedding FROM chunks WHERE embedding IS NOT NULL")
        {
            let mut sims: Vec<(String, f32)> = Vec::new();
            if let Ok(rows) = stmt.query_map([], |r| {
                let id: String = r.get(0)?;
                let sid: String = r.get(1)?;
                let blob: Vec<u8> = r.get(2)?;
                Ok((id, sid, blob))
            }) {
                for row in rows.flatten() {
                    if let Some(ref map) = allowed {
                        if !map.contains_key(row.1.as_str()) {
                            continue;
                        }
                    }
                    let vec = decode_f32_vec(&row.2);
                    let sim = cosine_similarity(q_vec, &vec);
                    if sim > 0.15 {
                        sims.push((row.0, sim));
                    }
                }
            }
            sims.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
            for (rank_idx, (chunk_id, _sim)) in sims.into_iter().take(40).enumerate() {
                *rrf_scores.entry(chunk_id).or_insert(0.0) += 1.2 / (k_rrf + (rank_idx as f32) + 1.0);
            }
        }
    }

    // Fallback: if FTS and vector both empty, return top representative chunks from selected sources
    let mut ranked: Vec<(String, f32)> = rrf_scores.into_iter().collect();
    ranked.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));

    if ranked.is_empty() {
        let mut stmt = conn
            .prepare("SELECT id, source_id FROM chunks ORDER BY chunk_index ASC LIMIT 40")
            .map_err(|e| e.to_string())?;
        if let Ok(rows) = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))) {
            for row in rows.flatten() {
                if let Some(ref map) = allowed {
                    if !map.contains_key(row.1.as_str()) {
                        continue;
                    }
                }
                ranked.push((row.0, 0.01));
                if ranked.len() >= top_k {
                    break;
                }
            }
        };
    }

    let mut hits = Vec::new();
    for (chunk_id, score) in ranked.into_iter().take(top_k) {
        if let Ok((source_id, location_label, page_num, text)) = conn.query_row(
            "SELECT source_id, location_label, page_num, text FROM chunks WHERE id = ?1",
            params![chunk_id],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, Option<i64>>(2)?.map(|v| v as u32),
                    r.get::<_, String>(3)?,
                ))
            },
        ) {
            if let Some(src) = source_map.get(&source_id) {
                hits.push(SearchHit {
                    source_id,
                    source_num: src.seq_num,
                    source_title: src.title.clone(),
                    source_type: src.source_type.clone(),
                    chunk_id,
                    location_label,
                    page_num,
                    snippet: text,
                    score,
                });
            }
        }
    }
    Ok(hits)
}

pub fn ensure_default_session(conn: &Connection, space_id: &str) -> Result<ChatSession, String> {
    if let Ok(session) = conn.query_row(
        "SELECT id, space_id, title, created_at, updated_at FROM chat_sessions WHERE space_id = ?1 ORDER BY updated_at DESC LIMIT 1",
        params![space_id],
        |r| {
            Ok(ChatSession {
                id: r.get(0)?,
                space_id: r.get(1)?,
                title: r.get(2)?,
                created_at: r.get(3)?,
                updated_at: r.get(4)?,
            })
        },
    ) {
        return Ok(session);
    }
    create_chat_session(conn, space_id, "默认调研对话")
}

pub fn create_chat_session(conn: &Connection, space_id: &str, title: &str) -> Result<ChatSession, String> {
    let now = chrono::Utc::now().to_rfc3339();
    let s = ChatSession {
        id: uuid::Uuid::new_v4().to_string(),
        space_id: space_id.to_string(),
        title: title.to_string(),
        created_at: now.clone(),
        updated_at: now,
    };
    conn.execute(
        "INSERT INTO chat_sessions (id, space_id, title, created_at, updated_at) VALUES (?1,?2,?3,?4,?5)",
        params![s.id, s.space_id, s.title, s.created_at, s.updated_at],
    )
    .map_err(|e| e.to_string())?;
    Ok(s)
}

pub fn list_chat_sessions(conn: &Connection, space_id: &str) -> Result<Vec<ChatSession>, String> {
    let mut stmt = conn
        .prepare("SELECT id, space_id, title, created_at, updated_at FROM chat_sessions WHERE space_id = ?1 ORDER BY updated_at DESC")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![space_id], |r| {
            Ok(ChatSession {
                id: r.get(0)?,
                space_id: r.get(1)?,
                title: r.get(2)?,
                created_at: r.get(3)?,
                updated_at: r.get(4)?,
            })
        })
        .map_err(|e| e.to_string())?;
    Ok(rows.flatten().collect())
}

pub fn insert_chat_message(conn: &Connection, m: &ChatMessage) -> Result<(), String> {
    conn.execute(
        "INSERT INTO chat_messages (
            id, session_id, role, content, supplement, not_found, closed_book,
            citations_json, saved_as_note_id, created_at
        ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",
        params![
            m.id,
            m.session_id,
            m.role,
            m.content,
            m.supplement,
            if m.not_found { 1 } else { 0 },
            if m.closed_book { 1 } else { 0 },
            serde_json::to_string(&m.citations).unwrap_or_else(|_| "[]".into()),
            m.saved_as_note_id,
            m.created_at,
        ],
    )
    .map_err(|e| e.to_string())?;
    conn.execute(
        "UPDATE chat_sessions SET updated_at = ?1 WHERE id = ?2",
        params![m.created_at, m.session_id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn list_chat_messages(conn: &Connection, session_id: &str) -> Result<Vec<ChatMessage>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, session_id, role, content, supplement, not_found, closed_book,
                    citations_json, saved_as_note_id, created_at
             FROM chat_messages WHERE session_id = ?1 ORDER BY created_at ASC",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![session_id], |r| {
            let cites_json: String = r.get(7)?;
            let citations: Vec<Citation> = serde_json::from_str(&cites_json).unwrap_or_default();
            Ok(ChatMessage {
                id: r.get(0)?,
                session_id: r.get(1)?,
                role: r.get(2)?,
                content: r.get(3)?,
                supplement: r.get(4)?,
                not_found: r.get::<_, i64>(5)? != 0,
                closed_book: r.get::<_, i64>(6)? != 0,
                citations,
                saved_as_note_id: r.get(8)?,
                created_at: r.get(9)?,
            })
        })
        .map_err(|e| e.to_string())?;
    Ok(rows.flatten().collect())
}

pub fn mark_message_saved_note(conn: &Connection, msg_id: &str, note_id: &str) -> Result<(), String> {
    conn.execute(
        "UPDATE chat_messages SET saved_as_note_id = ?1 WHERE id = ?2",
        params![note_id, msg_id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ingest::chunk_text;

    #[test]
    fn test_cjk_hybrid_search_and_cosine() {
        let dir = std::env::temp_dir().join(format!("rp-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let conn = open_space_db(&dir).unwrap();

        let src = Source {
            id: "s1".into(),
            space_id: "sp1".into(),
            seq_num: 1,
            source_type: "md".into(),
            title: "混合检索笔记".into(),
            author_or_origin: "test.md".into(),
            url: None,
            raw_path: None,
            md_path: "test.md".into(),
            lang: "ZH".into(),
            tags: vec!["RAG".into()],
            summary: "关于 SQLite FTS5 与向量混合检索".into(),
            key_points: vec![],
            page_count: None,
            selected: true,
            status: "ready".into(),
            content_hash: "abc".into(),
            created_at: "2026-12-22T00:00:00Z".into(),
        };
        insert_source(&conn, &src).unwrap();
        let chunks = chunk_text("s1", "在本地桌面工具中使用 SQLite FTS5 中文 bigram 分词结合多语言向量可以实现高召回。", "§");
        let emb = vec![vec![0.8f32, 0.2, 0.1]];
        replace_chunks(&conn, "s1", &chunks, Some(&emb)).unwrap();

        // Keyword match in Chinese
        let hits = hybrid_search(&conn, "中文分词", None, None, 5).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].source_id, "s1");

        // Hybrid match with vector similarity (cross-lingual query simulation)
        let q_vec = vec![0.79f32, 0.21, 0.09];
        let v_hits = hybrid_search(&conn, "local search", Some(&q_vec), None, 5).unwrap();
        assert_eq!(v_hits.len(), 1);
        assert!(v_hits[0].score > 0.01);

        // Duplicate detection by hash (and excluding self when editing)
        assert!(find_duplicate_source(&conn, "abc", None).is_some());
        assert!(find_duplicate_source_excluding(&conn, "abc", None, Some("s1")).is_none());
        assert!(find_duplicate_source_excluding(&conn, "abc", None, Some("other")).is_some());
        assert!(find_duplicate_source(&conn, "nonexistent", None).is_none());

        let _ = std::fs::remove_dir_all(&dir);
    }
}
