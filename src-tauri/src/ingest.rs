use crate::models::ChunkRecord;
use quick_xml::events::Event;
use quick_xml::Reader;
use scraper::{Html, Selector};
use sha2::{Digest, Sha256};
use std::fs::File;
use std::io::Read;
use std::path::Path;
use uuid::Uuid;
use zip::ZipArchive;

pub fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    format!("{:x}", hasher.finalize())
}

pub fn detect_lang(text: &str) -> String {
    let mut cjk = 0usize;
    let mut latin = 0usize;
    for ch in text.chars().take(4000) {
        if matches!(ch as u32, 0x4E00..=0x9FFF | 0x3400..=0x4DBF) {
            cjk += 1;
        } else if ch.is_ascii_alphabetic() {
            latin += 1;
        }
    }
    if cjk > 0 && latin > cjk * 2 {
        "中英混合".to_string()
    } else if cjk > latin / 3 {
        "ZH".to_string()
    } else {
        "EN".to_string()
    }
}

/// Extract clean readable title + markdown-ish text from raw HTML snapshot.
pub fn extract_from_html(html: &str, fallback_title: &str) -> (String, String) {
    let doc = Html::parse_document(html);
    let title = Selector::parse("title")
        .ok()
        .and_then(|sel| doc.select(&sel).next())
        .map(|el| el.text().collect::<String>().trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| fallback_title.to_string());

    // Try article -> main -> body
    let root_selectors = ["article", "main", "[role=\"main\"]", "body"];
    let mut best_text = String::new();
    for sel_str in root_selectors {
        if let Ok(sel) = Selector::parse(sel_str) {
            if let Some(root) = doc.select(&sel).next() {
                let mut lines: Vec<String> = Vec::new();
                if let Ok(block_sel) = Selector::parse("h1, h2, h3, h4, p, li, pre, blockquote") {
                    for el in root.select(&block_sel) {
                        let tag = el.value().name();
                        let txt = el
                            .text()
                            .collect::<String>()
                            .split_whitespace()
                            .collect::<Vec<_>>()
                            .join(" ");
                        if txt.len() < 4 {
                            continue;
                        }
                        match tag {
                            "h1" => lines.push(format!("# {txt}")),
                            "h2" => lines.push(format!("## {txt}")),
                            "h3" | "h4" => lines.push(format!("### {txt}")),
                            "li" => lines.push(format!("- {txt}")),
                            "blockquote" => lines.push(format!("> {txt}")),
                            _ => lines.push(txt),
                        }
                    }
                }
                let joined = lines.join("\n\n");
                if joined.len() > best_text.len() {
                    best_text = joined;
                }
                if best_text.len() > 400 {
                    break;
                }
            }
        }
    }

    if best_text.trim().is_empty() {
        best_text = doc
            .root_element()
            .text()
            .collect::<String>()
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
    }

    (title, best_text)
}

pub async fn fetch_static_url(url: &str) -> Result<(String, String, String), String> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(18))
        .user_agent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15")
        .build()
        .map_err(|e| e.to_string())?;

    let resp = client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("请求网页失败：{e}"))?;

    if !resp.status().is_success() {
        return Err(format!("HTTP {}（可能需要登录，请在内置浏览器打开）", resp.status()));
    }

    let html = resp.text().await.map_err(|e| e.to_string())?;
    let (title, text) = extract_from_html(&html, url);
    Ok((title, html, text))
}

/// Pure-Rust DOCX text extraction via zip + word/document.xml
pub fn extract_docx(path: &Path) -> Result<String, String> {
    let file = File::open(path).map_err(|e| format!("Failed to open DOCX: {e}"))?;
    let mut archive = ZipArchive::new(file).map_err(|e| format!("Invalid DOCX archive: {e}"))?;
    let mut xml_file = archive
        .by_name("word/document.xml")
        .map_err(|_| "DOCX missing word/document.xml".to_string())?;
    let mut xml = String::new();
    xml_file.read_to_string(&mut xml).map_err(|e| e.to_string())?;

    let mut reader = Reader::from_str(&xml);
    let mut buf = Vec::new();
    let mut out = String::new();
    let mut cur_para = String::new();
    let mut in_text = false;

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                if e.local_name().as_ref() == b"t" {
                    in_text = true;
                }
            }
            Ok(Event::Text(e)) => {
                if in_text {
                    if let Ok(t) = e.unescape() {
                        cur_para.push_str(&t);
                    }
                }
            }
            Ok(Event::End(e)) => {
                match e.local_name().as_ref() {
                    b"t" => in_text = false,
                    b"p" => {
                        let trimmed = cur_para.trim();
                        if !trimmed.is_empty() {
                            out.push_str(trimmed);
                            out.push_str("\n\n");
                        }
                        cur_para.clear();
                    }
                    _ => {}
                }
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(format!("XML parse error: {e}")),
            _ => {}
        }
        buf.clear();
    }
    Ok(out.trim().to_string())
}

/// Chunk plain/markdown text with overlapping window & section labels.
pub fn chunk_text(source_id: &str, text: &str, label_prefix: &str) -> Vec<ChunkRecord> {
    let target_chars = 650usize;
    let paras: Vec<&str> = text
        .split("\n\n")
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .collect();

    if paras.is_empty() {
        return vec![];
    }

    let mut chunks = Vec::new();
    let mut buf = String::new();
    let mut start_offset = 0usize;
    let mut cursor = 0usize;
    let mut section_idx = 1usize;

    for para in paras {
        if !buf.is_empty() && buf.chars().count() + para.chars().count() > target_chars {
            let end_offset = start_offset + buf.len();
            chunks.push(ChunkRecord {
                id: Uuid::new_v4().to_string(),
                source_id: source_id.to_string(),
                chunk_index: chunks.len(),
                location_label: format!("{label_prefix}{section_idx}"),
                page_num: None,
                char_start: start_offset,
                char_end: end_offset,
                text: buf.trim().to_string(),
            });
            section_idx += 1;
            buf.clear();
            start_offset = cursor;
        }
        if !buf.is_empty() {
            buf.push_str("\n\n");
        }
        buf.push_str(para);
        cursor += para.len() + 2;
    }

    if !buf.trim().is_empty() {
        let end_offset = start_offset + buf.len();
        chunks.push(ChunkRecord {
            id: Uuid::new_v4().to_string(),
            source_id: source_id.to_string(),
            chunk_index: chunks.len(),
            location_label: format!("{label_prefix}{section_idx}"),
            page_num: None,
            char_start: start_offset,
            char_end: end_offset,
            text: buf.trim().to_string(),
        });
    }

    chunks
}

/// Chunk page-indexed text (from frontend PDF.js extraction) preserving exact page numbers!
pub fn chunk_pdf_pages(source_id: &str, pages: &[(u32, String)]) -> Vec<ChunkRecord> {
    let target_chars = 680usize;
    let mut chunks = Vec::new();

    for (page_num, page_text) in pages {
        let cleaned = page_text.trim();
        if cleaned.is_empty() {
            continue;
        }
        let paras: Vec<&str> = cleaned
            .split('\n')
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .collect();
        let mut buf = String::new();
        for p in paras {
            if !buf.is_empty() && buf.chars().count() + p.chars().count() > target_chars {
                chunks.push(ChunkRecord {
                    id: Uuid::new_v4().to_string(),
                    source_id: source_id.to_string(),
                    chunk_index: chunks.len(),
                    location_label: format!("p.{page_num}"),
                    page_num: Some(*page_num),
                    char_start: 0,
                    char_end: buf.len(),
                    text: buf.trim().to_string(),
                });
                buf.clear();
            }
            if !buf.is_empty() {
                buf.push(' ');
            }
            buf.push_str(p);
        }
        if !buf.trim().is_empty() {
            chunks.push(ChunkRecord {
                id: Uuid::new_v4().to_string(),
                source_id: source_id.to_string(),
                chunk_index: chunks.len(),
                location_label: format!("p.{page_num}"),
                page_num: Some(*page_num),
                char_start: 0,
                char_end: buf.len(),
                text: buf.trim().to_string(),
            });
        }
    }
    chunks
}
