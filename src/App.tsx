import React, { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { api } from "./api";
import { applyAppearanceClasses, resolveBackgroundStyle } from "./appearance";
import { extractPdfPagesFromBase64 } from "./lib/pdfExtract";
import { AddSourceModal } from "./components/AddSourceModal";
import { CenterPane } from "./components/CenterPane";
import { ChatPane } from "./components/ChatPane";
import { SearchModal } from "./components/SearchModal";
import { SettingsModal } from "./components/SettingsModal";
import { SourcesPane } from "./components/SourcesPane";
import { Titlebar } from "./components/Titlebar";
import { BrowserDrawer } from "./components/BrowserDrawer";
import type {
  AppSettings,
  BrowserWindowStatus,
  ChatMessage,
  ChatSession,
  Citation,
  ExtensionIngestedEvent,
  JumpTarget,
  SearchHit,
  Source,
  SourceDetail,
  Space,
  SynthesisDoc,
} from "./types";

const DEFAULT_LEFT_PANE_WIDTH = 272;
const DEFAULT_RIGHT_PANE_WIDTH = 368;
const MIN_LEFT_PANE_WIDTH = 200;
const MIN_RIGHT_PANE_WIDTH = 260;
const MIN_CENTER_PANE_WIDTH = 320;
const PANE_WIDTHS_STORAGE_KEY = "rp.paneWidths";

function loadSavedPaneWidths(): { left: number; right: number } {
  try {
    const raw = window.localStorage.getItem(PANE_WIDTHS_STORAGE_KEY);
    if (!raw) {
      return { left: DEFAULT_LEFT_PANE_WIDTH, right: DEFAULT_RIGHT_PANE_WIDTH };
    }
    const parsed = JSON.parse(raw) as { left?: unknown; right?: unknown };
    const left =
      typeof parsed.left === "number" && Number.isFinite(parsed.left)
        ? Math.max(MIN_LEFT_PANE_WIDTH, Math.round(parsed.left))
        : DEFAULT_LEFT_PANE_WIDTH;
    const right =
      typeof parsed.right === "number" && Number.isFinite(parsed.right)
        ? Math.max(MIN_RIGHT_PANE_WIDTH, Math.round(parsed.right))
        : DEFAULT_RIGHT_PANE_WIDTH;
    return { left, right };
  } catch {
    return { left: DEFAULT_LEFT_PANE_WIDTH, right: DEFAULT_RIGHT_PANE_WIDTH };
  }
}

export default function App() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [spaces, setSpaces] = useState<Space[]>([]);
  const [activeSpaceId, setActiveSpaceId] = useState<string | null>(null);
  const [sources, setSources] = useState<Source[]>([]);
  const [synthesis, setSynthesis] = useState<SynthesisDoc | null>(null);
  const [centerTab, setCenterTab] = useState<"overview" | "matrix" | "reader">(
    "overview"
  );
  const [activeSourceDetail, setActiveSourceDetail] =
    useState<SourceDetail | null>(null);
  const [jumpTarget, setJumpTarget] = useState<JumpTarget | null>(null);

  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [closedBook, setClosedBook] = useState(true);
  const [asking, setAsking] = useState(false);

  const [refreshingSynthesis, setRefreshingSynthesis] = useState(false);
  const [autoSyncLabel, setAutoSyncLabel] = useState<string | null>(
    "已自动归纳"
  );
  const [generatingConflicts, setGeneratingConflicts] = useState(false);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const syncTimerRef = useRef<number | null>(null);
  const activeSpaceIdRef = useRef<string | null>(null);
  activeSpaceIdRef.current = activeSpaceId;

  const [browserStatus, setBrowserStatus] = useState<BrowserWindowStatus>({
    open: false,
    detached: false,
    url: "",
    title: "",
  });
  const [capturingBrowser, setCapturingBrowser] = useState(false);

  const [showAddSource, setShowAddSource] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [leftSidebarOpen, setLeftSidebarOpen] = useState(true);
  const [rightSidebarOpen, setRightSidebarOpen] = useState(true);
  const [rightSidebarMaximized, setRightSidebarMaximized] = useState(false);
  const [paneAnimating, setPaneAnimating] = useState(false);
  const hasMountedLayoutRef = useRef(false);
  const [paneWidths, setPaneWidths] = useState(loadSavedPaneWidths);
  const [draggingPane, setDraggingPane] = useState<"left" | "right" | null>(
    null
  );
  const workbenchRef = useRef<HTMLElement>(null);
  const paneWidthsRef = useRef(paneWidths);
  paneWidthsRef.current = paneWidths;
  const [settingsModal, setSettingsModal] = useState<{
    open: boolean;
    tab: "appearance" | "models" | "extension";
  }>({ open: false, tab: "appearance" });
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2800);
  }, []);

  const activeSpace = spaces.find((s) => s.id === activeSpaceId) ?? null;

  const loadSpaceData = useCallback(async (spaceId: string) => {
    const [srcs, synth, sess] = await Promise.all([
      api.listSources(spaceId),
      api.getSynthesis(spaceId),
      api.listChatSessions(spaceId),
    ]);
    setSources(srcs);
    setSynthesis(synth);
    setSessions(sess);
    if (sess.length > 0) {
      setActiveSessionId(sess[0].id);
      const msgs = await api.listChatMessages(spaceId, sess[0].id);
      setMessages(msgs);
    } else {
      setActiveSessionId(null);
      setMessages([]);
    }
    setActiveSourceDetail(null);
    setJumpTarget(null);
    setCenterTab("overview");
  }, []);

  // Initial load
  useEffect(() => {
    (async () => {
      const [st, sps] = await Promise.all([
        api.getSettings(),
        api.listSpaces(),
      ]);
      setSettings(st);
      applyAppearanceClasses(st.appearance);
      setSpaces(sps);
      if (sps.length > 0) {
        setActiveSpaceId(sps[0].id);
        await loadSpaceData(sps[0].id);
      }
    })().catch((e) => showToast(`初始化失败: ${e}`));
  }, [loadSpaceData, showToast]);

  useEffect(() => {
    const subscription = listen("backup-restored", () => window.location.reload());
    return () => { void subscription.then(unlisten => unlisten()); };
  }, []);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setShowSearch((v) => !v);
      }
      if (e.key === "Escape" && !e.defaultPrevented) {
        if (showSearch) {
          setShowSearch(false);
          return;
        }
        if (settingsModal.open) {
          setSettingsModal((s) => ({ ...s, open: false }));
          return;
        }
        if (!showAddSource && rightSidebarMaximized) {
          setRightSidebarMaximized(false);
          return;
        }
        // AddSourceModal handles its own Escape hierarchy (search -> unmaximize -> discard guard -> close)
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [rightSidebarMaximized, settingsModal.open, showAddSource, showSearch]);

  // Track macOS fullscreen state so overlay titlebar traffic-light inset collapses cleanly
  useEffect(() => {
    const win = getCurrentWindow();
    let disposed = false;
    let unlisten: (() => void) | null = null;
    const syncFullscreen = () => {
      win
        .isFullscreen()
        .then((fs) => {
          if (!disposed) {
            document.documentElement.classList.toggle("is-fullscreen", fs);
          }
        })
        .catch(() => {});
    };
    syncFullscreen();
    win
      .onResized(() => {
        syncFullscreen();
      })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  // The browser can also be opened from Quick Drop, outside this React tree.
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    listen<BrowserWindowStatus>("browser-status-changed", (event) => {
      if (!disposed) setBrowserStatus(event.payload);
    }).then(async (fn) => {
      if (disposed) { fn(); return; }
      unlisten = fn;
      const status = await api.browserStatus();
      if (!disposed) setBrowserStatus(status);
    }).catch(() => {});
    return () => { disposed = true; unlisten?.(); };
  }, []);

  // Poll page URL/title and detect closing a detached native window.
  useEffect(() => {
    if (!browserStatus.open) return;
    let disposed = false;
    const id = setInterval(async () => {
      try {
        const st = await api.browserStatus();
        if (!disposed) setBrowserStatus(st);
      } catch { /* Keep the current page during transient IPC failures. */ }
    }, 1500);
    return () => { disposed = true; clearInterval(id); };
  }, [browserStatus.open, browserStatus.detached]);

  // Debounced background auto-synthesis (protects locked sections!)
  const scheduleAutoSynthesis = useCallback((spaceId: string) => {
    if (syncTimerRef.current) {
      window.clearTimeout(syncTimerRef.current);
    }
    setAutoSyncLabel("待自动归纳...");
    syncTimerRef.current = window.setTimeout(async () => {
      if (activeSpaceIdRef.current !== spaceId) return;
      setRefreshingSynthesis(true);
      setAutoSyncLabel("正在增量整理...");
      try {
        const updated = await api.refreshSynthesis(spaceId);
        if (activeSpaceIdRef.current === spaceId) {
          setSynthesis(updated);
          setAutoSyncLabel("已自动归纳");
        }
      } catch {
        setAutoSyncLabel("自动同步稍后重试");
      } finally {
        setRefreshingSynthesis(false);
      }
    }, 2400);
  }, []);

  // Cross-window live refresh when Quick Drop or Browser adds/removes sources
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    listen<string>("sources-updated", async (ev) => {
      const targetSpace = ev.payload;
      setSpaces(await api.listSpaces());
      if (activeSpaceIdRef.current === targetSpace) {
        const nextSources = await api.listSources(targetSpace);
        setSources(nextSources);
        scheduleAutoSynthesis(targetSpace);
      }
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      unlisten?.();
      if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current);
    };
  }, [scheduleAutoSynthesis]);

  // Toast & jump events emitted by the Chrome extension HTTP bridge
  useEffect(() => {
    const unlisteners: Array<() => void> = [];
    listen<ExtensionIngestedEvent>("extension-ingested", (ev) => {
      const { title, kind } = ev.payload;
      const labelMap: Record<string, string> = {
        clip: "摘录",
        append: "追加摘录",
        page: "网页快照",
        url: "链接快照",
        note: "速记",
      };
      const kindLabel = labelMap[kind] || "资料";
      showToast(`已从 Chrome 收录${kindLabel}：「${title}」`);
    }).then((fn) => unlisteners.push(fn));

    listen<{ spaceId?: string | null; sourceId?: string | null }>(
      "extension-open-source",
      async (ev) => {
        const { spaceId, sourceId } = ev.payload;
        if (spaceId && spaceId !== activeSpaceIdRef.current) {
          setActiveSpaceId(spaceId);
          await loadSpaceData(spaceId);
        }
        if (spaceId && sourceId) {
          try {
            const detail = await api.getSourceDetail(spaceId, sourceId);
            setActiveSourceDetail(detail);
            setCenterTab("reader");
            setRightSidebarMaximized(false);
            setJumpTarget(null);
          } catch {
            // ignore if source missing
          }
        }
      }
    ).then((fn) => unlisteners.push(fn));

    return () => {
      unlisteners.forEach((fn) => fn());
    };
  }, [loadSpaceData, showToast]);

  // Native Finder drag-and-drop directly onto main window
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    getCurrentWindow()
      .onDragDropEvent(async (event) => {
        if (event.payload.type === "over" || event.payload.type === "enter") {
          setIsDraggingFiles(true);
        } else if (event.payload.type === "leave") {
          setIsDraggingFiles(false);
        } else if (event.payload.type === "drop") {
          setIsDraggingFiles(false);
          const sid = activeSpaceIdRef.current;
          const paths = event.payload.paths || [];
          if (!sid || paths.length === 0) return;

          const supported = paths.filter((p) =>
            /\.(pdf|docx|md|markdown|txt|csv)$/i.test(p)
          );
          if (supported.length === 0) {
            showToast("暂仅支持拖入 PDF / DOCX / Markdown / TXT / CSV");
            return;
          }
          showToast(`正在收录 ${supported.length} 个文件...`);
          let added = 0;
          for (const filePath of supported) {
            try {
              let pdfPages: Array<[number, string]> | undefined;
              if (filePath.toLowerCase().endsWith(".pdf")) {
                const b64 = await api.readFileBase64(filePath);
                pdfPages = await extractPdfPagesFromBase64(b64);
              }
              await api.importLocalFile(sid, filePath, pdfPages);
              added++;
            } catch (e) {
              showToast(String(e).replace(/^DUPLICATE:\s*/, ""));
            }
          }
          if (added > 0) {
            showToast(`已拖入并收录 ${added} 个文件，稍后自动增量归纳`);
          }
        }
      })
      .then((fn) => {
        unlisten = fn;
      });
    return () => {
      unlisten?.();
    };
  }, [showToast]);

  const handleAppearanceChange = async (
    nextAppearance: AppSettings["appearance"]
  ) => {
    if (!settings) return;
    const next = { ...settings, appearance: nextAppearance };
    setSettings(next);
    applyAppearanceClasses(nextAppearance);
    try {
      await api.saveSettings(next);
    } catch {
      // ignore rapid slider writes
    }
  };

  const handleSaveSettings = async (
    next: AppSettings,
    chatApiKey?: string,
    embeddingApiKey?: string
  ) => {
    const saved = await api.saveSettings(next, chatApiKey, embeddingApiKey);
    setSettings(saved);
    applyAppearanceClasses(saved.appearance);
    showToast("模型与存储配置已保存（Key 已安全写入 macOS Keychain）");
  };

  const handleSelectSpace = async (spaceId: string) => {
    setActiveSpaceId(spaceId);
    await loadSpaceData(spaceId);
  };

  const handleCreateSpace = async (name: string) => {
    const sp = await api.createSpace(name);
    const all = await api.listSpaces();
    setSpaces(all);
    setActiveSpaceId(sp.id);
    await loadSpaceData(sp.id);
    showToast(`已创建独立专题「${sp.name}」`);
  };

  const openSourceReader = async (sourceId: string, jump?: Omit<JumpTarget, "nonce">) => {
    if (!activeSpaceId) return;
    try {
      const detail = await api.getSourceDetail(activeSpaceId, sourceId);
      setActiveSourceDetail(detail);
      setCenterTab("reader");
      setRightSidebarMaximized(false);
      if (jump) {
        setJumpTarget({ ...jump, nonce: Date.now() });
      } else {
        setJumpTarget(null);
      }
    } catch (e) {
      showToast(`打开出处原文失败: ${e}`);
    }
  };

  const handleOpenBrowser = async (url?: string) => {
    try {
      const st = await api.openBrowserWindow(url);
      setBrowserStatus(st);
    } catch (e) {
      showToast(String(e));
    }
  };

  const handleCloseBrowser = async () => {
    try {
      await api.closeBrowserWindow();
      setBrowserStatus({ open: false, detached: false, url: "", title: "" });
    } catch (e) { showToast(String(e)); }
  };

  const handleBrowserNav = async (action: "back" | "forward" | "reload") => {
    try { setBrowserStatus(await api.browserNavigateAction(action)); }
    catch (e) { showToast(String(e)); }
  };

  const handleDetachBrowser = async () => {
    try { setBrowserStatus(await api.detachBrowserWindow()); }
    catch (e) { showToast(String(e)); }
  };

  const handleCaptureBrowser = async () => {
    if (!activeSpaceId) return;
    setCapturingBrowser(true);
    try {
      const src = await api.captureBrowserPage(activeSpaceId);
      const updated = await api.listSources(activeSpaceId);
      setSources(updated);
      setSpaces(await api.listSpaces());
      showToast(`已收录渲染快照「${src.title}」`);
      await openSourceReader(src.id);
    } catch (e) {
      showToast(String(e));
    } finally {
      setCapturingBrowser(false);
    }
  };

  const handleAsk = async (question: string) => {
    if (!activeSpaceId || !activeSessionId) return;
    setAsking(true);
    try {
      // Optimistically render user question
      setMessages((prev) => [
        ...prev,
        {
          id: "tmp-" + Date.now(),
          sessionId: activeSessionId,
          role: "user",
          content: question,
          notFound: false,
          closedBook,
          citations: [],
          createdAt: new Date().toISOString(),
        },
      ]);
      const reply = await api.askQuestion(
        activeSpaceId,
        activeSessionId,
        question,
        closedBook
      );
      const fresh = await api.listChatMessages(activeSpaceId, activeSessionId);
      setMessages(fresh.length ? fresh : [reply]);
    } catch (e) {
      showToast(`提问失败: ${e}`);
    } finally {
      setAsking(false);
    }
  };

  const handleJumpCitation = async (cite: Citation) => {
    await openSourceReader(cite.sourceId, {
      sourceId: cite.sourceId,
      pageNum: cite.pageNum,
      quote: cite.quote,
      locationLabel: cite.locationLabel,
    });
  };

  const handleJumpSearchHit = async (hit: SearchHit) => {
    await openSourceReader(hit.sourceId, {
      sourceId: hit.sourceId,
      pageNum: hit.pageNum,
      quote: hit.snippet,
      locationLabel: hit.locationLabel,
    });
  };

  const handleSaveAsNote = async (msg: ChatMessage) => {
    if (!activeSpaceId) return;
    const title = `问答沉淀：${msg.content.replace(/[#*`]/g, "").slice(0, 26)}`;
    await api.saveMessageAsNote(activeSpaceId, msg.id, title, msg.content);
    setSources(await api.listSources(activeSpaceId));
    if (activeSessionId) {
      setMessages(await api.listChatMessages(activeSpaceId, activeSessionId));
    }
    showToast("已沉淀为本地 Markdown 笔记并加入资料库");
  };

  const handleRefreshSynthesis = async () => {
    if (!activeSpaceId) return;
    setRefreshingSynthesis(true);
    try {
      const updated = await api.refreshSynthesis(activeSpaceId);
      setSynthesis(updated);
      showToast("已增量更新未锁定段落（已保护手动修订）");
    } catch (e) {
      showToast(String(e));
    } finally {
      setRefreshingSynthesis(false);
    }
  };

  const handleGenerateConflicts = async () => {
    if (!activeSpaceId) return;
    setGeneratingConflicts(true);
    try {
      const updated = await api.generateConflicts(activeSpaceId);
      setSynthesis(updated);
      showToast("已生成方案对比表与冲突清单");
    } catch (e) {
      showToast(String(e));
    } finally {
      setGeneratingConflicts(false);
    }
  };

  const modelHint = settings
    ? settings.llm.chatProvider === "ollama"
      ? `${settings.llm.chatModel} (Ollama)`
      : settings.llm.hasChatApiKey
      ? `${settings.llm.chatModel}`
      : "离线检索模式 · 未配置 Key"
    : "";

  // Clamp pane widths gracefully when window shrinks below combined pane widths
  useEffect(() => {
    const clampToViewport = () => {
      if (rightSidebarMaximized) return;
      const el = workbenchRef.current;
      if (!el) return;
      const total = el.clientWidth;
      if (total <= 0) return;
      const liquid = settings?.appearance.liquidGlass ?? true;
      const reserved =
        (liquid ? 12 : 0) +
        (leftSidebarOpen && rightSidebarOpen
          ? liquid
            ? 12
            : 0
          : leftSidebarOpen || rightSidebarOpen
          ? liquid
            ? 6
            : 0
          : 0);
      setPaneWidths((prev) => {
        let left = prev.left;
        let right = prev.right;
        const activeSideTotal =
          (leftSidebarOpen ? left : 0) + (rightSidebarOpen ? right : 0);
        const available = Math.max(0, total - reserved - MIN_CENTER_PANE_WIDTH);
        if (activeSideTotal <= available) return prev;
        if (leftSidebarOpen && rightSidebarOpen) {
          const overflow = activeSideTotal - available;
          const rightShrink = Math.min(overflow, Math.max(0, right - MIN_RIGHT_PANE_WIDTH));
          right -= rightShrink;
          const leftShrink = Math.min(
            overflow - rightShrink,
            Math.max(0, left - MIN_LEFT_PANE_WIDTH)
          );
          left -= leftShrink;
        } else if (leftSidebarOpen) {
          left = Math.max(MIN_LEFT_PANE_WIDTH, available);
        } else if (rightSidebarOpen) {
          right = Math.max(MIN_RIGHT_PANE_WIDTH, available);
        }
        if (left === prev.left && right === prev.right) return prev;
        return { left, right };
      });
    };
    window.addEventListener("resize", clampToViewport);
    return () => window.removeEventListener("resize", clampToViewport);
  }, [leftSidebarOpen, rightSidebarMaximized, rightSidebarOpen, settings?.appearance.liquidGlass]);

  const startPaneResize = useCallback(
    (side: "left" | "right", e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      const el = workbenchRef.current;
      if (!el) return;
      e.preventDefault();
      const startX = e.clientX;
      const startWidths = paneWidthsRef.current;
      const totalWidth = el.clientWidth;
      const liquid = settings?.appearance.liquidGlass ?? true;
      const paddingW = liquid ? 12 : 0;
      const resizerCount =
        (leftSidebarOpen && !rightSidebarMaximized ? 1 : 0) +
        (rightSidebarOpen && !rightSidebarMaximized ? 1 : 0);
      const resizersW = liquid ? resizerCount * 6 : 0;
      const otherWidth =
        side === "left"
          ? rightSidebarOpen
            ? startWidths.right
            : 0
          : leftSidebarOpen
          ? startWidths.left
          : 0;

      setDraggingPane(side);
      document.body.classList.add("rp-resizing");

      const onMove = (ev: PointerEvent) => {
        if (side === "left") {
          const maxLeft = Math.max(
            MIN_LEFT_PANE_WIDTH,
            totalWidth - paddingW - resizersW - otherWidth - MIN_CENTER_PANE_WIDTH
          );
          const nextLeft = Math.min(
            maxLeft,
            Math.max(
              MIN_LEFT_PANE_WIDTH,
              Math.round(startWidths.left + (ev.clientX - startX))
            )
          );
          setPaneWidths((prev) =>
            prev.left === nextLeft ? prev : { ...prev, left: nextLeft }
          );
        } else {
          const maxRight = Math.max(
            MIN_RIGHT_PANE_WIDTH,
            totalWidth - paddingW - resizersW - otherWidth - MIN_CENTER_PANE_WIDTH
          );
          const nextRight = Math.min(
            maxRight,
            Math.max(
              MIN_RIGHT_PANE_WIDTH,
              Math.round(startWidths.right + (startX - ev.clientX))
            )
          );
          setPaneWidths((prev) =>
            prev.right === nextRight ? prev : { ...prev, right: nextRight }
          );
        }
      };

      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        document.body.classList.remove("rp-resizing");
        setDraggingPane(null);
        try {
          window.localStorage.setItem(
            PANE_WIDTHS_STORAGE_KEY,
            JSON.stringify(paneWidthsRef.current)
          );
        } catch {
          // ignore storage write errors
        }
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    },
    [leftSidebarOpen, rightSidebarMaximized, rightSidebarOpen, settings?.appearance.liquidGlass]
  );

  const resetPaneWidth = useCallback((side: "left" | "right") => {
    setPaneWidths((prev) => {
      const next =
        side === "left"
          ? { ...prev, left: DEFAULT_LEFT_PANE_WIDTH }
          : { ...prev, right: DEFAULT_RIGHT_PANE_WIDTH };
      try {
        window.localStorage.setItem(
          PANE_WIDTHS_STORAGE_KEY,
          JSON.stringify(next)
        );
      } catch {
        // ignore storage write errors
      }
      return next;
    });
  }, []);

  // Clip pane slots only while animating so floating glass shadows stay unclipped when idle
  useEffect(() => {
    if (!hasMountedLayoutRef.current) {
      hasMountedLayoutRef.current = true;
      return;
    }
    setPaneAnimating(true);
    const t = window.setTimeout(() => setPaneAnimating(false), 300);
    return () => window.clearTimeout(t);
  }, [leftSidebarOpen, rightSidebarOpen, rightSidebarMaximized]);

  const showLeftPane = leftSidebarOpen && !rightSidebarMaximized;
  const showCenterPane = !rightSidebarMaximized;
  const showRightPane = rightSidebarOpen || rightSidebarMaximized;
  const isResizingAny = draggingPane !== null;

  const handleToggleLeftSidebar = () => {
    if (rightSidebarMaximized) {
      setRightSidebarMaximized(false);
      setLeftSidebarOpen(true);
      return;
    }
    setLeftSidebarOpen((v) => !v);
  };

  const handleToggleRightSidebar = () => {
    if (rightSidebarMaximized) {
      setRightSidebarMaximized(false);
      setRightSidebarOpen(false);
      return;
    }
    setRightSidebarOpen((v) => !v);
  };

  const handleToggleRightSidebarMaximize = () => {
    if (rightSidebarMaximized) {
      setRightSidebarMaximized(false);
      return;
    }
    setRightSidebarOpen(true);
    setRightSidebarMaximized(true);
  };

  return (
    <>
      {/* Global customizable wallpaper / solid background layer */}
      {settings && (
        <div
          className="rp-bg-layer"
          style={resolveBackgroundStyle(settings.appearance)}
        />
      )}

      <div className="rp-shell flex flex-col h-full w-full">
        <Titlebar
          spaces={spaces}
          activeSpace={activeSpace}
          leftSidebarOpen={showLeftPane}
          rightSidebarOpen={showRightPane}
          rightSidebarMaximized={rightSidebarMaximized}
          browserStatus={browserStatus}
          capturingBrowser={capturingBrowser}
          onToggleLeftSidebar={handleToggleLeftSidebar}
          onToggleRightSidebar={handleToggleRightSidebar}
          onToggleRightSidebarMaximize={handleToggleRightSidebarMaximize}
          onSelectSpace={handleSelectSpace}
          onCreateSpace={handleCreateSpace}
          onOpenSearch={() => setShowSearch(true)}
          onOpenBrowser={handleOpenBrowser}
          onCaptureBrowser={handleCaptureBrowser}
          onCloseBrowser={handleCloseBrowser}
          onBrowserNav={handleBrowserNav}
          onToggleQuickDrop={() => api.toggleQuickDrop()}
          onOpenSettings={() =>
            setSettingsModal({ open: true, tab: "models" })
          }
        />

        <main
          ref={workbenchRef}
          className="rp-workbench flex-1 min-h-0 flex"
        >
          <div
            className="rp-pane-slot rp-pane-slot-left"
            data-open={String(showLeftPane)}
            data-animating={String(paneAnimating)}
            data-resizing={String(isResizingAny)}
            aria-hidden={!showLeftPane}
            style={{ width: showLeftPane ? `${paneWidths.left}px` : "0px" }}
          >
            <div
              className="rp-pane-inner"
              style={{ width: `${paneWidths.left}px` }}
            >
              <SourcesPane
                space={activeSpace}
            sources={sources}
            activeSourceId={activeSourceDetail?.source.id ?? null}
            isReaderOpen={centerTab === "reader"}
            onAddClick={() => setShowAddSource(true)}
            onSelectSource={(s) => openSourceReader(s.id)}
            onToggleSelected={async (s, selected) => {
              if (!activeSpaceId) return;
              await api.toggleSourceSelected(activeSpaceId, s.id, selected);
              setSources((prev) =>
                prev.map((x) => (x.id === s.id ? { ...x, selected } : x))
              );
            }}
            onToggleAll={async (selected) => {
              if (!activeSpaceId) return;
              await api.setAllSourcesSelected(activeSpaceId, selected);
              setSources((prev) => prev.map((x) => ({ ...x, selected })));
            }}
            onDeleteSource={async (s) => {
              if (!activeSpaceId) return;
              await api.deleteSource(activeSpaceId, s.id);
              const next = await api.listSources(activeSpaceId);
              setSources(next);
              setSpaces(await api.listSpaces());
              if (activeSourceDetail?.source.id === s.id) {
                setActiveSourceDetail(null);
                setCenterTab("overview");
              }
              showToast(`已移除「${s.title}」`);
            }}
            onRevealSpaceDir={() => {
              if (activeSpace) api.revealInFinder(activeSpace.path);
            }}
              />
            </div>
          </div>

          <div
            className="rp-resizer-slot"
            data-open={String(showLeftPane && showCenterPane)}
            data-resizing={String(isResizingAny)}
          >
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="调整左侧资料栏宽度"
              title="拖动调整宽度（双击恢复默认）"
              data-dragging={draggingPane === "left" ? "true" : undefined}
              onPointerDown={(e) => startPaneResize("left", e)}
              onDoubleClick={() => resetPaneWidth("left")}
              className="rp-resizer"
            />
          </div>

          <div
            className="rp-pane-slot rp-pane-slot-center"
            data-open={String(showCenterPane)}
            data-animating={String(paneAnimating)}
            data-resizing={String(isResizingAny)}
            aria-hidden={!showCenterPane}
          >
            <div className="rp-pane-center-inner">
              <CenterPane
                bothSidebarsHidden={!showLeftPane && !showRightPane}
                activeTab={centerTab}
            onChangeTab={setCenterTab}
            spaceName={activeSpace?.name || "ResearchPal"}
            sourceCount={sources.length}
            sources={sources}
            synthesis={synthesis}
            refreshingSynthesis={refreshingSynthesis}
            autoSyncLabel={autoSyncLabel}
            generatingConflicts={generatingConflicts}
            onRefreshSynthesis={handleRefreshSynthesis}
            onSaveSynthesis={async (doc) => {
              if (!activeSpaceId) return;
              const saved = await api.saveSynthesis(activeSpaceId, doc);
              setSynthesis(saved);
              showToast("已保存并写入 synthesis/overview.md");
            }}
            onGenerateConflicts={handleGenerateConflicts}
            sourceDetail={activeSourceDetail}
            jumpTarget={jumpTarget}
            onJumpToSourceSeq={(seqNum) => {
              const target = sources.find((s) => s.seqNum === seqNum);
              if (target) openSourceReader(target.id);
            }}
            onOpenUrlInBrowser={handleOpenBrowser}
            onRevealFile={(p) => api.revealInFinder(p)}
            onUpdateSource={async (sourceId, title, content) => {
              if (!activeSpaceId) return;
              const updated = await api.updateTextSource(
                activeSpaceId,
                sourceId,
                title,
                content
              );
              setSources(await api.listSources(activeSpaceId));
              setSpaces(await api.listSpaces());
              const detail = await api.getSourceDetail(activeSpaceId, updated.id);
              setActiveSourceDetail(detail);
              showToast(`已更新「${updated.title}」并重建索引`);
            }}
            onToast={showToast}
              />
            </div>
          </div>

          <div
            className="rp-resizer-slot"
            data-open={String(showCenterPane && showRightPane)}
            data-resizing={String(isResizingAny)}
          >
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="调整右侧问答栏宽度"
              title="拖动调整宽度（双击恢复默认）"
              data-dragging={draggingPane === "right" ? "true" : undefined}
              onPointerDown={(e) => startPaneResize("right", e)}
              onDoubleClick={() => resetPaneWidth("right")}
              className="rp-resizer"
            />
          </div>

          <div
            className="rp-pane-slot rp-pane-slot-right"
            data-open={String(showRightPane)}
            data-maximized={String(rightSidebarMaximized)}
            data-animating={String(paneAnimating)}
            data-resizing={String(isResizingAny)}
            aria-hidden={!showRightPane}
            style={{
              flexBasis: showRightPane ? `${paneWidths.right}px` : "0px",
            }}
          >
            <div
              className="rp-pane-inner"
              style={{
                width: rightSidebarMaximized ? "100%" : `${paneWidths.right}px`,
                minWidth: rightSidebarMaximized ? `${paneWidths.right}px` : undefined,
              }}
            >
              <ChatPane
                isMaximized={rightSidebarMaximized}
            selectedCount={sources.filter((s) => s.selected).length}
            sessions={sessions}
            activeSessionId={activeSessionId}
            messages={messages}
            asking={asking}
            closedBook={closedBook}
            modelHint={modelHint}
            onToggleClosedBook={() => {
              setClosedBook((v) => !v);
              showToast(
                closedBook
                  ? "已允许补充背景知识（将显式标注非来源内容）"
                  : "已切回严格闭卷模式"
              );
            }}
            onSelectSession={async (sid) => {
              if (!activeSpaceId) return;
              setActiveSessionId(sid);
              setMessages(await api.listChatMessages(activeSpaceId, sid));
            }}
            onNewSession={async () => {
              if (!activeSpaceId) return;
              const s = await api.createChatSession(
                activeSpaceId,
                `调研对话 ${sessions.length + 1}`
              );
              const all = await api.listChatSessions(activeSpaceId);
              setSessions(all);
              setActiveSessionId(s.id);
              setMessages([]);
            }}
            onAsk={handleAsk}
            onSaveAsNote={handleSaveAsNote}
            onJumpCitation={handleJumpCitation}
              />
            </div>
          </div>
        </main>

        {browserStatus.open && !browserStatus.detached && (
          <BrowserDrawer
            status={browserStatus}
            capturing={capturingBrowser}
            canCapture={!!activeSpaceId}
            suspended={showAddSource || showSearch || settingsModal.open || isDraggingFiles}
            onNavigate={handleOpenBrowser}
            onNav={handleBrowserNav}
            onCapture={handleCaptureBrowser}
            onDetach={handleDetachBrowser}
            onClose={handleCloseBrowser}
            onError={showToast}
          />
        )}
      </div>

      {/* Modals */}
      {showAddSource && activeSpaceId && (
        <AddSourceModal
          spaceId={activeSpaceId}
          onClose={() => setShowAddSource(false)}
          onAdded={async (src) => {
            setSources(await api.listSources(activeSpaceId));
            setSpaces(await api.listSpaces());
            showToast(`已收录「${src.title}」并完成索引`);
          }}
          onOpenInBrowser={handleOpenBrowser}
          onToast={showToast}
        />
      )}

      {showSearch && activeSpaceId && (
        <SearchModal
          spaceId={activeSpaceId}
          onClose={() => setShowSearch(false)}
          onSelectHit={handleJumpSearchHit}
        />
      )}

      {settingsModal.open && settings && (
        <SettingsModal
          initialTab={settingsModal.tab}
          settings={settings}
          activeSpace={activeSpace}
          onChangeAppearance={handleAppearanceChange}
          onSaveSettings={handleSaveSettings}
          onRebuildIndex={async () => {
            if (!activeSpaceId) return;
            const n = await api.rebuildSpaceIndex(activeSpaceId);
            showToast(`已从本地目录重建索引，共 ${n} 个切片`);
          }}
          onClose={() => setSettingsModal((s) => ({ ...s, open: false }))}
        />
      )}

      {toast && (
        <div
          className="fixed bottom-5 left-1/2 -translate-x-1/2 z-[90] px-3.5 py-2 rounded-lg text-[12.5px] font-medium flex items-center gap-2 animate-in"
          style={{
            background: "var(--rp-accent)",
            color: "var(--rp-accent-fg)",
            boxShadow: "var(--rp-popover-shadow)",
          }}
        >
          <span className="w-1.5 h-1.5 rounded-full bg-[#8AD193]" />
          <span>{toast}</span>
        </div>
      )}

      {isDraggingFiles && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center p-8 pointer-events-none"
          style={{
            background: "rgba(39, 37, 34, 0.28)",
            backdropFilter: "blur(6px)",
          }}
        >
          <div
            className="rounded-2xl border-2 border-dashed px-10 py-8 text-center"
            style={{
              background: "var(--rp-surface)",
              borderColor: "var(--rp-accent)",
              boxShadow: "var(--rp-popover-shadow)",
            }}
          >
            <div
              className="text-[16px] font-semibold"
              style={{ color: "var(--rp-text)" }}
            >
              松手即可收录到「{activeSpace?.name || "当前专题"}」
            </div>
            <div
              className="text-[12.5px] mt-1.5"
              style={{ color: "var(--rp-text-secondary)" }}
            >
              支持 PDF / DOCX / Markdown / TXT / CSV，入库后自动增量归纳
            </div>
          </div>
        </div>
      )}
    </>
  );
}
