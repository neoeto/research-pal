use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Space {
    pub id: String,
    pub slug: String,
    pub name: String,
    pub description: String,
    pub path: String,
    pub source_count: usize,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    pub id: String,
    pub space_id: String,
    pub seq_num: usize,
    /// "pdf" | "web" | "md" | "txt" | "docx" | "csv" | "note"
    pub source_type: String,
    pub title: String,
    pub author_or_origin: String,
    pub url: Option<String>,
    /// Absolute path to raw file (PDF, DOCX, HTML snapshot) inside space/raw/
    pub raw_path: Option<String>,
    /// Absolute path to readable Markdown inside space/sources/ or space/notes/
    pub md_path: String,
    pub lang: String,
    pub tags: Vec<String>,
    pub summary: String,
    pub key_points: Vec<String>,
    pub page_count: Option<u32>,
    pub selected: bool,
    pub status: String, // "ready" | "indexing" | "error"
    pub content_hash: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceDetail {
    pub source: Source,
    pub content_md: String,
    pub raw_pdf_base64: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChunkRecord {
    pub id: String,
    pub source_id: String,
    pub chunk_index: usize,
    pub location_label: String, // e.g. "p.4" or "§2" or "Snapshot"
    pub page_num: Option<u32>,
    pub char_start: usize,
    pub char_end: usize,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Citation {
    pub marker: usize, // [1], [2]...
    pub source_id: String,
    pub source_num: usize,
    pub source_title: String,
    pub source_type: String,
    pub tag: String,
    pub chunk_id: String,
    pub location_label: String,
    pub page_num: Option<u32>,
    pub quote: String,
    pub score: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatMessage {
    pub id: String,
    pub session_id: String,
    /// "user" | "assistant"
    pub role: String,
    pub content: String,
    pub supplement: Option<String>,
    pub not_found: bool,
    pub closed_book: bool,
    pub citations: Vec<Citation>,
    pub saved_as_note_id: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatSession {
    pub id: String,
    pub space_id: String,
    pub title: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SynthesisSection {
    pub id: String,
    pub title: String,
    pub body: String,
    pub locked: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SynthesisDoc {
    pub space_id: String,
    pub overview_intro: String,
    pub sections: Vec<SynthesisSection>,
    pub conflicts_md: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub source_id: String,
    pub source_num: usize,
    pub source_title: String,
    pub source_type: String,
    pub chunk_id: String,
    pub location_label: String,
    pub page_num: Option<u32>,
    pub snippet: String,
    pub score: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LlmSettings {
    /// "openai" | "ollama" | "anthropic"
    pub chat_provider: String,
    pub chat_base_url: String,
    pub chat_model: String,
    pub has_chat_api_key: bool,
    /// "openai" | "ollama" | "none"
    pub embedding_provider: String,
    pub embedding_base_url: String,
    pub embedding_model: String,
    pub has_embedding_api_key: bool,
    pub top_k: usize,
}

impl Default for LlmSettings {
    fn default() -> Self {
        Self {
            chat_provider: "openai".to_string(),
            chat_base_url: "https://api.openai.com/v1".to_string(),
            chat_model: "gpt-4o-mini".to_string(),
            has_chat_api_key: false,
            embedding_provider: "none".to_string(),
            embedding_base_url: "http://127.0.0.1:11434/v1".to_string(),
            embedding_model: "bge-m3".to_string(),
            has_embedding_api_key: false,
            top_k: 8,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppearanceSettings {
    pub is_dark: bool,
    pub liquid_glass: bool,
    pub glass_opacity: u8,
    /// "preset" | "solid" | "custom-img" | "custom-solid"
    pub bg_type: String,
    pub bg_id: String,
    pub bg_value: String,
    pub bg_intensity: u8,
}

impl Default for AppearanceSettings {
    fn default() -> Self {
        Self {
            is_dark: false,
            liquid_glass: true,
            glass_opacity: 58,
            bg_type: "preset".to_string(),
            bg_id: "mist-pastel".to_string(),
            bg_value: String::new(),
            bg_intensity: 65,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionSettings {
    #[serde(default = "default_ext_enabled")]
    pub enabled: bool,
    #[serde(default = "default_ext_port")]
    pub port: u16,
    #[serde(default)]
    pub has_token: bool,
    #[serde(default = "default_ext_notify")]
    pub auto_notify: bool,
}

fn default_ext_enabled() -> bool {
    true
}
fn default_ext_port() -> u16 {
    47832
}
fn default_ext_notify() -> bool {
    true
}

impl Default for ExtensionSettings {
    fn default() -> Self {
        Self {
            enabled: default_ext_enabled(),
            port: default_ext_port(),
            has_token: false,
            auto_notify: default_ext_notify(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionBridgeStatus {
    pub enabled: bool,
    pub running: bool,
    pub host: String,
    pub port: u16,
    pub has_token: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionIngestedEvent {
    pub space_id: String,
    pub source_id: String,
    pub seq_num: usize,
    pub title: String,
    /// "clip" | "page" | "url" | "note" | "append"
    pub kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UrlMatchSummary {
    pub id: String,
    pub seq_num: usize,
    pub source_type: String,
    pub title: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UrlCheckResult {
    pub url: String,
    pub snapshot: Option<UrlMatchSummary>,
    pub clips: Vec<UrlMatchSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub data_root: String,
    pub llm: LlmSettings,
    pub appearance: AppearanceSettings,
    #[serde(default)]
    pub extension: ExtensionSettings,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CapturedPage {
    pub url: String,
    pub title: String,
    pub html: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserWindowStatus {
    pub open: bool,
    pub detached: bool,
    pub url: String,
    pub title: String,
}
