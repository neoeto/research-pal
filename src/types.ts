export interface Space {
  id: string;
  slug: string;
  name: string;
  description: string;
  path: string;
  sourceCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface Source {
  id: string;
  spaceId: string;
  seqNum: number;
  sourceType: "pdf" | "web" | "md" | "txt" | "docx" | "csv" | "note" | string;
  title: string;
  authorOrOrigin: string;
  url?: string | null;
  rawPath?: string | null;
  mdPath: string;
  lang: string;
  tags: string[];
  summary: string;
  keyPoints: string[];
  pageCount?: number | null;
  selected: boolean;
  status: string;
  contentHash: string;
  createdAt: string;
}

export interface SourceDetail {
  source: Source;
  contentMd: string;
  rawPdfBase64?: string | null;
}

export interface Citation {
  marker: number;
  sourceId: string;
  sourceNum: number;
  sourceTitle: string;
  sourceType: string;
  tag: string;
  chunkId: string;
  locationLabel: string;
  pageNum?: number | null;
  quote: string;
  score: number;
}

export interface ChatMessage {
  id: string;
  sessionId: string;
  role: "user" | "assistant" | string;
  content: string;
  supplement?: string | null;
  notFound: boolean;
  closedBook: boolean;
  citations: Citation[];
  savedAsNoteId?: string | null;
  createdAt: string;
}

export interface ChatSession {
  id: string;
  spaceId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface SynthesisSection {
  id: string;
  title: string;
  body: string;
  locked: boolean;
}

export interface SynthesisDoc {
  spaceId: string;
  overviewIntro: string;
  sections: SynthesisSection[];
  conflictsMd: string;
  updatedAt: string;
}

export interface SearchHit {
  sourceId: string;
  sourceNum: number;
  sourceTitle: string;
  sourceType: string;
  chunkId: string;
  locationLabel: string;
  pageNum?: number | null;
  snippet: string;
  score: number;
}

export interface LlmSettings {
  chatProvider: "openai" | "ollama" | "anthropic" | string;
  chatBaseUrl: string;
  chatModel: string;
  hasChatApiKey: boolean;
  embeddingProvider: "openai" | "ollama" | "none" | string;
  embeddingBaseUrl: string;
  embeddingModel: string;
  hasEmbeddingApiKey: boolean;
  topK: number;
}

export interface AppearanceSettings {
  isDark: boolean;
  liquidGlass: boolean;
  glassOpacity: number;
  bgType: "preset" | "solid" | "custom-img" | "custom-solid" | string;
  bgId: string;
  bgValue: string;
  bgIntensity: number;
}

export interface ExtensionSettings {
  enabled: boolean;
  port: number;
  hasToken: boolean;
  autoNotify: boolean;
}

export interface ExtensionBridgeStatus {
  enabled: boolean;
  running: boolean;
  host: string;
  port: number;
  hasToken: boolean;
  error?: string | null;
}

export interface ExtensionIngestedEvent {
  spaceId: string;
  sourceId: string;
  seqNum: number;
  title: string;
  kind: "clip" | "page" | "url" | "note" | "append" | string;
}

export interface AppSettings {
  dataRoot: string;
  llm: LlmSettings;
  appearance: AppearanceSettings;
  extension: ExtensionSettings;
}

export interface BrowserWindowStatus {
  open: boolean;
  detached: boolean;
  url: string;
  title: string;
}

export interface JumpTarget {
  sourceId: string;
  pageNum?: number | null;
  quote: string;
  locationLabel?: string;
  nonce: number;
}

export interface BackupConfig {
  url: string;
  username: string;
  directory: string;
  folderName: string;
  encrypted: boolean;
  automatic: boolean;
  retention: number;
}
export interface BackupStatus {
  config: BackupConfig;
  hasWebdavPassword: boolean;
  hasBackupPassword: boolean;
  busy: boolean;
  phase: string;
  error: string | null;
  warning: string | null;
  lastSuccess: string | null;
  rollbackAvailable: boolean;
}
export interface BackupRecord {
  version: number;
  id: string;
  createdAt: string;
  size: number;
  sha256: string;
  encrypted: boolean;
}
export interface RestorePreview {
  token: string;
  createdAt: string;
  size: number;
  encrypted: boolean;
  spaceCount: number;
}
