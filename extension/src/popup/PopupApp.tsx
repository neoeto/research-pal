import { useCallback, useEffect, useState } from "react";
import {
  getConfig,
  parseTagsInput,
  saveConfig,
} from "../shared/storage";
import type {
  BgMessage,
  BridgeResult,
  OfflineQueueItem,
  PageExtractResult,
  SelectionExtractResult,
  SourceSummary,
  Space,
  UrlCheckResult,
} from "../shared/types";

type TabKey = "page" | "clip" | "note";
type ConnState = "checking" | "online" | "no-token" | "unauthorized" | "offline";

function sendBg<T = Record<string, unknown>>(
  msg: BgMessage
): Promise<BridgeResult<T>> {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, (resp) => {
      if (chrome.runtime.lastError) {
        resolve({
          ok: false,
          status: 0,
          error: chrome.runtime.lastError.message,
        });
        return;
      }
      resolve(
        (resp ?? { ok: false, status: 0, error: "无响应" }) as BridgeResult<T>
      );
    });
  });
}

async function queryTabContent<T>(
  tabId: number,
  message: Record<string, unknown>
): Promise<T | null> {
  try {
    return (await chrome.tabs.sendMessage(tabId, message)) as T;
  } catch {
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ["content.js"],
      });
      return (await chrome.tabs.sendMessage(tabId, message)) as T;
    } catch {
      return null;
    }
  }
}

function getHostname(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

export default function PopupApp() {
  const [conn, setConn] = useState<ConnState>("checking");
  const [tokenInput, setTokenInput] = useState("");
  const [spaces, setSpaces] = useState<Space[]>([]);
  const [spaceId, setSpaceId] = useState("");
  const [creatingSpace, setCreatingSpace] = useState(false);
  const [newSpaceName, setNewSpaceName] = useState("");

  const [tab, setTab] = useState<TabKey>("page");
  const [activeTab, setActiveTab] = useState<chrome.tabs.Tab | null>(null);
  const [urlCheck, setUrlCheck] = useState<UrlCheckResult | null>(null);
  const [recentSources, setRecentSources] = useState<SourceSummary[]>([]);
  const [showRecent, setShowRecent] = useState(false);
  const [queue, setQueue] = useState<OfflineQueueItem[]>([]);

  // Page form
  const [pageTitle, setPageTitle] = useState("");
  const [pageTags, setPageTags] = useState("");
  const [pageNote, setPageNote] = useState("");

  // Clip form
  const [clipTitle, setClipTitle] = useState("");
  const [clipText, setClipText] = useState("");
  const [clipMd, setClipMd] = useState("");
  const [clipNote, setClipNote] = useState("");
  const [clipTags, setClipTags] = useState("");
  const [appendToExisting, setAppendToExisting] = useState(true);

  // Note form
  const [noteTitle, setNoteTitle] = useState("");
  const [noteContent, setNoteContent] = useState("");
  const [noteAttachUrl, setNoteAttachUrl] = useState(true);
  const [noteTags, setNoteTags] = useState("");

  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{
    kind: "ok" | "warn" | "err";
    text: string;
    existingId?: string;
  } | null>(null);

  const loadSelectionFromTab = useCallback(async (tabObj: chrome.tabs.Tab | null) => {
    if (!tabObj?.id) return null;
    const sel = await queryTabContent<SelectionExtractResult>(tabObj.id, {
      type: "RP_EXTRACT_SELECTION",
    });
    if (sel && sel.selection.trim()) {
      setClipText(sel.selection);
      setClipMd(sel.selectionMd || sel.selection);
      if (sel.pageTitle) {
        setClipTitle(`摘录 · ${sel.pageTitle.slice(0, 48)}`);
      }
      return sel;
    }
    return null;
  }, []);

  const loadSpaceContext = useCallback(
    async (targetSpaceId: string, tabUrl: string) => {
      if (!targetSpaceId) return;
      const [checkRes, srcRes] = await Promise.all([
        tabUrl && /^https?:\/\//i.test(tabUrl)
          ? sendBg<{ result: UrlCheckResult }>({
              type: "CHECK_URL",
              spaceId: targetSpaceId,
              url: tabUrl,
            })
          : Promise.resolve(null),
        sendBg<{ sources: SourceSummary[] }>({
          type: "LIST_SOURCES",
          spaceId: targetSpaceId,
          limit: 5,
        }),
      ]);
      if (checkRes?.ok && checkRes.data?.result) {
        setUrlCheck(checkRes.data.result);
      } else {
        setUrlCheck(null);
      }
      if (srcRes.ok && srcRes.data?.sources) {
        setRecentSources(srcRes.data.sources);
      }
    },
    []
  );

  const init = useCallback(async () => {
    setConn("checking");
    const [cfg, [curTab], qRes] = await Promise.all([
      getConfig(),
      chrome.tabs.query({ active: true, currentWindow: true }),
      sendBg<{ queue: OfflineQueueItem[] }>({ type: "GET_QUEUE" }),
    ]);

    setQueue(qRes.data?.queue || []);
    setActiveTab(curTab || null);
    setPageTitle(curTab?.title || "");

    // Auto-detect selection and default to clip tab if user selected text before opening popup
    const sel = await loadSelectionFromTab(curTab || null);
    if (sel) {
      setTab("clip");
    }

    const health = await sendBg({ type: "HEALTH_CHECK" });
    if (!health.ok) {
      setConn("offline");
      const spRes = await sendBg<{ spaces: Space[] }>({ type: "LIST_SPACES" });
      if (spRes.data?.spaces) {
        setSpaces(spRes.data.spaces);
        setSpaceId(cfg.defaultSpaceId || spRes.data.spaces[0]?.id || "");
      }
      return;
    }

    if (!cfg.token) {
      setConn("no-token");
      return;
    }

    const spRes = await sendBg<{ spaces: Space[] }>({
      type: "LIST_SPACES",
      force: true,
    });
    if (!spRes.ok) {
      setConn(spRes.status === 401 ? "unauthorized" : "offline");
      return;
    }

    setConn("online");
    const list = spRes.data?.spaces || [];
    setSpaces(list);
    const chosen =
      cfg.defaultSpaceId && list.some((s) => s.id === cfg.defaultSpaceId)
        ? cfg.defaultSpaceId
        : list[0]?.id || "";
    setSpaceId(chosen);
    if (chosen) {
      await loadSpaceContext(chosen, curTab?.url || "");
    }
  }, [loadSelectionFromTab, loadSpaceContext]);

  useEffect(() => {
    void init();
  }, [init]);

  const handleSaveInlineToken = async () => {
    const trimmed = tokenInput.trim();
    if (!trimmed) return;
    await saveConfig({ token: trimmed });
    await sendBg({ type: "CONFIG_UPDATED" });
    setTokenInput("");
    setFeedback(null);
    await init();
  };

  const handleChangeSpace = async (nextId: string) => {
    setSpaceId(nextId);
    setFeedback(null);
    await sendBg({ type: "SET_DEFAULT_SPACE", spaceId: nextId });
    await loadSpaceContext(nextId, activeTab?.url || "");
  };

  const handleCreateSpace = async () => {
    const name = newSpaceName.trim();
    if (!name || busy) return;
    setBusy(true);
    setFeedback(null);
    const res = await sendBg<{ space: Space }>({
      type: "CREATE_SPACE",
      name,
    });
    setBusy(false);
    if (res.ok && res.data?.space) {
      setNewSpaceName("");
      setCreatingSpace(false);
      const listRes = await sendBg<{ spaces: Space[] }>({
        type: "LIST_SPACES",
        force: true,
      });
      if (listRes.data?.spaces) setSpaces(listRes.data.spaces);
      setSpaceId(res.data.space.id);
      await loadSpaceContext(res.data.space.id, activeTab?.url || "");
      setFeedback({ kind: "ok", text: `已创建专题「${res.data.space.name}」` });
    } else {
      setFeedback({ kind: "err", text: res.error || "创建专题失败" });
    }
  };

  const handleSavePage = async (overwriteSourceId?: string) => {
    if (!spaceId || !activeTab?.id || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const extracted = await queryTabContent<PageExtractResult>(activeTab.id, {
        type: "RP_EXTRACT_PAGE",
      });
      if (!extracted || !extracted.ok) {
        setFeedback({
          kind: "warn",
          text:
            extracted?.error ||
            "当前页面不支持采集（如 Chrome 设置页 / 扩展商店）",
        });
        return;
      }

      const res = await sendBg<{ source: SourceSummary }>({
        type: "INGEST_PAGE",
        allowQueue: true,
        payload: {
          spaceId,
          url: extracted.url,
          title: pageTitle.trim() || extracted.title,
          html: extracted.html,
          text: extracted.text,
          tags: parseTagsInput(pageTags),
          note: pageNote.trim() || undefined,
          overwriteSourceId,
        },
      });
      if (res.ok) {
        setPageNote("");
        setPageTags("");
        setFeedback({
          kind: "ok",
          text: overwriteSourceId
            ? `已覆盖更新快照：[${res.data?.source?.seqNum ?? ""}]`
            : `已收录网页快照：[${res.data?.source?.seqNum ?? ""}]`,
        });
        await loadSpaceContext(spaceId, activeTab.url || "");
        const listRes = await sendBg<{ spaces: Space[] }>({ type: "LIST_SPACES" });
        if (listRes.data?.spaces) setSpaces(listRes.data.spaces);
      } else if (res.status === 409 && res.existing) {
        setFeedback({
          kind: "warn",
          text: `该网页已收录于 [${res.existing.seqNum}] ${res.existing.title}`,
          existingId: res.existing.id,
        });
      } else if (res.queued) {
        const qRes = await sendBg<{ queue: OfflineQueueItem[] }>({ type: "GET_QUEUE" });
        setQueue(qRes.data?.queue || []);
        setFeedback({ kind: "warn", text: "桌面端未启动，已暂存到待同步队列" });
      } else {
        setFeedback({ kind: "err", text: res.error || "收录失败" });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSaveClip = async () => {
    const body = (clipMd || clipText).trim();
    if (!spaceId || !body || busy) return;
    setBusy(true);
    setFeedback(null);
    const firstExistingClip = urlCheck?.clips?.[0] || null;
    const targetAppend =
      appendToExisting && firstExistingClip ? firstExistingClip.id : undefined;

    const res = await sendBg<{ source: SourceSummary; appended: boolean }>({
      type: "INGEST_CLIP",
      allowQueue: true,
      payload: {
        spaceId,
        url: activeTab?.url || "",
        pageTitle: activeTab?.title || "",
        title: clipTitle.trim() || undefined,
        selection: clipText.trim() || body,
        selectionMd: body,
        note: clipNote.trim() || undefined,
        tags: parseTagsInput(clipTags),
        appendToSourceId: targetAppend,
      },
    });
    setBusy(false);

    if (res.ok) {
      setClipNote("");
      setClipTags("");
      setFeedback({
        kind: "ok",
        text: targetAppend
          ? `已追加到已有摘录 [${res.data?.source?.seqNum ?? ""}]`
          : `已收录摘录 [${res.data?.source?.seqNum ?? ""}]`,
      });
      await loadSpaceContext(spaceId, activeTab?.url || "");
      const listRes = await sendBg<{ spaces: Space[] }>({ type: "LIST_SPACES" });
      if (listRes.data?.spaces) setSpaces(listRes.data.spaces);
    } else if (res.queued) {
      const qRes = await sendBg<{ queue: OfflineQueueItem[] }>({ type: "GET_QUEUE" });
      setQueue(qRes.data?.queue || []);
      setFeedback({ kind: "warn", text: "桌面端未启动，摘录已暂存待同步队列" });
    } else {
      setFeedback({ kind: "err", text: res.error || "摘录失败" });
    }
  };

  const handleSaveNote = async () => {
    if (!spaceId || !noteContent.trim() || busy) return;
    setBusy(true);
    setFeedback(null);
    const attachUrl =
      noteAttachUrl && activeTab?.url && /^https?:\/\//i.test(activeTab.url)
        ? activeTab.url
        : undefined;
    const res = await sendBg<{ source: SourceSummary }>({
      type: "INGEST_NOTE",
      allowQueue: true,
      payload: {
        spaceId,
        title: noteTitle.trim() || undefined,
        content: noteContent.trim(),
        url: attachUrl,
        tags: parseTagsInput(noteTags),
      },
    });
    setBusy(false);

    if (res.ok) {
      setNoteTitle("");
      setNoteContent("");
      setNoteTags("");
      setFeedback({
        kind: "ok",
        text: `已保存速记 [${res.data?.source?.seqNum ?? ""}]`,
      });
      await loadSpaceContext(spaceId, activeTab?.url || "");
    } else if (res.queued) {
      const qRes = await sendBg<{ queue: OfflineQueueItem[] }>({ type: "GET_QUEUE" });
      setQueue(qRes.data?.queue || []);
      setFeedback({ kind: "warn", text: "桌面端未启动，速记已暂存待同步队列" });
    } else {
      setFeedback({ kind: "err", text: res.error || "保存失败" });
    }
  };

  const handleSyncQueue = async () => {
    if (busy) return;
    setBusy(true);
    const res = await sendBg<{
      synced: number;
      failed: number;
      remaining: OfflineQueueItem[];
    }>({ type: "SYNC_QUEUE" });
    setBusy(false);
    setQueue(res.data?.remaining || []);
    if (res.ok && res.data) {
      setFeedback({
        kind: res.data.failed > 0 ? "warn" : "ok",
        text:
          res.data.failed > 0
            ? `已同步 ${res.data.synced} 条，仍有 ${res.data.failed} 条失败`
            : `已全部同步 ${res.data.synced} 条资料`,
      });
      if (spaceId) await loadSpaceContext(spaceId, activeTab?.url || "");
    }
  };

  const statusMeta = {
    checking: { color: "var(--rp-text-muted)", label: "检测中..." },
    online: { color: "#2E8A4A", label: "桌面端已连接" },
    "no-token": { color: "#B87A14", label: "待配对令牌" },
    unauthorized: { color: "#B03A2E", label: "令牌无效" },
    offline: { color: "#B03A2E", label: "桌面端未启动" },
  }[conn];

  const isWebTab = Boolean(activeTab?.url && /^https?:\/\//i.test(activeTab.url));
  const existingSnapshot = urlCheck?.snapshot || null;
  const existingClip = urlCheck?.clips?.[0] || null;

  return (
    <div
      className="w-[372px] min-h-[340px] max-h-[580px] flex flex-col"
      style={{ background: "var(--rp-canvas)", color: "var(--rp-text)" }}
    >
      {/* Header */}
      <header
        className="h-11 px-3.5 border-b flex items-center justify-between shrink-0"
        style={{
          background: "var(--rp-chrome)",
          borderColor: "var(--rp-border)",
        }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <div
            className="w-5 h-5 rounded-[5px] flex items-center justify-center shrink-0"
            style={{
              background: "var(--rp-accent)",
              color: "var(--rp-accent-fg)",
            }}
          >
            <svg width="11" height="11" viewBox="0 0 16 16" fill="none">
              <path
                d="M3 2.5h6.5L13 6v7.5a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1Z"
                stroke="currentColor"
                strokeWidth="1.6"
              />
              <path
                d="M5 7.5h6M5 10.5h4"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>
          </div>
          <span className="text-[12.5px] font-semibold truncate">research-pal</span>
          <span
            className="inline-flex items-center gap-1 text-[10.5px] px-1.5 py-0.5 rounded-full shrink-0"
            style={{
              background: "var(--rp-surface)",
              color: "var(--rp-text-secondary)",
              border: "1px solid var(--rp-border)",
            }}
          >
            <span
              className="w-1.5 h-1.5 rounded-full"
              style={{ background: statusMeta.color }}
            />
            {statusMeta.label}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            title="打开桌面端主窗口"
            onClick={() => void sendBg({ type: "SHOW_WINDOW", spaceId })}
            className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-[var(--rp-hover)] cursor-pointer"
            style={{ color: "var(--rp-text-secondary)" }}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
              <path
                d="M9 3h4v4M13 3L7 9M6.5 3.5H4A1.5 1.5 0 0 0 2.5 5v7A1.5 1.5 0 0 0 4 13.5h7A1.5 1.5 0 0 0 12.5 12V9.5"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
          <button
            type="button"
            title="插件设置"
            onClick={() => chrome.runtime.openOptionsPage()}
            className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-[var(--rp-hover)] cursor-pointer"
            style={{ color: "var(--rp-text-secondary)" }}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
              <circle cx="8" cy="8" r="2.2" stroke="currentColor" strokeWidth="1.4" />
              <path
                d="M8 2v1.3M8 12.7V14M2 8h1.3M12.7 8H14M3.76 3.76l.92.92M11.32 11.32l.92.92M12.24 3.76l-.92.92M4.68 11.32l-.92.92"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>
      </header>

      {/* Body */}
      <div className="p-3.5 space-y-3 rp-scroll flex-1">
        {/* Pairing prompt when token missing or invalid */}
        {(conn === "no-token" || conn === "unauthorized") && (
          <div
            className="rounded-xl border p-3 space-y-2"
            style={{
              background: "var(--rp-warn-bg)",
              borderColor: "var(--rp-warn-border)",
              color: "var(--rp-warn-fg)",
            }}
          >
            <div className="text-[12px] font-semibold">
              {conn === "no-token" ? "首次使用请完成配对" : "配对令牌已失效"}
            </div>
            <div className="text-[11px] opacity-90">
              在桌面端打开「设置 → 浏览器插件」，复制配对令牌并粘贴到下方：
            </div>
            <div className="flex gap-1.5">
              <input
                type="password"
                value={tokenInput}
                onChange={(e) => setTokenInput(e.target.value)}
                placeholder="粘贴 Bearer Token..."
                className="flex-1 min-w-0 h-8 px-2.5 rounded-md border text-[11.5px] font-mono-ed outline-none"
                style={{
                  background: "var(--rp-surface)",
                  borderColor: "var(--rp-border-strong)",
                  color: "var(--rp-text)",
                }}
              />
              <button
                type="button"
                onClick={handleSaveInlineToken}
                className="h-8 px-3 rounded-md text-[11.5px] font-medium cursor-pointer shrink-0"
                style={{
                  background: "var(--rp-accent)",
                  color: "var(--rp-accent-fg)",
                }}
              >
                配对
              </button>
            </div>
          </div>
        )}

        {/* Target Space Selector */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span
              className="text-[11px] font-medium"
              style={{ color: "var(--rp-text-muted)" }}
            >
              收入专题
            </span>
            {conn === "online" && (
              <button
                type="button"
                onClick={() => setCreatingSpace((v) => !v)}
                className="text-[11px] cursor-pointer hover:underline"
                style={{ color: "var(--rp-text-secondary)" }}
              >
                {creatingSpace ? "取消新建" : "+ 新建专题"}
              </button>
            )}
          </div>
          {creatingSpace ? (
            <div className="flex gap-1.5">
              <input
                autoFocus
                value={newSpaceName}
                onChange={(e) => setNewSpaceName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleCreateSpace();
                }}
                placeholder="新专题名称，例如：Agent 调研"
                className="flex-1 h-8 px-2.5 rounded-md border text-[12px] outline-none"
                style={{
                  background: "var(--rp-surface)",
                  borderColor: "var(--rp-border-strong)",
                  color: "var(--rp-text)",
                }}
              />
              <button
                type="button"
                disabled={busy || !newSpaceName.trim()}
                onClick={handleCreateSpace}
                className="h-8 px-3 rounded-md text-[12px] font-medium disabled:opacity-50 cursor-pointer"
                style={{
                  background: "var(--rp-accent)",
                  color: "var(--rp-accent-fg)",
                }}
              >
                创建
              </button>
            </div>
          ) : (
            <select
              value={spaceId}
              onChange={(e) => void handleChangeSpace(e.target.value)}
              className="w-full h-8 px-2.5 rounded-md border text-[12.5px] outline-none"
              style={{
                background: "var(--rp-surface)",
                borderColor: "var(--rp-border-strong)",
                color: "var(--rp-text)",
              }}
            >
              {spaces.length === 0 ? (
                <option value="">暂无可用专题</option>
              ) : (
                spaces.map((sp) => (
                  <option key={sp.id} value={sp.id}>
                    {sp.name}（{sp.sourceCount} 篇）
                  </option>
                ))
              )}
            </select>
          )}
        </div>

        {/* Already-saved indicator */}
        {(existingSnapshot || existingClip) && (
          <div
            className="rounded-lg border px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px]"
            style={{
              background: "var(--rp-info-bg)",
              borderColor: "var(--rp-info-border)",
              color: "var(--rp-info-fg)",
            }}
          >
            <span className="truncate">
              {existingSnapshot
                ? `当前页已收录快照 [${existingSnapshot.seqNum}]`
                : `当前页已有 ${urlCheck?.clips.length} 条摘录`}
            </span>
            <button
              type="button"
              onClick={() =>
                void sendBg({
                  type: "SHOW_WINDOW",
                  spaceId,
                  sourceId: existingSnapshot?.id || existingClip?.id,
                })
              }
              className="font-medium underline shrink-0 cursor-pointer"
            >
              查看
            </button>
          </div>
        )}

        {/* Tabs */}
        <div
          className="grid grid-cols-3 gap-1 p-0.5 rounded-lg border"
          style={{
            background: "var(--rp-surface-subtle)",
            borderColor: "var(--rp-border)",
          }}
        >
          {(
            [
              ["page", "整个网页"],
              ["clip", "选中摘录"],
              ["note", "速记"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setTab(key);
                setFeedback(null);
              }}
              className="h-7 rounded-md text-[12px] font-medium transition-colors cursor-pointer"
              style={{
                background: tab === key ? "var(--rp-surface)" : "transparent",
                color:
                  tab === key ? "var(--rp-text)" : "var(--rp-text-secondary)",
                boxShadow:
                  tab === key ? "0 1px 2px rgba(0,0,0,0.06)" : "none",
              }}
            >
              {label}
              {key === "clip" && clipText.trim().length > 0 && (
                <span
                  className="ml-1 inline-block w-1.5 h-1.5 rounded-full align-middle"
                  style={{ background: "#2E8A4A" }}
                />
              )}
            </button>
          ))}
        </div>

        {/* Tab: Full Page */}
        {tab === "page" && (
          <div className="space-y-2.5">
            <div
              className="rounded-lg border px-2.5 py-2 space-y-0.5"
              style={{
                background: "var(--rp-surface)",
                borderColor: "var(--rp-border)",
              }}
            >
              <div className="text-[11px] font-mono-ed truncate" style={{ color: "var(--rp-text-muted)" }}>
                {isWebTab ? getHostname(activeTab?.url || "") : "非标准网页（可能无法采集）"}
              </div>
              <div className="text-[12px] truncate" style={{ color: "var(--rp-text-secondary)" }}>
                {activeTab?.url || ""}
              </div>
            </div>

            <input
              value={pageTitle}
              onChange={(e) => setPageTitle(e.target.value)}
              placeholder="网页标题（默认自动提取）"
              className="w-full h-8 px-2.5 rounded-md border text-[12px] outline-none"
              style={{
                background: "var(--rp-surface)",
                borderColor: "var(--rp-border)",
                color: "var(--rp-text)",
              }}
            />
            <input
              value={pageTags}
              onChange={(e) => setPageTags(e.target.value)}
              placeholder="可选标签（逗号或空格分隔）"
              className="w-full h-8 px-2.5 rounded-md border text-[12px] outline-none"
              style={{
                background: "var(--rp-surface)",
                borderColor: "var(--rp-border)",
                color: "var(--rp-text)",
              }}
            />
            <textarea
              rows={2}
              value={pageNote}
              onChange={(e) => setPageNote(e.target.value)}
              placeholder="可选：收录备注..."
              className="w-full px-2.5 py-1.5 rounded-md border text-[12px] outline-none resize-none"
              style={{
                background: "var(--rp-surface)",
                borderColor: "var(--rp-border)",
                color: "var(--rp-text)",
              }}
            />

            <button
              type="button"
              disabled={busy || !spaceId || !isWebTab}
              onClick={() =>
                void handleSavePage(existingSnapshot ? existingSnapshot.id : undefined)
              }
              className="w-full h-9 rounded-lg text-[12.5px] font-medium disabled:opacity-45 cursor-pointer"
              style={{
                background: "var(--rp-accent)",
                color: "var(--rp-accent-fg)",
              }}
            >
              {busy
                ? "正在采集并建立索引..."
                : existingSnapshot
                ? `覆盖更新快照 [${existingSnapshot.seqNum}]`
                : "收录整个网页（含登录态渲染内容）"}
            </button>
          </div>
        )}

        {/* Tab: Selection Clip */}
        {tab === "clip" && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <input
                value={clipTitle}
                onChange={(e) => setClipTitle(e.target.value)}
                placeholder="摘录标题（默认取网页标题）"
                className="flex-1 h-8 px-2.5 rounded-md border text-[12px] outline-none"
                style={{
                  background: "var(--rp-surface)",
                  borderColor: "var(--rp-border)",
                  color: "var(--rp-text)",
                }}
              />
              <button
                type="button"
                onClick={() => void loadSelectionFromTab(activeTab)}
                className="ml-1.5 h-8 px-2 rounded-md border text-[11px] shrink-0 cursor-pointer hover:bg-[var(--rp-hover)]"
                style={{
                  borderColor: "var(--rp-border)",
                  color: "var(--rp-text-secondary)",
                }}
              >
                读取选区
              </button>
            </div>

            <textarea
              rows={4}
              value={clipMd || clipText}
              onChange={(e) => {
                setClipMd(e.target.value);
                setClipText(e.target.value);
              }}
              placeholder="先在网页中选中文字再打开弹窗，或直接粘贴要摘录的片段..."
              className="w-full px-2.5 py-2 rounded-md border text-[12px] outline-none resize-y"
              style={{
                background: "var(--rp-surface)",
                borderColor: "var(--rp-border)",
                color: "var(--rp-text)",
              }}
            />

            {existingClip && (
              <label
                className="flex items-center gap-2 text-[11.5px] cursor-pointer"
                style={{ color: "var(--rp-text)" }}
              >
                <input
                  type="checkbox"
                  checked={appendToExisting}
                  onChange={(e) => setAppendToExisting(e.target.checked)}
                />
                <span className="truncate">
                  追加到已有摘录 [{existingClip.seqNum}] {existingClip.title}
                </span>
              </label>
            )}

            <input
              value={clipNote}
              onChange={(e) => setClipNote(e.target.value)}
              placeholder="可选：摘录备注"
              className="w-full h-8 px-2.5 rounded-md border text-[12px] outline-none"
              style={{
                background: "var(--rp-surface)",
                borderColor: "var(--rp-border)",
                color: "var(--rp-text)",
              }}
            />
            <input
              value={clipTags}
              onChange={(e) => setClipTags(e.target.value)}
              placeholder="可选标签（自动附带「网页摘录」）"
              className="w-full h-8 px-2.5 rounded-md border text-[12px] outline-none"
              style={{
                background: "var(--rp-surface)",
                borderColor: "var(--rp-border)",
                color: "var(--rp-text)",
              }}
            />

            <button
              type="button"
              disabled={busy || !spaceId || !(clipMd || clipText).trim()}
              onClick={() => void handleSaveClip()}
              className="w-full h-9 rounded-lg text-[12.5px] font-medium disabled:opacity-45 cursor-pointer"
              style={{
                background: "var(--rp-accent)",
                color: "var(--rp-accent-fg)",
              }}
            >
              {busy
                ? "收录中..."
                : existingClip && appendToExisting
                ? "追加到已有摘录笔记"
                : "添加摘录到专题"}
            </button>
          </div>
        )}

        {/* Tab: Quick Note */}
        {tab === "note" && (
          <div className="space-y-2.5">
            <input
              value={noteTitle}
              onChange={(e) => setNoteTitle(e.target.value)}
              placeholder="标题（可选，留空取首行）"
              className="w-full h-8 px-2.5 rounded-md border text-[12px] outline-none"
              style={{
                background: "var(--rp-surface)",
                borderColor: "var(--rp-border)",
                color: "var(--rp-text)",
              }}
            />
            <textarea
              rows={4}
              value={noteContent}
              onChange={(e) => setNoteContent(e.target.value)}
              placeholder="记录一条想法、待办或临时笔记（支持 Markdown）..."
              className="w-full px-2.5 py-2 rounded-md border text-[12px] outline-none resize-y"
              style={{
                background: "var(--rp-surface)",
                borderColor: "var(--rp-border)",
                color: "var(--rp-text)",
              }}
            />
            {isWebTab && (
              <label
                className="flex items-center gap-2 text-[11.5px] cursor-pointer"
                style={{ color: "var(--rp-text-secondary)" }}
              >
                <input
                  type="checkbox"
                  checked={noteAttachUrl}
                  onChange={(e) => setNoteAttachUrl(e.target.checked)}
                />
                <span className="truncate">
                  附带当前网页链接（{getHostname(activeTab?.url || "")}）
                </span>
              </label>
            )}
            <input
              value={noteTags}
              onChange={(e) => setNoteTags(e.target.value)}
              placeholder="可选标签（逗号或空格分隔）"
              className="w-full h-8 px-2.5 rounded-md border text-[12px] outline-none"
              style={{
                background: "var(--rp-surface)",
                borderColor: "var(--rp-border)",
                color: "var(--rp-text)",
              }}
            />
            <button
              type="button"
              disabled={busy || !spaceId || !noteContent.trim()}
              onClick={() => void handleSaveNote()}
              className="w-full h-9 rounded-lg text-[12.5px] font-medium disabled:opacity-45 cursor-pointer"
              style={{
                background: "var(--rp-accent)",
                color: "var(--rp-accent-fg)",
              }}
            >
              {busy ? "保存中..." : "保存速记到专题"}
            </button>
          </div>
        )}

        {/* Feedback */}
        {feedback && (
          <div
            className="rounded-lg border px-2.5 py-2 text-[11.5px] flex items-center justify-between gap-2"
            style={{
              background:
                feedback.kind === "ok"
                  ? "var(--rp-ok-bg)"
                  : feedback.kind === "warn"
                  ? "var(--rp-warn-bg)"
                  : "var(--rp-danger-bg)",
              borderColor:
                feedback.kind === "ok"
                  ? "var(--rp-ok-border)"
                  : feedback.kind === "warn"
                  ? "var(--rp-warn-border)"
                  : "var(--rp-danger-border)",
              color:
                feedback.kind === "ok"
                  ? "var(--rp-ok-fg)"
                  : feedback.kind === "warn"
                  ? "var(--rp-warn-fg)"
                  : "var(--rp-danger-fg)",
            }}
          >
            <span className="truncate">{feedback.text}</span>
            {feedback.existingId && (
              <button
                type="button"
                onClick={() => void handleSavePage(feedback.existingId)}
                className="font-semibold underline shrink-0 cursor-pointer"
              >
                覆盖更新
              </button>
            )}
          </div>
        )}

        {/* Offline queue banner */}
        {queue.length > 0 && (
          <div
            className="rounded-lg border px-2.5 py-2 flex items-center justify-between gap-2 text-[11.5px]"
            style={{
              background: "var(--rp-warn-bg)",
              borderColor: "var(--rp-warn-border)",
              color: "var(--rp-warn-fg)",
            }}
          >
            <span>离线待同步队列：{queue.length} 条</span>
            <button
              type="button"
              disabled={busy || conn !== "online"}
              onClick={() => void handleSyncQueue()}
              className="px-2 py-0.5 rounded text-[11px] font-medium disabled:opacity-50 cursor-pointer"
              style={{
                background: "var(--rp-accent)",
                color: "var(--rp-accent-fg)",
              }}
            >
              立即同步
            </button>
          </div>
        )}

        {/* Recent sources toggle */}
        {recentSources.length > 0 && (
          <div
            className="pt-2 border-t"
            style={{ borderColor: "var(--rp-border)" }}
          >
            <button
              type="button"
              onClick={() => setShowRecent((v) => !v)}
              className="w-full flex items-center justify-between text-[11px] font-medium cursor-pointer"
              style={{ color: "var(--rp-text-muted)" }}
            >
              <span>最近收录（{recentSources.length}）</span>
              <span>{showRecent ? "收起" : "展开"}</span>
            </button>
            {showRecent && (
              <div className="mt-1.5 space-y-1">
                {recentSources.map((src) => (
                  <button
                    key={src.id}
                    type="button"
                    onClick={() =>
                      void sendBg({
                        type: "SHOW_WINDOW",
                        spaceId,
                        sourceId: src.id,
                      })
                    }
                    className="w-full text-left px-2 py-1.5 rounded-md hover:bg-[var(--rp-hover)] flex items-center gap-2 cursor-pointer"
                  >
                    <span
                      className="font-mono-ed text-[10px] px-1 py-0.5 rounded shrink-0"
                      style={{
                        background: "var(--rp-cite-bg)",
                        color: "var(--rp-cite-fg)",
                      }}
                    >
                      {src.seqNum}
                    </span>
                    <span
                      className="text-[11.5px] truncate flex-1"
                      style={{ color: "var(--rp-text)" }}
                    >
                      {src.title}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
