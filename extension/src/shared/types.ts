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

export interface SourceSummary {
  id: string;
  spaceId: string;
  seqNum: number;
  sourceType: string;
  title: string;
  authorOrOrigin: string;
  url?: string | null;
  tags: string[];
  summary: string;
  createdAt: string;
}

export interface UrlMatchSummary {
  id: string;
  seqNum: number;
  sourceType: string;
  title: string;
  createdAt: string;
}

export interface UrlCheckResult {
  url: string;
  snapshot: UrlMatchSummary | null;
  clips: UrlMatchSummary[];
}

export interface ExtensionConfig {
  bridgeUrl: string;
  token: string;
  defaultSpaceId: string;
  bubbleEnabled: boolean;
  blacklistDomains: string[];
}

export interface ClipPayload {
  spaceId: string;
  url: string;
  pageTitle: string;
  title?: string;
  selection: string;
  selectionMd?: string;
  note?: string;
  tags?: string[];
  appendToSourceId?: string;
}

export interface PagePayload {
  spaceId: string;
  url: string;
  title: string;
  html: string;
  text: string;
  tags?: string[];
  note?: string;
  overwriteSourceId?: string;
}

export interface UrlPayload {
  spaceId: string;
  url: string;
  title?: string;
  tags?: string[];
}

export interface NotePayload {
  spaceId: string;
  title?: string;
  content: string;
  url?: string;
  tags?: string[];
}

export type OfflineQueueItem =
  | { id: string; kind: "clip"; createdAt: string; label: string; payload: ClipPayload }
  | { id: string; kind: "page"; createdAt: string; label: string; payload: PagePayload }
  | { id: string; kind: "url"; createdAt: string; label: string; payload: UrlPayload }
  | { id: string; kind: "note"; createdAt: string; label: string; payload: NotePayload };

export interface BridgeResult<T = unknown> {
  ok: boolean;
  status: number;
  code?: string;
  error?: string;
  data?: T;
  existing?: UrlMatchSummary;
  queued?: boolean;
}

export interface PageExtractResult {
  ok: boolean;
  error?: string;
  code?: "UNSUPPORTED_PAGE" | "EMPTY";
  url: string;
  title: string;
  html: string;
  text: string;
}

export interface SelectionExtractResult {
  url: string;
  pageTitle: string;
  selection: string;
  selectionMd: string;
}

export type BgMessage =
  | { type: "HEALTH_CHECK"; bridgeUrl?: string }
  | { type: "LIST_SPACES"; force?: boolean }
  | { type: "CREATE_SPACE"; name: string; description?: string }
  | { type: "CHECK_URL"; spaceId: string; url: string }
  | { type: "LIST_SOURCES"; spaceId: string; limit?: number }
  | { type: "INGEST_CLIP"; payload: ClipPayload; allowQueue?: boolean }
  | { type: "INGEST_PAGE"; payload: PagePayload; allowQueue?: boolean }
  | { type: "INGEST_URL"; payload: UrlPayload; allowQueue?: boolean }
  | { type: "INGEST_NOTE"; payload: NotePayload; allowQueue?: boolean }
  | { type: "SHOW_WINDOW"; spaceId?: string; sourceId?: string }
  | { type: "GET_QUEUE" }
  | { type: "SYNC_QUEUE" }
  | { type: "CLEAR_QUEUE" }
  | { type: "REMOVE_QUEUE_ITEM"; id: string }
  | { type: "SET_DEFAULT_SPACE"; spaceId: string }
  | { type: "CONFIG_UPDATED" };
