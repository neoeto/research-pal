use crate::models::{LlmSettings, SearchHit, SynthesisSection};
use crate::storage::get_keychain_secret;
use serde::{Deserialize, Serialize};
use serde_json::json;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RagAnswer {
    pub answer: String,
    pub not_found: bool,
    pub supplement: Option<String>,
    pub used_markers: Vec<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SourceSummaryOutput {
    pub summary: String,
    pub key_points: Vec<String>,
    pub tags: Vec<String>,
}

fn chat_api_key(settings: &LlmSettings) -> Option<String> {
    if settings.chat_provider == "ollama" {
        return Some("ollama".to_string());
    }
    get_keychain_secret("chat_api_key")
}

fn embedding_api_key(settings: &LlmSettings) -> Option<String> {
    if settings.embedding_provider == "ollama" {
        return Some("ollama".to_string());
    }
    get_keychain_secret("embedding_api_key").or_else(|| get_keychain_secret("chat_api_key"))
}

pub fn has_chat_model(settings: &LlmSettings) -> bool {
    if settings.chat_provider == "ollama" {
        return !settings.chat_base_url.trim().is_empty() && !settings.chat_model.trim().is_empty();
    }
    get_keychain_secret("chat_api_key").is_some()
}

pub async fn embed_texts(settings: &LlmSettings, texts: &[String]) -> Result<Vec<Vec<f32>>, String> {
    if settings.embedding_provider == "none" || texts.is_empty() {
        return Ok(vec![]);
    }
    let api_key = embedding_api_key(settings).ok_or("未配置 Embedding API Key")?;
    let base = settings.embedding_base_url.trim_end_matches('/');
    let url = format!("{base}/embeddings");

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(45))
        .build()
        .map_err(|e| e.to_string())?;

    let mut req = client.post(&url).json(&json!({
        "model": settings.embedding_model,
        "input": texts
    }));
    if settings.embedding_provider != "ollama" || api_key != "ollama" {
        req = req.bearer_auth(api_key);
    }

    let resp = req
        .send()
        .await
        .map_err(|e| format!("Embedding 请求失败: {e}"))?;
    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("Embedding API 错误 ({status}): {body}"));
    }

    let val: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    let data = val["data"]
        .as_array()
        .ok_or("Embedding 响应缺少 data 字段")?;
    let mut out = Vec::with_capacity(data.len());
    for item in data {
        let arr = item["embedding"]
            .as_array()
            .ok_or("Embedding 响应格式异常")?;
        let vec: Vec<f32> = arr
            .iter()
            .filter_map(|x| x.as_f64().map(|f| f as f32))
            .collect();
        out.push(vec);
    }
    Ok(out)
}

async fn call_chat(settings: &LlmSettings, system: &str, user: &str) -> Result<String, String> {
    let api_key = chat_api_key(settings).ok_or("尚未在设置中配置模型 API Key（或切换为本地 Ollama）")?;
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(90))
        .build()
        .map_err(|e| e.to_string())?;

    if settings.chat_provider == "anthropic" {
        let base = settings.chat_base_url.trim_end_matches('/');
        let url = if base.ends_with("/messages") {
            base.to_string()
        } else {
            format!("{base}/messages")
        };
        let resp = client
            .post(&url)
            .header("x-api-key", api_key)
            .header("anthropic-version", "2023-06-01")
            .json(&json!({
                "model": settings.chat_model,
                "max_tokens": 2048,
                "system": system,
                "messages": [{ "role": "user", "content": user }]
            }))
            .send()
            .await
            .map_err(|e| format!("Anthropic 请求失败: {e}"))?;
        if !resp.status().is_success() {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            return Err(format!("Anthropic API 错误 ({status}): {body}"));
        }
        let val: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
        let text = val["content"]
            .as_array()
            .and_then(|arr| arr.first())
            .and_then(|item| item["text"].as_str())
            .unwrap_or("")
            .to_string();
        return Ok(text);
    }

    // OpenAI-compatible (OpenAI, DeepSeek, Gemini OpenAI compat, OpenRouter, Ollama, LM Studio)
    let base = settings.chat_base_url.trim_end_matches('/');
    let url = if base.ends_with("/chat/completions") {
        base.to_string()
    } else {
        format!("{base}/chat/completions")
    };
    let mut req = client.post(&url).json(&json!({
        "model": settings.chat_model,
        "temperature": 0.2,
        "messages": [
            { "role": "system", "content": system },
            { "role": "user", "content": user }
        ]
    }));
    if settings.chat_provider != "ollama" {
        req = req.bearer_auth(api_key);
    }
    let resp = req
        .send()
        .await
        .map_err(|e| format!("模型请求失败: {e}"))?;
    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("模型 API 错误 ({status}): {body}"));
    }
    let val: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    let text = val["choices"]
        .as_array()
        .and_then(|arr| arr.first())
        .and_then(|c| c["message"]["content"].as_str())
        .unwrap_or("")
        .to_string();
    Ok(text)
}

fn parse_markers(text: &str, max_marker: usize) -> Vec<usize> {
    let re = regex::Regex::new(r"\[(\d+)\]").unwrap();
    let mut seen = Vec::new();
    for cap in re.captures_iter(text) {
        if let Ok(n) = cap[1].parse::<usize>() {
            if n >= 1 && n <= max_marker && !seen.contains(&n) {
                seen.push(n);
            }
        }
    }
    seen
}

pub async fn answer_rag_question(
    settings: &LlmSettings,
    question: &str,
    hits: &[SearchHit],
    closed_book: bool,
) -> RagAnswer {
    if hits.is_empty() {
        return RagAnswer {
            answer: "当前选中的资料库中尚未检索到相关内容，请先添加资料或勾选参与问答的资料。".to_string(),
            not_found: true,
            supplement: None,
            used_markers: vec![],
        };
    }

    // Graceful offline fallback if no LLM configured yet
    if !has_chat_model(settings) {
        let mut lines = vec!["（当前尚未配置对话模型 API Key / 本地 Ollama，已直接为你返回本地混合检索命中的原文片段，可点击角标核验出处）\n".to_string()];
        let mut markers = Vec::new();
        for (i, h) in hits.iter().take(4).enumerate() {
            let m = i + 1;
            markers.push(m);
            let excerpt: String = h.snippet.chars().take(180).collect();
            let suffix = if h.snippet.chars().count() > 180 { "…" } else { "" };
            lines.push(format!("- **{excerpt}{suffix}** [{m}]"));
        }
        return RagAnswer {
            answer: lines.join("\n"),
            not_found: false,
            supplement: None,
            used_markers: markers,
        };
    }

    let mut context = String::new();
    for (i, h) in hits.iter().enumerate() {
        context.push_str(&format!(
            "[{}] 来源: {} | 位置: {}\n内容: {}\n\n",
            i + 1,
            h.source_title,
            h.location_label,
            h.snippet
        ));
    }

    let system = if closed_book {
        "你是严谨的本地调研助手（严格闭卷模式）。只能基于下方给出的带编号资料片段回答用户问题，绝不能编造或引入外部知识。\n\
        必须在每句引用事实的末尾标注对应来源编号，例如 [1] 或 [2][3]。\n\
        如果资料片段不足以回答该问题，请严格输出 JSON 格式：{\"not_found\": true, \"answer\": \"当前选中的资料未提及该问题的直接依据。\", \"supplement\": null}\n\
        如果资料可以回答，请严格输出 JSON 格式：{\"not_found\": false, \"answer\": \"带 [1] 角标的精炼回答（使用 Markdown）\", \"supplement\": null}\n\
        只输出合法 JSON，不要额外解释。"
    } else {
        "你是严谨的本地调研助手。请优先基于下方带编号的资料片段回答，并在每句引用事实后标注 [1]、[2]。\n\
        若资料不足，请在 answer 中诚实说明“当前资料未提及…”并把模型自身背景补充单独放进 supplement 字段，绝不混写。\n\
        严格输出合法 JSON：{\"not_found\": bool, \"answer\": \"来自资料的回答\", \"supplement\": \"可选 AI 背景补充，无则为 null\"}"
    };

    let user = format!("资料片段：\n{context}\n用户问题：{question}");
    match call_chat(settings, system, &user).await {
        Ok(raw) => {
            let cleaned = strip_json_fences(&raw);
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(cleaned) {
                let not_found = val["not_found"].as_bool().unwrap_or(false);
                let answer = val["answer"].as_str().unwrap_or(&raw).to_string();
                let supplement = val["supplement"]
                    .as_str()
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty());
                let used_markers = parse_markers(&answer, hits.len());
                RagAnswer {
                    answer,
                    not_found,
                    supplement,
                    used_markers,
                }
            } else {
                let used_markers = parse_markers(&raw, hits.len());
                RagAnswer {
                    answer: raw,
                    not_found: false,
                    supplement: None,
                    used_markers,
                }
            }
        }
        Err(err) => RagAnswer {
            answer: format!("调用模型失败：{err}\n\n请检查设置中的 API Key、Base URL 或本地 Ollama 服务状态。"),
            not_found: false,
            supplement: None,
            used_markers: vec![],
        },
    }
}

pub async fn summarize_source(settings: &LlmSettings, title: &str, text: &str) -> SourceSummaryOutput {
    let preview: String = text.chars().take(5000).collect();
    if !has_chat_model(settings) || preview.trim().is_empty() {
        let excerpt: String = preview.chars().take(180).collect();
        return SourceSummaryOutput {
            summary: if excerpt.is_empty() {
                "已收录资料，等待配置模型后生成自动摘要。".to_string()
            } else {
                format!("{excerpt}{}", if preview.chars().count() > 180 { "…" } else { "" })
            },
            key_points: vec!["已写入本地目录并完成 FTS5 全文索引".to_string()],
            tags: vec!["待归类".to_string()],
        };
    }

    let system = "你是一个专业调研资料整理助手。请根据给定的资料标题与正文，输出严格合法的 JSON：\n\
    {\"summary\": \"两句话以内的中文核心摘要\", \"key_points\": [\"要点1\", \"要点2\", \"要点3\"], \"tags\": [\"标签1\", \"标签2\"]}\n\
    只输出 JSON，不要 Markdown 代码块。";
    let user = format!("标题：{title}\n\n正文摘录：\n{preview}");
    match call_chat(settings, system, &user).await {
        Ok(raw) => {
            let cleaned = strip_json_fences(&raw);
            if let Ok(parsed) = serde_json::from_str::<SourceSummaryOutput>(cleaned) {
                return parsed;
            }
        }
        Err(_) => {}
    }
    let excerpt: String = preview.chars().take(180).collect();
    SourceSummaryOutput {
        summary: format!("{excerpt}…"),
        key_points: vec!["已索引可检索".to_string()],
        tags: vec!["待归类".to_string()],
    }
}

pub async fn synthesize_overview(
    settings: &LlmSettings,
    space_name: &str,
    sources_brief: &[(usize, String, String)],
    existing_sections: &[SynthesisSection],
) -> Result<Vec<SynthesisSection>, String> {
    if sources_brief.is_empty() {
        return Ok(existing_sections.to_vec());
    }

    if !has_chat_model(settings) {
        let mut updated = existing_sections.to_vec();
        let bullet_list = sources_brief
            .iter()
            .map(|(n, t, s)| format!("- **{t}** [{n}]：{s}"))
            .collect::<Vec<_>>()
            .join("\n");
        for sec in updated.iter_mut() {
            if sec.locked {
                continue;
            }
            if sec.id == "core" {
                sec.body = format!("当前专题共收录 {} 份资料。配置模型 API Key 或本地 Ollama 后点击「刷新总览」，即可生成跨文档深度归纳。", sources_brief.len());
            } else if sec.id == "outline" {
                sec.body = bullet_list.clone();
            }
        }
        return Ok(updated);
    }

    let mut ctx = String::new();
    for (num, title, summary) in sources_brief {
        ctx.push_str(&format!("[{num}] {title}\n摘要：{summary}\n\n"));
    }

    let locked_titles: Vec<&str> = existing_sections
        .iter()
        .filter(|s| s.locked)
        .map(|s| s.title.as_str())
        .collect();

    let system = "你是结构化知识归纳助手。请基于专题下所有资料的标题和摘要，更新「一、核心结论摘要」和「二、主题大纲与核心概念」。\n\
    每条核心论点后请标注资料编号如 [1][2]。只输出严格 JSON：\n\
    {\"core\": \"核心结论 Markdown\", \"outline\": \"主题大纲 Markdown\"}";
    let user = format!(
        "专题：{space_name}\n已锁定段落（不要改变其语义）：{:?}\n\n资料列表：\n{ctx}",
        locked_titles
    );

    let raw = call_chat(settings, system, &user).await?;
    let cleaned = strip_json_fences(&raw);
    let val: serde_json::Value =
        serde_json::from_str(cleaned).map_err(|e| format!("解析总览 JSON 失败: {e}"))?;

    let mut updated = existing_sections.to_vec();
    for sec in updated.iter_mut() {
        if sec.locked {
            continue;
        }
        if sec.id == "core" {
            if let Some(c) = val["core"].as_str() {
                sec.body = c.to_string();
            }
        } else if sec.id == "outline" {
            if let Some(o) = val["outline"].as_str() {
                sec.body = o.to_string();
            }
        }
    }
    Ok(updated)
}

pub async fn generate_conflicts_matrix(
    settings: &LlmSettings,
    space_name: &str,
    sources_brief: &[(usize, String, String)],
) -> Result<String, String> {
    if sources_brief.is_empty() {
        return Ok("当前专题还没有资料，请先添加资料后再生成对比表与冲突清单。".to_string());
    }
    if !has_chat_model(settings) {
        let mut md = String::from("### 资料横向对比（离线摘要视图）\n\n| 编号 | 资料标题 | 摘要概览 |\n| --- | --- | --- |\n");
        for (n, t, s) in sources_brief {
            let short: String = s.chars().take(70).collect();
            md.push_str(&format!("| [{n}] | {t} | {short}… |\n"));
        }
        md.push_str("\n> 配置模型 API Key 或本地 Ollama 后，点击「重新生成」即可自动分析跨文档观点分歧与条件差异。");
        return Ok(md);
    }

    let mut ctx = String::new();
    for (num, title, summary) in sources_brief {
        ctx.push_str(&format!("[{num}] {title}\n{summary}\n\n"));
    }
    let system = "请基于以下调研资料，生成精炼的中文 Markdown 文档，包含两节：\n\
    1. `### 方案与观点对比表`（用 Markdown 表格横向比较关键维度并标注 [编号]）\n\
    2. `### 跨资料观点分歧与待核查点`（列出相互矛盾或条件不同的结论并标注 [编号]）。\n\
    只基于给定资料，若无明显冲突请如实说明。";
    let user = format!("专题：{space_name}\n\n资料：\n{ctx}");
    call_chat(settings, system, &user).await
}

fn strip_json_fences(raw: &str) -> &str {
    let trimmed = raw.trim();
    if let Some(rest) = trimmed.strip_prefix("```json") {
        rest.trim_end_matches("```").trim()
    } else if let Some(rest) = trimmed.strip_prefix("```") {
        rest.trim_end_matches("```").trim()
    } else {
        trimmed
    }
}
