import { invoke } from "@tauri-apps/api/core";
import type {
  AppSettings,
  BackupConfig, BackupStatus, BackupRecord, RestorePreview,
  BrowserWindowStatus,
  ChatMessage,
  ChatSession,
  ExtensionBridgeStatus,
  SearchHit,
  Source,
  SourceDetail,
  Space,
  SynthesisDoc,
} from "./types";

export const api = {
  getBackupStatus: () => invoke<BackupStatus>("get_backup_status"),
  saveBackupConfig: (config: BackupConfig, webdavPassword: string | null, backupPassword: string | null, remember: boolean, allowPlaintext: boolean) =>
    invoke<BackupStatus>("save_backup_config", { config, webdavPassword, backupPassword, remember, allowPlaintext }),
  testBackupConnection: () => invoke<void>("test_backup_connection"),
  runBackup: () => invoke<BackupStatus>("run_backup"),
  listBackups: () => invoke<BackupRecord[]>("list_backups"),
  prepareRestore: (id: string, password: string | null) => invoke<RestorePreview>("prepare_restore", { id, password }),
  confirmRestore: (token: string) => invoke<void>("confirm_restore", { token }),
  discardRestore: () => invoke<void>("discard_restore"),
  rollbackRestore: () => invoke<void>("rollback_restore"),
  getSettings: () => invoke<AppSettings>("get_settings"),
  saveSettings: (
    settings: AppSettings,
    chatApiKey?: string,
    embeddingApiKey?: string
  ) =>
    invoke<AppSettings>("save_settings", {
      settings,
      chatApiKey: chatApiKey !== undefined ? chatApiKey : null,
      embeddingApiKey: embeddingApiKey !== undefined ? embeddingApiKey : null,
    }),

  listSpaces: () => invoke<Space[]>("list_spaces"),
  createSpace: (name: string, description = "") =>
    invoke<Space>("create_space", { name, description }),

  listSources: (spaceId: string) => invoke<Source[]>("list_sources", { spaceId }),
  getSourceDetail: (spaceId: string, sourceId: string) =>
    invoke<SourceDetail>("get_source_detail", { spaceId, sourceId }),
  toggleSourceSelected: (spaceId: string, sourceId: string, selected: boolean) =>
    invoke<void>("toggle_source_selected", { spaceId, sourceId, selected }),
  setAllSourcesSelected: (spaceId: string, selected: boolean) =>
    invoke<void>("set_all_sources_selected", { spaceId, selected }),
  deleteSource: (spaceId: string, sourceId: string) =>
    invoke<void>("delete_source", { spaceId, sourceId }),

  addTextSource: (
    spaceId: string,
    title: string,
    content: string,
    sourceType?: string
  ) =>
    invoke<Source>("add_text_source", {
      spaceId,
      title,
      content,
      sourceType: sourceType ?? "md",
    }),

  updateTextSource: (
    spaceId: string,
    sourceId: string,
    title: string,
    content: string
  ) =>
    invoke<Source>("update_text_source", {
      spaceId,
      sourceId,
      title,
      content,
    }),

  addUrlSource: (spaceId: string, url: string, customTitle?: string) =>
    invoke<Source>("add_url_source", {
      spaceId,
      url,
      customTitle: customTitle || null,
    }),

  importLocalFile: (
    spaceId: string,
    filePath: string,
    pdfPages?: Array<[number, string]>
  ) =>
    invoke<Source>("import_local_file", {
      spaceId,
      filePath,
      pdfPages: pdfPages ?? null,
    }),

  readFileBase64: (filePath: string) =>
    invoke<string>("read_file_base64", { filePath }),

  openBrowserWindow: (url?: string) =>
    invoke<BrowserWindowStatus>("open_browser_window", { url }),
  detachBrowserWindow: () =>
    invoke<BrowserWindowStatus>("detach_browser_window"),
  setBrowserBounds: (bounds: { x: number; y: number; width: number; height: number; visible: boolean }) =>
    invoke<void>("set_browser_bounds", bounds),
  closeBrowserWindow: () => invoke<void>("close_browser_window"),
  browserStatus: () => invoke<BrowserWindowStatus>("browser_status"),
  browserNavigateAction: (action: "back" | "forward" | "reload") =>
    invoke<BrowserWindowStatus>("browser_navigate_action", { action }),
  captureBrowserPage: (spaceId: string) =>
    invoke<Source>("capture_browser_page", { spaceId }),

  getSynthesis: (spaceId: string) =>
    invoke<SynthesisDoc>("get_synthesis", { spaceId }),
  saveSynthesis: (spaceId: string, doc: SynthesisDoc) =>
    invoke<SynthesisDoc>("save_synthesis", { spaceId, doc }),
  refreshSynthesis: (spaceId: string) =>
    invoke<SynthesisDoc>("refresh_synthesis", { spaceId }),
  generateConflicts: (spaceId: string) =>
    invoke<SynthesisDoc>("generate_conflicts", { spaceId }),

  listChatSessions: (spaceId: string) =>
    invoke<ChatSession[]>("list_chat_sessions", { spaceId }),
  createChatSession: (spaceId: string, title: string) =>
    invoke<ChatSession>("create_chat_session", { spaceId, title }),
  listChatMessages: (spaceId: string, sessionId: string) =>
    invoke<ChatMessage[]>("list_chat_messages", { spaceId, sessionId }),
  askQuestion: (
    spaceId: string,
    sessionId: string,
    question: string,
    closedBook: boolean
  ) =>
    invoke<ChatMessage>("ask_question", {
      spaceId,
      sessionId,
      question,
      closedBook,
    }),
  saveMessageAsNote: (
    spaceId: string,
    messageId: string,
    title: string,
    content: string
  ) =>
    invoke<Source>("save_message_as_note", {
      spaceId,
      messageId,
      title,
      content,
    }),

  searchSpace: (spaceId: string, query: string) =>
    invoke<SearchHit[]>("search_space", { spaceId, query }),
  rebuildSpaceIndex: (spaceId: string) =>
    invoke<number>("rebuild_space_index", { spaceId }),
  revealInFinder: (path: string) => invoke<void>("reveal_in_finder", { path }),

  toggleQuickDrop: () => invoke<boolean>("toggle_quick_drop"),
  hideQuickDrop: () => invoke<void>("hide_quick_drop"),
  showMainWindow: () => invoke<void>("show_main_window"),

  getExtensionStatus: () =>
    invoke<ExtensionBridgeStatus>("get_extension_status"),
  getExtensionToken: () => invoke<string>("get_extension_token"),
  regenerateExtensionToken: () => invoke<string>("regenerate_extension_token"),
  restartExtensionBridge: () =>
    invoke<ExtensionBridgeStatus>("restart_extension_bridge"),
};
