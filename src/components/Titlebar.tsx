import React, { useState, useRef, useEffect } from "react";
import type { BrowserWindowStatus, Space } from "../types";

interface TitlebarProps {
  spaces: Space[];
  activeSpace: Space | null;
  leftSidebarOpen: boolean;
  rightSidebarOpen: boolean;
  rightSidebarMaximized: boolean;
  browserStatus: BrowserWindowStatus;
  capturingBrowser: boolean;
  onToggleLeftSidebar: () => void;
  onToggleRightSidebar: () => void;
  onToggleRightSidebarMaximize: () => void;
  onSelectSpace: (spaceId: string) => void;
  onCreateSpace: (name: string) => void;
  onOpenSearch: () => void;
  onOpenBrowser: (url?: string) => void;
  onCaptureBrowser: () => void;
  onCloseBrowser: () => void;
  onBrowserNav: (action: "back" | "forward" | "reload") => void;
  onToggleQuickDrop: () => void;
  onOpenSettings: () => void;
}

export const Titlebar: React.FC<TitlebarProps> = ({
  spaces,
  activeSpace,
  leftSidebarOpen,
  rightSidebarOpen,
  rightSidebarMaximized,
  browserStatus,
  capturingBrowser,
  onToggleLeftSidebar,
  onToggleRightSidebar,
  onToggleRightSidebarMaximize,
  onSelectSpace,
  onCreateSpace,
  onOpenSearch,
  onOpenBrowser,
  onCaptureBrowser,
  onCloseBrowser,
  onBrowserNav,
  onToggleQuickDrop,
  onOpenSettings,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
        setCreating(false);
      }
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const submitNewSpace = () => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    onCreateSpace(trimmed);
    setNewName("");
    setCreating(false);
    setMenuOpen(false);
  };

  return (
    <header
      data-tauri-drag-region
      className="rp-glass-bar relative z-40 h-11 shrink-0 pl-[var(--rp-tl-inset)] pr-3 flex items-center justify-between gap-2 border-b select-none"
      style={{
        background: "var(--rp-chrome)",
        borderColor: "var(--rp-border)",
      }}
    >
      {/* Left: traffic light clearance on macOS overlay + sidebar toggle + space switcher */}
      <div className="flex items-center gap-1.5 min-w-0">
        <button
          type="button"
          onClick={onToggleLeftSidebar}
          aria-label={leftSidebarOpen ? "折叠左侧资料栏" : "展开左侧资料栏"}
          aria-pressed={leftSidebarOpen}
          title={leftSidebarOpen ? "折叠左侧资料栏" : "展开左侧资料栏"}
          className="w-7 h-7 rounded-md flex items-center justify-center shrink-0 transition-colors cursor-pointer hover:bg-[var(--rp-hover)]"
          style={{
            color: leftSidebarOpen
              ? "var(--rp-text)"
              : "var(--rp-text-secondary)",
          }}
        >
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none">
            <rect
              x="2"
              y="2.5"
              width="12"
              height="11"
              rx="2"
              stroke="currentColor"
              strokeWidth="1.3"
            />
            {leftSidebarOpen ? (
              <path
                d="M4 2.5H6.2V13.5H4A2 2 0 0 1 2 11.5V4.5A2 2 0 0 1 4 2.5Z"
                fill="currentColor"
              />
            ) : (
              <path
                d="M6.2 2.5V13.5"
                stroke="currentColor"
                strokeWidth="1.3"
              />
            )}
          </svg>
        </button>

        <span
          className="w-px h-3.5 mx-0.5 shrink-0"
          style={{ background: "var(--rp-border)" }}
        />

        <div
          className="w-5 h-5 rounded-[5px] flex items-center justify-center shrink-0"
          style={{
            background: "var(--rp-accent)",
            color: "var(--rp-accent-fg)",
          }}
        >
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
            <path
              d="M3 2.5h6.5L13 6v7.5a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1Z"
              stroke="currentColor"
              strokeWidth="1.5"
            />
            <path
              d="M5 7.5h6M5 10.5h4"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </svg>
        </div>

        <span
          className="text-[12.5px] font-medium tracking-tight hidden lg:inline"
          style={{ color: "var(--rp-text-secondary)" }}
        >
          research-pal
        </span>
        <span
          className="hidden lg:inline text-xs"
          style={{ color: "var(--rp-border-strong)" }}
        >
          /
        </span>

        <div className="relative min-w-0" ref={menuRef}>
          <button
            onClick={() => setMenuOpen((v) => !v)}
            className="flex items-center gap-1.5 px-2 py-1 rounded-md text-[13px] font-medium truncate max-w-[260px] transition-colors hover:bg-black/5 dark:hover:bg-white/5"
            style={{ color: "var(--rp-text)" }}
          >
            <span className="truncate">
              {activeSpace?.name || "选择调研专题"}
            </span>
            <svg
              width="13"
              height="13"
              viewBox="0 0 16 16"
              fill="none"
              className="shrink-0"
              style={{ color: "var(--rp-text-muted)" }}
            >
              <path
                d="M4.5 6.5 8 10l3.5-3.5"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>

          {menuOpen && (
            <div
              className="absolute left-0 top-9 w-72 rounded-xl border p-1.5 z-50 animate-in"
              style={{
                background: "var(--rp-surface)",
                borderColor: "var(--rp-border-strong)",
                boxShadow: "var(--rp-popover-shadow)",
              }}
            >
              <div
                className="px-2 py-1 text-[11px] uppercase tracking-wider font-medium"
                style={{ color: "var(--rp-text-muted)" }}
              >
                调研专题（独立隔离）
              </div>
              <div className="mt-0.5 space-y-0.5 max-h-56 overflow-y-auto">
                {spaces.map((sp) => {
                  const active = sp.id === activeSpace?.id;
                  return (
                    <button
                      key={sp.id}
                      onClick={() => {
                        onSelectSpace(sp.id);
                        setMenuOpen(false);
                      }}
                      className="w-full flex items-center justify-between px-2 py-1.5 rounded-md text-left transition-colors"
                      style={{
                        background: active ? "var(--rp-active)" : "transparent",
                        color: "var(--rp-text)",
                      }}
                    >
                      <span className="text-[12.5px] font-medium truncate pr-2">
                        {sp.name}
                      </span>
                      <span
                        className="text-[11px] font-mono-ed shrink-0"
                        style={{ color: "var(--rp-text-muted)" }}
                      >
                        {sp.sourceCount}
                      </span>
                    </button>
                  );
                })}
              </div>
              <div
                className="my-1.5 border-t"
                style={{ borderColor: "var(--rp-border)" }}
              />
              {creating ? (
                <div className="p-1 flex gap-1.5">
                  <input
                    autoFocus
                    spellCheck={false}
                    autoCorrect="off"
                    autoCapitalize="off"
                    autoComplete="off"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") submitNewSpace();
                      if (e.key === "Escape") setCreating(false);
                    }}
                    placeholder="输入专题名称..."
                    className="flex-1 h-7 px-2 rounded border text-[12px] outline-none"
                    style={{
                      background: "var(--rp-canvas)",
                      borderColor: "var(--rp-border-strong)",
                      color: "var(--rp-text)",
                    }}
                  />
                  <button
                    onClick={submitNewSpace}
                    className="px-2.5 h-7 rounded text-[11.5px] font-medium"
                    style={{
                      background: "var(--rp-accent)",
                      color: "var(--rp-accent-fg)",
                    }}
                  >
                    创建
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => setCreating(true)}
                  className="w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-[12.5px] transition-colors text-left"
                  style={{ color: "var(--rp-text-secondary)" }}
                >
                  <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                    <path
                      d="M8 3.5v9M3.5 8h9"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                    />
                  </svg>
                  新建调研专题
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Center: either active browser capture strip or Search trigger */}
      {browserStatus.open ? (
        <div
          className="hidden md:flex items-center gap-1.5 px-2 h-7 rounded-lg border text-[11.5px]"
          style={{
            background: "var(--rp-ok-bg)",
            borderColor: "var(--rp-ok-border)",
            color: "var(--rp-ok-fg)",
          }}
        >
          <span className="w-1.5 h-1.5 rounded-full bg-[#3D6B43] shrink-0" />
          <span className="max-w-[140px] truncate font-medium">
            {browserStatus.title || "内置浏览器运行中"}
          </span>
          <button
            onClick={() => onBrowserNav("back")}
            className="px-1 opacity-75 hover:opacity-100"
            title="后退"
          >
            ←
          </button>
          <button
            onClick={() => onBrowserNav("forward")}
            className="px-1 opacity-75 hover:opacity-100"
            title="前进"
          >
            →
          </button>
          <button
            onClick={() => onBrowserNav("reload")}
            className="px-1 opacity-75 hover:opacity-100"
            title="刷新"
          >
            ↻
          </button>
          <button
            disabled={capturingBrowser}
            onClick={onCaptureBrowser}
            className="ml-1 px-2 h-5 rounded text-[11px] font-medium transition-opacity disabled:opacity-60"
            style={{
              background: "var(--rp-accent)",
              color: "var(--rp-accent-fg)",
            }}
          >
            {capturingBrowser ? "提取中..." : "收录此页"}
          </button>
          <button
            onClick={onCloseBrowser}
            className="px-1 opacity-75 hover:opacity-100"
            title="关闭内置浏览器"
          >
            ×
          </button>
        </div>
      ) : (
        <button
          onClick={onOpenSearch}
          className="hidden md:flex items-center justify-between w-48 lg:w-60 px-2.5 h-7 rounded-md border text-[12px] transition-colors"
          style={{
            background: "var(--rp-surface)",
            borderColor: "var(--rp-border)",
            color: "var(--rp-text-muted)",
          }}
        >
          <span className="flex items-center gap-1.5 truncate">
            <svg width="12.5" height="12.5" viewBox="0 0 16 16" fill="none">
              <circle
                cx="7"
                cy="7"
                r="4.5"
                stroke="currentColor"
                strokeWidth="1.5"
              />
              <path
                d="M10.5 10.5 13.5 13.5"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
            搜索专题资料与笔记...
          </span>
          <kbd>⌘K</kbd>
        </button>
      )}

      {/* Right actions */}
      <div className="flex items-center gap-1 shrink-0">
        <button
          onClick={() => onOpenBrowser()}
          className="h-7 px-2.5 rounded-md border flex items-center gap-1.5 text-[12px] font-medium transition-transform active:scale-[0.98]"
          style={{
            background: "var(--rp-surface)",
            borderColor: "var(--rp-border)",
            color: "var(--rp-text)",
          }}
          title="打开独立 WKWebView 内置浏览窗口（支持登录并收录）"
        >
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
            <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.4" />
            <path
              d="M2.5 8h11M8 2.5c1.8 1.9 1.8 9.1 0 11M8 2.5c-1.8 1.9-1.8 9.1 0 11"
              stroke="currentColor"
              strokeWidth="1.2"
            />
          </svg>
          <span className="hidden sm:inline">内置浏览器</span>
        </button>

        <button
          onClick={onToggleQuickDrop}
          className="h-7 px-2.5 rounded-md border flex items-center gap-1.5 text-[12px] transition-transform active:scale-[0.98]"
          style={{
            background: "transparent",
            borderColor: "var(--rp-border)",
            color: "var(--rp-text-secondary)",
          }}
          title="呼出速丢框（全局快捷键 ⌥Space）"
        >
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
            <path
              d="M8 2.5v7.5m0 0-2.5-2.5M8 10l2.5-2.5M2.5 10.5v2a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-2"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <span className="hidden xl:inline">速丢框</span>
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          aria-label="外观、模型与本地存储设置"
          className="w-7 h-7 rounded-md flex items-center justify-center transition-colors hover:bg-[var(--rp-hover)] cursor-pointer"
          style={{ color: "var(--rp-text-secondary)" }}
          title="外观、模型与本地存储设置"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none">
            <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="2" />
            <path
              d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>

        <span
          className="w-px h-3.5 mx-0.5 shrink-0"
          style={{ background: "var(--rp-border)" }}
        />

        <button
          type="button"
          onClick={onToggleRightSidebarMaximize}
          aria-label={rightSidebarMaximized ? "还原右侧问答栏" : "最大化右侧问答栏"}
          aria-pressed={rightSidebarMaximized}
          title={rightSidebarMaximized ? "还原右侧问答栏" : "最大化右侧问答栏"}
          className="w-7 h-7 rounded-md flex items-center justify-center shrink-0 transition-colors cursor-pointer hover:bg-[var(--rp-hover)]"
          style={{
            color: rightSidebarMaximized
              ? "var(--rp-text)"
              : "var(--rp-text-secondary)",
            background: rightSidebarMaximized
              ? "var(--rp-active)"
              : "transparent",
          }}
        >
          {rightSidebarMaximized ? (
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
              <path
                d="M6 2.5V6H2.5M10 13.5V10h3.5M13.5 6H10V2.5M2.5 10H6v3.5"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          ) : (
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
              <path
                d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          )}
        </button>

        <button
          type="button"
          onClick={onToggleRightSidebar}
          aria-label={rightSidebarOpen ? "折叠右侧问答栏" : "展开右侧问答栏"}
          aria-pressed={rightSidebarOpen}
          title={rightSidebarOpen ? "折叠右侧问答栏" : "展开右侧问答栏"}
          className="w-7 h-7 rounded-md flex items-center justify-center shrink-0 transition-colors cursor-pointer hover:bg-[var(--rp-hover)]"
          style={{
            color: rightSidebarOpen
              ? "var(--rp-text)"
              : "var(--rp-text-secondary)",
          }}
        >
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none">
            <rect
              x="2"
              y="2.5"
              width="12"
              height="11"
              rx="2"
              stroke="currentColor"
              strokeWidth="1.3"
            />
            {rightSidebarOpen ? (
              <path
                d="M9.8 2.5H12A2 2 0 0 1 14 4.5V11.5A2 2 0 0 1 12 13.5H9.8V2.5Z"
                fill="currentColor"
              />
            ) : (
              <path
                d="M9.8 2.5V13.5"
                stroke="currentColor"
                strokeWidth="1.3"
              />
            )}
          </svg>
        </button>
      </div>
    </header>
  );
};
